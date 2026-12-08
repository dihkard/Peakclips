"""Instant webhook/token channels, OAuth token refresh, and direct publishing adapters."""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence
from urllib.parse import urlencode, urlparse

import httpx

import peakclips.core.db as peakclips_db
from peakclips.core.security import validate_outbound_url
import peakclips.core.ssrf as ssrf_guard
import peakclips.publishing.platforms as social_platforms
from peakclips.publishing.config import (
    INSTANT_PLATFORMS,
    _clean_secret,
    get_publish_config,
    normalize_platform_id,
)

log = logging.getLogger("peakclips.social_accounts")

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
    owner_id: Optional[str] = None,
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
    allow_localhost = os.environ.get("BILLING_ENABLED", "").strip() != "1"
    owner_suffix = f"_{owner_id[:8]}" if owner_id else ""
    custom_id = str(payload.get("id") or "").strip()
    if custom_id and owner_id:
        existing_row = peakclips_db.get_social_connection(custom_id, include_secrets=False, db_path=db_path)
        if existing_row:
            existing_owner = peakclips_db.get_record_owner("social_connections", custom_id, db_path=db_path)
            if existing_owner != owner_id:
                raise PermissionError("Connection not found")

    if platform == "bluesky":
        identifier = str(payload.get("identifier") or payload.get("handle") or "").strip().lstrip("@")
        app_password = _clean_secret(payload.get("app_password") or payload.get("password"))
        pds_url = (str(payload.get("pds_url") or "https://bsky.social").strip()).rstrip("/")
        if not identifier or not app_password:
            raise ValueError("Bluesky requires both handle/identifier and an App Password.")
        validate_outbound_url(
            pds_url,
            allow_localhost=allow_localhost,
            verify_dns=(transport is None and verify),
        )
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
        conn_id = str(payload.get("id") or f"direct_bluesky{owner_suffix}_{re.sub(r'[^a-zA-Z0-9_]', '_', resolved_handle)}")
        saved = peakclips_db.upsert_social_connection(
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
        peakclips_db.set_record_owner("social_connections", saved["id"], owner_id, db_path=db_path)
        return saved

    if platform == "discord":
        webhook_url = str(payload.get("webhook_url") or "").strip()
        validate_outbound_url(
            webhook_url,
            allow_localhost=False,
            verify_dns=(transport is None and verify),
        )
        parsed_dc = urlparse(webhook_url)
        dc_host = (parsed_dc.hostname or "").lower()
        if parsed_dc.scheme.lower() != "https" or dc_host not in (
            "discord.com",
            "discordapp.com",
            "ptb.discord.com",
            "canary.discord.com",
        ) or not parsed_dc.path.startswith("/api/webhooks/"):
            raise ValueError("Enter a valid https://discord.com/api/webhooks/... Webhook URL.")
        hook_name = account_name or "Discord Webhook"
        hook_id = ""
        if verify:
            with httpx.Client(timeout=15.0, transport=transport) as client:
                resp = client.get(webhook_url)
            if resp.status_code >= 400:
                raise RuntimeError(f"Discord Webhook check failed ({resp.status_code}): {resp.text[:200]}")
            info = resp.json()
            hook_name = account_name or str(info.get("name") or "Discord Channel")
            hook_id = str(info.get("id") or "")
        conn_id = str(payload.get("id") or f"direct_discord{owner_suffix}_{hook_id or secrets.token_hex(4)}")
        saved = peakclips_db.upsert_social_connection(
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
        peakclips_db.set_record_owner("social_connections", saved["id"], owner_id, db_path=db_path)
        return saved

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
        conn_id = str(payload.get("id") or f"direct_telegram{owner_suffix}_{re.sub(r'[^a-zA-Z0-9_]', '_', chat_id)}")
        saved = peakclips_db.upsert_social_connection(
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
        peakclips_db.set_record_owner("social_connections", saved["id"], owner_id, db_path=db_path)
        return saved

    # Custom Webhook (n8n / Make / custom HTTP receiver)
    target_url = str(payload.get("webhook_url") or payload.get("target_url") or "").strip()
    validate_outbound_url(
        target_url,
        allow_localhost=allow_localhost,
        verify_dns=False,
    )
    secret = _clean_secret(payload.get("secret"))
    conn_id = str(payload.get("id") or f"direct_webhook{owner_suffix}_{secrets.token_hex(4)}")
    saved = peakclips_db.upsert_social_connection(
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
    peakclips_db.set_record_owner("social_connections", saved["id"], owner_id, db_path=db_path)
    return saved


def refresh_oauth_token(
    conn: Dict[str, Any],
    *,
    db_path: Optional[str] = None,
    transport: Optional[httpx.BaseTransport] = None,
) -> str:
    """Refresh expired OAuth2 access tokens across YouTube, TikTok, X, and LinkedIn."""
    import base64

    plat = normalize_platform_id(str(conn.get("platform") or ""))
    creds = dict(conn.get("credentials") or {})
    if not creds.get("refresh_token") and conn.get("id"):
        full_conn = peakclips_db.get_social_connection(
            str(conn["id"]), include_secrets=True, db_path=db_path
        )
        if full_conn and isinstance(full_conn.get("credentials"), dict):
            creds = {**full_conn["credentials"], **creds}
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

    headers: Dict[str, str] = {}
    if plat == "youtube":
        token_url = "https://oauth2.googleapis.com/token"
        form = {
            "client_id": cid,
            "client_secret": csec,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
    elif plat == "tiktok":
        token_url = "https://open.tiktokapis.com/v2/oauth/token/"
        form = {
            "client_key": cid,
            "client_secret": csec,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
    elif plat == "x":
        token_url = "https://api.twitter.com/2/oauth2/token"
        basic = base64.b64encode(f"{cid}:{csec}".encode("utf-8")).decode("ascii")
        headers["Authorization"] = f"Basic {basic}"
        form = {
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
            "client_id": cid,
        }
    elif plat == "linkedin":
        token_url = "https://www.linkedin.com/oauth/v2/accessToken"
        form = {
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
            "client_id": cid,
            "client_secret": csec,
        }
    else:
        return str(creds.get("access_token") or "")

    with httpx.Client(timeout=20.0, transport=transport) as client:
        resp = client.post(token_url, headers=headers, data=form)
    if resp.status_code >= 400:
        return str(creds.get("access_token") or "")
    data = resp.json()
    new_tok = str(data.get("access_token") or creds.get("access_token") or "")
    if not new_tok:
        return str(creds.get("access_token") or "")
    creds["access_token"] = new_tok
    if data.get("refresh_token"):
        creds["refresh_token"] = str(data["refresh_token"])
    new_exp = datetime.fromtimestamp(
        time.time() + int(data.get("expires_in") or 3600),
        tz=timezone.utc,
    ).isoformat()
    peakclips_db.upsert_social_connection(
        {**conn, "credentials": creds, "expires_at": new_exp},
        connection_id=conn["id"],
        db_path=db_path,
    )
    return new_tok


_refresh_youtube_token = refresh_oauth_token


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
        billing_mode = os.environ.get("BILLING_ENABLED", "").strip() == "1"
        validate_outbound_url(
            pds_url,
            allow_localhost=not billing_mode,
            verify_dns=(transport is None and billing_mode),
        )
        text = caption[:300]
        ctx = ssrf_guard.guarded() if (transport is None and billing_mode) else contextlib.nullcontext()
        with ctx:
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
        billing_mode = os.environ.get("BILLING_ENABLED", "").strip() == "1"
        validate_outbound_url(
            target_url,
            allow_localhost=not billing_mode,
            verify_dns=(transport is None and billing_mode),
        )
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
        ctx = ssrf_guard.guarded() if (transport is None and billing_mode) else contextlib.nullcontext()
        with ctx:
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
        token = refresh_oauth_token(conn, db_path=db_path, transport=transport)
        if not token:
            raise RuntimeError("Missing TikTok OAuth2 access token.")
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
        token = refresh_oauth_token(conn, db_path=db_path, transport=transport)
        if not token:
            raise RuntimeError("Missing X OAuth2 access token.")
        media_ids: List[str] = []
        with httpx.Client(timeout=240.0, transport=transport) as client:
            if video_path and Path(video_path).is_file():
                p = Path(video_path)
                total_bytes = p.stat().st_size
                init_resp = client.post(
                    "https://upload.twitter.com/1.1/media/upload.json",
                    headers={"Authorization": f"Bearer {token}"},
                    data={
                        "command": "INIT",
                        "total_bytes": str(total_bytes),
                        "media_type": "video/mp4",
                        "media_category": "tweet_video",
                    },
                )
                if init_resp.status_code >= 400:
                    raise RuntimeError(f"X video INIT failed ({init_resp.status_code}): {init_resp.text[:250]}")
                media_id = str(init_resp.json().get("media_id_string") or init_resp.json().get("media_id") or "")
                if not media_id:
                    raise RuntimeError("X video INIT returned empty media_id.")
                chunk_size = 4 * 1024 * 1024
                with open(p, "rb") as fh:
                    seg_idx = 0
                    while True:
                        chunk = fh.read(chunk_size)
                        if not chunk:
                            break
                        app_resp = client.post(
                            "https://upload.twitter.com/1.1/media/upload.json",
                            headers={"Authorization": f"Bearer {token}"},
                            data={"command": "APPEND", "media_id": media_id, "segment_index": str(seg_idx)},
                            files={"media": (p.name, chunk, "video/mp4")},
                        )
                        if app_resp.status_code >= 400:
                            raise RuntimeError(f"X video APPEND failed ({app_resp.status_code}): {app_resp.text[:250]}")
                        seg_idx += 1
                fin_resp = client.post(
                    "https://upload.twitter.com/1.1/media/upload.json",
                    headers={"Authorization": f"Bearer {token}"},
                    data={"command": "FINALIZE", "media_id": media_id},
                )
                if fin_resp.status_code >= 400:
                    raise RuntimeError(f"X video FINALIZE failed ({fin_resp.status_code}): {fin_resp.text[:250]}")
                proc_info = (fin_resp.json().get("processing_info") or {}) if fin_resp.text.strip() else {}
                checks = 0
                while proc_info.get("state") in ("pending", "in_progress") and checks < 10:
                    if transport is None:
                        time.sleep(min(5, int(proc_info.get("check_after_secs") or 1)))
                    st_resp = client.get(
                        "https://upload.twitter.com/1.1/media/upload.json",
                        headers={"Authorization": f"Bearer {token}"},
                        params={"command": "STATUS", "media_id": media_id},
                    )
                    if st_resp.status_code >= 400:
                        break
                    proc_info = st_resp.json().get("processing_info") or {}
                    checks += 1
                media_ids.append(media_id)

            text = caption[:280]
            if not media_ids and public_video_url and len(text) + len(public_video_url) + 2 <= 280:
                text = f"{text}\n{public_video_url}"
            tweet_body: Dict[str, Any] = {"text": text}
            if media_ids:
                tweet_body["media"] = {"media_ids": media_ids}
            resp = client.post(
                "https://api.twitter.com/2/tweets",
                headers={"Authorization": f"Bearer {token}"},
                json=tweet_body,
            )
        if resp.status_code >= 400:
            raise RuntimeError(f"X publish failed ({resp.status_code}): {resp.text[:250]}")
        tid = str((resp.json().get("data") or {}).get("id") or "")
        return {"platform": "x", "remote_id": tid, "response": resp.json()}

    if plat == "instagram":
        token = str(creds.get("access_token") or "").strip()
        ig_user_id = str(conn.get("external_id") or creds.get("ig_user_id") or "").strip()
        if not token or not ig_user_id:
            raise RuntimeError("Missing Instagram Graph credentials or external account ID.")
        if not public_video_url:
            raise ValueError(
                "Instagram Graph API direct publishing requires PEAKCLIPS_PUBLIC_URL or a public video URL."
            )
        with httpx.Client(timeout=120.0, transport=transport) as client:
            c_resp = client.post(
                f"https://graph.facebook.com/v21.0/{ig_user_id}/media",
                data={
                    "media_type": "REELS",
                    "video_url": public_video_url,
                    "caption": caption[:2200],
                    "share_to_feed": "true",
                    "access_token": token,
                },
            )
            if c_resp.status_code >= 400:
                raise RuntimeError(f"Instagram Reels container failed ({c_resp.status_code}): {c_resp.text[:250]}")
            creation_id = str(c_resp.json().get("id") or "")
            p_resp = client.post(
                f"https://graph.facebook.com/v21.0/{ig_user_id}/media_publish",
                data={"creation_id": creation_id, "access_token": token},
            )
        if p_resp.status_code >= 400:
            raise RuntimeError(f"Instagram media_publish failed ({p_resp.status_code}): {p_resp.text[:250]}")
        media_post_id = str(p_resp.json().get("id") or creation_id)
        return {"platform": "instagram", "remote_id": media_post_id, "response": p_resp.json()}

    if plat == "facebook":
        token = str(creds.get("access_token") or "").strip()
        page_id = str(conn.get("external_id") or creds.get("page_id") or "me").strip()
        if not token:
            raise RuntimeError("Missing Facebook Graph OAuth access token.")
        with httpx.Client(timeout=240.0, transport=transport) as client:
            if video_path and Path(video_path).is_file():
                p = Path(video_path)
                with open(p, "rb") as fh:
                    resp = client.post(
                        f"https://graph-video.facebook.com/v21.0/{page_id}/videos",
                        data={"title": title[:100], "description": caption[:2200], "access_token": token},
                        files={"source": (p.name, fh.read(), "video/mp4")},
                    )
            elif public_video_url:
                resp = client.post(
                    f"https://graph.facebook.com/v21.0/{page_id}/videos",
                    data={"file_url": public_video_url, "title": title[:100], "description": caption[:2200], "access_token": token},
                )
            else:
                raise FileNotFoundError("Facebook Page upload requires rendered clip file or public URL.")
        if resp.status_code >= 400:
            raise RuntimeError(f"Facebook publish failed ({resp.status_code}): {resp.text[:250]}")
        vid_id = str(resp.json().get("id") or "")
        return {"platform": "facebook", "remote_id": vid_id, "response": resp.json()}

    if plat == "threads":
        token = str(creds.get("access_token") or "").strip()
        th_user_id = str(conn.get("external_id") or "me").strip()
        if not token:
            raise RuntimeError("Missing Threads OAuth access token.")
        if not public_video_url:
            raise ValueError("Threads video API requires a public video URL.")
        with httpx.Client(timeout=120.0, transport=transport) as client:
            c_resp = client.post(
                f"https://graph.threads.net/v1.0/{th_user_id}/threads",
                data={
                    "media_type": "VIDEO",
                    "video_url": public_video_url,
                    "text": caption[:500],
                    "access_token": token,
                },
            )
            if c_resp.status_code >= 400:
                raise RuntimeError(f"Threads container failed ({c_resp.status_code}): {c_resp.text[:250]}")
            creation_id = str(c_resp.json().get("id") or "")
            p_resp = client.post(
                f"https://graph.threads.net/v1.0/{th_user_id}/threads_publish",
                data={"creation_id": creation_id, "access_token": token},
            )
        if p_resp.status_code >= 400:
            raise RuntimeError(f"Threads publish failed ({p_resp.status_code}): {p_resp.text[:250]}")
        th_id = str(p_resp.json().get("id") or creation_id)
        return {"platform": "threads", "remote_id": th_id, "response": p_resp.json()}

    if plat == "linkedin":
        token = refresh_oauth_token(conn, db_path=db_path, transport=transport)
        ext_id = str(conn.get("external_id") or "").strip()
        if not token or not ext_id:
            raise RuntimeError("Missing LinkedIn OAuth credentials or member ID.")
        if not video_path or not Path(video_path).is_file():
            raise FileNotFoundError("LinkedIn direct video upload requires rendered MP4 file on disk.")
        author_urn = ext_id if ext_id.startswith("urn:") else f"urn:li:person:{ext_id}"
        headers = {
            "Authorization": f"Bearer {token}",
            "X-Restli-Protocol-Version": "2.0.0",
        }
        with httpx.Client(timeout=240.0, transport=transport) as client:
            reg_resp = client.post(
                "https://api.linkedin.com/v2/assets?action=registerUpload",
                headers=headers,
                json={
                    "registerUploadRequest": {
                        "recipes": ["urn:li:digitalmediaRecipe:feedshare-video"],
                        "owner": author_urn,
                        "serviceRelationships": [
                            {"relationshipType": "OWNER", "identifier": "urn:li:userGeneratedContent"}
                        ],
                    }
                },
            )
            if reg_resp.status_code >= 400:
                raise RuntimeError(f"LinkedIn registerUpload failed ({reg_resp.status_code}): {reg_resp.text[:250]}")
            reg_val = reg_resp.json().get("value") or {}
            asset_urn = str(reg_val.get("asset") or "")
            mech = reg_val.get("uploadMechanism") or {}
            upload_req = mech.get("com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest") or {}
            upload_url = str(upload_req.get("uploadUrl") or "")
            if not upload_url or not asset_urn:
                raise RuntimeError("LinkedIn registerUpload returned incomplete upload coordinates.")
            with open(video_path, "rb") as fh:
                put_resp = client.put(
                    upload_url,
                    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/octet-stream"},
                    content=fh.read(),
                )
            if put_resp.status_code >= 400:
                raise RuntimeError(f"LinkedIn binary upload failed ({put_resp.status_code}): {put_resp.text[:250]}")
            ugc_resp = client.post(
                "https://api.linkedin.com/v2/ugcPosts",
                headers=headers,
                json={
                    "author": author_urn,
                    "lifecycleState": "PUBLISHED",
                    "specificContent": {
                        "com.linkedin.ugc.ShareContent": {
                            "shareCommentary": {"text": caption[:3000]},
                            "shareMediaCategory": "VIDEO",
                            "media": [
                                {
                                    "status": "READY",
                                    "media": asset_urn,
                                    "title": {"text": (title or "Peakclips Short")[:200]},
                                }
                            ],
                        }
                    },
                    "visibility": {"com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC"},
                },
            )
        if ugc_resp.status_code >= 400:
            raise RuntimeError(f"LinkedIn ugcPosts failed ({ugc_resp.status_code}): {ugc_resp.text[:250]}")
        li_id = str(ugc_resp.headers.get("x-restli-id") or (ugc_resp.json() if ugc_resp.text.strip() else {}).get("id") or asset_urn)
        return {"platform": "linkedin", "remote_id": li_id, "response": {"id": li_id}}

    raise RuntimeError(
        f"Direct standalone publishing is not supported for '{plat}'. Connect via Postiz Bridge."
    )

