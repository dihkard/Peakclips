"""Hierarchical Episode Context & Creator Memory Engine.

Builds a global episode/stream context map (topic, narrative arc, chapters,
speakers, callbacks) and injects persistent creator profile instructions so
clip selection preserves narrative setup and creator-specific voice.
"""

from __future__ import annotations

import math
import re
from typing import Any, Dict, List, Optional, Sequence

from pydantic import BaseModel, Field

import peakclips.ai.router as ai_router


class ChapterItem(BaseModel):
    start_sec: float = 0.0
    end_sec: float = 0.0
    title: str = ""
    summary: str = ""


class EpisodeContext(BaseModel):
    topic: str = "General session"
    content_type: str = "general"
    language: str = "auto"
    speakers_or_hosts: List[str] = Field(default_factory=list)
    narrative_arc: str = ""
    chapters: List[ChapterItem] = Field(default_factory=list)
    key_entities_and_callbacks: List[str] = Field(default_factory=list)


def format_creator_context(
    profile: Optional[Dict[str, Any]] = None,
    content_focus: str = "",
) -> Dict[str, Any]:
    """Build structured prompt guidance and trigger keywords from creator profile + focus."""
    lines: List[str] = []
    keywords: List[str] = []

    if profile:
        name = profile.get("name") or ""
        platform = profile.get("platform") or "general"
        niche = profile.get("niche") or ""
        tone = profile.get("tone_style") or ""
        focus_rules = profile.get("focus_rules") or ""
        negative_rules = profile.get("negative_rules") or ""
        prof_kws = profile.get("keywords") or []

        header_bits = [b for b in (name, platform, niche) if b]
        if header_bits:
            lines.append("Creator profile: " + " | ".join(header_bits))
        if tone:
            lines.append(f"Preferred pacing/tone: {tone}")
        if focus_rules:
            lines.append(f"Creator clipping focus: {focus_rules}")
        if prof_kws:
            keywords.extend(str(k).strip().lower() for k in prof_kws if str(k).strip())
            lines.append("Signature keywords/callbacks: " + ", ".join(str(k) for k in prof_kws[:20]))
        if negative_rules:
            lines.append(f"Avoid selecting: {negative_rules}")

    clean_focus = str(content_focus or "").strip()
    if clean_focus:
        lines.append(f"Session user goal / priority: {clean_focus}")
        # Extract meaningful content-focus tokens >= 3 chars for light heuristic signal boosting.
        for tok in re.findall(r"[\w\u0600-\u06FF]{3,}", clean_focus.lower()):
            if tok not in keywords:
                keywords.append(tok)

    return {
        "prompt_block": "\n".join(lines).strip(),
        "keywords": keywords[:40],
        "negative_rules": str((profile or {}).get("negative_rules") or "").strip(),
    }


def _digest_transcript_slices(
    segments: Sequence[Dict[str, Any]],
    duration: float,
    max_chars: int = 10000,
) -> str:
    """Create an evenly sampled chronological digest across the entire media duration."""
    if not segments:
        return ""
    lines = [
        f"[{float(s.get('start', 0)):.0f}s] {str(s.get('text', '')).strip()}"
        for s in segments
        if str(s.get("text", "")).strip()
    ]
    joined = "\n".join(lines)
    if len(joined) <= max_chars:
        return joined

    # Pick 6 chronological buckets so beginning, middle, and ending are all represented.
    num_buckets = 6
    per_bucket_budget = max(400, max_chars // num_buckets)
    bucket_dur = max(1.0, duration / num_buckets)
    sampled_parts: List[str] = []

    for b in range(num_buckets):
        lo = b * bucket_dur
        hi = (b + 1) * bucket_dur if b < num_buckets - 1 else duration + 1.0
        chunk_lines: List[str] = []
        chunk_len = 0
        for s in segments:
            st = float(s.get("start", 0.0) or 0.0)
            if not (lo <= st < hi):
                continue
            line = f"[{st:.0f}s] {str(s.get('text', '')).strip()}"
            if chunk_len + len(line) + 1 > per_bucket_budget:
                break
            chunk_lines.append(line)
            chunk_len += len(line) + 1
        if chunk_lines:
            sampled_parts.append(f"--- Segment {lo:.0f}s to {hi:.0f}s ---\n" + "\n".join(chunk_lines))
    return "\n\n".join(sampled_parts)[:max_chars]


def _heuristic_episode_context(
    transcript: Dict[str, Any],
    duration: float,
    title: str = "",
) -> Dict[str, Any]:
    """Deterministic fallback chapter & theme builder when AI is unavailable."""
    segments = transcript.get("segments") or []
    lang = str(transcript.get("language") or "auto")
    chapters: List[Dict[str, Any]] = []
    if segments and duration > 0:
        n_chap = min(6, max(1, int(math.ceil(duration / 240.0))))
        step = duration / n_chap
        for idx in range(n_chap):
            lo = idx * step
            hi = min(duration, (idx + 1) * step)
            texts = [
                str(s.get("text", "")).strip()
                for s in segments
                if lo <= float(s.get("start", 0.0) or 0.0) < hi and str(s.get("text", "")).strip()
            ]
            snippet = " ".join(texts[:3])[:160]
            chapters.append(
                {
                    "start_sec": round(lo, 1),
                    "end_sec": round(hi, 1),
                    "title": f"Part {idx + 1}",
                    "summary": snippet or "Transcript segment",
                }
            )
    return EpisodeContext(
        topic=title or (chapters[0]["summary"][:80] if chapters else "Recorded video / stream"),
        content_type="general",
        language=lang,
        speakers_or_hosts=[],
        narrative_arc=chapters[0]["summary"][:200] if chapters else "",
        chapters=[ChapterItem(**c) for c in chapters],
        key_entities_and_callbacks=[],
    ).model_dump()


def build_episode_context(
    transcript: Dict[str, Any],
    duration: float,
    *,
    title: str = "",
    creator_profile: Optional[Dict[str, Any]] = None,
    content_focus: str = "",
    signal_summary: Optional[Dict[str, Any]] = None,
    ai_cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build hierarchical episode context map (with graceful offline fallback)."""
    segments = transcript.get("segments") or []
    if not segments:
        return _heuristic_episode_context(transcript, duration, title=title)

    cfg = ai_cfg or ai_router.resolve_runtime_config()
    if not ai_router.active(cfg):
        return _heuristic_episode_context(transcript, duration, title=title)

    digest = _digest_transcript_slices(segments, duration, max_chars=9500)
    creator_info = format_creator_context(creator_profile, content_focus)
    signal_note = ""
    if signal_summary:
        signal_note = (
            f"Detected audio peaks: {signal_summary.get('audio_peaks', 0)}, "
            f"chat explosion seconds: {signal_summary.get('chat_explosion_seconds', 0)}."
        )

    prompt = f"""Analyze this chronological transcript digest ({duration:.0f}s total) and construct a concise global Episode Context Map so short-clip selectors understand setup, recurring inside jokes, and narrative payoffs.

Title: {title or 'Untitled'}
Detected language: {transcript.get('language', 'auto')}
{creator_info['prompt_block']}
{signal_note}

Transcript Digest:
{digest}

Return JSON strictly matching the EpisodeContext schema:
- topic: 5-12 word description of the overall topic/game/conversation
- content_type: one of [gaming, podcast, interview, education, commentary, irl, comedy, reaction, coding, general]
- language: language code
- speakers_or_hosts: list of speaker names/roles if discernible
- narrative_arc: 1-3 sentences summarizing how the session evolves
- chapters: 2 to 6 chronological chapters with start_sec, end_sec, title, and 1-sentence summary
- key_entities_and_callbacks: recurring themes, characters, inside jokes, or crucial context setup
"""
    try:
        ctx_dict, _usage = ai_router.generate_json(
            prompt,
            EpisodeContext,
            task_role="context",
            config=cfg,
            timeout=45.0,
        )
        return ctx_dict
    except Exception:
        return _heuristic_episode_context(transcript, duration, title=title)


def get_preceding_context_text(
    segments: Sequence[Dict[str, Any]],
    window_start: float,
    *,
    lookback_sec: float = 65.0,
    max_chars: int = 750,
) -> str:
    """Collect recent dialogue right before a candidate window for causal setup."""
    lo = max(0.0, float(window_start) - lookback_sec)
    hi = float(window_start)
    lines = []
    for seg in segments:
        st = float(seg.get("start", 0.0) or 0.0)
        if lo <= st < hi:
            txt = str(seg.get("text", "")).strip()
            if txt:
                lines.append(txt)
    joined = " ".join(lines).strip()
    if len(joined) > max_chars:
        joined = "..." + joined[-max_chars:]
    return joined
