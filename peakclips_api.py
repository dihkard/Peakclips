"""Peakclips Studio API & WebSocket router.

Provides endpoints for:
- Creator context profiles (`/api/profiles`)
- Multi-provider AI routing settings & tests (`/api/ai/*`)
- Local SQLite job history & intelligence reports (`/api/history/local`, `/api/jobs/{id}/intelligence`)
- VOD chat file upload (`/api/chat/upload`)
- Live Streamer Engine & WebSocket telemetry (`/api/live/*`, `WS /ws/live/{session_id}`)
"""

from __future__ import annotations

import asyncio
import json
import os
import random
import shutil
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, File, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

import ai_router
import peakclips_db
from intelligence.chat_signals import ChatMessage, analyze_vod_chat, load_vod_chat_file
from live.worker import get_live_manager

router = APIRouter()

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))


class CreatorProfilePayload(BaseModel):
    name: str
    channel_handle: str = ""
    platform: str = "general"
    niche: str = ""
    language: str = "auto"
    tone_style: str = ""
    focus_rules: str = ""
    keywords: List[str] | str = Field(default_factory=list)
    negative_rules: str = ""
    default_min_duration: int = 15
    default_max_duration: int = 60
    chat_lag_seconds: float = 4.0


class AIConfigPayload(BaseModel):
    preset: Optional[str] = None
    provider: Optional[str] = None
    model: Optional[str] = None
    vision_model: Optional[str] = None
    models: Optional[Dict[str, str]] = None
    api_keys: Optional[Dict[str, str]] = None
    clear_api_keys: Optional[List[str]] = None
    local_base_url: Optional[str] = None
    local_model: Optional[str] = None


class ServiceKeysPayload(BaseModel):
    keys: Optional[Dict[str, str]] = None
    clear_keys: Optional[List[str]] = None
    upload_user_id: Optional[str] = None


class AITestPayload(BaseModel):
    provider: str
    api_key: str = ""
    model: str = ""
    base_url: str = ""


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


# ---------------------------------------------------------------------------
# Creator Context Profiles
# ---------------------------------------------------------------------------


@router.get("/api/profiles")
async def api_list_profiles():
    return {"profiles": peakclips_db.list_creator_profiles()}


@router.post("/api/profiles")
async def api_create_profile(payload: CreatorProfilePayload):
    try:
        profile = peakclips_db.create_creator_profile(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"profile": profile}


@router.put("/api/profiles/{profile_id}")
async def api_update_profile(profile_id: str, payload: CreatorProfilePayload):
    updated = peakclips_db.update_creator_profile(profile_id, payload.model_dump())
    if not updated:
        raise HTTPException(status_code=404, detail="Creator profile not found")
    return {"profile": updated}


@router.delete("/api/profiles/{profile_id}")
async def api_delete_profile(profile_id: str):
    deleted = peakclips_db.delete_creator_profile(profile_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Creator profile not found")
    return {"deleted": True}


# ---------------------------------------------------------------------------
# AI Provider Router Hub
# ---------------------------------------------------------------------------


_ALLOWED_SERVICE_KEYS = ("upload_post", "elevenlabs", "fal")
_SERVICE_KEY_ENV = {
    "upload_post": "UPLOAD_POST_API_KEY",
    "elevenlabs": "ELEVENLABS_API_KEY",
    "fal": "FAL_KEY",
}


def _billing_enabled() -> bool:
    return os.environ.get("BILLING_ENABLED", "").lower() in ("1", "true", "yes")


def _clean_secret_input(raw: Any) -> str:
    val = str(raw or "").strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
        val = val[1:-1].strip()
    return val


def _service_keys_public_status() -> Dict[str, Any]:
    existing = peakclips_db.get_all_ai_settings()
    stored = existing.get("service_keys") if isinstance(existing.get("service_keys"), dict) else {}
    out: Dict[str, Any] = {}
    for name in _ALLOWED_SERVICE_KEYS:
        secret = str(stored.get(name) or "").strip() or str(os.environ.get(_SERVICE_KEY_ENV[name], "")).strip()
        out[name] = {
            "configured": bool(secret),
            "maskedKey": ai_router._mask_secret(secret),
            "source": "db" if str(stored.get(name) or "").strip() else ("env" if secret else "none"),
        }
    out["uploadUserId"] = str(existing.get("upload_user_id") or "").strip()
    return out


@router.get("/api/ai/config")
async def api_get_ai_config(request: Request):
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    cfg = ai_router.resolve_runtime_config(headers=dict(request.headers))
    return ai_router.public_status(cfg)


@router.post("/api/ai/config")
async def api_save_ai_config(payload: AIConfigPayload):
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    existing = peakclips_db.get_all_ai_settings()
    if payload.preset is not None:
        peakclips_db.set_ai_setting("preset", payload.preset)
    if payload.provider is not None:
        peakclips_db.set_ai_setting("provider", payload.provider)
    if payload.local_base_url is not None:
        peakclips_db.set_ai_setting("local_base_url", payload.local_base_url.strip())
    if payload.local_model is not None:
        peakclips_db.set_ai_setting("local_model", payload.local_model.strip())

    models = dict(existing.get("models") or {})
    if payload.models:
        for k, v in payload.models.items():
            if v:
                models[str(k).lower()] = str(v).strip()
            else:
                models.pop(str(k).lower(), None)
    if payload.model is not None and payload.provider:
        if payload.model.strip():
            models[payload.provider.lower()] = payload.model.strip()
        else:
            models.pop(payload.provider.lower(), None)
    if payload.vision_model is not None and payload.provider:
        key = f"{payload.provider.lower()}:vision"
        if payload.vision_model.strip():
            models[key] = payload.vision_model.strip()
        else:
            models.pop(key, None)
    peakclips_db.set_ai_setting("models", models)

    saved_keys = dict(existing.get("api_keys") or {})
    keys_changed = False
    if payload.api_keys is not None:
        for k, v in payload.api_keys.items():
            pid = str(k).lower().strip()
            if pid not in ai_router.PROVIDERS or pid == "local":
                continue
            val = _clean_secret_input(v)
            # Ignore already-masked echoes and blank drafts so saving other settings
            # never erases an existing stored key. Use clear_api_keys for deletion.
            if not val or "••••" in val:
                continue
            saved_keys[pid] = val
            keys_changed = True
    if payload.clear_api_keys:
        for k in payload.clear_api_keys:
            pid = str(k).lower().strip()
            if pid in saved_keys:
                saved_keys.pop(pid, None)
                keys_changed = True
    if keys_changed:
        peakclips_db.set_ai_setting("api_keys", saved_keys)

    return ai_router.public_status(ai_router.resolve_runtime_config())


@router.get("/api/settings/keys")
async def api_get_service_keys():
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    return _service_keys_public_status()


@router.post("/api/settings/keys")
async def api_save_service_keys(payload: ServiceKeysPayload):
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    existing = peakclips_db.get_all_ai_settings()
    stored = dict(existing.get("service_keys") or {})
    changed = False
    if payload.keys:
        for raw_k, raw_v in payload.keys.items():
            key_name = str(raw_k).lower().strip()
            if key_name not in _ALLOWED_SERVICE_KEYS:
                continue
            val = _clean_secret_input(raw_v)
            if not val or "••••" in val:
                continue
            stored[key_name] = val
            changed = True
    if payload.clear_keys:
        for raw_k in payload.clear_keys:
            key_name = str(raw_k).lower().strip()
            if key_name in stored:
                stored.pop(key_name, None)
                changed = True
    if changed:
        peakclips_db.set_ai_setting("service_keys", stored)
    if payload.upload_user_id is not None:
        peakclips_db.set_ai_setting("upload_user_id", str(payload.upload_user_id).strip())
    return _service_keys_public_status()


@router.post("/api/ai/test")
async def api_test_ai_provider(payload: AITestPayload, request: Request):
    res = ai_router.test_provider_connection(
        payload.provider,
        api_key=payload.api_key or dict(request.headers).get(ai_router.PROVIDERS.get(payload.provider, {}).get("header_key", ""), ""),
        model=payload.model,
        base_url=payload.base_url,
    )
    return res


@router.get("/api/ai/openrouter-free-models")
async def api_openrouter_free_models(refresh: bool = False):
    models = ai_router.fetch_openrouter_free_models(force_refresh=refresh)
    return {"models": models, "count": len(models)}


# ---------------------------------------------------------------------------
# Local History & Intelligence Reports
# ---------------------------------------------------------------------------


@router.get("/api/history/local")
async def api_local_history(limit: int = 50):
    jobs = peakclips_db.list_job_records(limit=limit)
    live_sessions = peakclips_db.list_live_sessions(limit=20)
    return {"jobs": jobs, "liveSessions": live_sessions}


@router.delete("/api/history/local/{job_id}")
async def api_delete_local_history(job_id: str):
    return {"deleted": peakclips_db.delete_job_record(job_id)}


@router.get("/api/jobs/{job_id}/intelligence")
async def api_get_job_intelligence(job_id: str):
    rec = peakclips_db.get_job_record(job_id)
    meta_path = (rec or {}).get("metadata_path") or ""
    if not meta_path or not os.path.exists(meta_path):
        # Fallback: scan jobs/<job_id>/*_metadata.json
        job_dir = os.path.join(_BASE_DIR, "jobs", job_id)
        if os.path.isdir(job_dir):
            for fname in os.listdir(job_dir):
                if fname.endswith("_metadata.json"):
                    meta_path = os.path.join(job_dir, fname)
                    break

    meta_obj: Dict[str, Any] = {}
    if meta_path and os.path.exists(meta_path):
        try:
            with open(meta_path, "r", encoding="utf-8") as fh:
                loaded = json.load(fh)
            if isinstance(loaded, dict):
                meta_obj = loaded
        except Exception:
            meta_obj = {}

    if not rec and not meta_obj:
        raise HTTPException(status_code=404, detail="Job intelligence not found")

    return {
        "job_id": job_id,
        "record": rec,
        "episode_context": meta_obj.get("episode_context") or (rec or {}).get("episode_context") or {},
        "signal_summary": meta_obj.get("signal_summary") or (rec or {}).get("signal_summary") or {},
        "signal_timeline": meta_obj.get("signal_timeline") or [],
        "chat_bursts": meta_obj.get("chat_bursts") or [],
        "shorts": meta_obj.get("shorts") or [],
    }


@router.post("/api/chat/upload")
async def api_upload_vod_chat(file: UploadFile = File(...)):
    uploads_dir = os.path.join(_BASE_DIR, "uploads", "chat")
    os.makedirs(uploads_dir, exist_ok=True)
    safe_id = uuid.uuid4().hex[:10]
    ext = os.path.splitext(file.filename or "chat.json")[1] or ".json"
    dest = os.path.join(uploads_dir, f"chat_{safe_id}{ext}")
    with open(dest, "wb") as fh:
        shutil.copyfileobj(file.file, fh)

    messages = load_vod_chat_file(dest)
    report = analyze_vod_chat(messages=messages)
    return {
        "chat_file": dest,
        "filename": file.filename,
        "total_messages": report["total_messages"],
        "bursts_count": len(report["bursts"]),
        "peak_explosion_score": report["peak_explosion_score"],
        "peak_mps": report["peak_mps"],
        "bursts_preview": report["bursts"][:5],
    }


# ---------------------------------------------------------------------------
# Live Streamer Engine + WebSockets
# ---------------------------------------------------------------------------


@router.get("/api/live/sessions")
async def api_list_live_sessions(limit: int = 30):
    return {"sessions": peakclips_db.list_live_sessions(limit=limit)}


@router.post("/api/live/start")
async def api_start_live_session(payload: LiveStartPayload, request: Request):
    mgr = get_live_manager()
    # Apply active AI router headers to env briefly if user provided keys via headers.
    headers_cfg = ai_router.resolve_runtime_config(headers=dict(request.headers))
    if headers_cfg.get("api_keys"):
        for pid, val in headers_cfg["api_keys"].items():
            env_k = ai_router.PROVIDERS[pid]["env_key"]
            if val and not os.environ.get(env_k):
                os.environ[env_k] = val

    data = payload.model_dump()
    data["config"] = {
        "rtmp_port": payload.rtmp_port,
        "output_format": payload.output_format,
        "realtime_pacing": payload.realtime_pacing,
    }
    try:
        session = mgr.start_session(data, realtime_pacing=payload.realtime_pacing)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"session": session}


@router.get("/api/live/{session_id}")
async def api_get_live_session(session_id: str):
    runner = get_live_manager().get_runner(session_id)
    if runner:
        return runner.get_snapshot()
    sess = peakclips_db.get_live_session(session_id)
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
async def api_stop_live_session(session_id: str):
    sess = get_live_manager().stop_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Live session not found")
    return {"session": sess}


@router.patch("/api/live/{session_id}/settings")
async def api_update_live_settings(session_id: str, payload: LiveUpdatePayload):
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    runner = get_live_manager().get_runner(session_id)
    if runner:
        return {"session": runner.update_settings(updates)}
    saved = peakclips_db.update_live_session(session_id, updates)
    if not saved:
        raise HTTPException(status_code=404, detail="Live session not found")
    return {"session": saved}


@router.post("/api/live/{session_id}/clip-now")
async def api_live_clip_now(session_id: str, payload: LiveClipNowPayload):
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
async def api_live_simulate_chat(session_id: str, payload: LiveSimChatPayload):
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
async def api_serve_live_hls(session_id: str, filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid HLS filename")
    sess = peakclips_db.get_live_session(session_id)
    if not sess or not sess.get("buffer_dir"):
        raise HTTPException(status_code=404, detail="Live buffer not found")
    path = os.path.join(sess["buffer_dir"], filename)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="HLS asset unavailable")
    media_type = "application/vnd.apple.mpegurl" if filename.endswith(".m3u8") else "video/mp2t"
    return FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )


@router.get("/api/live/{session_id}/clip/{filename}")
async def api_serve_live_clip_asset(session_id: str, filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid clip filename")
    path = os.path.join(_BASE_DIR, "output", "live", session_id, "clips", filename)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Clip asset not found")
    media_type = "image/jpeg" if filename.endswith(".jpg") else "video/mp4"
    return FileResponse(path, media_type=media_type)


@router.websocket("/ws/live/{session_id}")
async def ws_live_session(websocket: WebSocket, session_id: str):
    await websocket.accept()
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
