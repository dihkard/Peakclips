"""FFmpeg live stream ingestor writing an HLS/MPEG-TS rolling ring buffer.

Resolves Twitch, YouTube Live, Kick, direct HLS/HTTP, local MP4 test streams,
or OBS RTMP push inputs into continuous numbered `.ts` segments + `index.m3u8`.
"""

from __future__ import annotations

import glob
import os
import re
import subprocess
import threading
from typing import Any, Dict, List, Optional, Tuple

import peakclips.video.ffmpeg as ffmpeg_utils  # noqa: F401 - ensures ffmpeg/ffprobe on PATH

_SAFE_KEY_RE = re.compile(r"[^a-zA-Z0-9_-]+")


def resolve_stream_input(
    platform: str,
    source_url: str,
    *,
    session_id: str = "",
    rtmp_port: int = 1935,
) -> Dict[str, Any]:
    """Resolve platform/URL into FFmpeg `-i` arguments and optional ingest URL."""
    plat = (platform or "hls").strip().lower()
    url = (source_url or "").strip()

    if plat == "rtmp":
        stream_key = _SAFE_KEY_RE.sub("", session_id or "peakclips")[:24] or "peakclips"
        port = max(1025, min(65535, int(rtmp_port or 1935)))
        listen_url = f"rtmp://0.0.0.0:{port}/live/{stream_key}"
        obs_server = f"rtmp://localhost:{port}/live"
        return {
            "inputs": [listen_url],
            "is_rtmp_listen": True,
            "is_local_realtime": False,
            "ingest_url": obs_server,
            "stream_key": stream_key,
        }

    if plat == "local_file" or (url and os.path.exists(url)):
        if not os.path.exists(url):
            raise FileNotFoundError(f"Local stream source not found: {url}")
        return {
            "inputs": [os.path.abspath(url)],
            "is_rtmp_listen": False,
            "is_local_realtime": True,
            "ingest_url": "",
            "stream_key": "",
        }

    if url.lower().endswith(".m3u8") or url.startswith(("rtmp://", "rtsp://", "srt://", "udp://")):
        return {
            "inputs": [url],
            "is_rtmp_listen": False,
            "is_local_realtime": False,
            "ingest_url": "",
            "stream_key": "",
        }

    if not url:
        raise ValueError("A live stream URL or file path is required (except RTMP ingest).")

    # Use yt-dlp to obtain the direct stream media URL cleanly without downloading.
    cmd = [
        "yt-dlp",
        "--no-warnings",
        "-g",
        "-f",
        "best[height<=1080]/bestvideo[height<=1080]+bestaudio/best",
        url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False, timeout=30)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "yt-dlp failed").strip()
        raise RuntimeError(f"Unable to resolve live stream URL: {err[:240]}")

    resolved_urls = [line.strip() for line in (res.stdout or "").splitlines() if line.strip()]
    if not resolved_urls:
        raise RuntimeError("yt-dlp returned no playable stream URLs.")

    return {
        "inputs": resolved_urls[:2],
        "is_rtmp_listen": False,
        "is_local_realtime": False,
        "ingest_url": "",
        "stream_key": "",
    }


def extract_chat_target(platform: str, source_url: str, chat_source: str = "") -> Tuple[str, str]:
    """Infer `(chat_platform, target)` from URL if `chat_source` is omitted."""
    plat = (platform or "").strip().lower()
    explicit = (chat_source or "").strip()
    url = (source_url or "").strip()

    if explicit.lower() == "none":
        return "none", ""
    if explicit:
        return plat, explicit

    m_tw = re.search(r"twitch\.tv/([a-zA-Z0-9_]+)", url, re.IGNORECASE)
    if m_tw:
        return "twitch", m_tw.group(1).lower()

    m_kick = re.search(r"kick\.com/([a-zA-Z0-9_-]+)", url, re.IGNORECASE)
    if m_kick:
        return "kick", m_kick.group(1).lower()

    if "youtube.com" in url.lower() or "youtu.be" in url.lower():
        return "youtube", url

    return plat, ""


class LiveIngestProcess:
    """Manages the FFmpeg HLS segment writer and prunes segments beyond max retention."""

    def __init__(
        self,
        *,
        buffer_dir: str,
        resolved_input: Dict[str, Any],
        segment_seconds: int = 4,
        max_buffer_segments: int = 450,  # ~30 minutes of 4s segments
        realtime_pacing: bool = True,
    ) -> None:
        self.buffer_dir = os.path.abspath(buffer_dir)
        self.resolved_input = resolved_input
        self.segment_seconds = max(2, int(segment_seconds))
        self.max_buffer_segments = max(10, int(max_buffer_segments))
        self.realtime_pacing = realtime_pacing
        self._proc: Optional[subprocess.Popen[bytes]] = None
        self._stop = threading.Event()
        self._stderr_tail: List[str] = []

    def build_command(self) -> List[str]:
        os.makedirs(self.buffer_dir, exist_ok=True)
        seg_pattern = os.path.join(self.buffer_dir, "seg_%06d.ts")
        playlist_path = os.path.join(self.buffer_dir, "index.m3u8")

        inputs = self.resolved_input["inputs"]
        first_src = str(inputs[0]).lower()
        is_http = first_src.startswith(("http://", "https://"))

        cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "warning"]
        if self.resolved_input.get("is_local_realtime") and self.realtime_pacing:
            cmd.append("-re")
        elif is_http and not self.resolved_input.get("is_rtmp_listen"):
            cmd.extend(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5"])

        if self.resolved_input.get("is_rtmp_listen"):
            cmd.extend(["-listen", "1", "-f", "flv", "-i", inputs[0]])
        else:
            for src in inputs:
                cmd.extend(["-i", src])
            if len(inputs) == 2:
                cmd.extend(["-map", "0:v:0", "-map", "1:a:0"])

        # Transcode to consistent H.264/AAC MPEG-TS keyframes cleanly aligned on segment_seconds
        # so instant cutting & browser HLS playback work regardless of input FPS.
        cmd.extend(
            [
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-tune",
                "zerolatency",
                "-force_key_frames",
                f"expr:gte(t,n_forced*{self.segment_seconds})",
                "-sc_threshold",
                "0",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-ar",
                "44100",
                "-ac",
                "2",
                "-f",
                "hls",
                "-hls_time",
                str(self.segment_seconds),
                "-hls_list_size",
                "45",
                "-hls_flags",
                "omit_endlist",
                "-hls_segment_filename",
                seg_pattern,
                playlist_path,
            ]
        )
        return cmd

    def start(self) -> None:
        if self._proc is not None:
            return
        cmd = self.build_command()
        self._proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        t = threading.Thread(target=self._drain_stderr, daemon=True, name="live-ffmpeg-stderr")
        t.start()

    def _drain_stderr(self) -> None:
        if not self._proc or not self._proc.stderr:
            return
        for raw in iter(self._proc.stderr.readline, b""):
            if self._stop.is_set():
                break
            line = raw.decode("utf-8", errors="ignore").strip()
            if line:
                self._stderr_tail.append(line)
                if len(self._stderr_tail) > 30:
                    self._stderr_tail.pop(0)

    def poll(self) -> Optional[int]:
        if self._proc is None:
            return None
        return self._proc.poll()

    def stderr_summary(self) -> str:
        return " | ".join(self._stderr_tail[-5:])

    def list_segments(self) -> List[Tuple[int, str]]:
        """Return sorted `(seg_index, abs_path)` list for `.ts` files on disk."""
        pattern = os.path.join(self.buffer_dir, "seg_*.ts")
        items: List[Tuple[int, str]] = []
        for path in glob.glob(pattern):
            base = os.path.basename(path)
            m = re.match(r"seg_(\d+)\.ts$", base)
            if m:
                items.append((int(m.group(1)), path))
        items.sort(key=lambda pair: pair[0])
        return items

    def prune_old_segments(self, keep_min_idx: Optional[int] = None) -> None:
        segs = self.list_segments()
        if len(segs) <= self.max_buffer_segments:
            return
        overflow = len(segs) - self.max_buffer_segments
        for idx, path in segs[:overflow]:
            if keep_min_idx is not None and idx >= keep_min_idx:
                continue
            try:
                os.remove(path)
            except OSError:
                pass

    def stop(self) -> None:
        self._stop.set()
        if self._proc is not None:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=5)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
            self._proc = None
