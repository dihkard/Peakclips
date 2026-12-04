import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Copy,
  ExternalLink,
  Film,
  Globe,
  Hash,
  KeyRound,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Send,
  Settings2,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Unlink,
  Video,
  Webhook,
  Zap,
} from 'lucide-react';
import SegmentedControl from './ui/SegmentedControl';
import { getApiUrl } from '../config';
import { apiFetch, apiJson } from '../lib/api';

const PLATFORM_LABELS = {
  youtube: 'YouTube Shorts',
  tiktok: 'TikTok',
  instagram: 'Instagram Reels',
  'instagram-standalone': 'Instagram Standalone',
  x: 'X (Twitter)',
  threads: 'Threads',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  'linkedin-page': 'LinkedIn Page',
  bluesky: 'Bluesky',
  discord: 'Discord',
  telegram: 'Telegram',
  webhook: 'Webhook',
};

const ENGINE_LABELS = {
  postiz: 'Postiz',
  direct: 'Direct',
  upload_post: 'Upload-Post',
};

const STATUS_BADGE = {
  published: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  scheduled: 'bg-amber-500/15 text-amber-200 border-amber-500/30',
  queued: 'bg-sky-500/15 text-sky-200 border-sky-500/30',
  publishing: 'bg-sky-500/15 text-sky-200 border-sky-500/30',
  draft: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
  failed: 'bg-red-500/15 text-red-300 border-red-500/30',
};

function formatDuration(sec) {
  if (!sec || Number.isNaN(Number(sec))) return '';
  const total = Math.round(Number(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

function CopyButton({ value, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    if (!value) return;
    navigator.clipboard?.writeText(String(value));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={label}
      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-muted hover:text-ink transition-[background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
    >
      {copied ? <Check size={12} className="text-emerald-400" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

function ToggleRow({ id, title, description, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5 border-b border-white/[0.06] last:border-b-0">
      <label htmlFor={id} className="cursor-pointer min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{title}</div>
        {description && <p className="text-xs text-muted mt-0.5 leading-relaxed">{description}</p>}
      </label>
      <label htmlFor={id} className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
        <input
          id={id}
          type="checkbox"
          className="sr-only peer"
          checked={Boolean(checked)}
          onChange={(e) => onChange(e.target.checked)}
        />
        <div className="w-9 h-5 bg-white/[0.14] rounded-full peer peer-checked:bg-brass transition-[background-color] duration-150 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-150 peer-checked:after:translate-x-4" />
      </label>
    </div>
  );
}

const ClipStudioCard = memo(function ClipStudioCard({
  clip,
  isActive,
  isChecked,
  onSelectClip,
  onToggleCheck,
  onQuickGenerate,
}) {
  const aspectClass = clip.output_format === '16:9'
    ? 'aspect-video'
    : clip.output_format === '1:1'
      ? 'aspect-square'
      : 'aspect-[9/16]';
  const pubRecords = clip.publish_records || [];
  const publishedCount = pubRecords.filter((r) => r.status === 'published').length;
  const scheduledCount = pubRecords.filter((r) => r.status === 'scheduled' || r.status === 'queued').length;

  return (
    <article
      className={`group rounded-[12px] border transition-[border-color,background-color,transform] duration-150 overflow-hidden flex flex-col ${
        isActive
          ? 'bg-[#16161a] border-brass/70 shadow-[0_0_0_1px_rgba(201,138,59,0.22)]'
          : 'bg-[#111113] border-white/[0.08] hover:border-white/[0.18]'
      }`}
    >
      {/* Top Preview Frame */}
      <div className="relative bg-black/70 border-b border-white/[0.07]">
        <div className={`mx-auto max-h-[240px] w-full ${aspectClass} overflow-hidden flex items-center justify-center bg-black`}>
          {clip.video_url ? (
            <video
              src={getApiUrl(clip.video_url)}
              poster={clip.thumbnail_url ? getApiUrl(clip.thumbnail_url) : undefined}
              controls
              playsInline
              muted
              preload="metadata"
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-1.5 text-muted text-xs py-10">
              <Video size={20} aria-hidden="true" />
              <span>Preview unavailable</span>
            </div>
          )}
        </div>

        {/* Batch Checkbox & Score */}
        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
          <button
            type="button"
            onClick={() => onToggleCheck(clip.id)}
            aria-label={isChecked ? `Deselect ${clip.title}` : `Select ${clip.title} for batch`}
            className={`pointer-events-auto p-1.5 rounded-md border backdrop-blur-sm transition-[background-color,border-color,color] duration-150 ${
              isChecked
                ? 'bg-brass text-[#0a0a0b] border-brass'
                : 'bg-black/65 text-white/80 border-white/15 hover:text-white'
            }`}
          >
            {isChecked ? <CheckSquare size={14} aria-hidden="true" /> : <Square size={14} aria-hidden="true" />}
          </button>

          <div className="flex items-center gap-1.5 pointer-events-auto">
            {clip.duration != null && (
              <span className="px-2 py-0.5 rounded bg-black/75 border border-white/15 text-[11px] font-mono tabular-nums text-white/90">
                {formatDuration(clip.duration)}
              </span>
            )}
            {clip.overall_score != null && (
              <span className="px-2 py-0.5 rounded bg-brass/90 text-[#0a0a0b] text-[11px] font-semibold font-mono tabular-nums">
                {clip.overall_score}/10
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Card Body */}
      <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            {clip.is_subtitled && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-white/[0.06] text-ink2 border border-white/[0.08]">
                Subtitled
              </span>
            )}
            {clip.is_hooked && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-white/[0.06] text-ink2 border border-white/[0.08]">
                Visual Hook
              </span>
            )}
            {clip.source_type === 'live' && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-200 border border-amber-500/25">
                Live Clip
              </span>
            )}
            {publishedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 tabular-nums">
                {publishedCount} published
              </span>
            )}
            {scheduledCount > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-200 border border-amber-500/30 tabular-nums">
                {scheduledCount} scheduled
              </span>
            )}
          </div>

          <h3 className="text-sm font-medium text-ink leading-snug line-clamp-2 break-words">
            {clip.title || clip.filename}
          </h3>

          {clip.hook_text && (
            <p className="text-xs text-brass/95 line-clamp-1">
              Hook: {clip.hook_text}
            </p>
          )}

          <p className="text-[11px] text-muted truncate font-mono" title={clip.batch_title}>
            {clip.batch_title}
          </p>
        </div>

        <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => onSelectClip(clip)}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 ${
              isActive
                ? 'bg-brass text-[#0a0a0b]'
                : 'bg-white/[0.06] hover:bg-white/[0.11] text-ink border border-white/[0.1]'
            }`}
          >
            <Send size={13} aria-hidden="true" />
            <span>{isActive ? 'Editing in Composer' : 'Prepare & Publish'}</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickGenerate(clip)}
            title="Regenerate viral hook, title and hashtags"
            aria-label={`Generate viral copy for ${clip.title}`}
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-brass transition-[background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
          >
            <Sparkles size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
});

export default function AutoPublishTab({
  justConnectedPlatform = '',
  focusJobId = '',
  liveSessionClips = null,
  onConnectionsUpdated,
  onNavigateTab = null,
  onOpenClipInGenerator = null,
}) {
  // Tab 1 = Clips & Publish (Default), Tab 2 = Auto-Publish Settings
  const [mainTab, setMainTab] = useState('clips');

  // Shared Studio State
  const [settings, setSettings] = useState(null);
  const [connections, setConnections] = useState([]);
  const [batches, setBatches] = useState([]);
  const [clips, setClips] = useState([]);
  const [queuePosts, setQueuePosts] = useState([]);
  const [queueSummary, setQueueSummary] = useState({ total: 0, published: 0, scheduled: 0, failed: 0 });
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState({ kind: '', text: '' });

  // Clips Studio Filtering & Composer State
  const [selectedBatchId, setSelectedBatchId] = useState(focusJobId || 'all');
  const [clipFilter, setClipFilter] = useState('all'); // all | unposted | published | scheduled
  const [checkedClipIds, setCheckedClipIds] = useState([]);
  const [activeClipId, setActiveClipId] = useState('');
  const [selectedConnIds, setSelectedConnIds] = useState([]);
  const [composerMode, setComposerMode] = useState('now'); // now | smart_queue | schedule | draft
  const [scheduleDate, setScheduleDate] = useState('');
  const [copyPlatformTab, setCopyPlatformTab] = useState('master'); // master | youtube | tiktok | instagram | x | bluesky
  const [composerTone, setComposerTone] = useState('bold');
  const [composerLang, setComposerLang] = useState('auto');
  const [composerHook, setComposerHook] = useState('');
  const [composerTitle, setComposerTitle] = useState('');
  const [composerCaption, setComposerCaption] = useState('');
  const [composerTags, setComposerTags] = useState('');
  const [platformCaptions, setPlatformCaptions] = useState({});
  const [viralPack, setViralPack] = useState(null);
  const [generatingCopy, setGeneratingCopy] = useState(false);
  const [publishingOne, setPublishingOne] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [queueFilter, setQueueFilter] = useState('all');
  const [actingPostId, setActingPostId] = useState('');

  // Tab 2: Auto-Publish Settings Draft State
  const [postizUrl, setPostizUrl] = useState('http://localhost:4007/api/public/v1');
  const [postizKeyDraft, setPostizKeyDraft] = useState('');
  const [testingPostiz, setTestingPostiz] = useState(false);
  const [syncingPostiz, setSyncingPostiz] = useState(false);
  const [linkingProvider, setLinkingProvider] = useState('');

  const [instantPlatform, setInstantPlatform] = useState('bluesky');
  const [instantForm, setInstantForm] = useState({
    account_name: '',
    identifier: '',
    app_password: '',
    webhook_url: '',
    bot_token: '',
    chat_id: '',
    secret: '',
  });
  const [connectingInstant, setConnectingInstant] = useState(false);

  const [oauthDrafts, setOauthDrafts] = useState({});
  const [savingOauth, setSavingOauth] = useState(false);

  const [autoRule, setAutoRule] = useState({
    enabled: false,
    auto_open_studio: true,
    live_auto_publish: false,
    engine: 'auto',
    mode: 'smart_queue',
    max_clips: 3,
    min_score: 6.5,
    spacing_hours: 4,
    tone: 'bold',
    language: 'auto',
    connection_ids: [],
    webhook_enabled: false,
  });
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecretDraft, setWebhookSecretDraft] = useState('');
  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  const [savingRules, setSavingRules] = useState(false);

  const showMsg = useCallback((kind, text) => {
    setNotice({ kind, text });
  }, []);

  // Merge active session clips (if just rendered in Clip Generator before DB flush) with scanned clips
  const mergedClips = useMemo(() => {
    const byId = new Map();
    for (const c of clips) {
      byId.set(c.id, c);
    }
    if (liveSessionClips?.jobId && Array.isArray(liveSessionClips.clips)) {
      liveSessionClips.clips.forEach((raw, idx) => {
        const fname = raw.filename || (raw.video_url || '').split('/').pop() || `clip_${idx + 1}.mp4`;
        const id = `${liveSessionClips.jobId}::${fname}`;
        if (!byId.has(id)) {
          byId.set(id, {
            id,
            source_type: 'job',
            job_id: liveSessionClips.jobId,
            clip_index: idx,
            filename: fname,
            video_url: raw.video_url || `/videos/${liveSessionClips.jobId}/${fname}`,
            batch_title: liveSessionClips.title || `Current Project (${liveSessionClips.jobId.slice(0, 8)})`,
            title: raw.video_title_for_youtube_short || raw.title || `Clip ${idx + 1}`,
            hook_text: raw.viral_hook_text || raw.hook_text || '',
            description: raw.video_description_for_tiktok || raw.video_description_for_instagram || raw.why || '',
            video_description_for_tiktok: raw.video_description_for_tiktok || '',
            video_description_for_instagram: raw.video_description_for_instagram || '',
            why: raw.why || '',
            overall_score: raw.predicted_score != null
              ? (Number(raw.predicted_score) <= 1 ? Math.round(Number(raw.predicted_score) * 100) / 10 : Number(raw.predicted_score))
              : null,
            output_format: liveSessionClips.outputFormat || '9:16',
            viral_pack: raw.viral_pack || null,
            publish_records: [],
            created_at: new Date().toISOString(),
          });
        }
      });
    }
    return Array.from(byId.values());
  }, [clips, liveSessionClips]);

  const mergedBatches = useMemo(() => {
    const map = new Map();
    for (const b of batches) map.set(b.id, b);
    if (liveSessionClips?.jobId && Array.isArray(liveSessionClips.clips) && liveSessionClips.clips.length > 0) {
      if (!map.has(liveSessionClips.jobId)) {
        map.set(liveSessionClips.jobId, {
          id: liveSessionClips.jobId,
          title: liveSessionClips.title || 'Latest Generated Clips',
          source_type: 'job',
          clip_count: liveSessionClips.clips.length,
        });
      }
    }
    return Array.from(map.values());
  }, [batches, liveSessionClips]);

  const populateComposerFromClip = useCallback((clipObj) => {
    if (!clipObj) return;
    setActiveClipId(clipObj.id);
    const vp = clipObj.viral_pack || null;
    setViralPack(vp);
    setCopyPlatformTab('master');
    if (vp) {
      setComposerHook(vp.hook_text || '');
      setComposerTitle(vp.youtube_title || clipObj.title || '');
      setComposerCaption(vp.tiktok_caption || vp.youtube_description || clipObj.description || '');
      setComposerTags((vp.hashtags || []).join(' '));
      setPlatformCaptions({
        youtube: vp.youtube_description || '',
        tiktok: vp.tiktok_caption || '',
        instagram: vp.instagram_caption || '',
        x: vp.x_post || '',
        bluesky: vp.bluesky_post || '',
      });
    } else {
      setComposerHook(clipObj.hook_text || '');
      setComposerTitle(clipObj.title || '');
      setComposerCaption(clipObj.description || clipObj.video_description_for_tiktok || clipObj.why || '');
      setComposerTags('#Shorts #Clips');
      setPlatformCaptions({
        youtube: clipObj.description || clipObj.why || '',
        tiktok: clipObj.video_description_for_tiktok || clipObj.description || '',
        instagram: clipObj.video_description_for_instagram || clipObj.description || '',
        x: clipObj.title || '',
        bluesky: clipObj.title || '',
      });
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, aRes, cRes, qRes] = await Promise.all([
        apiJson('/api/publish/settings'),
        apiJson('/api/publish/accounts'),
        apiJson('/api/publish/clips?limit=100'),
        apiJson(`/api/publish/queue${queueFilter !== 'all' ? `?status=${encodeURIComponent(queueFilter)}` : ''}`),
      ]);
      setSettings(sRes);
      setPostizUrl(sRes.postiz_base_url || 'http://localhost:4007/api/public/v1');
      if (sRes.auto_publish) setAutoRule((prev) => ({ ...prev, ...sRes.auto_publish }));
      setWebhookUrl(sRes.webhook_url || '');
      setPublicBaseUrl(sRes.public_base_url || '');
      if (sRes.oauth_apps) {
        const nextOauth = {};
        for (const [k, v] of Object.entries(sRes.oauth_apps)) {
          nextOauth[k] = { client_id: v?.client_id || '', client_secret: '' };
        }
        setOauthDrafts(nextOauth);
      }

      const nextConns = aRes.connections || [];
      setConnections(nextConns);
      if (onConnectionsUpdated) onConnectionsUpdated(nextConns);
      setSelectedConnIds((prev) => {
        if (prev.length > 0) return prev.filter((id) => nextConns.some((c) => c.id === id));
        return nextConns.filter((c) => c.status === 'connected').map((c) => c.id);
      });

      setBatches(cRes.batches || []);
      setClips(cRes.clips || []);

      setQueuePosts(qRes.posts || []);
      if (qRes.summary) setQueueSummary(qRes.summary);
    } catch (err) {
      showMsg('error', err?.message || 'Failed to load Auto Publish workspace.');
    } finally {
      setLoading(false);
    }
  }, [queueFilter, onConnectionsUpdated, showMsg]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Focus newly finished job automatically when navigated from Clip Generator
  useEffect(() => {
    if (focusJobId) {
      setSelectedBatchId(focusJobId);
      setMainTab('clips');
    }
  }, [focusJobId]);

  // Select first visible clip automatically when clips load and none selected
  useEffect(() => {
    if (mergedClips.length === 0) return;
    const stillExists = mergedClips.some((c) => c.id === activeClipId);
    if (!stillExists) {
      const batchFirst = selectedBatchId !== 'all'
        ? mergedClips.find((c) => c.job_id === selectedBatchId) || mergedClips[0]
        : mergedClips[0];
      populateComposerFromClip(batchFirst);
    }
  }, [mergedClips, activeClipId, selectedBatchId, populateComposerFromClip]);

  useEffect(() => {
    if (justConnectedPlatform) {
      showMsg('ok', `Connected ${PLATFORM_LABELS[justConnectedPlatform] || justConnectedPlatform} account cleanly.`);
      loadAll();
    }
  }, [justConnectedPlatform, loadAll, showMsg]);

  useEffect(() => {
    const onMsg = (ev) => {
      if (ev?.data?.type === 'peakclips_oauth_done') {
        showMsg('ok', `Linked ${ev.data.account || ev.data.platform} via Direct OAuth.`);
        loadAll();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [loadAll, showMsg]);

  const activeClip = useMemo(
    () => mergedClips.find((c) => c.id === activeClipId) || null,
    [mergedClips, activeClipId]
  );

  const visibleClips = useMemo(() => {
    return mergedClips.filter((c) => {
      if (selectedBatchId !== 'all' && c.job_id !== selectedBatchId) return false;
      if (clipFilter === 'unposted' && (c.publish_records || []).length > 0) return false;
      if (clipFilter === 'published' && !(c.publish_records || []).some((r) => r.status === 'published')) return false;
      if (clipFilter === 'scheduled' && !(c.publish_records || []).some((r) => r.status === 'scheduled' || r.status === 'queued')) return false;
      return true;
    });
  }, [mergedClips, selectedBatchId, clipFilter]);

  const handleGenerateCopyForClip = useCallback(async (targetClip) => {
    if (!targetClip) return;
    populateComposerFromClip(targetClip);
    setGeneratingCopy(true);
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson('/api/publish/generate-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_id: targetClip.job_id || '',
          filename: targetClip.filename || '',
          clip: targetClip,
          tone: composerTone,
          language: composerLang,
          platforms: connections.map((c) => c.platform),
          use_ai: true,
        }),
      });
      const pack = res.viral_pack;
      if (pack) {
        setViralPack(pack);
        setComposerHook(pack.hook_text || '');
        setComposerTitle(pack.youtube_title || '');
        setComposerCaption(pack.tiktok_caption || pack.youtube_description || '');
        setComposerTags((pack.hashtags || []).join(' '));
        setPlatformCaptions({
          youtube: pack.youtube_description || '',
          tiktok: pack.tiktok_caption || '',
          instagram: pack.instagram_caption || '',
          x: pack.x_post || '',
          bluesky: pack.bluesky_post || '',
        });
        showMsg('ok', `Generated viral hook, SEO title, platform captions & tags (${pack.source || 'AI'}).`);
      }
    } catch (err) {
      showMsg('error', err?.message || 'Failed to generate viral copy.');
    } finally {
      setGeneratingCopy(false);
    }
  }, [composerLang, composerTone, connections, populateComposerFromClip, showMsg]);

  const handlePublishActiveClip = async () => {
    if (!activeClip) {
      showMsg('error', 'Select a clip from the studio list first.');
      return;
    }
    if (selectedConnIds.length === 0) {
      showMsg('error', 'Select at least one connected social channel (or add one in Auto-Publish Settings).');
      return;
    }
    if (composerMode === 'schedule' && !scheduleDate) {
      showMsg('error', 'Pick a target date & time before scheduling.');
      return;
    }
    setPublishingOne(true);
    setNotice({ kind: '', text: '' });
    try {
      const parsedTags = composerTags
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const perPlatform = {};
      for (const pKey of ['youtube', 'tiktok', 'instagram', 'x', 'bluesky']) {
        if (platformCaptions[pKey]) {
          perPlatform[pKey] = { caption: platformCaptions[pKey] };
        }
      }

      const res = await apiJson('/api/publish/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_id: activeClip.job_id || '',
          clip_filename: activeClip.filename || '',
          clip_path: activeClip.file_path || undefined,
          clip: activeClip,
          connection_ids: selectedConnIds,
          mode: composerMode,
          scheduled_at: composerMode === 'schedule' && scheduleDate ? new Date(scheduleDate).toISOString() : null,
          spacing_hours: autoRule.spacing_hours || 4,
          viral_pack: viralPack || undefined,
          title: composerTitle,
          caption: composerCaption,
          tags: parsedTags.length > 0 ? parsedTags : undefined,
          per_platform_captions: Object.keys(perPlatform).length > 0 ? perPlatform : undefined,
          tone: composerTone,
          language: composerLang,
          use_ai: true,
        }),
      });
      const posts = res.posts || [];
      const failed = posts.filter((p) => p.status === 'failed');
      if (failed.length > 0) {
        showMsg('error', `${posts.length - failed.length} queued/published, ${failed.length} failed: ${failed[0].last_error}`);
      } else {
        showMsg(
          'ok',
          composerMode === 'smart_queue' || composerMode === 'schedule'
            ? `Scheduled across ${posts.length} channel(s) cleanly.`
            : composerMode === 'draft'
              ? `Saved ${posts.length} draft(s) cleanly.`
              : `Published clip to ${posts.length} channel(s).`
        );
      }
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Publish failed.');
    } finally {
      setPublishingOne(false);
    }
  };

  const handleBulkPublish = async (mode) => {
    const pickedClips = mergedClips.filter((c) => checkedClipIds.includes(c.id));
    if (pickedClips.length === 0) {
      showMsg('error', 'Select one or more clips first using the checkboxes.');
      return;
    }
    if (selectedConnIds.length === 0) {
      showMsg('error', 'Link & select at least one target social account first.');
      return;
    }
    setBulkBusy(true);
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson('/api/publish/bulk-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: pickedClips.map((c) => ({
            job_id: c.job_id,
            clip_filename: c.filename,
            clip: c,
          })),
          connection_ids: selectedConnIds,
          mode,
          spacing_hours: autoRule.spacing_hours || 4,
          tone: composerTone,
          language: composerLang,
          use_ai: true,
        }),
      });
      setCheckedClipIds([]);
      showMsg('ok', `Queued ${res.post_count} social post(s) across ${res.clip_count} clip(s) cleanly.`);
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Bulk publish failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSelectTopClips = () => {
    const ranked = [...visibleClips].sort((a, b) => (Number(b.overall_score) || 0) - (Number(a.overall_score) || 0));
    setCheckedClipIds(ranked.slice(0, 3).map((c) => c.id));
  };

  const handleToggleClipCheck = useCallback((clipId) => {
    setCheckedClipIds((prev) =>
      prev.includes(clipId) ? prev.filter((x) => x !== clipId) : [...prev, clipId]
    );
  }, []);

  // --- Settings Tab Handlers ---
  const handleSaveAndTestPostiz = async (syncAfter = false) => {
    setTestingPostiz(true);
    setNotice({ kind: '', text: '' });
    try {
      await apiJson('/api/publish/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postiz_base_url: postizUrl,
          ...(postizKeyDraft.trim() ? { postiz_api_key: postizKeyDraft.trim() } : {}),
        }),
      });
      setPostizKeyDraft('');
      const testRes = await apiJson('/api/publish/postiz/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postiz_base_url: postizUrl }),
      });
      if (syncAfter) {
        setSyncingPostiz(true);
        const synced = await apiJson('/api/publish/postiz/sync', { method: 'POST' });
        showMsg('ok', `Postiz connected & synced ${synced.count ?? 0} channel(s).`);
      } else {
        showMsg('ok', `Postiz reachable at ${testRes.base_url} (${testRes.integration_count ?? 0} channels found).`);
      }
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Could not reach Postiz Public API.');
    } finally {
      setTestingPostiz(false);
      setSyncingPostiz(false);
    }
  };

  const handleSyncPostiz = async () => {
    setSyncingPostiz(true);
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson('/api/publish/postiz/sync', { method: 'POST' });
      showMsg('ok', `Synced ${res.count ?? 0} channel(s) from Postiz.`);
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Postiz sync failed.');
    } finally {
      setSyncingPostiz(false);
    }
  };

  const handlePostizOAuthLink = async (provider) => {
    setLinkingProvider(provider);
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson('/api/publish/postiz/connect-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      if (res.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
        showMsg('ok', `Opened ${provider} OAuth window via Postiz. Click Sync Channels after authorizing.`);
      }
    } catch (err) {
      showMsg('error', err?.message || `Failed to open Postiz connect link for ${provider}.`);
    } finally {
      setLinkingProvider('');
    }
  };

  const handleInstantConnect = async (e) => {
    e.preventDefault();
    setConnectingInstant(true);
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson('/api/publish/accounts/connect-instant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: instantPlatform,
          ...instantForm,
          verify: true,
        }),
      });
      showMsg('ok', `Connected ${res.connection?.account_name || instantPlatform} cleanly.`);
      setInstantForm({
        account_name: '',
        identifier: '',
        app_password: '',
        webhook_url: '',
        bot_token: '',
        chat_id: '',
        secret: '',
      });
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Channel verification failed.');
    } finally {
      setConnectingInstant(false);
    }
  };

  const handleSaveOauthApps = async () => {
    setSavingOauth(true);
    setNotice({ kind: '', text: '' });
    try {
      await apiJson('/api/publish/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oauth_apps: oauthDrafts }),
      });
      showMsg('ok', 'OAuth app credentials saved.');
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Failed to save OAuth app keys.');
    } finally {
      setSavingOauth(false);
    }
  };

  const handleStartDirectOauth = async (platform) => {
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson(`/api/publish/oauth/${encodeURIComponent(platform)}/start`);
      if (res.auth_url) {
        window.open(res.auth_url, 'peakclips_oauth', 'width=620,height=740');
        showMsg('ok', `Authorize ${PLATFORM_LABELS[platform] || platform} in the popup window.`);
      }
    } catch (err) {
      showMsg('error', err?.message || `Could not start OAuth for ${platform}.`);
    }
  };

  const handleSyncUploadPost = async () => {
    try {
      const res = await apiJson('/api/publish/accounts/sync-upload-post', { method: 'POST' });
      showMsg('ok', `Imported ${res.count ?? 0} Upload-Post channel(s).`);
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Upload-Post sync failed.');
    }
  };

  const handleDisconnect = async (connId) => {
    try {
      await apiFetch(`/api/publish/accounts/${encodeURIComponent(connId)}`, { method: 'DELETE' });
      showMsg('ok', 'Channel removed.');
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Could not remove connection.');
    }
  };

  const handleSaveAutomationRules = async () => {
    setSavingRules(true);
    setNotice({ kind: '', text: '' });
    try {
      await apiJson('/api/publish/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          public_base_url: publicBaseUrl,
          webhook_url: webhookUrl,
          ...(webhookSecretDraft.trim() ? { webhook_secret: webhookSecretDraft.trim() } : {}),
          auto_publish: autoRule,
        }),
      });
      setWebhookSecretDraft('');
      showMsg('ok', 'Auto-Publish settings saved.');
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Failed to save settings.');
    } finally {
      setSavingRules(false);
    }
  };

  const handleQueueAction = async (postId, action) => {
    setActingPostId(postId);
    try {
      if (action === 'delete') {
        await apiFetch(`/api/publish/queue/${encodeURIComponent(postId)}`, { method: 'DELETE' });
      } else {
        await apiJson(`/api/publish/queue/${encodeURIComponent(postId)}/${action}`, { method: 'POST' });
      }
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || `Queue action (${action}) failed.`);
    } finally {
      setActingPostId('');
    }
  };

  const activeCaptionValue = copyPlatformTab === 'master'
    ? composerCaption
    : (platformCaptions[copyPlatformTab] ?? composerCaption);

  const handleActiveCaptionChange = (val) => {
    if (copyPlatformTab === 'master') {
      setComposerCaption(val);
    } else {
      setPlatformCaptions((prev) => ({ ...prev, [copyPlatformTab]: val }));
    }
  };

  const directOauthGuides = useMemo(() => settings?.guides?.direct_oauth || [], [settings]);
  const postizProviders = useMemo(() => settings?.guides?.postiz?.providers || [], [settings]);

  if (loading && !settings) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-16 flex items-center justify-center text-muted gap-2">
        <Loader2 size={18} className="animate-spin text-brass" aria-hidden="true" />
        <span className="text-sm">Loading Publish Studio…</span>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Studio Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium tracking-[-0.02em] text-ink">
            Auto Publish Studio
          </h1>
          <p className="text-sm text-muted mt-1">
            Your finished clips appear here automatically with playable previews, AI viral hooks, and one-click multi-platform scheduling.
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-2 shrink-0">
          <div className="px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs text-ink2 tabular-nums">
            <span className="font-mono text-brass font-semibold">{mergedClips.length}</span> clips ready
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs text-ink2 tabular-nums">
            <span className="font-mono text-emerald-400 font-semibold">{queueSummary.published || 0}</span> published
          </div>
          <button
            type="button"
            onClick={() => setMainTab('settings')}
            className={`px-3 py-1.5 rounded-lg text-xs border transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-1.5 ${
              connections.length > 0
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/15'
                : 'bg-amber-500/10 border-amber-500/25 text-amber-200 hover:bg-amber-500/15'
            }`}
          >
            <Link2 size={12} aria-hidden="true" />
            <span>
              {connections.length > 0 ? `${connections.length} connected` : 'Link accounts'}
            </span>
          </button>
        </div>
      </div>

      {/* Primary Two-Tab Navigation: Tab 1 = Clips & Publish, Tab 2 = Auto-Publish Settings */}
      <SegmentedControl
        value={mainTab}
        onChange={setMainTab}
        columns={2}
        options={[
          {
            value: 'clips',
            label: `Clips & Publish (${mergedClips.length})`,
            icon: <Film />,
          },
          {
            value: 'settings',
            label: 'Auto-Publish Settings',
            icon: <Sliders />,
          },
        ]}
      />

      {notice.text && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-start justify-between gap-3 px-4 py-3 rounded-[10px] border text-sm ${
            notice.kind === 'error'
              ? 'bg-red-500/10 border-red-500/30 text-red-200'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.kind === 'error' ? <AlertCircle size={16} className="shrink-0" aria-hidden="true" /> : <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />}
            <span className="break-words">{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice({ kind: '', text: '' })}
            className="text-xs opacity-70 hover:opacity-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: CLIPS & PUBLISH (DEFAULT AUTOMATIC CLIPS STUDIO)           */}
      {/* ================================================================= */}
      {mainTab === 'clips' && (
        <div className="space-y-6">
          {/* Batch Filter & Multi-Select Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3.5 rounded-[12px] bg-[#111113] border border-white/[0.08]">
            <div className="flex items-center flex-wrap gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => setSelectedBatchId('all')}
                className={`px-3 py-1.5 rounded-lg text-xs border transition-[background-color,border-color,color] duration-150 ${
                  selectedBatchId === 'all'
                    ? 'bg-raised border-white/[0.2] text-ink font-medium'
                    : 'bg-white/[0.02] border-white/[0.07] text-muted hover:text-ink'
                }`}
              >
                All Clips ({mergedClips.length})
              </button>
              {mergedBatches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBatchId(b.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs border max-w-[230px] truncate transition-[background-color,border-color,color] duration-150 ${
                    selectedBatchId === b.id
                      ? 'bg-raised border-brass/50 text-brass font-medium'
                      : 'bg-white/[0.02] border-white/[0.07] text-muted hover:text-ink'
                  }`}
                  title={b.title}
                >
                  {b.title} ({b.clip_count})
                </button>
              ))}
            </div>

            <div className="flex items-center flex-wrap gap-2 shrink-0">
              <select
                aria-label="Filter clips by publish status"
                value={clipFilter}
                onChange={(e) => setClipFilter(e.target.value)}
                className="input-field !w-auto min-w-[140px] text-xs py-1.5 px-2.5"
              >
                <option value="all">Status: All</option>
                <option value="unposted">Not Published Yet</option>
                <option value="published">Published</option>
                <option value="scheduled">Scheduled / Queued</option>
              </select>

              {visibleClips.length > 0 && (
                <button
                  type="button"
                  onClick={handleSelectTopClips}
                  className="px-2.5 py-1.5 rounded-lg text-xs bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-ink2 transition-[background-color] duration-150"
                >
                  Pick Top 3
                </button>
              )}

              {checkedClipIds.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkPublish('smart_queue')}
                    className="btn-primary px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    {bulkBusy ? <Loader2 size={13} className="animate-spin" /> : <Calendar size={13} />}
                    <span>Smart-Schedule ({checkedClipIds.length})</span>
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkPublish('now')}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-200 inline-flex items-center gap-1.5"
                  >
                    <Send size={13} />
                    <span>Post Now ({checkedClipIds.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckedClipIds([])}
                    className="px-2 py-1.5 text-xs text-muted hover:text-ink"
                  >
                    Clear
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={loadAll}
                aria-label="Refresh clips and queue"
                className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-muted hover:text-ink"
              >
                <RefreshCw size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Main Split Workspace: Clips Feed (Left) + Studio Composer (Right) */}
          {mergedClips.length === 0 ? (
            <div className="card rounded-[12px] p-12 text-center border border-white/[0.08] space-y-4">
              <Film size={28} strokeWidth={1.4} className="mx-auto text-muted" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-medium text-ink">No rendered clips ready yet</h2>
                <p className="text-sm text-muted max-w-md mx-auto">
                  Generate clips from a video or Live Studio — they will load straight into this workspace ready for captions and multi-platform publishing.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-1">
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('dashboard')}
                    className="btn-primary px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    <span>Open Clip Generator</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMainTab('settings')}
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-ink inline-flex items-center gap-1.5"
                >
                  <Sliders size={14} aria-hidden="true" />
                  <span>Configure Accounts</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Automatically Populated Clips Grid */}
              <div className="lg:col-span-7 space-y-4">
                {visibleClips.length === 0 ? (
                  <div className="card rounded-[12px] p-8 text-center border border-white/[0.08] text-sm text-muted">
                    No clips match the current filter. Switch filter back to All.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {visibleClips.map((clip) => (
                      <ClipStudioCard
                        key={clip.id}
                        clip={clip}
                        isActive={activeClip?.id === clip.id}
                        isChecked={checkedClipIds.includes(clip.id)}
                        onSelectClip={populateComposerFromClip}
                        onToggleCheck={handleToggleClipCheck}
                        onQuickGenerate={handleGenerateCopyForClip}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Right: Sticky Live Studio Composer */}
              <aside className="lg:col-span-5 lg:sticky lg:top-4 card rounded-[12px] p-4 sm:p-5 border border-white/[0.08] space-y-4">
                {activeClip ? (
                  <>
                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/[0.07]">
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono uppercase tracking-wider text-brass">
                          Publish Composer
                        </div>
                        <h2 className="text-sm font-medium text-ink truncate mt-0.5">
                          {activeClip.title || activeClip.filename}
                        </h2>
                        <div className="text-[11px] text-muted truncate font-mono mt-0.5">
                          {activeClip.filename}
                        </div>
                      </div>
                      {onOpenClipInGenerator && activeClip.source_type === 'job' && (
                        <button
                          type="button"
                          onClick={() => onOpenClipInGenerator(activeClip.job_id)}
                          className="px-2.5 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-ink2 shrink-0"
                        >
                          Edit Video
                        </button>
                      )}
                    </div>

                    {/* Linked Account Selector */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-ink2">Publish Destinations</span>
                        <button
                          type="button"
                          onClick={() => setMainTab('settings')}
                          className="text-[11px] text-brass hover:underline"
                        >
                          Manage channels →
                        </button>
                      </div>

                      {connections.length === 0 ? (
                        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-3 flex items-center justify-between gap-2">
                          <span className="text-xs text-amber-200">
                            No social accounts linked yet. Add one in Auto-Publish Settings to publish directly.
                          </span>
                          <button
                            type="button"
                            onClick={() => setMainTab('settings')}
                            className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 text-xs font-medium shrink-0"
                          >
                            Link Accounts
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {connections.map((acc) => {
                            const selected = selectedConnIds.includes(acc.id);
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                onClick={() =>
                                  setSelectedConnIds((prev) =>
                                    prev.includes(acc.id) ? prev.filter((x) => x !== acc.id) : [...prev, acc.id]
                                  )
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs border transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-1.5 ${
                                  selected
                                    ? 'bg-brass/20 border-brass/55 text-brass font-medium'
                                    : 'bg-white/[0.03] border-white/[0.08] text-muted hover:text-ink'
                                }`}
                              >
                                {selected && <Check size={12} aria-hidden="true" />}
                                <span>{acc.account_name || acc.platform}</span>
                                <span className="text-[10px] opacity-70">({acc.platform})</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Dispatch Mode & Copywriter Trigger */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor="composer-mode" className="block text-[11px] text-muted mb-1">
                          Schedule Mode
                        </label>
                        <select
                          id="composer-mode"
                          value={composerMode}
                          onChange={(e) => setComposerMode(e.target.value)}
                          className="input-field w-full text-xs py-1.5"
                        >
                          <option value="now">Publish Immediately</option>
                          <option value="smart_queue">Smart Queue (Peak Hours)</option>
                          <option value="schedule">Custom Date &amp; Time</option>
                          <option value="draft">Save as Postiz Draft</option>
                        </select>
                      </div>
                      <div className="flex items-end">
                        <button
                          type="button"
                          disabled={generatingCopy}
                          onClick={() => handleGenerateCopyForClip(activeClip)}
                          className="w-full py-1.5 px-3 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] text-brass inline-flex items-center justify-center gap-1.5 transition-[background-color] duration-150"
                        >
                          {generatingCopy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                          <span>{generatingCopy ? 'Generating…' : 'AI Hook, Title & #'}</span>
                        </button>
                      </div>
                    </div>

                    {composerMode === 'schedule' && (
                      <div>
                        <label htmlFor="composer-sched-date" className="block text-[11px] text-muted mb-1">
                          Scheduled Time
                        </label>
                        <input
                          id="composer-sched-date"
                          type="datetime-local"
                          value={scheduleDate}
                          onChange={(e) => setScheduleDate(e.target.value)}
                          className="input-field w-full text-xs py-1.5"
                        />
                      </div>
                    )}

                    {/* Tone / Language Mini-Bar */}
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Viral copy tone"
                        value={composerTone}
                        onChange={(e) => setComposerTone(e.target.value)}
                        className="input-field text-[11px] py-1 px-2"
                      >
                        <option value="bold">Tone: Bold Hook</option>
                        <option value="curiosity">Tone: Curiosity Gap</option>
                        <option value="educational">Tone: Educational</option>
                        <option value="story">Tone: Story</option>
                      </select>
                      <select
                        aria-label="Copy language"
                        value={composerLang}
                        onChange={(e) => setComposerLang(e.target.value)}
                        className="input-field text-[11px] py-1 px-2"
                      >
                        <option value="auto">Lang: Auto-Detect</option>
                        <option value="English">Lang: English</option>
                        <option value="Arabic">Lang: Arabic</option>
                        <option value="Spanish">Lang: Spanish</option>
                        <option value="French">Lang: French</option>
                      </select>
                    </div>

                    {/* Editable Hook, Title, Platform Caption Tabs, Hashtags */}
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label htmlFor="composer-hook" className="text-[11px] text-muted">
                            3-Second Opening Hook
                          </label>
                          <span className="text-[10px] font-mono tabular-nums text-muted">
                            {composerHook.length}/70
                          </span>
                        </div>
                        <input
                          id="composer-hook"
                          type="text"
                          value={composerHook}
                          onChange={(e) => setComposerHook(e.target.value)}
                          placeholder="First 3s attention hook…"
                          className="input-field w-full text-xs py-1.5"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label htmlFor="composer-title" className="text-[11px] text-muted">
                            YouTube Shorts / Post Title
                          </label>
                          <span className={`text-[10px] font-mono tabular-nums ${composerTitle.length > 100 ? 'text-red-300' : 'text-muted'}`}>
                            {composerTitle.length}/100
                          </span>
                        </div>
                        <input
                          id="composer-title"
                          type="text"
                          value={composerTitle}
                          onChange={(e) => setComposerTitle(e.target.value)}
                          placeholder="High-CTR title…"
                          className="input-field w-full text-xs py-1.5"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                          <label htmlFor="composer-caption" className="text-[11px] text-muted">
                            Caption ({copyPlatformTab === 'master' ? 'All Platforms' : PLATFORM_LABELS[copyPlatformTab]})
                          </label>
                          <div className="flex items-center gap-1">
                            {['master', 'youtube', 'tiktok', 'instagram', 'x', 'bluesky'].map((pt) => (
                              <button
                                key={pt}
                                type="button"
                                onClick={() => setCopyPlatformTab(pt)}
                                className={`px-1.5 py-0.5 rounded text-[10px] capitalize border transition-colors ${
                                  copyPlatformTab === pt
                                    ? 'bg-brass/20 border-brass/50 text-brass font-medium'
                                    : 'bg-white/[0.03] border-white/[0.07] text-muted hover:text-ink'
                                }`}
                              >
                                {pt === 'master' ? 'All' : pt}
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          id="composer-caption"
                          rows={4}
                          value={activeCaptionValue}
                          onChange={(e) => handleActiveCaptionChange(e.target.value)}
                          placeholder="Scroll-stopping caption with CTA & #hashtags…"
                          className="input-field w-full text-xs py-2"
                        />
                        <div className="flex items-center justify-between mt-1 text-[10px] font-mono tabular-nums text-muted">
                          <span>{activeCaptionValue.length} chars</span>
                          {copyPlatformTab === 'x' && activeCaptionValue.length > 270 && (
                            <span className="text-amber-300">Trim under 270 chars for X</span>
                          )}
                          {copyPlatformTab === 'bluesky' && activeCaptionValue.length > 295 && (
                            <span className="text-amber-300">Trim under 295 chars for Bluesky</span>
                          )}
                        </div>
                      </div>

                      <div>
                        <label htmlFor="composer-tags" className="flex items-center gap-1 text-[11px] text-muted mb-1">
                          <Hash size={11} aria-hidden="true" />
                          <span>Hashtags</span>
                        </label>
                        <input
                          id="composer-tags"
                          type="text"
                          value={composerTags}
                          onChange={(e) => setComposerTags(e.target.value)}
                          placeholder="#Shorts #Highlights #Creator…"
                          className="input-field w-full text-xs py-1.5 font-mono"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={publishingOne || connections.length === 0 || selectedConnIds.length === 0}
                      onClick={handlePublishActiveClip}
                      className="btn-primary w-full py-2.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-2 disabled:opacity-40"
                    >
                      {publishingOne ? (
                        <>
                          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          <span>{composerMode === 'now' ? 'Publishing…' : 'Scheduling…'}</span>
                        </>
                      ) : (
                        <>
                          <Rocket size={14} aria-hidden="true" />
                          <span>
                            {composerMode === 'now'
                              ? `Publish to ${selectedConnIds.length} Channel(s)`
                              : composerMode === 'draft'
                                ? `Save Draft to ${selectedConnIds.length} Channel(s)`
                                : `Schedule to ${selectedConnIds.length} Channel(s)`}
                          </span>
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <div className="py-10 text-center text-xs text-muted">
                    Select any clip to inspect video preview, craft hooks &amp; hashtags, and publish.
                  </div>
                )}
              </aside>
            </div>
          )}

          {/* Synchronized Queue & Delivery Activity Feed */}
          <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-medium text-ink">
                  Scheduled Queue &amp; Delivery History ({queueSummary.total || 0})
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Persistent SQLite dispatch schedule across Postiz, Direct OAuth, Instant Channels, and Upload-Post.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {['all', 'published', 'scheduled', 'queued', 'failed', 'draft'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setQueueFilter(st)}
                    className={`px-2.5 py-1 rounded-lg text-xs capitalize border transition-colors ${
                      queueFilter === st
                        ? 'bg-raised border-white/[0.2] text-ink font-medium'
                        : 'bg-white/[0.02] border-white/[0.07] text-muted hover:text-ink'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {queuePosts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/[0.1] px-4 py-6 text-center text-xs text-muted">
                No queued or published dispatches in this view yet. Pick any clip above and click Publish or Smart-Schedule.
              </div>
            ) : (
              <div className="space-y-2.5">
                {queuePosts.map((post) => {
                  const badgeClass = STATUS_BADGE[post.status] || STATUS_BADGE.queued;
                  const busy = actingPostId === post.id;
                  return (
                    <div
                      key={post.id}
                      className="rounded-[10px] p-3.5 bg-white/[0.02] border border-white/[0.07] flex flex-col md:flex-row md:items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border capitalize ${badgeClass}`}>
                            {post.status}
                          </span>
                          <span className="text-xs font-medium text-ink">
                            {PLATFORM_LABELS[post.platform] || post.platform}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/[0.05] text-muted">
                            {ENGINE_LABELS[post.engine] || post.engine}
                          </span>
                          {post.clip_filename && (
                            <span className="text-[11px] font-mono text-muted truncate">
                              {post.clip_filename}
                            </span>
                          )}
                          {post.scheduled_at && (
                            <span className="text-[11px] text-amber-200/90 inline-flex items-center gap-1 tabular-nums">
                              <Clock size={11} aria-hidden="true" />
                              {new Date(post.scheduled_at).toLocaleString()}
                            </span>
                          )}
                        </div>
                        {post.title && <div className="text-xs font-medium text-ink truncate">{post.title}</div>}
                        {post.caption && <p className="text-[11px] text-muted line-clamp-2 whitespace-pre-line">{post.caption}</p>}
                        {post.last_error && (
                          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded px-2.5 py-1.5 mt-1">
                            {post.last_error}
                          </div>
                        )}
                        {post.meta?.post_url && (
                          <a
                            href={post.meta.post_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-brass hover:underline"
                          >
                            <span>View Live Post</span>
                            <ExternalLink size={11} aria-hidden="true" />
                          </a>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {(post.status === 'scheduled' || post.status === 'queued') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleQueueAction(post.id, 'publish-now')}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-brass/20 hover:bg-brass/30 border border-brass/40 text-brass inline-flex items-center gap-1"
                          >
                            {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                            <span>Publish Now</span>
                          </button>
                        )}
                        {post.status === 'failed' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleQueueAction(post.id, 'retry')}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 inline-flex items-center gap-1"
                          >
                            {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                            <span>Retry</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleQueueAction(post.id, 'delete')}
                          aria-label={`Remove queue item ${post.title || post.id}`}
                          className="p-1.5 rounded-lg text-muted hover:text-red-300 hover:bg-red-500/10 border border-white/[0.07]"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: AUTO-PUBLISH SETTINGS (KEYS, ACCOUNTS, POSTIZ, OAUTH)      */}
      {/* ================================================================= */}
      {mainTab === 'settings' && (
        <div className="space-y-6">
          {/* 1. Connected Accounts Overview */}
          <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-medium text-ink">Connected Channels</h2>
                <p className="text-xs text-muted mt-0.5">
                  All channels connected across Postiz, Instant Direct Channels, Native OAuth2, or Upload-Post appear automatically in Clips &amp; Publish.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {settings?.upload_post_configured && (
                  <button
                    type="button"
                    onClick={handleSyncUploadPost}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-ink inline-flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>Sync Upload-Post</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={loadAll}
                  aria-label="Refresh connected accounts"
                  className="px-2.5 py-1.5 rounded-lg text-xs bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-muted hover:text-ink"
                >
                  <RefreshCw size={13} aria-hidden="true" />
                </button>
              </div>
            </div>

            {connections.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/[0.12] px-4 py-5 text-center text-sm text-muted">
                No social channels linked yet. Configure Postiz, an Instant Direct Channel (Bluesky / Discord / Telegram / Webhook), or Direct OAuth2 below.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {connections.map((conn) => (
                  <div
                    key={conn.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-white/[0.025] border border-white/[0.08]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-ink truncate">
                          {conn.account_name || conn.handle || conn.platform}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/[0.06] text-muted shrink-0">
                          {ENGINE_LABELS[conn.engine] || conn.engine}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted truncate mt-0.5">
                        {PLATFORM_LABELS[conn.platform] || conn.platform}
                        {conn.handle ? ` · ${conn.handle}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDisconnect(conn.id)}
                      aria-label={`Disconnect ${conn.account_name || conn.platform}`}
                      className="p-1.5 rounded-md text-muted hover:text-red-300 hover:bg-red-500/10 transition-colors shrink-0"
                    >
                      <Unlink size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 2. Workflow & Automation Preferences */}
          <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex items-center gap-2">
              <Settings2 size={16} className="text-brass" aria-hidden="true" />
              <h2 className="text-base font-medium text-ink">Automation &amp; Clip Handoff Rules</h2>
            </div>

            <div className="rounded-[10px] bg-white/[0.02] border border-white/[0.07] px-4">
              <ToggleRow
                id="rule-auto-open"
                title="Automatically open Clips & Publish when clip generation completes"
                description="Routes newly finished clips directly into Clips & Publish so you can review video previews, refine viral hooks, and dispatch immediately."
                checked={autoRule.auto_open_studio !== false}
                onChange={(v) => setAutoRule((p) => ({ ...p, auto_open_studio: v }))}
              />
              <ToggleRow
                id="rule-auto-publish"
                title="Auto-publish top clips automatically in background"
                description="Generates viral hooks, titles, captions & #tags and automatically publishes or smart-queues top clips as soon as rendering finishes."
                checked={autoRule.enabled}
                onChange={(v) => setAutoRule((p) => ({ ...p, enabled: v }))}
              />
              <ToggleRow
                id="rule-live-auto"
                title="Auto-publish Live Studio highlights"
                description="Automatically queues live stream clips once they finish rendering."
                checked={autoRule.live_auto_publish}
                onChange={(v) => setAutoRule((p) => ({ ...p, live_auto_publish: v }))}
              />
              <ToggleRow
                id="rule-webhook-auto"
                title="Trigger global automation webhook on auto-publish batches"
                description="Sends a signed JSON webhook payload to n8n, Make, or your own backend."
                checked={autoRule.webhook_enabled}
                onChange={(v) => setAutoRule((p) => ({ ...p, webhook_enabled: v }))}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="rule-mode" className="block text-xs text-muted mb-1">Default Dispatch Mode</label>
                <select
                  id="rule-mode"
                  value={autoRule.mode}
                  onChange={(e) => setAutoRule((p) => ({ ...p, mode: e.target.value }))}
                  className="input-field w-full text-sm"
                >
                  <option value="smart_queue">Smart Queue (Peak Hours)</option>
                  <option value="now">Publish Immediately</option>
                  <option value="draft">Save to Postiz Drafts</option>
                </select>
              </div>
              <div>
                <label htmlFor="rule-max-clips" className="block text-xs text-muted mb-1">Max Top Clips / Job</label>
                <input
                  id="rule-max-clips"
                  type="number"
                  min={1}
                  max={10}
                  value={autoRule.max_clips}
                  onChange={(e) => setAutoRule((p) => ({ ...p, max_clips: Number(e.target.value || 1) }))}
                  className="input-field w-full text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="rule-spacing" className="block text-xs text-muted mb-1">Smart Queue Gap (Hours)</label>
                <input
                  id="rule-spacing"
                  type="number"
                  min={1}
                  max={24}
                  value={autoRule.spacing_hours}
                  onChange={(e) => setAutoRule((p) => ({ ...p, spacing_hours: Number(e.target.value || 4) }))}
                  className="input-field w-full text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="rule-tone" className="block text-xs text-muted mb-1">Default Copywriter Tone</label>
                <select
                  id="rule-tone"
                  value={autoRule.tone}
                  onChange={(e) => setAutoRule((p) => ({ ...p, tone: e.target.value }))}
                  className="input-field w-full text-sm"
                >
                  <option value="bold">Bold &amp; High-Retention</option>
                  <option value="curiosity">Curiosity Gap</option>
                  <option value="educational">Educational / Value</option>
                  <option value="story">Storytelling</option>
                </select>
              </div>
            </div>

            {connections.length > 0 && (
              <div>
                <span className="block text-xs text-muted mb-2">
                  Default Target Channels (leave all unchecked to post to every linked channel):
                </span>
                <div className="flex flex-wrap gap-2">
                  {connections.map((c) => {
                    const selected = (autoRule.connection_ids || []).includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setAutoRule((prev) => {
                            const curr = prev.connection_ids || [];
                            return {
                              ...prev,
                              connection_ids: curr.includes(c.id)
                                ? curr.filter((x) => x !== c.id)
                                : [...curr, c.id],
                            };
                          });
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                          selected
                            ? 'bg-brass/20 border-brass/50 text-brass font-medium'
                            : 'bg-white/[0.03] border-white/[0.08] text-muted hover:text-ink'
                        }`}
                      >
                        {c.account_name || c.platform} ({ENGINE_LABELS[c.engine] || c.engine})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              <div>
                <label htmlFor="rule-webhook-url" className="block text-xs text-muted mb-1">
                  <Webhook size={11} className="inline mr-1" aria-hidden="true" />
                  Global Automation Webhook URL
                </label>
                <input
                  id="rule-webhook-url"
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://n8n.example.com/webhook/…"
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label htmlFor="rule-webhook-sec" className="block text-xs text-muted mb-1">Webhook HMAC Secret</label>
                <input
                  id="rule-webhook-sec"
                  type="password"
                  autoComplete="new-password"
                  value={webhookSecretDraft}
                  onChange={(e) => setWebhookSecretDraft(e.target.value)}
                  placeholder={settings?.webhook_secret ? `Saved (${settings.webhook_secret})` : 'Optional HMAC secret…'}
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label htmlFor="rule-public-url" className="block text-xs text-muted mb-1">Public Base URL (OAuth / Webhooks)</label>
                <input
                  id="rule-public-url"
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={publicBaseUrl}
                  onChange={(e) => setPublicBaseUrl(e.target.value)}
                  placeholder="http://localhost:5175…"
                  className="input-field w-full text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingRules}
                onClick={handleSaveAutomationRules}
                className="btn-primary px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
              >
                {savingRules ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                <span>{savingRules ? 'Saving…' : 'Save Automation Settings'}</span>
              </button>
            </div>
          </section>

          {/* 3. Postiz Social Bridge (gitroomhq/postiz-app) */}
          <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Globe size={16} className="text-brass" aria-hidden="true" />
                  <h2 className="text-base font-medium text-ink">Postiz Social Bridge (Self-Hosted or Cloud)</h2>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] border whitespace-nowrap shrink-0 ${
                      settings?.postiz_configured
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-white/[0.05] text-muted border-white/[0.1]'
                    }`}
                  >
                    {settings?.postiz_configured ? `API Key Saved (${settings.postiz_api_key})` : 'Not Configured'}
                  </span>
                </div>
                <p className="text-xs text-muted mt-1">
                  Open Postiz on <code className="text-ink2">http://localhost:4007</code>, copy your Public API Key from Settings → Public API, and paste it here to link TikTok, Instagram, YouTube, X, Threads, Facebook, LinkedIn, Bluesky, and more.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPostizUrl('http://postiz:5000/api/public/v1')}
                  className="px-2.5 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-muted hover:text-ink"
                >
                  Docker Internal
                </button>
                <button
                  type="button"
                  onClick={() => setPostizUrl('http://localhost:4007/api/public/v1')}
                  className="px-2.5 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-muted hover:text-ink"
                >
                  Local (:4007)
                </button>
                <button
                  type="button"
                  onClick={() => setPostizUrl('https://api.postiz.com/public/v1')}
                  className="px-2.5 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-muted hover:text-ink"
                >
                  Postiz Cloud
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="postiz-base-url" className="block text-xs text-muted mb-1">Postiz Public API Base URL</label>
                <input
                  id="postiz-base-url"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={postizUrl}
                  onChange={(e) => setPostizUrl(e.target.value)}
                  placeholder="http://localhost:4007/api/public/v1…"
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label htmlFor="postiz-api-key" className="block text-xs text-muted mb-1">
                  Postiz Public API Key {settings?.postiz_configured ? `(saved: ${settings.postiz_api_key})` : ''}
                </label>
                <input
                  id="postiz-api-key"
                  type="password"
                  autoComplete="new-password"
                  value={postizKeyDraft}
                  onChange={(e) => setPostizKeyDraft(e.target.value)}
                  placeholder={settings?.postiz_configured ? 'Leave blank to keep existing key…' : 'Paste key from Postiz Settings → Public API…'}
                  className="input-field w-full text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingPostiz || syncingPostiz}
                onClick={() => handleSaveAndTestPostiz(true)}
                className="btn-primary px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
              >
                {testingPostiz || syncingPostiz ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                <span>{testingPostiz || syncingPostiz ? 'Connecting…' : 'Save, Test & Sync Channels'}</span>
              </button>
              <button
                type="button"
                disabled={syncingPostiz || !settings?.postiz_configured}
                onClick={handleSyncPostiz}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-ink disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>Sync Channels</span>
              </button>
              <a
                href="http://localhost:4007"
                target="_blank"
                rel="noreferrer"
                className="px-3 py-2 rounded-lg text-xs bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-ink2 inline-flex items-center gap-1.5"
              >
                <span>Open Local Postiz</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
              <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
                <CopyButton value="docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d" label="Copy Compose Cmd" />
              </div>
            </div>

            {settings?.postiz_configured && postizProviders.length > 0 && (
              <div className="pt-2 border-t border-white/[0.06]">
                <div className="text-xs font-medium text-ink2 mb-2">
                  Link a Social Account via Postiz OAuth (authorizes in a new tab, then click Sync Channels):
                </div>
                <div className="flex flex-wrap gap-2">
                  {postizProviders.map((prov) => (
                    <button
                      key={prov.id}
                      type="button"
                      disabled={linkingProvider === prov.id}
                      onClick={() => handlePostizOAuthLink(prov.id)}
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-ink2 hover:text-ink inline-flex items-center gap-1.5"
                    >
                      {linkingProvider === prov.id ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} className="text-brass" />}
                      <span>{prov.label}</span>
                      <ExternalLink size={11} className="opacity-60" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 4. Instant Zero-OAuth Channels */}
          <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <Send size={16} className="text-brass" aria-hidden="true" />
                <h2 className="text-base font-medium text-ink">Instant Direct Channels (Zero Extra Containers)</h2>
              </div>
              <p className="text-xs text-muted mt-1">
                Link Bluesky, Discord, Telegram, or n8n/Make Webhooks directly inside Peakclips in 30 seconds.
              </p>
            </div>

            <SegmentedControl
              size="sm"
              value={instantPlatform}
              onChange={setInstantPlatform}
              options={[
                { value: 'bluesky', label: 'Bluesky' },
                { value: 'discord', label: 'Discord' },
                { value: 'telegram', label: 'Telegram' },
                { value: 'webhook', label: 'Webhook' },
              ]}
            />

            <form onSubmit={handleInstantConnect} className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              {instantPlatform === 'bluesky' && (
                <>
                  <div>
                    <label htmlFor="instant-bsky-handle" className="block text-xs text-muted mb-1">Bluesky Handle</label>
                    <input
                      id="instant-bsky-handle"
                      type="text"
                      required
                      spellCheck={false}
                      autoComplete="off"
                      value={instantForm.identifier}
                      onChange={(e) => setInstantForm({ ...instantForm, identifier: e.target.value })}
                      placeholder="creator.bsky.social…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="instant-bsky-pass" className="block text-xs text-muted mb-1">App Password</label>
                    <input
                      id="instant-bsky-pass"
                      type="password"
                      required
                      autoComplete="new-password"
                      value={instantForm.app_password}
                      onChange={(e) => setInstantForm({ ...instantForm, app_password: e.target.value })}
                      placeholder="xxxx-xxxx-xxxx-xxxx…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                </>
              )}

              {instantPlatform === 'discord' && (
                <>
                  <div>
                    <label htmlFor="instant-disc-name" className="block text-xs text-muted mb-1">Channel Label</label>
                    <input
                      id="instant-disc-name"
                      type="text"
                      autoComplete="off"
                      value={instantForm.account_name}
                      onChange={(e) => setInstantForm({ ...instantForm, account_name: e.target.value })}
                      placeholder="#clips-feed…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor="instant-disc-url" className="block text-xs text-muted mb-1">Discord Webhook URL</label>
                    <input
                      id="instant-disc-url"
                      type="url"
                      required
                      spellCheck={false}
                      autoComplete="off"
                      value={instantForm.webhook_url}
                      onChange={(e) => setInstantForm({ ...instantForm, webhook_url: e.target.value })}
                      placeholder="https://discord.com/api/webhooks/…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                </>
              )}

              {instantPlatform === 'telegram' && (
                <>
                  <div>
                    <label htmlFor="instant-tg-tok" className="block text-xs text-muted mb-1">Bot Token (@BotFather)</label>
                    <input
                      id="instant-tg-tok"
                      type="password"
                      required
                      autoComplete="new-password"
                      value={instantForm.bot_token}
                      onChange={(e) => setInstantForm({ ...instantForm, bot_token: e.target.value })}
                      placeholder="123456:ABC-DEF…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="instant-tg-chat" className="block text-xs text-muted mb-1">Channel / Chat ID</label>
                    <input
                      id="instant-tg-chat"
                      type="text"
                      required
                      spellCheck={false}
                      autoComplete="off"
                      value={instantForm.chat_id}
                      onChange={(e) => setInstantForm({ ...instantForm, chat_id: e.target.value })}
                      placeholder="@my_channel or -10012345…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                </>
              )}

              {instantPlatform === 'webhook' && (
                <>
                  <div>
                    <label htmlFor="instant-wh-name" className="block text-xs text-muted mb-1">Automation Name</label>
                    <input
                      id="instant-wh-name"
                      type="text"
                      autoComplete="off"
                      value={instantForm.account_name}
                      onChange={(e) => setInstantForm({ ...instantForm, account_name: e.target.value })}
                      placeholder="n8n / Make Publisher…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="instant-wh-url" className="block text-xs text-muted mb-1">Webhook Target URL</label>
                    <input
                      id="instant-wh-url"
                      type="url"
                      required
                      spellCheck={false}
                      autoComplete="off"
                      value={instantForm.webhook_url}
                      onChange={(e) => setInstantForm({ ...instantForm, webhook_url: e.target.value })}
                      placeholder="https://hooks.example.com/peakclips…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="instant-wh-sec" className="block text-xs text-muted mb-1">HMAC Secret (optional)</label>
                    <input
                      id="instant-wh-sec"
                      type="password"
                      autoComplete="new-password"
                      value={instantForm.secret}
                      onChange={(e) => setInstantForm({ ...instantForm, secret: e.target.value })}
                      placeholder="Signs X-Peakclips-Signature…"
                      className="input-field w-full text-sm"
                    />
                  </div>
                </>
              )}

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={connectingInstant}
                  className="btn-primary px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                >
                  {connectingInstant ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                  <span>{connectingInstant ? 'Verifying…' : 'Verify & Link Channel'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* 5. Native OAuth2 Apps */}
          <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <KeyRound size={16} className="text-brass" aria-hidden="true" />
                  <h2 className="text-base font-medium text-ink">Native OAuth2 Apps &amp; Redirect URIs</h2>
                </div>
                <p className="text-xs text-muted mt-1">
                  Prefer direct developer app credentials instead of Postiz? Enter your Client ID &amp; Secret once, register the Redirect URI, and authorize directly.
                </p>
              </div>
              <button
                type="button"
                disabled={savingOauth}
                onClick={handleSaveOauthApps}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] text-ink inline-flex items-center gap-1.5 shrink-0"
              >
                {savingOauth ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                <span>{savingOauth ? 'Saving…' : 'Save OAuth App Keys'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {directOauthGuides.map((g) => {
                const draft = oauthDrafts[g.app_key] || { client_id: '', client_secret: '' };
                const appInfo = settings?.oauth_apps?.[g.app_key] || {};
                return (
                  <div key={g.platform} className="p-4 rounded-[10px] bg-white/[0.025] border border-white/[0.07] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-ink truncate">{g.name}</div>
                        <div className="text-[11px] text-muted truncate">Scopes: {g.scopes}</div>
                      </div>
                      <button
                        type="button"
                        disabled={!g.configured}
                        onClick={() => handleStartDirectOauth(g.platform)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-brass/20 hover:bg-brass/30 border border-brass/40 text-brass disabled:opacity-35 inline-flex items-center gap-1 shrink-0"
                      >
                        <Link2 size={12} aria-hidden="true" />
                        <span>{g.configured ? 'Connect Account' : 'Enter Keys First'}</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-black/30 border border-white/[0.06] text-[11px]">
                      <span className="font-mono text-ink2 truncate">{g.redirect_uri}</span>
                      <CopyButton value={g.redirect_uri} label="Copy URI" />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        aria-label={`${g.name} Client ID`}
                        placeholder={`${g.app_key} Client ID…`}
                        value={draft.client_id}
                        onChange={(e) =>
                          setOauthDrafts((prev) => ({
                            ...prev,
                            [g.app_key]: { ...draft, client_id: e.target.value },
                          }))
                        }
                        className="input-field text-xs py-1.5"
                      />
                      <input
                        type="password"
                        autoComplete="new-password"
                        aria-label={`${g.name} Client Secret`}
                        placeholder={appInfo.has_secret ? `Secret (${appInfo.client_secret})` : `${g.app_key} Secret…`}
                        value={draft.client_secret}
                        onChange={(e) =>
                          setOauthDrafts((prev) => ({
                            ...prev,
                            [g.app_key]: { ...draft, client_secret: e.target.value },
                          }))
                        }
                        className="input-field text-xs py-1.5"
                      />
                    </div>

                    <ul className="space-y-1 text-[11px] text-muted list-disc list-inside">
                      {(g.steps || []).map((st, idx) => (
                        <li key={idx}>{st}</li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
