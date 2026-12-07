"""Tests for Peakclips multi-provider AI router."""

import json
import httpx
import pytest
from pydantic import BaseModel

import peakclips.ai.router as ai_router


class _SampleSchema(BaseModel):
    title: str
    score: int


def test_resolve_runtime_config_precedence(tmp_path, monkeypatch):
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(tmp_path / "ai_test.db"))
    monkeypatch.setenv("OPENAI_API_KEY", "sk-env-openai")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-env")
    monkeypatch.setenv("PEAKCLIPS_AI_PRESET", "free")

    cfg = ai_router.resolve_runtime_config(
        headers={"X-OpenRouter-Key": "sk-or-header", "X-AI-Provider": "groq"},
        config_override={"api_keys": {"groq": "gsk-ovr"}},
    )
    assert cfg["api_keys"]["openrouter"] == "sk-or-header"
    assert cfg["api_keys"]["groq"] == "gsk-ovr"
    assert cfg["api_keys"]["openai"] == "sk-env-openai"
    assert cfg["provider"] == "groq"
    assert cfg["preset"] == "free"

    chain = ai_router.candidate_chain(cfg)
    assert chain[0] == "groq"
    assert "openrouter" in chain
    assert "openai" in chain


def test_openai_compat_and_openrouter_think_stripping():
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["headers"] = dict(request.headers)
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": '<think>internal reasoning</think>\n```json\n{"title": "Clutch Play", "score": 95}\n```'
                        }
                    }
                ],
                "usage": {"prompt_tokens": 120, "completion_tokens": 25},
            },
        )

    transport = httpx.MockTransport(handler)
    cfg = {
        "preset": "free",
        "provider": "openrouter",
        "models": {"openrouter": "openrouter/free"},
        "api_keys": {"openrouter": "sk-or-123"},
    }
    data, usage = ai_router.generate_json(
        "Rate this clip",
        _SampleSchema,
        task_role="score",
        config=cfg,
        transport=transport,
    )
    assert data == {"title": "Clutch Play", "score": 95}
    assert usage["provider"] == "openrouter"
    assert usage["model"] == "openrouter/free"
    assert captured["url"] == "https://openrouter.ai/api/v1/chat/completions"
    assert captured["headers"]["http-referer"] == "https://peakclips.local"


def test_claude_tool_use_and_vision_payload():
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["headers"] = dict(request.headers)
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "content": [
                    {
                        "type": "tool_use",
                        "name": "emit_structured_json",
                        "input": {"title": "Visual Reaction", "score": 88},
                    }
                ],
                "usage": {"input_tokens": 210, "output_tokens": 30},
            },
        )

    transport = httpx.MockTransport(handler)
    cfg = {
        "preset": "pro",
        "provider": "claude",
        "models": {"claude:vision": "claude-sonnet-5-5"},
        "api_keys": {"claude": "sk-ant-123"},
    }
    data, usage = ai_router.generate_json(
        "Inspect frames",
        _SampleSchema,
        images=[b"\xff\xd8\xff\xe0fakejpeg"],
        config=cfg,
        transport=transport,
    )
    assert data == {"title": "Visual Reaction", "score": 88}
    assert usage["provider"] == "claude"
    assert usage["model"] == "claude-sonnet-5-5"
    assert captured["headers"]["x-api-key"] == "sk-ant-123"
    msg_blocks = captured["body"]["messages"][0]["content"]
    assert msg_blocks[0]["type"] == "image"
    assert msg_blocks[0]["source"]["media_type"] == "image/jpeg"
    assert captured["body"]["tool_choice"]["name"] == "emit_structured_json"


def test_automatic_fallback_when_primary_provider_fails():
    attempts = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        attempts.append(url)
        if "openrouter.ai" in url:
            return httpx.Response(429, json={"error": "rate limited"})
        if "api.groq.com" in url:
            return httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": '{"title": "Saved by Groq", "score": 91}'}}],
                    "usage": {"prompt_tokens": 50, "completion_tokens": 12},
                },
            )
        return httpx.Response(500)

    transport = httpx.MockTransport(handler)
    cfg = {
        "preset": "free",
        "provider": "openrouter",
        "models": {},
        "api_keys": {"openrouter": "sk-or-1", "groq": "gsk-2"},
    }
    data, usage = ai_router.generate_json(
        "Analyze transcript",
        _SampleSchema,
        config=cfg,
        transport=transport,
    )
    assert data == {"title": "Saved by Groq", "score": 91}
    assert usage["provider"] == "groq"
    assert len(attempts) == 2


def test_response_format_400_fallback_retries_without_format():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        calls.append(body)
        if "response_format" in body:
            return httpx.Response(400, json={"error": "response_format not supported"})
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"title": "Plain JSON", "score": 77}'}}]},
        )

    transport = httpx.MockTransport(handler)
    cfg = {
        "preset": "free",
        "provider": "groq",
        "models": {},
        "api_keys": {"groq": "gsk-1"},
    }
    data, _ = ai_router.generate_json("Hi", _SampleSchema, config=cfg, transport=transport)
    assert data["score"] == 77
    assert "response_format" in calls[0]
    assert "response_format" not in calls[1]


def test_fetch_openrouter_free_models_filters_zero_cost():
    ai_router._OPENROUTER_CACHE["fetched_at"] = 0.0
    ai_router._OPENROUTER_CACHE["models"] = []

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "id": "paid/model-x",
                        "name": "Paid X",
                        "pricing": {"prompt": "0.0001", "completion": "0.0002"},
                        "context_length": 64000,
                    },
                    {
                        "id": "google/gemma-4-31b-it:free",
                        "name": "Gemma 4 31B Free",
                        "pricing": {"prompt": "0", "completion": "0"},
                        "context_length": 262144,
                        "architecture": {"input_modalities": ["text", "image"]},
                    },
                ]
            },
        )

    models = ai_router.fetch_openrouter_free_models(
        force_refresh=True,
        transport=httpx.MockTransport(handler),
    )
    ids = [m["id"] for m in models]
    assert "openrouter/free" in ids
    assert "google/gemma-4-31b-it:free" in ids
    assert "paid/model-x" not in ids
