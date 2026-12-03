import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Activity,
  AlertCircle,
  Copy,
  Download,
  Flame,
  Loader2,
  MessageSquare,
  Play,
  Scissors,
  Sliders,
  Square,
  Volume2,
  Zap,
} from 'lucide-react';
import { getApiUrl, getWsUrl } from '../config';
import { apiFetch } from '../lib/api';

const PLATFORMS = [
  { id: 'twitch', label: 'Twitch Live', placeholder: 'https://twitch.tv/channel' },
  { id: 'youtube', label: 'YouTube Live', placeholder: 'https://youtube.com/watch?v=...' },
  { id: 'kick', label: 'Kick Live', placeholder: 'https://kick.com/channel' },
  { id: 'rtmp', label: 'OBS / RTMP push', placeholder: 'Local RTMP ingest (no URL needed)' },
  { id: 'hls', label: 'Direct HLS (.m3u8)', placeholder: 'https://.../stream.m3u8' },
  { id: 'local_file', label: 'Local video file', placeholder: 'C:\\path\\to\\video.mp4' },
];

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function formatTimecode(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function LiveHlsPlayer({ sessionId, bufferedSeconds, isLive }) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const bufferReady = bufferedSeconds >= 4;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !sessionId || !bufferReady) return undefined;
    if (hlsRef.current) return undefined;

    const src = getApiUrl(`/api/live/${sessionId}/hls/index.m3u8`);
    if (Hls.isSupported()) {
      const hls = new Hls({
        lowLatencyMode: true,
        liveSyncDurationCount: 2,
      });
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      hlsRef.current = hls;
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      video.play().catch(() => {});
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [sessionId, bufferReady]);

  return (
    <div className="relative rounded-[12px] overflow-hidden bg-black border border-white/[0.08] aspect-video flex items-center justify-center">
      {!bufferReady ? (
        <div className="text-center space-y-2 p-6">
          <Loader2 size={16} strokeWidth={1.5} className="text-[#ededed] animate-spin mx-auto" />
          <p className="text-xs text-[#a1a1aa]">Buffering live ring segments</p>
        </div>
      ) : (
        <video
          ref={videoRef}
          controls
          muted
          playsInline
          className="w-full h-full object-contain"
        />
      )}
      <div className="absolute top-3 left-3 flex items-center gap-2">
        <span className="bg-[#09090b]/90 text-[#ededed] font-mono tabular-nums text-xs px-2 py-1 rounded-[6px] inline-flex items-center gap-2 border border-white/[0.14]">
          <span
            className={`w-2 h-2 rounded-full ${
              isLive ? 'bg-[#4cc38a] animate-pulse' : 'bg-[#9898a1]'
            }`}
          />
          Live buffer · {Math.round(bufferedSeconds)}s
        </span>
      </div>
    </div>
  );
}

export default function LiveStudioTab({ geminiKey, initialSessionId = '' }) {
  const [sessions, setSessions] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [clips, setClips] = useState([]);
  const [ticks, setTicks] = useState([]);
  const [transcript, setTranscript] = useState([]);
  const [chatFeed, setChatFeed] = useState([]);
  const [bufferedSec, setBufferedSec] = useState(0);
  const [alertBanner, setAlertBanner] = useState(null);
  const [errMsg, setErrMsg] = useState('');
  const [starting, setStarting] = useState(false);
  const [clippingNow, setClippingNow] = useState(false);
  const [copiedObs, setCopiedObs] = useState(false);
  const [hoverTickIdx, setHoverTickIdx] = useState(null);

  // Form state
  const [platform, setPlatform] = useState('twitch');
  const [sourceUrl, setSourceUrl] = useState('');
  const [title, setTitle] = useState('');
  const [chatSource, setChatSource] = useState('');
  const [profileId, setProfileId] = useState('');
  const [contentFocus, setContentFocus] = useState('');
  const [outputFormat, setOutputFormat] = useState('horizontal');
  const [autoClip, setAutoClip] = useState(true);
  const [threshold, setThreshold] = useState(0.68);
  const [postPeakWait, setPostPeakWait] = useState(8);

  const wsRef = useRef(null);
  const radarRef = useRef(null);
  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;

  const connectWs = useCallback((sessionId) => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    const ws = new WebSocket(getWsUrl(`/ws/live/${sessionId}`));
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'snapshot') {
          if (msg.session) setActiveSession(msg.session);
          if (Array.isArray(msg.clips)) setClips(msg.clips);
          if (Array.isArray(msg.transcript)) setTranscript(msg.transcript);
          if (Array.isArray(msg.recent_chat)) setChatFeed(msg.recent_chat);
          if (Array.isArray(msg.ticks)) setTicks(msg.ticks);
          if (Number.isFinite(msg.buffered_seconds)) setBufferedSec(msg.buffered_seconds);
        } else if (msg.type === 'tick') {
          setBufferedSec(msg.buffered_sec || 0);
          setTicks((prev) => [...prev.slice(-119), msg]);
        } else if (msg.type === 'chat' && msg.message) {
          setChatFeed((prev) => [...prev.slice(-79), msg.message]);
        } else if (msg.type === 'transcript' && Array.isArray(msg.segments)) {
          setTranscript((prev) => [...prev.slice(-49), ...msg.segments]);
        } else if (msg.type === 'explosion_alert') {
          setAlertBanner(msg);
          setTimeout(() => setAlertBanner(null), 9000);
        } else if (
          (msg.type === 'clip_rendering' ||
            msg.type === 'clip_ready' ||
            msg.type === 'clip_failed') &&
          msg.clip
        ) {
          setClips((prev) => {
            const idx = prev.findIndex((c) => c.clip_id === msg.clip.clip_id);
            if (idx === -1) return [msg.clip, ...prev];
            const next = [...prev];
            next[idx] = msg.clip;
            return next;
          });
        } else if (msg.type === 'status' && msg.session) {
          setActiveSession(msg.session);
        } else if (msg.type === 'error') {
          setErrMsg(msg.message || 'Live engine error');
        }
      } catch (_) {
        /* ignore malformed packet */
      }
    };
    wsRef.current = ws;
  }, []);

  const selectSession = useCallback(
    async (sessionId) => {
      setErrMsg('');
      const res = await apiFetch(`/api/live/${sessionId}`);
      if (!res.ok) return;
      const snap = await res.json();
      setActiveSession(snap.session);
      setClips(snap.clips || []);
      setTranscript(snap.transcript || []);
      setChatFeed(snap.recent_chat || []);
      setTicks(snap.ticks || []);
      setBufferedSec(snap.buffered_seconds || 0);
      if (snap.session?.status === 'live') {
        connectWs(sessionId);
      } else if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    },
    [connectWs]
  );

  const loadInitial = useCallback(async () => {
    try {
      const [sRes, pRes] = await Promise.all([
        apiFetch('/api/live/sessions'),
        apiFetch('/api/profiles'),
      ]);
      if (sRes.ok) {
        const sData = await sRes.json();
        const list = sData.sessions || [];
        setSessions(list);
        const liveOne = list.find((s) => s.status === 'live');
        if (liveOne && !activeSessionRef.current) {
          selectSession(liveOne.session_id);
        }
      }
      if (pRes.ok) {
        const pData = await pRes.json();
        setProfiles(pData.profiles || []);
      }
    } catch (_) {
      /* ignore */
    }
  }, [selectSession]);

  useEffect(() => {
    loadInitial();
    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, [loadInitial]);

  useEffect(() => {
    if (initialSessionId && initialSessionId !== activeSessionRef.current?.session_id) {
      selectSession(initialSessionId);
    }
  }, [initialSessionId, selectSession]);

  const handleStart = async (e) => {
    e.preventDefault();
    setStarting(true);
    setErrMsg('');
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (geminiKey) headers['X-Gemini-Key'] = geminiKey;
      const res = await apiFetch('/api/live/start', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: title.trim() || `${platform.toUpperCase()} Live Stream`,
          platform,
          source_url: sourceUrl.trim(),
          chat_source: chatSource.trim(),
          creator_profile_id: profileId,
          content_focus: contentFocus.trim(),
          auto_clip_enabled: autoClip,
          auto_clip_threshold: Number(threshold),
          post_peak_wait_seconds: Number(postPeakWait),
          output_format: outputFormat,
        }),
      });
      if (!res.ok) {
        const msg = (await res.text()).trim();
        throw new Error(msg || `Live engine request failed (HTTP ${res.status})`);
      }
      const data = await res.json();
      setActiveSession(data.session);
      setClips([]);
      setTicks([]);
      setTranscript([]);
      setChatFeed([]);
      setBufferedSec(0);
      await loadInitial();
      connectWs(data.session.session_id);
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setStarting(false);
    }
  };

  const handleStop = async () => {
    if (!activeSession) return;
    const res = await apiFetch(`/api/live/${activeSession.session_id}/stop`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setActiveSession(data.session);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      await loadInitial();
    }
  };

  const handleToggleAutoClip = async () => {
    if (!activeSession) return;
    const nextVal = !activeSession.auto_clip_enabled;
    const res = await apiFetch(`/api/live/${activeSession.session_id}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auto_clip_enabled: nextVal }),
    });
    if (res.ok) {
      const data = await res.json();
      setActiveSession(data.session);
    }
  };

  const handleClipNow = async (lookback) => {
    if (!activeSession) return;
    setClippingNow(true);
    setErrMsg('');
    try {
      const res = await apiFetch(`/api/live/${activeSession.session_id}/clip-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lookback_seconds: lookback }),
      });
      if (!res.ok) {
        const msg = (await res.text()).trim();
        throw new Error(msg || `Live engine request failed (HTTP ${res.status})`);
      }
      const data = await res.json();
      if (data.clip) {
        setClips((prev) => [data.clip, ...prev.filter((c) => c.clip_id !== data.clip.clip_id)]);
      }
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setClippingNow(false);
    }
  };

  const handleSimChat = async (preset) => {
    if (!activeSession) return;
    await apiFetch(`/api/live/${activeSession.session_id}/simulate-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ burst_preset: preset, burst_count: 26 }),
    });
  };

  const latestTick = ticks[ticks.length - 1] || {};
  const isLive = activeSession?.status === 'live';
  const curPlatformMeta = PLATFORMS.find((p) => p.id === platform) || PLATFORMS[0];
  const peakExplosion = Math.round(
    Math.max(
      activeSession?.chat_explosion_peak ?? 0,
      ...ticks.map((tk) => Number(tk.chat_explosion || 0))
    )
  );

  // Build SVG polyline from live telemetry ticks
  const chartW = 500;
  const chartH = 96;
  const tickToY = (val) => {
    const v = clamp(Number(val || 0), 0, 100) / 100;
    return chartH - v * (chartH - 12) - 6;
  };
  const lineFor = (key) => {
    if (ticks.length < 2) return '';
    return ticks
      .map((tk, idx) => {
        const x = ((idx / Math.max(1, ticks.length - 1)) * chartW).toFixed(1);
        const y = tickToY(tk[key]).toFixed(1);
        return `${x},${y}`;
      })
      .join(' ');
  };

  const handleRadarMove = (e) => {
    if (!radarRef.current || ticks.length === 0) return;
    const rect = radarRef.current.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const idx = Math.round(ratio * Math.max(0, ticks.length - 1));
    setHoverTickIdx(idx);
  };

  const inspectedTick =
    hoverTickIdx !== null && ticks[hoverTickIdx] ? ticks[hoverTickIdx] : null;
  const inspectedPct =
    hoverTickIdx !== null && ticks.length > 1
      ? (hoverTickIdx / (ticks.length - 1)) * 100
      : 50;

  return (
    <div className="max-w-5xl mx-auto px-6 sm:px-8 py-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-[28px] leading-[1.15] tracking-[-0.02em] font-medium text-[#ededed]">
              Live stream studio
            </h1>
            <span className="inline-flex items-center gap-2 px-2 py-1 rounded-[6px] bg-[#111113] border border-white/[0.08] text-xs font-mono text-[#a1a1aa]">
              <span
                className={`w-2 h-2 rounded-full ${
                  isLive ? 'bg-[#4cc38a] animate-pulse' : 'bg-[#9898a1]'
                }`}
              />
              {isLive ? 'Live' : activeSession ? activeSession.status : 'Standby'}
            </span>
          </div>
          <p className="text-sm text-[#a1a1aa]">
            Rolling HLS buffer, live speech transcription, real-time chat explosion radar, and instant capture
          </p>
        </div>

        {sessions.length > 0 && (
          <div className="flex items-center gap-2">
            <select
              value={activeSession?.session_id || ''}
              onChange={(e) => e.target.value && selectSession(e.target.value)}
              className="h-9 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs text-[#ededed] outline-none focus:border-white/[0.24] transition-[border-color] duration-150"
            >
              <option value="">Switch or view session</option>
              {sessions.map((s) => {
                const count =
                  s.session_id === activeSession?.session_id ? clips.length : s.clips_created;
                return (
                  <option key={s.session_id} value={s.session_id}>
                    {s.status} · {s.title} ({count} {count === 1 ? 'clip' : 'clips'})
                  </option>
                );
              })}
            </select>
          </div>
        )}
      </div>

      {/* Connect New Stream Form */}
      {!isLive && (
        <form
          onSubmit={handleStart}
          className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-5 space-y-5"
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {PLATFORMS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPlatform(p.id)}
                className={`h-9 px-3 rounded-[8px] text-xs font-medium border truncate transition-[background-color,border-color,color] duration-150 ${
                  platform === p.id
                    ? 'bg-[#18181b] border-white/[0.24] text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'bg-[#09090b] border-white/[0.08] text-[#a1a1aa] hover:text-[#ededed] hover:border-white/[0.14]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {platform !== 'rtmp' && (
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#a1a1aa] mb-2">
                  Stream URL or file path
                </label>
                <input
                  type="text"
                  required={platform !== 'rtmp'}
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder={curPlatformMeta.placeholder}
                  className="input-field h-10 rounded-[8px] text-sm"
                />
              </div>
            )}
            <div>
              <label className="block text-xs text-[#a1a1aa] mb-2">Session title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ranked stream or studio episode"
                className="input-field h-10 rounded-[8px] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs text-[#a1a1aa] mb-2">
                Chat channel (optional)
              </label>
              <input
                type="text"
                value={chatSource}
                onChange={(e) => setChatSource(e.target.value)}
                placeholder="Channel slug or auto from URL"
                className="input-field h-10 rounded-[8px] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs text-[#a1a1aa] mb-2">Creator profile</label>
              <select
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
                className="input-field h-10 rounded-[8px] text-sm"
              >
                <option value="">Default intelligence</option>
                {profiles.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.name} ({pr.platform})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-[#a1a1aa] mb-2">Clip aspect</label>
              <select
                value={outputFormat}
                onChange={(e) => setOutputFormat(e.target.value)}
                className="input-field h-10 rounded-[8px] text-sm"
              >
                <option value="horizontal">Horizontal 16:9</option>
                <option value="vertical">Vertical 9:16 (auto-crop)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label className="block text-xs text-[#a1a1aa] mb-2">
                Content focus prompt (optional)
              </label>
              <input
                type="text"
                value={contentFocus}
                onChange={(e) => setContentFocus(e.target.value)}
                placeholder="Big laughs, clutches, chat spikes"
                className="input-field h-10 rounded-[8px] text-sm"
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <label className="text-xs text-[#a1a1aa] tabular-nums">
                  Peak sensitivity · {Math.round(threshold * 100)}%
                </label>
                <span className="text-xs text-[#9898a1]">Trigger threshold</span>
              </div>
              <div className="h-10 flex items-center px-3 rounded-[8px] bg-[#09090b] border border-white/[0.08]">
                <input
                  type="range"
                  min="0.45"
                  max="0.92"
                  step="0.02"
                  value={threshold}
                  onChange={(e) => setThreshold(parseFloat(e.target.value))}
                  className="w-full accent-[#ededed]"
                  aria-label="Peak sensitivity threshold"
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <label className="text-xs text-[#a1a1aa] tabular-nums">
                  Post-peak tail · {postPeakWait}s
                </label>
                <span className="text-xs text-[#9898a1]">Reaction buffer</span>
              </div>
              <div className="h-10 flex items-center px-3 rounded-[8px] bg-[#09090b] border border-white/[0.08]">
                <input
                  type="range"
                  min="4"
                  max="16"
                  step="1"
                  value={postPeakWait}
                  onChange={(e) => setPostPeakWait(parseInt(e.target.value, 10))}
                  className="w-full accent-[#ededed]"
                  aria-label="Post-peak tail seconds"
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[#a1a1aa] cursor-pointer tabular-nums">
              <input
                type="checkbox"
                checked={autoClip}
                onChange={(e) => setAutoClip(e.target.checked)}
                className="accent-[#ededed]"
              />
              Auto-clip peaks ({postPeakWait}s tail)
            </label>
            <button
              type="submit"
              disabled={starting}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-[8px] bg-[#f4f4f5] text-[#09090b] hover:bg-white text-sm font-medium shrink-0 transition-[background-color,color] duration-150 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {starting ? (
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <Play size={16} strokeWidth={1.5} />
              )}
              Start live engine
            </button>
          </div>
        </form>
      )}

      {errMsg && (
        <div className="rounded-[12px] bg-[#111113] border border-[#e5484d]/40 p-4 text-xs text-[#e5484d] flex items-center gap-2">
          <AlertCircle size={16} strokeWidth={1.5} className="shrink-0" />
          <span>{errMsg}</span>
        </div>
      )}

      {alertBanner && (
        <div className="rounded-[12px] bg-[#18181b] border border-[#c98a3b]/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#ededed]">
            <Flame size={16} strokeWidth={1.5} className="text-[#c98a3b] shrink-0" />
            <span className="font-medium">Peak triggered</span>
            <span className="text-[#a1a1aa]">{alertBanner.message}</span>
          </div>
          <span className="font-mono tabular-nums text-xs text-[#c98a3b]">
            Explosion {alertBanner.explosion_score}/100 · Heat {alertBanner.fused_heat}%
          </span>
        </div>
      )}

      {/* Active / Selected Live Workspace */}
      {activeSession && (
        <div className="space-y-6">
          {/* Control Header */}
          <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-2 font-mono text-xs px-2 py-1 rounded-[6px] bg-[#18181b] border border-white/[0.08] text-[#ededed]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isLive ? 'bg-[#4cc38a] animate-pulse' : 'bg-[#9898a1]'
                    }`}
                  />
                  {isLive ? 'Live' : activeSession.status}
                </span>
                <span className="text-sm font-medium text-[#ededed] truncate">
                  {activeSession.title}
                </span>
              </div>
              {activeSession.ingest_url && (
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-[#a1a1aa]">
                  <span>OBS server: {activeSession.ingest_url}</span>
                  <span>Key: {activeSession.config?.stream_key || activeSession.session_id}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        `${activeSession.ingest_url} | Key: ${
                          activeSession.config?.stream_key || activeSession.session_id
                        }`
                      );
                      setCopiedObs(true);
                      setTimeout(() => setCopiedObs(false), 1500);
                    }}
                    className="inline-flex items-center gap-2 h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150"
                  >
                    <Copy size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                    {copiedObs ? 'Copied' : 'Copy OBS URL'}
                  </button>
                </div>
              )}
            </div>

            {isLive && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleAutoClip}
                  className={`h-9 px-3 rounded-[8px] text-xs font-medium border transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-2 ${
                    activeSession.auto_clip_enabled
                      ? 'bg-[#18181b] border-white/[0.24] text-[#ededed]'
                      : 'bg-[#09090b] border-white/[0.08] text-[#9898a1] hover:text-[#ededed]'
                  }`}
                >
                  <Sliders size={16} strokeWidth={1.5} />
                  Auto-clip: {activeSession.auto_clip_enabled ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={handleStop}
                  className="h-9 px-3 rounded-[8px] text-xs font-medium bg-[#18181b] border border-white/[0.08] text-[#e5484d] hover:border-[#e5484d]/40 transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-2"
                >
                  <Square size={16} strokeWidth={1.5} />
                  Stop live
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Player + Instant Clip Controls */}
            <div className="lg:col-span-7 space-y-4">
              <LiveHlsPlayer
                sessionId={activeSession.session_id}
                bufferedSeconds={bufferedSec}
                isLive={isLive}
              />

              {isLive && (
                <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[#ededed] flex items-center gap-2">
                      <Scissors size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                      Instant capture
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSimChat('hype_en')}
                        className="h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs text-[#a1a1aa] hover:text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-2"
                        title="Inject test English chat burst"
                      >
                        <Zap size={16} strokeWidth={1.5} />
                        Test burst (EN)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSimChat('hype_ar')}
                        className="h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs text-[#a1a1aa] hover:text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-2"
                        title="Inject test Arabic chat burst"
                      >
                        <Flame size={16} strokeWidth={1.5} />
                        Test burst (AR)
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    {[30, 60, 90].map((secs) => (
                      <button
                        key={secs}
                        type="button"
                        disabled={clippingNow || bufferedSec < 2}
                        onClick={() => handleClipNow(secs)}
                        className="h-10 px-3 rounded-[8px] bg-[#f4f4f5] text-[#09090b] hover:bg-white text-xs font-medium inline-flex items-center justify-center gap-2 tabular-nums transition-[background-color,color] duration-150 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        {clippingNow ? (
                          <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                        ) : (
                          <Scissors size={16} strokeWidth={1.5} />
                        )}
                        Clip last {secs}s
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Chat Explosion Radar + Live Signals + Feeds */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[#ededed] flex items-center gap-2">
                    <Flame size={16} strokeWidth={1.5} className="text-[#c98a3b]" />
                    Chat explosion radar
                  </span>
                  <span className="font-mono tabular-nums text-xs text-[#a1a1aa]">
                    {latestTick.chat_mps ?? 0} msg/s · Peak {peakExplosion}/100
                  </span>
                </div>

                {/* Live 3-meter strip */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-3 rounded-[8px] bg-[#09090b] border border-white/[0.08]">
                    <div className="text-xs text-[#9898a1]">Chat explosion</div>
                    <div
                      className={`text-xl font-mono tabular-nums font-medium mt-1 ${
                        (latestTick.chat_explosion || 0) >= 60
                          ? 'text-[#ededed]'
                          : 'text-[#a1a1aa]'
                      }`}
                    >
                      {Math.round(latestTick.chat_explosion || 0)}
                    </div>
                  </div>
                  <div className="p-3 rounded-[8px] bg-[#09090b] border border-white/[0.08]">
                    <div className="text-xs text-[#9898a1] inline-flex items-center gap-2">
                      <Volume2 size={16} strokeWidth={1.5} />
                      Audio
                    </div>
                    <div className="text-xl font-mono tabular-nums font-medium text-[#a1a1aa] mt-1">
                      {Math.round(latestTick.audio_score || 0)}%
                    </div>
                  </div>
                  <div className="p-3 rounded-[8px] bg-[#09090b] border border-white/[0.08]">
                    <div className="text-xs text-[#9898a1] inline-flex items-center gap-2">
                      <Activity size={16} strokeWidth={1.5} />
                      Fused heat
                    </div>
                    <div
                      className={`text-xl font-mono tabular-nums font-medium mt-1 ${
                        (latestTick.fused_heat || 0) >= 65
                          ? 'text-[#c98a3b]'
                          : 'text-[#ededed]'
                      }`}
                    >
                      {Math.round(latestTick.fused_heat || 0)}%
                    </div>
                  </div>
                </div>

                {/* Interactive Live SVG Signal Waveform */}
                <div className="rounded-[8px] bg-[#09090b] border border-white/[0.08] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                    {inspectedTick ? (
                      <>
                        <span className="text-[#ededed]">
                          {formatTimecode(inspectedTick.t ?? inspectedTick.buffered_sec ?? 0)}
                        </span>
                        <span className="flex items-center gap-3">
                          <span className="text-[#c98a3b]">
                            Fused {Math.round(inspectedTick.fused_heat || 0)}%
                          </span>
                          <span className="text-[#ededed]">
                            Chat {Math.round(inspectedTick.chat_explosion || 0)}
                          </span>
                          <span className="text-[#9898a1]">
                            Audio {Math.round(inspectedTick.audio_score || 0)}%
                          </span>
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="text-[#9898a1]">Live signal radar</span>
                        <span className="text-[#9898a1]">
                          {ticks.length > 0 ? 'Hover waveform to inspect' : 'Awaiting stream ticks'}
                        </span>
                      </>
                    )}
                  </div>

                  <div
                    ref={radarRef}
                    onMouseMove={handleRadarMove}
                    onMouseLeave={() => setHoverTickIdx(null)}
                    className="relative w-full h-24 cursor-crosshair select-none"
                  >
                    <svg
                      viewBox={`0 0 ${chartW} ${chartH}`}
                      className="w-full h-full block"
                      preserveAspectRatio="none"
                    >
                      {[0.25, 0.5, 0.75].map((tick) => {
                        const y = (tick * chartH).toFixed(1);
                        return (
                          <line
                            key={tick}
                            x1={0}
                            x2={chartW}
                            y1={y}
                            y2={y}
                            stroke="rgba(255,255,255,0.06)"
                            strokeWidth="1"
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      })}
                      <polyline
                        fill="none"
                        stroke="#71717a"
                        strokeWidth="1.5"
                        vectorEffect="non-scaling-stroke"
                        points={lineFor('audio_score')}
                      />
                      <polyline
                        fill="none"
                        stroke="#ededed"
                        strokeWidth="1.5"
                        vectorEffect="non-scaling-stroke"
                        points={lineFor('chat_explosion')}
                      />
                      <polyline
                        fill="none"
                        stroke="#c98a3b"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                        points={lineFor('fused_heat')}
                      />
                    </svg>

                    {inspectedTick && (
                      <div className="pointer-events-none absolute inset-0">
                        <div
                          style={{ left: `${inspectedPct}%` }}
                          className="absolute top-0 bottom-0 w-px bg-white/45"
                        />
                        <span
                          style={{
                            left: `${inspectedPct}%`,
                            top: `${(tickToY(inspectedTick.audio_score) / chartH) * 100}%`,
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#71717a] border border-[#09090b]"
                        />
                        <span
                          style={{
                            left: `${inspectedPct}%`,
                            top: `${(tickToY(inspectedTick.chat_explosion) / chartH) * 100}%`,
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#ededed] border border-[#09090b]"
                        />
                        <span
                          style={{
                            left: `${inspectedPct}%`,
                            top: `${(tickToY(inspectedTick.fused_heat) / chartH) * 100}%`,
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[#c98a3b] border border-[#09090b]"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Rolling Transcript & Chat Feed */}
              <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#a1a1aa] flex items-center gap-2 tabular-nums">
                    <MessageSquare size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                    Live chat ({latestTick.total_chat ?? activeSession.chat_messages_total ?? 0})
                  </div>
                  <div className="h-28 overflow-y-auto custom-scrollbar space-y-1 text-xs bg-[#09090b] rounded-[8px] p-3 border border-white/[0.08]">
                    {chatFeed.length === 0 ? (
                      <div className="text-[#9898a1]">Waiting for chat messages</div>
                    ) : (
                      chatFeed.slice(-25).map((m, idx) => (
                        <div key={idx} className="leading-snug">
                          <span className="text-[#ededed] font-medium">{m.author}:</span>{' '}
                          <span className="text-[#a1a1aa]">{m.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#a1a1aa]">Live transcript</div>
                  <div className="h-24 overflow-y-auto custom-scrollbar space-y-1 text-xs bg-[#09090b] rounded-[8px] p-3 border border-white/[0.08]">
                    {transcript.length === 0 ? (
                      <div className="text-[#9898a1]">
                        Streaming speech segments appear here as dialogue is detected
                      </div>
                    ) : (
                      transcript.slice(-15).map((s, idx) => (
                        <div key={idx} className="text-[#a1a1aa]">
                          <span className="font-mono tabular-nums text-[#9898a1] mr-2">
                            [{formatTimecode(s.start || 0)}]
                          </span>
                          {s.text}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Generated Live Clips Grid */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-medium text-[#ededed] tabular-nums">
                Captured live clips ({clips.length})
              </h2>
            </div>
            {clips.length === 0 ? (
              <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-6 text-center text-xs text-[#9898a1]">
                No clips captured yet. Auto-clip triggers on chat or audio spikes, or select a lookback window above.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {clips.map((clip) => {
                  const score = Math.round(clip.overall_score || 0);
                  return (
                    <div
                      key={clip.clip_id}
                      className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs px-2 py-1 rounded-[6px] bg-[#18181b] text-[#a1a1aa] border border-white/[0.08]">
                              {clip.clip_category || clip.trigger_type}
                            </span>
                            <span className="timecode-chip">
                              {formatTimecode(clip.stream_start_sec)} —{' '}
                              {formatTimecode(clip.stream_end_sec)}
                            </span>
                            <span className="font-mono tabular-nums text-xs text-[#9898a1]">
                              {Math.round(clip.duration_sec)}s
                            </span>
                          </div>
                          <h3 className="text-sm font-medium text-[#ededed]">{clip.title}</h3>
                        </div>
                        <span
                          className={`font-mono tabular-nums text-sm font-medium shrink-0 ${
                            score >= 85 ? 'text-[#c98a3b]' : 'text-[#ededed]'
                          }`}
                        >
                          {score}/100
                        </span>
                      </div>

                      {clip.status === 'rendering' ? (
                        <div className="aspect-video rounded-[8px] bg-[#09090b] flex items-center justify-center gap-2 text-xs text-[#9898a1] border border-white/[0.08]">
                          <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-[#ededed]" />
                          Rendering live clip
                        </div>
                      ) : clip.video_url ? (
                        <video
                          src={getApiUrl(clip.video_url)}
                          poster={clip.thumbnail_url ? getApiUrl(clip.thumbnail_url) : undefined}
                          controls
                          className="w-full rounded-[8px] aspect-video bg-black border border-white/[0.08]"
                        />
                      ) : null}

                      {clip.context_summary && (
                        <p className="text-xs text-[#a1a1aa] leading-relaxed">
                          {clip.context_summary}
                        </p>
                      )}

                      {clip.scores && (
                        <div className="flex flex-wrap gap-2 text-xs font-mono tabular-nums">
                          <span className="px-2 py-1 rounded-[6px] bg-[#18181b] border border-white/[0.08] text-[#a1a1aa]">
                            Hook {clip.scores.hook}
                          </span>
                          <span className="px-2 py-1 rounded-[6px] bg-[#18181b] border border-white/[0.08] text-[#a1a1aa]">
                            Context {clip.scores.context_completeness}
                          </span>
                          <span className="px-2 py-1 rounded-[6px] bg-[#18181b] border border-white/[0.08] text-[#a1a1aa]">
                            Emotion {clip.scores.emotion}
                          </span>
                          {clip.scores.chat_explosion > 0 && (
                            <span className="px-2 py-1 rounded-[6px] bg-[#18181b] border border-[#c98a3b]/40 text-[#c98a3b]">
                              Chat {clip.scores.chat_explosion}
                            </span>
                          )}
                        </div>
                      )}

                      {clip.video_url && (
                        <div className="flex justify-end">
                          <a
                            href={getApiUrl(clip.video_url)}
                            download={`${clip.clip_id}.mp4`}
                            className="inline-flex items-center gap-2 h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs font-medium text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150"
                          >
                            <Download size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                            Download MP4
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
