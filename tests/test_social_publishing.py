"""Comprehensive end-to-end tests for Peakclips Auto-Publish, Postiz Bridge,
Direct Social OAuth / Instant Channels, Viral Copy Generator, and Scheduler.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import peakclips.api.studio_router as peakclips_api
import peakclips.core.db as peakclips_db
import peakclips.publishing.accounts as social_accounts
import peakclips.publishing.publisher as social_publisher
import peakclips.ai.viral_copy as viral_copy


@pytest.fixture()
def temp_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_peakclips.db"
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(db_file))
    peakclips_db.reset_init_cache()

    clip_file = tmp_path / "clip_1.mp4"
    clip_file.write_bytes(b"ftypmp42" + b"\x00" * 1024)

    return {
        "db_path": str(db_file),
        "clip_path": str(clip_file),
        "tmp_path": tmp_path,
    }


def test_viral_copy_limits_and_multilingual_fallback(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    # English clip with overly long title & sloppy filler should sanitize + fit strict limits
    pack_en = viral_copy.build_offline_viral_pack(
        {
            "title": "How to build fast APIs without unlocking the secrets of game-changer microservices " + ("x" * 90),
            "transcript_excerpt": "Most developers overcomplicate their backend before getting a single user. Here is the simpler pattern.",
        }
    )
    assert len(pack_en["youtube_title"]) <= 100
    assert len(pack_en["tiktok_title"]) <= 90
    assert len(pack_en["x_post"]) <= 270
    assert len(pack_en["bluesky_post"]) <= 295
    assert "unlock the secrets" not in pack_en["youtube_title"].lower()
    assert len(pack_en["hashtags"]) >= 3
    assert all(h.startswith("#") for h in pack_en["hashtags"])
    assert sum(len(t) for t in pack_en["youtube_tags"]) <= 500

    # Arabic clip detection should generate Arabic engagement copy cleanly
    pack_ar = viral_copy.build_offline_viral_pack(
        {
            "title": "أخطاء قاتلة يقع فيها المبرمجون عند بناء التطبيقات",
            "transcript_excerpt": "الكثير من المطورين يبدؤون بتعقيد البنية التحتية قبل إطلاق المنتج الأول للمستخدمين.",
        }
    )
    assert pack_ar["language"] == "Arabic"
    assert "التعليقات" in pack_ar["cta"]
    assert len(pack_ar["youtube_title"]) <= 100


def test_viral_copy_with_ai_router_mock(temp_env, monkeypatch):
    ai_json = {
        "hook_text": "Stop deploying 12 containers on day one",
        "youtube_title": "Why 90% of SaaS Architectures Fail Early #shorts",
        "youtube_description": "Start with one database and one clean API.\n\nDo you agree?",
        "youtube_tags": ["saas", "architecture", "backend", "coding", "shorts"],
        "tiktok_title": "Stop over-engineering day 1",
        "tiktok_caption": "One clean Postgres beats 12 broken services. Thoughts? #coding #saas #startup",
        "instagram_caption": "Save this before starting your next repo. #software #developer #saas",
        "facebook_caption": "Keep it simple until traffic forces complexity.",
        "x_post": "Stop deploying 12 microservices for 5 users. Keep it monolithic first. #saas",
        "threads_post": "Agree or disagree: monolith first wins every time?",
        "bluesky_post": "Monolith first beats premature microservices. #coding",
        "linkedin_post": "Architectural restraint is an engineering superpower.",
        "hashtags": ["#saas", "#coding", "#architecture"],
        "cta": "Comment MONOLITH if you shipped faster.",
        "thumbnail_text": "KEEP IT SIMPLE",
        "virality_angle": "contrarian",
    }
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": json.dumps(ai_json)}}],
                "usage": {"prompt_tokens": 20, "completion_tokens": 50},
            },
        )

    transport = httpx.MockTransport(handler)
    cfg = {
        "preset": "pro",
        "provider": "openai",
        "local_base_url": "",
        "local_model": "",
        "models": {"openai": "gpt-4o-mini"},
        "api_keys": {"openai": "sk-test-fake"},
    }
    pack = viral_copy.generate_viral_pack(
        {"title": "Monolith vs Microservices"},
        ai_config=cfg,
        transport=transport,
    )
    assert pack["source"].startswith("ai:")
    assert pack["hook_text"] == "Stop deploying 12 containers on day one"
    assert pack["platforms"]["youtube"]["title"] == ai_json["youtube_title"]


def test_postiz_client_sync_upload_and_dto_validation(temp_env, monkeypatch):
    monkeypatch.setenv("POSTIZ_INTERNAL_URL", "http://postiz:5000/api/public/v1")
    recorded_requests: List[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        # Must use bare API key in Authorization header (no "Bearer " prefix per Postiz PublicAuthMiddleware)
        assert request.headers.get("authorization") == "pk_postiz_123456"
        path = request.url.path
        entry = {"method": request.method, "url": str(request.url)}
        if request.method == "POST" and path.endswith("/posts"):
            entry["json"] = json.loads(request.content.decode("utf-8"))
        recorded_requests.append(entry)

        if path.endswith("/integrations"):
            return httpx.Response(
                200,
                json=[
                    {"id": "int-yt-1", "name": "Peakclips YT", "identifier": "youtube", "profile": "peakclips", "disabled": False},
                    {"id": "int-tt-1", "name": "Peakclips TT", "identifier": "tiktok", "profile": "@peakclips", "disabled": False},
                ],
            )
        if "/social/" in path:
            return httpx.Response(200, json={"url": "https://postiz.example/oauth/start"})
        if path.endswith("/upload"):
            return httpx.Response(200, json={"id": "media-999", "path": "/uploads/clip_1.mp4"})
        if path.endswith("/posts"):
            return httpx.Response(200, json=[{"postId": "pz_post_abc"}])
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    social_accounts.save_publish_config(
        {
            "postiz_base_url": "http://localhost:4007/api/public/v1",
            "postiz_api_key": "pk_postiz_123456",
        },
        db_path=temp_env["db_path"],
    )

    # Confirm Docker internal rewrite mapped localhost:4007 -> postiz:5000 cleanly
    client = social_accounts.PostizClient("pk_postiz_123456", "http://localhost:4007/api/public/v1", transport=transport)
    assert client.base_url == "http://postiz:5000/api/public/v1"
    assert client.get_connect_url("youtube") == "https://postiz.example/oauth/start"

    sync_res = social_accounts.sync_postiz_connections(db_path=temp_env["db_path"], transport=transport)
    assert sync_res["count"] == 2
    conns = peakclips_db.list_social_connections(engine="postiz", db_path=temp_env["db_path"])
    assert {c["platform"] for c in conns} == {"youtube", "tiktok"}

    # Auto-publish across both synced Postiz channels should upload video ONCE and send exact DTOs
    job = {
        "status": "completed",
        "result": {
            "clips": [
                {
                    "filename": "clip_1.mp4",
                    "file_path": temp_env["clip_path"],
                    "overall_score": 9.4,
                    "title": "Why 90% fail",
                    "transcript_excerpt": "Shipping beats planning every day.",
                }
            ]
        },
    }
    res = social_publisher.handle_job_auto_publish(
        "job_pz_1",
        job,
        {"enabled": True, "mode": "now", "use_ai": False},
        db_path=temp_env["db_path"],
        transport=transport,
    )
    assert res["queued"] == 2
    assert all(p["status"] == "published" for p in res["posts"])

    uploads = [r for r in recorded_requests if r["url"].endswith("/upload")]
    assert len(uploads) == 1  # single shared upload reused for YT + TT!

    post_calls = [r["json"] for r in recorded_requests if r["url"].endswith("/posts")]
    assert len(post_calls) == 2
    settings_types = {call["posts"][0]["settings"]["__type"]: call["posts"][0]["settings"] for call in post_calls}
    assert settings_types["youtube"]["selfDeclaredMadeForKids"] == "no"
    assert settings_types["youtube"]["type"] == "public"
    assert settings_types["tiktok"]["content_posting_method"] == "DIRECT_POST"
    assert settings_types["tiktok"]["privacy_level"] == "PUBLIC_TO_EVERYONE"


def test_direct_channels_bluesky_discord_telegram_webhook_and_youtube_oauth(temp_env):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, str(request.url), dict(request.headers)))
        u = str(request.url)
        # Bluesky
        if "createSession" in u:
            return httpx.Response(200, json={"did": "did:plc:abc123", "handle": "creator.bsky.social", "accessJwt": "bsky-jwt"})
        if "uploadBlob" in u:
            return httpx.Response(200, json={"blob": {"$type": "blob", "ref": {"$link": "bafk123"}}})
        if "createRecord" in u:
            body = json.loads(request.content.decode("utf-8"))
            assert body["record"]["embed"]["$type"] == "app.bsky.embed.video"
            assert body["record"]["facets"][0]["features"][0]["tag"] == "Shorts"
            return httpx.Response(200, json={"uri": "at://did:plc:abc123/app.bsky.feed.post/xyz"})
        # Discord
        if "discord.com/api/webhooks" in u and request.method == "GET":
            return httpx.Response(200, json={"id": "987", "name": "Clips Feed"})
        if "discord.com/api/webhooks" in u and request.method == "POST":
            return httpx.Response(200, json={"id": "msg_discord_1"})
        # Telegram
        if "api.telegram.org/bot" in u and u.endswith("/getMe"):
            return httpx.Response(200, json={"ok": True, "result": {"username": "peakclips_bot"}})
        if "api.telegram.org/bot" in u and "/sendVideo" in u:
            return httpx.Response(200, json={"ok": True, "result": {"message_id": 777}})
        # Custom Webhook
        if "hooks.custom.dev/clip" in u:
            sig = request.headers.get("x-peakclips-signature")
            expected = "sha256=" + hmac.new(b"mysecret", request.content, hashlib.sha256).hexdigest()
            assert sig == expected
            return httpx.Response(200, json={"received": True})
        # YouTube OAuth2 + Resumable upload
        if "oauth2.googleapis.com/token" in u:
            return httpx.Response(200, json={"access_token": "ya29.fake", "refresh_token": "1//fake", "expires_in": 3600})
        if "youtube/v3/channels" in u:
            return httpx.Response(200, json={"items": [{"id": "UC123", "snippet": {"title": "Jozai Channel", "customUrl": "@jozai"}}]})
        if "upload/youtube/v3/videos" in u and request.method == "POST":
            return httpx.Response(200, headers={"Location": "https://upload.googleapis.com/resumable/session123"})
        if "upload.googleapis.com/resumable/session123" in u and request.method == "PUT":
            return httpx.Response(200, json={"id": "yt_short_99"})
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)

    # 1. Connect instant channels
    bsky = social_accounts.connect_instant_channel(
        {"platform": "bluesky", "identifier": "creator.bsky.social", "app_password": "abcd-efgh"},
        db_path=temp_env["db_path"],
        transport=transport,
    )
    disc = social_accounts.connect_instant_channel(
        {"platform": "discord", "webhook_url": "https://discord.com/api/webhooks/987/tok"},
        db_path=temp_env["db_path"],
        transport=transport,
    )
    tg = social_accounts.connect_instant_channel(
        {"platform": "telegram", "bot_token": "123:AAA", "chat_id": "@mychannel"},
        db_path=temp_env["db_path"],
        transport=transport,
    )
    wh = social_accounts.connect_instant_channel(
        {"platform": "webhook", "account_name": "n8n", "webhook_url": "https://hooks.custom.dev/clip", "secret": "mysecret"},
        db_path=temp_env["db_path"],
        transport=transport,
    )

    # 2. Direct YouTube OAuth flow + upload
    social_accounts.save_publish_config(
        {"oauth_apps": {"youtube": {"client_id": "goog-cid", "client_secret": "goog-sec"}}},
        db_path=temp_env["db_path"],
    )
    oauth_start = social_accounts.start_direct_oauth(
        "youtube",
        base_origin="http://localhost:5175",
        db_path=temp_env["db_path"],
    )
    parsed_q = parse_qs(urlparse(oauth_start["auth_url"]).query)
    assert parsed_q["redirect_uri"][0] == "http://localhost:5175/api/publish/oauth/youtube/callback"
    yt_conn, return_url = social_accounts.complete_direct_oauth(
        "youtube",
        code="auth-code-123",
        state=oauth_start["state"],
        db_path=temp_env["db_path"],
        transport=transport,
    )
    assert yt_conn["platform"] == "youtube"
    assert yt_conn["handle"] == "@jozai"
    assert return_url == "/#app?tab=publish"

    # Publish across all 5 channels cleanly
    for conn in (bsky, disc, tg, wh, yt_conn):
        caption = "Watch till the end #Shorts" if conn["platform"] == "bluesky" else "Hook\n\nBody"
        res = social_accounts.publish_direct_to_connection(
            peakclips_db.get_social_connection(conn["id"], include_secrets=True, db_path=temp_env["db_path"]),
            video_path=temp_env["clip_path"],
            title="Test Short",
            caption=caption,
            tags=["shorts", "coding"],
            db_path=temp_env["db_path"],
            transport=transport,
        )
        assert res["remote_id"]
        if conn["platform"] == "youtube":
            assert res["post_url"] == "https://www.youtube.com/shorts/yt_short_99"


def test_scheduler_due_posts_smart_slots_and_api_routes(temp_env):
    slots = social_publisher.compute_smart_slots(3, spacing_hours=4)
    assert len(slots) == 3
    dt0 = datetime.fromisoformat(slots[0].replace("Z", "+00:00"))
    dt1 = datetime.fromisoformat(slots[1].replace("Z", "+00:00"))
    assert dt1 > dt0

    # Create a past-due post & a future post on a Discord connection (mocked offline via queue)
    wh = social_accounts.connect_instant_channel(
        {"platform": "webhook", "account_name": "SchedulerHook", "webhook_url": "https://hooks.local/due"},
        db_path=temp_env["db_path"],
    )
    past_iso = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat().replace("+00:00", "Z")
    future_iso = (datetime.now(timezone.utc) + timedelta(hours=5)).isoformat().replace("+00:00", "Z")

    due_post = peakclips_db.enqueue_publish_post(
        {
            "job_id": "job_sched",
            "clip_filename": "clip_1.mp4",
            "clip_path": temp_env["clip_path"],
            "connection_id": wh["id"],
            "engine": "direct",
            "platform": "webhook",
            "title": "Due clip",
            "caption": "Should fire now",
            "status": "scheduled",
            "scheduled_at": past_iso,
        },
        db_path=temp_env["db_path"],
    )
    later_post = peakclips_db.enqueue_publish_post(
        {
            "job_id": "job_sched",
            "clip_filename": "clip_1.mp4",
            "clip_path": temp_env["clip_path"],
            "connection_id": wh["id"],
            "engine": "direct",
            "platform": "webhook",
            "title": "Future clip",
            "caption": "Should wait",
            "status": "scheduled",
            "scheduled_at": future_iso,
        },
        db_path=temp_env["db_path"],
    )

    transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"ok": True}))
    processed = social_publisher.process_due_posts(db_path=temp_env["db_path"], transport=transport)
    assert processed == 1
    assert peakclips_db.get_publish_post(due_post["id"], db_path=temp_env["db_path"])["status"] == "published"
    assert peakclips_db.get_publish_post(later_post["id"], db_path=temp_env["db_path"])["status"] == "scheduled"

    # Verify FastAPI router routes mask secrets cleanly and round-trip UI actions
    app = FastAPI()
    app.include_router(peakclips_api.router)
    client = TestClient(app)

    r_save = client.post(
        "/api/publish/settings",
        json={
            "postiz_base_url": "http://localhost:4007",
            "postiz_api_key": "secret_postiz_key_value",
            "auto_publish": {"enabled": True, "max_clips": 2, "mode": "smart_queue"},
        },
    )
    assert r_save.status_code == 200
    body = r_save.json()
    assert body["postiz_configured"] is True
    assert "••••" in body["postiz_api_key"]
    assert "secret_postiz_key_value" not in json.dumps(body)

    # Saving masked echo must NOT clobber stored API key
    client.post(
        "/api/publish/settings",
        json={"postiz_api_key": body["postiz_api_key"], "default_engine": "postiz"},
    )
    stored_with_secret = social_accounts.get_publish_config(include_secrets=True, db_path=temp_env["db_path"])
    assert stored_with_secret["postiz_api_key"] == "secret_postiz_key_value"

    r_gen = client.post(
        "/api/publish/generate-copy",
        json={"topic_hint": "How creators double retention in 3 seconds", "use_ai": False},
    )
    assert r_gen.status_code == 200
    assert r_gen.json()["viral_pack"]["hook_text"]

    r_q = client.get("/api/publish/queue")
    assert r_q.status_code == 200
    assert r_q.json()["summary"]["total"] == 2


def test_clip_discovery_canonical_dedup_and_bulk_queue(temp_env, monkeypatch):
    out_root = temp_env["tmp_path"] / "output"
    job_dir = out_root / "job_real_42"
    job_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("OUTPUT_DIR", str(out_root))

    # Write a real metadata file matching Peakclips schema
    meta = {
        "source_video": "Stream_Vod.mp4",
        "output_format": "9:16",
        "episode_context": {"topic": "Horror Game Build"},
        "shorts": [
            {
                "start": 10.0,
                "end": 52.0,
                "predicted_score": 0.91,
                "video_title_for_youtube_short": "Wait Until the Door Opens",
                "viral_hook_text": "He forgot to lock the basement",
                "video_description_for_tiktok": "Best jump scare of the stream.",
                "why": "Peak chat reaction",
            },
            {
                "start": 80.0,
                "end": 115.0,
                "predicted_score": 0.84,
                "video_title_for_youtube_short": "Dev Breaks Physics Live",
                "viral_hook_text": "One physics bug ruined the boss fight",
                "video_description_for_tiktok": "Physics glitch during boss fight.",
                "why": "Funny failure",
            },
        ],
    }
    (job_dir / "Stream_Vod_metadata.json").write_text(json.dumps(meta), encoding="utf-8")

    # Source file + temp file must be ignored; subtitled clip_1 should win over raw clip_1
    (job_dir / "Stream_Vod.mp4").write_bytes(b"source" * 2000)
    (job_dir / "temp_Stream_Vod_clip_1.mp4").write_bytes(b"temp" * 2000)
    (job_dir / "Stream_Vod_clip_1.mp4").write_bytes(b"raw1" * 2000)
    (job_dir / "subtitled_179999_Stream_Vod_clip_1.mp4").write_bytes(b"sub1" * 2000)
    (job_dir / "Stream_Vod_clip_2.mp4").write_bytes(b"raw2" * 2000)

    discovered = social_publisher.list_publishable_clips(output_root=str(out_root), db_path=temp_env["db_path"])
    assert discovered["total_clips"] == 2
    by_idx = {c["clip_index"]: c for c in discovered["clips"]}
    assert by_idx[0]["filename"] == "subtitled_179999_Stream_Vod_clip_1.mp4"
    assert by_idx[0]["is_subtitled"] is True
    assert by_idx[0]["video_url"] == "/videos/job_real_42/subtitled_179999_Stream_Vod_clip_1.mp4"
    assert by_idx[0]["overall_score"] == 9.1
    assert by_idx[0]["title"] == "Wait Until the Door Opens"
    assert by_idx[1]["filename"] == "Stream_Vod_clip_2.mp4"

    # Also test /videos/ path resolution for resolve_clip_file_path and build_public_clip_url
    resolved = social_publisher.resolve_clip_file_path(
        {"video_url": "/videos/job_real_42/Stream_Vod_clip_2.mp4"},
        job_id="job_real_42",
    )
    assert resolved and resolved.endswith("Stream_Vod_clip_2.mp4")
    pub_url = social_publisher.build_public_clip_url(
        {"filename": "Stream_Vod_clip_2.mp4"},
        job_id="job_real_42",
        public_base_url="https://clips.example.com",
    )
    assert pub_url == "https://clips.example.com/videos/job_real_42/Stream_Vod_clip_2.mp4"

    # Link a direct webhook channel and run bulk Smart-Schedule via FastAPI router
    wh = social_accounts.connect_instant_channel(
        {"platform": "webhook", "account_name": "BatchHook", "webhook_url": "https://hooks.local/batch"},
        db_path=temp_env["db_path"],
    )
    app = FastAPI()
    app.include_router(peakclips_api.router)
    client = TestClient(app)

    r_clips = client.get("/api/publish/clips")
    assert r_clips.status_code == 200
    assert len(r_clips.json()["clips"]) == 2

    r_bulk = client.post(
        "/api/publish/bulk-queue",
        json={
            "items": [
                {"job_id": "job_real_42", "clip": by_idx[0]},
                {"job_id": "job_real_42", "clip": by_idx[1]},
            ],
            "connection_ids": [wh["id"]],
            "mode": "smart_queue",
            "spacing_hours": 4,
            "use_ai": False,
        },
    )
    assert r_bulk.status_code == 200
    bulk_data = r_bulk.json()
    assert bulk_data["clip_count"] == 2
    assert bulk_data["post_count"] == 2
    assert bulk_data["posts"][0]["scheduled_at"] != bulk_data["posts"][1]["scheduled_at"]
    assert all(p["status"] == "scheduled" for p in bulk_data["posts"])
