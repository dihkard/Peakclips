"""Tests for Peakclips signals, Chat Explosion detector, and Content Intelligence."""

import json
import subprocess

import pytest

from intelligence.chat_signals import (
    ChatExplosionDetector,
    ChatMessage,
    StreamingChatExplosionTracker,
    analyze_vod_chat,
    load_vod_chat_file,
    score_message_hype,
)
from intelligence.clip_intelligence import (
    build_signal_rich_scoring_context,
    enrich_clips_intelligence,
    rank_windows_with_signals,
    suggest_context_stitch,
)
from intelligence.context_engine import (
    build_episode_context,
    format_creator_context,
)
from intelligence.signals import (
    build_multimodal_timeline,
    compute_audio_energy_profile,
    compute_speech_dynamics,
    compute_visual_motion_profile,
    extract_window_keyframes,
)


def _synth_test_video(path) -> None:
    """Create a 10s video: quiet audio 0-5s, loud 660Hz burst + color change 5-10s."""
    cmd = [
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=320x180:d=5",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=320x180:d=5",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=220:sample_rate=16000:duration=5",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=660:sample_rate=16000:duration=5",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0[vout];"
        "[2:a]volume=0.02[a0];[3:a]volume=0.85[a1];[a0][a1]concat=n=2:v=0:a=1[aout]",
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-c:a",
        "aac",
        str(path),
    ]
    subprocess.run(cmd, check=True, timeout=30)


def test_real_audio_visual_signals_and_keyframes(tmp_path):
    vid = tmp_path / "synth.mp4"
    _synth_test_video(vid)

    audio = compute_audio_energy_profile(str(vid), 10.0)
    assert len(audio) == 10
    quiet_avg = sum(b["rms"] for b in audio[:4]) / 4.0
    loud_avg = sum(b["rms"] for b in audio[5:9]) / 4.0
    assert loud_avg > quiet_avg * 5.0
    assert max(b["score"] for b in audio[5:9]) > max(b["score"] for b in audio[:4])

    visual = compute_visual_motion_profile(str(vid), 10.0, scenes=[(0.0, 5.0), (5.0, 10.0)])
    assert len(visual) == 10
    # Scene transition at 5s creates cut/motion spike near t=4..6.
    assert max(b["score"] for b in visual[4:7]) > 0.3

    frames = extract_window_keyframes(str(vid), [1.0, 6.0], max_width=240)
    assert len(frames) == 2
    assert frames[0][:2] == b"\xff\xd8"


def test_chat_explosion_detector_with_lag_and_bilingual_hype():
    msgs = []
    # Baseline steady chat from 0..40s (~0.5 msg/s).
    for sec in range(0, 40, 2):
        msgs.append(ChatMessage(timestamp=float(sec), author=f"user_{sec % 4}", text="nice stream"))

    # Sudden chat explosion at chat timestamps 46..52s (corresponds to stream ~42..48s with 4s lag!).
    burst_texts = [
        "KEKW NO WAY CLUTCH",
        "مستحيل والله اسطوري",
        "POGGERS CLIP IT",
        "ههههههه كفو يا وحش",
        "WHAT DID I JUST SEE?!?!",
        "OMEGALUL INSANE",
        "جلد مو طبيعي 🔥🔥",
        "CLIP THAT RIGHT NOW",
    ]
    for i in range(40):
        t = 46.0 + (i % 6) * 0.8 + (i * 0.02)
        msgs.append(
            ChatMessage(
                timestamp=t,
                author=f"viewer_{i % 30}",
                text=burst_texts[i % len(burst_texts)],
                emotes=2,
            )
        )

    detector = ChatExplosionDetector(lag_seconds=4.0)
    report = detector.analyze(msgs, duration=60.0)
    assert report["total_messages"] == len(msgs)
    assert report["peak_explosion_score"] >= 65.0
    assert len(report["bursts"]) >= 1
    top_burst = report["bursts"][0]
    # Lag shift means peak aligns near 42..48s instead of 50+s.
    assert 40.0 <= top_burst["peak_sec"] <= 49.0
    assert top_burst["unique_authors"] >= 15
    assert len(top_burst["top_messages"]) >= 3


def test_score_message_hype_and_vod_loaders(tmp_path):
    s_ar, hits_ar = score_message_hype("مستحيل والله كفوو 😂😂")
    assert s_ar >= 0.7
    assert len(hits_ar) >= 2

    yt_chat = tmp_path / "sample.live_chat.json"
    rows = [
        json.dumps(
            {
                "replayChatItemAction": {
                    "videoOffsetTimeMsec": "12500",
                    "actions": [
                        {
                            "addChatItemAction": {
                                "item": {
                                    "liveChatTextMessageRenderer": {
                                        "authorName": {"simpleText": "Omar"},
                                        "message": {"runs": [{"text": "POGGERS كفو"}]},
                                    }
                                }
                            }
                        }
                    ],
                }
            }
        ),
        json.dumps(
            {
                "replayChatItemAction": {
                    "videoOffsetTimeMsec": "13200",
                    "actions": [
                        {
                            "addChatItemAction": {
                                "item": {
                                    "liveChatTextMessageRenderer": {
                                        "authorName": {"simpleText": "Alex"},
                                        "message": {"runs": [{"text": "INSANE CLUTCH!!"}]},
                                    }
                                }
                            }
                        }
                    ],
                }
            }
        ),
    ]
    yt_chat.write_text("\n".join(rows), encoding="utf-8")
    loaded = load_vod_chat_file(str(yt_chat))
    assert len(loaded) == 2
    assert loaded[0].author == "Omar"
    assert loaded[0].timestamp == pytest.approx(12.5)
    report = analyze_vod_chat(str(yt_chat), duration=20.0)
    assert report["total_messages"] == 2


def test_streaming_chat_explosion_tracker():
    tracker = StreamingChatExplosionTracker(lag_seconds=3.5)
    for t in range(0, 30, 2):
        tracker.push(ChatMessage(timestamp=float(t), author="a1", text="hello"))
    quiet_snap = tracker.snapshot(30.0)
    assert quiet_snap["explosion_score"] < 40.0

    for i in range(28):
        tracker.push(
            ChatMessage(
                timestamp=31.0 + i * 0.1,
                author=f"chatter_{i}",
                text="KEKW OMEGALUL INSANE!!",
                emotes=1,
            )
        )
    hot_snap = tracker.snapshot(34.0)
    assert hot_snap["explosion_score"] >= 60.0
    assert hot_snap["mps"] >= 5.0
    assert hot_snap["target_video_t"] == pytest.approx(30.5)


def test_multimodal_timeline_ranking_context_and_stitching(tmp_path, monkeypatch):
    # Force offline heuristic context so test has zero network dependency.
    monkeypatch.setenv("PEAKCLIPS_AI_CONFIG", json.dumps({"api_keys": {}, "preset": "auto"}))
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("OPENROUTER_API_KEY", "")

    transcript = {
        "language": "en",
        "segments": [
            {"start": 5.0, "end": 11.0, "text": "Wait why did you even bet your entire inventory on that single spin?"},
            {"start": 25.0, "end": 32.0, "text": "Now watch what happens when the boss spawns right behind me."},
            {"start": 44.0, "end": 50.0, "text": "No way!! That was the craziest clutch ever!", "words": [{"word": "No", "start": 44.0, "end": 44.3}]},
        ],
    }
    speech = compute_speech_dynamics(transcript, 60.0)
    chat = ChatExplosionDetector(lag_seconds=4.0).analyze(
        [ChatMessage(timestamp=48.0 + i * 0.12, author=f"u{i}", text="KEKW NO WAY CLUTCH") for i in range(25)],
        duration=60.0,
    )
    timeline = build_multimodal_timeline(
        60.0,
        speech_profile=speech,
        chat_timeline=chat["timeline"],
    )
    assert timeline["summary"]["chat_explosion_seconds"] >= 1

    windows = [
        {"window_id": 0, "start": 0.0, "end": 22.0, "text": "intro setup discussion"},
        {"window_id": 1, "start": 38.0, "end": 58.0, "text": "boss spawns behind me clutch win"},
    ]
    profile = {"name": "ProGamer", "niche": "gaming", "keywords": ["clutch", "boss"], "focus_rules": "Capture big boss clutches"}
    ranked = rank_windows_with_signals(
        windows,
        timeline,
        creator_profile=profile,
        content_focus="clutch boss fight",
        chat_analysis=chat,
    )
    assert ranked[1]["signal_meta"]["combined_score"] > ranked[0]["signal_meta"]["combined_score"]
    assert any("CHAT EXPLOSION" in t for t in ranked[1]["signal_meta"]["tags"])

    ep_ctx = build_episode_context(transcript, 60.0, title="Boss Raid")
    assert ep_ctx["topic"]
    ctx_txt = build_signal_rich_scoring_context(ranked[1], transcript["segments"], ep_ctx, profile, "clutch")
    assert "[EPISODE CONTEXT]" in ctx_txt
    assert "[SIGNALS IN WINDOW]" in ctx_txt

    stitch = suggest_context_stitch({"start": 44.0, "end": 56.0}, transcript["segments"], timeline)
    assert stitch["needs_stitch"] is True
    assert len(stitch["stitch_segments"]) == 2
    assert stitch["stitch_segments"][0]["role"] == "setup"

    enriched = enrich_clips_intelligence(
        [{"start": 44.0, "end": 56.0, "predicted_score": 0.89, "why": "Crazy ending", "viral_hook_text": "HE CLUTCHED IT"}],
        transcript,
        timeline,
        episode_context=ep_ctx,
        chat_analysis=chat,
        enable_vlm_check=False,
    )
    clip = enriched[0]
    assert clip["scores"]["chat_explosion"] >= 60.0
    assert clip["clip_category"] == "Chat Explosion"
    assert clip["needs_context_stitch"] is True
    assert len(clip["peak_chat_messages"]) >= 1
    assert format_creator_context(profile)["keywords"] == ["clutch", "boss"]
