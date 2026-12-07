"""Tests for peakclips_db SQLite persistence layer."""

import pytest

import peakclips.core.db as db


@pytest.fixture()
def tmp_db(tmp_path, monkeypatch):
    path = tmp_path / "peakclips_test.db"
    monkeypatch.setenv("PEAKCLIPS_DB_PATH", str(path))
    db.reset_init_cache(str(path))
    return str(path)


def test_creator_profile_crud(tmp_db):
    created = db.create_creator_profile(
        {
            "name": "Apex Highlights",
            "channel_handle": "@apexstream",
            "platform": "twitch",
            "niche": "gaming",
            "language": "ar",
            "tone_style": "high-energy",
            "focus_rules": "Prioritize clutch plays and funny chat reactions",
            "keywords": "clutch, ace, W, hype",
            "negative_rules": "Skip loading screens",
            "default_min_duration": 18,
            "default_max_duration": 45,
            "chat_lag_seconds": 3.5,
        }
    )
    assert created["name"] == "Apex Highlights"
    assert created["keywords"] == ["clutch", "ace", "W", "hype"]
    assert created["chat_lag_seconds"] == pytest.approx(3.5)

    fetched = db.get_creator_profile(created["id"])
    assert fetched is not None
    assert fetched["platform"] == "twitch"

    updated = db.update_creator_profile(
        created["id"],
        {"name": "Apex Clips Pro", "default_max_duration": 55},
    )
    assert updated["name"] == "Apex Clips Pro"
    assert updated["default_max_duration"] == 55

    all_profiles = db.list_creator_profiles()
    assert len(all_profiles) == 1

    assert db.delete_creator_profile(created["id"]) is True
    assert db.get_creator_profile(created["id"]) is None


def test_jobs_index_upsert_and_filter(tmp_db):
    rec = db.upsert_job_record(
        "job_123",
        {
            "title": "Podcast Ep 42",
            "source_url": "https://youtube.com/watch?v=abc",
            "source_type": "youtube",
            "status": "processing",
            "ai_provider": "openrouter",
            "ai_model": "google/gemini-2.0-flash-exp:free",
        },
    )
    assert rec["status"] == "processing"

    rec2 = db.upsert_job_record(
        "job_123",
        {
            "status": "done",
            "clips_count": 4,
            "episode_context": {"topic": "AI engineering", "chapters": [{"title": "Intro"}]},
            "signal_summary": {"chat_bursts": 3, "audio_peaks": 9},
        },
    )
    assert rec2["status"] == "done"
    assert rec2["clips_count"] == 4
    assert rec2["episode_context"]["topic"] == "AI engineering"
    assert rec2["signal_summary"]["chat_bursts"] == 3
    assert rec2["title"] == "Podcast Ep 42"

    done_jobs = db.list_job_records(status="done")
    assert len(done_jobs) == 1
    assert db.delete_job_record("job_123") is True


def test_live_sessions_and_cascade_clips(tmp_db):
    sess = db.create_live_session(
        {
            "title": "Evening Ranked Stream",
            "platform": "twitch",
            "source_url": "https://twitch.tv/streamer",
            "chat_source": "streamer",
            "auto_clip_enabled": True,
        }
    )
    assert sess["status"] == "starting"
    assert sess["auto_clip_enabled"] is True

    clip = db.create_live_clip(
        {
            "session_id": sess["session_id"],
            "title": "Insane 1v4 Clutch",
            "trigger_type": "chat_explosion",
            "stream_start_sec": 120.0,
            "stream_end_sec": 158.0,
            "overall_score": 0.94,
            "scores": {"hook": 0.9, "chat_explosion": 0.98},
        }
    )
    assert clip["duration_sec"] == pytest.approx(38.0)

    sess_after = db.get_live_session(sess["session_id"])
    assert sess_after["clips_created"] == 1

    updated_clip = db.update_live_clip(clip["clip_id"], {"status": "ready", "video_url": "/videos/x.mp4"})
    assert updated_clip["status"] == "ready"
    assert updated_clip["video_url"] == "/videos/x.mp4"

    clips = db.list_live_clips(sess["session_id"])
    assert len(clips) == 1


def test_ai_settings_roundtrip(tmp_db):
    db.set_ai_setting("default_preset", "free")
    db.set_ai_setting("fallback_chain", ["openrouter", "groq", "gemini"])
    assert db.get_ai_setting("default_preset") == "free"
    assert db.get_ai_setting("missing", "auto") == "auto"
    assert db.get_all_ai_settings() == {
        "default_preset": "free",
        "fallback_chain": ["openrouter", "groq", "gemini"],
    }
