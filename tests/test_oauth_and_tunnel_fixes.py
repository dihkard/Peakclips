"""TDD tests for local proxy origin resolution, Postiz env forwarding,
Upload-Post 1-click linking, quick HTTPS tunnel, and Auto-Publish MCP tools.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from starlette.requests import Request

app_module = pytest.importorskip("app")
import peakclips.core.db as peakclips_db
import peakclips.publishing.accounts as social_accounts
import peakclips.publishing.tunnel as publish_tunnel
from peakclips.api.auth import _request_origin


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "publish_fix.db"
    out_root = tmp_path / "output"
    out_root.mkdir()
    peakclips_db.reset_init_cache(str(db_file))
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(db_file))
    monkeypatch.setenv("OUTPUT_DIR", str(out_root))
    monkeypatch.setenv("BILLING_ENABLED", "0")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", False)
    return {"db_path": str(db_file), "out_root": out_root}


def _make_request(headers: dict[str, str], scheme: str = "http", netloc: str = "backend:8000") -> Request:
    raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()]
    host, _, port = netloc.partition(":")
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/publish/settings",
        "scheme": scheme,
        "server": (host, int(port or 80)),
        "headers": raw_headers,
    }
    return Request(scope)


def _call(method: str, path: str, **kw):
    async def _do():
        transport = httpx.ASGITransport(app=app_module.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://localhost:5175") as c:
            return await getattr(c, method)(path, **kw)

    return asyncio.run(_do())


def test_request_origin_never_leaks_internal_docker_host():
    # Vite proxy with changeOrigin=true overwrites Host to backend:8000 without x-forwarded-host.
    req_origin = _make_request({"host": "backend:8000", "origin": "http://localhost:5175"})
    assert _request_origin(req_origin) == "http://localhost:5175"

    # GET requests from browser often send Referer rather than Origin.
    req_ref = _make_request(
        {
            "host": "backend:8000",
            "referer": "https://quick-demo.trycloudflare.com/#app?tab=publish",
        }
    )
    assert _request_origin(req_ref) == "https://quick-demo.trycloudflare.com"

    # Reverse proxy x-forwarded-* headers take precedence when pointing to a real public/local host.
    req_fwd = _make_request(
        {
            "host": "backend:8000",
            "x-forwarded-host": "clip-app.trycloudflare.com, internal-proxy",
            "x-forwarded-proto": "https, http",
        }
    )
    assert _request_origin(req_fwd) == "https://clip-app.trycloudflare.com"

    # Even if an intermediate proxy forwards backend:8000 in x-forwarded-host, fallback to Origin.
    req_bad_fwd = _make_request(
        {
            "host": "backend:8000",
            "x-forwarded-host": "backend:8000",
            "origin": "http://localhost:5175",
        }
    )
    assert _request_origin(req_bad_fwd) == "http://localhost:5175"


def test_postiz_compose_forwards_oauth_provider_env_vars():
    compose_text = Path("docker-compose.postiz.yml").read_text(encoding="utf-8")
    required_vars = (
        "YOUTUBE_CLIENT_ID",
        "YOUTUBE_CLIENT_SECRET",
        "TIKTOK_CLIENT_ID",
        "TIKTOK_CLIENT_SECRET",
        "FACEBOOK_APP_ID",
        "FACEBOOK_APP_SECRET",
        "INSTAGRAM_APP_ID",
        "INSTAGRAM_APP_SECRET",
        "THREADS_APP_ID",
        "THREADS_APP_SECRET",
        "X_API_KEY",
        "X_API_SECRET",
        "LINKEDIN_CLIENT_ID",
        "LINKEDIN_CLIENT_SECRET",
    )
    for var in required_vars:
        assert f"{var}:" in compose_text, f"docker-compose.postiz.yml missing {var}"


def test_postiz_connect_url_rejects_undefined_or_empty_client_id(isolated_env, monkeypatch):
    class FakePostiz:
        def __init__(self, *args, **kwargs):
            pass

        def get_connect_url(self, provider: str) -> str:
            if provider == "instagram":
                return (
                    "https://www.facebook.com/v25.0/dialog/oauth?"
                    "client_id=undefined&redirect_uri=http%3A%2F%2Flocalhost%3A4007%2Fintegrations%2Fsocial%2Finstagram"
                )
            if provider == "youtube":
                return "https://accounts.google.com/o/oauth2/v2/auth?client_id=&response_type=code"
            return "https://accounts.google.com/o/oauth2/v2/auth?client_id=real-id-123&response_type=code"

    monkeypatch.setattr(social_accounts, "PostizClient", FakePostiz)

    bad_ig = _call("post", "/api/publish/postiz/connect-url", json={"provider": "instagram"})
    assert bad_ig.status_code == 400
    assert "FACEBOOK_APP_ID" in bad_ig.json()["detail"] or "INSTAGRAM_APP_ID" in bad_ig.json()["detail"]

    bad_yt = _call("post", "/api/publish/postiz/connect-url", json={"provider": "youtube"})
    assert bad_yt.status_code == 400
    assert "YOUTUBE_CLIENT_ID" in bad_yt.json()["detail"]

    ok_yt = _call("post", "/api/publish/postiz/connect-url", json={"provider": "youtube-ok"})
    assert ok_yt.status_code == 200
    assert "real-id-123" in ok_yt.json()["url"]


def test_upload_post_settings_and_one_click_connect_url(isolated_env, monkeypatch):
    # Saving upload_post key + user profile directly from Auto-Publish Settings should sync across studio.
    save_resp = _call(
        "post",
        "/api/publish/settings",
        json={"upload_post_api_key": "up_live_secret_123456", "upload_post_user_id": "creator_brand"},
    )
    assert save_resp.status_code == 200
    body = save_resp.json()
    assert body["upload_post_configured"] is True
    assert body["upload_post_user_id"] == "creator_brand"

    calls = []

    class FakeResponse:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload
            self.text = json.dumps(payload)

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url, headers=None, **kw):
            calls.append(("GET", url))
            return FakeResponse(
                200,
                {
                    "profiles": [
                        {
                            "username": "creator_brand",
                            "social_accounts": {"youtube": {"display_name": "Creator YT"}},
                        }
                    ]
                },
            )

        def post(self, url, headers=None, json=None, **kw):
            calls.append(("POST", url, json))
            if url.endswith("/uploadposts/users"):
                return FakeResponse(201, {"success": True, "username": json["username"]})
            if url.endswith("/uploadposts/users/generate-jwt"):
                return FakeResponse(200, {"access_url": "https://app.upload-post.com/connect?jwt=abc123"})
            return FakeResponse(404, {})

    monkeypatch.setattr(httpx, "Client", FakeClient)

    test_resp = _call("post", "/api/publish/upload-post/test", json={})
    assert test_resp.status_code == 200
    assert test_resp.json()["ok"] is True
    assert test_resp.json()["profiles"][0]["username"] == "creator_brand"

    conn_resp = _call("post", "/api/publish/upload-post/connect-url", json={"profile": "creator_brand"})
    assert conn_resp.status_code == 200
    assert conn_resp.json()["url"] == "https://app.upload-post.com/connect?jwt=abc123"


def test_quick_tunnel_url_extraction_and_validation():
    sample_log = (
        "2026-12-08T19:00:00Z INF +------------------------------------------------------------+\n"
        "2026-12-08T19:00:00Z INF |  https://warm-pine-peakclips.trycloudflare.com              |\n"
        "2026-12-08T19:00:00Z INF +------------------------------------------------------------+\n"
    )
    assert publish_tunnel.extract_quick_tunnel_url(sample_log) == "https://warm-pine-peakclips.trycloudflare.com"
    assert publish_tunnel.extract_quick_tunnel_url("http://insecure.trycloudflare.com") == ""
    assert publish_tunnel.extract_quick_tunnel_url("https://evil.example.com") == ""


def test_mcp_exposes_auto_publish_account_setup_and_queue_tools(isolated_env, temp_clip=None):
    # Connect an instant webhook channel directly and verify MCP tools inspect & queue it cleanly.
    saved = social_accounts.connect_instant_channel(
        {
            "platform": "webhook",
            "account_name": "n8n Automation",
            "webhook_url": "https://example.com/webhook/peakclips",
            "verify": False,
        },
        db_path=isolated_env["db_path"],
    )
    out_dir = isolated_env["out_root"] / "mcp-pub-job"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "clip_1.mp4").write_bytes(b"ftypmp42" + b"\x00" * 512)
    app_module.jobs["mcp-pub-job"] = {
        "status": "completed",
        "result": {"clips": [{"title": "MCP Clip", "filename": "clip_1.mp4", "video_url": "/videos/mcp-pub-job/clip_1.mp4"}]},
    }
    try:
        r_accts = _call(
            "post",
            "/mcp",
            json={"jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": {"name": "list_social_accounts", "arguments": {}}},
        )
        assert r_accts.status_code == 200
        accts_res = r_accts.json()["result"]
        assert accts_res["isError"] is False
        assert accts_res["structuredContent"]["connections"][0]["id"] == saved["id"]

        r_setup = _call(
            "post",
            "/mcp",
            json={"jsonrpc": "2.0", "id": 11, "method": "tools/call", "params": {"name": "get_publish_setup", "arguments": {}}},
        )
        assert r_setup.json()["result"]["isError"] is False
        assert "guides" in r_setup.json()["result"]["structuredContent"]

        r_q = _call(
            "post",
            "/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 12,
                "method": "tools/call",
                "params": {
                    "name": "queue_publish",
                    "arguments": {
                        "job_id": "mcp-pub-job",
                        "clip_filename": "clip_1.mp4",
                        "connection_ids": [saved["id"]],
                        "mode": "draft",
                        "title": "MCP Auto Post",
                    },
                },
            },
        )
        q_res = r_q.json()["result"]
        assert q_res["isError"] is False
        assert len(q_res["structuredContent"]["posts"]) == 1

        r_list = _call(
            "post",
            "/mcp",
            json={"jsonrpc": "2.0", "id": 13, "method": "tools/call", "params": {"name": "list_publish_queue", "arguments": {}}},
        )
        assert len(r_list.json()["result"]["structuredContent"]["posts"]) >= 1
    finally:
        app_module.jobs.pop("mcp-pub-job", None)
