"""Background live stream worker: signal scanning, streaming ASR, chat monitor,
auto-peak detection, instant smart clipping, and WebSocket event streaming.
"""

from __future__ import annotations

import asyncio
import collections
import glob
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Sequence

from pydantic import BaseModel, Field

import peakclips.ai.router as ai_router
import peakclips.video.ffmpeg as ffmpeg_utils  # noqa: F401 - ensures ffmpeg/ffprobe on PATH
import peakclips.core.db as peakclips_db
from intelligence.chat_signals import (
    ChatMessage,
    KickPusherChatReader,
    StreamingChatExplosionTracker,
    TwitchIRCChatReader,
    YouTubeLiveChatPoller,
)
from intelligence.context_engine import format_creator_context
from intelligence.signals import compute_audio_energy_profile, compute_speech_dynamics
from live.ingestor import LiveIngestProcess, extract_chat_target, resolve_stream_input


class LiveClipAIReview(BaseModel):
    title: str = "Live Highlight"
    viral_hook_text: str = ""
    clip_category: str = "Live Peak"
    context_summary: str = ""
    why: str = ""
    hook_score: float = Field(default=80.0, ge=0.0, le=100.0)
    emotion_score: float = Field(default=82.0, ge=0.0, le=100.0)
    context_completeness_score: float = Field(default=78.0, ge=0.0, le=100.0)


def _clamp01(v: float) -> float:
    return max(0.0, min(1.0, float(v)))


class LiveSessionRunner:
    """Lifecycle controller for one active livestream clipping session."""

    def __init__(
        self,
        session_record: Dict[str, Any],
        *,
        output_root: Optional[str] = None,
        jobs_root: Optional[str] = None,
        segment_seconds: int = 4,
        ai_config: Optional[Dict[str, Any]] = None,
    ) -> None:
        self.session_id = session_record["session_id"]
        self.record = dict(session_record)
        self._ai_config = ai_config
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self.output_root = os.path.abspath(output_root or os.path.join(base_dir, "output"))
        self.jobs_root = os.path.abspath(jobs_root or os.path.join(base_dir, "jobs"))
        self.session_dir = os.path.join(self.output_root, "live", self.session_id)
        self.buffer_dir = os.path.join(self.session_dir, "buffer")
        self.clips_dir = os.path.join(self.session_dir, "clips")
        os.makedirs(self.buffer_dir, exist_ok=True)
        os.makedirs(self.clips_dir, exist_ok=True)

        self.segment_seconds = max(2, int(segment_seconds))
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._started_monotonic = time.monotonic()

        profile = (
            peakclips_db.get_creator_profile(self.record.get("creator_profile_id") or "")
            if self.record.get("creator_profile_id")
            else None
        )
        self.creator_profile = profile
        lag = float((profile or {}).get("chat_lag_seconds", 4.0) or 4.0)

        self.chat_tracker = StreamingChatExplosionTracker(lag_seconds=lag)
        self._ingestor: Optional[LiveIngestProcess] = None
        self._chat_reader: Any = None

        self._completed_segments: Dict[int, str] = {}
        self._audio_bins: Dict[int, Dict[str, Any]] = {}
        self._speech_bins: Dict[int, Dict[str, Any]] = {}
        self._transcript_segments: collections.deque[Dict[str, Any]] = collections.deque(maxlen=300)
        self._recent_chat: collections.deque[Dict[str, Any]] = collections.deque(maxlen=120)
        self._recent_ticks: collections.deque[Dict[str, Any]] = collections.deque(maxlen=240)
        self._asr_queue: collections.deque[tuple[int, str]] = collections.deque()

        self._buffered_seconds = 0.0
        self._last_auto_clip_at = -999.0
        self._pending_peak: Optional[Dict[str, Any]] = None

        # WebSocket subscribers: set of `(asyncio.AbstractEventLoop, asyncio.Queue)`
        self._subscribers: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue[Dict[str, Any]]]] = set()
        self._threads: List[threading.Thread] = []

    def stream_clock_sec(self) -> float:
        """Consistent session clock in seconds synced to buffered progress or uptime."""
        elapsed = time.monotonic() - self._started_monotonic
        return max(self._buffered_seconds, elapsed)

    def subscribe(self) -> tuple[asyncio.AbstractEventLoop, asyncio.Queue[Dict[str, Any]]]:
        loop = asyncio.get_running_loop()
        q: asyncio.Queue[Dict[str, Any]] = asyncio.Queue(maxsize=200)
        with self._lock:
            self._subscribers.add((loop, q))
        return loop, q

    def unsubscribe(self, pair: tuple[asyncio.AbstractEventLoop, asyncio.Queue[Dict[str, Any]]]) -> None:
        with self._lock:
            self._subscribers.discard(pair)

    def _emit_event(self, event: Dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subscribers)
        for loop, q in subs:
            try:
                loop.call_soon_threadsafe(self._safe_put_nowait, q, event)
            except Exception:
                pass

    @staticmethod
    def _safe_put_nowait(q: asyncio.Queue[Dict[str, Any]], item: Dict[str, Any]) -> None:
        if q.full():
            try:
                q.get_nowait()
            except Exception:
                pass
        try:
            q.put_nowait(item)
        except Exception:
            pass

    def start(self, *, realtime_pacing: Optional[bool] = None) -> Dict[str, Any]:
        cfg = self.record.get("config") or {}
        rtmp_port = int(cfg.get("rtmp_port", 1935) or 1935)
        try:
            resolved = resolve_stream_input(
                self.record["platform"],
                self.record.get("source_url", ""),
                session_id=self.session_id,
                rtmp_port=rtmp_port,
            )
            pace = (
                bool(realtime_pacing)
                if realtime_pacing is not None
                else bool(cfg.get("realtime_pacing", True))
            )
            self._ingestor = LiveIngestProcess(
                buffer_dir=self.buffer_dir,
                resolved_input=resolved,
                segment_seconds=self.segment_seconds,
                realtime_pacing=pace,
            )
            self._ingestor.start()

            chat_plat, chat_target = extract_chat_target(
                self.record["platform"],
                self.record.get("source_url", ""),
                self.record.get("chat_source", ""),
            )
            self._start_chat_reader(chat_plat, chat_target)

            updates = {
                "status": "live",
                "buffer_dir": self.buffer_dir,
                "ingest_url": resolved.get("ingest_url") or "",
                "chat_source": chat_target or self.record.get("chat_source", ""),
            }
            if resolved.get("stream_key"):
                cfg["stream_key"] = resolved["stream_key"]
                updates["config"] = cfg
            updated = peakclips_db.update_live_session(self.session_id, updates)
            if updated:
                self.record = updated

            for target, name in (
                (self._ingest_monitor_loop, f"live-ingest-{self.session_id}"),
                (self._asr_loop, f"live-asr-{self.session_id}"),
                (self._telemetry_loop, f"live-telemetry-{self.session_id}"),
            ):
                th = threading.Thread(target=target, daemon=True, name=name)
                th.start()
                self._threads.append(th)

            self._emit_event({"type": "status", "status": "live", "session": self.record})
            return self.record
        except Exception as exc:
            peakclips_db.update_live_session(
                self.session_id,
                {"status": "error", "last_error": str(exc)},
            )
            raise

    def _start_chat_reader(self, chat_plat: str, chat_target: str) -> None:
        if not chat_target or chat_plat in ("none", "simulator", "rtmp", "local_file", "hls"):
            return

        def on_msg(msg: ChatMessage) -> None:
            self.push_chat_message(msg)

        def on_status(status_text: str) -> None:
            self._emit_event({"type": "chat_status", "message": status_text})

        if chat_plat == "twitch":
            self._chat_reader = TwitchIRCChatReader(
                chat_target,
                on_msg,
                start_time_fn=self.stream_clock_sec,
                on_status=on_status,
            )
            self._chat_reader.start()
        elif chat_plat == "youtube":
            self._chat_reader = YouTubeLiveChatPoller(
                chat_target,
                on_msg,
                start_time_fn=self.stream_clock_sec,
                on_status=on_status,
            )
            self._chat_reader.start()
        elif chat_plat == "kick":
            self._chat_reader = KickPusherChatReader(
                chat_target,
                on_msg,
                start_time_fn=self.stream_clock_sec,
                on_status=on_status,
            )
            self._chat_reader.start()

    def push_chat_message(self, msg: ChatMessage) -> None:
        """Accept a real or simulated live chat message."""
        self.chat_tracker.push(msg)
        row = {
            "timestamp": round(float(msg.timestamp), 2),
            "author": msg.author,
            "text": msg.text,
            "emotes": msg.emotes,
        }
        with self._lock:
            self._recent_chat.append(row)
        self._emit_event({"type": "chat", "message": row})

    def update_settings(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        allowed = {}
        for k in ("auto_clip_enabled", "auto_clip_threshold", "min_clip_seconds", "max_clip_seconds", "title"):
            if k in updates:
                allowed[k] = updates[k]
        if allowed:
            self.record.update(allowed)
            saved = peakclips_db.update_live_session(self.session_id, allowed)
            if saved:
                self.record = saved
        return self.record

    def stop(self) -> Dict[str, Any]:
        self._stop.set()
        if self._chat_reader:
            try:
                self._chat_reader.stop()
            except Exception:
                pass
        if self._ingestor:
            self._ingestor.stop()
        updated = peakclips_db.update_live_session(
            self.session_id,
            {"status": "stopped", "ended_at": peakclips_db.utc_now_iso()},
        )
        if updated:
            self.record = updated
        self._emit_event({"type": "status", "status": "stopped", "session": self.record})
        return self.record

    def get_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            transcript_tail = list(self._transcript_segments)[-40:]
            chat_tail = list(self._recent_chat)[-50:]
            ticks = list(self._recent_ticks)[-120:]
        return {
            "session": peakclips_db.get_live_session(self.session_id) or self.record,
            "clips": peakclips_db.list_live_clips(self.session_id),
            "transcript": transcript_tail,
            "recent_chat": chat_tail,
            "ticks": ticks,
            "buffered_seconds": round(self._buffered_seconds, 1),
        }

    # ------------------------------------------------------------------
    # Background loops
    # ------------------------------------------------------------------

    def _ingest_monitor_loop(self) -> None:
        while not self._stop.is_set():
            if not self._ingestor:
                break
            segs = self._ingestor.list_segments()
            proc_code = self._ingestor.poll()
            now = time.time()

            # A segment idx is sealed once idx+1 appears, process ended, or file stabilized.
            max_idx = segs[-1][0] if segs else -1
            for idx, path in segs:
                if idx in self._completed_segments:
                    continue
                is_last = idx == max_idx
                try:
                    mtime = os.path.getmtime(path)
                except OSError:
                    continue
                if (not is_last) or (proc_code is not None) or (now - mtime >= 1.5):
                    self._completed_segments[idx] = path
                    self._buffered_seconds = max(self._buffered_seconds, float((idx + 1) * self.segment_seconds))
                    self._analyze_segment_audio(idx, path)
                    with self._lock:
                        self._asr_queue.append((idx, path))

            self._ingestor.prune_old_segments()

            if proc_code is not None and proc_code != 0 and self._buffered_seconds <= 0.1:
                err_msg = self._ingestor.stderr_summary() or f"FFmpeg ingest exited with code {proc_code}"
                peakclips_db.update_live_session(self.session_id, {"status": "error", "last_error": err_msg})
                self._emit_event({"type": "error", "message": err_msg})
                break

            self._stop.wait(0.75)

    def _analyze_segment_audio(self, seg_idx: int, ts_path: str) -> None:
        try:
            bins = compute_audio_energy_profile(ts_path, float(self.segment_seconds))
            base_sec = seg_idx * self.segment_seconds
            with self._lock:
                for offset, row in enumerate(bins):
                    self._audio_bins[base_sec + offset] = row
        except Exception:
            pass

    def _asr_loop(self) -> None:
        disable_asr = os.environ.get("PEAKCLIPS_LIVE_DISABLE_ASR", "").strip() in ("1", "true", "yes")
        while not self._stop.is_set():
            item = None
            with self._lock:
                if self._asr_queue:
                    item = self._asr_queue.popleft()
            if item is None:
                self._stop.wait(0.5)
                continue
            if disable_asr:
                continue

            seg_idx, ts_path = item
            base_sec = seg_idx * self.segment_seconds
            # Skip silent segments quickly to preserve CPU headroom.
            with self._lock:
                seg_audio = [self._audio_bins.get(base_sec + o, {}) for o in range(self.segment_seconds)]
            max_rms = max((float(b.get("rms", 0.0)) for b in seg_audio), default=0.01)
            if max_rms < 0.0015:
                continue

            wav_path = None
            try:
                fd, wav_path = tempfile.mkstemp(prefix="peakclips_live_", suffix=".wav")
                os.close(fd)
                subprocess.run(
                    ["ffmpeg", "-y", "-v", "error", "-i", ts_path, "-vn", "-ac", "1", "-ar", "16000", wav_path],
                    capture_output=True,
                    check=True,
                    timeout=15,
                )
                import peakclips.ai.transcribe as transcribe_backends

                tr = transcribe_backends.transcribe_media(wav_path)
                segs = tr.get("segments") or []
                if not segs:
                    continue
                shifted_segs: List[Dict[str, Any]] = []
                for s in segs:
                    new_s = {
                        "start": round(float(s.get("start", 0.0)) + base_sec, 2),
                        "end": round(float(s.get("end", 0.0)) + base_sec, 2),
                        "text": str(s.get("text", "")).strip(),
                        "words": [
                            {
                                "word": w.get("word", ""),
                                "start": round(float(w.get("start", 0.0)) + base_sec, 2),
                                "end": round(float(w.get("end", 0.0)) + base_sec, 2),
                            }
                            for w in (s.get("words") or [])
                        ],
                    }
                    if new_s["text"]:
                        shifted_segs.append(new_s)

                if shifted_segs:
                    dyn = compute_speech_dynamics({"segments": tr.get("segments")}, float(self.segment_seconds))
                    with self._lock:
                        for row in shifted_segs:
                            self._transcript_segments.append(row)
                        for offset, b in enumerate(dyn):
                            self._speech_bins[base_sec + offset] = b
                    self._emit_event({"type": "transcript", "segments": shifted_segs})
            except Exception:
                pass
            finally:
                if wav_path and os.path.exists(wav_path):
                    try:
                        os.remove(wav_path)
                    except OSError:
                        pass

    def _telemetry_loop(self) -> None:
        db_sync_counter = 0
        while not self._stop.is_set():
            now_sec = self.stream_clock_sec()
            chat_snap = self.chat_tracker.snapshot(now_sec)

            # Inspect recent audio/speech bins aligned around target video time.
            check_t = max(0, int(chat_snap["target_video_t"]))
            with self._lock:
                recent_audio = [
                    float(self._audio_bins[k].get("score", 0.0))
                    for k in range(max(0, check_t - 4), check_t + 2)
                    if k in self._audio_bins
                ]
                recent_speech = [
                    float(self._speech_bins[k].get("score", 0.0))
                    for k in range(max(0, check_t - 4), check_t + 2)
                    if k in self._speech_bins
                ]
            audio_score = max(recent_audio, default=0.0)
            speech_score = max(recent_speech, default=0.0)
            chat_score = float(chat_snap["score"])
            synergy = 0.12 if (chat_score >= 0.50 and audio_score >= 0.45) else 0.0
            fused_heat = _clamp01(audio_score * 0.35 + speech_score * 0.20 + chat_score * 0.45 + synergy)

            tick = {
                "type": "tick",
                "t": round(now_sec, 1),
                "buffered_sec": round(self._buffered_seconds, 1),
                "audio_score": round(audio_score * 100.0, 1),
                "speech_score": round(speech_score * 100.0, 1),
                "chat_mps": chat_snap["mps"],
                "chat_baseline_mps": chat_snap["baseline_mps"],
                "chat_explosion": chat_snap["explosion_score"],
                "fused_heat": round(fused_heat * 100.0, 1),
                "total_chat": chat_snap["total_messages"],
                "top_chat_messages": chat_snap["top_messages"],
            }
            with self._lock:
                self._recent_ticks.append(tick)
            self._emit_event(tick)

            # Persist rolling chat & explosion peaks every 3s or during bursts.
            db_sync_counter += 1
            prev_peak = float(self.record.get("chat_explosion_peak", 0.0) or 0.0)
            new_peak = max(prev_peak, float(chat_snap["explosion_score"]))
            if db_sync_counter % 3 == 0 or new_peak > prev_peak:
                self.record["chat_explosion_peak"] = new_peak
                peakclips_db.update_live_session(
                    self.session_id,
                    {
                        "chat_messages_total": chat_snap["total_messages"],
                        "chat_mps_current": chat_snap["mps"],
                        "chat_explosion_peak": new_peak,
                    },
                )

            self._evaluate_auto_trigger(now_sec, fused_heat, chat_snap)
            self._stop.wait(1.0)

    def _evaluate_auto_trigger(
        self,
        now_sec: float,
        fused_heat: float,
        chat_snap: Dict[str, Any],
    ) -> None:
        if not self.record.get("auto_clip_enabled", True):
            return
        if self._buffered_seconds < 4.0:
            return

        threshold = float(self.record.get("auto_clip_threshold", 0.68) or 0.68)
        cooldown = float(self.record.get("cooldown_seconds", 30.0) or 30.0)
        post_wait = float(self.record.get("post_peak_wait_seconds", 8.0) or 8.0)

        if self._pending_peak is None:
            chat_exp = float(chat_snap["explosion_score"])
            if (now_sec - self._last_auto_clip_at) >= cooldown and (
                fused_heat >= threshold or chat_exp >= max(68.0, threshold * 100.0)
            ):
                trig = "chat_explosion" if chat_exp >= 62.0 else "auto_peak"
                peak_t = float(chat_snap.get("target_video_t", now_sec))
                self._pending_peak = {
                    "peak_sec": peak_t,
                    "triggered_at": now_sec,
                    "trigger_type": trig,
                    "chat_snap": chat_snap,
                    "fused_heat": fused_heat,
                }
                self._emit_event(
                    {
                        "type": "explosion_alert",
                        "trigger_type": trig,
                        "peak_sec": round(peak_t, 1),
                        "explosion_score": chat_exp,
                        "fused_heat": round(fused_heat * 100.0, 1),
                        "message": f"Peak detected ({trig}) — capturing payoff...",
                    }
                )
        else:
            pending = self._pending_peak
            # Trigger render once enough post-peak buffered video exists (or max wait elapsed).
            if self._buffered_seconds >= (pending["peak_sec"] + post_wait) or (
                now_sec - pending["triggered_at"] >= post_wait + 4.0
            ):
                self._pending_peak = None
                self._last_auto_clip_at = now_sec
                min_s = float(self.record.get("min_clip_seconds", 20))
                max_s = float(self.record.get("max_clip_seconds", 55))
                pre_pad = max(min_s - post_wait, min(max_s * 0.65, 24.0))
                start_sec = max(0.0, pending["peak_sec"] - pre_pad)
                end_sec = min(self._buffered_seconds, pending["peak_sec"] + post_wait)
                if end_sec - start_sec >= 4.0:
                    self._spawn_clip_render(
                        start_sec=start_sec,
                        end_sec=end_sec,
                        trigger_type=pending["trigger_type"],
                        chat_snap=pending["chat_snap"],
                    )

    # ------------------------------------------------------------------
    # Instant & Auto Clip Extraction + Context Scoring
    # ------------------------------------------------------------------

    def trigger_instant_clip(
        self,
        *,
        lookback_seconds: float = 45.0,
        title: str = "",
    ) -> Dict[str, Any]:
        """Immediately extract and score the last `lookback_seconds` of live buffer."""
        segs = self._ingestor.list_segments() if self._ingestor else []
        available_end = float((segs[-1][0] + 1) * self.segment_seconds) if segs else self._buffered_seconds
        available_end = max(available_end, self._buffered_seconds)
        if available_end < 1.0:
            raise RuntimeError("Live ring buffer does not have completed video segments yet.")
        lookback = max(6.0, min(180.0, float(lookback_seconds)))
        start_sec = max(0.0, available_end - lookback)
        snap = self.chat_tracker.snapshot(self.stream_clock_sec())
        return self._spawn_clip_render(
            start_sec=start_sec,
            end_sec=available_end,
            trigger_type="manual_instant",
            chat_snap=snap,
            title_hint=title,
        )

    def _spawn_clip_render(
        self,
        *,
        start_sec: float,
        end_sec: float,
        trigger_type: str,
        chat_snap: Dict[str, Any],
        title_hint: str = "",
    ) -> Dict[str, Any]:
        # Snap clip start cleanly to nearest transcript segment boundary within +-4s.
        with self._lock:
            t_segs = list(self._transcript_segments)
        for seg in t_segs:
            st = float(seg.get("start", 0.0))
            if abs(st - start_sec) <= 4.0:
                start_sec = max(0.0, st)
                break

        clip_rec = peakclips_db.create_live_clip(
            {
                "session_id": self.session_id,
                "title": title_hint or f"Live {trigger_type.replace('_', ' ').title()}",
                "trigger_type": trigger_type,
                "stream_start_sec": round(start_sec, 2),
                "stream_end_sec": round(end_sec, 2),
                "duration_sec": round(max(1.0, end_sec - start_sec), 2),
                "status": "rendering",
            }
        )
        self._emit_event({"type": "clip_rendering", "clip": clip_rec})
        th = threading.Thread(
            target=self._render_clip_worker,
            args=(clip_rec["clip_id"], start_sec, end_sec, trigger_type, chat_snap, title_hint),
            daemon=True,
            name=f"live-render-{clip_rec['clip_id']}",
        )
        th.start()
        return clip_rec

    def _render_clip_worker(
        self,
        clip_id: str,
        start_sec: float,
        end_sec: float,
        trigger_type: str,
        chat_snap: Dict[str, Any],
        title_hint: str,
    ) -> None:
        concat_txt = None
        try:
            segs = self._ingestor.list_segments() if self._ingestor else []
            first_idx = max(0, int(start_sec // self.segment_seconds))
            last_idx = max(first_idx, int(end_sec // self.segment_seconds))
            chosen = [(idx, p) for idx, p in segs if first_idx <= idx <= last_idx and os.path.exists(p)]
            if not chosen:
                raise RuntimeError("No buffered TS segments found for requested clip window.")

            rel_start = max(0.0, start_sec - (chosen[0][0] * self.segment_seconds))
            dur = max(2.0, end_sec - start_sec)

            job_id = f"live_{self.session_id}_{clip_id}"
            job_dir = os.path.join(self.jobs_root, job_id)
            os.makedirs(job_dir, exist_ok=True)

            out_name = f"{clip_id}.mp4"
            out_path = os.path.join(self.clips_dir, out_name)
            job_clip_path = os.path.join(job_dir, out_name)
            thumb_path = os.path.join(self.clips_dir, f"{clip_id}.jpg")

            fd, concat_txt = tempfile.mkstemp(prefix="peakclips_concat_", suffix=".txt")
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                for _, p in chosen:
                    safe_p = p.replace("\\", "/").replace("'", "'\\''")
                    fh.write(f"file '{safe_p}'\n")

            cfg = self.record.get("config") or {}
            out_fmt = str(cfg.get("output_format") or "horizontal").lower()
            vf_args: List[str] = []
            if out_fmt == "vertical":
                vf_args = ["-vf", "crop=ih*9/16:ih,scale=720:1280"]

            cmd = [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                concat_txt,
                "-ss",
                f"{rel_start:.3f}",
                "-t",
                f"{dur:.3f}",
                *vf_args,
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "22",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-movflags",
                "+faststart",
                out_path,
            ]
            subprocess.run(cmd, check=True, capture_output=True, timeout=90)
            shutil.copy2(out_path, job_clip_path)

            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-v",
                    "error",
                    "-ss",
                    f"{min(2.0, dur / 2):.2f}",
                    "-i",
                    out_path,
                    "-frames:v",
                    "1",
                    thumb_path,
                ],
                check=False,
                capture_output=True,
                timeout=15,
            )

            # Gather window transcript & audio/chat metrics for context evaluation.
            with self._lock:
                clip_segs = [
                    s
                    for s in self._transcript_segments
                    if float(s.get("end", 0.0)) >= start_sec and float(s.get("start", 0.0)) <= end_sec
                ]
                audio_slice = [
                    float(self._audio_bins[k].get("score", 0.0))
                    for k in range(int(start_sec), int(end_sec) + 1)
                    if k in self._audio_bins
                ]
            transcript_excerpt = " ".join(s.get("text", "") for s in clip_segs).strip()
            audio_score_100 = (max(audio_slice, default=0.5) * 100.0)
            chat_exp_100 = float(chat_snap.get("explosion_score", 0.0) or 0.0)

            review = self._ai_review_clip(
                transcript_excerpt=transcript_excerpt,
                chat_snap=chat_snap,
                trigger_type=trigger_type,
                duration=dur,
                title_hint=title_hint,
            )
            hook_100 = float(review["hook_score"])
            emotion_100 = max(float(review["emotion_score"]), audio_score_100 * 0.85, chat_exp_100 * 0.85)
            ctx_100 = float(review["context_completeness_score"])
            overall = round(
                min(
                    99.0,
                    hook_100 * 0.25 + emotion_100 * 0.28 + ctx_100 * 0.22 + max(chat_exp_100, audio_score_100) * 0.25,
                ),
                1,
            )
            scores = {
                "overall": overall,
                "hook": round(hook_100, 1),
                "context_completeness": round(ctx_100, 1),
                "emotion": round(emotion_100, 1),
                "chat_explosion": round(chat_exp_100, 1),
                "visual": 72.0,
            }
            chat_summary = (
                f"Chat surged to {chat_snap.get('mps', 0):.1f} msg/s ({chat_exp_100:.0f}/100 explosion)."
                if chat_exp_100 >= 40.0
                else ""
            )

            # Write standard Peakclips-compatible job metadata so ClipEditor/Subtitles/Hooks work too!
            local_transcript = {
                "language": (self.creator_profile or {}).get("language", "en"),
                "segments": [
                    {
                        "start": max(0.0, round(float(s["start"]) - start_sec, 2)),
                        "end": max(0.1, round(float(s["end"]) - start_sec, 2)),
                        "text": s["text"],
                        "words": [
                            {
                                "word": w["word"],
                                "start": max(0.0, round(float(w["start"]) - start_sec, 2)),
                                "end": max(0.05, round(float(w["end"]) - start_sec, 2)),
                            }
                            for w in (s.get("words") or [])
                        ],
                    }
                    for s in clip_segs
                ],
            }
            meta_file = os.path.join(job_dir, f"{clip_id}_metadata.json")
            with open(meta_file, "w", encoding="utf-8") as mf:
                json.dump(
                    {
                        "source_video": out_name,
                        "output_format": out_fmt,
                        "transcript": local_transcript,
                        "shorts": [
                            {
                                "start": 0.0,
                                "end": round(dur, 2),
                                "predicted_score": round(overall / 100.0, 2),
                                "video_title_for_youtube_short": review["title"],
                                "video_description_for_tiktok": review["context_summary"],
                                "video_description_for_instagram": review["context_summary"],
                                "viral_hook_text": review["viral_hook_text"],
                                "why": review["why"],
                                "scores": scores,
                                "clip_category": review["clip_category"],
                                "context_summary": review["context_summary"],
                                "chat_reaction_summary": chat_summary,
                                "peak_chat_messages": chat_snap.get("top_messages") or [],
                                "video_path": job_clip_path,
                            }
                        ],
                    },
                    mf,
                    indent=2,
                    ensure_ascii=False,
                )

            video_url = f"/api/live/{self.session_id}/clip/{out_name}"
            thumb_url = f"/api/live/{self.session_id}/clip/{clip_id}.jpg" if os.path.exists(thumb_path) else ""
            updated = peakclips_db.update_live_clip(
                clip_id,
                {
                    "job_id": job_id,
                    "title": review["title"],
                    "overall_score": overall,
                    "scores": scores,
                    "clip_category": review["clip_category"],
                    "why": review["why"],
                    "context_summary": review["context_summary"],
                    "chat_reaction_summary": chat_summary,
                    "transcript_excerpt": transcript_excerpt[:600],
                    "video_path": out_path,
                    "video_url": video_url,
                    "thumbnail_url": thumb_url,
                    "status": "ready",
                },
            )
            try:
                import peakclips.publishing.publisher as social_publisher
                pub_res = social_publisher.handle_job_auto_publish(
                    f"live_{self.session_id}",
                    live_clip={
                        **(updated or {}),
                        "filename": out_name,
                        "file_path": out_path,
                        "url": video_url,
                        "hook_text": review.get("viral_hook_text") or "",
                        "description": review.get("context_summary") or "",
                    },
                    owner_id=self.record.get("owner_id") or None,
                )
                if pub_res.get("enabled"):
                    self._emit_event({"type": "clip_auto_published", "clip_id": clip_id, "queued": pub_res.get("queued", 0)})
            except Exception as _live_pub_exc:
                log.warning("Live clip auto-publish hook failed: %s", _live_pub_exc)
            self._emit_event({"type": "clip_ready", "clip": updated})
        except Exception as exc:
            failed = peakclips_db.update_live_clip(clip_id, {"status": "failed", "why": str(exc)})
            self._emit_event({"type": "clip_failed", "clip": failed, "error": str(exc)})
        finally:
            if concat_txt and os.path.exists(concat_txt):
                try:
                    os.remove(concat_txt)
                except OSError:
                    pass

    def _ai_review_clip(
        self,
        *,
        transcript_excerpt: str,
        chat_snap: Dict[str, Any],
        trigger_type: str,
        duration: float,
        title_hint: str,
    ) -> Dict[str, Any]:
        cfg = ai_router.resolve_runtime_config(config_override=self._ai_config)
        if ai_router.active(cfg) and (transcript_excerpt or chat_snap.get("top_messages")):
            creator_info = format_creator_context(self.creator_profile, self.record.get("content_focus", ""))
            prompt = (
                f"Generate metadata & quality scores for a {duration:.1f}s livestream highlight clip.\n"
                f"Stream Title: {self.record.get('title', '')}\n"
                f"Trigger: {trigger_type} (Chat explosion {chat_snap.get('explosion_score', 0):.0f}/100, {chat_snap.get('mps', 0):.1f} msg/s)\n"
                f"{creator_info['prompt_block']}\n"
                f"Transcript: {transcript_excerpt[:1400] or '(no dialogue captured)'}\n"
                f"Top Chat Reactions: {'; '.join(chat_snap.get('top_messages') or [])}\n"
                "Return LiveClipAIReview JSON with a punchy title, viral hook text, clip_category, context_summary, why, and 0-100 scores."
            )
            try:
                ans, _ = ai_router.generate_json(prompt, LiveClipAIReview, task_role="live_clip", config=cfg, timeout=20.0)
                if title_hint:
                    ans["title"] = title_hint
                return ans
            except Exception:
                pass

        return LiveClipAIReview(
            title=title_hint or (f"Chat Explosion ({chat_snap.get('mps', 0):.1f}/s)" if chat_snap.get("explosion_score", 0) >= 60 else "Live Peak Moment"),
            viral_hook_text=(transcript_excerpt[:65] if transcript_excerpt else "WAIT FOR THIS MOMENT"),
            clip_category="Chat Explosion" if chat_snap.get("explosion_score", 0) >= 60 else "Live Highlight",
            context_summary=(
                transcript_excerpt[:180]
                or f"Triggered by {trigger_type.replace('_', ' ')} at {chat_snap.get('explosion_score', 0):.0f}/100 chat heat."
            ),
            why="High real-time signal spike captured from live stream buffer.",
            hook_score=80.0,
            emotion_score=max(72.0, float(chat_snap.get("explosion_score", 0.0))),
            context_completeness_score=76.0 if transcript_excerpt else 65.0,
        ).model_dump()


class LiveStreamManager:
    """Singleton registry coordinating active LiveSessionRunners."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._runners: Dict[str, LiveSessionRunner] = {}

    def start_session(
        self,
        payload: Dict[str, Any],
        *,
        output_root: Optional[str] = None,
        jobs_root: Optional[str] = None,
        realtime_pacing: Optional[bool] = None,
        segment_seconds: int = 4,
        ai_config: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        sess = peakclips_db.create_live_session(payload)
        runner = LiveSessionRunner(
            sess,
            output_root=output_root,
            jobs_root=jobs_root,
            segment_seconds=segment_seconds,
            ai_config=ai_config,
        )
        with self._lock:
            self._runners[sess["session_id"]] = runner
        return runner.start(realtime_pacing=realtime_pacing)

    def get_runner(self, session_id: str) -> Optional[LiveSessionRunner]:
        with self._lock:
            return self._runners.get(session_id)

    def stop_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        runner = self.get_runner(session_id)
        if runner:
            return runner.stop()
        return peakclips_db.update_live_session(
            session_id,
            {"status": "stopped", "ended_at": peakclips_db.utc_now_iso()},
        )

    def stop_all(self) -> None:
        with self._lock:
            runners = list(self._runners.values())
        for r in runners:
            try:
                r.stop()
            except Exception:
                pass


_MANAGER = LiveStreamManager()


def get_live_manager() -> LiveStreamManager:
    return _MANAGER
