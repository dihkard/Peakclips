"""AI routing configuration, service credentials, and provider connection probes."""

from __future__ import annotations

import asyncio
import os
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

import peakclips.ai.router as ai_router
import peakclips.core.db as peakclips_db
from peakclips.api.auth import _billing_enabled, _clean_secret_input, require_studio_owner
from peakclips.core.security import UnsafeURLError, validate_outbound_url

router = APIRouter()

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


_ALLOWED_SERVICE_KEYS = ("upload_post", "elevenlabs", "fal")


_SERVICE_KEY_ENV = {
    "upload_post": "UPLOAD_POST_API_KEY",
    "elevenlabs": "ELEVENLABS_API_KEY",
    "fal": "FAL_KEY",
}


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
    await require_studio_owner(request)
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    cfg = ai_router.resolve_runtime_config(headers=dict(request.headers))
    return ai_router.public_status(cfg)


@router.post("/api/ai/config")
async def api_save_ai_config(payload: AIConfigPayload, request: Request):
    await require_studio_owner(request)
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    if payload.local_base_url is not None and payload.local_base_url.strip():
        try:
            validate_outbound_url(payload.local_base_url.strip(), allow_localhost=True, verify_dns=False)
        except UnsafeURLError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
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
async def api_get_service_keys(request: Request):
    await require_studio_owner(request)
    if _billing_enabled():
        raise HTTPException(status_code=404, detail="Not available in managed mode")
    return _service_keys_public_status()


@router.post("/api/settings/keys")
async def api_save_service_keys(payload: ServiceKeysPayload, request: Request):
    await require_studio_owner(request)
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
    await require_studio_owner(request)
    explicit_key = (
        payload.api_key
        or dict(request.headers).get(ai_router.PROVIDERS.get(payload.provider, {}).get("header_key", ""), "")
    )
    if payload.base_url and payload.base_url.strip():
        try:
            validate_outbound_url(
                payload.base_url.strip(),
                allow_localhost=(payload.provider == "local" and not _billing_enabled()),
                verify_dns=False,
            )
        except UnsafeURLError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if payload.provider != "local" and not (explicit_key or "").strip():
            raise HTTPException(
                status_code=400,
                detail="Provide an explicit API key when testing a custom provider base URL.",
            )
    res = await asyncio.to_thread(
        ai_router.test_provider_connection,
        payload.provider,
        api_key=explicit_key,
        model=payload.model,
        base_url=payload.base_url,
    )
    return res


@router.get("/api/ai/openrouter-free-models")
async def api_openrouter_free_models(request: Request, refresh: bool = False):
    await require_studio_owner(request)
    models = await asyncio.to_thread(ai_router.fetch_openrouter_free_models, force_refresh=refresh)
    return {"models": models, "count": len(models)}

