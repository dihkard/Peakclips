import React, { useState, useEffect, useRef } from 'react';
import { Link2, Upload, FileVideo, X, Info, Loader2, ChevronDown, Flame, BrainCircuit, MessageSquare, Send } from 'lucide-react';
import { track } from '../lib/analytics';
import { getApiUrl } from '../config';
import { apiFetch } from '../lib/api';
import SourceCost from './SourceCost';
import { useAuth } from '../contexts/AuthContext';
import { FREE_CLIPS_PER_VIDEO, FREE_CLIPS_QUIET, MAX_CLIPS_PER_VIDEO } from '../lib/clipProgress';

const SUPPORTED_PLATFORMS = [
    'YouTube', 'Vimeo', 'TikTok', 'X / Twitter', 'Twitch', 'Kick',
    'Facebook', 'Instagram', 'Dailymotion', 'Reddit', 'Streamable',
];

// Mirrors the server's MIN_SOURCE_SECONDS: shorter sources are rejected with a
// 400 after the whole file was uploaded. Checking the duration in the browser
// says so the moment the file is picked (a 27 s upload used to end in a bare
// "That run failed").
const MIN_SOURCE_SECONDS = 45;

// Duration of a local video file in seconds, or null when the browser cannot
// read it (unsupported codec): then the server stays the judge.
const readVideoDuration = (file) => new Promise((resolve) => {
    try {
        const url = URL.createObjectURL(file);
        const v = document.createElement('video');
        v.preload = 'metadata';
        const done = (d) => { URL.revokeObjectURL(url); resolve(d); };
        v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : null);
        v.onerror = () => done(null);
        setTimeout(() => done(null), 8000);
        v.src = url;
    } catch { resolve(null); }
});

export default function MediaInput({ onProcess, isProcessing, publishConnections = [], onOpenPublishTab = null, defaultAutoOpen = true }) {
    const { plan, billingEnabled } = useAuth();
    const [youtubeUrlEnabled, setYoutubeUrlEnabled] = useState(true);
    // File upload is the primary path; the link is secondary.
    const [mode, setMode] = useState('file'); // 'file' | 'url'
    const [url, setUrl] = useState('');
    const [file, setFile] = useState(null);
    const [fileSeconds, setFileSeconds] = useState(null);
    const fileTooShort = fileSeconds != null && fileSeconds < MIN_SOURCE_SECONDS;
    const [acknowledged, setAcknowledged] = useState(false);
    // {start, end} in seconds when the user picked a stretch under the cost line.
    const [range, setRange] = useState(null);
    const [outputFormat, setOutputFormat] = useState('vertical'); // vertical | horizontal | square
    const [showInfo, setShowInfo] = useState(false);
    // Advanced generation controls — empty string means "let the AI decide",
    // which keeps the default pipeline behavior untouched.
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [showIntel, setShowIntel] = useState(false);
    const [profiles, setProfiles] = useState([]);
    const [creatorProfileId, setCreatorProfileId] = useState('');
    const [contentFocus, setContentFocus] = useState('');
    const [chatFile, setChatFile] = useState('');
    const [chatInfo, setChatInfo] = useState(null);
    const [uploadingChat, setUploadingChat] = useState(false);
    const [fetchLiveChat, setFetchLiveChat] = useState(true);
    const [aiRouteChoice, setAiRouteChoice] = useState('');
    const [autoOpenPublish, setAutoOpenPublish] = useState(() => {
        try {
            const v = localStorage.getItem('peakclips_auto_open_publish');
            return v === null ? defaultAutoOpen : v !== '0';
        } catch {
            return defaultAutoOpen;
        }
    });
    const [autoPublishEnabled, setAutoPublishEnabled] = useState(false);
    const [autoPublishMode, setAutoPublishMode] = useState('smart_queue');
    const [autoPublishMaxClips, setAutoPublishMaxClips] = useState(3);
    const [autoPublishTone, setAutoPublishTone] = useState('bold');
    const [autoPublishConnIds, setAutoPublishConnIds] = useState([]);

    useEffect(() => {
        if (billingEnabled) return;
        apiFetch('/api/profiles')
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (d?.profiles) setProfiles(d.profiles); })
            .catch(() => {});
    }, [billingEnabled]);
    const [targetClips, setTargetClips] = useState('');
    const [clipMinSeconds, setClipMinSeconds] = useState('');
    const [clipMaxSeconds, setClipMaxSeconds] = useState('');
    // Auto-hook: burn the AI hook text into every clip. On by default; the
    // choice persists so turning it off sticks across sessions.
    const [autoHook, setAutoHook] = useState(() => {
        try { return localStorage.getItem('os_auto_hook') !== '0'; } catch { return true; }
    });
    const [autoHookStyle, setAutoHookStyle] = useState(() => {
        // v2 key: the default became 'pill'; an old saved 'classic' was just the old default.
        try { return localStorage.getItem('os_auto_hook_style_v2') || 'pill'; } catch { return 'pill'; }
    });
    // Layout: 'auto' lets the AI pick per video (server default); the others
    // force one on so a podcast host who knows what they uploaded doesn't
    // depend on the detector, and 'none' keeps the plain single crop.
    const [layout, setLayout] = useState(() => {
        try { return localStorage.getItem('os_layout') || 'auto'; } catch { return 'auto'; }
    });
    const infoRef = useRef(null);

    // Close the compatibility popover on any outside click.
    useEffect(() => {
        if (!showInfo) return;
        const onClick = (e) => {
            if (infoRef.current && !infoRef.current.contains(e.target)) setShowInfo(false);
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, [showInfo]);

    useEffect(() => {
        let cancelled = false;
        setFileSeconds(null);
        if (!file) return undefined;
        readVideoDuration(file).then((d) => {
            if (cancelled) return;
            setFileSeconds(d);
            if (d != null && d < MIN_SOURCE_SECONDS) {
                track('SourceTooShort', { props: { seconds: String(Math.round(d)) } });
            }
        });
        return () => { cancelled = true; };
    }, [file]);

    useEffect(() => {
        fetch(getApiUrl('/api/config'))
            .then((r) => r.ok ? r.json() : null)
            .then((cfg) => {
                if (cfg && cfg.youtubeUrlEnabled === false) {
                    setYoutubeUrlEnabled(false);
                    setMode('file');
                }
            })
            .catch(() => {});
    }, []);

    // A link pasted in the landing hero: preload it here so the user picks up
    // where they left off. Not auto-submitted — the rights attestation below
    // has to be ticked by the user.
    useEffect(() => {
        let pending = null;
        try {
            pending = localStorage.getItem('os_pending_url');
            if (pending) localStorage.removeItem('os_pending_url');
        } catch { /* ignore */ }
        if (pending) {
            setMode('url');
            setUrl(pending);
        }
    }, []);

    const handleSubmit = (e) => {
        e.preventDefault();
        if (!acknowledged) return;
        const advanced = {
            targetClips: targetClips || null,
            clipMinSeconds: clipMinSeconds || null,
            clipMaxSeconds: clipMaxSeconds || null,
            autoHook,
            autoHookStyle,
            layout,
            sourceStart: range ? Math.round(range.start) : null,
            sourceEnd: range ? Math.round(range.end) : null,
            creatorProfileId: creatorProfileId || null,
            contentFocus: contentFocus.trim() || null,
            chatFile: chatFile || null,
            fetchLiveChat: mode === 'url' && fetchLiveChat ? '1' : null,
            aiPreset: aiRouteChoice === 'preset:free' ? 'free' : null,
            aiProvider: aiRouteChoice && !aiRouteChoice.startsWith('preset:') ? aiRouteChoice : null,
            autoOpenPublish,
            autoPublish: autoPublishEnabled
                ? {
                    enabled: true,
                    mode: autoPublishMode,
                    max_clips: autoPublishMaxClips,
                    tone: autoPublishTone,
                    connection_ids: autoPublishConnIds,
                }
                : null,
        };
        try {
            localStorage.setItem('os_auto_hook', autoHook ? '1' : '0');
            localStorage.setItem('os_auto_hook_style_v2', autoHookStyle);
            localStorage.setItem('os_layout', layout);
            localStorage.setItem('peakclips_auto_open_publish', autoOpenPublish ? '1' : '0');
        } catch { /* ignore */ }
        if (mode === 'url' && url) {
            onProcess({ type: 'url', payload: url, acknowledged: true, outputFormat, ...advanced });
        } else if (mode === 'file' && file && !fileTooShort) {
            onProcess({ type: 'file', payload: file, acknowledged: true, outputFormat, ...advanced });
        }
    };

    const handleDrop = (e) => {
        e.preventDefault();
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            setFile(e.dataTransfer.files[0]);
            setMode('file');
        }
    };

    return (
        <div className="card rounded-[12px] p-4 animate-fade">
            <div className="inline-flex p-1 rounded-[10px] bg-[#09090b] border border-white/[0.08] gap-1 mb-3" data-tutorial="source-tabs">
                <button
                    type="button"
                    onClick={() => setMode('file')}
                    className={`flex items-center gap-2 px-3.5 py-1.5 rounded-[8px] border text-xs font-medium whitespace-nowrap transition-[border-color,background-color,color] duration-150 ${mode === 'file'
                        ? 'bg-[#18181b] border-white/[0.12] text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'border-transparent text-[#9898a1] hover:text-[#ededed]'
                        }`}
                >
                    <Upload size={16} strokeWidth={1.5} />
                    Upload file
                </button>
                {youtubeUrlEnabled && (
                    <button
                        type="button"
                        onClick={() => setMode('url')}
                        className={`flex items-center gap-2 px-3.5 py-1.5 rounded-[8px] border text-xs font-medium whitespace-nowrap transition-[border-color,background-color,color] duration-150 ${mode === 'url'
                            ? 'bg-[#18181b] border-white/[0.12] text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                            : 'border-transparent text-[#9898a1] hover:text-[#ededed]'
                            }`}
                    >
                        <Link2 size={16} strokeWidth={1.5} />
                        Video URL
                    </button>
                )}
            </div>

            <form onSubmit={handleSubmit}>
                {mode === 'url' ? (
                    <div className="space-y-4" data-tutorial="drop-zone">
                        <div className="relative">
                            <input
                                type="url"
                                data-shortcut-target="media-input"
                                value={url}
                                onChange={(e) => setUrl(e.target.value)}
                                placeholder="https://... paste a video link"
                                className="input-field rounded-[8px] pr-11"
                                required
                            />
                            <div className="absolute inset-y-0 right-2 flex items-center" ref={infoRef}>
                                <button
                                    type="button"
                                    onClick={() => setShowInfo((v) => !v)}
                                    aria-label="Supported platforms"
                                    className="p-1.5 rounded-[6px] text-[#a1a1aa] hover:text-[#ededed] hover:bg-[#18181b] border border-transparent hover:border-white/[0.12] transition-[color,background-color,border-color] duration-150"
                                >
                                    <Info size={16} strokeWidth={1.5} />
                                </button>
                                {showInfo && (
                                    <div className="absolute right-0 top-full mt-2 w-64 z-20 card rounded-[12px] p-4 text-left animate-fade">
                                        <p className="text-xs font-medium text-[#a1a1aa] mb-2">Supported platforms</p>
                                        <div className="flex flex-wrap gap-1.5">
                                            {SUPPORTED_PLATFORMS.map((p) => (
                                                <span key={p} className="text-xs px-2 py-0.5 rounded-[6px] bg-[#18181b] border border-white/[0.08] text-[#a1a1aa]">
                                                    {p}
                                                </span>
                                            ))}
                                        </div>
                                        <p className="text-xs text-[#9898a1] mt-2.5 leading-relaxed">
                                            Supports 1,000+ additional public video links
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                ) : !file ? (
                    <label
                        tabIndex={0}
                        data-tutorial="drop-zone"
                        data-shortcut-target="media-input"
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleDrop}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.currentTarget.querySelector('input[type="file"]')?.click();
                            }
                        }}
                        className="cursor-pointer block border border-dashed rounded-[8px] p-4 text-center transition-[border-color,background-color] duration-150 bg-[#09090b] border-white/[0.12] hover:border-white/[0.24] focus:border-white/50 focus:outline focus:outline-2 focus:outline-white/85 focus:outline-offset-2"
                    >
                        <input
                            type="file"
                            accept="video/*"
                            onChange={(e) => setFile(e.target.files?.[0] || null)}
                            className="hidden"
                        />
                        <div className="w-8 h-8 rounded-[8px] bg-[#18181b] border border-white/[0.08] flex items-center justify-center mx-auto mb-2 text-[#a1a1aa]">
                            <Upload size={16} strokeWidth={1.5} />
                        </div>
                        <p className="text-[#ededed] text-sm font-medium">Click to upload or drag and drop</p>
                        <p className="text-xs font-mono tabular-nums text-[#9898a1] mt-1">
                            MP4 or MOV up to 500 MB · min {MIN_SOURCE_SECONDS}s
                        </p>
                    </label>
                ) : (
                    <div
                        data-tutorial="drop-zone"
                        data-shortcut-target="media-input"
                        tabIndex={0}
                        className="border border-dashed rounded-[8px] p-4 text-center transition-[border-color,background-color] duration-150 bg-[#09090b] border-white/[0.28] focus:border-white/50 focus:outline focus:outline-2 focus:outline-white/85 focus:outline-offset-2"
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleDrop}
                    >
                        <div className="flex items-center justify-center gap-3 text-[#ededed] min-w-0">
                            <FileVideo size={16} strokeWidth={1.5} className="text-[#a1a1aa] shrink-0" />
                            <span className="text-sm font-medium truncate">{file.name}</span>
                            <button
                                type="button"
                                onClick={() => setFile(null)}
                                aria-label="Remove file"
                                className="p-1 text-[#9898a1] hover:text-[#ededed] hover:bg-[#18181b] rounded-[6px] transition-[background-color,color] duration-150"
                            >
                                <X size={16} strokeWidth={1.5} />
                            </button>
                        </div>
                        {fileTooShort ? (
                            <p className="text-[#e5484d] text-sm mt-3" role="alert">
                                This video is {Math.round(fileSeconds)}s long. Clip generation needs at least {MIN_SOURCE_SECONDS}s
                                of footage to cut from. Pick a longer video.
                            </p>
                        ) : null}
                    </div>
                )}

                <SourceCost
                    mode={mode}
                    url={url}
                    fileSeconds={fileSeconds}
                    range={range}
                    onRangeChange={setRange}
                />

                {/* Output format selector */}
                <div className="mt-3" data-tutorial="output-format">
                    <p className="text-xs font-medium text-[#a1a1aa] mb-1.5">Output format</p>
                    <div className="grid grid-cols-3 gap-2">
                        {[
                            { value: 'vertical', label: '9:16', hint: 'Shorts · Reels · TikTok', w: 14, h: 24 },
                            { value: 'square', label: '1:1', hint: 'Feed posts', w: 20, h: 20 },
                            { value: 'horizontal', label: '16:9', hint: 'Landscape · YouTube', w: 28, h: 16 },
                        ].map((f) => {
                            const active = outputFormat === f.value;
                            return (
                                <button
                                    key={f.value}
                                    type="button"
                                    onClick={() => setOutputFormat(f.value)}
                                    className={`py-2 px-2 rounded-[8px] border flex flex-col items-center gap-1 transition-[border-color,background-color,color] duration-150
                                        ${active
                                            ? 'border-white/[0.24] bg-[#18181b] text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                            : 'border-white/[0.08] bg-[#09090b] text-[#9898a1] hover:border-white/[0.16] hover:text-[#ededed]'}`}
                                >
                                    {/* Aspect-ratio glyph */}
                                    <span
                                        className={`rounded-[4px] border-[1.5px] transition-[border-color,background-color] duration-150 ${
                                            active ? 'border-[#ededed] bg-white/[0.08]' : 'border-white/[0.18] bg-transparent'
                                        }`}
                                        style={{
                                            width: `${f.w}px`,
                                            height: `${f.h}px`,
                                        }}
                                    />
                                    <span className="block font-mono text-xs tabular-nums leading-none">{f.label}</span>
                                    <span className="block text-[11px] leading-tight text-center text-[#9898a1]">{f.hint}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Advanced generation controls — collapsed by default; blank = AI decides */}
                <div className="mt-3">
                    <button
                        type="button"
                        onClick={() => setShowAdvanced((v) => !v)}
                        className="flex items-center gap-2 text-xs font-medium text-[#9898a1] hover:text-[#ededed] transition-[color] duration-150"
                    >
                        <ChevronDown size={16} strokeWidth={1.5} className={`transition-transform duration-150 ${showAdvanced ? 'rotate-180' : ''}`} />
                        Advanced options
                        {(targetClips || clipMinSeconds || clipMaxSeconds || !autoHook) && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#c98a3b]" />
                        )}
                    </button>
                    {showAdvanced && (
                        /* Stacked on a phone: three number fields side by side leaves
                           ~100px each, which crushes both label and value. */
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-2 animate-fade">
                            <div>
                                <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">Clips to aim for</label>
                                <input
                                    type="number" min="1" max="15" step="1"
                                    value={targetClips}
                                    onChange={(e) => setTargetClips(e.target.value)}
                                    placeholder="Auto"
                                    className="input-field rounded-[8px] font-mono tabular-nums"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">Min length (s)</label>
                                <input
                                    type="number" min="5" max="175" step="1"
                                    value={clipMinSeconds}
                                    onChange={(e) => setClipMinSeconds(e.target.value)}
                                    placeholder="15"
                                    className="input-field rounded-[8px] font-mono tabular-nums"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">Max length (s)</label>
                                <input
                                    type="number" min="10" max="180" step="1"
                                    value={clipMaxSeconds}
                                    onChange={(e) => setClipMaxSeconds(e.target.value)}
                                    placeholder="60"
                                    className="input-field rounded-[8px] font-mono tabular-nums"
                                />
                            </div>
                            <p className="col-span-1 sm:col-span-3 text-xs leading-relaxed text-[#9898a1]">
                                Targets, not guarantees: the AI returns fewer clips when the
                                material doesn&apos;t hold them. Leave blank to let it decide.
                                {plan === 'free' && ` The free plan makes the ${FREE_CLIPS_PER_VIDEO} to ${FREE_CLIPS_QUIET} best clips of each video, fewer while its queue is busy; plans get every clip, up to ${MAX_CLIPS_PER_VIDEO}.`}
                            </p>
                            <div className="col-span-1 sm:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-3 sm:pt-2 border-t border-white/[0.08]">
                                <span className="text-xs font-medium text-[#a1a1aa]">Vertical layout</span>
                                <select
                                    value={layout}
                                    onChange={(e) => setLayout(e.target.value)}
                                    className="input-field rounded-[8px] !w-auto text-xs py-1.5"
                                    aria-label="Vertical layout"
                                >
                                    <option value="auto">Auto (AI picks per video)</option>
                                    <option value="split">Two speakers stacked</option>
                                    <option value="screencast">Screen over presenter</option>
                                    <option value="none">Single crop only</option>
                                </select>
                            </div>
                            <div className="col-span-1 sm:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-3 sm:pt-2 border-t border-white/[0.08]">
                                <label className="flex items-center gap-2 text-xs text-[#a1a1aa] cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={autoHook}
                                        onChange={(e) => setAutoHook(e.target.checked)}
                                        className="w-4 h-4 shrink-0 accent-[#ededed] cursor-pointer"
                                    />
                                    Auto hook titles on clips
                                </label>
                                {autoHook && (
                                    <select
                                        value={autoHookStyle}
                                        onChange={(e) => setAutoHookStyle(e.target.value)}
                                        className="input-field rounded-[8px] !w-auto text-xs py-1.5"
                                    >
                                        <option value="pill">Pills</option>
                                        <option value="classic">Classic</option>
                                        <option value="dark">Dark</option>
                                        <option value="yellow">Yellow</option>
                                        <option value="red">Red</option>
                                        <option value="outline">Outline</option>
                                        <option value="outline_yellow">Outline+</option>
                                    </select>
                                )}
                                {autoHook && (
                                    <p className="w-full text-xs leading-relaxed text-[#9898a1]">
                                        You can change each clip&apos;s hook text, style, position and size
                                        afterwards with its hook button
                                    </p>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {!billingEnabled && (
                    <div className="pt-2.5 border-t border-white/[0.08] mt-2.5">
                        <button
                            type="button"
                            onClick={() => setShowIntel((v) => !v)}
                            className="flex items-center gap-2 text-xs font-medium text-[#9898a1] hover:text-[#ededed] transition-[color] duration-150"
                        >
                            <ChevronDown size={16} strokeWidth={1.5} className={`transition-transform duration-150 ${showIntel ? 'rotate-180' : ''}`} />
                            <BrainCircuit size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                            Content intelligence, context &amp; chat replay
                            {(creatorProfileId || contentFocus || chatFile) && (
                                <span className="w-1.5 h-1.5 rounded-full bg-[#c98a3b]" />
                            )}
                        </button>
                        {showIntel && (
                            <div className="mt-3 space-y-3 animate-fade text-left">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                        <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">Creator profile</label>
                                        <select
                                            value={creatorProfileId}
                                            onChange={(e) => setCreatorProfileId(e.target.value)}
                                            className="input-field rounded-[8px] text-xs py-2"
                                        >
                                            <option value="">General context intelligence</option>
                                            {profiles.map((pr) => (
                                                <option key={pr.id} value={pr.id}>
                                                    {pr.name} ({pr.platform})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">AI provider route</label>
                                        <select
                                            value={aiRouteChoice}
                                            onChange={(e) => setAiRouteChoice(e.target.value)}
                                            className="input-field rounded-[8px] text-xs py-2"
                                        >
                                            <option value="">Use AI Hub default</option>
                                            <option value="preset:free">Free tier first (OpenRouter / Groq)</option>
                                            <option value="openrouter">OpenRouter (:free / pro)</option>
                                            <option value="groq">Groq (fast)</option>
                                            <option value="gemini">Google Gemini</option>
                                            <option value="openai">OpenAI</option>
                                            <option value="claude">Anthropic Claude</option>
                                            <option value="local">Local LLM (Ollama / LM Studio)</option>
                                        </select>
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">Content focus prompt (optional)</label>
                                    <input
                                        type="text"
                                        value={contentFocus}
                                        onChange={(e) => setContentFocus(e.target.value)}
                                        placeholder="Focus on debates, plot twists, reactions, or key highlights"
                                        className="input-field rounded-[8px] text-xs"
                                    />
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                    <label className="rounded-[8px] border border-white/[0.08] bg-[#18181b] hover:border-white/[0.16] px-3 py-2 text-xs font-medium text-[#ededed] cursor-pointer inline-flex items-center gap-2 transition-[border-color,background-color] duration-150">
                                        {uploadingChat ? (
                                            <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-[#a1a1aa]" />
                                        ) : (
                                            <MessageSquare size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                                        )}
                                        {chatInfo ? `Chat: ${chatInfo.filename}` : 'Upload VOD chat replay (.json)'}
                                        <input
                                            type="file"
                                            accept=".json,.jsonl"
                                            className="hidden"
                                            onChange={async (e) => {
                                                const f = e.target.files?.[0];
                                                if (!f) return;
                                                setUploadingChat(true);
                                                try {
                                                    const fd = new FormData();
                                                    fd.append('file', f);
                                                    const res = await apiFetch('/api/chat/upload', { method: 'POST', body: fd });
                                                    if (res.ok) {
                                                        const d = await res.json();
                                                        setChatFile(d.chat_file || '');
                                                        setChatInfo(d);
                                                    }
                                                } finally {
                                                    setUploadingChat(false);
                                                }
                                            }}
                                        />
                                    </label>
                                    {chatInfo && (
                                        <span className="text-xs font-mono tabular-nums text-[#a1a1aa] bg-[#09090b] border border-white/[0.08] px-2.5 py-1 rounded-[6px] inline-flex items-center gap-1.5">
                                            <Flame size={16} strokeWidth={1.5} className="text-[#c98a3b]" /> {chatInfo.total_messages} msgs · {chatInfo.bursts_count} bursts (peak {chatInfo.peak_explosion_score}/100)
                                        </span>
                                    )}
                                    {mode === 'url' && (
                                        <label className="inline-flex items-center gap-2 text-xs text-[#a1a1aa] cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={fetchLiveChat}
                                                onChange={(e) => setFetchLiveChat(e.target.checked)}
                                                className="accent-[#ededed]"
                                            />
                                            Auto-fetch VOD live chat (if available)
                                        </label>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <label className="flex items-start gap-2.5 mt-3 text-left text-xs leading-relaxed text-[#9898a1] cursor-pointer select-none">
                    <input
                        type="checkbox"
                        checked={acknowledged}
                        onChange={(e) => setAcknowledged(e.target.checked)}
                        className="mt-0.5 w-4 h-4 shrink-0 accent-[#ededed] cursor-pointer"
                    />
                    <span>
                        I confirm I own this content or have the rights to process it. I am responsible for any content I submit. See our <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-[#ededed] underline underline-offset-2 hover:text-white transition-[color] duration-150" onClick={(e) => e.stopPropagation()}>Terms</a> and <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-[#ededed] underline underline-offset-2 hover:text-white transition-[color] duration-150" onClick={(e) => e.stopPropagation()}>Privacy Policy</a>.
                    </span>
                </label>

                <div className="mt-3 rounded-[10px] bg-white/[0.02] border border-white/[0.08] px-3.5 py-2.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                            <Send size={14} className="text-brass shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                                <div className="text-xs font-medium text-[#ededed]">
                                    Send clips to Publish Studio automatically
                                </div>
                                <div className="text-[11px] text-[#9898a1] truncate">
                                    Automatically opens Clips &amp; Publish once finished so clips are ready with hooks &amp; #tags.
                                </div>
                            </div>
                        </div>
                        <label htmlFor="mi-auto-open-publish" className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                id="mi-auto-open-publish"
                                type="checkbox"
                                className="sr-only peer"
                                checked={autoOpenPublish}
                                onChange={(e) => setAutoOpenPublish(e.target.checked)}
                            />
                            <div className="w-9 h-5 bg-white/[0.14] rounded-full peer peer-checked:bg-brass transition-[background-color] duration-150 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-150 peer-checked:after:translate-x-4" />
                        </label>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                        <div className="min-w-0 pl-5">
                            <div className="text-xs font-medium text-[#ededed]">
                                Auto-publish generated clips
                            </div>
                            <div className="text-[11px] text-[#9898a1] truncate">
                                Generate AI viral hooks, titles, captions &amp; # hashtags and post in background automatically.
                            </div>
                        </div>
                        <label htmlFor="mi-auto-publish-bg" className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                id="mi-auto-publish-bg"
                                type="checkbox"
                                className="sr-only peer"
                                checked={autoPublishEnabled}
                                onChange={(e) => setAutoPublishEnabled(e.target.checked)}
                            />
                            <div className="w-9 h-5 bg-white/[0.14] rounded-full peer peer-checked:bg-brass transition-[background-color] duration-150 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-150 peer-checked:after:translate-x-4" />
                        </label>
                    </div>

                    {autoPublishEnabled && (
                        <div className="mt-3 pt-2.5 border-t border-white/[0.06] space-y-2.5">
                            <div className="grid grid-cols-3 gap-2">
                                <div>
                                    <label className="block text-[11px] text-[#9898a1] mb-1">Schedule</label>
                                    <select
                                        value={autoPublishMode}
                                        onChange={(e) => setAutoPublishMode(e.target.value)}
                                        className="input-field w-full text-xs py-1.5"
                                    >
                                        <option value="smart_queue">Smart Queue</option>
                                        <option value="now">Publish Now</option>
                                        <option value="draft">Postiz Draft</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-[11px] text-[#9898a1] mb-1">Top Clips</label>
                                    <select
                                        value={autoPublishMaxClips}
                                        onChange={(e) => setAutoPublishMaxClips(Number(e.target.value))}
                                        className="input-field w-full text-xs py-1.5"
                                    >
                                        {[1, 2, 3, 4, 5].map((n) => (
                                            <option key={n} value={n}>Top {n}</option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-[11px] text-[#9898a1] mb-1">Copy Tone</label>
                                    <select
                                        value={autoPublishTone}
                                        onChange={(e) => setAutoPublishTone(e.target.value)}
                                        className="input-field w-full text-xs py-1.5"
                                    >
                                        <option value="bold">Bold Hook</option>
                                        <option value="curiosity">Curiosity</option>
                                        <option value="educational">Educational</option>
                                        <option value="story">Storytelling</option>
                                    </select>
                                </div>
                            </div>

                            {publishConnections.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] text-[#9898a1] mr-1">Targets:</span>
                                    {publishConnections.map((conn) => {
                                        const picked = autoPublishConnIds.includes(conn.id);
                                        return (
                                            <button
                                                key={conn.id}
                                                type="button"
                                                onClick={() =>
                                                    setAutoPublishConnIds((prev) =>
                                                        prev.includes(conn.id) ? prev.filter((x) => x !== conn.id) : [...prev, conn.id]
                                                    )
                                                }
                                                className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                                                    picked
                                                        ? 'bg-brass/20 border-brass/50 text-brass'
                                                        : 'bg-white/[0.03] border-white/[0.08] text-[#9898a1] hover:text-[#ededed]'
                                                }`}
                                            >
                                                {conn.account_name || conn.platform}
                                            </button>
                                        );
                                    })}
                                    {autoPublishConnIds.length === 0 && (
                                        <span className="text-[11px] text-[#9898a1]">(All linked channels)</span>
                                    )}
                                </div>
                            ) : (
                                <div className="flex items-center justify-between text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded px-2.5 py-1.5">
                                    <span>No social channels linked yet — clips will generate full AI viral copy ready to publish.</span>
                                    {onOpenPublishTab && (
                                        <button
                                            type="button"
                                            onClick={onOpenPublishTab}
                                            className="underline font-medium shrink-0 ml-2"
                                        >
                                            Link accounts →
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <button
                    type="submit"
                    data-tutorial="generate"
                    disabled={isProcessing || !acknowledged || (mode === 'url' && !url) || (mode === 'file' && (!file || fileTooShort))}
                    className="w-full btn-primary rounded-[8px] h-10 mt-3"
                >
                    {isProcessing ? (
                        <>
                            <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                            Processing video…
                        </>
                    ) : (
                        <>
                            Generate clips
                        </>
                    )}
                </button>
            </form>
        </div>
    );
}
