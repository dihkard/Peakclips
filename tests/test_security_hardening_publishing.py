"""TDD security hardening suite for Studio, Publishing, SSRF, and Tenant Isolation."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

app_module = pytest.importorskip("app")
import peakclips.core.db as peakclips_db
import peakclips.publishing.accounts as social_accounts


@pytest.fixture()
def isolated_studio(tmp_path, monkeypatch):
    db_file = tmp_path / "studio_sec.db"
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


def test_cloud_mode_requires_auth_on_studio_routes(isolated_studio, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "1")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", True)

    async def _anon(_req):
        return None

    monkeypatch.setattr(app_module, "_user_from_request", _anon)

    for method, path, payload in (
        ("get", "/api/profiles", None),
        ("post", "/api/profiles", {"name": "Unauthorized"}),
        ("get", "/api/ai/config", None),
        ("post", "/api/ai/config", {"preset": "balanced"}),
        ("get", "/api/live/sessions", None),
        ("get", "/api/publish/settings", None),
        ("post", "/api/publish/settings", {"default_engine": "direct"}),
        ("post", "/api/publish/postiz/test", {"postiz_base_url": "https://example.com"}),
        ("get", "/api/publish/accounts", None),
        ("get", "/api/publish/queue", None),
        ("post", "/api/publish/queue", {"job_id": "j1", "clip_filename": "c.mp4"}),
    ):
        resp = _call(method, path, json=payload) if payload is not None else _call(method, path)
        assert resp.status_code == 401, f"{method.upper()} {path} returned {resp.status_code}"


def test_cloud_mode_isolates_profiles_connections_and_queue_by_owner(isolated_studio, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "1")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", True)
    current = {"user": SimpleNamespace(id="user-A")}

    async def _who(_req):
        return current["user"]

    monkeypatch.setattr(app_module, "_user_from_request", _who)

    # User A creates a profile, saves a webhook connection, and queues a clip inside OUTPUT_DIR
    r_prof = _call("post", "/api/profiles", json={"name": "Tenant A Creator"})
    assert r_prof.status_code == 200
    prof_id = r_prof.json()["profile"]["id"]

    monkeypatch.setattr(
        "peakclips.publishing.direct.validate_outbound_url",
        lambda url, **_kw: url,
        raising=False,
    )
    r_conn = _call(
        "post",
        "/api/publish/accounts/connect-instant",
        json={"platform": "webhook", "account_name": "A-Hook", "webhook_url": "https://hooks.a.example/clip", "verify": False},
    )
    assert r_conn.status_code == 200
    conn_id = r_conn.json()["connection"]["id"]

    job_dir = isolated_studio["out_root"] / "job-owner-a"
    job_dir.mkdir(parents=True)
    clip_file = job_dir / "clip_1.mp4"
    clip_file.write_bytes(b"video-data" * 500)
    r_q = _call(
        "post",
        "/api/publish/queue",
        json={
            "job_id": "job-owner-a",
            "clip_filename": "clip_1.mp4",
            "connection_ids": [conn_id],
            "mode": "draft",
        },
    )
    assert r_q.status_code == 200
    post_id = r_q.json()["posts"][0]["id"]

    # Switch to User B
    current["user"] = SimpleNamespace(id="user-B")
    assert _call("get", "/api/profiles").json()["profiles"] == []
    assert _call("delete", f"/api/profiles/{prof_id}").status_code == 404
    assert _call("get", "/api/publish/accounts").json()["connections"] == []
    assert _call("delete", f"/api/publish/accounts/{conn_id}").status_code == 404
    assert _call("get", "/api/publish/queue").json()["posts"] == []
    assert _call("delete", f"/api/publish/queue/{post_id}").status_code == 404


def test_postiz_test_does_not_leak_saved_key_to_arbitrary_base_url_and_blocks_ssrf(isolated_studio, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "0")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", False)

    social_accounts.save_publish_config(
        {"postiz_base_url": "http://localhost:4007/api/public/v1", "postiz_api_key": "super_secret_key"},
        db_path=isolated_studio["db_path"],
    )

    seen_auth = []

    class _FakeClient:
        def __init__(self, api_key, base_url=None, **_kw):
            seen_auth.append((api_key, base_url))

        def test_connection(self):
            return {"ok": True, "count": 0}

    monkeypatch.setattr(social_accounts, "PostizClient", _FakeClient)

    # SSRF target must be rejected
    for bad_url in (
        "http://169.254.169.254/latest/meta-data",
        "http://100.64.1.2/api/public/v1",
        "file:///etc/passwd",
    ):
        resp = _call("post", "/api/publish/postiz/test", json={"postiz_base_url": bad_url})
        assert resp.status_code == 400, bad_url

    # Changing postiz_base_url to another domain must NOT reuse saved postiz_api_key
    resp = _call(
        "post",
        "/api/publish/postiz/test",
        json={"postiz_base_url": "https://attacker.example.com/api/public/v1"},
    )
    assert resp.status_code == 400
    assert seen_auth == []


def test_ai_test_blocks_ssrf_and_key_exfiltration(isolated_studio, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "0")
    monkeypatch.setattr(app_module, "BILLING_ENABLED", False)
    peakclips_db.set_ai_setting("api_keys", {"openai": "sk-saved-secret"}, db_path=isolated_studio["db_path"])

    for bad_url in (
        "http://169.254.169.254/latest/meta-data",
        "http://100.100.100.200/v1",
        "ftp://example.com/v1",
    ):
        resp = _call(
            "post",
            "/api/ai/test",
            json={"provider": "openai", "api_key": "sk-test", "base_url": bad_url},
        )
        assert resp.status_code == 400, bad_url


def test_connect_instant_channel_enforces_url_safety(isolated_studio):
    with pytest.raises(ValueError):
        social_accounts.connect_instant_channel(
            {
                "platform": "discord",
                "account_name": "EvilDiscord",
                "webhook_url": "https://attacker.example.com/api/webhooks/1/2",
                "verify": False,
            },
            db_path=isolated_studio["db_path"],
        )

    with pytest.raises(ValueError):
        social_accounts.connect_instant_channel(
            {
                "platform": "webhook",
                "account_name": "MetadataSSRF",
                "webhook_url": "http://169.254.169.254/latest/meta-data",
                "verify": False,
            },
            db_path=isolated_studio["db_path"],
        )


def test_queue_rejects_arbitrary_clip_path_outside_output_dir(isolated_studio, tmp_path):
    outside_file = tmp_path / "outside_secret.mp4"
    outside_file.write_bytes(b"secret" * 500)

    conn = social_accounts.connect_instant_channel(
        {"platform": "telegram", "account_name": "TG", "bot_token": "123:abc", "chat_id": "@test", "verify": False},
        db_path=isolated_studio["db_path"],
    )
    resp = _call(
        "post",
        "/api/publish/queue",
        json={
            "job_id": "any-job",
            "clip_filename": "outside_secret.mp4",
            "clip_path": str(outside_file),
            "connection_ids": [conn["id"]],
            "mode": "draft",
        },
    )
    assert resp.status_code == 400


def test_live_and_job_routes_reject_path_traversal(isolated_studio):
    for method, url in (
        ("get", "/api/jobs/..%2F..%2Fetc/intelligence"),
        ("get", "/api/live/..%2F..%2Fetc/hls/index.m3u8"),
        ("get", "/api/live/..%2F..%2Fetc/clip/clip.mp4"),
    ):
        resp = _call(method, url)
        assert resp.status_code in (400, 404)
