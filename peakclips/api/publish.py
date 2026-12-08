"""Auto-Publish, Postiz bridge, Direct OAuth2, instant channels, and queue endpoints."""

from __future__ import annotations

import asyncio
import html
import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel, Field

import peakclips.ai.viral_copy as viral_copy
import peakclips.core.db as peakclips_db
from peakclips.core.paths import ROOT_DIR
from peakclips.core.security import UnsafeURLError, validate_outbound_url
import peakclips.publishing.accounts as social_accounts
import peakclips.publishing.publisher as social_publisher
import peakclips.publishing.tunnel as social_tunnel
from peakclips.api.auth import (
    _billing_enabled,
    _request_origin,
    require_studio_owner,
    resolve_optional_user,
    same_origin,
    validate_safe_id,
)

router = APIRouter()


def _output_root() -> Path:
    return Path(os.environ.get("OUTPUT_DIR") or os.path.join(ROOT_DIR, "output")).resolve()


def _safe_local_return_url(raw_url: Optional[str]) -> str:
    """Restrict post-OAuth redirects strictly to same-origin relative paths."""
    candidate = str(raw_url or "").strip()
    if not candidate or not candidate.startswith("/") or candidate.startswith(("//", "/\\")):
        return "/#app?tab=publish"
    parsed = urlparse(candidate)
    if parsed.scheme or parsed.netloc:
        return "/#app?tab=publish"
    return candidate


def _assert_safe_clip_path(raw_path: str) -> str:
    resolved = Path(raw_path).resolve()
    root = _output_root()
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="clip_path must point inside OUTPUT_DIR") from exc
    return str(resolved)


def _filter_owned(rows: List[Dict[str, Any]], table: str, owner_id: Optional[str]) -> List[Dict[str, Any]]:
    if owner_id is None:
        return rows
    owned = peakclips_db.list_owned_ids(table, owner_id)
    pk_key = "id"
    return [r for r in rows if r.get(pk_key) in owned]

class PublishSettingsPayload(BaseModel):
    postiz_base_url: Optional[str] = None
    postiz_api_key: Optional[str] = None
    upload_post_api_key: Optional[str] = None
    upload_post_user_id: Optional[str] = None
    default_engine: Optional[str] = None
    public_base_url: Optional[str] = None
    webhook_url: Optional[str] = None
    webhook_secret: Optional[str] = None
    clear_secrets: List[str] = Field(default_factory=list)
    auto_publish: Optional[Dict[str, Any]] = None
    oauth_apps: Optional[Dict[str, Dict[str, Any]]] = None


class PostizTestPayload(BaseModel):
    postiz_base_url: Optional[str] = None
    postiz_api_key: Optional[str] = None


class PostizConnectUrlPayload(BaseModel):
    provider: str


class UploadPostTestPayload(BaseModel):
    api_key: Optional[str] = None
    profile: Optional[str] = None


class UploadPostConnectUrlPayload(BaseModel):
    profile: Optional[str] = None
    return_url: Optional[str] = "/#app?tab=publish"


class InstantConnectPayload(BaseModel):
    id: Optional[str] = None
    platform: str
    account_name: Optional[str] = None
    identifier: Optional[str] = None
    handle: Optional[str] = None
    app_password: Optional[str] = None
    password: Optional[str] = None
    pds_url: Optional[str] = None
    webhook_url: Optional[str] = None
    target_url: Optional[str] = None
    bot_token: Optional[str] = None
    chat_id: Optional[str] = None
    secret: Optional[str] = None
    verify: bool = True


class GenerateViralCopyPayload(BaseModel):
    job_id: Optional[str] = None
    filename: Optional[str] = None
    clip: Optional[Dict[str, Any]] = None
    topic_hint: str = ""
    tone: str = "bold"
    language: Optional[str] = None
    platforms: List[str] = Field(default_factory=list)
    use_ai: bool = True


class QueuePublishPayload(BaseModel):
    job_id: str = ""
    clip_filename: Optional[str] = None
    clip_path: Optional[str] = None
    clip: Optional[Dict[str, Any]] = None
    connection_ids: List[str] = Field(default_factory=list)
    engine: Optional[str] = None
    platforms: List[str] = Field(default_factory=list)
    mode: str = "now"  # now | schedule | smart_queue | draft
    scheduled_at: Optional[str] = None
    spacing_hours: float = 4.0
    viral_pack: Optional[Dict[str, Any]] = None
    title: Optional[str] = None
    caption: Optional[str] = None
    tags: Optional[List[str]] = None
    topic_hint: str = ""
    tone: str = "bold"
    language: Optional[str] = None
    use_ai: bool = True
    per_platform_captions: Optional[Dict[str, Dict[str, Any]]] = None
    meta: Optional[Dict[str, Any]] = None


class BulkQueuePublishPayload(BaseModel):
    items: List[Dict[str, Any]] = Field(default_factory=list)
    connection_ids: List[str] = Field(default_factory=list)
    engine: Optional[str] = None
    platforms: List[str] = Field(default_factory=list)
    mode: str = "smart_queue"
    scheduled_at: Optional[str] = None
    spacing_hours: float = 4.0
    tone: str = "bold"
    language: Optional[str] = None
    use_ai: bool = True


def _tunnel_status_payload() -> Dict[str, Any]:
    if _billing_enabled():
        return {"available": False, "running": False, "url": "", "target": "", "error": ""}
    return social_tunnel.get_tunnel_status()


@router.get("/api/publish/settings")
async def api_get_publish_settings(request: Request):
    owner_id = await require_studio_owner(request)
    cfg = social_accounts.get_publish_config(include_secrets=False, owner_id=owner_id)
    guides = social_accounts.get_connection_guides(_request_origin(request), owner_id=owner_id)
    connections = _filter_owned(
        peakclips_db.list_social_connections(include_secrets=False),
        "social_connections",
        owner_id,
    )
    return {
        **cfg,
        "connection_count": len(connections),
        "guides": guides,
        "tunnel": _tunnel_status_payload(),
    }


@router.post("/api/publish/settings")
async def api_save_publish_settings(payload: PublishSettingsPayload, request: Request):
    owner_id = await require_studio_owner(request)
    patch = payload.model_dump(exclude_none=True)
    try:
        updated = social_accounts.save_publish_config(patch, owner_id=owner_id)
    except UnsafeURLError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    guides = social_accounts.get_connection_guides(_request_origin(request), owner_id=owner_id)
    return {**updated, "guides": guides, "tunnel": _tunnel_status_payload()}


@router.get("/api/publish/guides")
async def api_get_publish_guides(request: Request):
    owner_id = await require_studio_owner(request)
    return social_accounts.get_connection_guides(_request_origin(request), owner_id=owner_id)


@router.post("/api/publish/postiz/test")
async def api_test_postiz_connection(payload: PostizTestPayload, request: Request):
    owner_id = await require_studio_owner(request)
    saved = social_accounts.get_publish_config(include_secrets=True, owner_id=owner_id)
    saved_url = str(saved.get("postiz_base_url") or "")
    requested_url = (payload.postiz_base_url or "").strip()
    base_url = requested_url or saved_url
    try:
        normalized_url = social_accounts.normalize_postiz_base_url(base_url)
        validate_outbound_url(
            normalized_url,
            allow_localhost=not _billing_enabled(),
            allow_hosts=("postiz",),
            verify_dns=False,
        )
    except UnsafeURLError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    api_key = (payload.postiz_api_key or "").strip()
    if not api_key or "••••" in api_key:
        if requested_url and saved_url and not same_origin(normalized_url, saved_url):
            raise HTTPException(
                status_code=400,
                detail="Provide the Postiz API key explicitly when testing a different server URL.",
            )
        api_key = str(saved.get("postiz_api_key") or "")
    try:
        client = social_accounts.PostizClient(api_key, base_url)
        res = await asyncio.to_thread(client.test_connection)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/publish/postiz/sync")
async def api_sync_postiz_connections(request: Request):
    owner_id = await require_studio_owner(request)
    try:
        return await asyncio.to_thread(social_accounts.sync_postiz_connections, owner_id=owner_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/publish/postiz/connect-url")
async def api_postiz_connect_url(payload: PostizConnectUrlPayload, request: Request):
    owner_id = await require_studio_owner(request)
    cfg = social_accounts.get_publish_config(include_secrets=True, owner_id=owner_id)
    try:
        client = social_accounts.PostizClient(
            cfg.get("postiz_api_key") or "",
            cfg.get("postiz_base_url"),
        )
        raw_url = await asyncio.to_thread(client.get_connect_url, payload.provider)
        url = social_accounts.validate_postiz_oauth_url(raw_url, payload.provider)
        return {"provider": payload.provider, "url": url}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/publish/upload-post/test")
async def api_test_upload_post(payload: UploadPostTestPayload, request: Request):
    owner_id = await require_studio_owner(request)
    if payload.api_key or payload.profile:
        social_accounts.save_publish_config(
            {
                **({"upload_post_api_key": payload.api_key} if payload.api_key else {}),
                **({"upload_post_user_id": payload.profile} if payload.profile else {}),
            },
            owner_id=owner_id,
        )
    try:
        return await asyncio.to_thread(
            social_accounts.test_upload_post_connection,
            api_key=payload.api_key,
            owner_id=owner_id,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/publish/upload-post/connect-url")
async def api_upload_post_connect_url(payload: UploadPostConnectUrlPayload, request: Request):
    owner_id = await require_studio_owner(request)
    safe_return = _safe_local_return_url(payload.return_url)
    try:
        return await asyncio.to_thread(
            social_accounts.get_upload_post_connect_url,
            profile=payload.profile,
            return_url=safe_return,
            owner_id=owner_id,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/api/publish/tunnel/status")
async def api_get_publish_tunnel_status(request: Request):
    await require_studio_owner(request)
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    return social_tunnel.get_tunnel_status()


@router.post("/api/publish/tunnel/start")
async def api_start_publish_tunnel(request: Request):
    owner_id = await require_studio_owner(request)
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    try:
        res = await asyncio.to_thread(social_tunnel.start_quick_tunnel, owner_id=owner_id)
        guides = social_accounts.get_connection_guides(_request_origin(request), owner_id=owner_id)
        return {**res, "guides": guides}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/publish/tunnel/stop")
async def api_stop_publish_tunnel(request: Request):
    owner_id = await require_studio_owner(request)
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    res = await asyncio.to_thread(social_tunnel.stop_quick_tunnel, owner_id=owner_id)
    guides = social_accounts.get_connection_guides(_request_origin(request), owner_id=owner_id)
    return {**res, "guides": guides}


@router.get("/api/publish/accounts")
async def api_list_publish_accounts(
    request: Request,
    engine: Optional[str] = None,
    platform: Optional[str] = None,
    auto_sync: bool = True,
):
    owner_id = await require_studio_owner(request)
    if auto_sync and engine in (None, "upload_post") and owner_id is None:
        cfg = social_accounts.get_publish_config(include_secrets=True, owner_id=owner_id)
        prof = str(cfg.get("upload_post_user_id") or "").strip()
        if cfg.get("upload_post_api_key") and prof:
            synced_for = peakclips_db.get_ai_setting("upload_post_auto_synced_profile")
            if synced_for != prof:
                try:
                    await asyncio.to_thread(social_accounts.sync_upload_post_connections, profile=prof, owner_id=owner_id)
                    peakclips_db.set_ai_setting("upload_post_auto_synced_profile", prof)
                except Exception:
                    pass
    connections = _filter_owned(
        peakclips_db.list_social_connections(
            engine=engine,
            platform=platform,
            include_secrets=False,
        ),
        "social_connections",
        owner_id,
    )
    return {"connections": connections}


@router.post("/api/publish/accounts/connect-instant")
async def api_connect_instant_channel(payload: InstantConnectPayload, request: Request):
    owner_id = await require_studio_owner(request)
    if payload.id:
        validate_safe_id(payload.id, "connection_id")
    try:
        conn = await asyncio.to_thread(
            social_accounts.connect_instant_channel,
            payload.model_dump(exclude_none=True),
            owner_id=owner_id,
        )
        return {"connection": conn}
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/publish/accounts/sync-upload-post")
async def api_sync_upload_post_accounts(request: Request):
    owner_id = await require_studio_owner(request)
    try:
        return await asyncio.to_thread(social_accounts.sync_upload_post_connections, owner_id=owner_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/api/publish/accounts/{connection_id}")
async def api_delete_publish_account(connection_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(connection_id, "connection_id")
    if owner_id is not None and peakclips_db.get_record_owner("social_connections", connection_id) != owner_id:
        raise HTTPException(status_code=404, detail="Connection not found")
    deleted = peakclips_db.delete_social_connection(connection_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Connection not found")
    return {"deleted": True}


@router.get("/api/publish/oauth/{platform}/start")
async def api_start_direct_oauth(
    platform: str,
    request: Request,
    return_url: str = "/#app?tab=publish",
    redirect: int = 0,
):
    owner_id = await require_studio_owner(request)
    safe_return = _safe_local_return_url(return_url)
    try:
        data = social_accounts.start_direct_oauth(
            platform,
            base_origin=_request_origin(request),
            return_url=safe_return,
            owner_id=owner_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if redirect:
        return RedirectResponse(url=data["auth_url"])
    return data


@router.get("/api/publish/oauth/{platform}/callback")
async def api_complete_direct_oauth(
    platform: str,
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
):
    if error:
        safe_err = html.escape(error)
        return HTMLResponse(
            f"<html><body style='background:#0a0a0b;color:#ededed;font-family:sans-serif;padding:32px'>"
            f"<h3>Social Authorization Cancelled</h3><p>{safe_err}</p>"
            f"<script>setTimeout(()=>window.close(), 1800)</script></body></html>",
            status_code=400,
        )
    if not code or not state:
        raise HTTPException(status_code=400, detail="Missing OAuth code or state parameter.")
    expected_owner: Optional[str] = None
    if _billing_enabled():
        try:
            u = await resolve_optional_user(request)
            if u and getattr(u, "id", None) is not None:
                expected_owner = str(u.id)
        except Exception:
            expected_owner = None
    try:
        conn, return_url = await asyncio.to_thread(
            social_accounts.complete_direct_oauth,
            platform,
            code=code,
            state=state,
            expected_owner_id=expected_owner,
        )
    except Exception as exc:
        safe_msg = html.escape(str(exc))
        return HTMLResponse(
            f"<html><body style='background:#0a0a0b;color:#ededed;font-family:sans-serif;padding:32px'>"
            f"<h3>Could Not Link {html.escape(platform.title())}</h3><p>{safe_msg}</p></body></html>",
            status_code=400,
        )

    plat_esc = json.dumps(conn.get("platform") or platform)
    acct_esc = json.dumps(conn.get("account_name") or "")
    target_url = f"/?connected={quote(str(conn.get('platform') or platform))}&account={quote(str(conn.get('account_name') or ''))}#app"
    safe_ret = _safe_local_return_url(return_url)
    if safe_ret != "/#app?tab=publish" or return_url == "/#app?tab=publish":
        target_url = safe_ret
    target_json = json.dumps(target_url)
    return HTMLResponse(
        "<!doctype html><html><body style='background:#0a0a0b;color:#ededed;font-family:sans-serif;padding:32px'>"
        f"<h3>Connected {html.escape(str(conn.get('account_name') or platform))}</h3>"
        "<p>You can close this window or wait to be redirected back to Peakclips...</p>"
        "<script>"
        f"try{{if(window.opener&&!window.opener.closed){{window.opener.postMessage({{type:'peakclips_oauth_done',platform:{plat_esc},account:{acct_esc}}},window.location.origin);window.close();}}else{{window.location.replace({target_json});}}}}catch(e){{window.location.replace({target_json});}}"
        "</script></body></html>"
    )


def _find_clip_record(job_id: str, filename: str) -> Dict[str, Any]:
    """Locate existing clip metadata from SQLite job history if available."""
    if not job_id:
        return {}
    rec = peakclips_db.get_job_record(job_id)
    if not rec:
        return {}
    res = rec.get("result") or {}
    clips = res.get("clips") if isinstance(res, dict) else None
    if isinstance(clips, list):
        for c in clips:
            if not isinstance(c, dict):
                continue
            if not filename or str(c.get("filename") or "") == filename:
                return dict(c)
    return {}


@router.post("/api/publish/generate-copy")
async def api_generate_viral_copy(payload: GenerateViralCopyPayload, request: Request):
    owner_id = await require_studio_owner(request)
    clip = dict(payload.clip or {})
    if payload.job_id and not clip:
        validate_safe_id(payload.job_id, "job_id")
        if owner_id is None or peakclips_db.get_record_owner("jobs_index", payload.job_id) == owner_id:
            clip = _find_clip_record(payload.job_id, payload.filename or "")
    if payload.filename and not clip.get("filename"):
        clip["filename"] = payload.filename
    pack = await viral_copy.async_generate_viral_pack(
        clip,
        topic_hint=payload.topic_hint,
        tone=payload.tone,
        language=payload.language if (payload.language and payload.language.lower() != "auto") else None,
        target_platforms=payload.platforms,
        use_ai=payload.use_ai,
    )
    return {"viral_pack": pack}


def _resolve_publish_targets(
    connection_ids: List[str],
    engine: Optional[str],
    platforms: List[str],
    *,
    owner_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    raw_conns = peakclips_db.list_social_connections(include_secrets=False)
    all_active = [
        c for c in _filter_owned(raw_conns, "social_connections", owner_id)
        if c.get("status") == "connected"
    ]
    selected: List[Dict[str, Any]] = []
    if connection_ids:
        wanted = set(connection_ids)
        selected = [c for c in all_active if c["id"] in wanted]
    else:
        filtered = all_active
        if engine and engine != "auto":
            filtered = [c for c in filtered if c.get("engine") == engine]
        if platforms:
            wanted_plats = {social_accounts.normalize_platform_id(p) for p in platforms}
            filtered = [
                c for c in filtered
                if social_accounts.normalize_platform_id(c.get("platform") or "") in wanted_plats
            ]
        selected = filtered

    if not selected and engine == "upload_post":
        cfg = social_accounts.get_publish_config(include_secrets=True, owner_id=owner_id)
        if cfg.get("upload_post_api_key") and cfg.get("upload_post_user_id"):
            owner_prefix = f"{owner_id[:8]}_" if owner_id else ""
            for plat in (platforms or ["youtube"]):
                norm_p = social_accounts.normalize_platform_id(plat)
                cid = f"upload_post_{norm_p}_{owner_prefix}{cfg['upload_post_user_id']}"
                row = peakclips_db.upsert_social_connection(
                    {
                        "id": cid,
                        "engine": "upload_post",
                        "platform": norm_p,
                        "account_name": f"Upload-Post ({norm_p})",
                        "handle": cfg["upload_post_user_id"],
                        "external_id": f"{cfg['upload_post_user_id']}:{norm_p}",
                        "status": "connected",
                    },
                    connection_id=cid,
                )
                peakclips_db.set_record_owner("social_connections", row["id"], owner_id)
                selected.append(row)

    if not selected:
        raise HTTPException(
            status_code=400,
            detail="No matching connected social accounts found. Link an account in Auto Publish -> Auto-Publish Settings first.",
        )
    return selected


@router.get("/api/publish/clips")
async def api_list_publishable_clips(
    request: Request,
    job_id: Optional[str] = None,
    limit: int = 80,
):
    owner_id = await require_studio_owner(request)
    if job_id:
        validate_safe_id(job_id, "job_id")
    res = await asyncio.to_thread(
        social_publisher.list_publishable_clips,
        job_id=job_id or None,
        limit=max(1, min(200, limit)),
    )
    if owner_id is not None and isinstance(res, dict) and isinstance(res.get("clips"), list):
        owned_jobs = peakclips_db.list_owned_ids("jobs_index", owner_id)
        owned_live = {f"live_{sid}" for sid in peakclips_db.list_owned_ids("live_sessions", owner_id)}
        allowed_jobs = owned_jobs | owned_live
        filtered_clips = [c for c in res["clips"] if str(c.get("job_id") or "") in allowed_jobs]
        res = {**res, "clips": filtered_clips, "total_clips": len(filtered_clips)}
    return res


@router.get("/api/publish/queue")
async def api_list_publish_queue(
    request: Request,
    status: Optional[str] = None,
    job_id: Optional[str] = None,
    limit: int = 100,
):
    owner_id = await require_studio_owner(request)
    posts = peakclips_db.list_publish_posts(
        status=status or None,
        job_id=job_id or None,
        limit=max(1, min(300, limit)),
    )
    posts = _filter_owned(posts, "publish_queue", owner_id)
    summary = {"total": len(posts), "published": 0, "scheduled": 0, "queued": 0, "failed": 0, "draft": 0}
    for p in posts:
        st = str(p.get("status") or "").lower()
        if st in summary:
            summary[st] += 1
    return {"posts": posts, "summary": summary}


@router.post("/api/publish/queue")
async def api_enqueue_publish_posts(payload: QueuePublishPayload, request: Request):
    owner_id = await require_studio_owner(request)
    if payload.job_id:
        validate_safe_id(payload.job_id, "job_id")
    job_rec = (
        peakclips_db.get_job_record(payload.job_id, owner_id=owner_id)
        if payload.job_id
        else None
    )
    clip = dict(payload.clip or {})
    clip.pop("file_path", None)
    clip.pop("video_path", None)
    if payload.job_id and not clip:
        clip = _find_clip_record(payload.job_id, payload.clip_filename or "")
    if payload.clip_filename and not clip.get("filename"):
        clip["filename"] = payload.clip_filename
    if payload.clip_path:
        clip["file_path"] = _assert_safe_clip_path(payload.clip_path)

    selected = _resolve_publish_targets(
        payload.connection_ids,
        payload.engine,
        payload.platforms,
        owner_id=owner_id,
    )

    pack = payload.viral_pack
    if not pack:
        pack = await viral_copy.async_generate_viral_pack(
            clip,
            topic_hint=payload.topic_hint,
            tone=payload.tone,
            language=payload.language if (payload.language and payload.language.lower() != "auto") else None,
            target_platforms=[c.get("platform") for c in selected],
            use_ai=payload.use_ai,
        )

    mode = (payload.mode or "now").strip().lower()
    sched_at = payload.scheduled_at
    if mode == "smart_queue" and not sched_at:
        postiz_conn = next((c for c in selected if c.get("engine") == "postiz" and c.get("external_id")), None)
        if postiz_conn:
            try:
                cfg = social_accounts.get_publish_config(include_secrets=True, owner_id=owner_id)
                if cfg.get("postiz_api_key"):
                    pc = social_accounts.PostizClient(cfg["postiz_api_key"], cfg.get("postiz_base_url"))
                    sched_at = await asyncio.to_thread(pc.find_slot, str(postiz_conn["external_id"]))
            except Exception:
                sched_at = None
        if not sched_at:
            slots = social_publisher.compute_smart_slots(1, spacing_hours=payload.spacing_hours)
            sched_at = slots[0] if slots else None

    overrides: Dict[str, Any] = {}
    if payload.title is not None:
        overrides["title"] = payload.title
    if payload.caption is not None:
        overrides["caption"] = payload.caption
    if payload.tags is not None:
        overrides["tags"] = payload.tags
    if payload.per_platform_captions is not None:
        overrides["per_platform_captions"] = payload.per_platform_captions
    if payload.meta is not None:
        overrides["meta"] = payload.meta

    posts = await asyncio.to_thread(
        social_publisher.queue_clip_for_connections,
        clip=clip,
        viral_pack=pack,
        connections=selected,
        mode="schedule" if mode == "smart_queue" else mode,
        scheduled_at=sched_at,
        job_id=payload.job_id,
        job=job_rec,
        custom_overrides=overrides,
        dispatch_immediate=(mode == "now"),
        owner_id=owner_id,
    )
    return {"posts": posts, "viral_pack": pack}


@router.post("/api/publish/bulk-queue")
async def api_bulk_enqueue_publish_posts(payload: BulkQueuePublishPayload, request: Request):
    owner_id = await require_studio_owner(request)
    if not payload.items:
        raise HTTPException(status_code=400, detail="Select at least one clip to publish or schedule.")
    safe_items = []
    for item in payload.items:
        clean_item = dict(item)
        if clean_item.get("file_path"):
            clean_item["file_path"] = _assert_safe_clip_path(str(clean_item["file_path"]))
        if clean_item.get("video_path"):
            clean_item["video_path"] = _assert_safe_clip_path(str(clean_item["video_path"]))
        safe_items.append(clean_item)
    selected = _resolve_publish_targets(
        payload.connection_ids,
        payload.engine,
        payload.platforms,
        owner_id=owner_id,
    )
    result = await asyncio.to_thread(
        social_publisher.bulk_queue_clips,
        items=safe_items,
        connections=selected,
        mode=payload.mode,
        scheduled_at=payload.scheduled_at,
        spacing_hours=payload.spacing_hours,
        tone=payload.tone,
        language=payload.language,
        use_ai=payload.use_ai,
        owner_id=owner_id,
    )
    return result


@router.post("/api/publish/queue/{post_id}/publish-now")
async def api_publish_post_now(post_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(post_id, "post_id")
    existing = peakclips_db.get_publish_post(post_id)
    if not existing or (owner_id is not None and peakclips_db.get_record_owner("publish_queue", post_id) != owner_id):
        raise HTTPException(status_code=404, detail="Queue item not found")
    updated = await asyncio.to_thread(social_publisher.dispatch_post, post_id)
    return {"post": updated}


@router.post("/api/publish/queue/{post_id}/retry")
async def api_retry_publish_post(post_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(post_id, "post_id")
    existing = peakclips_db.get_publish_post(post_id)
    if not existing or (owner_id is not None and peakclips_db.get_record_owner("publish_queue", post_id) != owner_id):
        raise HTTPException(status_code=404, detail="Queue item not found")
    peakclips_db.update_publish_post(post_id, {"scheduled_at": None, "status": "queued", "last_error": ""})
    updated = await asyncio.to_thread(social_publisher.dispatch_post, post_id)
    return {"post": updated}


@router.delete("/api/publish/queue/{post_id}")
async def api_delete_publish_post(post_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(post_id, "post_id")
    if owner_id is not None and peakclips_db.get_record_owner("publish_queue", post_id) != owner_id:
        raise HTTPException(status_code=404, detail="Queue item not found")
    deleted = peakclips_db.delete_publish_post(post_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Queue item not found")
    return {"deleted": True}

