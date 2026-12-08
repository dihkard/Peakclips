import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Film,
  Link2,
  Loader2,
  RefreshCw,
  Rocket,
  Sliders,
} from 'lucide-react';
import SegmentedControl from './ui/SegmentedControl';
import { apiFetch, apiJson } from '../lib/api';
import { PLATFORM_LABELS } from './publish/constants';
import PublishStudioView from './publish/PublishStudioView';
import ConnectionsSettingsView from './publish/ConnectionsSettingsView';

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

  const [uploadPostKeyDraft, setUploadPostKeyDraft] = useState('');
  const [uploadPostProfileDraft, setUploadPostProfileDraft] = useState('default');
  const [testingUploadPost, setTestingUploadPost] = useState(false);
  const [linkingUploadPost, setLinkingUploadPost] = useState(false);
  const [uploadPostProfiles, setUploadPostProfiles] = useState([]);
  const [tunnelBusy, setTunnelBusy] = useState(false);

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
      if (sRes.upload_post_user_id) setUploadPostProfileDraft(sRes.upload_post_user_id);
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
      if (ev.origin !== window.location.origin) return;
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
          clip: {
            ...activeClip,
            file_path: undefined,
            video_path: undefined,
          },
          connection_ids: selectedConnIds,
          mode: composerMode,
          scheduled_at: composerMode === 'schedule' && scheduleDate ? new Date(scheduleDate).toISOString() : null,
          spacing_hours: autoRule.spacing_hours || 4,
          viral_pack: viralPack
            ? { ...viralPack, hook_text: composerHook }
            : composerHook
              ? { hook_text: composerHook }
              : undefined,
          title: composerTitle,
          caption: composerCaption,
          tags: parsedTags.length > 0 ? parsedTags : undefined,
          per_platform_captions: Object.keys(perPlatform).length > 0 ? perPlatform : undefined,
          meta: composerHook ? { hook_text: composerHook } : undefined,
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
            clip: { ...c, file_path: undefined, video_path: undefined },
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
      const bulkPosts = res.posts || [];
      const failedBulk = bulkPosts.filter((p) => p.status === 'failed');
      if (failedBulk.length > 0) {
        showMsg('error', `${bulkPosts.length - failedBulk.length} queued, ${failedBulk.length} failed: ${failedBulk[0].last_error}`);
      } else {
        showMsg('ok', `Queued ${res.post_count} social post(s) across ${res.clip_count} clip(s) cleanly.`);
      }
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

  const handleSaveAndTestUploadPost = async () => {
    setTestingUploadPost(true);
    setNotice({ kind: '', text: '' });
    try {
      const payload = {
        upload_post_user_id: (uploadPostProfileDraft || 'default').trim() || 'default',
      };
      if (uploadPostKeyDraft.trim()) {
        payload.upload_post_api_key = uploadPostKeyDraft.trim();
      }
      await apiJson('/api/publish/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setUploadPostKeyDraft('');
      const testRes = await apiJson('/api/publish/upload-post/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: payload.upload_post_user_id }),
      });
      setUploadPostProfiles(testRes.profiles || []);
      const syncRes = await apiJson('/api/publish/accounts/sync-upload-post', { method: 'POST' }).catch(() => ({ count: 0 }));
      showMsg(
        'ok',
        `Upload-Post connected (${(testRes.profiles || []).length} profile(s), synced ${syncRes.count ?? 0} channel(s)).`
      );
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Upload-Post connection check failed.');
    } finally {
      setTestingUploadPost(false);
    }
  };

  const handleUploadPostConnect = async () => {
    setLinkingUploadPost(true);
    setNotice({ kind: '', text: '' });
    try {
      const prof = (uploadPostProfileDraft || settings?.upload_post_user_id || 'default').trim() || 'default';
      await apiJson('/api/publish/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          upload_post_user_id: prof,
          ...(uploadPostKeyDraft.trim() ? { upload_post_api_key: uploadPostKeyDraft.trim() } : {}),
        }),
      });
      setUploadPostKeyDraft('');
      const res = await apiJson('/api/publish/upload-post/connect-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: prof, return_url: '/#app?tab=publish' }),
      });
      if (res.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
        showMsg(
          'ok',
          res.note || `Opened Upload-Post social connect page for "${prof}". Authorize your channels there, then click Sync Upload-Post.`
        );
      }
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Could not open Upload-Post social connect page.');
    } finally {
      setLinkingUploadPost(false);
    }
  };

  const handleToggleTunnel = async (start) => {
    setTunnelBusy(true);
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson(`/api/publish/tunnel/${start ? 'start' : 'stop'}`, { method: 'POST' });
      if (start && res.url) {
        setPublicBaseUrl(res.url);
        showMsg('ok', `HTTPS Quick Tunnel active: ${res.url}. Copy the updated Redirect URI into Meta / TikTok / Google.`);
      } else {
        setPublicBaseUrl('');
        showMsg('ok', 'HTTPS Quick Tunnel stopped.');
      }
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Could not change HTTPS tunnel state.');
    } finally {
      setTunnelBusy(false);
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


      {mainTab === 'clips' && (
        <PublishStudioView
          mergedClips={mergedClips}
          mergedBatches={mergedBatches}
          visibleClips={visibleClips}
          selectedBatchId={selectedBatchId}
          setSelectedBatchId={setSelectedBatchId}
          clipFilter={clipFilter}
          setClipFilter={setClipFilter}
          checkedClipIds={checkedClipIds}
          setCheckedClipIds={setCheckedClipIds}
          handleSelectTopClips={handleSelectTopClips}
          handleBulkPublish={handleBulkPublish}
          bulkBusy={bulkBusy}
          activeClip={activeClip}
          populateComposerFromClip={populateComposerFromClip}
          handleToggleClipCheck={handleToggleClipCheck}
          handleGenerateCopyForClip={handleGenerateCopyForClip}
          loadAll={loadAll}
          onNavigateTab={onNavigateTab}
          setMainTab={setMainTab}
          composerProps={{
            activeClip,
            onOpenClipInGenerator,
            connections,
            selectedConnIds,
            setSelectedConnIds,
            generatingCopy,
            handleGenerateCopyForClip,
            composerTone,
            setComposerTone,
            composerLang,
            setComposerLang,
            composerHook,
            setComposerHook,
            composerTitle,
            setComposerTitle,
            copyPlatformTab,
            setCopyPlatformTab,
            activeCaptionValue,
            handleActiveCaptionChange,
            composerTags,
            setComposerTags,
            composerMode,
            setComposerMode,
            scheduleDate,
            setScheduleDate,
            handlePublishActiveClip,
            publishingOne,
            setMainTab,
          }}
          queueProps={{
            queueSummary,
            queueFilter,
            setQueueFilter,
            queuePosts,
            actingPostId,
            handleQueueAction,
          }}
        />
      )}

      {mainTab === 'settings' && (
        <ConnectionsSettingsView
          settings={settings}
          connections={connections}
          handleSyncUploadPost={handleSyncUploadPost}
          handleDisconnect={handleDisconnect}
          loadAll={loadAll}
          autoRule={autoRule}
          setAutoRule={setAutoRule}
          webhookUrl={webhookUrl}
          setWebhookUrl={setWebhookUrl}
          webhookSecretDraft={webhookSecretDraft}
          setWebhookSecretDraft={setWebhookSecretDraft}
          publicBaseUrl={publicBaseUrl}
          setPublicBaseUrl={setPublicBaseUrl}
          savingRules={savingRules}
          handleSaveAutomationRules={handleSaveAutomationRules}
          postizUrl={postizUrl}
          setPostizUrl={setPostizUrl}
          postizKeyDraft={postizKeyDraft}
          setPostizKeyDraft={setPostizKeyDraft}
          testingPostiz={testingPostiz}
          syncingPostiz={syncingPostiz}
          handleSaveAndTestPostiz={handleSaveAndTestPostiz}
          handleSyncPostiz={handleSyncPostiz}
          postizProviders={postizProviders}
          linkingProvider={linkingProvider}
          handlePostizOAuthLink={handlePostizOAuthLink}
          instantPlatform={instantPlatform}
          setInstantPlatform={setInstantPlatform}
          instantForm={instantForm}
          setInstantForm={setInstantForm}
          connectingInstant={connectingInstant}
          handleInstantConnect={handleInstantConnect}
          directOauthGuides={directOauthGuides}
          oauthDrafts={oauthDrafts}
          setOauthDrafts={setOauthDrafts}
          savingOauth={savingOauth}
          handleSaveOauthApps={handleSaveOauthApps}
          handleStartDirectOauth={handleStartDirectOauth}
          uploadPostKeyDraft={uploadPostKeyDraft}
          setUploadPostKeyDraft={setUploadPostKeyDraft}
          uploadPostProfileDraft={uploadPostProfileDraft}
          setUploadPostProfileDraft={setUploadPostProfileDraft}
          testingUploadPost={testingUploadPost}
          linkingUploadPost={linkingUploadPost}
          uploadPostProfiles={uploadPostProfiles}
          handleSaveAndTestUploadPost={handleSaveAndTestUploadPost}
          handleUploadPostConnect={handleUploadPostConnect}
          tunnelBusy={tunnelBusy}
          handleToggleTunnel={handleToggleTunnel}
        />
      )}
    </div>
  );
}
