"""Postiz Public API v1 client, payload settings builder, and channel sync."""

from __future__ import annotations

import logging
import mimetypes
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence
from urllib.parse import urlencode

import httpx

import peakclips.core.db as peakclips_db
import peakclips.core.security as security_utils
import peakclips.publishing.platforms as social_platforms
from peakclips.publishing.config import (
    DEFAULT_POSTIZ_LOCAL_URL,
    _clean_secret,
    get_publish_config,
    normalize_platform_id,
    normalize_postiz_base_url,
)

log = logging.getLogger("peakclips.social_accounts")

class PostizAPIError(RuntimeError):
    """Structured error from Postiz Public API v1."""

    def __init__(self, message: str, status_code: Optional[int] = None, response_body: str = ""):
        super().__init__(message)
        self.status_code = status_code
        self.response_body = response_body


class PostizClient:
    """
    Async & sync HTTP client implementing gitroomhq/postiz-app /public/v1 REST API.

    Note from Postiz PublicAuthMiddleware: authentication sends the raw API key
    in the `Authorization` header (not `Bearer <key>`).
    """

    def __init__(
        self,
        api_key: str,
        base_url: Optional[str] = None,
        *,
        timeout: float = 60.0,
        transport: Optional[httpx.BaseTransport] = None,
        async_transport: Optional[httpx.AsyncBaseTransport] = None,
    ):
        from urllib.parse import urlparse

        self.api_key = _clean_secret(api_key)
        normalized = normalize_postiz_base_url(base_url)
        internal_override = (os.environ.get("POSTIZ_INTERNAL_URL") or "").strip().rstrip("/")
        parsed_norm = urlparse(normalized)
        is_local_postiz = (
            (parsed_norm.hostname or "").lower() in ("localhost", "127.0.0.1")
            and parsed_norm.port == 4007
        )
        if internal_override and is_local_postiz:
            normalized = normalize_postiz_base_url(internal_override)
        allow_loc = os.environ.get("BILLING_ENABLED", "").strip() != "1"
        security_utils.validate_outbound_url(
            normalized,
            allow_localhost=allow_loc,
            allow_hosts=("postiz",),
            verify_dns=False,
        )
        self.base_url = normalized
        self.timeout = timeout
        self._transport = transport
        self._async_transport = async_transport

    def _headers(self) -> Dict[str, str]:
        if not self.api_key:
            raise PostizAPIError("Postiz API key is missing. Add it in Auto Publish -> Settings.")
        return {
            "Authorization": self.api_key,
            "Accept": "application/json",
        }

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        url = f"{self.base_url}/{path.lstrip('/')}"
        headers = {**self._headers(), **(kwargs.pop("headers", None) or {})}
        with httpx.Client(timeout=self.timeout, transport=self._transport) as client:
            resp = client.request(method, url, headers=headers, **kwargs)
        if resp.status_code >= 400:
            raise PostizAPIError(
                f"Postiz {method} {path} returned HTTP {resp.status_code}: {resp.text[:300]}",
                status_code=resp.status_code,
                response_body=resp.text,
            )
        if not resp.text.strip():
            return {}
        try:
            return resp.json()
        except Exception:
            return {"raw": resp.text}

    def list_integrations(self) -> List[Dict[str, Any]]:
        data = self._request("GET", "/integrations")
        if isinstance(data, list):
            return data
        if isinstance(data, dict) and isinstance(data.get("integrations"), list):
            return data["integrations"]
        return []

    def test_connection(self) -> Dict[str, Any]:
        integrations = self.list_integrations()
        return {
            "ok": True,
            "base_url": self.base_url,
            "integration_count": len(integrations),
            "integrations": integrations,
        }

    def get_connect_url(self, provider: str) -> str:
        prov = str(provider or "").strip().lower()
        data = self._request("GET", f"/social/{prov}")
        if isinstance(data, dict) and data.get("url"):
            return str(data["url"])
        raise PostizAPIError(f"Postiz did not return an OAuth URL for provider '{prov}'.")

    def find_slot(self, integration_id: str) -> Optional[str]:
        data = self._request("GET", f"/find-slot/{integration_id}")
        if isinstance(data, dict) and data.get("date"):
            return str(data["date"])
        return None

    def upload_media(self, file_path: str) -> Dict[str, Any]:
        p = Path(file_path)
        if not p.is_file():
            raise FileNotFoundError(f"Clip file does not exist for Postiz upload: {file_path}")
        mime, _ = mimetypes.guess_type(str(p))
        content_type = mime or "video/mp4"
        with open(p, "rb") as fh:
            files = {"file": (p.name, fh, content_type)}
            data = self._request("POST", "/upload", files=files)
        if not isinstance(data, dict) or not data.get("id") or not data.get("path"):
            raise PostizAPIError(f"Unexpected Postiz upload response: {data}")
        return {"id": str(data["id"]), "path": str(data["path"])}

    def create_post(
        self,
        *,
        posts: List[Dict[str, Any]],
        post_type: str = "now",
        scheduled_date: Optional[str] = None,
        tags: Optional[List[Dict[str, str]]] = None,
        short_link: bool = False,
    ) -> Any:
        # Postiz CreatePostDto requires ISO-8601 date even for immediate ("now") posts.
        effective_date = scheduled_date or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        payload = {
            "type": post_type if post_type in ("now", "schedule", "draft") else "now",
            "date": effective_date,
            "shortLink": bool(short_link),
            "tags": tags or [],
            "posts": posts,
        }
        return self._request("POST", "/posts", json=payload)

    def list_posts(self, start_date: Optional[str] = None, end_date: Optional[str] = None) -> Any:
        params: Dict[str, str] = {}
        if start_date:
            params["startDate"] = start_date
        if end_date:
            params["endDate"] = end_date
        return self._request("GET", "/posts", params=params)

    def delete_post(self, post_id: str) -> Any:
        return self._request("DELETE", f"/posts/{post_id}")


def build_postiz_settings(
    identifier: str,
    *,
    title: str = "",
    tags: Optional[Sequence[str]] = None,
    meta: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Build exact provider-specific `settings` DTO required by Postiz CreatePostDto
    and its strict class-validator `__type` discriminator.
    """
    ident = str(identifier or "").strip().lower()
    extra = dict(meta or {})

    if ident == "youtube":
        tag_items: List[Dict[str, str]] = []
        total_len = 0
        for raw_t in tags or ():
            clean_t = re.sub(r"[#<>\"',]+", "", str(raw_t or "")).strip()[:40]
            if len(clean_t) < 2:
                continue
            if total_len + len(clean_t) > 460:
                break
            tag_items.append({"value": clean_t, "label": clean_t})
            total_len += len(clean_t)
        return {
            "__type": "youtube",
            "title": social_platforms.youtube_title(title or "Peakclips Short"),
            "type": str(extra.get("youtube_privacy") or "public"),
            "selfDeclaredMadeForKids": str(extra.get("made_for_kids") or "no"),
            "tags": tag_items,
        }

    if ident in ("tiktok", "tiktok-business"):
        clean_title = (title or "Watch till the end").strip()[:90]
        return {
            "__type": ident,
            "title": clean_title,
            "privacy_level": str(extra.get("tiktok_privacy") or "PUBLIC_TO_EVERYONE"),
            "duet": bool(extra.get("duet", True)),
            "stitch": bool(extra.get("stitch", True)),
            "comment": bool(extra.get("comment", True)),
            "autoAddMusic": "no",
            "brand_content_toggle": False,
            "brand_organic_toggle": False,
            "content_posting_method": str(extra.get("content_posting_method") or "DIRECT_POST"),
        }

    if ident in ("instagram", "instagram-standalone"):
        return {
            "__type": ident,
            "post_type": str(extra.get("instagram_post_type") or "post"),
            "is_trial_reel": False,
            "collaborators": [],
        }

    if ident == "facebook":
        return {
            "__type": "facebook",
            "post_type": "post",
            "title": (title or "")[:100],
        }

    if ident == "threads":
        return {
            "__type": "threads",
            "made_with_ai": False,
        }

    if ident in ("x", "twitter"):
        return {
            "__type": "x",
            "who_can_reply_post": str(extra.get("who_can_reply_post") or "everyone"),
        }

    if ident in ("linkedin", "linkedin-page"):
        return {
            "__type": ident,
            "post_as_images_carousel": False,
        }

    if ident == "pinterest":
        pin: Dict[str, Any] = {
            "__type": "pinterest",
            "title": (title or "Peakclips Pin")[:100],
            "board": str(extra.get("pinterest_board") or ""),
        }
        if extra.get("pinterest_link"):
            pin["link"] = str(extra["pinterest_link"])[:500]
        return pin

    if ident == "reddit":
        sub = str(extra.get("subreddit") or extra.get("reddit_subreddit") or "videos").strip().lstrip("r/")
        item: Dict[str, Any] = {
            "subreddit": sub,
            "title": (title or "Peakclips Video")[:300],
            "type": "link" if extra.get("reddit_url") else "self",
            "is_nsfw": bool(extra.get("nsfw", False)),
            "is_spoiler": False,
        }
        if extra.get("reddit_url"):
            item["url"] = str(extra["reddit_url"])
        return {
            "__type": "reddit",
            "value": [{"subreddit": {"value": item}}],
        }

    settings: Dict[str, Any] = {"__type": ident}
    if ident == "discord" and extra.get("channel"):
        settings["channel"] = str(extra["channel"])
    if ident == "slack" and extra.get("channel"):
        settings["channel"] = str(extra["channel"])
    return settings


_POSTIZ_PROVIDER_ENV_HINTS: Dict[str, str] = {
    "youtube": "YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET (or GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET)",
    "tiktok": "TIKTOK_CLIENT_ID and TIKTOK_CLIENT_SECRET (or TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET)",
    "instagram": "FACEBOOK_APP_ID and FACEBOOK_APP_SECRET (or META_APP_ID / META_APP_SECRET)",
    "instagram-standalone": "INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET",
    "facebook": "FACEBOOK_APP_ID and FACEBOOK_APP_SECRET (or META_APP_ID / META_APP_SECRET)",
    "threads": "THREADS_APP_ID and THREADS_APP_SECRET (or META_APP_ID / META_APP_SECRET)",
    "x": "X_API_KEY and X_API_SECRET",
    "linkedin": "LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET",
    "linkedin-page": "LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET",
}


def validate_postiz_oauth_url(url: str, provider: str) -> str:
    """Reject broken Postiz OAuth URLs caused by unconfigured provider env vars (e.g. client_id=undefined)."""
    from urllib.parse import parse_qs, urlparse

    cleaned = str(url or "").strip()
    if not cleaned:
        raise PostizAPIError(f"Postiz returned an empty OAuth URL for '{provider}'.")

    parsed = urlparse(cleaned)
    params = parse_qs(parsed.query, keep_blank_values=True)
    prov = str(provider or "").strip().lower()

    for key in ("client_id", "client_key"):
        if key in params:
            val = str((params[key] or [""])[0] or "").strip()
            if not val or val.lower() in ("undefined", "null", "none"):
                hint = _POSTIZ_PROVIDER_ENV_HINTS.get(
                    prov,
                    f"{prov.upper()} client credentials",
                )
                raise PostizAPIError(
                    f"Postiz is missing {hint} in `.env` (it generated `{key}={val or 'empty'}`). "
                    f"Add those keys to `.env` and restart `docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d`, "
                    f"OR use Upload-Post / Peakclips Direct OAuth2 with the HTTPS Quick Tunnel instead."
                )
    return cleaned


def sync_postiz_connections(
    *,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Pull all linked Postiz channels (`GET /integrations`) into local SQLite."""
    cfg = get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)
    client = PostizClient(
        cfg.get("postiz_api_key", ""),
        cfg.get("postiz_base_url"),
        transport=transport,
    )
    integrations = client.list_integrations()
    owned_ids = (
        peakclips_db.list_owned_ids("social_connections", owner_id, db_path=db_path)
        if owner_id
        else None
    )
    existing_postiz = {
        row.get("external_id"): row
        for row in peakclips_db.list_social_connections(engine="postiz", db_path=db_path)
        if row.get("external_id") and (owned_ids is None or row["id"] in owned_ids)
    }
    owner_prefix = f"{owner_id[:8]}_" if owner_id else ""

    seen_external_ids = set()
    synced: List[Dict[str, Any]] = []
    for item in integrations:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        ext_id = str(item["id"])
        seen_external_ids.add(ext_id)
        ident = str(item.get("identifier") or "unknown").lower()
        conn_id = f"postiz_{owner_prefix}{ext_id}"
        row = peakclips_db.upsert_social_connection(
            {
                "id": conn_id,
                "engine": "postiz",
                "platform": normalize_platform_id(ident),
                "account_name": str(item.get("name") or item.get("profile") or ident),
                "handle": str(item.get("profile") or item.get("name") or ""),
                "avatar_url": str(item.get("picture") or ""),
                "external_id": ext_id,
                "status": "disabled" if item.get("disabled") else "connected",
                "meta": {
                    "postiz_identifier": ident,
                    "postiz_name": item.get("name"),
                    "in_between_steps": bool(item.get("inBetweenSteps")),
                },
            },
            connection_id=conn_id,
            db_path=db_path,
        )
        peakclips_db.set_record_owner("social_connections", row["id"], owner_id, db_path=db_path)
        synced.append(row)

    # Mark stale Postiz connections that were removed upstream
    for ext_id, old_row in existing_postiz.items():
        if ext_id not in seen_external_ids:
            peakclips_db.delete_social_connection(old_row["id"], db_path=db_path)

    return {
        "count": len(synced),
        "connections": synced,
    }

