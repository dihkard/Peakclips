"""Live Postiz HTTP server contract tests + direct OAuth/retry/platform adapter suite."""

from __future__ import annotations

import json
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List

import httpx
import pytest

import peakclips.core.db as peakclips_db
import peakclips.publishing.accounts as social_accounts
import peakclips.publishing.direct as direct_pub
import peakclips.publishing.oauth as oauth_pub
import peakclips.publishing.publisher as social_publisher


class _FakePostizState:
    def __init__(self, api_key: str):
        self.api_key = api_key
        self.uploads: List[Dict[str, Any]] = []
        self.posts: List[Dict[str, Any]] = []
        self.integrations: List[Dict[str, Any]] = [
            {
                "id": "int_yt_live",
                "name": "Peakclips Live YT",
                "identifier": "youtube",
                "profile": "@peakclips",
                "disabled": False,
            },
            {
                "id": "int_pin_live",
                "name": "Peakclips Pinterest",
                "identifier": "pinterest",
                "profile": "peakclips_pins",
                "disabled": False,
            },
            {
                "id": "int_slack_off",
                "name": "Disabled Slack",
                "identifier": "slack",
                "profile": "#clips",
                "disabled": True,
            },
        ]


def _start_live_postiz_server(api_key: str):
    state = _FakePostizState(api_key)

    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # noqa: A002
            return

        def _send_json(self, code: int, body: Any):
            raw = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _check_auth(self) -> bool:
            auth = self.headers.get("Authorization") or ""
            # Enforce Postiz bare-token rule: no "Bearer " prefix
            if auth != state.api_key:
                self._send_json(401, {"error": "Unauthorized", "got": auth})
                return False
            return True

        def do_GET(self):  # noqa: N802
            if not self._check_auth():
                return
            path = self.path.split("?", 1)[0]
            if path == "/api/public/v1/integrations":
                self._send_json(200, state.integrations)
                return
            if path.startswith("/api/public/v1/social/"):
                prov = path.rsplit("/", 1)[-1]
                self._send_json(200, {"url": f"https://postiz.test/connect/{prov}"})
                return
            if path.startswith("/api/public/v1/find-slot/"):
                iid = path.rsplit("/", 1)[-1]
                slot = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat().replace("+00:00", "Z")
                self._send_json(200, {"integration": iid, "date": slot})
                return
            if path == "/api/public/v1/posts":
                self._send_json(200, {"posts": state.posts})
                return
            self._send_json(404, {"error": "Not found", "path": path})

        def do_POST(self):  # noqa: N802
            if not self._check_auth():
                return
            path = self.path.split("?", 1)[0]
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length)
            if path == "/api/public/v1/upload":
                # Validate multipart video bytes arrived cleanly
                assert b"ftyp" in raw or len(raw) > 50
                uid = f"media_{len(state.uploads) + 1}"
                entry = {"id": uid, "path": f"/uploads/{uid}.mp4", "bytes": len(raw)}
                state.uploads.append(entry)
                self._send_json(200, {"id": uid, "path": entry["path"]})
                return
            if path == "/api/public/v1/posts":
                dto = json.loads(raw.decode("utf-8"))
                assert dto.get("type") in ("now", "schedule", "draft")
                assert dto.get("date")
                assert isinstance(dto.get("posts"), list) and dto["posts"]
                pid = f"pz_live_{len(state.posts) + 1}"
                state.posts.append({"id": pid, **dto})
                self._send_json(200, [{"postId": pid}])
                return
            self._send_json(404, {"error": "Not found"})

        def do_DELETE(self):  # noqa: N802
            if not self._check_auth():
                return
            path = self.path.split("?", 1)[0]
            if path.startswith("/api/public/v1/posts/"):
                pid = path.rsplit("/", 1)[-1]
                state.posts = [p for p in state.posts if p.get("id") != pid]
                self._send_json(200, {"deleted": pid})
                return
            self._send_json(404, {"error": "Not found"})

    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, srv.server_port, state


@pytest.fixture()
def live_env(tmp_path, monkeypatch):
    db_file = tmp_path / "postiz_live.db"
    out_dir = tmp_path / "output"
    job_dir = out_dir / "job_live_1"
    job_dir.mkdir(parents=True)
    clip = job_dir / "demo_clip_1.mp4"
    clip.write_bytes(b"ftypmp42" + b"X" * 4096)

    peakclips_db.reset_init_cache(str(db_file))
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(db_file))
    monkeypatch.setenv("OUTPUT_DIR", str(out_dir))
    monkeypatch.setenv("BILLING_ENABLED", "0")
    return {"db_path": str(db_file), "clip_path": str(clip), "out_dir": out_dir}


def test_real_http_postiz_server_end_to_end(live_env):
    srv, port, state = _start_live_postiz_server("pk_live_token_987654")
    try:
        base_url = f"http://127.0.0.1:{port}/api/public/v1"
        social_accounts.save_publish_config(
            {"postiz_base_url": base_url, "postiz_api_key": "pk_live_token_987654"},
            db_path=live_env["db_path"],
        )

        client = social_accounts.PostizClient("pk_live_token_987654", base_url)
        conn_check = client.test_connection()
        assert conn_check["ok"] is True
        assert conn_check["integration_count"] == 3

        assert client.get_connect_url("instagram") == "https://postiz.test/connect/instagram"
        slot_date = client.find_slot("int_yt_live")
        assert slot_date and "T" in slot_date

        synced = social_accounts.sync_postiz_connections(db_path=live_env["db_path"])
        assert synced["count"] == 3
        active = [c for c in synced["connections"] if c["status"] == "connected"]
        assert len(active) == 2

        yt_conn = next(c for c in active if c["platform"] == "youtube")
        queued = social_publisher.queue_clip_for_connections(
            clip={
                "filename": "demo_clip_1.mp4",
                "file_path": live_env["clip_path"],
                "title": "Live HTTP Test Clip",
            },
            viral_pack={"youtube_title": "Live Test Short", "tiktok_caption": "Real HTTP e2e! #live", "tags": ["#live"]},
            connections=[yt_conn],
            mode="now",
            job_id="job_live_1",
            dispatch_immediate=True,
            db_path=live_env["db_path"],
        )
        assert queued[0]["status"] == "published"
        assert queued[0]["external_post_id"] == "pz_live_1"
        assert len(state.uploads) == 1
        assert len(state.posts) == 1
        assert state.posts[0]["posts"][0]["settings"]["__type"] == "youtube"

        listed = client.list_posts()
        assert len(listed["posts"]) == 1
        client.delete_post("pz_live_1")
        assert state.posts == []
    finally:
        srv.shutdown()
        srv.server_close()


def test_postiz_pinterest_and_reddit_settings_dtos():
    pin = social_accounts.build_postiz_settings(
        "pinterest",
        title="Vertical Design Hack",
        tags=["design", "shorts"],
        meta={"pinterest_board": "board_42", "pinterest_link": "https://peakclips.example"},
    )
    assert pin["__type"] == "pinterest"
    assert pin["title"] == "Vertical Design Hack"
    assert pin["board"] == "board_42"
    assert pin["link"] == "https://peakclips.example"

    red = social_accounts.build_postiz_settings(
        "reddit",
        title="Clip from Podcast",
        meta={"subreddit": "SaaS", "reddit_url": "https://peakclips.example/v/1"},
    )
    assert red["__type"] == "reddit"
    assert red["value"][0]["subreddit"]["value"]["subreddit"] == "SaaS"


def test_oauth_pending_state_survives_ram_clear_restart(live_env):
    social_accounts.save_publish_config(
        {"oauth_apps": {"youtube": {"client_id": "yt-id", "client_secret": "yt-sec"}}},
        db_path=live_env["db_path"],
    )
    started = social_accounts.start_direct_oauth(
        "youtube",
        base_origin="https://studio.example",
        db_path=live_env["db_path"],
    )
    # Simulate process/worker restart losing in-memory _OAUTH_PENDING dict
    oauth_pub._OAUTH_PENDING.clear()

    def handler(req: httpx.Request) -> httpx.Response:
        if "oauth2.googleapis.com/token" in str(req.url):
            return httpx.Response(200, json={"access_token": "tok_new", "refresh_token": "ref_new", "expires_in": 3600})
        if "youtube/v3/channels" in str(req.url):
            return httpx.Response(200, json={"items": [{"id": "UC123", "snippet": {"title": "Persist Channel", "customUrl": "@persist"}}]})
        return httpx.Response(404)

    conn, _ = social_accounts.complete_direct_oauth(
        "youtube",
        code="auth-code-123",
        state=started["state"],
        db_path=live_env["db_path"],
        transport=httpx.MockTransport(handler),
    )
    assert conn["account_name"] == "Persist Channel"


@pytest.mark.parametrize("platform,token_url_part", [
    ("youtube", "oauth2.googleapis.com/token"),
    ("tiktok", "open.tiktokapis.com/v2/oauth/token"),
    ("x", "api.twitter.com/2/oauth2/token"),
    ("linkedin", "linkedin.com/oauth/v2/accessToken"),
])
def test_oauth_token_refresh_across_platforms(live_env, platform, token_url_part):
    expired = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    conn = peakclips_db.upsert_social_connection(
        {
            "id": f"ref_{platform}",
            "engine": "direct",
            "platform": platform,
            "account_name": platform,
            "credentials": {
                "access_token": "old_expired_tok",
                "refresh_token": "refresh_tok_abc",
                "client_id": "cid",
                "client_secret": "csec",
            },
            "expires_at": expired,
        },
        connection_id=f"ref_{platform}",
        db_path=live_env["db_path"],
    )
    conn = peakclips_db.get_social_connection(conn["id"], include_secrets=True, db_path=live_env["db_path"])

    def handler(req: httpx.Request) -> httpx.Response:
        assert token_url_part in str(req.url)
        return httpx.Response(200, json={"access_token": "fresh_tok_xyz", "expires_in": 7200})

    tok = direct_pub.refresh_oauth_token(conn, db_path=live_env["db_path"], transport=httpx.MockTransport(handler))
    assert tok == "fresh_tok_xyz"
    reloaded = peakclips_db.get_social_connection(conn["id"], include_secrets=True, db_path=live_env["db_path"])
    assert reloaded["credentials"]["access_token"] == "fresh_tok_xyz"


@pytest.mark.parametrize("platform", ["x", "instagram", "facebook", "threads", "linkedin"])
def test_direct_publishing_all_oauth_platforms_supported(live_env, platform):
    calls: List[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        url = str(req.url)
        calls.append(f"{req.method} {url}")
        if "upload.twitter.com" in url:
            body = req.content.decode("utf-8", "ignore")
            if "INIT" in body or "command=INIT" in url or b"INIT" in req.content:
                return httpx.Response(200, json={"media_id_string": "x_med_1"})
            return httpx.Response(200, json={"media_id_string": "x_med_1", "processing_info": {"state": "succeeded"}})
        if "api.twitter.com/2/tweets" in url:
            return httpx.Response(201, json={"data": {"id": "tweet_99"}})
        if "graph.facebook.com" in url and "/media_publish" in url:
            return httpx.Response(200, json={"id": "ig_post_1"})
        if "graph.facebook.com" in url and "/media" in url:
            return httpx.Response(200, json={"id": "ig_container_1"})
        if "graph.facebook.com" in url and "/videos" in url:
            return httpx.Response(200, json={"id": "fb_vid_1"})
        if "graph.threads.net" in url and "/threads_publish" in url:
            return httpx.Response(200, json={"id": "th_post_1"})
        if "graph.threads.net" in url and "/threads" in url:
            return httpx.Response(200, json={"id": "th_container_1"})
        if "api.linkedin.com" in url and "registerUpload" in url:
            return httpx.Response(
                200,
                json={
                    "value": {
                        "asset": "urn:li:digitalmediaAsset:li_1",
                        "uploadMechanism": {
                            "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": {
                                "uploadUrl": "https://upload.linkedin.example/bin"
                            }
                        },
                    }
                },
            )
        if "upload.linkedin.example/bin" in url:
            return httpx.Response(201)
        if "api.linkedin.com" in url and "ugcPosts" in url:
            return httpx.Response(201, headers={"x-restli-id": "urn:li:share:123"}, json={"id": "urn:li:share:123"})
        return httpx.Response(200, json={"id": "ok"})

    future = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
    conn = {
        "id": f"conn_{platform}",
        "engine": "direct",
        "platform": platform,
        "external_id": "12345678",
        "credentials": {"access_token": "valid_tok"},
        "expires_at": future,
    }
    res = direct_pub.publish_direct_to_connection(
        conn,
        video_path=live_env["clip_path"],
        title="Direct Clip Title",
        caption="Testing direct video upload! #shorts",
        tags=["#shorts"],
        public_video_url="https://cdn.example/clip.mp4",
        db_path=live_env["db_path"],
        transport=httpx.MockTransport(handler),
    )
    assert res["platform"] == platform
    assert res["remote_id"]
    if platform == "x":
        assert any("upload.twitter.com" in c for c in calls)
    assert calls


def test_publish_retry_uses_max_auto_retries_before_failing(live_env):
    conn = social_accounts.connect_instant_channel(
        {"platform": "webhook", "account_name": "RetryHook", "webhook_url": "https://hooks.retry.example/ep"},
        db_path=live_env["db_path"],
    )
    calls = {"n": 0}

    def flakey_handler(req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] < 2:
            return httpx.Response(503, text="upstream busy")
        return httpx.Response(200, json={"ok": True})

    transport = httpx.MockTransport(flakey_handler)
    post = peakclips_db.enqueue_publish_post(
        {
            "job_id": "job_live_1",
            "clip_filename": "demo_clip_1.mp4",
            "clip_path": live_env["clip_path"],
            "connection_id": conn["id"],
            "engine": "direct",
            "platform": "webhook",
            "title": "Retry Clip",
            "caption": "Retry test",
            "status": "queued",
        },
        db_path=live_env["db_path"],
    )

    # First transient failure schedules retry instead of immediately dead-lettering
    first = social_publisher.dispatch_post(post["id"], db_path=live_env["db_path"], transport=transport)
    assert first["status"] == "scheduled"
    assert first["attempts"] == 1
    assert first.get("scheduled_at")

    # Second attempt succeeds
    second = social_publisher.dispatch_post(post["id"], db_path=live_env["db_path"], transport=transport)
    assert second["status"] == "published"
    assert second["attempts"] == 2
