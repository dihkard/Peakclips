import React, { useState, useEffect, useRef } from 'react';
import { Download, Share2, AlertCircle, Loader2, Copy, Check, Wand2, Type, Calendar, Languages, FileText, Link2, Scissors, Crosshair, Sparkles } from 'lucide-react';
import { getApiUrl } from '../config';
import { apiFetch, apiJson, QuotaError, openQuotaWall } from '../lib/api';
import { platformOptions as buildPlatformOptions, defaultPlatformFlags, flagsFromList } from '../lib/socialPlatforms';
import { track } from '../lib/analytics';
import SubtitleModal from './SubtitleModal';
import HookModal from './HookModal';
import TranslateModal from './TranslateModal';
import Modal from './ui/Modal';
import SegmentedControl from './ui/SegmentedControl';
import WatermarkModal, { watermarkNoticeDismissed } from './WatermarkModal';
import TikTokDraftNotice from './TikTokDraftNotice';
import { useAuth } from '../contexts/AuthContext';
import { renderInBrowser } from '../lib/renderInBrowser';

const QUIET_BTN = 'group flex flex-col items-center justify-center gap-1 py-2.5 sm:py-2 px-1.5 rounded-[8px] border border-white/[0.08] bg-[#09090b] hover:bg-[#18181b] hover:border-white/[0.14] text-xs text-[#a1a1aa] hover:text-[#ededed] whitespace-nowrap transition-[background-color,border-color,color] duration-150 disabled:opacity-45 disabled:cursor-not-allowed';

// Follow an async post (request_id from /api/social/post) for about a minute.
// Returns {done, failed}: done once every platform finished, failed lists
// "platform: reason" for the ones that did not. Unknown or slow = neither.
const POST_TERMINAL = new Set(['completed', 'failed', 'not_found']);
async function followPost(requestId, tries = 12, everyMs = 5000) {
    for (let i = 0; i < tries; i++) {
        await new Promise((r) => setTimeout(r, everyMs));
        let d;
        try {
            const r = await apiFetch(`/api/social/post-status/${encodeURIComponent(requestId)}`);
            if (!r.ok) continue;
            d = await r.json();
        } catch {
            continue;
        }
        if (d.status === 'unknown') return { done: false, failed: [] };
        if (!POST_TERMINAL.has(d.status)) continue;
        const failed = (d.results || [])
            .filter((x) => x.success === false)
            .map((x) => `${x.platform}${x.message ? `: ${x.message}` : ''}`);
        if (d.status !== 'completed' && !failed.length) failed.push('every platform');
        return { done: d.status === 'completed', failed };
    }
    return { done: false, failed: [] };
}

const PLATFORM_OPTIONS = buildPlatformOptions({ lower: false, size: 16 });

function clipDurationSeconds(clip) {
    // A recut clip's start/end are the covering source range (segments may be
    // non-contiguous or reordered); its real duration is the segment sum.
    const segments = clip.recipe?.segments;
    if (segments?.length) {
        return segments.reduce((acc, s) => acc + (s.end - s.start), 0);
    }
    const start = Number(clip.start);
    const end = Number(clip.end);
    return Number.isFinite(start) && Number.isFinite(end) ? end - start : NaN;
}

function formatTimecode(seconds) {
    const secs = Math.max(0, Math.floor(Number(seconds)));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatTimeRange(clip) {
    const start = Number(clip?.start);
    const end = Number(clip?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    return `${formatTimecode(start)} — ${formatTimecode(end)}`;
}

function formatDuration(clip) {
    const secs = Math.floor(clipDurationSeconds(clip));
    if (!Number.isFinite(secs) || secs < 0) return null;
    return `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
}

export default function ResultCard({ clip, index, jobId, durable, uploadPostKey, uploadPostConfigured = false, uploadUserId, geminiApiKey, geminiConfigured = false, elevenLabsKey, elevenLabsConfigured = false, isManaged, onPlay, onPause, onBulkSubtitle, clipCount = 1, bulkProgress, initialState = null, onStateChange, connectedPlatforms = null, onConnectSocials, publishConnections = [], onOpenPublishTab = null, onEditClip = null, onReframeClip = null, onModeChanged = null, onUpgrade = null }) {
    const [showModal, setShowModal] = useState(false);
    // The "why" line is clamped to two lines so cards in a row stay level;
    // when it overflows, a hover (desktop) or tap (touch) shows the whole
    // sentence in a popover that floats over the card instead of growing it.
    const whyRef = useRef(null);
    const [whyOpen, setWhyOpen] = useState(false);
    const [whyClamped, setWhyClamped] = useState(false);
    useEffect(() => {
        const el = whyRef.current;
        if (!el) return;
        const check = () => setWhyClamped(el.scrollHeight > el.clientHeight + 1);
        check();
        window.addEventListener('resize', check);
        return () => window.removeEventListener('resize', check);
    }, [clip.why]);
    const [showDescModal, setShowDescModal] = useState(false);
    const [showSubtitleModal, setShowSubtitleModal] = useState(false);
    const [showWatermarkModal, setShowWatermarkModal] = useState(false);
    const { plan } = useAuth();
    const videoRef = React.useRef(null);
    // Pristine base clip (no burned subtitles/hook), stable regardless of how
    // clip.video_url mutates after server edits. Used as the compositing base
    // for the Remotion preview so it never stacks subtitles over an already-
    // subtitled file (double-subtitle bug).
    const stripBurns = (filename) => {
        let f = filename || '', prev;
        do { prev = f; f = f.replace(/^subtitled_\d+_/, '').replace(/^hooked_\d+_/, '').replace(/^hook_/, ''); } while (f !== prev);
        return f;
    };
    const originalVideoUrl = getApiUrl((clip.video_url || '').replace(/[^/]+$/, stripBurns((clip.video_url || '').split('/').pop())));
    const [currentVideoUrl, setCurrentVideoUrl] = useState(getApiUrl(clip.video_url));
    // Where the <video> element pulls its bytes from. The clips are archived to
    // R2 anyway, and R2 egress is free and edge-served, while /videos is served
    // by the same single-worker API process that is running the renders. So play
    // from R2 when possible.
    //
    // ONLY when R2 holds exactly the file the server considers current for this
    // clip (durable.filename === serverVideoFile). Every server-side edit sends
    // input_filename: serverVideoFile and rewrites clip.video_url, but the R2
    // re-archive behind it is fire-and-forget, so for a few seconds the durable
    // copy is the PRE-edit clip. Preferring it blindly would silently show the
    // clip without the subtitles/hook the user just burned.
    //
    // This is display-only: currentVideoUrl remains the source of truth for the
    // download button and for every server operation, so no edit can be routed
    // to the wrong file by this.
    const [durableSrc, setDurableSrc] = useState(null);
    const [durableFailed, setDurableFailed] = useState(false);
    // Switching src reloads the element and restarts playback, so the durable copy
    // is only ever adopted before the user has touched this player. After an edit
    // the chase in App.jsx can land while they are watching the result, and losing
    // their position to save a few seconds of buffering is a bad trade.
    const [hasPlayed, setHasPlayed] = useState(false);

    // A delivered clip is tens of MB, and on a slow link the old silent
    // fetch-then-save took minutes with nothing on screen, which reads as a dead
    // button. Stream it instead and report progress.
    const [downloadPct, setDownloadPct] = useState(null);

    // Where a download pulls its bytes from: the archived copy when storage
    // holds exactly this file (the API is one busy process, and a clip through
    // it was slow), else the API as before. A preview rendered in this tab
    // (blob:) and anything the server does not vouch for stay as they were.
    const downloadSource = async () => {
        const local = String(currentVideoUrl || '');
        const match = /\/videos\/[^/]+\/([^/?#]+)/.exec(local);
        if (!isManaged || !jobId || local.startsWith('blob:') || !match) return null;
        try {
            const res = await apiFetch(
                `/api/media-url?job_id=${encodeURIComponent(jobId)}&filename=${encodeURIComponent(decodeURIComponent(match[1]))}`);
            if (!res.ok) return null;
            return (await res.json()).url || null;
        } catch {
            return null;
        }
    };

    const downloadClip = async () => {
        try {
            setDownloadPct(0);
            let response = null;
            const archived = await downloadSource();
            if (archived) {
                try {
                    response = await fetch(archived);
                    if (!response.ok) response = null;
                } catch {
                    response = null;
                }
            }
            if (!response) response = await fetch(currentVideoUrl);
            if (!response.ok) throw new Error('Download failed');
            const total = Number(response.headers.get('content-length')) || 0;
            let blob;
            // No body reader (old browser) or no length to measure against: fall
            // back to the plain path rather than lose the download.
            if (!response.body || !total) {
                blob = await response.blob();
            } else {
                const reader = response.body.getReader();
                const chunks = [];
                let received = 0;
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    chunks.push(value);
                    received += value.length;
                    setDownloadPct(Math.min(99, Math.round((received / total) * 100)));
                }
                blob = new Blob(chunks, { type: 'video/mp4' });
            }
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = url;
            a.download = `clip-${index + 1}.mp4`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);
            track('ClipDownloaded', { props: {
                surface: 'results', clip_index: index, clips: clipCount,
                score: Number.isFinite(clip.predicted_score) ? clip.predicted_score : undefined } });
        } catch (err) {
            console.error('Download error:', err);
            window.open(currentVideoUrl, '_blank');
        } finally {
            setDownloadPct(null);
        }
    };
    // Latest file that exists ON THE SERVER (blob: previews don't count).
    // All server-side operations must chain from this, so burned-in edits
    // (subtitles, hooks, effects) never get silently dropped.
    // A reopened project seeds it from the persisted project state.
    const [serverVideoFile, setServerVideoFile] = useState(initialState?.server_file || (clip.video_url || '').split('/').pop());
    const [videoErrored, setVideoErrored] = useState(false);
    const [resolution, setResolution] = useState(null);

    // Adopt the durable copy only while it matches the current server file, and
    // pin the first signed URL seen for that file: /api/history mints a fresh
    // signature on every call, and swapping src mid-playback restarts the video.
    useEffect(() => {
        if (durable?.url && durable.filename && durable.filename === serverVideoFile && !hasPlayed) {
            setDurableSrc((prev) => prev || durable.url);
        } else {
            setDurableSrc(null);
        }
    }, [durable?.url, durable?.filename, serverVideoFile, hasPlayed]);

    // If the local video failed and a durable R2 URL is (now) available, use it.
    // Handles the race where the video errors before the durable URL has loaded.
    // Deliberately NOT version-gated: reaching here means the local file is gone
    // (retention sweep after a reload), so an older durable copy still beats a
    // broken player.
    useEffect(() => {
        if (videoErrored && durable?.url && currentVideoUrl !== durable.url) {
            setCurrentVideoUrl(durable.url);
            setVideoErrored(false);
        }
    }, [videoErrored, durable, currentVideoUrl]);

    // When an external refresh changes this clip's server file (e.g. bulk
    // subtitles applied from another card), adopt it so the card shows the
    // freshly subtitled video instead of a stale one.
    useEffect(() => {
        const serverUrl = getApiUrl(clip.video_url);
        const serverName = (clip.video_url || '').split('/').pop();
        if (serverName && serverName !== serverVideoFile) {
            setServerVideoFile(serverName);
            setCurrentVideoUrl(serverUrl);
            setDurableFailed(false);
            setHasPlayed(false);
            if (videoRef.current) videoRef.current.load();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [clip.video_url]);

    const [platforms, setPlatforms] = useState(defaultPlatformFlags);
    const [postTitle, setPostTitle] = useState("");
    const [postDescription, setPostDescription] = useState("");
    const [isScheduling, setIsScheduling] = useState(false);
    const [scheduleDate, setScheduleDate] = useState("");

    const [posting, setPosting] = useState(false);
    const [postResult, setPostResult] = useState(null);
    const [copied, setCopied] = useState(null);
    const [viralPack, setViralPack] = useState(clip.viral_pack || null);
    const [generatingCopy, setGeneratingCopy] = useState(false);
    const [localPublishConns, setLocalPublishConns] = useState([]);
    const [selectedConnIds, setSelectedConnIds] = useState([]);
    const [publishMode, setPublishMode] = useState('now');

    const unifiedAccounts = (localPublishConns.length > 0 ? localPublishConns : publishConnections) || [];
    const hasUnifiedAccounts = unifiedAccounts.length > 0;

    const handleCopy = async (field, text) => {
        try {
            await navigator.clipboard.writeText(text || '');
            setCopied(field);
            setTimeout(() => setCopied(null), 2000);
        } catch {
            // clipboard unavailable — silent
        }
    };

    const [isEditing, setIsEditing] = useState(false);
    const [isSubtitling, setIsSubtitling] = useState(false);
    const [isHooking, setIsHooking] = useState(false);
    const [isTranslating, setIsTranslating] = useState(false);
    const [showHookModal, setShowHookModal] = useState(false);
    const [showTranslateModal, setShowTranslateModal] = useState(false);
    const [editError, setEditError] = useState(null);

    // Pro mode: the talking-head re-edit (tighter frame on the face, dead air
    // cut, graded picture). The server renders a new file both ways, so the
    // card remounts from it exactly like after a recut.
    const isPro = clip.mode === 'pro';
    const [isSwitchingMode, setIsSwitchingMode] = useState(false);
    // Pro mode frames a face in a vertical clip: on a horizontal or square
    // one the server refuses, so the switch is not offered there. Unknown
    // until the video's metadata loads, and offered meanwhile.
    const [isUpright, setIsUpright] = useState(true);
    const canSwitchMode = Boolean(onModeChanged) && (isUpright || isPro);
    const handleMode = async () => {
        setIsSwitchingMode(true);
        setEditError(null);
        try {
            const res = await apiFetch('/api/clip/mode', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: jobId,
                    clip_index: index,
                    mode: isPro ? 'normal' : 'pro',
                    input_filename: serverVideoFile,
                }),
            });
            if (!res.ok) {
                let detail = '';
                try { detail = (await res.json()).detail; } catch { /* not JSON */ }
                throw new Error(typeof detail === 'string' && detail ? detail : 'Could not switch the clip mode.');
            }
            const data = await res.json();
            track('ClipModeSwitched', { props: { mode: data.mode } });
            if (onModeChanged && data.new_video_url) onModeChanged(index, data);
        } catch (e) {
            setEditError(e.message);
            setTimeout(() => setEditError(null), 6000);
        } finally {
            setIsSwitchingMode(false);
        }
    };

    const [clipDuration, setClipDuration] = useState(() => {
        const secs = clipDurationSeconds(clip);
        return Number.isFinite(secs) ? secs : 30;
    });

    // Accumulate Remotion layers across operations. A reopened project restores
    // the layers persisted in its project state, so the next edit composes over
    // them instead of silently dropping previous browser-side work.
    const [activeLayers, setActiveLayers] = useState(initialState?.active_layers || { subtitles: null, hook: null, effects: null });

    // Report edit state upward (debounced sync to the project record). Skip the
    // mount run: only user-driven changes are worth persisting.
    const stateReported = React.useRef(false);
    useEffect(() => {
        if (!stateReported.current) { stateReported.current = true; return; }
        onStateChange?.(index, { activeLayers, serverVideoFile });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeLayers, serverVideoFile]);

    // True when the current server file already carries burned-in content.
    // Browser (Remotion) renders compose over the ORIGINAL clip, so using them
    // here would silently drop those burns — chain via server FFmpeg instead.
    const hasServerBurns = /(^|_)(subtitled|hook|hooked)_/.test(serverVideoFile || '');

    // The hook currently burned into the server file (auto-hook or a manual
    // one). /api/hook REPLACES it; tracked locally so the modal stays honest
    // after edits without refetching the job.
    const [burnedHook, setBurnedHook] = useState(clip.auto_hook?.text || null);

    // Fetch clip duration from transcript endpoint
    useEffect(() => {
        if (!jobId || index === undefined) return;
        apiFetch(`/api/clip/${jobId}/${index}/transcript`)
            .then(res => res.ok ? res.json() : null)
            .then(data => {
                if (data && data.durationSec) setClipDuration(data.durationSec);
            })
            .catch(() => {});
    }, [jobId, index]);

    // Which platforms the selected profile actually has linked. `null` means
    // unknown (profile list not loaded) — in that case nothing is gated.
    const knownConnections = Array.isArray(connectedPlatforms);
    const noAccountsConnected = !hasUnifiedAccounts && knownConnections && connectedPlatforms.length === 0;
    const platformOptions = knownConnections
        ? PLATFORM_OPTIONS.map((o) => (connectedPlatforms.includes(o.value) ? o : { ...o, disabled: true, hint: 'not connected' }))
        : PLATFORM_OPTIONS;

    const handleConnectAccounts = () => {
        setShowModal(false);
        if (onConnectSocials) onConnectSocials();
        else if (onOpenPublishTab) onOpenPublishTab();
        else window.open('https://app.upload-post.com', '_blank', 'noopener');
    };

    const handleGenerateViralCopy = async () => {
        setGeneratingCopy(true);
        try {
            const res = await apiJson('/api/publish/generate-copy', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: jobId || '',
                    filename: clip.filename || '',
                    clip,
                    use_ai: true,
                }),
            });
            const pack = res.viral_pack || null;
            if (pack) {
                setViralPack(pack);
                if (pack.youtube_title) setPostTitle(pack.youtube_title);
                if (pack.tiktok_caption || pack.youtube_description) {
                    setPostDescription(pack.tiktok_caption || pack.youtube_description);
                }
            }
        } catch (err) {
            setPostResult({ success: false, msg: err?.message || 'Failed to generate viral copy.' });
        } finally {
            setGeneratingCopy(false);
        }
    };

    // Initialize/Reset form when modal opens
    useEffect(() => {
        if (showModal) {
            setPostTitle(viralPack?.youtube_title || clip.video_title_for_youtube_short || "Viral Short");
            setPostDescription(viralPack?.tiktok_caption || clip.video_description_for_instagram || clip.video_description_for_tiktok || "");
            setIsScheduling(false);
            setScheduleDate("");
            setPostResult(null);
            apiJson('/api/publish/accounts')
                .then((d) => {
                    const list = d.connections || [];
                    setLocalPublishConns(list);
                    if (list.length > 0 && selectedConnIds.length === 0) {
                        setSelectedConnIds(list.filter((c) => c.status === 'connected').map((c) => c.id));
                    }
                })
                .catch(() => {});
            // Only preselect platforms the profile can actually publish to.
            if (knownConnections) {
                setPlatforms(flagsFromList(connectedPlatforms));
            }
        }
        // Reset only when the modal opens for a clip; connection changes while
        // it is open must not wipe the user's selection.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showModal, clip]);

    const handleAutoEdit = async () => {
        setIsEditing(true);
        setEditError(null);
        try {
            const apiKey = geminiApiKey || localStorage.getItem('gemini_key');

            // Managed (paid) users get the Gemini key resolved server-side;
            // self-host resolves saved DB key if present, or browser local key.
            if (!apiKey && !geminiConfigured && !isManaged) {
                throw new Error("Gemini API Key is missing. Please set it in Settings.");
            }
            const geminiHeaders = apiKey ? { 'X-Gemini-Key': apiKey } : {};

            // Try Remotion effects endpoint first
            const effectsRes = hasServerBurns ? null : await apiFetch('/api/effects/generate', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...geminiHeaders
                },
                body: JSON.stringify({
                    job_id: jobId,
                    clip_index: index,
                    input_filename: serverVideoFile
                })
            });

            if (effectsRes && effectsRes.ok) {
                const data = await effectsRes.json();
                if (data.effects && data.effects.segments) {
                    const newLayers = { ...activeLayers, effects: data.effects };
                    setActiveLayers(newLayers);
                    const blobUrl = await renderInBrowser({
                        videoUrl: originalVideoUrl,
                        durationInSeconds: clipDuration,
                        subtitles: newLayers.subtitles,
                        hook: newLayers.hook,
                        effects: newLayers.effects,
                    });
                    setCurrentVideoUrl(blobUrl);
                    if (videoRef.current) videoRef.current.load();
                    return;
                }
            }

            // Fallback: legacy FFmpeg edit endpoint
            const res = await apiFetch('/api/edit', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...geminiHeaders
                },
                body: JSON.stringify({
                    job_id: jobId,
                    clip_index: index,
                    input_filename: serverVideoFile
                })
            });

            if (!res.ok) {
                const errText = await res.text();
                try {
                    const jsonErr = JSON.parse(errText);
                    throw new Error(jsonErr.detail || errText);
                } catch (e) {
                    throw new Error(errText);
                }
            }

            const data = await res.json();
            if (data.new_video_url) {
                setCurrentVideoUrl(getApiUrl(data.new_video_url));
                setServerVideoFile(data.new_video_url.split('/').pop());
                if (videoRef.current) {
                    videoRef.current.load();
                }
            }

        } catch (e) {
            setEditError(e.message);
            setTimeout(() => setEditError(null), 5000);
        } finally {
            setIsEditing(false);
        }
    };

    // Clips are captioned by default, so "no captions" has to be reachable.
    // Nothing is re-encoded: the server still holds the clean file next to the
    // captioned one and just points this clip back at it.
    const handleRemoveSubtitles = async () => {
        setIsSubtitling(true);
        setEditError(null);
        try {
            const res = await apiFetch('/api/subtitle/remove', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: jobId, clip_index: index, input_filename: serverVideoFile,
                }),
            });
            if (!res.ok) throw new Error(await res.text());
            const data = await res.json();
            if (data.new_video_url) {
                const serverUrl = getApiUrl(data.new_video_url);
                setServerVideoFile(data.new_video_url.split('/').pop());
                const remaining = { ...activeLayers, subtitles: null };
                setActiveLayers(remaining);
                if (remaining.hook || remaining.effects) {
                    setCurrentVideoUrl(await renderInBrowser({
                        videoUrl: serverUrl,
                        durationInSeconds: clipDuration,
                        subtitles: null,
                        hook: remaining.hook,
                        effects: remaining.effects,
                    }));
                } else {
                    setCurrentVideoUrl(serverUrl);
                }
                if (videoRef.current) videoRef.current.load();
                setShowSubtitleModal(false);
            }
        } catch (e) {
            setEditError(e.message);
            setTimeout(() => setEditError(null), 5000);
        } finally {
            setIsSubtitling(false);
        }
    };

    const handleSubtitle = async (options) => {
        setIsSubtitling(true);
        setEditError(null);
        try {
            // Karaoke styles are burned server-side (ASS word-highlight render);
            // the in-browser Remotion path only handles classic styles, and only
            // when the server file has no burned-in content to preserve.
            if (options.remotion && options.style !== 'karaoke' && !hasServerBurns) {
                // Accumulate layer and render all layers together
                const newLayers = { ...activeLayers, subtitles: options.remotion };
                setActiveLayers(newLayers);
                const blobUrl = await renderInBrowser({
                    videoUrl: originalVideoUrl,
                    durationInSeconds: clipDuration,
                    subtitles: newLayers.subtitles,
                    hook: newLayers.hook,
                    effects: newLayers.effects,
                });
                setCurrentVideoUrl(blobUrl);
                if (videoRef.current) videoRef.current.load();
                setShowSubtitleModal(false);
                return;
            }

            // Fallback: legacy FFmpeg
            const res = await apiFetch('/api/subtitle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: jobId,
                    clip_index: index,
                    position: options.position,
                    font_size: options.fontSize,
                    font_name: options.fontName,
                    font_color: options.fontColor,
                    border_color: options.borderColor,
                    border_width: options.borderWidth,
                    bg_color: options.bgColor,
                    bg_opacity: options.bgOpacity,
                    style: options.style || 'classic',
                    highlight_color: options.highlightColor || '#FFD700',
                    effect: options.effect || 'none',
                    base_opacity: options.baseOpacity ?? 1.0,
                    uppercase: options.uppercase || false,
                    reveal: options.reveal || false,
                    shadow: options.shadow || 0,
                    max_chars: options.maxChars ?? null,
                    max_duration: options.maxDuration ?? null,
                    input_filename: serverVideoFile,
                    // Edited caption text (clip-relative ms); null = server
                    // regenerates from the transcript as before.
                    words: options.captions || null
                })
            });

            if (!res.ok) throw new Error(await res.text());
            const data = await res.json();
            if (data.new_video_url) {
                const serverUrl = getApiUrl(data.new_video_url);
                setServerVideoFile(data.new_video_url.split('/').pop());
                // Subtitles are burned into the server file now — drop the
                // browser subtitle layer and re-compose any remaining browser
                // layers (hook/effects) over the new file so they aren't lost.
                const remaining = { ...activeLayers, subtitles: null };
                setActiveLayers(remaining);
                if (remaining.hook || remaining.effects) {
                    const blobUrl = await renderInBrowser({
                        videoUrl: serverUrl,
                        durationInSeconds: clipDuration,
                        subtitles: null,
                        hook: remaining.hook,
                        effects: remaining.effects,
                    });
                    setCurrentVideoUrl(blobUrl);
                } else {
                    setCurrentVideoUrl(serverUrl);
                }
                if (videoRef.current) videoRef.current.load();
                setShowSubtitleModal(false);
            }
        } catch (e) {
            setEditError(e.message);
            setTimeout(() => setEditError(null), 5000);
        } finally {
            setIsSubtitling(false);
        }
    };

    const handleHook = async (hookData) => {
        setIsHooking(true);
        setEditError(null);
        try {
            if (hookData.remotion && !hasServerBurns) {
                // Accumulate layer and render all layers together
                const newLayers = { ...activeLayers, hook: hookData.remotion };
                setActiveLayers(newLayers);
                const blobUrl = await renderInBrowser({
                    videoUrl: originalVideoUrl,
                    durationInSeconds: clipDuration,
                    subtitles: newLayers.subtitles,
                    hook: newLayers.hook,
                    effects: newLayers.effects,
                });
                setCurrentVideoUrl(blobUrl);
                if (videoRef.current) videoRef.current.load();
                setShowHookModal(false);
                return;
            }

            // Fallback: legacy FFmpeg
            const payload = typeof hookData === 'string'
                ? { text: hookData, position: 'top', size: 'M' }
                : hookData;

            const res = await apiFetch('/api/hook', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: jobId,
                    clip_index: index,
                    text: payload.text,
                    position: payload.position,
                    size: payload.size,
                    style: payload.style || 'pill',
                    font: payload.font || null,
                    duration_seconds: payload.remotion?.displayDurationSec ?? null,
                    input_filename: serverVideoFile
                })
            });

            if (!res.ok) throw new Error(await res.text());
            const data = await res.json();
            if (data.new_video_url) {
                setCurrentVideoUrl(getApiUrl(data.new_video_url));
                setServerVideoFile(data.new_video_url.split('/').pop());
                setBurnedHook(data.burned_hook?.text ?? payload.text ?? null);
                if (videoRef.current) videoRef.current.load();
                setShowHookModal(false);
            }
        } catch (e) {
            setEditError(e.message);
            setTimeout(() => setEditError(null), 5000);
        } finally {
            setIsHooking(false);
        }
    };

    // Strip the burned hook (auto-hook or manual) off the server file.
    const handleRemoveHook = async () => {
        setIsHooking(true);
        setEditError(null);
        try {
            const res = await apiFetch('/api/hook', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: jobId,
                    clip_index: index,
                    remove: true,
                    input_filename: serverVideoFile,
                }),
            });
            if (!res.ok) throw new Error(await res.text());
            const data = await res.json();
            if (data.new_video_url) {
                setCurrentVideoUrl(getApiUrl(data.new_video_url));
                setServerVideoFile(data.new_video_url.split('/').pop());
                setBurnedHook(null);
                if (videoRef.current) videoRef.current.load();
                setShowHookModal(false);
            }
        } catch (e) {
            setEditError(e.message);
            setTimeout(() => setEditError(null), 5000);
        } finally {
            setIsHooking(false);
        }
    };

    const handleTranslate = async (options) => {
        console.log('[Translate] Starting translation with options:', options);
        setIsTranslating(true);
        setEditError(null);
        try {
            const apiKey = elevenLabsKey;
            console.log('[Translate] API Key available:', !!apiKey || elevenLabsConfigured);

            if (!apiKey && !elevenLabsConfigured) {
                throw new Error("ElevenLabs API Key is missing. Please set it in Settings.");
            }

            const requestBody = {
                job_id: jobId,
                clip_index: index,
                target_language: options.targetLanguage,
                input_filename: serverVideoFile
            };
            console.log('[Translate] Request body:', requestBody);
            console.log('[Translate] Sending request to /api/translate');

            const translateHeaders = { 'Content-Type': 'application/json' };
            if (apiKey) translateHeaders['X-ElevenLabs-Key'] = apiKey;

            const res = await apiFetch('/api/translate', {
                method: 'POST',
                headers: translateHeaders,
                body: JSON.stringify(requestBody)
            });

            console.log('[Translate] Response status:', res.status);

            if (!res.ok) {
                const errText = await res.text();
                console.error('[Translate] Error response:', errText);
                try {
                    const jsonErr = JSON.parse(errText);
                    throw new Error(jsonErr.detail || errText);
                } catch (e) {
                    if (e.message !== errText) throw e;
                    throw new Error(errText);
                }
            }

            const data = await res.json();
            console.log('[Translate] Success response:', data);
            if (data.new_video_url) {
                setCurrentVideoUrl(getApiUrl(data.new_video_url));
                setServerVideoFile(data.new_video_url.split('/').pop());
                if (videoRef.current) {
                    videoRef.current.load();
                }
                setShowTranslateModal(false);
            }

        } catch (e) {
            console.error('[Translate] Exception:', e);
            setEditError(e.message);
            setTimeout(() => setEditError(null), 5000);
        } finally {
            setIsTranslating(false);
        }
    };

    // Managed (cloud plan/trial) users post with the server-side key — no BYOK needed,
    // or any self-hosted user with linked Postiz / Direct / Upload-Post connections.
    const legacyCanPost = isManaged || ((Boolean(uploadPostKey) || uploadPostConfigured) && uploadUserId);
    const canPost = hasUnifiedAccounts || legacyCanPost;

    const handlePost = async () => {
        if (hasUnifiedAccounts && selectedConnIds.length > 0) {
            if (isScheduling && !scheduleDate) {
                setPostResult({ success: false, msg: "Select a schedule date and time." });
                return;
            }
            setPosting(true);
            setPostResult(null);
            try {
                const effMode = isScheduling ? 'schedule' : publishMode;
                const res = await apiJson('/api/publish/queue', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        job_id: jobId || '',
                        clip_filename: clip.filename || (clip.video_url || '').split('?')[0].split('/').pop() || '',
                        clip,
                        connection_ids: selectedConnIds,
                        mode: effMode,
                        scheduled_at: isScheduling && scheduleDate ? new Date(scheduleDate).toISOString() : null,
                        viral_pack: viralPack,
                        title: postTitle,
                        caption: postDescription,
                    }),
                });
                const posts = res.posts || [];
                const okCount = posts.filter((p) => p.status === 'published' || p.status === 'scheduled' || p.status === 'draft').length;
                const failPosts = posts.filter((p) => p.status === 'failed');
                if (failPosts.length === 0) {
                    setPostResult({
                        success: true,
                        msg: effMode === 'schedule' || effMode === 'smart_queue'
                            ? `Queued ${okCount} scheduled post(s) cleanly.`
                            : effMode === 'draft'
                                ? `Saved ${okCount} draft(s) cleanly.`
                                : `Published cleanly to ${okCount} connected channel(s).`,
                    });
                } else {
                    setPostResult({
                        success: okCount > 0,
                        msg: `${okCount} succeeded, ${failPosts.length} failed: ${failPosts[0].last_error || 'Check Auto Publish Queue'}`,
                    });
                }
            } catch (err) {
                setPostResult({ success: false, msg: err?.message || "Failed to publish via connected channels." });
            } finally {
                setPosting(false);
            }
            return;
        }

        if (!legacyCanPost) {
            setPostResult({ success: false, msg: "Connect a social account in Auto Publish -> Auto-Publish Settings first." });
            return;
        }

        if (noAccountsConnected) {
            setPostResult({ success: false, msg: "Connect a social account first." });
            return;
        }

        const selectedPlatforms = Object.keys(platforms).filter(k => platforms[k]);
        if (selectedPlatforms.length === 0) {
            setPostResult({ success: false, msg: "Select at least one platform." });
            return;
        }

        if (isScheduling && !scheduleDate) {
            setPostResult({ success: false, msg: "Please select a date and time." });
            return;
        }

        setPosting(true);
        setPostResult(null);

        try {
            const payload = {
                job_id: jobId,
                clip_index: index,
                api_key: uploadPostKey,
                user_id: uploadUserId,
                platforms: selectedPlatforms,
                title: postTitle,
                description: postDescription
            };

            if (isScheduling && scheduleDate) {
                // Convert to ISO-8601
                payload.scheduled_date = new Date(scheduleDate).toISOString();
                // Optional: pass timezone if needed, backend defaults to UTC or we can send user's timezone
                payload.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
            }

            const res = await apiFetch('/api/social/post', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                const errText = await res.text();
                let detail = errText;
                try { detail = JSON.parse(errText).detail || errText; } catch { /* not JSON */ }
                throw new Error(detail);
            }

            const sent = await res.json().catch(() => ({}));
            // Free plan: posting is a paid feature it can try a few times.
            const freeLeft = typeof sent?.free_posts_left === 'number'
                ? ` ${sent.free_posts_left} free post${sent.free_posts_left === 1 ? '' : 's'} left; posting is part of the paid plans.`
                : '';
            if (isScheduling || !sent?.request_id) {
                setPostResult({ success: true, msg: (isScheduling ? "Scheduled." : "Sent for publishing.") + freeLeft });
                setTimeout(() => {
                    setShowModal(false);
                    setPostResult(null);
                }, 3000);
                return;
            }
            // A 200 only means Upload-Post took the file: follow the post to
            // its real end, so a platform that fails says so here.
            setPostResult({ success: true, msg: "Publishing…" });
            const outcome = await followPost(sent.request_id);
            if (outcome.failed.length) {
                setPostResult({ success: false, msg: `Failed on ${outcome.failed.join('; ')}` });
                track('SocialPostFailed', { props: { platforms: selectedPlatforms.join(',') } });
            } else {
                setPostResult({ success: true, msg: (outcome.done ? "Posted." : "Still publishing: check your accounts in a few minutes.") + freeLeft });
                setTimeout(() => {
                    setShowModal(false);
                    setPostResult(null);
                }, 3000);
            }

        } catch (e) {
            if (e instanceof QuotaError) {
                setShowModal(false);
                openQuotaWall(e, 'social_post');
                return;
            }
            setPostResult({ success: false, msg: `Failed: ${e.message}` });
        } finally {
            setPosting(false);
        }
    };

    // Browser-rendered previews (Remotion) live in a blob: URL that exists only
    // in this tab, so they always win over the durable copy.
    const playbackUrl = (durableSrc && !durableFailed && !String(currentVideoUrl || '').startsWith('blob:'))
        ? durableSrc
        : currentVideoUrl;

    const durationReadout = formatDuration(clip);
    const timeRange = formatTimeRange(clip);
    const hasScore = Number.isFinite(clip.predicted_score);
    const roundedScore = hasScore ? Math.round(clip.predicted_score) : null;
    const isPeakScore = roundedScore !== null && roundedScore >= 85;

    return (
        <div
            className="card rounded-[12px] overflow-hidden flex flex-col md:flex-row group hover:border-white/[0.14] transition-[border-color] duration-150 animate-fade md:min-h-[420px]"
            style={{ animationDelay: `${Math.min(index, 6) * 0.04}s` }}
        >
            {/* Left: Video Preview — 9:16 column matching the fixed card height */}
            <div className="w-full max-w-[calc(64vh*0.5625)] md:max-w-none mx-auto md:mx-0 md:w-[236px] bg-[#000000] relative shrink-0 aspect-[9/16] md:aspect-auto group/video">
                <video
                    ref={videoRef}
                    src={playbackUrl}
                    controls
                    className="w-full h-full object-contain"
                    playsInline
                    onLoadedMetadata={(e) => {
                        if (e.target.videoWidth) {
                            setResolution(`${e.target.videoWidth}×${e.target.videoHeight}`);
                            setIsUpright(e.target.videoHeight > e.target.videoWidth);
                        }
                    }}
                    onError={() => {
                        if (playbackUrl === durableSrc) {
                            setDurableFailed(true);
                            return;
                        }
                        if (durable?.url && currentVideoUrl !== durable.url) setCurrentVideoUrl(durable.url);
                        else setVideoErrored(true);
                    }}
                    onPlay={() => {
                        if (!hasPlayed) track('ClipPlayed', { props: { clip_index: index, clips: clipCount } });
                        setHasPlayed(true);
                        const currentTime = videoRef.current ? videoRef.current.currentTime : 0;
                        onPlay && onPlay(clip.start + currentTime);
                    }}
                    onPause={() => onPause && onPause()}
                    onEnded={() => {
                        if (videoRef.current) {
                            videoRef.current.currentTime = 0;
                            videoRef.current.play();
                        }
                    }}
                />
                <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    <span className="bg-[#09090b]/85 border border-white/[0.12] text-[#ededed] font-mono text-xs tabular-nums px-2 py-0.5 rounded-[6px]">
                        Clip {index + 1}
                    </span>
                    {hasScore && (
                        <span
                            className="bg-[#09090b]/85 border border-white/[0.12] font-mono text-xs tabular-nums px-2 py-0.5 rounded-[6px] flex items-center"
                            title="Peakclips content-intelligence score, from 0 to 100"
                        >
                            <span className={`font-medium ${isPeakScore ? 'text-[#c98a3b]' : 'text-[#ededed]'}`}>
                                {roundedScore}
                            </span>
                            <span className="text-[#9898a1]">/100</span>
                        </span>
                    )}
                </div>

                {/* Auto Edit Overlay if Processing */}
                {isEditing && (
                    <div className="absolute inset-0 bg-[#09090b]/85 flex flex-col items-center justify-center z-10 p-4 text-center">
                        <Loader2 size={24} strokeWidth={1.5} className="text-[#ededed] animate-spin mb-3" />
                        <span className="text-xs font-medium text-[#ededed]">AI edit in progress…</span>
                        <span className="text-xs text-[#9898a1] mt-1">Applying reframing and pacing</span>
                    </div>
                )}
            </div>

            {/* Right: Content & Details */}
            <div className="flex-1 p-5 flex flex-col overflow-hidden min-w-0">
                <div className="mb-4">
                    <h3 className="text-base font-medium text-[#ededed] leading-snug line-clamp-2 mb-2 break-words" title={clip.video_title_for_youtube_short}>
                        {clip.video_title_for_youtube_short || `Clip ${index + 1}`}
                    </h3>
                    {clip.why && (
                        <div
                            className="relative mb-2.5"
                            onMouseEnter={() => setWhyOpen(true)}
                            onMouseLeave={() => setWhyOpen(false)}
                        >
                            <p
                                ref={whyRef}
                                className={`text-xs text-[#a1a1aa] leading-relaxed line-clamp-2 break-words ${whyClamped ? 'cursor-pointer' : ''}`}
                                onClick={() => whyClamped && setWhyOpen(v => !v)}
                                aria-label="Why Peakclips picked this moment"
                            >
                                {clip.why}
                            </p>
                            {whyClamped && whyOpen && (
                                <div
                                    role="tooltip"
                                    className="absolute left-0 right-0 top-full mt-1 z-20 bg-[#18181b] border border-white/[0.14] rounded-[8px] px-3 py-2 text-xs text-[#ededed] leading-relaxed"
                                >
                                    {clip.why}
                                </div>
                            )}
                        </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                        {timeRange && (
                            <span className="timecode-chip shrink-0">
                                {timeRange}
                            </span>
                        )}
                        {durationReadout && (
                            <span className="font-mono text-xs tabular-nums text-[#9898a1] shrink-0">{durationReadout}</span>
                        )}
                        {resolution && (
                            <span className="font-mono text-xs tabular-nums text-[#9898a1] shrink-0">{resolution}</span>
                        )}
                        {clip.clip_category && (
                            <span className="rounded-[6px] bg-[#18181b] border border-white/[0.08] px-2 py-0.5 text-xs text-[#ededed] shrink-0">
                                {clip.clip_category}
                            </span>
                        )}
                        {clip.scores?.chat_explosion >= 40 && (
                            <span className="rounded-[6px] bg-[#18181b] border border-white/[0.08] px-2 py-0.5 font-mono text-xs tabular-nums text-[#c98a3b] shrink-0">
                                Chat {Math.round(clip.scores.chat_explosion)}/100
                            </span>
                        )}
                        {clip.needs_context_stitch && (
                            <span className="rounded-[6px] bg-[#18181b] border border-white/[0.08] px-2 py-0.5 text-xs text-[#a1a1aa] shrink-0" title="Includes earlier setup segment match">
                                Context stitch
                            </span>
                        )}
                        {isPro && (
                            <span className="rounded-[6px] bg-[#18181b] border border-white/[0.12] px-2 py-0.5 text-xs text-[#ededed] shrink-0">
                                Pro mode
                            </span>
                        )}
                        {!isPro && clip.pro_suggested && (
                            <span className="rounded-[6px] bg-[#09090b] border border-white/[0.08] px-2 py-0.5 text-xs text-[#a1a1aa] shrink-0">
                                Pro suggested
                            </span>
                        )}
                    </div>
                    {clip.scores && (
                        <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#9898a1]">
                            <span>
                                Overall{' '}
                                <span className={clip.scores.overall >= 85 ? 'text-[#c98a3b]' : 'text-[#ededed]'}>
                                    {clip.scores.overall}
                                </span>
                            </span>
                            <span>
                                Hook <span className="text-[#a1a1aa]">{clip.scores.hook}</span>
                            </span>
                            <span>
                                Context <span className="text-[#a1a1aa]">{clip.scores.context_completeness}</span>
                            </span>
                            <span>
                                Emotion <span className="text-[#a1a1aa]">{clip.scores.emotion}</span>
                            </span>
                            {clip.scores.visual > 0 && (
                                <span>
                                    Visual <span className="text-[#a1a1aa]">{clip.scores.visual}</span>
                                </span>
                            )}
                        </div>
                    )}
                    {clip.chat_reaction_summary && (
                        <p className="mt-2 text-xs text-[#a1a1aa] leading-snug">
                            {clip.chat_reaction_summary}
                            {Array.isArray(clip.peak_chat_messages) && clip.peak_chat_messages.length > 0 && (
                                <span className="text-[#9898a1]"> · &ldquo;{clip.peak_chat_messages[0]}&rdquo;</span>
                            )}
                        </p>
                    )}
                </div>

                {/* Descriptions (compact) — full text lives in the modal */}
                <div className="flex-1 min-h-0 space-y-2 mb-4">
                    <div className="bg-[#09090b] rounded-[8px] px-3 py-2 border border-white/[0.08] flex items-center gap-3 min-w-0 overflow-hidden">
                        <span className="text-xs font-medium text-[#9898a1] w-20 shrink-0">YouTube</span>
                        <p className="text-xs text-[#ededed] truncate flex-1 min-w-0">
                            {clip.video_title_for_youtube_short || "Untitled clip"}
                        </p>
                        <button
                            type="button"
                            onClick={() => handleCopy('youtube', clip.video_title_for_youtube_short || "Untitled clip")}
                            aria-label="Copy YouTube title"
                            className="p-1 rounded-[6px] text-[#9898a1] hover:text-[#ededed] transition-[color] duration-150 shrink-0"
                        >
                            {copied === 'youtube' ? <Check size={16} strokeWidth={1.5} className="text-[#4cc38a]" /> : <Copy size={16} strokeWidth={1.5} />}
                        </button>
                    </div>

                    <div className="bg-[#09090b] rounded-[8px] px-3 py-2 border border-white/[0.08] flex items-center gap-3 min-w-0 overflow-hidden">
                        <span className="text-xs font-medium text-[#9898a1] w-20 shrink-0">TikTok / IG</span>
                        <p className="text-xs text-[#ededed] truncate flex-1 min-w-0">
                            {clip.video_description_for_tiktok || clip.video_description_for_instagram}
                        </p>
                        <button
                            type="button"
                            onClick={() => handleCopy('caption', clip.video_description_for_tiktok || clip.video_description_for_instagram)}
                            aria-label="Copy caption"
                            className="p-1 rounded-[6px] text-[#9898a1] hover:text-[#ededed] transition-[color] duration-150 shrink-0"
                        >
                            {copied === 'caption' ? <Check size={16} strokeWidth={1.5} className="text-[#4cc38a]" /> : <Copy size={16} strokeWidth={1.5} />}
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowDescModal(true)}
                        className="w-full flex items-center justify-center gap-2 py-2 rounded-[8px] border border-dashed border-white/[0.08] text-xs font-medium text-[#9898a1] hover:text-[#ededed] hover:border-white/[0.16] transition-[border-color,color] duration-150"
                    >
                        <FileText size={16} strokeWidth={1.5} /> View descriptions
                    </button>
                </div>

                {/* Error Message */}
                {editError && (
                    <div className="mb-3 px-3 py-2 rounded-[8px] text-xs text-[#e5484d] bg-[#e5484d]/10 border border-[#e5484d]/25 flex items-center gap-2">
                        <AlertCircle size={16} strokeWidth={1.5} className="shrink-0" />
                        {editError}
                    </div>
                )}

                {canSwitchMode && !isPro && clip.pro_suggested && (
                    <button
                        type="button"
                        onClick={handleMode}
                        disabled={isSwitchingMode}
                        className="mb-3 w-full flex items-center gap-3 px-3 py-2.5 rounded-[8px] border border-[#c98a3b]/40 bg-[#18181b] hover:border-[#c98a3b]/70 text-left transition-[border-color] duration-150 disabled:opacity-70"
                    >
                        {isSwitchingMode
                            ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-[#c98a3b] shrink-0" />
                            : <Sparkles size={16} strokeWidth={1.5} className="text-[#c98a3b] shrink-0" />}
                        <span className="min-w-0">
                            <span className="block text-sm font-medium text-[#ededed]">
                                {isSwitchingMode ? 'Rendering pro mode…' : 'Try pro mode on this clip'}
                            </span>
                            <span className="block text-xs leading-snug text-[#a1a1aa]">
                                Tighter face framing, dead air removed, graded color. Reversible anytime.
                            </span>
                        </span>
                    </button>
                )}
                {canSwitchMode && (isPro || !clip.pro_suggested) && (
                    <p className="mb-2.5 text-xs leading-snug text-[#9898a1]">
                        {isPro
                            ? 'Pro mode active: tighter face framing and dead air removed. Switch back anytime.'
                            : 'Pro mode is tuned for talking-head and podcast clips.'}
                    </p>
                )}

                {/* Actions Footer */}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2 mt-auto pt-4 border-t border-white/[0.08]">
                    {onEditClip && (
                        <button
                            type="button"
                            onClick={() => onEditClip(index)}
                            className={QUIET_BTN}
                        >
                            <Scissors size={16} strokeWidth={1.5} className="text-[#9898a1] group-hover:text-[#ededed] transition-[color] duration-150 shrink-0" />
                            Edit clip
                        </button>
                    )}

                    {onReframeClip && (
                        <button
                            type="button"
                            onClick={() => onReframeClip(index)}
                            className={QUIET_BTN}
                        >
                            <Crosshair size={16} strokeWidth={1.5} className="text-[#9898a1] group-hover:text-[#ededed] transition-[color] duration-150 shrink-0" />
                            Reframing
                        </button>
                    )}

                    {canSwitchMode && (
                        <button
                            type="button"
                            onClick={handleMode}
                            disabled={isSwitchingMode}
                            title="Pro mode: tighter face framing, dead air cut, graded look"
                            className={!isPro && clip.pro_suggested
                                ? 'btn-primary rounded-[8px] flex-col gap-1 py-2.5 sm:py-2 px-1.5 text-xs leading-none whitespace-nowrap'
                                : QUIET_BTN}
                        >
                            {isSwitchingMode
                                ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin shrink-0" />
                                : <Sparkles size={16} strokeWidth={1.5} className={!isPro && clip.pro_suggested ? 'shrink-0' : `${isPro ? 'text-[#c98a3b]' : 'text-[#9898a1]'} group-hover:text-[#ededed] transition-[color] duration-150 shrink-0`} />}
                            {isSwitchingMode ? 'Rendering…' : isPro ? 'Normal mode' : 'Pro mode'}
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={handleAutoEdit}
                        disabled={isEditing}
                        className={QUIET_BTN}
                    >
                        {isEditing ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin shrink-0" /> : <Wand2 size={16} strokeWidth={1.5} className="text-[#9898a1] group-hover:text-[#ededed] transition-[color] duration-150 shrink-0" />}
                        {isEditing ? 'Editing…' : 'Auto edit'}
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowSubtitleModal(true)}
                        disabled={isSubtitling}
                        className={QUIET_BTN}
                    >
                        {isSubtitling ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin shrink-0" /> : <Type size={16} strokeWidth={1.5} className="text-[#9898a1] group-hover:text-[#ededed] transition-[color] duration-150 shrink-0" />}
                        {isSubtitling ? 'Adding…' : 'Subtitles'}
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowHookModal(true)}
                        disabled={isHooking}
                        className={QUIET_BTN}
                    >
                        {isHooking ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin shrink-0" /> : <Wand2 size={16} strokeWidth={1.5} className="text-[#9898a1] group-hover:text-[#ededed] transition-[color] duration-150 shrink-0" />}
                        {isHooking ? 'Saving…' : 'Edit hook'}
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowTranslateModal(true)}
                        disabled={isTranslating}
                        className={QUIET_BTN}
                    >
                        {isTranslating ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin shrink-0" /> : <Languages size={16} strokeWidth={1.5} className="text-[#9898a1] group-hover:text-[#ededed] transition-[color] duration-150 shrink-0" />}
                        {isTranslating ? 'Translating…' : 'Dub voice'}
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowModal(true)}
                        className="btn-primary rounded-[8px] flex-col gap-1 py-2.5 sm:py-2 px-1.5 text-xs leading-none whitespace-nowrap"
                    >
                        <Share2 size={16} strokeWidth={1.5} className="shrink-0" /> Post
                    </button>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.preventDefault();
                            if (plan === 'free' && !watermarkNoticeDismissed(jobId)) {
                                setShowWatermarkModal(true);
                                return;
                            }
                            downloadClip();
                        }}
                        className={`${QUIET_BTN} font-mono tabular-nums${onEditClip ? ' col-span-2' : ''}`}
                    >
                        <Download size={16} strokeWidth={1.5} className="text-[#9898a1] group-hover:text-[#ededed] transition-[color] duration-150 shrink-0" />
                        {downloadPct === null ? 'Download' : `${downloadPct}%`}
                    </button>
                </div>
            </div>

            {/* Descriptions Modal */}
            <Modal
                isOpen={showDescModal}
                onClose={() => setShowDescModal(false)}
                eyebrow="Generated copy"
                title="Descriptions & Viral Hooks"
                size="md"
            >
                <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                        <span className="text-xs text-[#9898a1]">
                            Generate platform-native hooks, titles, captions &amp; # tags powered by Peakclips AI.
                        </span>
                        <button
                            type="button"
                            disabled={generatingCopy}
                            onClick={handleGenerateViralCopy}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-brass/20 hover:bg-brass/30 border border-brass/40 text-brass inline-flex items-center gap-1.5 shrink-0"
                        >
                            {generatingCopy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                            {generatingCopy ? 'Generating…' : 'Generate Viral Pack'}
                        </button>
                    </div>
                    {viralPack && (
                        <div className="p-3 rounded-[10px] bg-white/[0.025] border border-brass/30 space-y-2 text-xs">
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-[11px] uppercase text-brass">3s Opening Hook</span>
                                <button type="button" onClick={() => handleCopy('vp_hook', viralPack.hook_text)} className="text-[11px] text-[#9898a1] hover:text-white inline-flex items-center gap-1">
                                    {copied === 'vp_hook' ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                                    {copied === 'vp_hook' ? 'Copied' : 'Copy'}
                                </button>
                            </div>
                            <div className="text-[#ededed] font-medium">{viralPack.hook_text}</div>
                            <div className="text-[11px] text-[#9898a1]">
                                Title: <span className="text-[#ededed]">{viralPack.youtube_title}</span>
                            </div>
                            <div className="text-[11px] text-brass/90">
                                {(viralPack.hashtags || []).join(' ')}
                            </div>
                        </div>
                    )}
                    <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label className="text-xs font-medium text-[#a1a1aa]">YouTube title</label>
                            <button
                                type="button"
                                onClick={() => handleCopy('youtube', clip.video_title_for_youtube_short || "Untitled clip")}
                                aria-label="Copy YouTube title"
                                className="p-1 rounded-[6px] text-[#9898a1] hover:text-[#ededed] transition-[color] duration-150 shrink-0"
                            >
                                {copied === 'youtube' ? <Check size={16} strokeWidth={1.5} className="text-[#4cc38a]" /> : <Copy size={16} strokeWidth={1.5} />}
                            </button>
                        </div>
                        <p className="text-sm text-[#ededed] select-all break-words bg-[#09090b] rounded-[8px] p-3 border border-white/[0.08]">
                            {clip.video_title_for_youtube_short || "Untitled clip"}
                        </p>
                    </div>

                    <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label className="text-xs font-medium text-[#a1a1aa]">TikTok / IG caption</label>
                            <button
                                type="button"
                                onClick={() => handleCopy('caption', clip.video_description_for_tiktok || clip.video_description_for_instagram)}
                                aria-label="Copy caption"
                                className="p-1 rounded-[6px] text-[#9898a1] hover:text-[#ededed] transition-[color] duration-150 shrink-0"
                            >
                                {copied === 'caption' ? <Check size={16} strokeWidth={1.5} className="text-[#4cc38a]" /> : <Copy size={16} strokeWidth={1.5} />}
                            </button>
                        </div>
                        <p className="text-sm text-[#ededed] select-all break-words bg-[#09090b] rounded-[8px] p-3 border border-white/[0.08] whitespace-pre-wrap">
                            {clip.video_description_for_tiktok || clip.video_description_for_instagram}
                        </p>
                    </div>
                </div>
            </Modal>

            {/* Post Modal */}
            <Modal
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                eyebrow="Publish"
                title="Post clip"
                size="md"
                footer={
                    (noAccountsConnected || !canPost) ? (
                        <button type="button" onClick={handleConnectAccounts} className="btn-primary rounded-[8px] w-full">
                            <Link2 size={16} strokeWidth={1.5} /> Open Auto-Publish Settings
                        </button>
                    ) : (
                        <div className="flex items-center gap-2 w-full">
                            {onOpenPublishTab && (
                                <button
                                    type="button"
                                    onClick={() => { setShowModal(false); onOpenPublishTab(); }}
                                    className="px-3.5 py-2 rounded-[8px] text-xs font-medium bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-[#ededed] shrink-0"
                                >
                                    Publish Studio →
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handlePost}
                                disabled={posting || !canPost}
                                className="btn-primary rounded-[8px] flex-1"
                            >
                                {posting ? <><Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> {isScheduling ? 'Scheduling…' : 'Publishing…'}</> : <><Share2 size={16} strokeWidth={1.5} /> {isScheduling ? 'Schedule post' : 'Publish now'}</>}
                            </button>
                        </div>
                    )
                }
            >
                {!canPost && (
                    <div className="mb-4 px-3 py-2 rounded-[8px] text-xs text-[#c98a3b] bg-[#c98a3b]/10 border border-[#c98a3b]/25 flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                            <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                            <div>Connect a social account in Auto Publish (Postiz, Bluesky, Discord, Telegram, YouTube OAuth) or configure Upload-Post first.</div>
                        </div>
                        {onOpenPublishTab && (
                            <button type="button" onClick={() => { setShowModal(false); onOpenPublishTab(); }} className="underline shrink-0 font-medium">
                                Open →
                            </button>
                        )}
                    </div>
                )}

                {noAccountsConnected && (
                    <div className="mb-4 px-3 py-2 rounded-[8px] text-xs text-[#c98a3b] bg-[#c98a3b]/10 border border-[#c98a3b]/25 flex items-start gap-2">
                        <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                        <div>No social accounts connected yet — link TikTok, Instagram, YouTube, Facebook, LinkedIn, Threads or Bluesky to publish this clip</div>
                    </div>
                )}

                {platforms.tiktok && <TikTokDraftNotice />}

                <div className="space-y-4">
                    {hasUnifiedAccounts && (
                        <div className="p-3 rounded-[10px] bg-white/[0.025] border border-white/[0.08] space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-[#ededed]">Connected Channels</span>
                                <select
                                    value={publishMode}
                                    onChange={(e) => {
                                        setPublishMode(e.target.value);
                                        setIsScheduling(e.target.value === 'schedule');
                                    }}
                                    className="input-field text-[11px] py-1 px-2"
                                >
                                    <option value="now">Publish Now</option>
                                    <option value="smart_queue">Smart Queue (Peak Hours)</option>
                                    <option value="schedule">Pick Exact Date</option>
                                    <option value="draft">Save as Postiz Draft</option>
                                </select>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {unifiedAccounts.map((acc) => {
                                    const active = selectedConnIds.includes(acc.id);
                                    return (
                                        <button
                                            key={acc.id}
                                            type="button"
                                            onClick={() =>
                                                setSelectedConnIds((prev) =>
                                                    prev.includes(acc.id) ? prev.filter((x) => x !== acc.id) : [...prev, acc.id]
                                                )
                                            }
                                            className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                                                active
                                                    ? 'bg-brass/20 border-brass/50 text-brass font-medium'
                                                    : 'bg-white/[0.03] border-white/[0.08] text-[#9898a1] hover:text-[#ededed]'
                                            }`}
                                        >
                                            {acc.account_name || acc.platform} · {acc.platform}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Title & Description */}
                    <div>
                        <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-medium text-[#a1a1aa]">Title / Hook</label>
                            <button
                                type="button"
                                disabled={generatingCopy}
                                onClick={handleGenerateViralCopy}
                                className="text-[11px] text-brass hover:underline inline-flex items-center gap-1"
                            >
                                {generatingCopy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                                {generatingCopy ? 'Generating…' : 'Generate AI Hook, Title & #'}
                            </button>
                        </div>
                        <input
                            type="text"
                            value={postTitle}
                            onChange={(e) => setPostTitle(e.target.value)}
                            className="input-field rounded-[8px]"
                            placeholder="Clip title"
                        />
                    </div>

                    <div>
                        <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">Caption</label>
                        <textarea
                            value={postDescription}
                            onChange={(e) => setPostDescription(e.target.value)}
                            rows={4}
                            className="input-field rounded-[8px] resize-none"
                            placeholder="Post caption"
                        />
                    </div>

                    {/* Scheduling */}
                    <div className="p-3 bg-[#09090b] rounded-[8px] border border-white/[0.08]">
                        <label className="flex items-center justify-between cursor-pointer">
                            <span className="flex items-center gap-2 text-sm text-[#a1a1aa]">
                                <Calendar size={16} strokeWidth={1.5} className={isScheduling ? 'text-[#ededed]' : 'text-[#9898a1]'} /> Schedule post
                            </span>
                            <input
                                type="checkbox"
                                checked={isScheduling}
                                onChange={(e) => setIsScheduling(e.target.checked)}
                                className="w-4 h-4 accent-[#ededed] cursor-pointer"
                            />
                        </label>

                        {isScheduling && (
                            <div className="mt-3 animate-fade">
                                <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">Date &amp; time</label>
                                <input
                                    type="datetime-local"
                                    value={scheduleDate}
                                    onChange={(e) => setScheduleDate(e.target.value)}
                                    className="input-field rounded-[8px] [color-scheme:dark]"
                                />
                            </div>
                        )}
                    </div>

                    {/* Platforms */}
                    <div>
                        <label className="block text-xs font-medium text-[#a1a1aa] mb-2">Platforms</label>
                        <SegmentedControl
                            multi
                            columns={4}
                            options={platformOptions}
                            value={Object.keys(platforms).filter(k => platforms[k])}
                            onChange={(arr) => setPlatforms(flagsFromList(arr))}
                        />
                    </div>

                    {postResult && (
                        <div className={`px-3 py-2 rounded-[8px] border text-xs flex items-center gap-2 ${postResult.success ? 'border-[#4cc38a]/30 bg-[#4cc38a]/10 text-[#4cc38a]' : 'border-[#e5484d]/30 bg-[#e5484d]/10 text-[#e5484d]'}`}>
                            {postResult.success ? <Check size={16} strokeWidth={1.5} className="shrink-0" /> : <AlertCircle size={16} strokeWidth={1.5} className="shrink-0" />}
                            {postResult.msg}
                        </div>
                    )}
                </div>
            </Modal>

            <SubtitleModal
                isOpen={showSubtitleModal}
                onClose={() => setShowSubtitleModal(false)}
                onGenerate={handleSubtitle}
                onApplyAll={onBulkSubtitle ? async (options) => {
                    await onBulkSubtitle(options);
                    setShowSubtitleModal(false);
                } : undefined}
                onRemove={handleRemoveSubtitles}
                bulkCount={clipCount}
                bulkProgress={bulkProgress}
                isProcessing={isSubtitling || (bulkProgress?.running ?? false)}
                videoUrl={originalVideoUrl}
                jobId={jobId}
                clipIndex={index}
                existingHook={activeLayers.hook}
            />

            <HookModal
                isOpen={showHookModal}
                onClose={() => setShowHookModal(false)}
                onGenerate={handleHook}
                isProcessing={isHooking}
                videoUrl={originalVideoUrl}
                initialText={clip.viral_hook_text}
                durationInSeconds={clip.end && clip.start ? clip.end - clip.start : 30}
                existingSubtitles={activeLayers.subtitles}
                hasCaptions={!!activeLayers.subtitles || /(^|_)subtitled_/.test(serverVideoFile || '')}
                serverRender={hasServerBurns}
                burnedHook={burnedHook}
                onRemove={burnedHook ? handleRemoveHook : null}
            />

            <TranslateModal
                isOpen={showTranslateModal}
                onClose={() => setShowTranslateModal(false)}
                onTranslate={handleTranslate}
                isProcessing={isTranslating}
                videoUrl={currentVideoUrl}
                hasApiKey={!!elevenLabsKey}
            />

            {showWatermarkModal && (
                <WatermarkModal
                    source="download"
                    jobId={jobId}
                    onUpgrade={onUpgrade}
                    onClose={() => setShowWatermarkModal(false)}
                    onContinue={downloadClip}
                />
            )}

        </div>
    );
}
