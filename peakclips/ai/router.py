"""Multi-provider fast and free AI routing layer for Peakclips.

Supports Gemini, OpenRouter (including `:free` models and `openrouter/free`),
Groq, OpenAI, Anthropic Claude, and local OpenAI-compatible servers (Ollama,
LM Studio, vLLM) for both structured JSON outputs and multimodal vision calls,
with automatic fallback across configured providers.
"""

from __future__ import annotations

import base64
import json
import os
import re
import time
from typing import Any, Dict, List, Optional, Tuple, Type

import httpx
from pydantic import BaseModel

import peakclips.ai.llm_backend as llm_backend
import peakclips.core.db as peakclips_db

PROVIDER_ORDER = ("openrouter", "groq", "gemini", "openai", "claude", "local")

PROVIDERS: Dict[str, Dict[str, Any]] = {
    "openrouter": {
        "id": "openrouter",
        "name": "OpenRouter",
        "base_url": "https://openrouter.ai/api/v1",
        "env_key": "OPENROUTER_API_KEY",
        "header_key": "x-openrouter-key",
        "default_model": "openrouter/free",
        "default_vision_model": "google/gemma-4-31b-it:free",
        "free_models": [
            "openrouter/free",
            "google/gemma-4-31b-it:free",
            "google/gemma-4-26b-a4b-it:free",
            "qwen/qwen3.8-27b:free",
            "nvidia/nemotron-3-super-120b-a12b:free",
        ],
        "supports_free": True,
        "supports_vision": True,
    },
    "groq": {
        "id": "groq",
        "name": "Groq",
        "base_url": "https://api.groq.com/openai/v1",
        "env_key": "GROQ_API_KEY",
        "header_key": "x-groq-key",
        "default_model": "llama-3.3-70b-versatile",
        "default_vision_model": "qwen/qwen3.8-27b",
        "free_models": [
            "llama-3.3-70b-versatile",
            "llama-3.1-8b-instant",
            "qwen/qwen3.8-27b",
            "openai/gpt-oss-120b",
        ],
        "supports_free": True,
        "supports_vision": True,
    },
    "gemini": {
        "id": "gemini",
        "name": "Google Gemini",
        "base_url": "",
        "env_key": "GEMINI_API_KEY",
        "header_key": "x-gemini-key",
        "default_model": os.environ.get("GEMINI_MODEL") or "gemini-2.5-flash",
        "default_vision_model": os.environ.get("GEMINI_MODEL") or "gemini-2.5-flash",
        "free_models": [
            "gemini-2.5-flash",
            "gemini-3.5-flash-lite",
            "gemini-3.8-flash",
            "gemini-4-hydrogen",
        ],
        "supports_free": True,
        "supports_vision": True,
    },
    "openai": {
        "id": "openai",
        "name": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "env_key": "OPENAI_API_KEY",
        "header_key": "x-openai-key",
        "default_model": "gpt-4.1-mini",
        "default_vision_model": "gpt-4.1-mini",
        "free_models": [
            "gpt-5-nano",
            "gpt-5-mini",
            "gpt-4.1-mini",
            "gpt-4.1-nano",
            "gpt-4o-mini",
        ],
        "supports_free": False,
        "supports_vision": True,
    },
    "claude": {
        "id": "claude",
        "name": "Anthropic Claude",
        "base_url": "https://api.anthropic.com/v1",
        "env_key": "ANTHROPIC_API_KEY",
        "header_key": "x-claude-key",
        "default_model": "claude-haiku-5-5",
        "default_vision_model": "claude-sonnet-5-5",
        "free_models": [
            "claude-haiku-5-5",
            "claude-sonnet-5-5",
            "claude-opus-5-5",
            "claude-haiku-4-5",
        ],
        "supports_free": False,
        "supports_vision": True,
    },
    "local": {
        "id": "local",
        "name": "Local LLM (Ollama / LM Studio)",
        "base_url": "http://localhost:11434/v1",
        "env_key": "LLM_API_KEY",
        "header_key": "x-llm-api-key",
        "default_model": "",
        "default_vision_model": "",
        "free_models": [],
        "supports_free": True,
        "supports_vision": True,
    },
}

PRESETS: Dict[str, List[str]] = {
    "auto": ["gemini", "openrouter", "groq", "openai", "claude", "local"],
    "free": ["openrouter", "groq", "gemini", "local"],
    "fast": ["groq", "gemini", "openrouter", "openai", "claude"],
    "pro": ["gemini", "claude", "openai", "openrouter", "groq"],
    "local": ["local"],
}

_THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_OPENROUTER_CACHE: Dict[str, Any] = {"fetched_at": 0.0, "models": []}
_OPENROUTER_CACHE_TTL_SEC = 900.0


def _strip_reasoning_and_fences(raw: str) -> str:
    text = _THINK_RE.sub("", raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _extract_json_object(raw: str) -> Dict[str, Any]:
    cleaned = _strip_reasoning_and_fences(raw)
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        candidate = cleaned[start : end + 1]
        parsed = json.loads(candidate)
        if isinstance(parsed, dict):
            return parsed
    raise ValueError(f"Response did not contain a valid JSON object: {cleaned[:200]!r}")


def _mask_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 8:
        return "••••"
    return f"{secret[:4]}••••{secret[-4:]}"


def _read_db_ai_config() -> Dict[str, Any]:
    try:
        settings = peakclips_db.get_all_ai_settings()
    except Exception:
        return {}
    return settings if isinstance(settings, dict) else {}


def resolve_runtime_config(
    config_override: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Merge env, SQLite settings, request headers, and explicit overrides."""
    norm_headers = {str(k).lower(): str(v).strip() for k, v in (headers or {}).items() if v}
    db_cfg = _read_db_ai_config()

    env_cfg_raw = os.environ.get("PEAKCLIPS_AI_CONFIG", "").strip()
    env_json: Dict[str, Any] = {}
    if env_cfg_raw:
        try:
            loaded = json.loads(env_cfg_raw)
            if isinstance(loaded, dict):
                env_json = loaded
        except Exception:
            env_json = {}

    db_keys = db_cfg.get("api_keys") if isinstance(db_cfg.get("api_keys"), dict) else {}
    env_keys = env_json.get("api_keys") if isinstance(env_json.get("api_keys"), dict) else {}
    ovr_keys = (
        config_override.get("api_keys")
        if config_override and isinstance(config_override.get("api_keys"), dict)
        else {}
    )

    api_keys: Dict[str, str] = {}
    for pid, meta in PROVIDERS.items():
        header_val = norm_headers.get(meta["header_key"], "")
        val = (
            str(ovr_keys.get(pid) or "").strip()
            or header_val
            or str(env_keys.get(pid) or "").strip()
            or str(db_keys.get(pid) or "").strip()
            or str(os.environ.get(meta["env_key"], "")).strip()
        )
        if val:
            api_keys[pid] = val

    preset = (
        (config_override or {}).get("preset")
        or norm_headers.get("x-ai-preset")
        or env_json.get("preset")
        or db_cfg.get("preset")
        or os.environ.get("PEAKCLIPS_AI_PRESET", "")
        or "auto"
    )
    preset = str(preset).lower().strip()
    if preset not in PRESETS:
        preset = "auto"

    preferred_provider = (
        (config_override or {}).get("provider")
        or norm_headers.get("x-ai-provider")
        or env_json.get("provider")
        or db_cfg.get("provider")
        or os.environ.get("PEAKCLIPS_AI_PROVIDER", "")
        or ""
    )
    preferred_provider = str(preferred_provider).lower().strip()
    if preferred_provider and preferred_provider not in PROVIDERS:
        preferred_provider = ""

    custom_models = {}
    for src in (db_cfg.get("models"), env_json.get("models"), (config_override or {}).get("models")):
        if isinstance(src, dict):
            for k, v in src.items():
                if v and str(v).strip():
                    custom_models[str(k).lower()] = str(v).strip()

    explicit_model = (
        (config_override or {}).get("model")
        or norm_headers.get("x-ai-model")
        or env_json.get("model")
        or os.environ.get("PEAKCLIPS_AI_MODEL", "")
    )
    explicit_vision_model = (
        (config_override or {}).get("vision_model")
        or norm_headers.get("x-ai-vision-model")
        or env_json.get("vision_model")
        or os.environ.get("PEAKCLIPS_AI_VISION_MODEL", "")
    )

    local_base_url = (
        (config_override or {}).get("local_base_url")
        or norm_headers.get("x-llm-base-url")
        or env_json.get("local_base_url")
        or db_cfg.get("local_base_url")
        or os.environ.get("LLM_BASE_URL", "")
        or ""
    ).strip()

    local_model = (
        custom_models.get("local")
        or (config_override or {}).get("local_model")
        or env_json.get("local_model")
        or db_cfg.get("local_model")
        or os.environ.get("LLM_MODEL", "")
        or ""
    ).strip()
    if local_model:
        custom_models["local"] = local_model

    return {
        "preset": preset,
        "provider": preferred_provider,
        "model": str(explicit_model).strip(),
        "vision_model": str(explicit_vision_model).strip(),
        "models": custom_models,
        "api_keys": api_keys,
        "local_base_url": local_base_url,
    }


def provider_is_configured(provider_id: str, cfg: Dict[str, Any]) -> bool:
    if provider_id == "local":
        return bool(cfg.get("local_base_url")) or llm_backend.active()
    return bool(cfg.get("api_keys", {}).get(provider_id))


def candidate_chain(
    cfg: Optional[Dict[str, Any]] = None,
    *,
    require_vision: bool = False,
) -> List[str]:
    """Determine ordered list of configured provider IDs to attempt."""
    resolved = cfg or resolve_runtime_config()
    preset_list = list(PRESETS.get(resolved.get("preset", "auto"), PRESETS["auto"]))
    preferred = resolved.get("provider") or ""
    ordered: List[str] = []
    if preferred and preferred in PROVIDERS:
        ordered.append(preferred)
    for pid in preset_list:
        if pid not in ordered:
            ordered.append(pid)
    for pid in PROVIDER_ORDER:
        if pid not in ordered and resolved.get("preset") != "local":
            ordered.append(pid)

    configured = [pid for pid in ordered if provider_is_configured(pid, resolved)]
    if require_vision:
        configured = [pid for pid in configured if PROVIDERS[pid]["supports_vision"]]
    return configured


def select_model(
    provider_id: str,
    cfg: Dict[str, Any],
    *,
    has_images: bool = False,
) -> str:
    """Pick the appropriate model ID for a provider and modality."""
    models_map = cfg.get("models") or {}
    preferred_provider = cfg.get("provider") or ""
    if has_images:
        if cfg.get("vision_model") and (not preferred_provider or preferred_provider == provider_id):
            return cfg["vision_model"]
        vision_key = f"{provider_id}:vision"
        if models_map.get(vision_key):
            return models_map[vision_key]
    if cfg.get("model") and (not preferred_provider or preferred_provider == provider_id):
        return cfg["model"]
    if models_map.get(provider_id):
        return models_map[provider_id]
    meta = PROVIDERS[provider_id]
    if has_images:
        return meta["default_vision_model"] or meta["default_model"] or "local"
    return meta["default_model"] or "local"


def active(cfg: Optional[Dict[str, Any]] = None) -> bool:
    """Return True if at least one AI provider (remote or local) is configured."""
    return len(candidate_chain(cfg)) > 0


def build_child_env(
    base_env: Dict[str, str],
    cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, str]:
    """Serialize resolved AI config cleanly into child subprocess environment."""
    env = dict(base_env)
    resolved = cfg or resolve_runtime_config()
    api_keys = resolved.get("api_keys") or {}
    for pid, meta in PROVIDERS.items():
        if pid in api_keys and api_keys[pid]:
            env[meta["env_key"]] = api_keys[pid]
    if resolved.get("local_base_url"):
        env["LLM_BASE_URL"] = resolved["local_base_url"]
    if resolved.get("models", {}).get("local"):
        env["LLM_MODEL"] = resolved["models"]["local"]
    if resolved.get("models", {}).get("gemini"):
        env["GEMINI_MODEL"] = resolved["models"]["gemini"]
    env["PEAKCLIPS_AI_CONFIG"] = json.dumps(resolved)
    return env


def public_status(cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Return non-secret AI routing configuration for the UI and `/api/config`."""
    resolved = cfg or resolve_runtime_config()
    chain = candidate_chain(resolved)
    api_keys = resolved.get("api_keys") or {}
    providers_out: List[Dict[str, Any]] = []
    for pid in PROVIDER_ORDER:
        meta = PROVIDERS[pid]
        key_val = api_keys.get(pid, "")
        providers_out.append(
            {
                "id": pid,
                "name": meta["name"],
                "configured": provider_is_configured(pid, resolved),
                "maskedKey": _mask_secret(key_val),
                "activeModel": select_model(pid, resolved, has_images=False),
                "activeVisionModel": select_model(pid, resolved, has_images=True),
                "defaultModel": meta["default_model"],
                "freeModels": list(meta["free_models"]),
                "supportsFree": meta["supports_free"],
                "supportsVision": meta["supports_vision"],
                "baseUrl": resolved["local_base_url"] if pid == "local" else meta["base_url"],
            }
        )
    return {
        "preset": resolved.get("preset", "auto"),
        "provider": resolved.get("provider", ""),
        "activeChain": chain,
        "primaryProvider": chain[0] if chain else "",
        "localBaseUrl": resolved.get("local_base_url", ""),
        "providers": providers_out,
    }


# ---------------------------------------------------------------------------
# Provider transports
# ---------------------------------------------------------------------------


def _call_gemini(
    api_key: str,
    model_name: str,
    prompt: str,
    schema: Optional[Type[BaseModel]],
    images: Optional[List[bytes]] = None,
) -> Tuple[str, Dict[str, Any]]:
    from google import genai
    from google.genai import types as genai_types

    client = genai.Client(api_key=api_key)
    contents: Any = prompt
    if images:
        parts = [genai_types.Part.from_bytes(data=img, mime_type="image/jpeg") for img in images]
        contents = parts + [prompt]

    config = None
    if schema is not None:
        config = genai_types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=schema,
        )

    response = client.models.generate_content(
        model=model_name,
        contents=contents,
        config=config,
    )
    usage_meta = getattr(response, "usage_metadata", None)
    usage = {
        "prompt_tokens": int(getattr(usage_meta, "prompt_token_count", 0) or 0),
        "completion_tokens": int(getattr(usage_meta, "candidates_token_count", 0) or 0),
    }
    return response.text or "", usage


def _build_openai_messages(
    prompt: str,
    schema: Optional[Type[BaseModel]],
    images: Optional[List[bytes]],
) -> List[Dict[str, Any]]:
    system_msg = "You are a precise JSON assistant."
    if schema is not None:
        schema_json = json.dumps(schema.model_json_schema(), ensure_ascii=False)
        system_msg = (
            "Respond strictly with a single valid JSON object matching this JSON schema. "
            "Do not output markdown fences or explanatory prose.\n"
            f"JSON Schema: {schema_json}"
        )

    if images:
        user_content: Any = [
            {
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{base64.b64encode(img).decode('ascii')}"},
            }
            for img in images
        ] + [{"type": "text", "text": prompt}]
    else:
        user_content = prompt

    return [
        {"role": "system", "content": system_msg},
        {"role": "user", "content": user_content},
    ]


def _call_openai_compat(
    *,
    provider_id: str,
    base_url: str,
    api_key: str,
    model_name: str,
    prompt: str,
    schema: Optional[Type[BaseModel]],
    images: Optional[List[bytes]] = None,
    timeout: float = 90.0,
    transport: Optional[httpx.BaseTransport] = None,
) -> Tuple[str, Dict[str, Any]]:
    url = base_url.rstrip("/") + "/chat/completions"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    elif provider_id == "local":
        headers["Authorization"] = f"Bearer {os.environ.get('LLM_API_KEY', 'local')}"
    if provider_id == "openrouter":
        headers["HTTP-Referer"] = "https://peakclips.local"
        headers["X-Title"] = "Peakclips AI Studio"

    messages = _build_openai_messages(prompt, schema, images)
    payload: Dict[str, Any] = {
        "model": model_name,
        "messages": messages,
        "temperature": 0.2,
    }
    if schema is not None:
        if provider_id in ("openai",):
            payload["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": schema.__name__,
                    "strict": False,
                    "schema": schema.model_json_schema(),
                },
            }
        else:
            payload["response_format"] = {"type": "json_object"}

    with httpx.Client(timeout=timeout, transport=transport) as client:
        resp = client.post(url, headers=headers, json=payload)
        if resp.status_code == 400 and "response_format" in payload:
            fallback_payload = {k: v for k, v in payload.items() if k != "response_format"}
            resp = client.post(url, headers=headers, json=fallback_payload)
        resp.raise_for_status()
        body = resp.json()

    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError(f"{provider_id} returned no choices: {body}")
    message = choices[0].get("message") or {}
    content = message.get("content")
    if isinstance(content, list):
        content = "".join(
            str(part.get("text", ""))
            for part in content
            if isinstance(part, dict)
        )
    usage_raw = body.get("usage") or {}
    usage = {
        "prompt_tokens": int(usage_raw.get("prompt_tokens", 0) or 0),
        "completion_tokens": int(usage_raw.get("completion_tokens", 0) or 0),
    }
    return str(content or ""), usage


def _call_claude(
    *,
    api_key: str,
    model_name: str,
    prompt: str,
    schema: Optional[Type[BaseModel]],
    images: Optional[List[bytes]] = None,
    timeout: float = 90.0,
    transport: Optional[httpx.BaseTransport] = None,
) -> Tuple[str, Dict[str, Any]]:
    url = "https://api.anthropic.com/v1/messages"
    headers = {
        "x-api-key": api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    content_blocks: List[Dict[str, Any]] = []
    if images:
        for img in images:
            content_blocks.append(
                {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": "image/jpeg",
                        "data": base64.b64encode(img).decode("ascii"),
                    },
                }
            )
    content_blocks.append({"type": "text", "text": prompt})

    payload: Dict[str, Any] = {
        "model": model_name,
        "max_tokens": 4096,
        "temperature": 0.2,
        "messages": [{"role": "user", "content": content_blocks}],
    }
    if schema is not None:
        payload["tools"] = [
            {
                "name": "emit_structured_json",
                "description": "Emit the final response matching the required schema.",
                "input_schema": schema.model_json_schema(),
            }
        ]
        payload["tool_choice"] = {"type": "tool", "name": "emit_structured_json"}

    with httpx.Client(timeout=timeout, transport=transport) as client:
        resp = client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        body = resp.json()

    text_out = ""
    for block in body.get("content") or []:
        if not isinstance(block, dict):
            continue
        if block.get("type") == "tool_use" and isinstance(block.get("input"), dict):
            text_out = json.dumps(block["input"], ensure_ascii=False)
            break
        if block.get("type") == "text":
            text_out += str(block.get("text", ""))

    usage_raw = body.get("usage") or {}
    usage = {
        "prompt_tokens": int(usage_raw.get("input_tokens", 0) or 0),
        "completion_tokens": int(usage_raw.get("output_tokens", 0) or 0),
    }
    return text_out, usage


def _invoke_provider(
    *,
    provider_id: str,
    cfg: Dict[str, Any],
    prompt: str,
    schema: Optional[Type[BaseModel]],
    images: Optional[List[bytes]],
    model_override: Optional[str],
    timeout: float,
    transport: Optional[httpx.BaseTransport],
) -> Tuple[str, Dict[str, Any]]:
    has_images = bool(images)
    model_name = model_override or select_model(provider_id, cfg, has_images=has_images)
    api_key = (cfg.get("api_keys") or {}).get(provider_id, "")
    t0 = time.monotonic()

    if provider_id == "gemini":
        raw_text, usage = _call_gemini(api_key, model_name, prompt, schema, images=images)
    elif provider_id == "claude":
        raw_text, usage = _call_claude(
            api_key=api_key,
            model_name=model_name,
            prompt=prompt,
            schema=schema,
            images=images,
            timeout=timeout,
            transport=transport,
        )
    elif provider_id == "local":
        base_url = cfg.get("local_base_url") or llm_backend.base_url()
        raw_text, usage = _call_openai_compat(
            provider_id="local",
            base_url=base_url,
            api_key=api_key,
            model_name=model_name if model_name != "local" else (llm_backend.model_name() or "local-model"),
            prompt=prompt,
            schema=schema,
            images=images,
            timeout=timeout,
            transport=transport,
        )
    else:
        base_url = PROVIDERS[provider_id]["base_url"]
        raw_text, usage = _call_openai_compat(
            provider_id=provider_id,
            base_url=base_url,
            api_key=api_key,
            model_name=model_name,
            prompt=prompt,
            schema=schema,
            images=images,
            timeout=timeout,
            transport=transport,
        )

    elapsed_ms = int((time.monotonic() - t0) * 1000)
    return raw_text, {
        "provider": provider_id,
        "model": model_name,
        "prompt_tokens": usage.get("prompt_tokens", 0),
        "completion_tokens": usage.get("completion_tokens", 0),
        "elapsed_ms": elapsed_ms,
    }


def generate_json(
    prompt: str,
    schema: Type[BaseModel],
    *,
    task_role: str = "general",
    images: Optional[List[bytes]] = None,
    config: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    model_override: Optional[str] = None,
    timeout: float = 90.0,
    transport: Optional[httpx.BaseTransport] = None,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Run structured JSON generation with automatic multi-provider fallback."""
    resolved = config or resolve_runtime_config(headers=headers)
    chain = candidate_chain(resolved, require_vision=bool(images))
    if not chain:
        raise RuntimeError(
            "No AI provider configured for this task. Configure Gemini, OpenRouter, "
            "Groq, OpenAI, Claude, or a local LLM endpoint."
        )

    errors: List[str] = []
    for idx, pid in enumerate(chain):
        try:
            raw_text, usage = _invoke_provider(
                provider_id=pid,
                cfg=resolved,
                prompt=prompt,
                schema=schema,
                images=images,
                model_override=model_override if idx == 0 else None,
                timeout=timeout,
                transport=transport,
            )
            parsed = _extract_json_object(raw_text)
            validated = schema.model_validate(parsed).model_dump()
            usage["task_role"] = task_role
            return validated, usage
        except Exception as exc:
            errors.append(f"{pid}: {exc}")
            continue

    raise RuntimeError("All configured AI providers failed: " + " | ".join(errors))


def generate_text(
    prompt: str,
    *,
    images: Optional[List[bytes]] = None,
    config: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    model_override: Optional[str] = None,
    timeout: float = 60.0,
    transport: Optional[httpx.BaseTransport] = None,
) -> Tuple[str, Dict[str, Any]]:
    """Run plain text generation with multi-provider fallback."""
    resolved = config or resolve_runtime_config(headers=headers)
    chain = candidate_chain(resolved, require_vision=bool(images))
    if not chain:
        raise RuntimeError("No AI provider configured.")

    errors: List[str] = []
    for idx, pid in enumerate(chain):
        try:
            raw_text, usage = _invoke_provider(
                provider_id=pid,
                cfg=resolved,
                prompt=prompt,
                schema=None,
                images=images,
                model_override=model_override if idx == 0 else None,
                timeout=timeout,
                transport=transport,
            )
            cleaned = _THINK_RE.sub("", raw_text or "").strip()
            return cleaned, usage
        except Exception as exc:
            errors.append(f"{pid}: {exc}")
            continue

    raise RuntimeError("All configured AI providers failed: " + " | ".join(errors))


class _PingResponse(BaseModel):
    ok: bool
    reply: str = "pong"


def test_provider_connection(
    provider_id: str,
    *,
    api_key: str = "",
    model: str = "",
    base_url: str = "",
    transport: Optional[httpx.BaseTransport] = None,
) -> Dict[str, Any]:
    """Verify credentials and model responsiveness for Settings UI testing."""
    if provider_id not in PROVIDERS:
        raise ValueError(f"Unknown provider: {provider_id}")
    resolved = resolve_runtime_config()
    clean_key = (api_key or "").strip()
    if len(clean_key) >= 2 and clean_key[0] == clean_key[-1] and clean_key[0] in ("'", '"'):
        clean_key = clean_key[1:-1].strip()
    clean_model = (model or "").strip() or (resolved.get("models") or {}).get(provider_id, "")
    clean_base = (base_url or "").strip() or (resolved.get("local_base_url", "") if provider_id == "local" else "")
    cfg: Dict[str, Any] = {
        "preset": "auto",
        "provider": provider_id,
        "model": clean_model,
        "models": {provider_id: clean_model} if clean_model else {},
        "api_keys": {provider_id: clean_key} if clean_key else {},
        "local_base_url": clean_base,
    }
    if not provider_is_configured(provider_id, cfg):
        if not clean_key and resolved["api_keys"].get(provider_id):
            cfg["api_keys"][provider_id] = resolved["api_keys"][provider_id]
        if provider_id == "local" and not clean_base:
            cfg["local_base_url"] = resolved.get("local_base_url", "")
    if not provider_is_configured(provider_id, cfg):
        return {"ok": False, "provider": provider_id, "error": "API key or URL is not configured."}

    try:
        data, usage = generate_json(
            'Respond with JSON {"ok": true, "reply": "pong"} to verify connectivity.',
            _PingResponse,
            task_role="ping",
            config=cfg,
            timeout=25.0,
            transport=transport,
        )
        return {
            "ok": bool(data.get("ok", True)),
            "provider": usage.get("provider", provider_id),
            "model": usage.get("model", model),
            "elapsed_ms": usage.get("elapsed_ms", 0),
            "reply": data.get("reply", "pong"),
        }
    except Exception as exc:
        return {"ok": False, "provider": provider_id, "error": str(exc)}


def fetch_openrouter_free_models(
    *,
    force_refresh: bool = False,
    transport: Optional[httpx.BaseTransport] = None,
) -> List[Dict[str, Any]]:
    """Fetch live `:free` models from OpenRouter API with in-memory TTL cache."""
    now = time.monotonic()
    if (
        not force_refresh
        and _OPENROUTER_CACHE["models"]
        and (now - _OPENROUTER_CACHE["fetched_at"] < _OPENROUTER_CACHE_TTL_SEC)
    ):
        return list(_OPENROUTER_CACHE["models"])

    fallback = [
        {"id": mid, "name": mid, "context_length": 0, "supports_vision": "gemma" in mid}
        for mid in PROVIDERS["openrouter"]["free_models"]
    ]
    try:
        with httpx.Client(timeout=15.0, transport=transport) as client:
            resp = client.get("https://openrouter.ai/api/v1/models")
            resp.raise_for_status()
            rows = (resp.json() or {}).get("data") or []
    except Exception:
        return fallback

    free_items: List[Dict[str, Any]] = [
        {
            "id": "openrouter/free",
            "name": "OpenRouter Auto Free Router",
            "context_length": 128000,
            "supports_vision": True,
        }
    ]
    seen = {"openrouter/free"}
    for row in rows:
        if not isinstance(row, dict):
            continue
        mid = str(row.get("id") or "")
        pricing = row.get("pricing") or {}
        is_free = mid.endswith(":free") or (
            str(pricing.get("prompt", "")) in ("0", "0.0", "0.00")
            and str(pricing.get("completion", "")) in ("0", "0.0", "0.00")
        )
        if not mid or not is_free or mid in seen:
            continue
        seen.add(mid)
        arch = row.get("architecture") or {}
        modalities = arch.get("input_modalities") or []
        supports_vision = "image" in modalities or "vision" in mid.lower()
        free_items.append(
            {
                "id": mid,
                "name": str(row.get("name") or mid),
                "context_length": int(row.get("context_length") or 0),
                "supports_vision": supports_vision,
            }
        )

    _OPENROUTER_CACHE["fetched_at"] = now
    _OPENROUTER_CACHE["models"] = free_items
    return list(free_items)
