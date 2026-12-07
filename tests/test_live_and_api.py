"""End-to-end tests for Peakclips API router, Creator Profiles, AI Hub, and Live Streamer Engine."""

import json
import os
import subprocess
import time

import pytest
from fastapi.testclient import TestClient

import app as backend_app
import peakclips.core.db as peakclips_db
from live.worker import get_live_manager


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    db_file = tmp_path / "peakclips_e2e.db"
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(db_file))
    monkeypatch.setenv("PEAKCLIPS_LIVE_DISABLE_ASR", "1")
    peakclips_db.reset_init_cache(str(db_file))
    yield tmp_path
    get_live_manager().stop_all()


def _create_live_sample_mp4(path, duration_sec: int = 12) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"testsrc=size=320x180:rate=25:duration={duration_sec}",
        "-f",
        "lavfi",
        "-i",
        f"sine=frequency=440:sample_rate=44100:duration={duration_sec}",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-c:a",
        "aac",
        str(path),
    ]
    subprocess.run(cmd, check=True, timeout=30)


def test_config_profiles_ai_and_chat_upload(isolated_env):
    with TestClient(backend_app.app) as client:
        cfg_res = client.get("/api/config")
        assert cfg_res.status_code == 200
        cfg = cfg_res.json()
        assert cfg["brand"] == "Peakclips"
        assert cfg["liveEngineEnabled"] is True
        assert cfg["aiRouter"] is not None

        # Creator profile CRUD
        prof_res = client.post(
            "/api/profiles",
            json={
                "name": "Kick Valorant",
                "platform": "kick",
                "niche": "gaming",
                "focus_rules": "1v3 clutches and Arabic hype chat",
                "keywords": ["clutch", "كفو", "جلد"],
                "chat_lag_seconds": 3.0,
            },
        )
        assert prof_res.status_code == 200
        pid = prof_res.json()["profile"]["id"]

        listed = client.get("/api/profiles").json()["profiles"]
        assert len(listed) == 1 and listed[0]["id"] == pid

        upd = client.put(f"/api/profiles/{pid}", json={"name": "Kick Val Pro", "platform": "kick"})
        assert upd.status_code == 200
        assert upd.json()["profile"]["name"] == "Kick Val Pro"

        # AI config save & masking
        save_ai = client.post(
            "/api/ai/config",
            json={
                "preset": "free",
                "provider": "openrouter",
                "models": {"openrouter": "google/gemma-4-31b-it:free"},
                "api_keys": {"openrouter": "sk-or-test-99991234"},
            },
        )
        assert save_ai.status_code == 200
        ai_state = save_ai.json()
        or_info = next(p for p in ai_state["providers"] if p["id"] == "openrouter")
        assert or_info["configured"] is True
        assert "••••" in or_info["maskedKey"]

        # Chat JSON replay upload
        chat_payload = json.dumps(
            [
                {"timestamp": 1.0, "author": "a1", "text": "hello"},
                {"timestamp": 10.0, "author": "a2", "text": "KEKW!!"},
                {"timestamp": 10.5, "author": "a3", "text": "مستحيل كفو!!"},
                {"timestamp": 11.0, "author": "a4", "text": "POGGERS CLIP"},
            ]
        ).encode("utf-8")
        up = client.post(
            "/api/chat/upload",
            files={"file": ("stream_chat.json", chat_payload, "application/json")},
        )
        assert up.status_code == 200
        up_json = up.json()
        assert up_json["total_messages"] == 4
        assert os.path.exists(up_json["chat_file"])

        # Delete profile cleanly
        assert client.delete(f"/api/profiles/{pid}").status_code == 200


def test_local_history_and_intelligence_report(isolated_env, tmp_path):
    meta_file = tmp_path / "demo_metadata.json"
    meta_file.write_text(
        json.dumps(
            {
                "episode_context": {"topic": "Tech Podcast", "narrative_arc": "Founder builds local AI clipper."},
                "signal_summary": {"audio_peaks": 4, "chat_bursts": 2},
                "signal_timeline": [{"t": 0.0, "audio": 0.2, "chat": 0.9, "fused": 0.78}],
                "chat_bursts": [{"peak_sec": 45.0, "explosion_score": 88.0}],
                "shorts": [{"start": 40.0, "end": 58.0, "scores": {"overall": 91.0, "chat_explosion": 88.0}}],
            }
        ),
        encoding="utf-8",
    )
    peakclips_db.upsert_job_record(
        "job_intel_1",
        {
            "title": "Demo Episode",
            "status": "completed",
            "clips_count": 1,
            "metadata_path": str(meta_file),
        },
    )

    with TestClient(backend_app.app) as client:
        hist = client.get("/api/history/local").json()
        assert any(j["job_id"] == "job_intel_1" for j in hist["jobs"])

        intel = client.get("/api/jobs/job_intel_1/intelligence")
        assert intel.status_code == 200
        body = intel.json()
        assert body["episode_context"]["topic"] == "Tech Podcast"
        assert body["chat_bursts"][0]["explosion_score"] == 88.0
        assert body["shorts"][0]["scores"]["overall"] == 91.0


def test_live_stream_ingest_chat_explosion_websocket_and_instant_clip(isolated_env, tmp_path):
    sample_src = tmp_path / "live_sample.mp4"
    _create_live_sample_mp4(sample_src, duration_sec=12)

    with TestClient(backend_app.app) as client:
        start_res = client.post(
            "/api/live/start",
            json={
                "title": "Automated Live Test",
                "platform": "local_file",
                "source_url": str(sample_src),
                "chat_source": "simulator",
                "auto_clip_enabled": False,
                "output_format": "horizontal",
                "realtime_pacing": False,
            },
        )
        assert start_res.status_code == 200
        sess = start_res.json()["session"]
        sid = sess["session_id"]

        # Wait until FFmpeg writes initial completed TS segments + index.m3u8.
        deadline = time.time() + 15.0
        snap = None
        while time.time() < deadline:
            r = client.get(f"/api/live/{sid}").json()
            if r["buffered_seconds"] >= 8.0 and os.path.exists(os.path.join(sess["buffer_dir"], "index.m3u8")):
                snap = r
                break
            time.sleep(0.4)
        assert snap is not None and snap["buffered_seconds"] >= 8.0

        # Check live HLS playlist endpoint.
        hls_res = client.get(f"/api/live/{sid}/hls/index.m3u8")
        assert hls_res.status_code == 200
        assert "#EXTM3U" in hls_res.text

        # Open WebSocket telemetry stream, simulate Arabic hype burst, and confirm live tick & clip events.
        with client.websocket_connect(f"/ws/live/{sid}") as ws:
            first_pkt = ws.receive_json()
            assert first_pkt["type"] == "snapshot"

            sim_res = client.post(
                f"/api/live/{sid}/simulate-chat",
                json={"burst_preset": "hype_ar", "burst_count": 20},
            )
            assert sim_res.status_code == 200
            assert sim_res.json()["injected"] == 20

            clip_res = client.post(
                f"/api/live/{sid}/clip-now",
                json={"lookback_seconds": 8.0, "title": "Instant Clutch Capture"},
            )
            assert clip_res.status_code == 200
            clip_id = clip_res.json()["clip"]["clip_id"]

            saw_ready = False
            saw_chat_heat = False
            ws_deadline = time.time() + 20.0
            while time.time() < ws_deadline and not (saw_ready and saw_chat_heat):
                pkt = ws.receive_json()
                if pkt.get("type") == "tick" and float(pkt.get("chat_explosion", 0.0)) >= 35.0:
                    saw_chat_heat = True
                if pkt.get("type") == "clip_ready" and pkt.get("clip", {}).get("clip_id") == clip_id:
                    saw_ready = True

            assert saw_chat_heat
            assert saw_ready

        # Verify generated clip asset & Peakclips compatible metadata are on disk and fetchable.
        after = client.get(f"/api/live/{sid}").json()
        assert len(after["clips"]) >= 1
        c = after["clips"][0]
        assert c["status"] == "ready"
        assert os.path.exists(c["video_path"])
        clip_http = client.get(c["video_url"])
        assert clip_http.status_code == 200
        assert len(clip_http.content) > 5000

        stop_res = client.post(f"/api/live/{sid}/stop")
        assert stop_res.status_code == 200
        assert stop_res.json()["session"]["status"] == "stopped"
