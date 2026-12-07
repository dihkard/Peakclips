"""Multi-modal pre-selection signal extraction for Peakclips.

Extracts 1-second resolution acoustic energy spikes, dramatic pauses before
payoffs, speech cadence & rhetorical cues, scene cuts, and visual motion deltas
so clip selection combines text understanding with real audio/visual evidence.
"""

from __future__ import annotations

import array
import math
import os
import re
import statistics
import subprocess
from typing import Any, Dict, List, Optional, Sequence, Tuple

import peakclips.video.ffmpeg as ffmpeg_utils  # noqa: F401 - ensures ffmpeg/ffprobe on PATH

_SURPRISE_MARKERS_RE = re.compile(
    r"(?:"
    r"\b(?:wait|what|literally|actually|honestly|secret|insane|crazy|unbelievable|"
    r"listen|watch|never|always|mistake|truth|broken|clutch|no way|bro)\b|"
    r"(?:مستحيل|والله|تخيل|اسمع|شوف|الحقيقة|مجنون|خطير|انتبه|كارثة|ليش|كيف)"
    r")",
    re.IGNORECASE,
)


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def _robust_z(values: Sequence[float]) -> List[float]:
    if not values:
        return []
    if len(values) == 1:
        return [0.0]
    med = statistics.median(values)
    abs_devs = [abs(v - med) for v in values]
    mad = statistics.median(abs_devs)
    mean = statistics.fmean(values)
    std = statistics.pstdev(values)
    scale = max(mad * 1.4826, std, 1e-6)
    return [(v - med) / scale for v in values]


def compute_audio_energy_profile(
    media_path: str,
    duration: float,
    *,
    bin_sec: float = 1.0,
    sample_rate: int = 8000,
) -> List[Dict[str, Any]]:
    """Compute per-bin RMS audio energy, z-scores, and silence-to-burst drops.

    Decodes mono 16-bit PCM via FFmpeg stdout streaming with zero temp files.
    """
    n_bins = max(1, int(math.ceil(max(0.0, float(duration)) / bin_sec)))
    zeros = [
        {"t": round(i * bin_sec, 2), "rms": 0.0, "z": 0.0, "pause_drop": 0.0, "score": 0.0}
        for i in range(n_bins)
    ]
    if not media_path or not os.path.exists(media_path):
        return zeros

    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        media_path,
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(sample_rate),
        "-f",
        "s16le",
        "pipe:1",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, check=False, timeout=180)
    except Exception:
        return zeros

    pcm = proc.stdout or b""
    if len(pcm) < 4:
        return zeros

    samples_per_bin = max(1, int(sample_rate * bin_sec))
    bytes_per_bin = samples_per_bin * 2
    rms_vals: List[float] = []

    for i in range(n_bins):
        start = i * bytes_per_bin
        chunk = pcm[start : start + bytes_per_bin]
        if len(chunk) < 2:
            rms_vals.append(0.0)
            continue
        if len(chunk) % 2:
            chunk = chunk[:-1]
        arr = array.array("h")
        arr.frombytes(chunk)
        n = len(arr)
        if n == 0:
            rms_vals.append(0.0)
            continue
        sq = sum(s * s for s in arr)
        rms = math.sqrt(sq / n) / 32768.0
        rms_vals.append(rms)

    z_vals = _robust_z(rms_vals)
    med_rms = statistics.median(rms_vals) if rms_vals else 0.0

    profile: List[Dict[str, Any]] = []
    for i in range(n_bins):
        rms = rms_vals[i]
        z = z_vals[i]
        # Look for a quiet beat 1..3 bins prior followed by a sudden vocal/SFX surge.
        pre_window = rms_vals[max(0, i - 3) : i]
        pause_drop = 0.0
        if pre_window and med_rms > 1e-5:
            pre_min = min(pre_window)
            if pre_min < med_rms * 0.55 and z > 1.0:
                pause_drop = _clamp01((rms - pre_min) / max(med_rms * 2.5, 1e-4))
        energy_score = _clamp01((max(0.0, z) / 3.5) * 0.78 + pause_drop * 0.22)
        profile.append(
            {
                "t": round(i * bin_sec, 2),
                "rms": round(rms, 5),
                "z": round(z, 3),
                "pause_drop": round(pause_drop, 3),
                "score": round(energy_score, 3),
            }
        )
    return profile


def compute_speech_dynamics(
    transcript: Dict[str, Any],
    duration: float,
    *,
    bin_sec: float = 1.0,
) -> List[Dict[str, Any]]:
    """Measure speaking pace bursts, punctuation emphasis, and cue density."""
    n_bins = max(1, int(math.ceil(max(0.0, float(duration)) / bin_sec)))
    word_counts = [0] * n_bins
    cue_scores = [0.0] * n_bins

    segments = transcript.get("segments") or []
    for seg in segments:
        words = seg.get("words") or []
        seg_text = str(seg.get("text") or "")
        seg_start = float(seg.get("start", 0.0) or 0.0)
        seg_end = float(seg.get("end", seg_start + 1.0) or (seg_start + 1.0))

        punct_bonus = 0.0
        if "?" in seg_text or "؟" in seg_text:
            punct_bonus += 0.22
        if "!" in seg_text:
            punct_bonus += 0.28
        matches = _SURPRISE_MARKERS_RE.findall(seg_text)
        if matches:
            punct_bonus += min(0.45, 0.18 * len(matches))

        if words:
            for w in words:
                ws = float(w.get("start", seg_start) or seg_start)
                idx = min(n_bins - 1, max(0, int(ws / bin_sec)))
                word_counts[idx] += 1
        else:
            # Distribute segment words evenly when word timestamps are absent.
            tokens = seg_text.split()
            if tokens:
                span = max(0.5, seg_end - seg_start)
                for k in range(len(tokens)):
                    wt = seg_start + (k / len(tokens)) * span
                    idx = min(n_bins - 1, max(0, int(wt / bin_sec)))
                    word_counts[idx] += 1

        if punct_bonus > 0:
            s_idx = min(n_bins - 1, max(0, int(seg_start / bin_sec)))
            e_idx = min(n_bins - 1, max(s_idx, int(seg_end / bin_sec)))
            for idx in range(s_idx, e_idx + 1):
                cue_scores[idx] = max(cue_scores[idx], min(1.0, punct_bonus))

    wps_vals = [c / bin_sec for c in word_counts]
    z_vals = _robust_z(wps_vals)
    out: List[Dict[str, Any]] = []
    for i in range(n_bins):
        wps = wps_vals[i]
        cadence_score = _clamp01(max(0.0, z_vals[i]) / 3.0) if wps > 0 else 0.0
        combined = _clamp01(cadence_score * 0.55 + cue_scores[i] * 0.45)
        out.append(
            {
                "t": round(i * bin_sec, 2),
                "wps": round(wps, 2),
                "cues": round(cue_scores[i], 3),
                "score": round(combined, 3),
            }
        )
    return out


def compute_visual_motion_profile(
    media_path: str,
    duration: float,
    *,
    scenes: Optional[Sequence[Tuple[float, float]]] = None,
    bin_sec: float = 1.0,
    sample_motion: bool = True,
) -> List[Dict[str, Any]]:
    """Estimate visual excitement via shot-cut cadence and optional pixel deltas."""
    n_bins = max(1, int(math.ceil(max(0.0, float(duration)) / bin_sec)))
    cut_counts = [0] * n_bins

    if scenes:
        for start, _end in scenes:
            if start > 0.2:
                idx = min(n_bins - 1, max(0, int(float(start) / bin_sec)))
                cut_counts[idx] += 1

    motion_vals = [0.0] * n_bins
    # Skip expensive full-video frame decoding on extremely long VODs (>45 min) unless sampled lightly.
    if sample_motion and media_path and os.path.exists(media_path) and duration > 0 and duration <= 2700:
        try:
            import cv2
            import numpy as np

            cap = cv2.VideoCapture(media_path)
            if cap.isOpened():
                fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
                step = max(1, int(round(fps * bin_sec)))
                prev_small = None
                frame_idx = 0
                while True:
                    ret = cap.grab()
                    if not ret:
                        break
                    if frame_idx % step == 0:
                        ok, frame = cap.retrieve()
                        if not ok or frame is None:
                            break
                        sec_idx = min(n_bins - 1, int((frame_idx / fps) / bin_sec))
                        small = cv2.resize(
                            cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY),
                            (64, 36),
                            interpolation=cv2.INTER_AREA,
                        )
                        if prev_small is not None:
                            diff = float(np.mean(cv2.absdiff(small, prev_small))) / 255.0
                            motion_vals[sec_idx] = max(motion_vals[sec_idx], min(1.0, diff * 4.5))
                        prev_small = small
                    frame_idx += 1
                cap.release()
        except Exception:
            pass

    out: List[Dict[str, Any]] = []
    for i in range(n_bins):
        # Smooth cut density across +-2s neighborhood so pacing feels continuous.
        lo = max(0, i - 2)
        hi = min(n_bins, i + 3)
        local_cuts = sum(cut_counts[lo:hi])
        cut_score = _clamp01(local_cuts / 3.0)
        motion = motion_vals[i]
        vis_score = _clamp01(motion * 0.65 + cut_score * 0.35) if any(motion_vals) else cut_score
        out.append(
            {
                "t": round(i * bin_sec, 2),
                "cuts": cut_counts[i],
                "motion": round(motion, 3),
                "score": round(vis_score, 3),
            }
        )
    return out


def extract_window_keyframes(
    media_path: str,
    timestamps: Sequence[float],
    *,
    max_width: int = 512,
    max_frames: int = 6,
) -> List[bytes]:
    """Extract small JPEG keyframes at requested seconds for VLM inspection."""
    if not media_path or not os.path.exists(media_path) or not timestamps:
        return []
    selected = sorted({max(0.0, float(t)) for t in timestamps})[:max_frames]
    frames: List[bytes] = []
    try:
        import cv2

        cap = cv2.VideoCapture(media_path)
        if cap.isOpened():
            for ts in selected:
                cap.set(cv2.CAP_PROP_POS_MSEC, ts * 1000.0)
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                h, w = frame.shape[:2]
                if w > max_width and w > 0:
                    nh = max(2, int(round(h * (max_width / w))))
                    frame = cv2.resize(frame, (max_width, nh), interpolation=cv2.INTER_AREA)
                ok_enc, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 75])
                if ok_enc:
                    frames.append(bytes(buf))
            cap.release()
            return frames
    except Exception:
        pass

    # FFmpeg fallback if OpenCV cannot seek the container cleanly.
    for ts in selected:
        cmd = [
            "ffmpeg",
            "-v",
            "error",
            "-ss",
            f"{ts:.3f}",
            "-i",
            media_path,
            "-frames:v",
            "1",
            "-vf",
            f"scale='min({max_width},iw)':-2",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "pipe:1",
        ]
        try:
            res = subprocess.run(cmd, capture_output=True, check=False, timeout=15)
            if res.returncode == 0 and res.stdout:
                frames.append(res.stdout)
        except Exception:
            continue
    return frames


def build_multimodal_timeline(
    duration: float,
    *,
    audio_profile: Optional[Sequence[Dict[str, Any]]] = None,
    speech_profile: Optional[Sequence[Dict[str, Any]]] = None,
    visual_profile: Optional[Sequence[Dict[str, Any]]] = None,
    chat_timeline: Optional[Sequence[Dict[str, Any]]] = None,
    viewer_heat_bins: Optional[Sequence[float]] = None,
    bin_sec: float = 1.0,
) -> Dict[str, Any]:
    """Fuse acoustic, speech, visual, chat explosion, and viewer signals per second."""
    n_bins = max(1, int(math.ceil(max(0.0, float(duration)) / bin_sec)))
    has_chat = bool(chat_timeline and any(float(b.get("score", 0.0)) > 0 for b in chat_timeline))
    has_viewer = bool(viewer_heat_bins and any(float(v) > 0 for v in viewer_heat_bins))

    if has_chat:
        weights = {"audio": 0.27, "speech": 0.23, "visual": 0.14, "chat": 0.36}
    else:
        weights = {"audio": 0.38, "speech": 0.38, "visual": 0.24, "chat": 0.0}

    bins: List[Dict[str, Any]] = []
    for i in range(n_bins):
        a = float(audio_profile[i]["score"]) if audio_profile and i < len(audio_profile) else 0.0
        p = float(audio_profile[i].get("pause_drop", 0.0)) if audio_profile and i < len(audio_profile) else 0.0
        s = float(speech_profile[i]["score"]) if speech_profile and i < len(speech_profile) else 0.0
        v = float(visual_profile[i]["score"]) if visual_profile and i < len(visual_profile) else 0.0
        c = float(chat_timeline[i]["score"]) if chat_timeline and i < len(chat_timeline) else 0.0
        c_mps = float(chat_timeline[i].get("mps", 0.0)) if chat_timeline and i < len(chat_timeline) else 0.0
        vh = _clamp01(float(viewer_heat_bins[i])) if viewer_heat_bins and i < len(viewer_heat_bins) else 0.0

        base_fused = (
            a * weights["audio"]
            + s * weights["speech"]
            + v * weights["visual"]
            + c * weights["chat"]
        )
        # Multi-signal coincidence bonus: audio spike + chat/speech together = genuine climax.
        active_high = sum(1 for val in (a, s, c) if val >= 0.55)
        synergy = 0.12 if active_high >= 2 else 0.0
        viewer_bonus = 0.15 * vh if has_viewer else 0.0
        fused = _clamp01(base_fused + synergy + viewer_bonus)

        bins.append(
            {
                "t": round(i * bin_sec, 2),
                "audio": round(a, 3),
                "pause_drop": round(p, 3),
                "speech": round(s, 3),
                "visual": round(v, 3),
                "chat": round(c, 3),
                "chat_mps": round(c_mps, 2),
                "viewer": round(vh, 3),
                "fused": round(fused, 3),
            }
        )

    audio_peaks = sum(1 for b in bins if b["audio"] >= 0.65)
    chat_bursts = sum(1 for b in bins if b["chat"] >= 0.60)
    top_moments = sorted(bins, key=lambda b: b["fused"], reverse=True)[:8]

    # Downsample timeline for UI rendering if video is multi-hour (> 3600 points).
    ui_step = max(1, len(bins) // 1800)
    compact_bins = (
        bins
        if ui_step == 1
        else [
            {
                "t": bins[j]["t"],
                "audio": max(b["audio"] for b in bins[j : j + ui_step]),
                "speech": max(b["speech"] for b in bins[j : j + ui_step]),
                "visual": max(b["visual"] for b in bins[j : j + ui_step]),
                "chat": max(b["chat"] for b in bins[j : j + ui_step]),
                "fused": max(b["fused"] for b in bins[j : j + ui_step]),
            }
            for j in range(0, len(bins), ui_step)
        ]
    )

    return {
        "bin_sec": bin_sec,
        "duration": round(float(duration), 2),
        "weights": weights,
        "bins": bins,
        "compact_bins": compact_bins,
        "summary": {
            "audio_peaks": audio_peaks,
            "chat_explosion_seconds": chat_bursts,
            "max_fused": round(max((b["fused"] for b in bins), default=0.0), 3),
            "avg_fused": round(statistics.fmean([b["fused"] for b in bins]) if bins else 0.0, 3),
            "top_moments": [{"t": m["t"], "fused": m["fused"], "chat": m["chat"], "audio": m["audio"]} for m in top_moments],
        },
    }
