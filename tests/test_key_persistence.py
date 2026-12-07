"""Tests for persistent API key storage, precedence, masking, and execution."""

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

import peakclips.ai.router as ai_router
import app as backend_app
import peakclips.core.db as peakclips_db
from live.worker import get_live_manager


@pytest.fixture()
def isolated_keys_env(tmp_path, monkeypatch):
    db_file = tmp_path / "keys_persist.db"
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(db_file))
    for k in (
        "GEMINI_API_KEY",
        "OPENROUTER_API_KEY",
        "GROQ_API_KEY",
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "UPLOAD_POST_API_KEY",
        "ELEVENLABS_API_KEY",
        "FAL_KEY",
        "PEAKCLIPS_AI_CONFIG",
    ):
        monkeypatch.delenv(k, raising=False)
    peakclips_db.reset_init_cache(str(db_file))
    yield db_file
    get_live_manager().stop_all()


def _fake_request(headers=None):
    norm = {str(k).lower(): str(v) for k, v in (headers or {}).items()}
    return SimpleNamespace(headers=norm)


def test_ai_keys_persist_survive_cache_reset_and_blank_drafts(isolated_keys_env):
    with TestClient(backend_app.app) as client:
        # Save quoted key with whitespace to verify sanitization.
        save_res = client.post(
            "/api/ai/config",
            json={
                "preset": "auto",
                "provider": "gemini",
                "api_keys": {"gemini": '  "AIza-test-gemini-98765"  '},
            },
        )
        assert save_res.status_code == 200
        body = save_res.json()
        gem = next(p for p in body["providers"] if p["id"] == "gemini")
        assert gem["configured"] is True
        assert gem["maskedKey"] == "AIza••••8765"

        # Sending blank draft or masked echo must NOT wipe the stored key.
        keep_res = client.post(
            "/api/ai/config",
            json={
                "preset": "free",
                "api_keys": {"gemini": "", "openrouter": "sk-or-••••1111"},
            },
        )
        assert keep_res.status_code == 200
        gem2 = next(p for p in keep_res.json()["providers"] if p["id"] == "gemini")
        assert gem2["configured"] is True

        # Simulate process/cache reload against same SQLite DB file.
        peakclips_db.reset_init_cache(str(isolated_keys_env))
        cfg_res = client.get("/api/config")
        assert cfg_res.status_code == 200
        assert "max-age=0" in cfg_res.headers.get("cache-control", "")
        ai_cfg = cfg_res.json()["aiRouter"]
        assert "gemini" in ai_cfg["activeChain"]

        resolved_key = asyncio.run(backend_app.resolve_gemini(_fake_request()))
        assert resolved_key == "AIza-test-gemini-98765"

        # Explicit clear removes the key cleanly.
        clr = client.post("/api/ai/config", json={"clear_api_keys": ["gemini"]})
        assert clr.status_code == 200
        gem3 = next(p for p in clr.json()["providers"] if p["id"] == "gemini")
        assert gem3["configured"] is False
        assert asyncio.run(backend_app.resolve_gemini(_fake_request())) is None


def test_saved_db_key_overrides_stale_env_and_works_in_router_test(isolated_keys_env, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-stale-env")
    peakclips_db.set_ai_setting("api_keys", {"openrouter": "sk-or-fresh-db-9999"})

    cfg = ai_router.resolve_runtime_config()
    assert cfg["api_keys"]["openrouter"] == "sk-or-fresh-db-9999"

    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["auth"] = request.headers.get("authorization")
        seen["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": '{"ok": true, "reply": "pong"}'}}],
                "usage": {"prompt_tokens": 5, "completion_tokens": 3},
            },
        )

    probe = ai_router.test_provider_connection(
        "openrouter",
        transport=httpx.MockTransport(handler),
    )
    assert probe["ok"] is True
    assert seen["auth"] == "Bearer sk-or-fresh-db-9999"


def test_service_keys_persist_mask_and_resolve(isolated_keys_env):
    with TestClient(backend_app.app) as client:
        post_res = client.post(
            "/api/settings/keys",
            json={
                "keys": {
                    "upload_post": "ey-up-secret-1234",
                    "elevenlabs": "sk_el_secret_5678",
                    "fal": "fal_secret_9012",
                },
                "upload_user_id": "creator_dihkard",
            },
        )
        assert post_res.status_code == 200
        st = post_res.json()
        assert st["upload_post"]["configured"] is True
        assert st["upload_post"]["maskedKey"] == "ey-u••••1234"
        assert st["elevenlabs"]["configured"] is True
        assert st["fal"]["configured"] is True
        assert st["uploadUserId"] == "creator_dihkard"

        # Raw secrets must never leak back over GET.
        get_res = client.get("/api/settings/keys")
        assert get_res.status_code == 200
        raw_text = get_res.text
        assert "ey-up-secret-1234" not in raw_text
        assert "sk_el_secret_5678" not in raw_text
        assert "fal_secret_9012" not in raw_text

        up_key, forced = asyncio.run(backend_app.resolve_upload_post(_fake_request()))
        assert up_key == "ey-up-secret-1234"
        assert forced is None
        assert backend_app._saved_service_key("elevenlabs", "ELEVENLABS_API_KEY") == "sk_el_secret_5678"
        assert backend_app._saved_service_key("fal", "FAL_KEY") == "fal_secret_9012"

        # Clear a single key without touching others.
        clr = client.post("/api/settings/keys", json={"clear_keys": ["fal"]})
        assert clr.status_code == 200
        assert clr.json()["fal"]["configured"] is False
        assert clr.json()["upload_post"]["configured"] is True


def test_resolve_gemini_never_uses_db_when_billing_enabled(isolated_keys_env, monkeypatch):
    peakclips_db.set_ai_setting("api_keys", {"gemini": "AIza-byok-should-ignore"})
    monkeypatch.setattr(backend_app, "BILLING_ENABLED", True)

    async def _no_user(_req):
        return None

    monkeypatch.setattr(backend_app, "_user_from_request", _no_user, raising=False)
    monkeypatch.setattr(
        backend_app,
        "managed_keys",
        SimpleNamespace(has_active_entitlement=lambda _u: False, gemini_key=lambda: "managed-k"),
    )
    assert asyncio.run(backend_app.resolve_gemini(_fake_request({"x-gemini-key": "byok"}))) is None
