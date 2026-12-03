"""Peakclips Content Intelligence, Multi-Signal Analysis, and Chat Explosion package."""

from intelligence.chat_signals import (
    ChatBurstEvent,
    ChatExplosionDetector,
    ChatMessage,
    StreamingChatExplosionTracker,
    analyze_vod_chat,
    fetch_vod_chat_with_ytdlp,
    load_vod_chat_file,
)
from intelligence.clip_intelligence import (
    build_signal_rich_scoring_context,
    enrich_clips_intelligence,
    rank_windows_with_signals,
    suggest_context_stitch,
)
from intelligence.context_engine import (
    EpisodeContext,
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

__all__ = [
    "ChatBurstEvent",
    "ChatExplosionDetector",
    "ChatMessage",
    "EpisodeContext",
    "StreamingChatExplosionTracker",
    "analyze_vod_chat",
    "build_episode_context",
    "build_multimodal_timeline",
    "build_signal_rich_scoring_context",
    "compute_audio_energy_profile",
    "compute_speech_dynamics",
    "compute_visual_motion_profile",
    "enrich_clips_intelligence",
    "extract_window_keyframes",
    "fetch_vod_chat_with_ytdlp",
    "format_creator_context",
    "load_vod_chat_file",
    "rank_windows_with_signals",
    "suggest_context_stitch",
]
