"""Live streamer engine REST routes and WebSocket event stream."""

from __future__ import annotations

import asyncio
import os
import random
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

import peakclips.ai.router as ai_router
import peakclips.core.db as peakclips_db
from peakclips.api.auth import (
    _billing_enabled,
    require_studio_owner,
    resolve_optional_user,
    validate_safe_id,
)
from peakclips.core.paths import ROOT_DIR
from peakclips.core.security import UnsafeURLError, validate_outbound_url
from intelligence.chat_signals import ChatMessage
from live.worker import get_live_manager

router = APIRouter()
_BASE_DIR = ROOT_DIR

class LiveStartPayload(BaseModel):
    title: str = ""
    platform: str = "twitch"  # twitch | youtube | kick | hls | rtmp | local_file
    source_url: str = ""
    chat_source: str = ""
    creator_profile_id: str = ""
    content_focus: str = ""
    auto_clip_enabled: bool = True
    auto_clip_threshold: float = 0.68
    min_clip_seconds: int = 20
    max_clip_seconds: int = 55
    post_peak_wait_seconds: float = 8.0
    cooldown_seconds: float = 30.0
    rtmp_port: int = 1935
    output_format: str = "horizontal"
    realtime_pacing: bool = True


class LiveUpdatePayload(BaseModel):
    title: Optional[str] = None
    auto_clip_enabled: Optional[bool] = None
    auto_clip_threshold: Optional[float] = None
    min_clip_seconds: Optional[int] = None
    max_clip_seconds: Optional[int] = None


class LiveClipNowPayload(BaseModel):
    lookback_seconds: float = 45.0
    title: str = ""


class LiveSimChatMessage(BaseModel):
    author: str = "viewer"
    text: str
    emotes: int = 1
    offset_sec: Optional[float] = None


class LiveSimChatPayload(BaseModel):
    messages: List[LiveSimChatMessage] = Field(default_factory=list)
    burst_preset: Optional[str] = None  # "hype_en" | "hype_ar" | None
    burst_count: int = 24


@router.get("/api/live/sessions")
async def api_list_live_sessions(request: Request, limit: int = 30):
    owner_id = await require_studio_owner(request)
    return {"sessions": peakclips_db.list_live_sessions(limit=limit, owner_id=owner_id)}


@router.post("/api/live/start")
async def api_start_live_session(payload: LiveStartPayload, request: Request):
    owner_id = await require_studio_owner(request)
    for url_field in (payload.source_url, payload.chat_source):
        raw_u = (url_field or "").strip()
        if raw_u and "://" in raw_u:
            try:
                validate_outbound_url(raw_u, allow_localhost=not _billing_enabled(), verify_dns=False)
            except UnsafeURLError as exc:
                # Permit RTMP/RTMPS while rejecting private/metadata/file schemes
                low = raw_u.lower()
                if not low.startswith(("rtmp://", "rtmps://")):
                    raise HTTPException(status_code=400, detail=str(exc))
    mgr = get_live_manager()
    # Apply active AI router headers to env briefly if user provided keys via headers.
    headers_cfg = ai_router.resolve_runtime_config(headers=dict(request.headers))
    if headers_cfg.get("api_keys"):
        for pid, val in headers_cfg["api_keys"].items():
            env_k = ai_router.PROVIDERS[pid]["env_key"]
            if val and not os.environ.get(env_k):
                os.environ[env_k] = val

    data = payload.model_dump()
    if owner_id:
        data["owner_id"] = owner_id
    data["config"] = {
        "rtmp_port": payload.rtmp_port,
        "output_format": payload.output_format,
        "realtime_pacing": payload.realtime_pacing,
    }
    try:
        session = mgr.start_session(data, realtime_pacing=payload.realtime_pacing)
        if owner_id and isinstance(session, dict) and session.get("session_id"):
            peakclips_db.set_record_owner("live_sessions", session["session_id"], owner_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"session": session}


@router.get("/api/live/{session_id}")
async def api_get_live_session(session_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(session_id, "session_id")
    sess = peakclips_db.get_live_session(session_id, owner_id=owner_id)
    runner = get_live_manager().get_runner(session_id)
    if owner_id is not None and not sess:
        raise HTTPException(status_code=404, detail="Live session not found")
    if runner:
        return runner.get_snapshot()
    if not sess:
        raise HTTPException(status_code=404, detail="Live session not found")
    return {
        "session": sess,
        "clips": peakclips_db.list_live_clips(session_id),
        "transcript": [],
        "recent_chat": [],
        "ticks": [],
        "buffered_seconds": 0.0,
    }


@router.post("/api/live/{session_id}/stop")
async def api_stop_live_session(session_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(session_id, "session_id")
    if owner_id is not None and not peakclips_db.get_live_session(session_id, owner_id=owner_id):
        raise HTTPException(status_code=404, detail="Live session not found")
    sess = get_live_manager().stop_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Live session not found")
    return {"session": sess}


@router.patch("/api/live/{session_id}/settings")
async def api_update_live_settings(session_id: str, payload: LiveUpdatePayload, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(session_id, "session_id")
    if owner_id is not None and not peakclips_db.get_live_session(session_id, owner_id=owner_id):
        raise HTTPException(status_code=404, detail="Live session not found")
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    runner = get_live_manager().get_runner(session_id)
    if runner:
        return {"session": runner.update_settings(updates)}
    saved = peakclips_db.update_live_session(session_id, updates, owner_id=owner_id)
    if not saved:
        raise HTTPException(status_code=404, detail="Live session not found")
    return {"session": saved}


@router.post("/api/live/{session_id}/clip-now")
async def api_live_clip_now(session_id: str, payload: LiveClipNowPayload, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(session_id, "session_id")
    if owner_id is not None and not peakclips_db.get_live_session(session_id, owner_id=owner_id):
        raise HTTPException(status_code=404, detail="Live session not found")
    runner = get_live_manager().get_runner(session_id)
    if not runner:
        raise HTTPException(status_code=404, detail="Active live session not found")
    try:
        clip = runner.trigger_instant_clip(
            lookback_seconds=payload.lookback_seconds,
            title=payload.title,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"clip": clip}


@router.post("/api/live/{session_id}/simulate-chat")
async def api_live_simulate_chat(session_id: str, payload: LiveSimChatPayload, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(session_id, "session_id")
    if owner_id is not None and not peakclips_db.get_live_session(session_id, owner_id=owner_id):
        raise HTTPException(status_code=404, detail="Live session not found")
    runner = get_live_manager().get_runner(session_id)
    if not runner:
        raise HTTPException(status_code=404, detail="Active live session not found")

    now_sec = runner.stream_clock_sec()
    injected = 0
    if payload.messages:
        for item in payload.messages:
            ts = now_sec if item.offset_sec is None else max(0.0, float(item.offset_sec))
            runner.push_chat_message(
                ChatMessage(timestamp=ts, author=item.author, text=item.text, emotes=item.emotes)
            )
            injected += 1
    else:
        count = max(1, min(80, int(payload.burst_count)))
        if payload.burst_preset == "hype_ar":
            pool = [
                "مستحيل والله اسطوري 🔥🔥",
                "كفووو يا وحش!!",
                "ههههههه لقطة للتاريخ 😂",
                "جلد مو طبيعي يا ساتر",
                "عالمي كليب بسرعة!!",
            ]
        else:
            pool = [
                "KEKW NO WAY!!",
                "POGGERS CLUTCH 🔥🔥",
                "OMEGALUL WHAT DID I JUST SEE",
                "CLIP THAT RIGHT NOW",
                "INSANE WWWW",
            ]
        for i in range(count):
            runner.push_chat_message(
                ChatMessage(
                    timestamp=now_sec,
                    author=f"sim_viewer_{random.randint(100, 999)}_{i}",
                    text=pool[i % len(pool)],
                    emotes=2,
                )
            )
            injected += 1

    return {"injected": injected, "t": round(now_sec, 2)}


@router.get("/api/live/{session_id}/hls/{filename}")
async def api_serve_live_hls(session_id: str, filename: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(session_id, "session_id")
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid HLS filename")
    sess = peakclips_db.get_live_session(session_id, owner_id=owner_id)
    if not sess or not sess.get("buffer_dir"):
        raise HTTPException(status_code=404, detail="Live buffer not found")
    buf_root = os.path.realpath(sess["buffer_dir"])
    path = os.path.realpath(os.path.join(buf_root, filename))
    if not path.startswith(buf_root + os.sep) or not os.path.exists(path):
        raise HTTPException(status_code=404, detail="HLS asset unavailable")
    media_type = "application/vnd.apple.mpegurl" if filename.endswith(".m3u8") else "video/mp2t"
    return FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )


@router.get("/api/live/{session_id}/clip/{filename}")
async def api_serve_live_clip_asset(session_id: str, filename: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(session_id, "session_id")
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid clip filename")
    if owner_id is not None and not peakclips_db.get_live_session(session_id, owner_id=owner_id):
        raise HTTPException(status_code=404, detail="Clip asset not found")
    live_root = os.path.realpath(os.path.join(_BASE_DIR, "output", "live"))
    path = os.path.realpath(os.path.join(live_root, session_id, "clips", filename))
    if not path.startswith(live_root + os.sep) or not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Clip asset not found")
    media_type = "image/jpeg" if filename.endswith(".jpg") else "video/mp4"
    return FileResponse(path, media_type=media_type)


@router.websocket("/ws/live/{session_id}")
async def ws_live_session(websocket: WebSocket, session_id: str):
    if _billing_enabled():
        try:
            user = await resolve_optional_user(websocket)  # type: ignore[arg-type]
        except Exception:
            user = None
        if not user or not peakclips_db.get_live_session(session_id, owner_id=str(user.id)):
            await websocket.close(code=1008)
            return
    await websocket.accept()
    if ".." in session_id or "/" in session_id or "\\" in session_id:
        await websocket.close(code=1008)
        return
    runner = get_live_manager().get_runner(session_id)
    if not runner:
        await websocket.send_json({"type": "error", "message": "Live session is not active"})
        await websocket.close(code=1000)
        return

    sub = runner.subscribe()
    try:
        # Send immediate initial state snapshot so UI populates at instant connect.
        await websocket.send_json({"type": "snapshot", **runner.get_snapshot()})
        while True:
            try:
                event = await asyncio.wait_for(sub[1].get(), timeout=15.0)
                await websocket.send_json(event)
            except asyncio.TimeoutError:
                await websocket.send_json({"type": "keepalive"})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        runner.unsubscribe(sub)

