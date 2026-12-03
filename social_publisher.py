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
import hashlib
import hmac
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence

import httpx

import peakclips_db
import social_accounts
import social_platforms
import viral_copy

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


def resolve_clip_file_path(clip: Dict[str, Any], *, job_id: str = "", job: Optional[Dict[str, Any]] = None) -> Optional[str]:
    """Locate the rendered clip MP4 on disk safely."""
    candidates: List[Path] = []
    raw_fp = str(clip.get("file_path") or "").strip()
    if raw_fp:
        candidates.append(Path(raw_fp))
    filename = str(clip.get("filename") or "").strip()
    output_dir = str((job or {}).get("output_dir") or "").strip()
    if output_dir and filename:
        candidates.append(Path(output_dir) / Path(filename).name)
    if job_id and filename:
        candidates.append(Path("output") / job_id / Path(filename).name)
    raw_url = str(clip.get("url") or "").strip()
    if raw_url.startswith("/output/"):
        rel = raw_url.lstrip("/")
        candidates.append(Path(rel))
    elif filename:
        candidates.append(Path("output") / Path(filename).name)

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
    """Compute shareable clip URL when PEAKCLIPS_PUBLIC_URL / public_base_url is set."""
    url = str(clip.get("url") or clip.get("download_url") or "").strip()
    if url.startswith(("http://", "https://")):
        return url
    base = (public_base_url or os.environ.get("PEAKCLIPS_PUBLIC_URL") or "").strip().rstrip("/")
    if not url and job_id and clip.get("filename"):
        url = f"/output/{job_id}/{Path(str(clip['filename'])).name}"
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
    cfg = social_accounts.get_publish_config(include_secrets=True, db_path=db_path)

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
) -> bool:
    """Fire configured global automation webhook if webhook_url is set."""
    cfg = social_accounts.get_publish_config(include_secrets=True, db_path=db_path)
    url = str(cfg.get("webhook_url") or "").strip()
    if not url:
        return False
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
) -> List[Dict[str, Any]]:
    all_conns = peakclips_db.list_social_connections(include_secrets=False, db_path=db_path)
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
) -> List[Dict[str, Any]]:
    """
    Create publish_queue entries for one clip across one or more target connections.
    Uploads Postiz media only once when multiple Postiz channels share the same clip.
    """
    cfg = social_accounts.get_publish_config(include_secrets=True, db_path=db_path)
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
    for conn in connections:
        plat = social_accounts.normalize_platform_id(str(conn.get("platform") or ""))
        copy_info = viral_copy.pick_caption_for_platform(viral_pack, plat)
        title = str(overrides.get("title") or copy_info.get("title") or viral_pack.get("youtube_title") or "")
        caption = str(overrides.get("caption") or copy_info.get("caption") or viral_pack.get("tiktok_caption") or "")
        tags = list(overrides.get("tags") or copy_info.get("tags") or viral_pack.get("hashtags") or [])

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
                "clip_filename": str(clip.get("filename") or Path(clip_path).name if clip_path else clip.get("filename") or ""),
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

        if mode_norm in ("now", "draft") and dispatch_immediate:
            row = dispatch_post(
                row["id"],
                db_path=db_path,
                transport=transport,
                shared_postiz_media=shared_postiz_media if conn.get("engine") == "postiz" else None,
            )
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
) -> Dict[str, Any]:
    """
    Automatic post-render hook called when a clip job finishes or a live clip completes.
    Never raises to the outer pipeline so render completion always stays safe.
    """
    job_data = dict(job or {})
    global_cfg = social_accounts.get_publish_config(include_secrets=True, db_path=db_path)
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
