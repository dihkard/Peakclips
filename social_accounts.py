"""
Peakclips Unified Social Account Manager & Multi-Engine Transport Layer.

Supports three complementary publishing engines inside one unified experience:
1. Postiz Engine (gitroomhq/postiz-app Public API v1) — self-hosted Docker
   sidecar or Postiz Cloud with 25+ platform connectors.
2. Native Direct Engine — zero-external-SaaS instant channels (Bluesky ATProto,
   Discord Webhook, Telegram Bot API, HMAC Webhook) plus OAuth2 PKCE + direct
   uploaders (YouTube Data API v3, TikTok v2, Meta Reels/Threads, X, LinkedIn).
3. Upload-Post Engine — compatible bridge for existing Upload-Post profiles.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import mimetypes
import os
import re
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple
from urllib.parse import urlencode

import httpx

import peakclips_db
import social_platforms

log = logging.getLogger("peakclips.social_accounts")

DEFAULT_POSTIZ_LOCAL_URL = "http://localhost:4007/api/public/v1"
DEFAULT_POSTIZ_CLOUD_URL = "https://api.postiz.com/public/v1"
DEFAULT_OAUTH_TTL_SECONDS = 900

POSTIZ_SUPPORTED_PROVIDERS: Tuple[Dict[str, str], ...] = (
    {"id": "youtube", "label": "YouTube Shorts"},
    {"id": "tiktok", "label": "TikTok"},
    {"id": "instagram", "label": "Instagram (Business/FB)"},
    {"id": "instagram-standalone", "label": "Instagram (Creator Standalone)"},
    {"id": "x", "label": "X (Twitter)"},
    {"id": "threads", "label": "Threads"},
    {"id": "facebook", "label": "Facebook Page / Reels"},
    {"id": "linkedin", "label": "LinkedIn Profile"},
    {"id": "linkedin-page", "label": "LinkedIn Company Page"},
    {"id": "bluesky", "label": "Bluesky"},
    {"id": "discord", "label": "Discord"},
    {"id": "telegram", "label": "Telegram"},
    {"id": "pinterest", "label": "Pinterest"},
    {"id": "reddit", "label": "Reddit"},
)

DIRECT_OAUTH_PLATFORMS = ("youtube", "tiktok", "instagram", "facebook", "threads", "x", "linkedin")
INSTANT_PLATFORMS = ("bluesky", "discord", "telegram", "webhook")

_OAUTH_PENDING: Dict[str, Dict[str, Any]] = {}


def _mask_secret(val: Any) -> str:
    s = str(val or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "••••"
    return f"{s[:4]}••••{s[-4:]}"


def _clean_secret(val: Any) -> str:
    s = str(val or "").strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in ("'", '"'):
        s = s[1:-1].strip()
    return s


def normalize_postiz_base_url(raw: Optional[str]) -> str:
    """Normalize either root URL or /public/v1 URL into the active Postiz Public API base."""
    url = (raw or "").strip().rstrip("/")
    if not url:
        return (
            os.environ.get("POSTIZ_API_URL")
            or os.environ.get("POSTIZ_BASE_URL")
            or DEFAULT_POSTIZ_LOCAL_URL
        ).rstrip("/")
    lower = url.lower()
    if lower.endswith("/api/public/v1") or lower.endswith("/public/v1"):
        return url
    if "api.postiz.com" in lower:
        return f"{url}/public/v1"
    if lower.endswith("/api"):
        return f"{url}/public/v1"
    return f"{url}/api/public/v1"


def normalize_platform_id(raw: str) -> str:
    p = (raw or "").strip().lower()
    aliases = {
        "youtube_shorts": "youtube",
        "yt": "youtube",
        "twitter": "x",
        "bsky": "bluesky",
        "fb": "facebook",
        "reels": "instagram",
    }
    return aliases.get(p, p)


def get_publish_config(*, include_secrets: bool = False, db_path: Optional[str] = None) -> Dict[str, Any]:
    """Read persisted auto-publish, Postiz, webhook, and direct OAuth app settings."""
    all_settings = peakclips_db.get_all_ai_settings(db_path=db_path)
    raw = all_settings.get("publish_config")
    stored = dict(raw) if isinstance(raw, dict) else {}

    service_keys = all_settings.get("service_keys") if isinstance(all_settings.get("service_keys"), dict) else {}
    upload_post_key = _clean_secret(service_keys.get("upload_post")) or _clean_secret(os.environ.get("UPLOAD_POST_API_KEY"))
    upload_user_id = str(all_settings.get("upload_user_id") or "").strip()

    postiz_url = normalize_postiz_base_url(stored.get("postiz_base_url") or os.environ.get("POSTIZ_API_URL"))
    postiz_key = _clean_secret(stored.get("postiz_api_key")) or _clean_secret(os.environ.get("POSTIZ_API_KEY"))
    webhook_url = str(stored.get("webhook_url") or os.environ.get("PEAKCLIPS_PUBLISH_WEBHOOK_URL") or "").strip()
    webhook_secret = _clean_secret(stored.get("webhook_secret")) or _clean_secret(os.environ.get("PEAKCLIPS_PUBLISH_WEBHOOK_SECRET"))

    auto_defaults = {
        "enabled": False,
        "auto_open_studio": True,
        "engine": "auto",
        "mode": "now",  # now | smart_queue | draft
        "max_clips": 3,
        "min_score": 6.5,
        "connection_ids": [],
        "tone": "bold",
        "language": "auto",
        "spacing_hours": 4,
        "timezone": "UTC",
        "live_auto_publish": False,
        "webhook_enabled": False,
    }
    raw_auto = stored.get("auto_publish") if isinstance(stored.get("auto_publish"), dict) else {}
    auto_publish = {**auto_defaults, **raw_auto}

    stored_oauth = stored.get("oauth_apps") if isinstance(stored.get("oauth_apps"), dict) else {}
    env_oauth_map = {
        "youtube": ("GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"),
        "tiktok": ("TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"),
        "meta": ("META_APP_ID", "META_APP_SECRET"),
        "x": ("X_CLIENT_ID", "X_CLIENT_SECRET"),
        "linkedin": ("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"),
    }
    oauth_apps: Dict[str, Dict[str, Any]] = {}
    for app_key, (env_id, env_sec) in env_oauth_map.items():
        entry = stored_oauth.get(app_key) if isinstance(stored_oauth.get(app_key), dict) else {}
        cid = str(entry.get("client_id") or os.environ.get(env_id) or "").strip()
        csec = _clean_secret(entry.get("client_secret")) or _clean_secret(os.environ.get(env_sec))
        oauth_apps[app_key] = {
            "client_id": cid,
            "configured": bool(cid and csec),
            "client_secret": csec if include_secrets else _mask_secret(csec),
            "has_secret": bool(csec),
        }

    cfg: Dict[str, Any] = {
        "postiz_base_url": postiz_url,
        "postiz_configured": bool(postiz_key),
        "postiz_api_key": postiz_key if include_secrets else _mask_secret(postiz_key),
        "default_engine": str(stored.get("default_engine") or "auto"),
        "public_base_url": str(stored.get("public_base_url") or os.environ.get("PEAKCLIPS_PUBLIC_URL") or "").strip().rstrip("/"),
        "webhook_url": webhook_url,
        "webhook_secret": webhook_secret if include_secrets else _mask_secret(webhook_secret),
        "webhook_configured": bool(webhook_url),
        "upload_post_configured": bool(upload_post_key),
        "upload_post_user_id": upload_user_id,
        "auto_publish": auto_publish,
        "oauth_apps": oauth_apps,
    }
    if include_secrets:
        cfg["upload_post_api_key"] = upload_post_key
    return cfg


def save_publish_config(patch: Dict[str, Any], *, db_path: Optional[str] = None) -> Dict[str, Any]:
    """Update publish config in SQLite while preserving existing secrets unless explicitly changed."""
    all_settings = peakclips_db.get_all_ai_settings(db_path=db_path)
    current = dict(all_settings.get("publish_config") or {})

    if patch.get("postiz_base_url") is not None:
        current["postiz_base_url"] = normalize_postiz_base_url(str(patch.get("postiz_base_url") or ""))
    if patch.get("default_engine") is not None:
        eng = str(patch["default_engine"]).strip().lower()
        if eng in ("auto", "postiz", "direct", "upload_post"):
            current["default_engine"] = eng
    if patch.get("public_base_url") is not None:
        current["public_base_url"] = str(patch["public_base_url"] or "").strip().rstrip("/")
    if patch.get("webhook_url") is not None:
        current["webhook_url"] = str(patch["webhook_url"] or "").strip()

    for secret_field in ("postiz_api_key", "webhook_secret"):
        if secret_field in patch and patch[secret_field] is not None:
            val = _clean_secret(patch[secret_field])
            if val and "••••" not in val:
                current[secret_field] = val

    clear_fields = set(str(x).strip() for x in (patch.get("clear_secrets") or []))
    if "postiz_api_key" in clear_fields:
        current.pop("postiz_api_key", None)
    if "webhook_secret" in clear_fields:
        current.pop("webhook_secret", None)

    if isinstance(patch.get("auto_publish"), dict):
        merged_auto = dict(current.get("auto_publish") or {})
        merged_auto.update(patch["auto_publish"])
        current["auto_publish"] = merged_auto

    if isinstance(patch.get("oauth_apps"), dict):
        apps = dict(current.get("oauth_apps") or {})
        for app_key, app_patch in patch["oauth_apps"].items():
            if not isinstance(app_patch, dict):
                continue
            key_norm = str(app_key).strip().lower()
            entry = dict(apps.get(key_norm) or {})
            if "client_id" in app_patch and app_patch["client_id"] is not None:
                entry["client_id"] = str(app_patch["client_id"]).strip()
            if "client_secret" in app_patch and app_patch["client_secret"] is not None:
                sec = _clean_secret(app_patch["client_secret"])
                if sec and "••••" not in sec:
                    entry["client_secret"] = sec
            if f"oauth:{key_norm}" in clear_fields:
                entry.pop("client_secret", None)
            apps[key_norm] = entry
        current["oauth_apps"] = apps

    peakclips_db.set_ai_setting("publish_config", current, db_path=db_path)
    return get_publish_config(include_secrets=False, db_path=db_path)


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
        self.api_key = _clean_secret(api_key)
        normalized = normalize_postiz_base_url(base_url)
        internal_override = (os.environ.get("POSTIZ_INTERNAL_URL") or "").strip().rstrip("/")
        if internal_override and ("localhost:4007" in normalized or "127.0.0.1:4007" in normalized):
            normalized = normalize_postiz_base_url(internal_override)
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

    settings: Dict[str, Any] = {"__type": ident}
    if ident == "discord" and extra.get("channel"):
        settings["channel"] = str(extra["channel"])
    if ident == "slack" and extra.get("channel"):
        settings["channel"] = str(extra["channel"])
    return settings


def sync_postiz_connections(
    *,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
) -> Dict[str, Any]:
    """Pull all linked Postiz channels (`GET /integrations`) into local SQLite."""
    cfg = get_publish_config(include_secrets=True, db_path=db_path)
    client = PostizClient(
        cfg.get("postiz_api_key", ""),
        cfg.get("postiz_base_url"),
        transport=transport,
    )
    integrations = client.list_integrations()
    existing_postiz = {
        row.get("external_id"): row
        for row in peakclips_db.list_social_connections(engine="postiz", db_path=db_path)
        if row.get("external_id")
    }

    seen_external_ids = set()
    synced: List[Dict[str, Any]] = []
    for item in integrations:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        ext_id = str(item["id"])
        seen_external_ids.add(ext_id)
        ident = str(item.get("identifier") or "unknown").lower()
        row = peakclips_db.upsert_social_connection(
            {
                "id": f"postiz_{ext_id}",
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
            connection_id=f"postiz_{ext_id}",
            db_path=db_path,
        )
        synced.append(row)

    # Mark stale Postiz connections that were removed upstream
    for ext_id, old_row in existing_postiz.items():
        if ext_id not in seen_external_ids:
            peakclips_db.delete_social_connection(old_row["id"], db_path=db_path)

    return {
        "count": len(synced),
        "connections": synced,
    }


def _parse_bluesky_facets(text: str) -> List[Dict[str, Any]]:
    """Compute UTF-8 byte-offset hashtag facets required for clickable Bluesky tags."""
    facets: List[Dict[str, Any]] = []
    for match in re.finditer(r"(?:^|\s)(#[A-Za-z0-9_]{2,50})", text or ""):
        tag_full = match.group(1)
        start_char = match.start(1)
        end_char = match.end(1)
        byte_start = len(text[:start_char].encode("utf-8"))
        byte_end = len(text[:end_char].encode("utf-8"))
        facets.append(
            {
                "index": {"byteStart": byte_start, "byteEnd": byte_end},
                "features": [{"$type": "app.bsky.richtext.facet#tag", "tag": tag_full[1:]}],
            }
        )
    return facets


def connect_instant_channel(
    payload: Dict[str, Any],
    *,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
) -> Dict[str, Any]:
    """
    Validate and save a zero-OAuth direct connection:
    - Bluesky (handle + app_password)
    - Discord (webhook_url)
    - Telegram (bot_token + chat_id)
    - Webhook (target_url + optional secret)
    """
    platform = normalize_platform_id(str(payload.get("platform") or ""))
    if platform not in INSTANT_PLATFORMS:
        raise ValueError(f"Unsupported instant platform '{platform}'. Choose from {', '.join(INSTANT_PLATFORMS)}.")

    verify = bool(payload.get("verify", True))
    account_name = str(payload.get("account_name") or "").strip()

    if platform == "bluesky":
        identifier = str(payload.get("identifier") or payload.get("handle") or "").strip().lstrip("@")
        app_password = _clean_secret(payload.get("app_password") or payload.get("password"))
        pds_url = (str(payload.get("pds_url") or "https://bsky.social").strip()).rstrip("/")
        if not identifier or not app_password:
            raise ValueError("Bluesky requires both handle/identifier and an App Password.")
        did = ""
        resolved_handle = identifier
        if verify:
            with httpx.Client(timeout=20.0, transport=transport) as client:
                resp = client.post(
                    f"{pds_url}/xrpc/com.atproto.server.createSession",
                    json={"identifier": identifier, "password": app_password},
                )
            if resp.status_code >= 400:
                raise RuntimeError(f"Bluesky login failed ({resp.status_code}): {resp.text[:240]}")
            sess = resp.json()
            did = str(sess.get("did") or "")
            resolved_handle = str(sess.get("handle") or identifier)
        conn_id = str(payload.get("id") or f"direct_bluesky_{re.sub(r'[^a-zA-Z0-9_]', '_', resolved_handle)}")
        return peakclips_db.upsert_social_connection(
            {
                "id": conn_id,
                "engine": "direct",
                "platform": "bluesky",
                "account_name": account_name or f"@{resolved_handle}",
                "handle": f"@{resolved_handle}",
                "external_id": did or resolved_handle,
                "status": "connected",
                "credentials": {
                    "identifier": resolved_handle,
                    "app_password": app_password,
                    "pds_url": pds_url,
                    "did": did,
                },
                "meta": {"method": "atproto_app_password"},
            },
            connection_id=conn_id,
            db_path=db_path,
        )

    if platform == "discord":
        webhook_url = str(payload.get("webhook_url") or "").strip()
        if not webhook_url.startswith(("https://discord.com/api/webhooks/", "https://discordapp.com/api/webhooks/", "http://", "https://")):
            raise ValueError("Enter a valid Discord Webhook URL.")
        hook_name = account_name or "Discord Webhook"
        hook_id = ""
        if verify and "discord" in webhook_url:
            with httpx.Client(timeout=15.0, transport=transport) as client:
                resp = client.get(webhook_url)
            if resp.status_code >= 400:
                raise RuntimeError(f"Discord Webhook check failed ({resp.status_code}): {resp.text[:200]}")
            info = resp.json()
            hook_name = account_name or str(info.get("name") or "Discord Channel")
            hook_id = str(info.get("id") or "")
        conn_id = str(payload.get("id") or f"direct_discord_{hook_id or secrets.token_hex(4)}")
        return peakclips_db.upsert_social_connection(
            {
                "id": conn_id,
                "engine": "direct",
                "platform": "discord",
                "account_name": hook_name,
                "handle": f"channel:{hook_id or 'webhook'}",
                "external_id": hook_id or conn_id,
                "status": "connected",
                "credentials": {"webhook_url": webhook_url},
                "meta": {"method": "discord_webhook"},
            },
            connection_id=conn_id,
            db_path=db_path,
        )

    if platform == "telegram":
        bot_token = _clean_secret(payload.get("bot_token"))
        chat_id = str(payload.get("chat_id") or "").strip()
        if not bot_token or not chat_id:
            raise ValueError("Telegram requires both Bot Token (@BotFather) and Chat/Channel ID.")
        bot_username = ""
        if verify:
            with httpx.Client(timeout=15.0, transport=transport) as client:
                resp = client.get(f"https://api.telegram.org/bot{bot_token}/getMe")
            if resp.status_code >= 400 or not resp.json().get("ok"):
                raise RuntimeError(f"Telegram getMe failed: {resp.text[:220]}")
            bot_username = str(resp.json().get("result", {}).get("username") or "")
        conn_id = str(payload.get("id") or f"direct_telegram_{re.sub(r'[^a-zA-Z0-9_]', '_', chat_id)}")
        return peakclips_db.upsert_social_connection(
            {
                "id": conn_id,
                "engine": "direct",
                "platform": "telegram",
                "account_name": account_name or f"Telegram ({chat_id})",
                "handle": f"@{bot_username}" if bot_username else chat_id,
                "external_id": chat_id,
                "status": "connected",
                "credentials": {"bot_token": bot_token, "chat_id": chat_id},
                "meta": {"method": "telegram_bot_api", "bot_username": bot_username},
            },
            connection_id=conn_id,
            db_path=db_path,
        )

    # Custom Webhook (n8n / Make / custom HTTP receiver)
    target_url = str(payload.get("webhook_url") or payload.get("target_url") or "").strip()
    if not target_url.startswith(("http://", "https://")):
        raise ValueError("Custom webhook requires an http:// or https:// target URL.")
    secret = _clean_secret(payload.get("secret"))
    conn_id = str(payload.get("id") or f"direct_webhook_{secrets.token_hex(4)}")
    return peakclips_db.upsert_social_connection(
        {
            "id": conn_id,
            "engine": "direct",
            "platform": "webhook",
            "account_name": account_name or "Automation Webhook",
            "handle": target_url[:64],
            "external_id": conn_id,
            "status": "connected",
            "credentials": {"target_url": target_url, "secret": secret},
            "meta": {"method": "hmac_webhook"},
        },
        connection_id=conn_id,
        db_path=db_path,
    )


def _pkce_pair() -> Tuple[str, str]:
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode("ascii")
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _oauth_app_key_for_platform(platform: str) -> str:
    if platform in ("instagram", "facebook", "threads"):
        return "meta"
    return platform


def _cleanup_expired_oauth_states() -> None:
    now = time.time()
    stale = [k for k, v in _OAUTH_PENDING.items() if now - float(v.get("created_at") or 0) > DEFAULT_OAUTH_TTL_SECONDS]
    for k in stale:
        _OAUTH_PENDING.pop(k, None)


def start_direct_oauth(
    platform: str,
    *,
    base_origin: str,
    return_url: str = "/#app?tab=publish",
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Build authorization URL & ephemeral PKCE state for Peakclips native direct OAuth."""
    plat = normalize_platform_id(platform)
    if plat not in DIRECT_OAUTH_PLATFORMS:
        raise ValueError(f"Platform '{plat}' does not support direct OAuth.")

    cfg = get_publish_config(include_secrets=True, db_path=db_path)
    app_key = _oauth_app_key_for_platform(plat)
    app_cfg = (cfg.get("oauth_apps") or {}).get(app_key) or {}
    client_id = str(app_cfg.get("client_id") or "").strip()
    client_secret = str(app_cfg.get("client_secret") or "").strip()
    if not client_id or not client_secret:
        raise ValueError(
            f"Configure {app_key.upper()} OAuth Client ID and Client Secret in "
            "Auto Publish -> Connections & API Keys first, or connect via Postiz."
        )

    _cleanup_expired_oauth_states()
    state = secrets.token_urlsafe(24)
    verifier, challenge = _pkce_pair()
    origin = (cfg.get("public_base_url") or base_origin).rstrip("/")
    redirect_uri = f"{origin}/api/publish/oauth/{plat}/callback"

    _OAUTH_PENDING[state] = {
        "platform": plat,
        "app_key": app_key,
        "client_id": client_id,
        "client_secret": client_secret,
        "code_verifier": verifier,
        "redirect_uri": redirect_uri,
        "return_url": return_url,
        "created_at": time.time(),
    }

    if plat == "youtube":
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
            "access_type": "offline",
            "prompt": "consent",
            "state": state,
        }
        auth_url = f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"
    elif plat == "tiktok":
        params = {
            "client_key": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "user.info.basic,video.publish,video.upload",
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
        auth_url = f"https://www.tiktok.com/v2/auth/authorize/?{urlencode(params)}"
    elif plat in ("instagram", "facebook"):
        scope = (
            "instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement"
            if plat == "instagram"
            else "pages_manage_posts,pages_read_engagement,pages_show_list,publish_video"
        )
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": scope,
            "state": state,
        }
        auth_url = f"https://www.facebook.com/v21.0/dialog/oauth?{urlencode(params)}"
    elif plat == "threads":
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "threads_basic,threads_content_publish",
            "state": state,
        }
        auth_url = f"https://threads.net/oauth/authorize?{urlencode(params)}"
    elif plat == "x":
        params = {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": "tweet.read tweet.write users.read offline.access",
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
        auth_url = f"https://twitter.com/i/oauth2/authorize?{urlencode(params)}"
    else:  # linkedin
        params = {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": "openid profile w_member_social",
            "state": state,
        }
        auth_url = f"https://www.linkedin.com/oauth/v2/authorization?{urlencode(params)}"

    return {"auth_url": auth_url, "redirect_uri": redirect_uri, "state": state}


def complete_direct_oauth(
    platform: str,
    *,
    code: str,
    state: str,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
) -> Tuple[Dict[str, Any], str]:
    """Exchange OAuth code for access/refresh tokens, fetch profile identity, and persist."""
    pending = _OAUTH_PENDING.pop(state, None)
    if not pending:
        raise ValueError("Invalid or expired OAuth state parameter. Restart linking from Peakclips.")
    plat = normalize_platform_id(platform)
    if pending["platform"] != plat:
        raise ValueError("OAuth platform mismatch.")

    cid = pending["client_id"]
    csec = pending["client_secret"]
    redirect_uri = pending["redirect_uri"]
    verifier = pending["code_verifier"]

    with httpx.Client(timeout=25.0, transport=transport) as client:
        if plat == "youtube":
            tok_resp = client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": cid,
                    "client_secret": csec,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
            if tok_resp.status_code >= 400:
                raise RuntimeError(f"Google token exchange failed: {tok_resp.text[:250]}")
            tok = tok_resp.json()
            access_token = str(tok.get("access_token") or "")
            ch_resp = client.get(
                "https://www.googleapis.com/youtube/v3/channels",
                params={"part": "snippet", "mine": "true"},
                headers={"Authorization": f"Bearer {access_token}"},
            )
            ch_items = (ch_resp.json().get("items") or []) if ch_resp.status_code == 200 else []
            ch = ch_items[0] if ch_items else {}
            snippet = ch.get("snippet") or {}
            ext_id = str(ch.get("id") or "youtube_channel")
            account_name = str(snippet.get("title") or "YouTube Channel")
            handle = str(snippet.get("customUrl") or account_name)
            avatar = str(((snippet.get("thumbnails") or {}).get("default") or {}).get("url") or "")
        elif plat == "tiktok":
            tok_resp = client.post(
                "https://open.tiktokapis.com/v2/oauth/token/",
                data={
                    "client_key": cid,
                    "client_secret": csec,
                    "code": code,
                    "grant_type": "authorization_code",
                    "redirect_uri": redirect_uri,
                    "code_verifier": verifier,
                },
            )
            if tok_resp.status_code >= 400:
                raise RuntimeError(f"TikTok token exchange failed: {tok_resp.text[:250]}")
            tok = tok_resp.json()
            access_token = str(tok.get("access_token") or "")
            ext_id = str(tok.get("open_id") or "tiktok_user")
            account_name = f"TikTok ({ext_id[:8]})"
            handle = ext_id
            avatar = ""
            u_resp = client.get(
                "https://open.tiktokapis.com/v2/user/info/",
                params={"fields": "open_id,display_name,avatar_url"},
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if u_resp.status_code == 200:
                user_data = (u_resp.json().get("data") or {}).get("user") or {}
                account_name = str(user_data.get("display_name") or account_name)
                avatar = str(user_data.get("avatar_url") or "")
        elif plat in ("instagram", "facebook", "threads"):
            tok_url = (
                "https://graph.threads.net/oauth/access_token"
                if plat == "threads"
                else "https://graph.facebook.com/v21.0/oauth/access_token"
            )
            tok_resp = client.get(
                tok_url,
                params={
                    "client_id": cid,
                    "client_secret": csec,
                    "redirect_uri": redirect_uri,
                    "code": code,
                },
            )
            if tok_resp.status_code >= 400:
                raise RuntimeError(f"Meta token exchange failed: {tok_resp.text[:250]}")
            tok = tok_resp.json()
            access_token = str(tok.get("access_token") or "")
            ext_id = str(tok.get("user_id") or f"{plat}_account")
            account_name = f"{plat.title()} Account"
            handle = ext_id
            avatar = ""
        elif plat == "x":
            basic = base64.b64encode(f"{cid}:{csec}".encode("utf-8")).decode("ascii")
            tok_resp = client.post(
                "https://api.twitter.com/2/oauth2/token",
                headers={"Authorization": f"Basic {basic}"},
                data={
                    "code": code,
                    "grant_type": "authorization_code",
                    "redirect_uri": redirect_uri,
                    "code_verifier": verifier,
                },
            )
            if tok_resp.status_code >= 400:
                raise RuntimeError(f"X token exchange failed: {tok_resp.text[:250]}")
            tok = tok_resp.json()
            access_token = str(tok.get("access_token") or "")
            me_resp = client.get(
                "https://api.twitter.com/2/users/me",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            me = (me_resp.json().get("data") or {}) if me_resp.status_code == 200 else {}
            ext_id = str(me.get("id") or "x_user")
            handle = f"@{me.get('username')}" if me.get("username") else "x_user"
            account_name = str(me.get("name") or handle)
            avatar = ""
        else:  # linkedin
            tok_resp = client.post(
                "https://www.linkedin.com/oauth/v2/accessToken",
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": redirect_uri,
                    "client_id": cid,
                    "client_secret": csec,
                },
            )
            if tok_resp.status_code >= 400:
                raise RuntimeError(f"LinkedIn token exchange failed: {tok_resp.text[:250]}")
            tok = tok_resp.json()
            access_token = str(tok.get("access_token") or "")
            ext_id = "linkedin_member"
            account_name = "LinkedIn Profile"
            handle = "linkedin"
            avatar = ""
            u_resp = client.get(
                "https://api.linkedin.com/v2/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if u_resp.status_code == 200:
                u = u_resp.json()
                ext_id = str(u.get("sub") or ext_id)
                account_name = str(u.get("name") or account_name)
                avatar = str(u.get("picture") or "")

    expires_in = int(tok.get("expires_in") or 3600)
    expires_at = datetime.fromtimestamp(time.time() + expires_in, tz=timezone.utc).isoformat()
    conn_id = f"direct_{plat}_{re.sub(r'[^a-zA-Z0-9_]', '_', ext_id)}"
    saved = peakclips_db.upsert_social_connection(
        {
            "id": conn_id,
            "engine": "direct",
            "platform": plat,
            "account_name": account_name,
            "handle": handle,
            "avatar_url": avatar,
            "external_id": ext_id,
            "status": "connected",
            "credentials": {
                "access_token": tok.get("access_token") or "",
                "refresh_token": tok.get("refresh_token") or "",
                "token_type": tok.get("token_type") or "Bearer",
                "scope": tok.get("scope") or "",
                "client_id": cid,
                "client_secret": csec,
            },
            "meta": {"method": "oauth2_pkce"},
            "expires_at": expires_at,
        },
        connection_id=conn_id,
        db_path=db_path,
    )
    return saved, str(pending.get("return_url") or "/#app?tab=publish")


def _refresh_youtube_token(conn: Dict[str, Any], *, db_path: Optional[str], transport: Optional[httpx.BaseTransport]) -> str:
    creds = dict(conn.get("credentials") or {})
    refresh_token = str(creds.get("refresh_token") or "").strip()
    cid = str(creds.get("client_id") or "").strip()
    csec = str(creds.get("client_secret") or "").strip()
    if not refresh_token or not cid or not csec:
        return str(creds.get("access_token") or "")
    expires_at = str(conn.get("expires_at") or "")
    if expires_at:
        try:
            exp_dt = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
            if exp_dt.timestamp() > time.time() + 120:
                return str(creds.get("access_token") or "")
        except Exception:
            pass
    with httpx.Client(timeout=20.0, transport=transport) as client:
        resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": cid,
                "client_secret": csec,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
        )
    if resp.status_code >= 400:
        return str(creds.get("access_token") or "")
    data = resp.json()
    new_tok = str(data.get("access_token") or creds.get("access_token") or "")
    creds["access_token"] = new_tok
    new_exp = datetime.fromtimestamp(time.time() + int(data.get("expires_in") or 3600), tz=timezone.utc).isoformat()
    peakclips_db.upsert_social_connection(
        {**conn, "credentials": creds, "expires_at": new_exp},
        connection_id=conn["id"],
        db_path=db_path,
    )
    return new_tok


def publish_direct_to_connection(
    conn: Dict[str, Any],
    *,
    video_path: Optional[str],
    title: str,
    caption: str,
    tags: Sequence[str],
    public_video_url: Optional[str] = None,
    meta: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
) -> Dict[str, Any]:
    """Execute a publish operation directly through a Peakclips native connection."""
    plat = normalize_platform_id(str(conn.get("platform") or ""))
    creds = dict(conn.get("credentials") or {})

    if plat == "discord":
        webhook_url = str(creds.get("webhook_url") or "").strip()
        if not webhook_url:
            raise RuntimeError("Discord connection has no webhook_url.")
        content = caption[:1900]
        with httpx.Client(timeout=90.0, transport=transport) as client:
            if video_path and Path(video_path).is_file() and Path(video_path).stat().st_size <= 24 * 1024 * 1024:
                p = Path(video_path)
                with open(p, "rb") as fh:
                    resp = client.post(
                        webhook_url,
                        params={"wait": "true"},
                        data={"payload_json": json.dumps({"content": content, "username": "Peakclips"})},
                        files={"files[0]": (p.name, fh.read(), "video/mp4")},
                    )
            else:
                suffix = f"\n{public_video_url}" if public_video_url else ""
                resp = client.post(
                    webhook_url,
                    params={"wait": "true"},
                    json={"content": f"{content}{suffix}"[:2000], "username": "Peakclips"},
                )
        if resp.status_code >= 400:
            raise RuntimeError(f"Discord publish failed ({resp.status_code}): {resp.text[:250]}")
        data = resp.json() if resp.text.strip() else {}
        return {"platform": "discord", "remote_id": str(data.get("id") or ""), "response": data}

    if plat == "telegram":
        bot_token = str(creds.get("bot_token") or "").strip()
        chat_id = str(creds.get("chat_id") or "").strip()
        if not bot_token or not chat_id:
            raise RuntimeError("Telegram connection missing bot_token or chat_id.")
        with httpx.Client(timeout=120.0, transport=transport) as client:
            if video_path and Path(video_path).is_file() and Path(video_path).stat().st_size <= 49 * 1024 * 1024:
                p = Path(video_path)
                with open(p, "rb") as fh:
                    resp = client.post(
                        f"https://api.telegram.org/bot{bot_token}/sendVideo",
                        data={
                            "chat_id": chat_id,
                            "caption": caption[:1000],
                            "supports_streaming": "true",
                        },
                        files={"video": (p.name, fh.read(), "video/mp4")},
                    )
            else:
                text = f"{caption[:3800]}\n{public_video_url or ''}".strip()
                resp = client.post(
                    f"https://api.telegram.org/bot{bot_token}/sendMessage",
                    json={"chat_id": chat_id, "text": text},
                )
        if resp.status_code >= 400 or (resp.text.strip() and not resp.json().get("ok", True)):
            raise RuntimeError(f"Telegram publish failed: {resp.text[:250]}")
        res = resp.json().get("result") or {}
        return {"platform": "telegram", "remote_id": str(res.get("message_id") or ""), "response": res}

    if plat == "bluesky":
        identifier = str(creds.get("identifier") or "").strip()
        app_password = str(creds.get("app_password") or "").strip()
        pds_url = str(creds.get("pds_url") or "https://bsky.social").rstrip("/")
        if not identifier or not app_password:
            raise RuntimeError("Bluesky connection missing App Password credentials.")
        text = caption[:300]
        with httpx.Client(timeout=120.0, transport=transport) as client:
            sess_resp = client.post(
                f"{pds_url}/xrpc/com.atproto.server.createSession",
                json={"identifier": identifier, "password": app_password},
            )
            if sess_resp.status_code >= 400:
                raise RuntimeError(f"Bluesky session error: {sess_resp.text[:250]}")
            sess = sess_resp.json()
            jwt = str(sess.get("accessJwt") or "")
            did = str(sess.get("did") or creds.get("did") or "")

            embed = None
            if video_path and Path(video_path).is_file() and Path(video_path).stat().st_size <= 50 * 1024 * 1024:
                with open(video_path, "rb") as fh:
                    blob_resp = client.post(
                        f"{pds_url}/xrpc/com.atproto.repo.uploadBlob",
                        headers={"Authorization": f"Bearer {jwt}", "Content-Type": "video/mp4"},
                        content=fh.read(),
                    )
                if blob_resp.status_code < 400 and isinstance(blob_resp.json().get("blob"), dict):
                    embed = {
                        "$type": "app.bsky.embed.video",
                        "video": blob_resp.json()["blob"],
                        "aspectRatio": {"width": 9, "height": 16},
                    }

            record: Dict[str, Any] = {
                "$type": "app.bsky.feed.post",
                "text": text,
                "createdAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            }
            facets = _parse_bluesky_facets(text)
            if facets:
                record["facets"] = facets
            if embed:
                record["embed"] = embed

            post_resp = client.post(
                f"{pds_url}/xrpc/com.atproto.repo.createRecord",
                headers={"Authorization": f"Bearer {jwt}"},
                json={"repo": did, "collection": "app.bsky.feed.post", "record": record},
            )
        if post_resp.status_code >= 400:
            raise RuntimeError(f"Bluesky createRecord failed ({post_resp.status_code}): {post_resp.text[:250]}")
        pdata = post_resp.json()
        return {"platform": "bluesky", "remote_id": str(pdata.get("uri") or ""), "response": pdata}

    if plat == "webhook":
        target_url = str(creds.get("target_url") or "").strip()
        secret = str(creds.get("secret") or "").strip()
        body = {
            "event": "peakclips.clip.publish",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "title": title,
            "caption": caption,
            "tags": list(tags),
            "video_url": public_video_url,
            "video_filename": Path(video_path).name if video_path else None,
            "meta": meta or {},
        }
        raw_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers = {"Content-Type": "application/json", "X-Peakclips-Event": "clip.publish"}
        if secret:
            sig = hmac.new(secret.encode("utf-8"), raw_bytes, hashlib.sha256).hexdigest()
            headers["X-Peakclips-Signature"] = f"sha256={sig}"
        with httpx.Client(timeout=20.0, transport=transport) as client:
            resp = client.post(target_url, headers=headers, content=raw_bytes)
        if resp.status_code >= 400:
            raise RuntimeError(f"Webhook returned HTTP {resp.status_code}: {resp.text[:200]}")
        return {"platform": "webhook", "remote_id": str(resp.status_code), "response": {"status": resp.status_code}}

    if plat == "youtube":
        if not video_path or not Path(video_path).is_file():
            raise FileNotFoundError("YouTube direct upload requires the rendered MP4 clip file on disk.")
        token = _refresh_youtube_token(conn, db_path=db_path, transport=transport)
        if not token:
            raise RuntimeError("Missing YouTube OAuth access token. Re-link YouTube.")
        p = Path(video_path)
        size = p.stat().st_size
        metadata_body = {
            "snippet": {
                "title": social_platforms.youtube_title(title or "Peakclips Short"),
                "description": caption[:4800],
                "tags": [str(t).lstrip("#")[:35] for t in list(tags)[:12] if str(t).strip()],
                "categoryId": "22",
            },
            "status": {
                "privacyStatus": str((meta or {}).get("youtube_privacy") or "public"),
                "selfDeclaredMadeForKids": False,
            },
        }
        with httpx.Client(timeout=300.0, transport=transport) as client:
            init_resp = client.post(
                "https://www.googleapis.com/upload/youtube/v3/videos",
                params={"uploadType": "resumable", "part": "snippet,status"},
                headers={
                    "Authorization": f"Bearer {token}",
                    "X-Upload-Content-Length": str(size),
                    "X-Upload-Content-Type": "video/mp4",
                },
                json=metadata_body,
            )
            if init_resp.status_code >= 400:
                raise RuntimeError(f"YouTube upload init failed ({init_resp.status_code}): {init_resp.text[:300]}")
            upload_url = init_resp.headers.get("Location") or init_resp.headers.get("location")
            if not upload_url:
                raise RuntimeError("YouTube upload did not return resumable Location header.")
            with open(p, "rb") as fh:
                up_resp = client.put(
                    upload_url,
                    headers={"Content-Type": "video/mp4", "Content-Length": str(size)},
                    content=fh.read(),
                )
        if up_resp.status_code >= 400:
            raise RuntimeError(f"YouTube video upload failed ({up_resp.status_code}): {up_resp.text[:300]}")
        vid = str(up_resp.json().get("id") or "")
        return {
            "platform": "youtube",
            "remote_id": vid,
            "post_url": f"https://www.youtube.com/shorts/{vid}" if vid else "",
            "response": up_resp.json(),
        }

    if plat == "tiktok":
        if not video_path or not Path(video_path).is_file():
            raise FileNotFoundError("TikTok direct upload requires rendered MP4 file.")
        token = str(creds.get("access_token") or "").strip()
        p = Path(video_path)
        size = p.stat().st_size
        init_payload = {
            "post_info": {
                "title": (title or caption)[:150],
                "privacy_level": str((meta or {}).get("tiktok_privacy") or "PUBLIC_TO_EVERYONE"),
                "disable_duet": False,
                "disable_comment": False,
                "disable_stitch": False,
            },
            "source_info": {
                "source": "FILE_UPLOAD",
                "video_size": size,
                "chunk_size": size,
                "total_chunk_count": 1,
            },
        }
        with httpx.Client(timeout=240.0, transport=transport) as client:
            init_resp = client.post(
                "https://open.tiktokapis.com/v2/post/publish/video/init/",
                headers={"Authorization": f"Bearer {token}"},
                json=init_payload,
            )
            if init_resp.status_code >= 400:
                raise RuntimeError(f"TikTok upload init failed ({init_resp.status_code}): {init_resp.text[:250]}")
            data = init_resp.json().get("data") or {}
            upload_url = str(data.get("upload_url") or "")
            publish_id = str(data.get("publish_id") or "")
            if not upload_url:
                raise RuntimeError(f"TikTok did not return upload_url: {init_resp.text[:250]}")
            with open(p, "rb") as fh:
                put_resp = client.put(
                    upload_url,
                    headers={
                        "Content-Type": "video/mp4",
                        "Content-Range": f"bytes 0-{size - 1}/{size}",
                    },
                    content=fh.read(),
                )
        if put_resp.status_code >= 400:
            raise RuntimeError(f"TikTok upload bytes failed ({put_resp.status_code}): {put_resp.text[:250]}")
        return {"platform": "tiktok", "remote_id": publish_id, "response": data}

    if plat == "x":
        token = str(creds.get("access_token") or "").strip()
        if not token:
            raise RuntimeError("Missing X OAuth2 access token.")
        text = caption[:280]
        if public_video_url and len(text) + len(public_video_url) + 2 <= 280:
            text = f"{text}\n{public_video_url}"
        with httpx.Client(timeout=25.0, transport=transport) as client:
            resp = client.post(
                "https://api.twitter.com/2/tweets",
                headers={"Authorization": f"Bearer {token}"},
                json={"text": text},
            )
        if resp.status_code >= 400:
            raise RuntimeError(f"X publish failed ({resp.status_code}): {resp.text[:250]}")
        tid = str((resp.json().get("data") or {}).get("id") or "")
        return {"platform": "x", "remote_id": tid, "response": resp.json()}

    raise RuntimeError(
        f"Direct standalone upload for '{plat}' requires either a public HTTPS video URL or "
        "connecting through Peakclips' Postiz Bridge (recommended for Instagram Reels / Facebook / Threads / LinkedIn)."
    )


def get_connection_guides(base_origin: str, *, db_path: Optional[str] = None) -> Dict[str, Any]:
    """Return structured setup blueprints, exact redirect URIs, and readiness flags."""
    cfg = get_publish_config(include_secrets=False, db_path=db_path)
    origin = (cfg.get("public_base_url") or base_origin).rstrip("/")
    oauth_apps = cfg.get("oauth_apps") or {}

    return {
        "origin": origin,
        "postiz": {
            "base_url": cfg["postiz_base_url"],
            "configured": cfg["postiz_configured"],
            "providers": list(POSTIZ_SUPPORTED_PROVIDERS),
            "steps": [
                "Self-host locally with `docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d` (UI on http://localhost:4007), OR sign into Postiz Cloud.",
                "In Postiz Settings -> Public API, copy your API Key and paste it into Peakclips Auto Publish -> Postiz Engine.",
                "Click Sync Channels to import existing accounts, or pick any network below to launch 1-click OAuth linking via Postiz.",
            ],
        },
        "instant_channels": [
            {
                "platform": "bluesky",
                "name": "Bluesky (ATProto)",
                "fields": ["identifier", "app_password"],
                "steps": [
                    "Open Bluesky -> Settings -> Privacy and Security -> App Passwords.",
                    "Generate an App Password (e.g. peakclips-autopublish).",
                    "Paste your Bluesky handle (user.bsky.social) and App Password below for instant video publishing.",
                ],
            },
            {
                "platform": "discord",
                "name": "Discord Channel Webhook",
                "fields": ["account_name", "webhook_url"],
                "steps": [
                    "In Discord Server Settings -> Integrations -> Webhooks -> New Webhook.",
                    "Copy the Webhook URL and paste it here to auto-post clips straight into your channel.",
                ],
            },
            {
                "platform": "telegram",
                "name": "Telegram Channel / Group Bot",
                "fields": ["account_name", "bot_token", "chat_id"],
                "steps": [
                    "Message @BotFather on Telegram (/newbot) and copy the Bot Token.",
                    "Add that bot as an Administrator in your Channel or Group, then pass @channel_username or numeric chat ID.",
                ],
            },
            {
                "platform": "webhook",
                "name": "Automation Webhook (n8n / Make / Custom)",
                "fields": ["account_name", "webhook_url", "secret"],
                "steps": [
                    "Paste any HTTP endpoint URL. Peakclips signs payloads with HMAC-SHA256 (`X-Peakclips-Signature`).",
                ],
            },
        ],
        "direct_oauth": [
            {
                "platform": "youtube",
                "app_key": "youtube",
                "name": "YouTube Shorts (Google OAuth2)",
                "configured": bool((oauth_apps.get("youtube") or {}).get("configured")),
                "redirect_uri": f"{origin}/api/publish/oauth/youtube/callback",
                "scopes": "youtube.upload, youtube.readonly",
                "steps": [
                    "Create OAuth 2.0 Web Client in Google Cloud Console with YouTube Data API v3 enabled.",
                    "Add the exact Authorized Redirect URI shown here.",
                    "Save Client ID & Client Secret in Direct OAuth Apps, then click Connect YouTube.",
                ],
            },
            {
                "platform": "tiktok",
                "app_key": "tiktok",
                "name": "TikTok (Content Posting API v2)",
                "configured": bool((oauth_apps.get("tiktok") or {}).get("configured")),
                "redirect_uri": f"{origin}/api/publish/oauth/tiktok/callback",
                "scopes": "user.info.basic, video.publish, video.upload",
                "steps": [
                    "Create an app in TikTok for Developers and enable Login Kit + Content Posting API.",
                    "Register the exact Redirect URI shown here.",
                    "Save Client Key & Secret, then click Connect TikTok.",
                ],
            },
            {
                "platform": "instagram",
                "app_key": "meta",
                "name": "Instagram Reels (Meta Graph OAuth)",
                "configured": bool((oauth_apps.get("meta") or {}).get("configured")),
                "redirect_uri": f"{origin}/api/publish/oauth/instagram/callback",
                "scopes": "instagram_basic, instagram_content_publish, pages_show_list",
                "steps": [
                    "For instant standalone linking without Meta App Review, connect Instagram through Postiz Engine above.",
                    "For direct Meta OAuth, enter your Meta App ID & Secret and register this Redirect URI.",
                ],
            },
            {
                "platform": "threads",
                "app_key": "meta",
                "name": "Threads (Meta Threads API)",
                "configured": bool((oauth_apps.get("meta") or {}).get("configured")),
                "redirect_uri": f"{origin}/api/publish/oauth/threads/callback",
                "scopes": "threads_basic, threads_content_publish",
                "steps": [
                    "Enable Threads API product inside your Meta Developer App and add this Redirect URI.",
                ],
            },
            {
                "platform": "x",
                "app_key": "x",
                "name": "X / Twitter (OAuth 2.0 PKCE)",
                "configured": bool((oauth_apps.get("x") or {}).get("configured")),
                "redirect_uri": f"{origin}/api/publish/oauth/x/callback",
                "scopes": "tweet.read, tweet.write, users.read, offline.access",
                "steps": [
                    "Enable OAuth 2.0 User Authentication in X Developer Portal (Web App) with this Redirect URI.",
                ],
            },
            {
                "platform": "linkedin",
                "app_key": "linkedin",
                "name": "LinkedIn (OAuth 2.0)",
                "configured": bool((oauth_apps.get("linkedin") or {}).get("configured")),
                "redirect_uri": f"{origin}/api/publish/oauth/linkedin/callback",
                "scopes": "openid, profile, w_member_social",
                "steps": [
                    "Enable Share on LinkedIn + Sign In with LinkedIn using OpenID Connect, then add this Redirect URI.",
                ],
            },
        ],
    }


def sync_upload_post_connections(
    *,
    profile: Optional[str] = None,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
) -> Dict[str, Any]:
    """Import active Upload-Post connected channels into local social_connections."""
    cfg = get_publish_config(include_secrets=True, db_path=db_path)
    api_key = str(cfg.get("upload_post_api_key") or "").strip()
    user_profile = str(profile or cfg.get("upload_post_user_id") or "").strip()
    if not api_key or not user_profile:
        raise ValueError("Configure both Upload-Post API Key and User Profile ID first.")

    with httpx.Client(timeout=25.0, transport=transport) as client:
        resp = client.get(
            f"https://api.upload-post.com/api/uploadposts/users/{user_profile}",
            headers={"Authorization": f"Apikey {api_key}"},
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"Upload-Post profile lookup failed ({resp.status_code}): {resp.text[:250]}")

    body = resp.json() if resp.text.strip() else {}
    raw_accounts = (
        (body.get("profile") or {}).get("social_accounts")
        if isinstance(body.get("profile"), dict)
        else None
    ) or body.get("social_accounts") or {}

    synced: List[Dict[str, Any]] = []
    if isinstance(raw_accounts, dict):
        for plat_key, info in raw_accounts.items():
            if not info or info is False:
                continue
            plat = normalize_platform_id(plat_key)
            info_dict = info if isinstance(info, dict) else {"username": str(info)}
            handle = str(
                info_dict.get("handle")
                or info_dict.get("username")
                or info_dict.get("display_name")
                or user_profile
            )
            reauth = bool(info_dict.get("reauth_required"))
            conn_id = f"upload_post_{plat}_{re.sub(r'[^a-zA-Z0-9_]', '_', user_profile)}"
            synced.append(
                peakclips_db.upsert_social_connection(
                    {
                        "id": conn_id,
                        "engine": "upload_post",
                        "platform": plat,
                        "account_name": str(info_dict.get("display_name") or handle),
                        "handle": handle,
                        "avatar_url": str(info_dict.get("social_images") or info_dict.get("avatar_url") or ""),
                        "external_id": f"{user_profile}:{plat}",
                        "status": "reauth_required" if reauth else "connected",
                        "meta": {"upload_post_profile": user_profile, "raw_platform": plat_key},
                    },
                    connection_id=conn_id,
                    db_path=db_path,
                )
            )
    return {"count": len(synced), "connections": synced}

