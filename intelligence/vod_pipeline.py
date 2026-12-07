"""Peakclips VOD intelligence orchestration bridge for `main.py`.

Prepares multimodal signal timelines, VOD chat explosion analysis, creator
profile guidance, and global episode context, then enriches selected clips and
persists compact signal timelines into job metadata and SQLite.
"""

from __future__ import annotations

import json
import math
import os
import tempfile
from typing import Any, Dict, List, Optional, Sequence, Tuple

import peakclips.core.db as peakclips_db
from intelligence.chat_signals import (
    analyze_vod_chat,
    fetch_vod_chat_with_ytdlp,
)
from intelligence.clip_intelligence import (
    build_signal_rich_scoring_context,
    enrich_clips_intelligence,
    rank_windows_with_signals,
)
from intelligence.context_engine import build_episode_context
from intelligence.signals import (
    build_multimodal_timeline,
    compute_audio_energy_profile,
    compute_speech_dynamics,
    compute_visual_motion_profile,
    extract_window_keyframes,
)


def _viewer_clips_to_bins(viewer_clips: Optional[Sequence[Dict[str, Any]]], duration: float) -> List[float]:
    n_bins = max(1, int(math.ceil(max(0.0, float(duration)))))
    bins = [0.0] * n_bins
    if not viewer_clips:
        return bins
    for vc in viewer_clips:
        s = max(0, int(float(vc.get("start", 0.0))))
        e = min(n_bins - 1, int(float(vc.get("end", s))))
        views = max(1.0, float(vc.get("view_count", 1.0) or 1.0))
        weight = min(1.0, 0.35 + math.log10(views) * 0.18)
        for idx in range(s, e + 1):
            bins[idx] = min(1.0, bins[idx] + weight)
    return bins


def prepare_vod_intelligence(
    video_path: str,
    transcript_result: Dict[str, Any],
    duration: float,
    *,
    url: str = "",
    title: str = "",
    scenes: Optional[Sequence[Tuple[float, float]]] = None,
    viewer_clips: Optional[Sequence[Dict[str, Any]]] = None,
    creator_profile_id: str = "",
    content_focus: str = "",
    chat_file: str = "",
    fetch_live_chat: bool = False,
) -> Dict[str, Any]:
    """Compute pre-selection multimodal timeline, chat explosions, and global context."""
    profile_id = creator_profile_id or os.environ.get("PEAKCLIPS_CREATOR_PROFILE_ID", "").strip()
    focus = content_focus or os.environ.get("PEAKCLIPS_CONTENT_FOCUS", "").strip()
    chat_path = chat_file or os.environ.get("PEAKCLIPS_CHAT_FILE", "").strip()
    want_chat_fetch = fetch_live_chat or os.environ.get("PEAKCLIPS_FETCH_LIVE_CHAT", "").strip() in ("1", "true", "yes")

    creator_profile = peakclips_db.get_creator_profile(profile_id) if profile_id else None
    lag_sec = float((creator_profile or {}).get("chat_lag_seconds", 4.0) or 4.0)

    fetched_chat_dir = None
    if (not chat_path or not os.path.exists(chat_path)) and want_chat_fetch and url:
        fetched_chat_dir = tempfile.mkdtemp(prefix="peakclips_chat_")
        downloaded = fetch_vod_chat_with_ytdlp(url, fetched_chat_dir)
        if downloaded:
            chat_path = downloaded

    chat_analysis = analyze_vod_chat(chat_path, duration=duration, lag_seconds=lag_sec) if chat_path else None
    audio_profile = compute_audio_energy_profile(video_path, duration)
    speech_profile = compute_speech_dynamics(transcript_result, duration)
    visual_profile = compute_visual_motion_profile(video_path, duration, scenes=scenes)
    viewer_bins = _viewer_clips_to_bins(viewer_clips, duration)

    timeline = build_multimodal_timeline(
        duration,
        audio_profile=audio_profile,
        speech_profile=speech_profile,
        visual_profile=visual_profile,
        chat_timeline=(chat_analysis or {}).get("timeline"),
        viewer_heat_bins=viewer_bins,
    )

    episode_context = build_episode_context(
        transcript_result,
        duration,
        title=title,
        creator_profile=creator_profile,
        content_focus=focus,
        signal_summary=timeline.get("summary"),
    )

    return {
        "creator_profile": creator_profile,
        "content_focus": focus,
        "chat_analysis": chat_analysis,
        "timeline": timeline,
        "episode_context": episode_context,
    }


def boost_windows_for_scoring(
    windows: Sequence[Dict[str, Any]],
    transcript_result: Dict[str, Any],
    vod_intel: Optional[Dict[str, Any]],
    *,
    viewer_clips: Optional[Sequence[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """Attach multimodal ranking metadata and rich context text onto transcript windows."""
    if not vod_intel:
        return list(windows)
    ranked = rank_windows_with_signals(
        windows,
        vod_intel.get("timeline"),
        viewer_clips=viewer_clips,
        creator_profile=vod_intel.get("creator_profile"),
        content_focus=vod_intel.get("content_focus", ""),
        chat_analysis=vod_intel.get("chat_analysis"),
    )
    segments = transcript_result.get("segments") or []
    for win in ranked:
        win["intelligence_context"] = build_signal_rich_scoring_context(
            win,
            segments,
            episode_context=vod_intel.get("episode_context"),
            creator_profile=vod_intel.get("creator_profile"),
            content_focus=vod_intel.get("content_focus", ""),
        )
    return ranked


def finalize_clips_and_persist(
    video_path: str,
    clips: Sequence[Dict[str, Any]],
    transcript_result: Dict[str, Any],
    vod_intel: Optional[Dict[str, Any]],
    *,
    metadata_file: str = "",
    job_id: str = "",
    enable_vlm_check: bool = True,
) -> List[Dict[str, Any]]:
    """Compute multi-axis scores, save intelligence into metadata JSON and SQLite."""
    intel = vod_intel or {}
    enriched = enrich_clips_intelligence(
        clips,
        transcript_result,
        intel.get("timeline"),
        episode_context=intel.get("episode_context"),
        chat_analysis=intel.get("chat_analysis"),
        keyframes_fn=(lambda ts: extract_window_keyframes(video_path, ts)) if video_path and os.path.exists(video_path) else None,
        enable_vlm_check=enable_vlm_check,
    )

    timeline = intel.get("timeline") or {}
    chat_analysis = intel.get("chat_analysis") or {}
    episode_context = intel.get("episode_context") or {}

    compact_report = {
        "episode_context": episode_context,
        "signal_summary": {
            **(timeline.get("summary") or {}),
            "chat_bursts": len(chat_analysis.get("bursts") or []),
            "chat_total_messages": int(chat_analysis.get("total_messages", 0) or 0),
            "chat_peak_mps": float(chat_analysis.get("peak_mps", 0.0) or 0.0),
            "chat_peak_explosion": float(chat_analysis.get("peak_explosion_score", 0.0) or 0.0),
        },
        "signal_timeline": timeline.get("compact_bins") or [],
        "chat_bursts": (chat_analysis.get("bursts") or [])[:12],
    }

    if metadata_file and os.path.exists(metadata_file):
        try:
            with open(metadata_file, "r", encoding="utf-8") as fh:
                meta_obj = json.load(fh)
            if isinstance(meta_obj, dict):
                meta_obj.update(compact_report)
                # Merge intelligence fields into existing clip entries by index.
                existing_clips = meta_obj.get("shorts") or meta_obj.get("clips") or []
                for idx, c in enumerate(existing_clips):
                    if idx < len(enriched):
                        for k in (
                            "scores",
                            "clip_category",
                            "context_summary",
                            "chat_reaction_summary",
                            "peak_chat_messages",
                            "stitch_segments",
                            "needs_context_stitch",
                            "signal_breakdown",
                        ):
                            c[k] = enriched[idx].get(k)
                with open(metadata_file, "w", encoding="utf-8") as fh:
                    json.dump(meta_obj, fh, indent=2, ensure_ascii=False)
        except Exception:
            pass

    resolved_job_id = job_id or os.environ.get("PEAKCLIPS_JOB_ID", "").strip()
    if resolved_job_id:
        try:
            peakclips_db.upsert_job_record(
                resolved_job_id,
                {
                    "clips_count": len(enriched),
                    "episode_context": episode_context,
                    "signal_summary": compact_report["signal_summary"],
                    "metadata_path": metadata_file,
                },
            )
        except Exception:
            pass

    return enriched


def apply_intel_to_clips_data(
    clips_data: Dict[str, Any],
    video_path: str,
    transcript_result: Optional[Dict[str, Any]],
    vod_intel: Optional[Dict[str, Any]],
    *,
    enable_vlm_check: bool = True,
) -> Dict[str, Any]:
    """Attach intelligence reports & enriched clip scores directly into `clips_data`."""
    if not clips_data or not isinstance(clips_data, dict):
        return clips_data
    shorts = clips_data.get("shorts") or []
    tr = transcript_result or {"language": "none", "segments": []}
    intel = vod_intel or {}
    enriched = enrich_clips_intelligence(
        shorts,
        tr,
        intel.get("timeline"),
        episode_context=intel.get("episode_context"),
        chat_analysis=intel.get("chat_analysis"),
        keyframes_fn=(lambda ts: extract_window_keyframes(video_path, ts)) if video_path and os.path.exists(video_path) else None,
        enable_vlm_check=enable_vlm_check,
    )
    clips_data["shorts"] = enriched
    timeline = intel.get("timeline") or {}
    chat_analysis = intel.get("chat_analysis") or {}
    episode_context = intel.get("episode_context") or {}
    clips_data["episode_context"] = episode_context
    clips_data["signal_summary"] = {
        **(timeline.get("summary") or {}),
        "chat_bursts": len(chat_analysis.get("bursts") or []),
        "chat_total_messages": int(chat_analysis.get("total_messages", 0) or 0),
        "chat_peak_mps": float(chat_analysis.get("peak_mps", 0.0) or 0.0),
        "chat_peak_explosion": float(chat_analysis.get("peak_explosion_score", 0.0) or 0.0),
    }
    clips_data["signal_timeline"] = timeline.get("compact_bins") or []
    clips_data["chat_bursts"] = (chat_analysis.get("bursts") or [])[:12]
    return clips_data
