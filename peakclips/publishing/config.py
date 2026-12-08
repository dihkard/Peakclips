"""Publishing configuration, platform normalization, and connection setup guides."""

from __future__ import annotations

import logging
import os
import re
from typing import Any, Dict, List, Optional, Tuple

import peakclips.core.db as peakclips_db
import peakclips.core.security as security_utils
import peakclips.publishing.platforms as social_platforms

log = logging.getLogger("peakclips.social_accounts")


def _billing_mode() -> bool:
    return os.environ.get("BILLING_ENABLED", "").strip() == "1"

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


def get_publish_config(
    *,
    include_secrets: bool = False,
    db_path: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Read persisted auto-publish, Postiz, webhook, and direct OAuth app settings."""
    cfg_key = peakclips_db.scoped_ai_key("publish_config", owner_id)
    uid_key = peakclips_db.scoped_ai_key("upload_user_id", owner_id)
    if owner_id:
        raw = peakclips_db.get_ai_setting(cfg_key, {}, db_path=db_path)
        stored = dict(raw) if isinstance(raw, dict) else {}
        service_keys = {}
        upload_post_key = ""
        upload_user_id = str(peakclips_db.get_ai_setting(uid_key, "", db_path=db_path) or "").strip()
    else:
        all_settings = peakclips_db.get_all_ai_settings(db_path=db_path)
        raw = all_settings.get("publish_config")
        stored = dict(raw) if isinstance(raw, dict) else {}

        service_keys = all_settings.get("service_keys") if isinstance(all_settings.get("service_keys"), dict) else {}
        upload_post_key = _clean_secret(service_keys.get("upload_post")) or _clean_secret(os.environ.get("UPLOAD_POST_API_KEY"))
        upload_user_id = str(all_settings.get("upload_user_id") or "").strip()

    postiz_url = normalize_postiz_base_url(
        stored.get("postiz_base_url") or ("" if owner_id else os.environ.get("POSTIZ_API_URL"))
    )
    postiz_key = _clean_secret(stored.get("postiz_api_key")) or (
        "" if owner_id else _clean_secret(os.environ.get("POSTIZ_API_KEY"))
    )
    webhook_url = str(
        stored.get("webhook_url") or ("" if owner_id else (os.environ.get("PEAKCLIPS_PUBLISH_WEBHOOK_URL") or ""))
    ).strip()
    webhook_secret = _clean_secret(stored.get("webhook_secret")) or (
        "" if owner_id else _clean_secret(os.environ.get("PEAKCLIPS_PUBLISH_WEBHOOK_SECRET"))
    )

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


def save_publish_config(
    patch: Dict[str, Any],
    *,
    db_path: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Update publish config in SQLite while preserving existing secrets unless explicitly changed."""
    cfg_key = peakclips_db.scoped_ai_key("publish_config", owner_id)
    if owner_id:
        raw = peakclips_db.get_ai_setting(cfg_key, {}, db_path=db_path)
        current = dict(raw) if isinstance(raw, dict) else {}
    else:
        all_settings = peakclips_db.get_all_ai_settings(db_path=db_path)
        current = dict(all_settings.get("publish_config") or {})

    if patch.get("postiz_base_url") is not None:
        raw_p = str(patch.get("postiz_base_url") or "").strip()
        if raw_p:
            norm_p = normalize_postiz_base_url(raw_p)
            security_utils.validate_outbound_url(
                norm_p,
                allow_localhost=not _billing_mode(),
                allow_hosts=("postiz",),
                verify_dns=False,
            )
            current["postiz_base_url"] = norm_p
        else:
            current["postiz_base_url"] = normalize_postiz_base_url("")
    if patch.get("default_engine") is not None:
        eng = str(patch["default_engine"]).strip().lower()
        if eng in ("auto", "postiz", "direct", "upload_post"):
            current["default_engine"] = eng
    if patch.get("public_base_url") is not None:
        pub_u = str(patch["public_base_url"] or "").strip().rstrip("/")
        if pub_u:
            security_utils.validate_outbound_url(
                pub_u,
                allow_localhost=not _billing_mode(),
                verify_dns=False,
            )
        current["public_base_url"] = pub_u
    if patch.get("webhook_url") is not None:
        wh_u = str(patch["webhook_url"] or "").strip()
        if wh_u:
            security_utils.validate_outbound_url(
                wh_u,
                allow_localhost=not _billing_mode(),
                verify_dns=False,
            )
        current["webhook_url"] = wh_u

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

    if "upload_post_api_key" in patch and patch["upload_post_api_key"] is not None:
        up_key = _clean_secret(patch["upload_post_api_key"])
        if up_key and "••••" not in up_key and not owner_id:
            s_keys = dict(peakclips_db.get_ai_setting("service_keys", {}, db_path=db_path) or {})
            s_keys["upload_post"] = up_key
            peakclips_db.set_ai_setting("service_keys", s_keys, db_path=db_path)
    if "upload_post" in clear_fields and not owner_id:
        s_keys = dict(peakclips_db.get_ai_setting("service_keys", {}, db_path=db_path) or {})
        s_keys.pop("upload_post", None)
        peakclips_db.set_ai_setting("service_keys", s_keys, db_path=db_path)
    if patch.get("upload_post_user_id") is not None:
        uid_key = peakclips_db.scoped_ai_key("upload_user_id", owner_id)
        peakclips_db.set_ai_setting(uid_key, str(patch["upload_post_user_id"]).strip(), db_path=db_path)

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

    peakclips_db.set_ai_setting(cfg_key, current, db_path=db_path)
    return get_publish_config(include_secrets=False, db_path=db_path, owner_id=owner_id)


def get_connection_guides(
    base_origin: str,
    *,
    db_path: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Return structured setup blueprints, exact redirect URIs, and readiness flags."""
    cfg = get_publish_config(include_secrets=False, db_path=db_path, owner_id=owner_id)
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

