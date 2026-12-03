import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  Unlink,
  Webhook,
  Zap,
  AlertCircle,
} from 'lucide-react';
import SegmentedControl from './ui/SegmentedControl';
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
      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-muted hover:text-ink transition-colors"
    >
      {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

function ToggleRow({ title, description, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 border-b border-white/[0.06] last:border-b-0">
      <div>
        <div className="text-sm font-medium text-ink">{title}</div>
        {description && <p className="text-xs text-muted mt-0.5 leading-relaxed">{description}</p>}
      </div>
      <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
        <input
          type="checkbox"
          className="sr-only peer"
          checked={Boolean(checked)}
          onChange={(e) => onChange(e.target.checked)}
        />
        <div className="w-9 h-5 bg-white/[0.12] rounded-full peer peer-checked:bg-brass transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
      </label>
    </div>
  );
}

export default function AutoPublishTab({ justConnectedPlatform = '', onConnectionsUpdated }) {
  const [subTab, setSubTab] = useState('connections');
  const [settings, setSettings] = useState(null);
  const [connections, setConnections] = useState([]);
  const [queuePosts, setQueuePosts] = useState([]);
  const [queueSummary, setQueueSummary] = useState({ total: 0, published: 0, scheduled: 0, failed: 0 });
  const [queueFilter, setQueueFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState({ kind: '', text: '' });

  // Postiz settings draft
  const [postizUrl, setPostizUrl] = useState('http://localhost:4007/api/public/v1');
  const [postizKeyDraft, setPostizKeyDraft] = useState('');
  const [testingPostiz, setTestingPostiz] = useState(false);
  const [syncingPostiz, setSyncingPostiz] = useState(false);
  const [linkingProvider, setLinkingProvider] = useState('');

  // Instant Direct Connector state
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

  // Direct OAuth Apps config state
  const [oauthDrafts, setOauthDrafts] = useState({});
  const [savingOauth, setSavingOauth] = useState(false);

  // Global Auto-Publish Rules
  const [autoRule, setAutoRule] = useState({
    enabled: false,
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

  // Queue Actions
  const [actingPostId, setActingPostId] = useState('');

  // Viral Copy Lab
  const [labTitle, setLabTitle] = useState('');
  const [labTranscript, setLabTranscript] = useState('');
  const [labTone, setLabTone] = useState('bold');
  const [labLang, setLabLang] = useState('auto');
  const [labPack, setLabPack] = useState(null);
  const [generatingLab, setGeneratingLab] = useState(false);

  const showMsg = (kind, text) => {
    setNotice({ kind, text });
  };

  const loadAll = useCallback(async () => {
    try {
      const [sRes, aRes, qRes] = await Promise.all([
        apiJson('/api/publish/settings'),
        apiJson('/api/publish/accounts'),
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
      setQueuePosts(qRes.posts || []);
      if (qRes.summary) setQueueSummary(qRes.summary);
    } catch (err) {
      showMsg('error', err?.message || 'Failed to load Auto Publish workspace.');
    } finally {
      setLoading(false);
    }
  }, [queueFilter, onConnectionsUpdated]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (justConnectedPlatform) {
      showMsg('ok', `Connected ${PLATFORM_LABELS[justConnectedPlatform] || justConnectedPlatform} account cleanly.`);
      loadAll();
    }
  }, [justConnectedPlatform, loadAll]);

  useEffect(() => {
    const onMsg = (ev) => {
      if (ev?.data?.type === 'peakclips_oauth_done') {
        showMsg('ok', `Linked ${ev.data.account || ev.data.platform} via Direct OAuth.`);
        loadAll();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [loadAll]);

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
        showMsg('ok', `Opened ${provider} OAuth window via Postiz. Click Sync Channels after finishing authorization.`);
      }
    } catch (err) {
      showMsg('error', err?.message || `Failed to generate Postiz connect URL for ${provider}.`);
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
      showMsg('error', err?.message || 'Direct channel connection failed.');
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
      showMsg('ok', 'Direct OAuth app credentials saved to SQLite.');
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
      showMsg('ok', 'Channel disconnected.');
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
      showMsg('ok', 'Auto-Publish rules & webhook settings saved.');
      await loadAll();
    } catch (err) {
      showMsg('error', err?.message || 'Failed to save automation rules.');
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

  const handleRunViralCopyLab = async () => {
    setGeneratingLab(true);
    setNotice({ kind: '', text: '' });
    try {
      const res = await apiJson('/api/publish/generate-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic_hint: labTitle,
          clip: {
            title: labTitle || 'High-impact moment',
            transcript_excerpt: labTranscript,
          },
          tone: labTone,
          language: labLang,
          use_ai: true,
        }),
      });
      setLabPack(res.viral_pack || null);
    } catch (err) {
      showMsg('error', err?.message || 'Viral copy generation failed.');
    } finally {
      setGeneratingLab(false);
    }
  };

  const directOauthGuides = useMemo(() => settings?.guides?.direct_oauth || [], [settings]);
  const postizProviders = useMemo(() => settings?.guides?.postiz?.providers || [], [settings]);

  if (loading && !settings) {
    return (
      <div className="max-w-5xl mx-auto px-6 py-14 flex items-center justify-center text-muted gap-2">
        <Loader2 size={18} className="animate-spin text-brass" />
        <span className="text-sm">Loading Auto Publish Studio…</span>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-6 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Studio Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.14em] text-brass mb-1">
            <Rocket size={13} />
            <span>Multi-Engine Social Distribution</span>
          </div>
          <h1 className="text-2xl font-medium tracking-[-0.02em] text-ink">
            Auto Publish & Social Growth
          </h1>
          <p className="text-sm text-muted mt-1">
            Connect Postiz, native OAuth2, or instant channels, auto-generate scroll-stopping hooks &amp; tags, and dispatch finished clips seamlessly.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs text-ink2">
            <span className="font-mono text-brass font-semibold">{connections.length}</span> linked
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs text-ink2">
            <span className="font-mono text-emerald-400 font-semibold">{queueSummary.published || 0}</span> published
          </div>
        </div>
      </div>

      {/* Sub-tab Switcher */}
      <SegmentedControl
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'connections', label: 'Connections & Guides', icon: <Link2 /> },
          { value: 'queue', label: `Publish Queue (${queueSummary.total || 0})`, icon: <Clock /> },
          { value: 'automation', label: 'Auto-Publish & Viral Copy', icon: <Sparkles /> },
        ]}
      />

      {notice.text && (
        <div
          className={`flex items-start justify-between gap-3 px-4 py-3 rounded-[10px] border text-sm ${
            notice.kind === 'error'
              ? 'bg-red-500/10 border-red-500/30 text-red-200'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.kind === 'error' ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice({ kind: '', text: '' })}
            className="text-xs opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: CONNECTIONS & GUIDES */}
      {subTab === 'connections' && (
        <div className="space-y-6">
          {/* Active Connected Accounts Strip */}
          <div className="card rounded-[12px] p-5 border border-white/[0.08]">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-medium text-ink">Connected Channels</h2>
                <p className="text-xs text-muted mt-0.5">
                  Every channel below can receive immediate, smart-queued, or auto-published clips.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {settings?.upload_post_configured && (
                  <button
                    type="button"
                    onClick={handleSyncUploadPost}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-ink inline-flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} />
                    Sync Upload-Post
                  </button>
                )}
                <button
                  type="button"
                  onClick={loadAll}
                  className="px-2.5 py-1.5 rounded-lg text-xs bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-muted hover:text-ink"
                >
                  <RefreshCw size={13} />
                </button>
              </div>
            </div>

            {connections.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/[0.12] px-4 py-6 text-center text-sm text-muted">
                No social channels linked yet. Use Postiz Bridge, Instant Direct Channels (Bluesky / Discord / Telegram / Webhook), or Direct OAuth2 below.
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
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/[0.06] text-muted">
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
                      title="Disconnect channel"
                      className="p-1.5 rounded-md text-muted hover:text-red-300 hover:bg-red-500/10 transition-colors shrink-0"
                    >
                      <Unlink size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Engine 1: Postiz Bridge (gitroomhq/postiz-app) */}
          <div className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Globe size={16} className="text-brass" />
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
                  Powered by <code className="text-ink2">gitroomhq/postiz-app</code> Public API v1 — links Instagram, TikTok, YouTube, X, Threads, Facebook, LinkedIn, Bluesky, and more without per-platform OAuth review delays.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPostizUrl('http://localhost:4007/api/public/v1')}
                  className="px-2.5 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-muted hover:text-ink"
                >
                  Local Docker (:4007)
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
                <label className="block text-xs text-muted mb-1">Postiz Public API Base URL</label>
                <input
                  type="text"
                  value={postizUrl}
                  onChange={(e) => setPostizUrl(e.target.value)}
                  placeholder="http://localhost:4007/api/public/v1"
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">
                  Postiz Public API Key {settings?.postiz_configured ? `(saved: ${settings.postiz_api_key})` : ''}
                </label>
                <input
                  type="password"
                  value={postizKeyDraft}
                  onChange={(e) => setPostizKeyDraft(e.target.value)}
                  placeholder={settings?.postiz_configured ? 'Leave blank to keep existing key' : 'Paste key from Postiz Settings -> Public API'}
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
                Save, Test &amp; Sync Channels
              </button>
              <button
                type="button"
                disabled={syncingPostiz || !settings?.postiz_configured}
                onClick={handleSyncPostiz}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-ink disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <RefreshCw size={13} />
                Sync Channels
              </button>
              <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
                <span className="hidden sm:inline font-mono bg-black/30 px-2 py-1 rounded border border-white/[0.07]">
                  docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d
                </span>
                <CopyButton value="docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d" label="Copy Compose Cmd" />
              </div>
            </div>

            {/* 1-Click OAuth Connectors via Postiz */}
            {settings?.postiz_configured && postizProviders.length > 0 && (
              <div className="pt-2 border-t border-white/[0.06]">
                <div className="text-xs font-medium text-ink2 mb-2">
                  Add a Social Account via Postiz OAuth (opens authorization tab, then click Sync Channels):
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
                      <ExternalLink size={11} className="opacity-60" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Engine 2: Instant Zero-OAuth Channels (Bluesky, Discord, Telegram, Webhook) */}
          <div className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <Send size={16} className="text-brass" />
                <h2 className="text-base font-medium text-ink">Instant Direct Channels (Zero Extra Containers)</h2>
              </div>
              <p className="text-xs text-muted mt-1">
                Link Bluesky, Discord, Telegram, or n8n/Make Webhooks directly inside Peakclips in 30 seconds — no external services required.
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
                    <label className="block text-xs text-muted mb-1">Bluesky Handle</label>
                    <input
                      type="text"
                      required
                      value={instantForm.identifier}
                      onChange={(e) => setInstantForm({ ...instantForm, identifier: e.target.value })}
                      placeholder="creator.bsky.social"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-muted mb-1">App Password (Settings -&gt; App Passwords)</label>
                    <input
                      type="password"
                      required
                      value={instantForm.app_password}
                      onChange={(e) => setInstantForm({ ...instantForm, app_password: e.target.value })}
                      placeholder="xxxx-xxxx-xxxx-xxxx"
                      className="input-field w-full text-sm"
                    />
                  </div>
                </>
              )}

              {instantPlatform === 'discord' && (
                <>
                  <div>
                    <label className="block text-xs text-muted mb-1">Channel Label</label>
                    <input
                      type="text"
                      value={instantForm.account_name}
                      onChange={(e) => setInstantForm({ ...instantForm, account_name: e.target.value })}
                      placeholder="#clips-feed"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs text-muted mb-1">Discord Webhook URL</label>
                    <input
                      type="url"
                      required
                      value={instantForm.webhook_url}
                      onChange={(e) => setInstantForm({ ...instantForm, webhook_url: e.target.value })}
                      placeholder="https://discord.com/api/webhooks/..."
                      className="input-field w-full text-sm"
                    />
                  </div>
                </>
              )}

              {instantPlatform === 'telegram' && (
                <>
                  <div>
                    <label className="block text-xs text-muted mb-1">Bot Token (@BotFather)</label>
                    <input
                      type="password"
                      required
                      value={instantForm.bot_token}
                      onChange={(e) => setInstantForm({ ...instantForm, bot_token: e.target.value })}
                      placeholder="123456:ABC-DEF..."
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-muted mb-1">Channel / Chat ID</label>
                    <input
                      type="text"
                      required
                      value={instantForm.chat_id}
                      onChange={(e) => setInstantForm({ ...instantForm, chat_id: e.target.value })}
                      placeholder="@my_channel or -10012345"
                      className="input-field w-full text-sm"
                    />
                  </div>
                </>
              )}

              {instantPlatform === 'webhook' && (
                <>
                  <div>
                    <label className="block text-xs text-muted mb-1">Automation Name</label>
                    <input
                      type="text"
                      value={instantForm.account_name}
                      onChange={(e) => setInstantForm({ ...instantForm, account_name: e.target.value })}
                      placeholder="n8n / Make Publisher"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-muted mb-1">Webhook Target URL</label>
                    <input
                      type="url"
                      required
                      value={instantForm.webhook_url}
                      onChange={(e) => setInstantForm({ ...instantForm, webhook_url: e.target.value })}
                      placeholder="https://hooks.example.com/peakclips"
                      className="input-field w-full text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-muted mb-1">HMAC Secret (optional)</label>
                    <input
                      type="password"
                      value={instantForm.secret}
                      onChange={(e) => setInstantForm({ ...instantForm, secret: e.target.value })}
                      placeholder="Signs X-Peakclips-Signature"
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
                  Verify &amp; Link Channel
                </button>
              </div>
            </form>
          </div>

          {/* Engine 3: Direct Native OAuth2 Setup & Linking Guides */}
          <div className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <KeyRound size={16} className="text-brass" />
                  <h2 className="text-base font-medium text-ink">Native OAuth2 Apps &amp; Linking Blueprints</h2>
                </div>
                <p className="text-xs text-muted mt-1">
                  Prefer direct API keys without Postiz? Paste your Developer App Client ID &amp; Secret once, register the Redirect URI below, and link accounts natively.
                </p>
              </div>
              <button
                type="button"
                disabled={savingOauth}
                onClick={handleSaveOauthApps}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] text-ink inline-flex items-center gap-1.5 shrink-0"
              >
                {savingOauth ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                Save OAuth App Keys
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {directOauthGuides.map((g) => {
                const draft = oauthDrafts[g.app_key] || { client_id: '', client_secret: '' };
                const appInfo = settings?.oauth_apps?.[g.app_key] || {};
                return (
                  <div key={g.platform} className="p-4 rounded-[10px] bg-white/[0.025] border border-white/[0.07] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-ink">{g.name}</div>
                        <div className="text-[11px] text-muted">Scopes: {g.scopes}</div>
                      </div>
                      <button
                        type="button"
                        disabled={!g.configured}
                        onClick={() => handleStartDirectOauth(g.platform)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-brass/20 hover:bg-brass/30 border border-brass/40 text-brass disabled:opacity-35 inline-flex items-center gap-1 shrink-0"
                      >
                        <Link2 size={12} />
                        {g.configured ? 'Connect Account' : 'Enter Keys First'}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-black/30 border border-white/[0.06] text-[11px]">
                      <span className="font-mono text-ink2 truncate">{g.redirect_uri}</span>
                      <CopyButton value={g.redirect_uri} label="Copy URI" />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder={`${g.app_key} Client ID`}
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
                        placeholder={appInfo.has_secret ? `Secret (${appInfo.client_secret})` : `${g.app_key} Secret`}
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
          </div>
        </div>
      )}

      {/* TAB 2: QUEUE & HISTORY */}
      {subTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {['all', 'published', 'scheduled', 'queued', 'failed', 'draft'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setQueueFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs capitalize border transition-colors ${
                    queueFilter === st
                      ? 'bg-raised border-white/[0.2] text-ink font-medium'
                      : 'bg-white/[0.02] border-white/[0.07] text-muted hover:text-ink'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadAll}
              className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-ink inline-flex items-center gap-1.5"
            >
              <RefreshCw size={13} />
              Refresh Queue
            </button>
          </div>

          {queuePosts.length === 0 ? (
            <div className="card rounded-[12px] p-10 text-center border border-white/[0.08] text-sm text-muted">
              No social posts in this view yet. Enable Auto-Publish when generating clips, or click Post on any clip card.
            </div>
          ) : (
            <div className="space-y-3">
              {queuePosts.map((post) => {
                const badgeClass = STATUS_BADGE[post.status] || STATUS_BADGE.queued;
                const busy = actingPostId === post.id;
                return (
                  <div
                    key={post.id}
                    className="card rounded-[12px] p-4 border border-white/[0.08] flex flex-col md:flex-row md:items-start justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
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
                          <span className="text-[11px] text-amber-200/90 inline-flex items-center gap-1">
                            <Clock size={11} />
                            {new Date(post.scheduled_at).toLocaleString()}
                          </span>
                        )}
                      </div>

                      {post.hook_text && (
                        <div className="text-xs text-brass font-medium">
                          Hook: {post.hook_text}
                        </div>
                      )}
                      {post.title && <div className="text-sm font-medium text-ink truncate">{post.title}</div>}
                      {post.caption && (
                        <p className="text-xs text-muted line-clamp-2 whitespace-pre-line">{post.caption}</p>
                      )}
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
                          <span>View Published Post</span>
                          <ExternalLink size={11} />
                        </a>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {(post.status === 'scheduled' || post.status === 'queued') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleQueueAction(post.id, 'publish-now')}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-brass/20 hover:bg-brass/30 border border-brass/40 text-brass inline-flex items-center gap-1"
                        >
                          {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                          Publish Now
                        </button>
                      )}
                      {post.status === 'failed' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleQueueAction(post.id, 'retry')}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 inline-flex items-center gap-1"
                        >
                          {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                          Retry
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQueueAction(post.id, 'delete')}
                        className="p-1.5 rounded-lg text-muted hover:text-red-300 hover:bg-red-500/10 border border-white/[0.07]"
                        title="Remove from queue"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: AUTO-PUBLISH RULES & VIRAL COPY LAB */}
      {subTab === 'automation' && (
        <div className="space-y-6">
          {/* Global Auto-Publish Settings */}
          <div className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div className="flex items-center gap-2">
              <Settings2 size={16} className="text-brass" />
              <h2 className="text-base font-medium text-ink">Global Auto-Publish Automation Rules</h2>
            </div>

            <div className="rounded-[10px] bg-white/[0.02] border border-white/[0.07] px-4">
              <ToggleRow
                title="Auto-publish generated clips by default"
                description="Automatically generate viral hooks, titles, captions & hashtags and publish or smart-queue top clips whenever a video job finishes."
                checked={autoRule.enabled}
                onChange={(v) => setAutoRule((p) => ({ ...p, enabled: v }))}
              />
              <ToggleRow
                title="Auto-publish Live Stream Studio highlights"
                description="Immediately queue AI-clipped live stream moments into your linked channels."
                checked={autoRule.live_auto_publish}
                onChange={(v) => setAutoRule((p) => ({ ...p, live_auto_publish: v }))}
              />
              <ToggleRow
                title="Emit global automation webhook on every auto-publish batch"
                description="Triggers n8n, Make, or custom HTTP automations when clips are dispatched."
                checked={autoRule.webhook_enabled}
                onChange={(v) => setAutoRule((p) => ({ ...p, webhook_enabled: v }))}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-muted mb-1">Dispatch Mode</label>
                <select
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
                <label className="block text-xs text-muted mb-1">Max Top Clips / Job</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={autoRule.max_clips}
                  onChange={(e) => setAutoRule((p) => ({ ...p, max_clips: Number(e.target.value || 1) }))}
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Smart Queue Gap (Hours)</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={autoRule.spacing_hours}
                  onChange={(e) => setAutoRule((p) => ({ ...p, spacing_hours: Number(e.target.value || 4) }))}
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Copywriter Tone</label>
                <select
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
                <label className="block text-xs text-muted mb-2">
                  Target Connected Channels (leave all unchecked to broadcast to every linked channel):
                </label>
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
                <label className="block text-xs text-muted mb-1">
                  <Webhook size={11} className="inline mr-1" />
                  Global Automation Webhook URL
                </label>
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://n8n.yourdomain.com/webhook/..."
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Webhook HMAC Secret</label>
                <input
                  type="password"
                  value={webhookSecretDraft}
                  onChange={(e) => setWebhookSecretDraft(e.target.value)}
                  placeholder={settings?.webhook_secret ? `Saved (${settings.webhook_secret})` : 'Optional HMAC signing secret'}
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Public Base URL (for OAuth / Webhooks)</label>
                <input
                  type="url"
                  value={publicBaseUrl}
                  onChange={(e) => setPublicBaseUrl(e.target.value)}
                  placeholder="http://localhost:5175 or https://clips.domain.com"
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
                Save Automation Rules
              </button>
            </div>
          </div>

          {/* Viral Hook, Title, Caption & Hashtags Lab */}
          <div className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="text-brass" />
                <h2 className="text-base font-medium text-ink">Viral Hook, Title, Caption &amp; # Generator Lab</h2>
              </div>
              <p className="text-xs text-muted mt-1">
                Test and generate high-CTR YouTube titles, 3-second opening hooks, TikTok/Instagram captions, X threads, and niche hashtags before posting.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs text-muted mb-1">Clip Topic or Working Title</label>
                <input
                  type="text"
                  value={labTitle}
                  onChange={(e) => setLabTitle(e.target.value)}
                  placeholder="e.g. Why 90% of SaaS launches fail on day one"
                  className="input-field w-full text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Tone</label>
                <select value={labTone} onChange={(e) => setLabTone(e.target.value)} className="input-field w-full text-sm">
                  <option value="bold">Bold / Contrarian</option>
                  <option value="curiosity">Curiosity</option>
                  <option value="educational">Educational</option>
                  <option value="story">Story</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">Language</label>
                <select value={labLang} onChange={(e) => setLabLang(e.target.value)} className="input-field w-full text-sm">
                  <option value="auto">Auto-Detect</option>
                  <option value="English">English</option>
                  <option value="Arabic">Arabic</option>
                  <option value="Spanish">Spanish</option>
                  <option value="French">French</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-muted mb-1">Transcript Excerpt / Key Moment Notes</label>
              <textarea
                rows={3}
                value={labTranscript}
                onChange={(e) => setLabTranscript(e.target.value)}
                placeholder="Paste spoken quote or clip summary to craft sharper platform-specific copy..."
                className="input-field w-full text-sm"
              />
            </div>

            <button
              type="button"
              disabled={generatingLab}
              onClick={handleRunViralCopyLab}
              className="btn-primary px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
            >
              {generatingLab ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              Generate Viral Social Pack
            </button>

            {labPack && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                {[
                  { label: '3s Opening Hook', value: labPack.hook_text },
                  { label: 'YouTube Shorts Title (<=100)', value: labPack.youtube_title },
                  { label: 'TikTok Title & Caption', value: `${labPack.tiktok_title}\n\n${labPack.tiktok_caption}` },
                  { label: 'Instagram Reels Caption', value: labPack.instagram_caption },
                  { label: 'X Post (<=270)', value: labPack.x_post },
                  { label: 'Bluesky Post (<=295)', value: labPack.bluesky_post },
                  { label: 'Focused Hashtags', value: (labPack.hashtags || []).join(' ') },
                  { label: 'Thumbnail Text & CTA', value: `${labPack.thumbnail_text} · CTA: ${labPack.cta}` },
                ].map((block) => (
                  <div key={block.label} className="p-3 rounded-lg bg-white/[0.02] border border-white/[0.07] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-brass">{block.label}</span>
                      <CopyButton value={block.value} />
                    </div>
                    <pre className="text-xs text-ink whitespace-pre-wrap font-sans leading-relaxed">{block.value}</pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
