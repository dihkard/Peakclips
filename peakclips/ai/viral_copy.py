"""
Peakclips Viral Copy & Hook Generator.

Generates high-retention short-form opening hooks, SEO-tuned YouTube Shorts
titles and tags, platform-native captions (TikTok, Instagram Reels, X, Threads,
Bluesky, Facebook, LinkedIn), focused hashtags, CTAs, and thumbnail overlays.

Works seamlessly with any configured Peakclips AI provider via ai_router, and
always falls back to a deterministic topic-aware builder when offline or when no
AI key is set.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections import Counter
from typing import Any, Dict, List, Optional, Sequence

from pydantic import BaseModel, Field

import peakclips.ai.router as ai_router
import peakclips.publishing.platforms as social_platforms

log = logging.getLogger("peakclips.viral_copy")

_STOPWORDS = frozenset(
    {
        "the", "and", "for", "that", "this", "with", "from", "your", "you", "are",
        "was", "were", "have", "has", "had", "not", "but", "what", "when", "where",
        "which", "who", "will", "would", "could", "should", "about", "into", "over",
        "after", "before", "just", "like", "more", "most", "some", "such", "than",
        "then", "there", "their", "they", "them", "these", "those", "very", "much",
        "even", "also", "only", "here", "make", "made", "does", "did", "done",
        "can", "cant", "dont", "isnt", "aint", "how", "why", "all", "any", "been",
        "being", "each", "every", "few", "get", "got", "going", "gonna", "really",
        "know", "think", "want", "need", "see", "look", "come", "take", "give",
        "use", "used", "using", "thing", "things", "way", "people", "time", "video",
        "clip", "shorts", "reels", "tiktok", "watch", "wait", "within", "without",
        "across", "during", "through", "between", "against", "under", "around",
        "first", "days", "weeks", "months", "years", "today", "fail", "most",
    }
)

_SLOP_PHRASES = (
    "unlock the secrets",
    "game-changer",
    "game changer",
    "dive into",
    "let's delve",
    "revolutionize",
    "in today's fast-paced world",
    "don't forget to like and subscribe",
)

PLATFORM_LIMITS: Dict[str, int] = {
    "hook_text": 70,
    "youtube_title": social_platforms.YOUTUBE_TITLE_MAX,
    "youtube_description": 4500,
    "tiktok_title": 90,
    "tiktok_caption": 2200,
    "instagram_caption": 2200,
    "facebook_caption": 4500,
    "x_post": 270,
    "threads_post": 480,
    "bluesky_post": 295,
    "linkedin_post": 2900,
    "discord_message": 1900,
    "telegram_caption": 1000,
    "thumbnail_text": 36,
    "cta": 140,
}

DEFAULT_RECOMMENDED_HOURS = (9, 12, 17, 20)


class ViralPackSchema(BaseModel):
    hook_text: str = Field(..., description="3-second attention hook, <= 8 words")
    youtube_title: str = Field(..., description="High-CTR YouTube Shorts title <= 100 chars")
    youtube_description: str = Field(..., description="YouTube description with value & tags")
    youtube_tags: List[str] = Field(default_factory=list, description="5-8 clean SEO keyword tags")
    tiktok_title: str = Field(..., description="Short TikTok title <= 90 chars")
    tiktok_caption: str = Field(..., description="Punchy TikTok caption + question CTA + 3-5 hashtags")
    instagram_caption: str = Field(..., description="Save/share-focused Reels caption + hashtags")
    facebook_caption: str = Field(..., description="Conversational Facebook Reels caption")
    x_post: str = Field(..., description="Concise X post under 270 chars")
    threads_post: str = Field(..., description="Conversational Threads post under 480 chars")
    bluesky_post: str = Field(..., description="Concise Bluesky post under 295 chars")
    linkedin_post: str = Field(..., description="Insightful LinkedIn post with takeaway")
    hashtags: List[str] = Field(default_factory=list, description="3-6 focused niche hashtags")
    cta: str = Field(..., description="Engagement-driving comment/save/follow CTA")
    thumbnail_text: str = Field(..., description="2-4 word bold thumbnail overlay")
    virality_angle: str = Field(default="curiosity", description="curiosity|contrarian|story|how-to")


def _clean_line(text: Any) -> str:
    raw = str(text or "").replace("\r\n", "\n").strip()
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in raw.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def _truncate_smart(text: str, max_chars: int) -> str:
    val = (text or "").strip()
    if max_chars <= 0 or len(val) <= max_chars:
        return val
    cut = val[: max_chars - 1].rsplit(" ", 1)[0].strip()
    if not cut or len(cut) < max_chars // 2:
        cut = val[: max_chars - 1].strip()
    return f"{cut}…" if len(cut) < len(val) else cut


def _sanitize_slop(text: str) -> str:
    out = text or ""
    for phrase in _SLOP_PHRASES:
        out = re.sub(re.escape(phrase), "", out, flags=re.IGNORECASE)
    out = re.sub(r"[ \t]{2,}", " ", out)
    out = re.sub(r"\n{3,}", "\n\n", out)
    return out.strip()


def normalize_hashtags(tags: Sequence[str], *, limit: int = 6) -> List[str]:
    seen = set()
    cleaned: List[str] = []
    for raw in tags or []:
        token = re.sub(r"[^0-9A-Za-z_\u0600-\u06FF]", "", str(raw or "").lstrip("#"))
        if not token or len(token) < 2:
            continue
        norm_key = token.lower()
        if norm_key in seen:
            continue
        seen.add(norm_key)
        cleaned.append(f"#{token[:32]}")
        if len(cleaned) >= limit:
            break
    if not cleaned:
        cleaned = ["#Shorts", "#ViralClips", "#CreatorTips"]
    return cleaned


def trim_youtube_tags(tags: Sequence[str], *, max_total_chars: int = 470) -> List[str]:
    seen = set()
    kept: List[str] = []
    total = 0
    for raw in tags or []:
        t = re.sub(r"[,#<>\"']+", "", str(raw or "")).strip()
        if len(t) < 2:
            continue
        t = t[:40]
        k = t.lower()
        if k in seen:
            continue
        extra = len(t) + (1 if kept else 0)
        if total + extra > max_total_chars:
            break
        seen.add(k)
        kept.append(t)
        total += extra
    return kept or ["shorts", "viral clip", "highlights"]


def extract_keywords_from_text(text: str, *, limit: int = 6) -> List[str]:
    words = re.findall(r"[A-Za-z][A-Za-z0-9]{2,20}|[\u0600-\u06FF]{3,20}", text or "")
    counts = Counter(w.lower() for w in words if w.lower() not in _STOPWORDS)
    return [word for word, _ in counts.most_common(limit)]


def _detect_dominant_language(text: str) -> str:
    arabic_chars = len(re.findall(r"[\u0600-\u06FF]", text or ""))
    latin_chars = len(re.findall(r"[A-Za-z]", text or ""))
    if arabic_chars > max(8, latin_chars):
        return "Arabic"
    return "English"


def _join_hashtags(hashtags: Sequence[str], *, max_count: int = 5) -> str:
    return " ".join(list(hashtags)[:max_count]).strip()


def build_offline_viral_pack(
    clip: Optional[Dict[str, Any]] = None,
    *,
    topic_hint: str = "",
    tone: str = "bold",
    language: Optional[str] = None,
) -> Dict[str, Any]:
    """Deterministic fallback generator when no AI provider is available."""
    c = clip or {}
    raw_title = _clean_line(
        c.get("title")
        or c.get("video_title_for_youtube_short")
        or topic_hint
        or "The Moment Everyone Missed"
    )
    hook = _clean_line(c.get("hook_text") or c.get("viral_hook_text") or "")
    description = _clean_line(
        c.get("description")
        or c.get("video_description_for_tiktok")
        or c.get("video_description_for_instagram")
        or c.get("context_summary")
        or ""
    )
    transcript = _clean_line(c.get("transcript_excerpt") or c.get("transcript") or "")
    reason = _clean_line(c.get("reason") or c.get("virality_reason") or c.get("why") or "")
    niche = _clean_line(c.get("niche") or c.get("category") or c.get("clip_category") or "")

    source_blob = " ".join(p for p in (raw_title, hook, description, transcript, reason, topic_hint) if p)
    lang = language or _detect_dominant_language(source_blob)
    is_ar = lang.lower().startswith("ar")

    first_sentence = ""
    if transcript:
        parts = re.split(r"[.!?\u061f\n]+", transcript)
        first_sentence = next((p.strip() for p in parts if len(p.strip()) >= 12), "")

    if not hook:
        base_hook = raw_title if len(raw_title.split()) <= 10 else (first_sentence or raw_title)
        words = base_hook.split()
        if len(words) <= 10:
            hook = base_hook
        else:
            # Trim up to 8 words unless word 8 is a dangling preposition/number
            cut_n = 8
            while cut_n > 5 and words[cut_n - 1].lower() in _STOPWORDS:
                cut_n -= 1
            hook = " ".join(words[:cut_n])

    keywords = extract_keywords_from_text(source_blob, limit=6)
    seed_tags = [niche] + keywords if niche else keywords
    if not seed_tags:
        seed_tags = ["Highlights", "MustWatch", "Shorts"]
    hashtags = normalize_hashtags(seed_tags + ["Shorts"], limit=5)
    hash_line = _join_hashtags(hashtags, max_count=5)

    yt_title = social_platforms.youtube_title(raw_title or hook)
    tt_title = _truncate_smart(raw_title or hook, PLATFORM_LIMITS["tiktok_title"])

    # Pick a distinct body line so fallback captions never repeat the exact same phrase twice
    body_candidate = description or first_sentence or reason
    if not body_candidate or body_candidate.strip().lower() == hook.strip().lower():
        body_candidate = (
            "الخلاصة العملية في أقل من دقيقة — ركّز على الخطوة التي تصنع الفرق الحقيقي."
            if is_ar
            else "Here is the real takeaway most creators overlook until it costs them growth."
        )

    if is_ar:
        cta = "هل تتفق مع هذا الرأي؟ اكتب رأيك في التعليقات 👇"
        yt_desc = (
            f"{hook}\n\n"
            f"{body_candidate}\n\n"
            f"{cta}\n\n"
            f"{hash_line}"
        )
        tt_cap = f"{hook}\n\n{body_candidate}\n{cta}\n{hash_line}"
        ig_cap = f"{hook}\n\n{body_candidate}\n\nاحفظ المقطع للرجوع إليه لاحقاً.\n{cta}\n{hash_line}"
        fb_cap = f"{hook}\n\n{body_candidate}\n\n{cta}\n{hash_line}"
        li_post = f"{hook}\n\n{body_candidate}\n\nما هي خلاصتك الأساسية من هذا الموقف؟\n{hash_line}"
    else:
        cta = "Agree or disagree? Drop your take below."
        yt_desc = (
            f"{hook}\n\n"
            f"{body_candidate}\n\n"
            f"{cta}\n\n"
            f"{hash_line}"
        )
        tt_cap = f"{hook}\n\n{body_candidate}\n{cta}\n{hash_line}"
        ig_cap = f"{hook}\n\n{body_candidate}\n\nSave this clip for later.\n{cta}\n{hash_line}"
        fb_cap = f"{hook}\n\n{body_candidate}\n\n{cta}\n{hash_line}"
        li_post = (
            f"{hook}\n\n"
            f"{body_candidate}\n\n"
            f"What is your biggest takeaway here?\n\n"
            f"{hash_line}"
        )

    short_tags = _join_hashtags(hashtags, max_count=2)
    x_body = _truncate_smart(f"{hook} — {body_candidate}", 235)
    x_post = _truncate_smart(f"{x_body}\n\n{short_tags}".strip(), PLATFORM_LIMITS["x_post"])
    threads_post = _truncate_smart(f"{hook}\n\n{body_candidate}\n\n{cta}", PLATFORM_LIMITS["threads_post"])
    bsky_post = _truncate_smart(f"{hook}\n\n{body_candidate}\n\n{short_tags}", PLATFORM_LIMITS["bluesky_post"])

    thumb_words = (hook or yt_title).split()[:4]
    thumbnail_text = _truncate_smart(" ".join(thumb_words).upper(), PLATFORM_LIMITS["thumbnail_text"])

    raw_pack = {
        "hook_text": hook,
        "youtube_title": yt_title,
        "youtube_description": yt_desc,
        "youtube_tags": trim_youtube_tags(seed_tags + ["shorts", "viral"]),
        "tiktok_title": tt_title,
        "tiktok_caption": tt_cap,
        "instagram_caption": ig_cap,
        "facebook_caption": fb_cap,
        "x_post": x_post,
        "threads_post": threads_post,
        "bluesky_post": bsky_post,
        "linkedin_post": li_post,
        "hashtags": hashtags,
        "cta": cta,
        "thumbnail_text": thumbnail_text,
        "virality_angle": "curiosity",
        "tone": tone,
        "language": lang,
        "source": "offline",
        "best_post_window": {
            "recommended_hours_local": list(DEFAULT_RECOMMENDED_HOURS),
            "rationale": "Peak short-form scroll windows (midday break & evening feed).",
        },
    }
    return normalize_viral_pack(raw_pack)


def normalize_viral_pack(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Enforce platform character budgets, deduplicate hashtags, and strip fluff."""
    pack = dict(raw or {})
    hashtags = normalize_hashtags(pack.get("hashtags") or [], limit=6)
    yt_tags = trim_youtube_tags(pack.get("youtube_tags") or [h.lstrip("#") for h in hashtags])

    hook_text = _truncate_smart(_sanitize_slop(_clean_line(pack.get("hook_text"))), PLATFORM_LIMITS["hook_text"])
    if not hook_text:
        hook_text = "Stop scrolling for three seconds"

    yt_title = social_platforms.youtube_title(_sanitize_slop(_clean_line(pack.get("youtube_title") or hook_text)))
    tt_title = _truncate_smart(_sanitize_slop(_clean_line(pack.get("tiktok_title") or yt_title)), PLATFORM_LIMITS["tiktok_title"])

    def _norm_body(key: str, fallback: str) -> str:
        val = _sanitize_slop(_clean_line(pack.get(key) or fallback))
        return _truncate_smart(val, PLATFORM_LIMITS[key])

    yt_desc = _norm_body("youtube_description", f"{hook_text}\n\n{_join_hashtags(hashtags)}")
    tt_cap = _norm_body("tiktok_caption", f"{hook_text}\n\n{_join_hashtags(hashtags)}")
    ig_cap = _norm_body("instagram_caption", tt_cap)
    fb_cap = _norm_body("facebook_caption", yt_desc)
    x_post = _norm_body("x_post", f"{hook_text} {_join_hashtags(hashtags, max_count=2)}")
    threads_post = _norm_body("threads_post", f"{hook_text}\n\n{pack.get('cta') or ''}")
    bsky_post = _norm_body("bluesky_post", x_post)
    linkedin_post = _norm_body("linkedin_post", yt_desc)

    cta = _truncate_smart(_sanitize_slop(_clean_line(pack.get("cta") or "What would you do?")), PLATFORM_LIMITS["cta"])
    thumbnail_text = _truncate_smart(_clean_line(pack.get("thumbnail_text") or " ".join(hook_text.split()[:4])), PLATFORM_LIMITS["thumbnail_text"])

    return {
        "hook_text": hook_text,
        "youtube_title": yt_title,
        "youtube_description": yt_desc,
        "youtube_tags": yt_tags,
        "tiktok_title": tt_title,
        "tiktok_caption": tt_cap,
        "instagram_caption": ig_cap,
        "facebook_caption": fb_cap,
        "x_post": x_post,
        "threads_post": threads_post,
        "bluesky_post": bsky_post,
        "linkedin_post": linkedin_post,
        "hashtags": hashtags,
        "cta": cta,
        "thumbnail_text": thumbnail_text,
        "virality_angle": str(pack.get("virality_angle") or "curiosity"),
        "tone": str(pack.get("tone") or "bold"),
        "language": str(pack.get("language") or "English"),
        "source": str(pack.get("source") or "ai"),
        "best_post_window": pack.get("best_post_window") or {
            "recommended_hours_local": list(DEFAULT_RECOMMENDED_HOURS),
            "rationale": "High retention short-form discovery windows.",
        },
        "platforms": {
            "youtube": {"title": yt_title, "description": yt_desc, "tags": yt_tags},
            "tiktok": {"title": tt_title, "caption": tt_cap},
            "instagram": {"caption": ig_cap},
            "facebook": {"title": yt_title, "caption": fb_cap},
            "x": {"caption": x_post},
            "threads": {"caption": threads_post},
            "bluesky": {"caption": bsky_post},
            "linkedin": {"caption": linkedin_post},
        },
    }


def _build_prompt(
    clip: Dict[str, Any],
    *,
    topic_hint: str,
    tone: str,
    language: str,
    target_platforms: Sequence[str],
) -> str:
    platforms_str = ", ".join(target_platforms) if target_platforms else "youtube, tiktok, instagram, x, threads, bluesky, facebook, linkedin"
    return (
        "You are an elite short-form retention strategist & social distribution copywriter.\n"
        "Craft scroll-stopping platform-native publishing copy for the clip below.\n\n"
        "STRICT RULES:\n"
        "1. Write all copy fields in the requested/clip language: " + language + ".\n"
        "2. hook_text MUST be <= 8 words, open an instant curiosity loop or pattern interrupt in the first 3 seconds.\n"
        "3. youtube_title MUST be <= 100 chars, specific and high-CTR without fake clickbait.\n"
        "4. tiktok_title MUST be <= 90 chars. x_post MUST be <= 265 chars. bluesky_post MUST be <= 290 chars. threads_post <= 470 chars.\n"
        "5. Include 1 sharp comment-bait or save/share question CTA, and 3-5 focused niche hashtags (no spammy #fyp #viral clutter).\n"
        "6. NEVER use banned AI clichés ('unlock the secrets', 'game-changer', 'dive into', 'revolutionize').\n"
        "7. Tone: " + tone + ". Target platforms: " + platforms_str + ".\n\n"
        "CLIP DATA:\n"
        f"- Title: {clip.get('title') or clip.get('video_title_for_youtube_short') or topic_hint or 'Untitled clip'}\n"
        f"- Existing Hook: {clip.get('hook_text') or clip.get('viral_hook_text') or ''}\n"
        f"- Description: {clip.get('description') or clip.get('video_description_for_tiktok') or clip.get('context_summary') or ''}\n"
        f"- Virality Reason: {clip.get('reason') or clip.get('virality_reason') or clip.get('why') or ''}\n"
        f"- Transcript Excerpt: {(clip.get('transcript_excerpt') or clip.get('transcript') or '')[:1600]}\n"
        f"- Extra Topic/Creator Guidance: {topic_hint}\n"
    )


def generate_viral_pack(
    clip: Optional[Dict[str, Any]] = None,
    *,
    topic_hint: str = "",
    tone: str = "bold",
    language: Optional[str] = None,
    target_platforms: Optional[Sequence[str]] = None,
    use_ai: bool = True,
    ai_config: Optional[Dict[str, Any]] = None,
    transport: Optional[Any] = None,
) -> Dict[str, Any]:
    """Generate a complete viral publishing pack using ai_router with safe offline fallback."""
    c = dict(clip or {})
    source_blob = " ".join(
        str(c.get(k) or "")
        for k in (
            "title",
            "video_title_for_youtube_short",
            "hook_text",
            "viral_hook_text",
            "description",
            "video_description_for_tiktok",
            "context_summary",
            "why",
            "transcript_excerpt",
            "transcript",
        )
    ) + " " + (topic_hint or "")
    detected_lang = language or _detect_dominant_language(source_blob)

    if use_ai:
        try:
            cfg = ai_config or ai_router.resolve_runtime_config()
            if ai_router.active(cfg):
                prompt = _build_prompt(
                    c,
                    topic_hint=topic_hint,
                    tone=tone,
                    language=detected_lang,
                    target_platforms=list(target_platforms or ()),
                )
                generated, usage = ai_router.generate_json(
                    prompt,
                    ViralPackSchema,
                    task_role="general",
                    config=cfg,
                    timeout=45.0,
                    transport=transport,
                )
                generated["tone"] = tone
                generated["language"] = detected_lang
                generated["source"] = f"ai:{usage.get('provider', 'router')}"
                return normalize_viral_pack(generated)
        except Exception as exc:
            log.warning("AI viral pack generation failed; using deterministic fallback: %s", exc)

    return build_offline_viral_pack(
        c,
        topic_hint=topic_hint,
        tone=tone,
        language=detected_lang,
    )


async def async_generate_viral_pack(
    clip: Optional[Dict[str, Any]] = None,
    **kwargs: Any,
) -> Dict[str, Any]:
    """Non-blocking wrapper for FastAPI endpoints and async schedulers."""
    return await asyncio.to_thread(generate_viral_pack, clip, **kwargs)


def pick_caption_for_platform(pack: Dict[str, Any], platform: str) -> Dict[str, Any]:
    """Extract normalized title, caption/text, and tags tailored to one social platform."""
    p = (platform or "").strip().lower()
    if p in ("youtube", "youtube_shorts", "yt"):
        return {
            "title": pack.get("youtube_title") or pack.get("hook_text") or "Peakclips Short",
            "caption": pack.get("youtube_description") or "",
            "tags": pack.get("youtube_tags") or [],
        }
    if p in ("tiktok", "tiktok-business"):
        return {
            "title": pack.get("tiktok_title") or pack.get("youtube_title") or "",
            "caption": pack.get("tiktok_caption") or "",
            "tags": pack.get("hashtags") or [],
        }
    if p in ("instagram", "instagram-standalone", "reels"):
        return {
            "title": pack.get("tiktok_title") or "",
            "caption": pack.get("instagram_caption") or "",
            "tags": pack.get("hashtags") or [],
        }
    if p in ("x", "twitter"):
        return {
            "title": "",
            "caption": pack.get("x_post") or "",
            "tags": pack.get("hashtags") or [],
        }
    if p in ("threads",):
        return {
            "title": "",
            "caption": pack.get("threads_post") or "",
            "tags": pack.get("hashtags") or [],
        }
    if p in ("bluesky", "bsky"):
        return {
            "title": "",
            "caption": pack.get("bluesky_post") or "",
            "tags": pack.get("hashtags") or [],
        }
    if p in ("linkedin", "linkedin-page"):
        return {
            "title": pack.get("youtube_title") or "",
            "caption": pack.get("linkedin_post") or "",
            "tags": pack.get("hashtags") or [],
        }
    if p in ("facebook", "fb"):
        return {
            "title": pack.get("youtube_title") or "",
            "caption": pack.get("facebook_caption") or "",
            "tags": pack.get("hashtags") or [],
        }
    if p in ("discord", "telegram", "webhook"):
        hook = pack.get("hook_text") or ""
        desc = pack.get("tiktok_caption") or pack.get("youtube_description") or ""
        return {
            "title": pack.get("youtube_title") or hook,
            "caption": _truncate_smart(f"**{hook}**\n\n{desc}".strip(), 1000 if p == "telegram" else 1900),
            "tags": pack.get("hashtags") or [],
        }
    return {
        "title": pack.get("youtube_title") or "",
        "caption": pack.get("tiktok_caption") or pack.get("youtube_description") or "",
        "tags": pack.get("hashtags") or [],
    }
