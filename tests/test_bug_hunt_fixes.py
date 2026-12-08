"""Regression tests for security and multi-tenant isolation findings."""

from __future__ import annotations

import asyncio
import importlib
import json
import os
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

app_module = pytest.importorskip("app")
import peakclips.core.db as peakclips_db
import peakclips.publishing.accounts as social_accounts
import peakclips.publishing.direct as social_direct
import peakclips.publishing.oauth as social_oauth
import peakclips.publishing.postiz as social_postiz
import peakclips.publishing.publisher as social_publisher
import serve as serve_module


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    db_file = tmp_path / "bug_hunt.db"
    out_root = tmp_path / "output"
    out_root.mkdir()
    peakclips_db.reset_init_cache(str(db_file))
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(db_file))
    monkeypatch.setenv("OUTPUT_DIR", str(out_root))
    return {"db_path": str(db_file), "out_root": out_root}


def _call(method: str, path: str, **kw):
    async def _do():
        transport = httpx.ASGITransport(app=app_module.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as c:
            return await getattr(c, method)(path, **kw)

    return asyncio.run(_do())


def test_serve_does_not_default_forwarded_allow_ips_to_wildcard(monkeypatch):
    monkeypatch.delenv("FORWARDED_ALLOW_IPS", raising=False)
    importlib.reload(serve_module)
    assert serve_module._forwarded_allow_ips() != "*"
    assert "127.0.0.1" in serve_module._forwarded_allow_ips()

    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "10.0.0.5")
    assert serve_module._forwarded_allow_ips() == "10.0.0.5"


def test_handle_job_auto_publish_isolates_owner_connections_and_webhook(isolated_env, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "1")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", True)
    monkeypatch.setattr(
        "peakclips.publishing.direct.validate_outbound_url",
        lambda url, **_kw: url,
        raising=False,
    )
    monkeypatch.setattr(
        "peakclips.publishing.config.security_utils.validate_outbound_url",
        lambda url, **_kw: url,
        raising=False,
    )

    conn_a = social_accounts.connect_instant_channel(
        {
            "platform": "webhook",
            "account_name": "TenantA-Hook",
            "webhook_url": "https://a.example.com/hook",
            "verify": False,
        },
        db_path=isolated_env["db_path"],
        owner_id="user-A",
    )
    conn_b = social_accounts.connect_instant_channel(
        {
            "platform": "webhook",
            "account_name": "TenantB-Hook",
            "webhook_url": "https://b.example.com/hook",
            "verify": False,
        },
        db_path=isolated_env["db_path"],
        owner_id="user-B",
    )
    social_accounts.save_publish_config(
        {"webhook_url": "https://global.example.com/hook", "auto_publish": {"enabled": True}},
        db_path=isolated_env["db_path"],
        owner_id=None,
    )
    social_accounts.save_publish_config(
        {"webhook_url": "https://user-b-global.example.com/hook", "auto_publish": {"enabled": True, "webhook_enabled": True}},
        db_path=isolated_env["db_path"],
        owner_id="user-B",
    )

    job_dir = isolated_env["out_root"] / "job-b-1"
    job_dir.mkdir(parents=True)
    clip_file = job_dir / "clip_1.mp4"
    clip_file.write_bytes(b"mp4bytes" * 600)

    seen_urls = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        return httpx.Response(200, json={"ok": True})

    transport = httpx.MockTransport(handler)
    job = {
        "status": "completed",
        "user_id": "user-B",
        "output_dir": str(job_dir),
        "auto_publish": {"enabled": True, "mode": "now", "use_ai": False, "webhook_enabled": True},
        "result": {
            "clips": [
                {
                    "filename": "clip_1.mp4",
                    "video_url": "/videos/job-b-1/clip_1.mp4",
                    "title": "B Clip",
                    "overall_score": 9.1,
                }
            ]
        },
    }
    res = social_publisher.handle_job_auto_publish(
        "job-b-1",
        job,
        db_path=isolated_env["db_path"],
        transport=transport,
    )

    assert res["queued"] == 1
    assert "https://a.example.com/hook" not in seen_urls
    assert "https://global.example.com/hook" not in seen_urls
    assert seen_urls == ["https://b.example.com/hook", "https://user-b-global.example.com/hook"]
    assert res["posts"][0]["connection_id"] == conn_b["id"]
    assert peakclips_db.get_record_owner("publish_queue", res["posts"][0]["id"], db_path=isolated_env["db_path"]) == "user-B"

    # An unowned cloud job must never spray across arbitrary tenants' social connections
    res_unowned = social_publisher.handle_job_auto_publish(
        "job-unowned",
        {
            "status": "completed",
            "output_dir": str(job_dir),
            "auto_publish": {"enabled": True, "mode": "now", "use_ai": False},
            "result": job["result"],
        },
        db_path=isolated_env["db_path"],
        transport=transport,
    )
    assert res_unowned["queued"] == 0


def test_connect_instant_channel_blocks_cross_tenant_id_overwrite(isolated_env, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "1")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", True)
    current = {"user": SimpleNamespace(id="user-A")}

    async def _who(_req):
        return current["user"]

    monkeypatch.setattr(app_module, "_user_from_request", _who)
    monkeypatch.setattr(
        "peakclips.publishing.direct.validate_outbound_url",
        lambda url, **_kw: url,
        raising=False,
    )

    r_a = _call(
        "post",
        "/api/publish/accounts/connect-instant",
        json={
            "id": "custom_a_hook",
            "platform": "webhook",
            "account_name": "Victim Hook",
            "webhook_url": "https://victim.example.com/hook",
            "verify": False,
        },
    )
    assert r_a.status_code == 200

    # User B tries to overwrite User A's connection id
    current["user"] = SimpleNamespace(id="user-B")
    r_b = _call(
        "post",
        "/api/publish/accounts/connect-instant",
        json={
            "id": "custom_a_hook",
            "platform": "webhook",
            "account_name": "Attacker Hijacked",
            "webhook_url": "https://attacker.example.com/steal",
            "verify": False,
        },
    )
    assert r_b.status_code == 404

    stored = peakclips_db.get_social_connection("custom_a_hook", include_secrets=True, db_path=isolated_env["db_path"])
    assert stored is not None
    assert stored["credentials"]["target_url"] == "https://victim.example.com/hook"
    assert peakclips_db.get_record_owner("social_connections", "custom_a_hook", db_path=isolated_env["db_path"]) == "user-A"


def test_oauth_callback_blocks_open_redirect_and_wildcard_postmessage(isolated_env, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "0")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", False)

    social_accounts.save_publish_config(
        {"oauth_apps": {"youtube": {"client_id": "cid", "client_secret": "csec"}}},
        db_path=isolated_env["db_path"],
    )
    start_resp = _call("get", "/api/publish/oauth/youtube/start?return_url=//evil.example.com/phish")
    assert start_resp.status_code == 200
    state = start_resp.json()["state"]

    # Force direct completion via mocked complete_direct_oauth to verify callback HTML sanitizer
    def _fake_complete(platform, *, code, state, expected_owner_id=None):
        saved_state = social_oauth._OAUTH_PENDING.pop(state, {})
        return {"platform": "youtube", "account_name": "YT"}, str(saved_state.get("return_url") or "/#app?tab=publish")

    monkeypatch.setattr(social_accounts, "complete_direct_oauth", _fake_complete)
    cb_resp = _call("get", f"/api/publish/oauth/youtube/callback?code=abc&state={state}")
    assert cb_resp.status_code == 200
    body = cb_resp.text
    assert "evil.example.com" not in body
    assert "window.location.origin" in body
    assert "postMessage" in body
    assert ",'*')" not in body


def test_postiz_rewrite_ignores_query_substring_and_webhook_enforces_dispatch_ssrf(isolated_env, monkeypatch):
    monkeypatch.setenv("POSTIZ_INTERNAL_URL", "http://postiz:5000/api/public/v1")
    evil_client = social_postiz.PostizClient("k", "https://attacker.example.com/?q=localhost:4007")
    assert evil_client.base_url.startswith("https://attacker.example.com")

    local_client = social_postiz.PostizClient("k", "http://localhost:4007/api/public/v1")
    assert local_client.base_url == "http://postiz:5000/api/public/v1"

    # Webhook dispatch under BILLING_ENABLED=1 must block private/metadata targets at dispatch time
    monkeypatch.setenv("BILLING_ENABLED", "1")
    conn = {
        "id": "w1",
        "engine": "direct",
        "platform": "webhook",
        "credentials": {"target_url": "http://169.254.169.254/latest/meta-data", "secret": ""},
    }
    with pytest.raises(Exception):
        social_direct.publish_direct_to_connection(
            conn,
            video_path=None,
            title="t",
            caption="c",
            tags=[],
            db_path=isolated_env["db_path"],
        )


def test_live_start_does_not_leak_request_api_key_into_process_environ(isolated_env, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "0")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    captured = {}

    class _FakeMgr:
        def start_session(self, payload, **_kw):
            captured["ai_config"] = _kw.get("ai_config")
            return {"session_id": "live_test_1", "status": "starting"}

    monkeypatch.setattr("peakclips.api.live.get_live_manager", lambda: _FakeMgr())
    resp = _call(
        "post",
        "/api/live/start",
        headers={"X-Gemini-Key": "caller-private-gemini-key"},
        json={"title": "Test", "platform": "twitch", "source_url": ""},
    )
    assert resp.status_code == 200
    assert os.environ.get("GEMINI_API_KEY") is None
    assert (captured.get("ai_config") or {}).get("api_keys", {}).get("gemini") == "caller-private-gemini-key"
