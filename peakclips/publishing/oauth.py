"""Direct OAuth2 + PKCE connection lifecycle and Upload-Post bridge sync."""

from __future__ import annotations

import base64
import hashlib
import logging
import re
import secrets
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

import httpx

import peakclips.core.db as peakclips_db
import peakclips.publishing.platforms as social_platforms
from peakclips.publishing.config import (
    DEFAULT_OAUTH_TTL_SECONDS,
    DIRECT_OAUTH_PLATFORMS,
    _clean_secret,
    get_publish_config,
    normalize_platform_id,
)

log = logging.getLogger("peakclips.social_accounts")

_OAUTH_PENDING: Dict[str, Dict[str, Any]] = {}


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
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Build authorization URL & SQLite-persisted PKCE state for Peakclips native direct OAuth."""
    plat = normalize_platform_id(platform)
    if plat not in DIRECT_OAUTH_PLATFORMS:
        raise ValueError(f"Platform '{plat}' does not support direct OAuth.")

    cfg = get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)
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
    peakclips_db.cleanup_expired_oauth_states(db_path=db_path)
    state = secrets.token_urlsafe(24)
    verifier, challenge = _pkce_pair()
    origin = (cfg.get("public_base_url") or base_origin).rstrip("/")
    redirect_uri = f"{origin}/api/publish/oauth/{plat}/callback"

    state_payload = {
        "platform": plat,
        "app_key": app_key,
        "client_id": client_id,
        "client_secret": client_secret,
        "code_verifier": verifier,
        "redirect_uri": redirect_uri,
        "return_url": return_url,
        "owner_id": str(owner_id or ""),
        "created_at": time.time(),
    }
    _OAUTH_PENDING[state] = state_payload
    peakclips_db.save_oauth_state(
        state,
        plat,
        state_payload,
        owner_id=str(owner_id or ""),
        ttl_seconds=DEFAULT_OAUTH_TTL_SECONDS,
        db_path=db_path,
    )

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
    expected_owner_id: Optional[str] = None,
) -> Tuple[Dict[str, Any], str]:
    """Exchange OAuth code for access/refresh tokens, fetch profile identity, and persist."""
    plat = normalize_platform_id(platform)
    pending = _OAUTH_PENDING.pop(state, None)
    db_pending = peakclips_db.consume_oauth_state(state, platform=plat, db_path=db_path)
    if pending is None:
        pending = db_pending
    if not pending:
        raise ValueError("Invalid or expired OAuth state parameter. Restart linking from Peakclips.")
    if pending["platform"] != plat:
        raise ValueError("OAuth platform mismatch.")
    state_owner = str(pending.get("owner_id") or "").strip()
    if expected_owner_id and state_owner and expected_owner_id != state_owner:
        raise ValueError("OAuth session belongs to a different account.")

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
    owner_prefix = f"{state_owner[:8]}_" if state_owner else ""
    conn_id = f"direct_{plat}_{owner_prefix}{re.sub(r'[^a-zA-Z0-9_]', '_', ext_id)}"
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
    peakclips_db.set_record_owner("social_connections", saved["id"], state_owner, db_path=db_path)
    return saved, str(pending.get("return_url") or "/#app?tab=publish")


def sync_upload_post_connections(
    *,
    profile: Optional[str] = None,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Import active Upload-Post connected channels into local social_connections."""
    cfg = get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)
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
            owner_prefix = f"{owner_id[:8]}_" if owner_id else ""
            conn_id = f"upload_post_{plat}_{owner_prefix}{re.sub(r'[^a-zA-Z0-9_]', '_', user_profile)}"
            row = peakclips_db.upsert_social_connection(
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
            peakclips_db.set_record_owner("social_connections", row["id"], owner_id, db_path=db_path)
            synced.append(row)
    return {"count": len(synced), "connections": synced}


def test_upload_post_connection(
    *,
    api_key: Optional[str] = None,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Validate an Upload-Post API key and return available profiles & connected socials."""
    cfg = get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)
    key = _clean_secret(api_key) or str(cfg.get("upload_post_api_key") or "").strip()
    if not key:
        raise ValueError("Upload-Post API key is missing. Paste your API key first.")

    with httpx.Client(timeout=20.0, transport=transport) as client:
        resp = client.get(
            "https://api.upload-post.com/api/uploadposts/users",
            headers={"Authorization": f"Apikey {key}"},
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"Upload-Post API error ({resp.status_code}): {resp.text[:240]}")

    body = resp.json() if resp.text.strip() else {}
    raw_profiles = body.get("profiles") if isinstance(body, dict) else body
    profiles: List[Dict[str, Any]] = []
    if isinstance(raw_profiles, list):
        for p in raw_profiles:
            if not isinstance(p, dict) or not p.get("username"):
                continue
            socials = p.get("social_accounts") or {}
            connected = [k for k, v in socials.items() if v] if isinstance(socials, dict) else []
            profiles.append({"username": str(p["username"]), "connected": connected})
    return {
        "ok": True,
        "profiles": profiles,
        "active_profile": str(cfg.get("upload_post_user_id") or (profiles[0]["username"] if profiles else "default")),
    }


def get_upload_post_connect_url(
    *,
    profile: Optional[str] = None,
    return_url: str = "/#app?tab=publish",
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Ensure the Upload-Post profile exists and generate a 1-click social linking URL."""
    cfg = get_publish_config(include_secrets=True, db_path=db_path, owner_id=owner_id)
    key = str(cfg.get("upload_post_api_key") or "").strip()
    user_profile = str(profile or cfg.get("upload_post_user_id") or "default").strip() or "default"
    if not key:
        raise ValueError("Save your Upload-Post API Key first before connecting accounts.")

    headers = {"Authorization": f"Apikey {key}", "Content-Type": "application/json"}
    with httpx.Client(timeout=20.0, transport=transport) as client:
        create_resp = client.post(
            "https://api.upload-post.com/api/uploadposts/users",
            headers=headers,
            json={"username": user_profile},
        )
        if create_resp.status_code not in (200, 201, 409) and create_resp.status_code >= 400:
            err_l = create_resp.text.lower()
            if "exist" not in err_l and "already" not in err_l:
                log.warning("Upload-Post profile pre-create returned %s: %s", create_resp.status_code, create_resp.text[:200])

        origin = str(cfg.get("public_base_url") or "").strip().rstrip("/")
        jwt_payload: Dict[str, Any] = {
            "username": user_profile,
            "connect_title": "Connect Your Social Accounts to Peakclips",
            "connect_description": "Link YouTube, TikTok, Instagram, Facebook, Threads, LinkedIn, or Bluesky in one step.",
            "platforms": list(social_platforms.PLATFORMS),
            "showCalendar": True,
        }
        if origin:
            jwt_payload["redirect_url"] = f"{origin}{return_url}"
            jwt_payload["redirectButtonText"] = "Back to Peakclips"

        jwt_resp = client.post(
            "https://api.upload-post.com/api/uploadposts/users/generate-jwt",
            headers=headers,
            json=jwt_payload,
        )

    if jwt_resp.status_code < 400:
        data = jwt_resp.json() if jwt_resp.text.strip() else {}
        url = str(data.get("access_url") or data.get("url") or "").strip()
        if url:
            return {"url": url, "profile": user_profile, "fallback": False}

    return {
        "url": "https://app.upload-post.com/manage-profiles",
        "profile": user_profile,
        "fallback": True,
        "note": "Opened Upload-Post Manage Profiles dashboard directly; link your channels there, then click Sync Upload-Post.",
    }

