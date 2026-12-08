"""Managed 1-click HTTPS quick tunnel helper (cloudflared) for local OAuth callbacks."""

from __future__ import annotations

import atexit
import logging
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from typing import Any, Dict, Optional

import peakclips.publishing.config as publish_config

log = logging.getLogger("peakclips.tunnel")

_QUICK_TUNNEL_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com\b")

_LOCK = threading.Lock()
_PROC: Optional[subprocess.Popen] = None
_ACTIVE_URL: str = ""
_ACTIVE_TARGET: str = ""
_LAST_ERROR: str = ""
_URL_READY = threading.Event()


def extract_quick_tunnel_url(text: str) -> str:
    """Return a validated https://*.trycloudflare.com URL from cloudflared output, or ''."""
    match = _QUICK_TUNNEL_RE.search(str(text or ""))
    return match.group(0).rstrip("/") if match else ""


def is_cloudflared_available() -> bool:
    return bool(shutil.which("cloudflared"))


def _resolve_tunnel_target() -> str:
    explicit = str(os.environ.get("PEAKCLIPS_TUNNEL_TARGET") or "").strip().rstrip("/")
    if explicit:
        return explicit
    try:
        socket.gethostbyname("frontend")
        return "http://frontend:5175"
    except OSError:
        return "http://127.0.0.1:8000"


def _drain_tunnel_logs(proc: subprocess.Popen) -> None:
    global _ACTIVE_URL, _LAST_ERROR
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            found = extract_quick_tunnel_url(line)
            if found:
                with _LOCK:
                    _ACTIVE_URL = found
                    _LAST_ERROR = ""
                _URL_READY.set()
            elif "ERR" in line or "failed" in line.lower():
                with _LOCK:
                    if not _ACTIVE_URL:
                        _LAST_ERROR = line.strip()[:240]
    except Exception as exc:
        with _LOCK:
            if not _ACTIVE_URL:
                _LAST_ERROR = str(exc)
    finally:
        _URL_READY.set()


def get_tunnel_status() -> Dict[str, Any]:
    global _PROC, _ACTIVE_URL, _ACTIVE_TARGET
    with _LOCK:
        running = _PROC is not None and _PROC.poll() is None
        if not running and _PROC is not None:
            _PROC = None
            _ACTIVE_URL = ""
            _ACTIVE_TARGET = ""
        return {
            "available": is_cloudflared_available(),
            "running": running,
            "url": _ACTIVE_URL if running else "",
            "target": _ACTIVE_TARGET if running else _resolve_tunnel_target(),
            "error": _LAST_ERROR,
        }


def stop_quick_tunnel(
    *,
    clear_public_url: bool = True,
    db_path: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Terminate the active quick tunnel subprocess cleanly."""
    global _PROC, _ACTIVE_URL, _ACTIVE_TARGET, _LAST_ERROR
    proc_to_stop: Optional[subprocess.Popen] = None
    prev_url = ""
    with _LOCK:
        proc_to_stop = _PROC
        prev_url = _ACTIVE_URL
        _PROC = None
        _ACTIVE_URL = ""
        _ACTIVE_TARGET = ""
        _LAST_ERROR = ""
        _URL_READY.clear()

    if proc_to_stop is not None and proc_to_stop.poll() is None:
        try:
            proc_to_stop.terminate()
            proc_to_stop.wait(timeout=4)
        except Exception:
            try:
                proc_to_stop.kill()
            except Exception:
                pass

    if clear_public_url:
        cfg = publish_config.get_publish_config(include_secrets=False, db_path=db_path, owner_id=owner_id)
        cur = str(cfg.get("public_base_url") or "")
        if cur and (cur == prev_url or cur.endswith(".trycloudflare.com")):
            publish_config.save_publish_config({"public_base_url": ""}, db_path=db_path, owner_id=owner_id)

    return get_tunnel_status()


def start_quick_tunnel(
    *,
    timeout_seconds: float = 18.0,
    db_path: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Start a temporary Cloudflare Quick Tunnel for HTTPS local OAuth callbacks."""
    global _PROC, _ACTIVE_URL, _ACTIVE_TARGET, _LAST_ERROR

    binary = shutil.which("cloudflared")
    if not binary:
        raise RuntimeError(
            "cloudflared is not installed in the backend container. Rebuild Docker or set a manual HTTPS URL in Public Base URL."
        )

    with _LOCK:
        if _PROC is not None and _PROC.poll() is None and _ACTIVE_URL:
            return {
                "available": True,
                "running": True,
                "url": _ACTIVE_URL,
                "target": _ACTIVE_TARGET,
                "error": "",
            }

    stop_quick_tunnel(clear_public_url=False, db_path=db_path, owner_id=owner_id)
    target = _resolve_tunnel_target()

    with _LOCK:
        _LAST_ERROR = ""
        _ACTIVE_URL = ""
        _ACTIVE_TARGET = target
        _URL_READY.clear()
        _PROC = subprocess.Popen(
            [binary, "tunnel", "--no-autoupdate", "--url", target],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        proc = _PROC

    threading.Thread(target=_drain_tunnel_logs, args=(proc,), daemon=True).start()

    deadline = time.monotonic() + max(3.0, timeout_seconds)
    while time.monotonic() < deadline:
        _URL_READY.wait(timeout=0.4)
        with _LOCK:
            if _ACTIVE_URL:
                url = _ACTIVE_URL
                break
            if proc.poll() is not None:
                err = _LAST_ERROR or f"cloudflared exited with status {proc.returncode}"
                raise RuntimeError(f"Failed to start HTTPS quick tunnel: {err}")
    else:
        stop_quick_tunnel(clear_public_url=False, db_path=db_path, owner_id=owner_id)
        raise RuntimeError("Timed out waiting for Cloudflare Quick Tunnel HTTPS URL.")

    publish_config.save_publish_config({"public_base_url": url}, db_path=db_path, owner_id=owner_id)
    return {
        "available": True,
        "running": True,
        "url": url,
        "target": target,
        "error": "",
    }


atexit.register(lambda: stop_quick_tunnel(clear_public_url=False))
