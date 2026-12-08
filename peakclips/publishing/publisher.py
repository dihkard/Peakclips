"""
Peakclips Auto-Publish Orchestrator & Persistent SQLite Scheduler Worker.

Handles:
- Automatic clip selection, viral hook/title/caption/hashtag generation, and
  multi-platform dispatch when a Peakclips job or live stream clip completes.
- Smart time-slot calculation to stagger clips naturally across peak hours.
- Persistent background polling loop (`publish_queue` in SQLite) supporting
  scheduled, immediate, draft, retry, and automation webhook delivery across
  Postiz, Native Direct (Bluesky, Discord, Telegram, YouTube, TikTok, X,
  Webhook), and Upload-Post engines.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import json
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import httpx

import peakclips.core.db as peakclips_db
from peakclips.core.security import validate_outbound_url
import peakclips.core.ssrf as ssrf_guard
import peakclips.publishing.accounts as social_accounts
import peakclips.publishing.platforms as social_platforms
import peakclips.ai.viral_copy as viral_copy

log = logging.getLogger("peakclips.social_publisher")

SCHEDULER_POLL_SECONDS = 15.0
MAX_AUTO_RETRIES = 2


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def compute_smart_slots(
    count: int,
    *,
    spacing_hours: float = 4.0,
    preferred_hours_utc: Sequence[int] = (9, 13, 17, 20),
    start_from: Optional[datetime] = None,
) -> List[str]:
    """
    Generate staggered future UTC ISO timestamps avoiding back-to-back spam.
    Aligns to upcoming preferred peak hours when spacing >= 3h, or adds
    uniform spacing_hours offsets when tight spacing is chosen.
    """
    if count <= 0:
        return []
    now = (start_from or datetime.now(timezone.utc)).astimezone(timezone.utc)
    gap = max(0.5, float(spacing_hours or 4.0))

    slots: List[str] = []
    if gap >= 3.0 and preferred_hours_utc:
        hours = sorted({int(h) % 24 for h in preferred_hours_utc})
        cursor_day = now.replace(minute=0, second=0, microsecond=0)
        day_offset = 0
        while len(slots) < count and day_offset <= 30:
            day_base = (cursor_day + timedelta(days=day_offset)).replace(hour=0)
            for h in hours:
                candidate = day_base.replace(hour=h)
                if candidate <= now + timedelta(minutes=10):
                    continue
                if slots:
                    prev = datetime.fromisoformat(slots[-1].replace("Z", "+00:00"))
                    if (candidate - prev).total_seconds() < max(1800.0, (gap - 0.5) * 3600.0):
                        continue
                slots.append(candidate.isoformat().replace("+00:00", "Z"))
                if len(slots) >= count:
                    break
            day_offset += 1
    while len(slots) < count:
        idx = len(slots) + 1
        candidate = now + timedelta(hours=gap * idx)
        slots.append(candidate.isoformat().replace("+00:00", "Z"))
    return slots[:count]


def _extract_clip_filename(clip: Dict[str, Any]) -> str:
    """Resolve filename from explicit `filename` field or `/videos/...` / `url` path."""
    fn = str(clip.get("filename") or "").strip()
    if fn:
        return Path(fn).name
    for key in ("video_url", "url", "download_url"):
        raw = str(clip.get(key) or "").split("?", 1)[0].split("#", 1)[0].strip()
        if raw and "/" in raw:
            name = Path(raw).name
            if name.lower().endswith((".mp4", ".mov", ".webm")):
                return name
    return ""


def _parse_video_url_relpath(raw_url: str) -> Optional[Tuple[str, str]]:
    """Extract (job_id, filename) from `/videos/{job_id}/{filename}` or `/output/{job_id}/{filename}`."""
    clean = str(raw_url or "").split("?", 1)[0].split("#", 1)[0].strip()
    for prefix in ("/videos/", "/output/"):
        if clean.startswith(prefix):
            rest = clean[len(prefix):].strip("/")
            parts = rest.split("/", 1)
            if (
                len(parts) == 2
                and parts[0]
                and parts[1]
                and ".." not in parts[0]
                and ".." not in parts[1]
                and "/" not in parts[0]
                and "\\" not in parts[0]
                and "/" not in parts[1]
                and "\\" not in parts[1]
            ):
                return parts[0], Path(parts[1]).name
    return None


def resolve_clip_file_path(clip: Dict[str, Any], *, job_id: str = "", job: Optional[Dict[str, Any]] = None) -> Optional[str]:
    """Locate the rendered clip MP4 on disk safely."""
    candidates: List[Path] = []
    output_root = Path(os.environ.get("OUTPUT_DIR") or "output")
    raw_fp = str(clip.get("file_path") or clip.get("video_path") or "").strip()
    if raw_fp:
        candidates.append(Path(raw_fp))
    filename = _extract_clip_filename(clip)
    output_dir = str((job or {}).get("output_dir") or "").strip()
    if output_dir and filename:
        candidates.append(Path(output_dir) / filename)
    if job_id and filename:
        candidates.append(output_root / job_id / filename)
    for key in ("video_url", "url", "download_url"):
        parsed = _parse_video_url_relpath(str(clip.get(key) or ""))
        if parsed:
            u_job, u_file = parsed
            candidates.append(output_root / u_job / u_file)
            candidates.append(Path("output") / u_job / u_file)
    if filename:
        candidates.append(output_root / filename)

    for cand in candidates:
        try:
            if cand.is_file():
                return str(cand.resolve())
        except Exception:
            continue
    return None


def build_public_clip_url(
    clip: Dict[str, Any],
    *,
    job_id: str = "",
    public_base_url: str = "",
) -> Optional[str]:
    """Compute shareable clip URL matching Peakclips' `/videos/{job_id}/{filename}` route."""
    url = str(clip.get("video_url") or clip.get("url") or clip.get("download_url") or "").strip()
    if url.startswith(("http://", "https://")):
        return url
    base = (public_base_url or os.environ.get("PEAKCLIPS_PUBLIC_URL") or "").strip().rstrip("/")
    fn = _extract_clip_filename(clip)
    if not url and job_id and fn:
        url = f"/videos/{job_id}/{fn}"
    if base and url.startswith("/"):
        return f"{base}{url}"
    return url or None


def dispatch_post(
    post_id: str,
    *,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    shared_postiz_media: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Execute one queued publish_queue item immediately against its configured engine."""
    post = peakclips_db.get_publish_post(post_id, db_path=db_path)
    if not post:
        raise ValueError(f"Publish queue item '{post_id}' not found.")

    attempts = int(post.get("attempts") or 0) + 1
    peakclips_db.update_publish_post(
        post_id,
        {"status": "publishing", "attempts": attempts, "last_error": ""},
        db_path=db_path,
    )

    engine = str(post.get("engine") or "direct").strip().lower()
    platform = social_accounts.normalize_platform_id(str(post.get("platform") or ""))
    conn_id = str(post.get("connection_id") or "")
    conn = peakclips_db.get_social_connection(conn_id, include_secrets=True, db_path=db_path) if conn_id else None

    clip_path = str(post.get("clip_path") or "").strip() or None
    if clip_path and not Path(clip_path).is_file():
        clip_path = None
    title = str(post.get("title") or "")
    caption = str(post.get("caption") or "")
    tags = list(post.get("tags") or [])
    meta = dict(post.get("meta") or {})
    owner_id = peakclips_db.get_record_owner("publish_queue", post_id, db_path=db_path) or None
    cfg = social_accounts.get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)

    try:
        if engine == "postiz":
            if not conn:
                raise RuntimeError(f"Postiz channel connection '{conn_id}' no longer exists.")
            client = social_accounts.PostizClient(
                cfg.get("postiz_api_key") or "",
                cfg.get("postiz_base_url"),
                transport=transport,
            )
            media_ref = shared_postiz_media or meta.get("postiz_media")
            if not media_ref and clip_path:
                media_ref = client.upload_media(clip_path)
            ident = str((conn.get("meta") or {}).get("postiz_identifier") or conn.get("platform") or platform)
            settings = social_accounts.build_postiz_settings(
                ident,
                title=title,
                tags=tags,
                meta=meta,
            )
            value_entry: Dict[str, Any] = {"content": caption}
            if media_ref and isinstance(media_ref, dict):
                value_entry["image"] = [{"id": media_ref["id"], "path": media_ref["path"]}]
            else:
                value_entry["image"] = []
            post_type = str(meta.get("postiz_post_type") or "now")
            res = client.create_post(
                posts=[
                    {
                        "integration": {"id": str(conn.get("external_id") or "")},
                        "value": [value_entry],
                        "settings": settings,
                    }
                ],
                post_type=post_type,
                scheduled_date=post.get("scheduled_at") if post_type == "schedule" else None,
            )
            remote_id = ""
            if isinstance(res, list) and res and isinstance(res[0], dict):
                remote_id = str(res[0].get("postId") or res[0].get("id") or "")
            elif isinstance(res, dict):
                remote_id = str(res.get("postId") or res.get("id") or "")
            final_status = "draft" if post_type == "draft" else "published"
            return peakclips_db.update_publish_post(
                post_id,
                {
                    "status": final_status,
                    "remote_post_id": remote_id,
                    "published_at": _utc_now_iso() if final_status == "published" else None,
                    "last_error": "",
                    "meta": {**meta, "postiz_media": media_ref, "response": res},
                },
                db_path=db_path,
            ) or {}

        if engine == "upload_post":
            api_key = str(cfg.get("upload_post_api_key") or "").strip()
            profile = str((conn or {}).get("handle") or cfg.get("upload_post_user_id") or "").strip()
            if not api_key or not profile:
                raise RuntimeError("Missing Upload-Post API key or user profile.")
            if not clip_path:
                raise FileNotFoundError("Upload-Post requires the rendered MP4 file on disk.")
            data: Dict[str, Any] = {
                "user": profile,
                "title": social_platforms.youtube_title(title or caption or "Peakclips Short")
                if platform == "youtube"
                else (caption or title),
                "platform[]": [platform],
            }
            if caption and platform == "youtube":
                data["description"] = caption
            with open(clip_path, "rb") as fh:
                files = {"video": (Path(clip_path).name, fh.read(), "video/mp4")}
            with httpx.Client(timeout=180.0, transport=transport) as client:
                resp = client.post(
                    "https://api.upload-post.com/api/upload",
                    headers={"Authorization": f"Apikey {api_key}"},
                    data=data,
                    files=files,
                )
            if resp.status_code >= 400:
                raise RuntimeError(f"Upload-Post error ({resp.status_code}): {resp.text[:250]}")
            up_data = resp.json() if resp.text.strip() else {}
            rid = str(up_data.get("request_id") or up_data.get("job_id") or "")
            return peakclips_db.update_publish_post(
                post_id,
                {
                    "status": "published",
                    "remote_post_id": rid,
                    "published_at": _utc_now_iso(),
                    "last_error": "",
                    "meta": {**meta, "response": up_data},
                },
                db_path=db_path,
            ) or {}

        # Default: engine == "direct"
        if not conn:
            raise RuntimeError(f"Direct connection '{conn_id}' not found.")
        res = social_accounts.publish_direct_to_connection(
            conn,
            video_path=clip_path,
            title=title,
            caption=caption,
            tags=tags,
            public_video_url=post.get("clip_url") or None,
            meta=meta,
            db_path=db_path,
            transport=transport,
        )
        return peakclips_db.update_publish_post(
            post_id,
            {
                "status": "published",
                "remote_post_id": str(res.get("remote_id") or ""),
                "published_at": _utc_now_iso(),
                "last_error": "",
                "meta": {**meta, "post_url": res.get("post_url"), "response": res.get("response")},
            },
            db_path=db_path,
        ) or {}

    except Exception as exc:
        err_msg = str(exc)[:600]
        log.warning("Publish post %s failed (attempt %d): %s", post_id, attempts, err_msg)
        permanent_err = isinstance(exc, (FileNotFoundError, ValueError))
        if not permanent_err and attempts <= MAX_AUTO_RETRIES:
            backoff_sec = 60 * (2 ** max(0, attempts - 1))
            next_at = (
                (datetime.now(timezone.utc) + timedelta(seconds=backoff_sec))
                .isoformat()
                .replace("+00:00", "Z")
            )
            return peakclips_db.update_publish_post(
                post_id,
                {
                    "status": "scheduled",
                    "scheduled_at": next_at,
                    "last_error": err_msg,
                    "meta": {**meta, "last_attempt_at": _utc_now_iso(), "retry_scheduled": True},
                },
                db_path=db_path,
            ) or {}
        return peakclips_db.update_publish_post(
            post_id,
            {
                "status": "failed",
                "last_error": err_msg,
                "meta": {**meta, "last_attempt_at": _utc_now_iso()},
            },
            db_path=db_path,
        ) or {}


def send_global_automation_webhook(
    event_name: str,
    payload: Dict[str, Any],
    *,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> bool:
    """Fire configured global automation webhook if webhook_url is set."""
    cfg = social_accounts.get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)
    url = str(cfg.get("webhook_url") or "").strip()
    if not url:
        return False
    billing_mode = os.environ.get("BILLING_ENABLED", "").strip() == "1"
    validate_outbound_url(
        url,
        allow_localhost=not billing_mode,
        verify_dns=(transport is None and billing_mode),
    )
    secret = str(cfg.get("webhook_secret") or "").strip()
    body = {
        "event": event_name,
        "timestamp": _utc_now_iso(),
        **payload,
    }
    raw_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json", "X-Peakclips-Event": event_name}
    if secret:
        sig = hmac.new(secret.encode("utf-8"), raw_bytes, hashlib.sha256).hexdigest()
        headers["X-Peakclips-Signature"] = f"sha256={sig}"
    try:
        ctx = ssrf_guard.guarded() if (transport is None and billing_mode) else contextlib.nullcontext()
        with ctx:
            with httpx.Client(timeout=15.0, transport=transport) as client:
                resp = client.post(url, headers=headers, content=raw_bytes)
        return resp.status_code < 400
    except Exception as exc:
        log.warning("Global publish webhook delivery failed: %s", exc)
        return False


def _select_connections(
    *,
    connection_ids: Optional[Sequence[str]] = None,
    platforms: Optional[Sequence[str]] = None,
    engine: Optional[str] = None,
    db_path: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    billing_mode = os.environ.get("BILLING_ENABLED", "").strip() == "1"
    all_conns = peakclips_db.list_social_connections(include_secrets=False, db_path=db_path)
    if owner_id:
        owned_ids = peakclips_db.list_owned_ids("social_connections", owner_id, db_path=db_path)
        all_conns = [c for c in all_conns if c["id"] in owned_ids]
    elif billing_mode:
        # Never expose or trigger connections across tenants on an unowned job.
        return []
    active = [c for c in all_conns if c.get("status") == "connected"]
    if connection_ids:
        wanted = {str(cid).strip() for cid in connection_ids if str(cid).strip()}
        return [c for c in active if c["id"] in wanted]
    filtered = active
    if engine and engine != "auto":
        filtered = [c for c in filtered if c.get("engine") == engine]
    if platforms:
        norm_plats = {social_accounts.normalize_platform_id(p) for p in platforms if str(p).strip()}
        filtered = [c for c in filtered if social_accounts.normalize_platform_id(c.get("platform") or "") in norm_plats]
    return filtered


def queue_clip_for_connections(
    *,
    clip: Dict[str, Any],
    viral_pack: Dict[str, Any],
    connections: Sequence[Dict[str, Any]],
    mode: str = "now",
    scheduled_at: Optional[str] = None,
    job_id: str = "",
    job: Optional[Dict[str, Any]] = None,
    custom_overrides: Optional[Dict[str, Any]] = None,
    dispatch_immediate: bool = True,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Create publish_queue entries for one clip across one or more target connections.
    Uploads Postiz media only once when multiple Postiz channels share the same clip.
    """
    cfg = social_accounts.get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)
    clip_path = resolve_clip_file_path(clip, job_id=job_id, job=job)
    clip_url = build_public_clip_url(clip, job_id=job_id, public_base_url=cfg.get("public_base_url") or "")
    overrides = dict(custom_overrides or {})
    mode_norm = str(mode or "now").strip().lower()

    shared_postiz_media: Optional[Dict[str, str]] = None
    if mode_norm in ("now", "draft") and dispatch_immediate and clip_path:
        has_postiz = any(c.get("engine") == "postiz" for c in connections)
        if has_postiz and cfg.get("postiz_api_key"):
            try:
                p_client = social_accounts.PostizClient(
                    cfg["postiz_api_key"], cfg.get("postiz_base_url"), transport=transport
                )
                shared_postiz_media = p_client.upload_media(clip_path)
            except Exception as exc:
                log.warning("Pre-upload to Postiz failed (will retry per post): %s", exc)

    results: List[Dict[str, Any]] = []
    per_plat = overrides.get("per_platform_captions") if isinstance(overrides.get("per_platform_captions"), dict) else {}
    resolved_fn = _extract_clip_filename(clip) or (Path(clip_path).name if clip_path else "")
    for conn in connections:
        plat = social_accounts.normalize_platform_id(str(conn.get("platform") or ""))
        copy_info = viral_copy.pick_caption_for_platform(viral_pack, plat)
        plat_ovr = per_plat.get(plat) if isinstance(per_plat.get(plat), dict) else {}
        title = str(plat_ovr.get("title") or overrides.get("title") or copy_info.get("title") or viral_pack.get("youtube_title") or "")
        caption = str(plat_ovr.get("caption") or overrides.get("caption") or copy_info.get("caption") or viral_pack.get("tiktok_caption") or "")
        tags = list(plat_ovr.get("tags") or overrides.get("tags") or copy_info.get("tags") or viral_pack.get("hashtags") or [])

        queue_status = "scheduled" if (mode_norm in ("schedule", "smart_queue") and scheduled_at) else (
            "queued" if mode_norm in ("now", "draft") else "scheduled"
        )
        meta: Dict[str, Any] = {
            "account_name": conn.get("account_name"),
            "handle": conn.get("handle"),
            "hook_text": viral_pack.get("hook_text"),
            "mode": mode_norm,
            "postiz_post_type": "draft" if mode_norm == "draft" else "now",
        }
        if shared_postiz_media and conn.get("engine") == "postiz":
            meta["postiz_media"] = shared_postiz_media
        if isinstance(overrides.get("meta"), dict):
            meta.update(overrides["meta"])

        row = peakclips_db.enqueue_publish_post(
            {
                "job_id": job_id,
                "clip_filename": resolved_fn,
                "clip_path": clip_path or "",
                "clip_url": clip_url or "",
                "connection_id": conn["id"],
                "engine": conn["engine"],
                "platform": plat,
                "title": title,
                "caption": caption,
                "tags": tags,
                "hook_text": str(viral_pack.get("hook_text") or ""),
                "status": queue_status,
                "scheduled_at": scheduled_at,
                "meta": meta,
            },
            db_path=db_path,
        )

        if owner_id:
            peakclips_db.set_record_owner("publish_queue", row["id"], owner_id, db_path=db_path)

        if mode_norm in ("now", "draft") and dispatch_immediate:
            row = dispatch_post(
                row["id"],
                db_path=db_path,
                transport=transport,
                shared_postiz_media=shared_postiz_media if conn.get("engine") == "postiz" else None,
            )
            if owner_id:
                peakclips_db.set_record_owner("publish_queue", row["id"], owner_id, db_path=db_path)
        results.append(row)

    return results


def handle_job_auto_publish(
    job_id: str,
    job: Optional[Dict[str, Any]] = None,
    auto_cfg: Optional[Dict[str, Any]] = None,
    *,
    live_clip: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Automatic post-render hook called when a clip job finishes or a live clip completes.
    Never raises to the outer pipeline so render completion always stays safe.
    """
    job_data = dict(job or {})
    billing_mode = os.environ.get("BILLING_ENABLED", "").strip() == "1"
    resolved_owner: Optional[str] = str(owner_id).strip() if owner_id else None
    if not resolved_owner:
        raw_job_owner = job_data.get("user_id") if job_data.get("user_id") is not None else job_data.get("owner_id")
        if raw_job_owner is not None and str(raw_job_owner).strip():
            resolved_owner = str(raw_job_owner).strip()
    if not resolved_owner and billing_mode and job_id:
        table_name = "live_sessions" if job_id.startswith("live_") else "jobs_index"
        rec_key = job_id[5:] if table_name == "live_sessions" else job_id
        resolved_owner = peakclips_db.get_record_owner(table_name, rec_key, db_path=db_path) or None

    cfg_owner = resolved_owner if billing_mode else (resolved_owner or None)
    global_cfg = social_accounts.get_publish_config(
        include_secrets=True,
        db_path=db_path,
        owner_id=cfg_owner or ("__unowned__" if billing_mode else None),
    )
    global_rule = dict(global_cfg.get("auto_publish") or {})
    job_rule = dict(auto_cfg or job_data.get("auto_publish") or {})

    # Merge explicit job rule over global rule: an explicit toggle in MediaInput overrides global.
    merged: Dict[str, Any] = {**global_rule, **{k: v for k, v in job_rule.items() if v is not None}}
    if live_clip is not None:
        enabled = bool(job_rule.get("enabled") if "enabled" in job_rule else global_rule.get("live_auto_publish"))
    else:
        enabled = bool(job_rule.get("enabled") if "enabled" in job_rule else global_rule.get("enabled"))

    if not enabled:
        return {"enabled": False, "queued": 0, "posts": []}

    raw_clips: List[Dict[str, Any]] = []
    if live_clip is not None:
        raw_clips = [dict(live_clip)]
    else:
        result_obj = job_data.get("result") or {}
        if isinstance(result_obj, dict) and isinstance(result_obj.get("clips"), list):
            raw_clips = list(result_obj["clips"])

    if not raw_clips:
        return {"enabled": True, "queued": 0, "posts": [], "reason": "no_clips"}

    min_score = float(merged.get("min_score") or 0.0)
    max_clips = max(1, min(10, int(merged.get("max_clips") or 3)))

    def _clip_score(c: Dict[str, Any]) -> float:
        for k in ("overall_score", "viral_score", "score"):
            try:
                if c.get(k) is not None:
                    return float(c[k])
            except Exception:
                pass
        return 7.5

    eligible = [c for c in raw_clips if _clip_score(c) >= min_score or len(raw_clips) == 1]
    if not eligible:
        eligible = raw_clips[:1]
    eligible.sort(key=_clip_score, reverse=True)
    selected_clips = eligible[:max_clips]

    target_conns = _select_connections(
        connection_ids=merged.get("connection_ids") or None,
        platforms=merged.get("platforms") or None,
        engine=merged.get("engine") or None,
        db_path=db_path,
        owner_id=resolved_owner,
    )

    mode = str(merged.get("mode") or "now").strip().lower()
    tone = str(merged.get("tone") or "bold")
    language = merged.get("language")
    if not language or str(language).lower() == "auto":
        language = None
    spacing_hours = float(merged.get("spacing_hours") or 4.0)
    smart_slots = compute_smart_slots(len(selected_clips), spacing_hours=spacing_hours) if mode == "smart_queue" else []

    all_posts: List[Dict[str, Any]] = []
    enriched_summaries: List[Dict[str, Any]] = []

    for idx, clip in enumerate(selected_clips):
        pack = viral_copy.generate_viral_pack(
            clip,
            topic_hint=str(merged.get("topic_hint") or ""),
            tone=tone,
            language=language,
            target_platforms=[c.get("platform") for c in target_conns],
            use_ai=bool(merged.get("use_ai", True)),
            transport=transport,
        )
        # Attach viral copy onto live clip object so frontend ResultCard displays it immediately
        clip["viral_pack"] = pack
        clip.setdefault("hook_text", pack.get("hook_text"))
        clip.setdefault("title", pack.get("youtube_title"))

        sched_at = smart_slots[idx] if (mode == "smart_queue" and idx < len(smart_slots)) else merged.get("scheduled_at")
        if target_conns:
            posts = queue_clip_for_connections(
                clip=clip,
                viral_pack=pack,
                connections=target_conns,
                mode="schedule" if mode == "smart_queue" else mode,
                scheduled_at=sched_at,
                job_id=job_id,
                job=job_data,
                dispatch_immediate=(mode in ("now", "draft")),
                db_path=db_path,
                transport=transport,
                owner_id=resolved_owner,
            )
            all_posts.extend(posts)
        enriched_summaries.append(
            {
                "filename": clip.get("filename"),
                "hook_text": pack.get("hook_text"),
                "youtube_title": pack.get("youtube_title"),
                "hashtags": pack.get("hashtags"),
            }
        )

    if merged.get("webhook_enabled") and global_cfg.get("webhook_url"):
        send_global_automation_webhook(
            "clips.auto_published",
            {
                "job_id": job_id,
                "clips": enriched_summaries,
                "post_count": len(all_posts),
                "mode": mode,
            },
            db_path=db_path,
            transport=transport,
            owner_id=resolved_owner or ("__unowned__" if billing_mode else None),
        )

    logs = job_data.get("logs")
    if isinstance(logs, list):
        logs.append(
            f"📣 Auto Publish: prepared {len(selected_clips)} viral copy pack(s) "
            f"and queued {len(all_posts)} social post(s) ({mode})."
        )

    return {
        "enabled": True,
        "selected_clips": len(selected_clips),
        "queued": len(all_posts),
        "posts": all_posts,
        "copies": enriched_summaries,
    }


def process_due_posts(*, db_path: Optional[str] = None, transport: Optional[httpx.BaseTransport] = None) -> int:
    """Process all due queued/scheduled posts once. Returns number of dispatches attempted."""
    due = peakclips_db.list_due_publish_posts(_utc_now_iso(), limit=15, db_path=db_path)
    processed = 0
    for item in due:
        dispatch_post(item["id"], db_path=db_path, transport=transport)
        processed += 1
    return processed


async def scheduler_loop(stop_event: Optional[asyncio.Event] = None) -> None:
    """Long-running background worker that dispatches due social posts from SQLite."""
    log.info("Peakclips Social Auto-Publish scheduler loop started (interval=%.0fs)", SCHEDULER_POLL_SECONDS)
    while not (stop_event and stop_event.is_set()):
        try:
            count = await asyncio.to_thread(process_due_posts)
            if count:
                log.info("Auto-Publish scheduler processed %d due post(s).", count)
        except asyncio.CancelledError:
            break
        except Exception as exc:
            log.warning("Auto-Publish scheduler tick error: %s", exc)
        await asyncio.sleep(SCHEDULER_POLL_SECONDS)


def _normalize_score(raw_score: Any) -> Optional[float]:
    if raw_score is None:
        return None
    try:
        val = float(raw_score)
        if val <= 1.0:
            return round(val * 10.0, 1)
        if val > 10.0:
            return round(val / 10.0, 1)
        return round(val, 1)
    except Exception:
        return None


def _clip_style_rank(filename: str) -> Tuple[int, int]:
    """Prefer clean styled versions (subtitled / hooked / recut) over raw or watermarked."""
    wm = 0 if filename.startswith("wm_") else 1
    styled = 1 if filename.startswith(("subtitled_", "hooked_", "recut_", "hook_")) else 0
    return (wm, styled)


def list_publishable_clips(
    *,
    job_id: Optional[str] = None,
    limit: int = 80,
    output_root: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Discover all rendered clips across video jobs (completed or partially rendered on disk)
    and Live Studio sessions, cross-referenced with publish_queue delivery history.
    """
    root = Path(output_root or os.environ.get("OUTPUT_DIR") or "output")
    job_records = {r["job_id"]: r for r in peakclips_db.list_job_records(limit=100, db_path=db_path)}
    queue_posts = peakclips_db.list_publish_posts(limit=400, db_path=db_path)

    # Index publish history by (job_id, clip_filename)
    posts_by_clip: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    for p in queue_posts:
        k = (str(p.get("job_id") or ""), str(p.get("clip_filename") or ""))
        posts_by_clip.setdefault(k, []).append(
            {
                "id": p.get("id"),
                "platform": p.get("platform"),
                "engine": p.get("engine"),
                "status": p.get("status"),
                "scheduled_at": p.get("scheduled_at"),
                "post_url": p.get("post_url"),
                "last_error": p.get("last_error"),
            }
        )

    clips: List[Dict[str, Any]] = []
    batches_map: Dict[str, Dict[str, Any]] = {}

    if root.is_dir():
        job_dirs = [d for d in root.iterdir() if d.is_dir() and d.name not in ("thumbnails",)]
        job_dirs.sort(key=lambda d: d.stat().st_mtime, reverse=True)
        for jdir in job_dirs:
            jid = jdir.name
            if job_id and jid != job_id:
                continue
            meta_files = sorted(jdir.glob("*_metadata.json"), key=lambda p: p.stat().st_mtime, reverse=True)
            meta_obj: Dict[str, Any] = {}
            base_name = ""
            if meta_files:
                base_name = meta_files[0].name.replace("_metadata.json", "")
                try:
                    loaded = json.loads(meta_files[0].read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        meta_obj = loaded
                except Exception:
                    meta_obj = {}

            shorts = meta_obj.get("shorts") if isinstance(meta_obj.get("shorts"), list) else []
            source_file_name = f"{base_name}.mp4" if base_name else ""

            # Group candidate clip files on disk by clip number so we surface only the newest styled render per clip
            grouped: Dict[str, List[Path]] = {}
            for fp in jdir.glob("*.mp4"):
                fname = fp.name
                if fname.startswith(("temp_", ".")) or fname == source_file_name:
                    continue
                try:
                    if fp.stat().st_size < 4096:
                        continue
                except OSError:
                    continue
                m = re.search(r"_clip_(\d+)\.mp4$", fname)
                bucket_key = f"clip_{m.group(1)}" if m else fname
                grouped.setdefault(bucket_key, []).append(fp)

            if not grouped:
                continue

            rec = job_records.get(jid) or {}
            ep_ctx = meta_obj.get("episode_context") if isinstance(meta_obj.get("episode_context"), dict) else {}
            batch_title = (
                ep_ctx.get("topic")
                or (base_name.replace("_", " ") if base_name else "")
                or rec.get("title")
                or jid
            )
            batch_clips: List[Dict[str, Any]] = []

            def _sort_bucket(k: str) -> Tuple[int, str]:
                m = re.match(r"clip_(\d+)$", k)
                return (int(m.group(1)), k) if m else (9999, k)

            for bkey in sorted(grouped.keys(), key=_sort_bucket):
                candidates = grouped[bkey]
                best_fp = max(candidates, key=lambda p: (_clip_style_rank(p.name), p.stat().st_mtime))
                fname = best_fp.name
                m = re.search(r"_clip_(\d+)\.mp4$", fname)
                clip_idx = int(m.group(1)) - 1 if m else len(batch_clips)
                short_meta = shorts[clip_idx] if 0 <= clip_idx < len(shorts) and isinstance(shorts[clip_idx], dict) else {}

                start_sec = float(short_meta.get("start") or 0.0)
                end_sec = float(short_meta.get("end") or 0.0)
                duration = round(max(0.0, end_sec - start_sec), 1) if end_sec > start_sec else None
                raw_score = (
                    short_meta.get("overall_score")
                    or (short_meta.get("scores") or {}).get("overall")
                    or short_meta.get("predicted_score")
                )

                title = (
                    short_meta.get("video_title_for_youtube_short")
                    or short_meta.get("title")
                    or f"{batch_title} — Clip {clip_idx + 1}"
                )
                hook = str(short_meta.get("viral_hook_text") or short_meta.get("hook_text") or "").strip()
                desc_tt = str(short_meta.get("video_description_for_tiktok") or "").strip()
                desc_ig = str(short_meta.get("video_description_for_instagram") or "").strip()
                why = str(short_meta.get("why") or short_meta.get("context_summary") or "").strip()

                records = posts_by_clip.get((jid, fname)) or []
                mtime = datetime.fromtimestamp(best_fp.stat().st_mtime, tz=timezone.utc).isoformat().replace("+00:00", "Z")
                clip_item = {
                    "id": f"{jid}::{fname}",
                    "source_type": "job",
                    "job_id": jid,
                    "clip_index": clip_idx,
                    "filename": fname,
                    "file_path": str(best_fp.resolve()),
                    "video_url": f"/videos/{jid}/{fname}",
                    "batch_title": batch_title,
                    "title": title,
                    "hook_text": hook,
                    "description": desc_tt or desc_ig or why,
                    "video_description_for_tiktok": desc_tt,
                    "video_description_for_instagram": desc_ig,
                    "why": why,
                    "overall_score": _normalize_score(raw_score),
                    "duration": duration,
                    "output_format": str(meta_obj.get("output_format") or "9:16"),
                    "is_subtitled": "subtitled_" in fname,
                    "is_hooked": "hooked_" in fname or "hook_" in fname,
                    "size_bytes": best_fp.stat().st_size,
                    "created_at": mtime,
                    "publish_records": records,
                }
                batch_clips.append(clip_item)
                clips.append(clip_item)

            batches_map[jid] = {
                "id": jid,
                "title": batch_title,
                "source_type": "job",
                "output_format": str(meta_obj.get("output_format") or "9:16"),
                "clip_count": len(batch_clips),
                "updated_at": batch_clips[0]["created_at"] if batch_clips else rec.get("updated_at") or "",
            }

    # Include ready Live Studio clips
    if not job_id or str(job_id).startswith("live_"):
        try:
            live_sessions = peakclips_db.list_live_sessions(limit=20, db_path=db_path)
            for sess in live_sessions:
                sid = sess["session_id"]
                live_jid = f"live_{sid}"
                if job_id and job_id != live_jid:
                    continue
                lclips = peakclips_db.list_live_clips(sid, db_path=db_path)
                sess_items: List[Dict[str, Any]] = []
                for lc in lclips:
                    if lc.get("status") != "ready":
                        continue
                    vpath = str(lc.get("video_path") or "").strip()
                    if vpath and not Path(vpath).is_file():
                        continue
                    fname = Path(vpath).name if vpath else f"{lc['clip_id']}.mp4"
                    records = posts_by_clip.get((live_jid, fname)) or []
                    c_item = {
                        "id": f"{live_jid}::{fname}",
                        "source_type": "live",
                        "job_id": live_jid,
                        "clip_index": 0,
                        "filename": fname,
                        "file_path": vpath,
                        "video_url": str(lc.get("video_url") or ""),
                        "thumbnail_url": str(lc.get("thumbnail_url") or ""),
                        "batch_title": sess.get("title") or f"Live Session {sid[:8]}",
                        "title": lc.get("title") or f"Live Highlight {lc['clip_id'][:6]}",
                        "hook_text": "",
                        "description": lc.get("context_summary") or lc.get("why") or "",
                        "why": lc.get("why") or "",
                        "transcript_excerpt": lc.get("transcript_excerpt") or "",
                        "overall_score": _normalize_score(lc.get("overall_score")),
                        "duration": None,
                        "output_format": "9:16",
                        "is_subtitled": False,
                        "is_hooked": False,
                        "size_bytes": Path(vpath).stat().st_size if vpath and Path(vpath).is_file() else 0,
                        "created_at": str(lc.get("created_at") or ""),
                        "publish_records": records,
                    }
                    sess_items.append(c_item)
                    clips.append(c_item)
                if sess_items:
                    batches_map[live_jid] = {
                        "id": live_jid,
                        "title": sess.get("title") or "Live Studio",
                        "source_type": "live",
                        "output_format": "9:16",
                        "clip_count": len(sess_items),
                        "updated_at": sess_items[0]["created_at"],
                    }
        except Exception as exc:
            log.warning("Could not scan Live Studio clips for Auto Publish: %s", exc)

    clips.sort(key=lambda c: str(c.get("created_at") or ""), reverse=True)
    clips = clips[: max(1, min(int(limit), 200))]
    batches = sorted(batches_map.values(), key=lambda b: str(b.get("updated_at") or ""), reverse=True)
    return {"batches": batches, "clips": clips, "total_clips": len(clips)}


def bulk_queue_clips(
    *,
    items: Sequence[Dict[str, Any]],
    connections: Sequence[Dict[str, Any]],
    mode: str = "smart_queue",
    scheduled_at: Optional[str] = None,
    spacing_hours: float = 4.0,
    tone: str = "bold",
    language: Optional[str] = None,
    use_ai: bool = True,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Queue multiple selected clips in one operation with staggered peak-hour slots."""
    mode_norm = str(mode or "smart_queue").strip().lower()
    slots = compute_smart_slots(len(items), spacing_hours=spacing_hours) if mode_norm == "smart_queue" else []

    queued_posts: List[Dict[str, Any]] = []
    for idx, entry in enumerate(items):
        clip = dict(entry.get("clip") or entry)
        jid = str(entry.get("job_id") or clip.get("job_id") or "")
        pack = entry.get("viral_pack")
        if not pack:
            pack = viral_copy.generate_viral_pack(
                clip,
                topic_hint=str(entry.get("topic_hint") or ""),
                tone=tone,
                language=language if (language and language.lower() != "auto") else None,
                target_platforms=[c.get("platform") for c in connections],
                use_ai=use_ai,
                transport=transport,
            )
        sched = slots[idx] if idx < len(slots) else scheduled_at
        overrides = {
            k: entry[k]
            for k in ("title", "caption", "tags", "per_platform_captions")
            if entry.get(k) is not None
        }
        posts = queue_clip_for_connections(
            clip=clip,
            viral_pack=pack,
            connections=connections,
            mode="schedule" if mode_norm == "smart_queue" else mode_norm,
            scheduled_at=sched,
            job_id=jid,
            custom_overrides=overrides,
            dispatch_immediate=(mode_norm == "now"),
            db_path=db_path,
            transport=transport,
            owner_id=owner_id,
        )
        queued_posts.extend(posts)

    return {"clip_count": len(items), "post_count": len(queued_posts), "posts": queued_posts}

