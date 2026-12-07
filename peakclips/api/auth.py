"""Shared API authentication, billing checks, tenant scoping, and request guards."""

from __future__ import annotations

import os
import re
import sys
from typing import Any, Optional
from urllib.parse import urlparse

from fastapi import HTTPException, Request

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,120}$")


def _billing_enabled() -> bool:
    return os.environ.get("BILLING_ENABLED", "").strip() == "1"


def _clean_secret_input(val: Any) -> str:
    if val is None:
        return ""
    text = str(val).strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in ('"', "'"):
        text = text[1:-1].strip()
    return text


def _request_origin(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "http"
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}".rstrip("/")


def validate_safe_id(value: str, label: str = "identifier") -> str:
    """Reject empty IDs or path-traversal attempts on route parameters."""
    cleaned = str(value or "").strip()
    if not cleaned or ".." in cleaned or not _SAFE_ID_RE.fullmatch(cleaned):
        raise HTTPException(status_code=400, detail=f"Invalid {label}")
    return cleaned


def same_origin(url_a: str, url_b: str) -> bool:
    """Return True when two HTTP(S) URLs share scheme and normalized netloc."""
    pa = urlparse((url_a or "").strip())
    pb = urlparse((url_b or "").strip())
    if not pa.scheme or not pa.netloc or not pb.scheme or not pb.netloc:
        return False
    return pa.scheme.lower() == pb.scheme.lower() and pa.netloc.lower() == pb.netloc.lower()


async def resolve_optional_user(request: Request) -> Any:
    """Resolve authenticated user via app._user_from_request (supports test monkeypatching)."""
    app_mod = sys.modules.get("app")
    resolver = getattr(app_mod, "_user_from_request", None) if app_mod is not None else None
    if resolver is not None:
        return await resolver(request)
    from cloud.auth import get_current_user_optional

    return await get_current_user_optional(request)


async def require_studio_owner(request: Request) -> Optional[str]:
    """Return normalized owner_id in managed billing mode, else None for self-host."""
    if not _billing_enabled():
        return None
    user = await resolve_optional_user(request)
    if not user or getattr(user, "id", None) is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return str(user.id)
