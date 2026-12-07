"""Content-Intelligent Clip Ranking, Context Stitching & Multi-Axis Scoring.

Bridges low-level multimodal signals (audio energy, pauses, speech cadence,
visual motion, chat explosions) with hierarchical episode context and VLM
inspection to score, contextualize, and explain each selected clip.
"""

from __future__ import annotations

import statistics
from typing import Any, Callable, Dict, List, Optional, Sequence

from pydantic import BaseModel, Field

import peakclips.ai.router as ai_router
from intelligence.context_engine import format_creator_context, get_preceding_context_text

_INCOMPLETE_START_MARKERS = (
    "because ", "so ", "and then", "no way", "that's why", "look at that",
    "what?!", "wait what", "عشان كدا", "عشان", "لأن", "ولهذا", "مستحيل",
    "شوف هذا", "كذا", "بس ", "يعني ",
)


class ClipVisionEval(BaseModel):
    clip_category: str = "Highlight"
    context_summary: str = ""
    hook_score: float = Field(default=75.0, ge=0.0, le=100.0)
    context_completeness_score: float = Field(default=75.0, ge=0.0, le=100.0)
    emotion_score: float = Field(default=70.0, ge=0.0, le=100.0)
    visual_score: float = Field(default=70.0, ge=0.0, le=100.0)
    needs_setup_stitch: bool = False


def _slice_bins(bins: Sequence[Dict[str, Any]], start: float, end: float) -> List[Dict[str, Any]]:
    return [b for b in bins if start <= float(b.get("t", 0.0)) <= end]


def _top_chat_for_range(
    chat_analysis: Optional[Dict[str, Any]],
    start: float,
    end: float,
) -> Dict[str, Any]:
    if not chat_analysis:
        return {"reaction_summary": "", "peak_messages": [], "peak_explosion": 0.0, "peak_mps": 0.0}
    bursts = chat_analysis.get("bursts") or []
    overlapping = [
        b for b in bursts
        if float(b.get("end_sec", 0.0)) >= start - 4.0 and float(b.get("start_sec", 0.0)) <= end + 6.0
    ]
    if not overlapping:
        return {"reaction_summary": "", "peak_messages": [], "peak_explosion": 0.0, "peak_mps": 0.0}
    best = max(overlapping, key=lambda b: float(b.get("explosion_score", 0.0)))
    peak_exp = float(best.get("explosion_score", 0.0))
    peak_mps = float(best.get("peak_mps", 0.0))
    base_mps = float(best.get("baseline_mps", 0.0))
    dom = str(best.get("dominant_reaction") or "hype surge")
    ratio_str = f"{peak_mps / max(base_mps, 0.2):.1f}x" if peak_mps > 0 else "surge"
    summary = f"Chat exploded ({peak_exp:.0f}/100, {peak_mps:.1f} msg/s, {ratio_str} normal) reacting with '{dom}'."
    return {
        "reaction_summary": summary,
        "peak_messages": list(best.get("top_messages") or [])[:5],
        "peak_explosion": peak_exp,
        "peak_mps": peak_mps,
    }


def rank_windows_with_signals(
    windows: Sequence[Dict[str, Any]],
    timeline: Optional[Dict[str, Any]],
    *,
    viewer_clips: Optional[Sequence[Dict[str, Any]]] = None,
    creator_profile: Optional[Dict[str, Any]] = None,
    content_focus: str = "",
    chat_analysis: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """Annotate and rank candidate transcript windows using fused signals & keywords."""
    bins = (timeline or {}).get("bins") or []
    creator_ctx = format_creator_context(creator_profile, content_focus)
    keywords = creator_ctx["keywords"]

    enriched: List[Dict[str, Any]] = []
    for win in windows:
        ws = float(win.get("start", 0.0))
        we = float(win.get("end", ws))
        sub = _slice_bins(bins, ws, we)
        w_text = str(win.get("text") or "").lower()

        if sub:
            audio_peak = max(float(b.get("audio", 0.0)) for b in sub)
            pause_drop = max(float(b.get("pause_drop", 0.0)) for b in sub)
            speech_burst = max(float(b.get("speech", 0.0)) for b in sub)
            visual_motion = max(float(b.get("visual", 0.0)) for b in sub)
            chat_exp = max(float(b.get("chat", 0.0)) for b in sub)
            fused_max = max(float(b.get("fused", 0.0)) for b in sub)
            fused_mean = statistics.fmean(float(b.get("fused", 0.0)) for b in sub)
        else:
            audio_peak = pause_drop = speech_burst = visual_motion = chat_exp = fused_max = fused_mean = 0.0

        viewer_heat = 0.0
        if viewer_clips:
            viewer_heat = min(
                1.0,
                sum(
                    1
                    for vc in viewer_clips
                    if float(vc.get("end", 0.0)) >= ws and float(vc.get("start", 0.0)) <= we
                )
                * 0.35,
            )

        kw_hits = [kw for kw in keywords if kw in w_text]
        kw_score = min(1.0, len(kw_hits) * 0.25)

        combined = min(
            1.0,
            fused_max * 0.55 + fused_mean * 0.25 + viewer_heat * 0.12 + kw_score * 0.15,
        )

        tags: List[str] = []
        if chat_exp >= 0.52:
            tags.append(f"CHAT EXPLOSION {chat_exp * 100:.0f}%")
        if audio_peak >= 0.60:
            tags.append(f"AUDIO SPIKE {audio_peak * 100:.0f}%")
        if pause_drop >= 0.45:
            tags.append("SILENCE-BEFORE-PAYOFF")
        if speech_burst >= 0.60:
            tags.append("HIGH CADENCE/Rhetoric")
        if visual_motion >= 0.60:
            tags.append("HIGH VISUAL MOTION")
        if viewer_heat > 0:
            tags.append("VIEWER CLIPS")
        if kw_hits:
            tags.append("KEYWORDS: " + ", ".join(kw_hits[:3]))

        chat_meta = _top_chat_for_range(chat_analysis, ws, we)
        out_win = dict(win)
        out_win["signal_meta"] = {
            "audio_peak": round(audio_peak, 3),
            "pause_drop": round(pause_drop, 3),
            "speech_burst": round(speech_burst, 3),
            "visual_motion": round(visual_motion, 3),
            "chat_explosion": round(chat_exp, 3),
            "viewer_heat": round(viewer_heat, 3),
            "keyword_score": round(kw_score, 3),
            "combined_score": round(combined, 3),
            "tags": tags,
            "top_chat_messages": chat_meta["peak_messages"],
            "chat_reaction_summary": chat_meta["reaction_summary"],
        }
        enriched.append(out_win)

    return enriched


def build_signal_rich_scoring_context(
    window: Dict[str, Any],
    segments: Sequence[Dict[str, Any]],
    episode_context: Optional[Dict[str, Any]] = None,
    creator_profile: Optional[Dict[str, Any]] = None,
    content_focus: str = "",
) -> str:
    """Create compact contextual + multimodal annotations to enrich LLM prompts."""
    blocks: List[str] = []
    if episode_context:
        topic = episode_context.get("topic", "")
        arc = episode_context.get("narrative_arc", "")
        callbacks = ", ".join(episode_context.get("key_entities_and_callbacks") or [])
        blocks.append(
            f"[EPISODE CONTEXT] Topic: {topic}. Arc: {arc[:220]}."
            + (f" Callbacks: {callbacks}." if callbacks else "")
        )

    creator_info = format_creator_context(creator_profile, content_focus)
    if creator_info["prompt_block"]:
        blocks.append(f"[CREATOR PREFERENCES]\n{creator_info['prompt_block']}")

    preceding = get_preceding_context_text(segments, float(window.get("start", 0.0)))
    if preceding:
        blocks.append(f"[PRECEDING SETUP (~60s earlier)] {preceding}")

    meta = window.get("signal_meta") or {}
    tags = meta.get("tags") or []
    sig_line = (
        f"[SIGNALS IN WINDOW] combined={meta.get('combined_score', 0):.2f} | "
        f"audio={meta.get('audio_peak', 0):.2f}, speech={meta.get('speech_burst', 0):.2f}, "
        f"visual={meta.get('visual_motion', 0):.2f}, chat_explosion={meta.get('chat_explosion', 0):.2f}"
    )
    if tags:
        sig_line += " | badges=" + ", ".join(tags)
    blocks.append(sig_line)
    if meta.get("top_chat_messages"):
        blocks.append("[LIVE CHAT REACTIONS] " + " ; ".join(meta["top_chat_messages"][:3]))

    return "\n".join(blocks)


def suggest_context_stitch(
    clip: Dict[str, Any],
    segments: Sequence[Dict[str, Any]],
    timeline: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Detect whether an abrupt payoff clip benefits from an earlier setup snippet."""
    c_start = float(clip.get("start", 0.0))
    c_end = float(clip.get("end", c_start))
    if c_start < 12.0 or not segments:
        return {"needs_stitch": False, "stitch_segments": []}

    opening_text = " ".join(
        str(s.get("text", "")).strip()
        for s in segments
        if c_start - 1.0 <= float(s.get("start", 0.0)) <= c_start + 5.0
    ).strip().lower()

    starts_abruptly = any(opening_text.startswith(m) for m in _INCOMPLETE_START_MARKERS)
    bins = (timeline or {}).get("bins") or []
    early_bins = _slice_bins(bins, c_start, min(c_end, c_start + 4.5))
    immediate_peak = any(float(b.get("fused", 0.0)) >= 0.72 for b in early_bins)

    if not (starts_abruptly or immediate_peak):
        return {"needs_stitch": False, "stitch_segments": []}

    # Look back 20s..110s for a crisp setup question or premise sentence (4..9 seconds long).
    search_lo = max(0.0, c_start - 110.0)
    search_hi = max(0.0, c_start - 14.0)
    candidates = [
        s for s in segments
        if search_lo <= float(s.get("start", 0.0)) <= search_hi and len(str(s.get("text", "")).split()) >= 5
    ]
    if not candidates:
        return {"needs_stitch": False, "stitch_segments": []}

    # Prefer question setup or clearest high-speech setup segment before payoff.
    best_setup = max(
        candidates,
        key=lambda s: (
            (2.0 if ("?" in str(s.get("text", "")) or "؟" in str(s.get("text", ""))) else 0.0)
            + min(1.5, len(str(s.get("text", "")).split()) / 12.0)
        ),
    )
    st_s = max(0.0, float(best_setup.get("start", 0.0)) - 0.3)
    st_e = min(search_hi, max(st_s + 4.5, float(best_setup.get("end", st_s + 5.0)) + 0.4))
    if st_e - st_s < 3.0 or st_e >= c_start - 6.0:
        return {"needs_stitch": False, "stitch_segments": []}

    return {
        "needs_stitch": True,
        "setup_text": str(best_setup.get("text", "")).strip(),
        "stitch_segments": [
            {"start": round(st_s, 2), "end": round(st_e, 2), "role": "setup"},
            {"start": round(c_start, 2), "end": round(c_end, 2), "role": "payoff"},
        ],
    }


def enrich_clips_intelligence(
    clips: Sequence[Dict[str, Any]],
    transcript: Dict[str, Any],
    timeline: Optional[Dict[str, Any]],
    *,
    episode_context: Optional[Dict[str, Any]] = None,
    chat_analysis: Optional[Dict[str, Any]] = None,
    keyframes_fn: Optional[Callable[[List[float]], List[bytes]]] = None,
    ai_cfg: Optional[Dict[str, Any]] = None,
    enable_vlm_check: bool = True,
) -> List[Dict[str, Any]]:
    """Attach multi-axis scores, category, context rationale, chat summary, and stitching."""
    bins = (timeline or {}).get("bins") or []
    segments = transcript.get("segments") or []
    cfg = ai_cfg or ai_router.resolve_runtime_config()
    vision_available = enable_vlm_check and bool(ai_router.candidate_chain(cfg, require_vision=True))

    out: List[Dict[str, Any]] = []
    for clip in clips:
        item = dict(clip)
        cs = float(item.get("start", 0.0))
        ce = float(item.get("end", cs + 1.0))
        sub = _slice_bins(bins, cs, ce)

        audio_s = (max(float(b.get("audio", 0.0)) for b in sub) * 100.0) if sub else 45.0
        speech_s = (max(float(b.get("speech", 0.0)) for b in sub) * 100.0) if sub else 55.0
        vis_s = (max(float(b.get("visual", 0.0)) for b in sub) * 100.0) if sub else 50.0
        chat_s = (max(float(b.get("chat", 0.0)) for b in sub) * 100.0) if sub else 0.0

        pred = float(item.get("predicted_score", 0.75) or 0.75)
        pred_100 = pred * 100.0 if pred <= 1.0 else pred

        # Hook strength combines opening energy (first 4s) and hook text presence.
        open_bins = _slice_bins(bins, cs, min(ce, cs + 4.0))
        open_energy = (max(float(b.get("fused", 0.0)) for b in open_bins) * 100.0) if open_bins else 55.0
        hook_s = min(99.0, 0.55 * open_energy + 0.45 * pred_100 + (8.0 if item.get("viral_hook_text") else 0.0))
        emotion_s = min(99.0, 0.5 * audio_s + 0.3 * speech_s + 0.2 * max(chat_s, pred_100))
        context_s = min(99.0, max(58.0, pred_100 * 0.88 + (6.0 if episode_context else 0.0)))

        chat_meta = _top_chat_for_range(chat_analysis, cs, ce)
        chat_explosion_score = max(chat_s, float(chat_meta.get("peak_explosion", 0.0)))

        stitch = suggest_context_stitch(item, segments, timeline)
        clip_category = "Chat Explosion" if chat_explosion_score >= 65.0 else "Highlight"
        context_summary = str(item.get("why") or "").strip()

        # Optional multimodal VLM verification at the clip's brightest signal timestamp.
        if vision_available and keyframes_fn is not None:
            peak_bin = max(sub, key=lambda b: float(b.get("fused", 0.0))) if sub else None
            peak_t = float(peak_bin["t"]) if peak_bin else (cs + ce) / 2.0
            sample_ts = sorted({cs + 1.0, peak_t, max(cs, ce - 1.5)})
            try:
                imgs = keyframes_fn(sample_ts)
                if imgs:
                    clip_text = " ".join(
                        str(s.get("text", "")).strip()
                        for s in segments
                        if cs <= float(s.get("start", 0.0)) <= ce
                    )[:1400]
                    eval_prompt = (
                        f"Evaluate these 3 keyframes (start, peak, end) and transcript excerpt for a short clip "
                        f"from {(episode_context or {}).get('topic', 'a video/stream')}.\n"
                        f"Hook line: {item.get('viral_hook_text', '')}\n"
                        f"Chat reaction: {chat_meta['reaction_summary'] or 'None'}\n"
                        f"Transcript: {clip_text}\n"
                        f"Return ClipVisionEval JSON."
                    )
                    vis_ans, _ = ai_router.generate_json(
                        eval_prompt,
                        ClipVisionEval,
                        task_role="vision",
                        images=imgs,
                        config=cfg,
                        timeout=30.0,
                    )
                    clip_category = vis_ans.get("clip_category") or clip_category
                    if vis_ans.get("context_summary"):
                        context_summary = vis_ans["context_summary"]
                    hook_s = 0.5 * hook_s + 0.5 * float(vis_ans.get("hook_score", hook_s))
                    context_s = float(vis_ans.get("context_completeness_score", context_s))
                    emotion_s = 0.5 * emotion_s + 0.5 * float(vis_ans.get("emotion_score", emotion_s))
                    vis_s = 0.45 * vis_s + 0.55 * float(vis_ans.get("visual_score", vis_s))
            except Exception:
                pass

        overall_s = min(
            99.0,
            max(
                40.0,
                pred_100 * 0.45
                + hook_s * 0.18
                + emotion_s * 0.14
                + context_s * 0.11
                + vis_s * 0.06
                + (chat_explosion_score * 0.12 if chat_explosion_score > 0 else pred_100 * 0.06),
            ),
        )

        item["scores"] = {
            "overall": round(overall_s, 1),
            "hook": round(hook_s, 1),
            "context_completeness": round(context_s, 1),
            "emotion": round(emotion_s, 1),
            "chat_explosion": round(chat_explosion_score, 1),
            "visual": round(vis_s, 1),
        }
        item["clip_category"] = clip_category
        item["context_summary"] = context_summary or str(item.get("why") or "Strong standalone moment.")
        item["chat_reaction_summary"] = chat_meta["reaction_summary"]
        item["peak_chat_messages"] = chat_meta["peak_messages"]
        item["stitch_segments"] = stitch["stitch_segments"]
        item["needs_context_stitch"] = stitch["needs_stitch"]
        item["signal_breakdown"] = {
            "audio_peak": round(audio_s, 1),
            "speech_cadence": round(speech_s, 1),
            "visual_motion": round(vis_s, 1),
            "chat_explosion": round(chat_explosion_score, 1),
            "signal_tags": [
                tag
                for cond, tag in (
                    (chat_explosion_score >= 55.0, "Chat Explosion"),
                    (audio_s >= 65.0, "Audio Spike"),
                    (speech_s >= 65.0, "Fast Rhetoric"),
                    (vis_s >= 60.0, "Visual Action"),
                    (stitch["needs_stitch"], "Context Stitch Ready"),
                )
                if cond
            ],
        }
        out.append(item)

    return out
