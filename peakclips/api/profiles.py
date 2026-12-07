"""Creator profiles, local job history, intelligence reports, and chat uploads."""

from __future__ import annotations

import json
import os
import shutil
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

import peakclips.core.db as peakclips_db
from peakclips.api.auth import require_studio_owner, validate_safe_id
from peakclips.core.paths import ROOT_DIR
from intelligence.chat_signals import analyze_vod_chat, load_vod_chat_file

router = APIRouter()
_BASE_DIR = ROOT_DIR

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


@router.get("/api/profiles")
async def api_list_profiles(request: Request):
    owner_id = await require_studio_owner(request)
    return {"profiles": peakclips_db.list_creator_profiles(owner_id=owner_id)}


@router.post("/api/profiles")
async def api_create_profile(payload: CreatorProfilePayload, request: Request):
    owner_id = await require_studio_owner(request)
    try:
        profile = peakclips_db.create_creator_profile(payload.model_dump(), owner_id=owner_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"profile": profile}


@router.put("/api/profiles/{profile_id}")
async def api_update_profile(profile_id: str, payload: CreatorProfilePayload, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(profile_id, "profile_id")
    updated = peakclips_db.update_creator_profile(profile_id, payload.model_dump(), owner_id=owner_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Creator profile not found")
    return {"profile": updated}


@router.delete("/api/profiles/{profile_id}")
async def api_delete_profile(profile_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(profile_id, "profile_id")
    deleted = peakclips_db.delete_creator_profile(profile_id, owner_id=owner_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Creator profile not found")
    return {"deleted": True}


@router.get("/api/history/local")
async def api_local_history(request: Request, limit: int = 50):
    owner_id = await require_studio_owner(request)
    jobs = peakclips_db.list_job_records(limit=limit, owner_id=owner_id)
    live_sessions = peakclips_db.list_live_sessions(limit=20, owner_id=owner_id)
    return {"jobs": jobs, "liveSessions": live_sessions}


@router.delete("/api/history/local/{job_id}")
async def api_delete_local_history(job_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(job_id, "job_id")
    return {"deleted": peakclips_db.delete_job_record(job_id, owner_id=owner_id)}


@router.get("/api/jobs/{job_id}/intelligence")
async def api_get_job_intelligence(job_id: str, request: Request):
    owner_id = await require_studio_owner(request)
    validate_safe_id(job_id, "job_id")
    rec = peakclips_db.get_job_record(job_id, owner_id=owner_id)
    if owner_id is not None and not rec:
        raise HTTPException(status_code=404, detail="Job intelligence not found")
    meta_path = (rec or {}).get("metadata_path") or ""
    if not meta_path or not os.path.exists(meta_path):
        # Fallback: scan jobs/<job_id>/*_metadata.json
        jobs_root = os.path.realpath(os.path.join(_BASE_DIR, "jobs"))
        job_dir = os.path.realpath(os.path.join(jobs_root, job_id))
        if (job_dir == jobs_root or job_dir.startswith(jobs_root + os.sep)) and os.path.isdir(job_dir):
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
async def api_upload_vod_chat(request: Request, file: UploadFile = File(...)):
    await require_studio_owner(request)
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

