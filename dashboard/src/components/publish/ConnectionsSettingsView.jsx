import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ExternalLink,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Unlink,
  Webhook,
  Zap,
} from 'lucide-react';
import SegmentedControl from '../ui/SegmentedControl';
import { ENGINE_LABELS, PLATFORM_LABELS, STATUS_BADGE, derivePostizWebUrl } from './constants';
import { CopyButton, ToggleRow } from './PublishPrimitives';

export default function ConnectionsSettingsView({
  settings,
  connections,
  handleSyncUploadPost,
  handleDisconnect,
  loadAll,
  autoRule,
  setAutoRule,
  webhookUrl,
  setWebhookUrl,
  webhookSecretDraft,
  setWebhookSecretDraft,
  publicBaseUrl,
  setPublicBaseUrl,
  savingRules,
  handleSaveAutomationRules,
  postizUrl,
  setPostizUrl,
  postizKeyDraft,
  setPostizKeyDraft,
  testingPostiz,
  syncingPostiz,
  handleSaveAndTestPostiz,
  handleSyncPostiz,
  postizProviders,
  linkingProvider,
  handlePostizOAuthLink,
  instantPlatform,
  setInstantPlatform,
  instantForm,
  setInstantForm,
  connectingInstant,
  handleInstantConnect,
  directOauthGuides,
  oauthDrafts,
  setOauthDrafts,
  savingOauth,
  handleSaveOauthApps,
  handleStartDirectOauth,
  uploadPostKeyDraft,
  setUploadPostKeyDraft,
  uploadPostProfileDraft,
  setUploadPostProfileDraft,
  testingUploadPost,
  linkingUploadPost,
  uploadPostProfiles,
  handleSaveAndTestUploadPost,
  handleUploadPostConnect,
  tunnelBusy,
  handleToggleTunnel,
}) {
  const hasDirectKeys = useMemo(
    () => Boolean(directOauthGuides?.some((g) => g.configured)),
    [directOauthGuides]
  );
  const [linkPath, setLinkPath] = useState(() => {
    if (settings?.postiz_configured && !settings?.upload_post_configured) return 'postiz_instant';
    if (hasDirectKeys && !settings?.upload_post_configured) return 'oauth';
    return 'quick';
  });

  const tunnel = settings?.tunnel || {};
  const activeOrigin = settings?.guides?.origin || publicBaseUrl || window.location.origin;
  const isHttpsOrigin = activeOrigin.startsWith('https://');

  const postizEnvTemplate = useMemo(() => {
    const ytId = oauthDrafts?.youtube?.client_id || 'your-google-client-id';
    const ttId = oauthDrafts?.tiktok?.client_id || 'your-tiktok-client-key';
    const metaId = oauthDrafts?.meta?.client_id || 'your-meta-app-id';
    const xId = oauthDrafts?.x?.client_id || 'your-x-client-id';
    const liId = oauthDrafts?.linkedin?.client_id || 'your-linkedin-client-id';
    return [
      '# Peakclips Direct OAuth + Local Postiz (:4007) Unified .env',
      `GOOGLE_OAUTH_CLIENT_ID=${ytId}`,
      'GOOGLE_OAUTH_CLIENT_SECRET=your-google-client-secret',
      `TIKTOK_CLIENT_KEY=${ttId}`,
      'TIKTOK_CLIENT_SECRET=your-tiktok-client-secret',
      `META_APP_ID=${metaId}`,
      'META_APP_SECRET=your-meta-app-secret',
      `X_CLIENT_ID=${xId}`,
      'X_CLIENT_SECRET=your-x-client-secret',
      `LINKEDIN_CLIENT_ID=${liId}`,
      'LINKEDIN_CLIENT_SECRET=your-linkedin-client-secret',
    ].join('\n');
  }, [oauthDrafts]);

  return (
    <div className="space-y-6">
      {/* 1. Connected Accounts Overview */}
      <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-ink">Connected Channels</h2>
            <p className="text-xs text-muted mt-0.5">
              Accounts linked via Upload-Post, Postiz, Direct OAuth2, or Instant Channels appear automatically in Clips &amp; Publish.
            </p>
          </div>
          <div className="flex items-center flex-wrap gap-2">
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
            {settings?.postiz_configured && (
              <button
                type="button"
                disabled={syncingPostiz}
                onClick={handleSyncPostiz}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-ink inline-flex items-center gap-1.5"
              >
                <RefreshCw size={13} className={syncingPostiz ? 'animate-spin' : ''} aria-hidden="true" />
                <span>Sync Postiz</span>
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
            No social channels linked yet. Pick one method below — <span className="text-ink2 font-medium">1-Click Cloud</span> connects YouTube, TikTok &amp; Instagram without developer apps.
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
                    {conn.status && conn.status !== 'connected' && (
                      <span className={`px-1.5 py-0.5 rounded text-[10px] border shrink-0 ${STATUS_BADGE[conn.status] || STATUS_BADGE.disabled}`}>
                        {conn.status}
                      </span>
                    )}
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

      {/* 2. Guided Linking Hub */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-ink">Link Social Accounts</h2>
            <p className="text-xs text-muted mt-0.5">
              Choose the simplest setup for your workflow: 1-Click Cloud requires zero Google/Meta/TikTok developer apps.
            </p>
          </div>
        </div>

        <SegmentedControl
          size="sm"
          value={linkPath}
          onChange={setLinkPath}
          columns={3}
          options={[
            {
              value: 'quick',
              label: '1-Click Cloud (Recommended)',
              icon: <Sparkles />,
            },
            {
              value: 'oauth',
              label: 'Direct OAuth2 + HTTPS Tunnel',
              icon: <KeyRound />,
            },
            {
              value: 'postiz_instant',
              label: 'Local Postiz (:4007) & Webhooks',
              icon: <Globe />,
            },
          ]}
        />

        {/* PATH A: 1-Click Cloud (Upload-Post & Postiz Cloud) */}
        {linkPath === 'quick' && (
          <div className="space-y-4">
            <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Zap size={16} className="text-brass" aria-hidden="true" />
                    <h3 className="text-base font-medium text-ink">Upload-Post (Zero Developer Apps)</h3>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] border whitespace-nowrap shrink-0 ${
                        settings?.upload_post_configured
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-white/[0.05] text-muted border-white/[0.1]'
                      }`}
                    >
                      {settings?.upload_post_configured ? 'API Key Connected' : 'Setup Needed'}
                    </span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Paste one Upload-Post API key to link YouTube Shorts, TikTok, Instagram Reels, Facebook, Threads, LinkedIn &amp; Bluesky with zero OAuth redirect setup or Meta app review.
                  </p>
                </div>
                <a
                  href="https://app.upload-post.com/manage-profiles"
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-ink2 inline-flex items-center gap-1.5 shrink-0"
                >
                  <span>Upload-Post Dashboard</span>
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="up-api-key" className="block text-xs text-muted mb-1">
                    Upload-Post API Key {settings?.upload_post_configured ? '(Saved — leave blank to keep)' : ''}
                  </label>
                  <input
                    id="up-api-key"
                    type="password"
                    autoComplete="new-password"
                    value={uploadPostKeyDraft}
                    onChange={(e) => setUploadPostKeyDraft(e.target.value)}
                    placeholder={settings?.upload_post_configured ? 'Saved in Peakclips — paste new key to replace…' : 'Paste your Upload-Post API key…'}
                    className="input-field w-full text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="up-profile-id" className="block text-xs text-muted mb-1">Profile Name</label>
                  <input
                    id="up-profile-id"
                    type="text"
                    spellCheck={false}
                    autoComplete="off"
                    value={uploadPostProfileDraft}
                    onChange={(e) => setUploadPostProfileDraft(e.target.value)}
                    placeholder="default…"
                    className="input-field w-full text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={linkingUploadPost || !settings?.upload_post_configured && !uploadPostKeyDraft.trim()}
                  onClick={handleUploadPostConnect}
                  className="btn-primary px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                >
                  {linkingUploadPost ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
                  <span>{linkingUploadPost ? 'Opening Connect Page…' : '1-Click Link Social Accounts'}</span>
                </button>
                <button
                  type="button"
                  disabled={testingUploadPost}
                  onClick={handleSaveAndTestUploadPost}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] text-ink inline-flex items-center gap-1.5"
                >
                  {testingUploadPost ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                  <span>{testingUploadPost ? 'Checking…' : 'Save & Verify Key'}</span>
                </button>
                {settings?.upload_post_configured && (
                  <button
                    type="button"
                    onClick={handleSyncUploadPost}
                    className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-ink2 inline-flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>Sync Linked Accounts</span>
                  </button>
                )}
              </div>

              {uploadPostProfiles.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted">Detected Upload-Post profiles:</span>
                  {uploadPostProfiles.map((prof) => (
                    <button
                      key={prof.username}
                      type="button"
                      onClick={() => setUploadPostProfileDraft(prof.username)}
                      className={`px-2.5 py-1 rounded-md border text-[11px] ${
                        uploadPostProfileDraft === prof.username
                          ? 'bg-brass/20 border-brass/50 text-brass font-medium'
                          : 'bg-white/[0.04] border-white/[0.08] text-ink2'
                      }`}
                    >
                      {prof.username} ({(prof.connected || []).length} linked)
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Postiz Cloud quick bridge */}
            <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Globe size={16} className="text-brass" aria-hidden="true" />
                    <h3 className="text-sm font-medium text-ink">Postiz Cloud (Alternative 1-Key OAuth Bridge)</h3>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Using <code className="text-ink2">app.postiz.com</code> instead of local Docker Postiz skips all Meta/TikTok/Google developer app keys completely.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPostizUrl('https://api.postiz.com/public/v1')}
                  className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-ink shrink-0"
                >
                  Use Postiz Cloud URL
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div>
                  <label htmlFor="quick-postiz-url" className="block text-xs text-muted mb-1">Postiz API Base URL</label>
                  <input
                    id="quick-postiz-url"
                    type="text"
                    spellCheck={false}
                    autoComplete="off"
                    value={postizUrl}
                    onChange={(e) => setPostizUrl(e.target.value)}
                    className="input-field w-full text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="quick-postiz-key" className="block text-xs text-muted mb-1">Postiz Public API Key</label>
                  <input
                    id="quick-postiz-key"
                    type="password"
                    autoComplete="new-password"
                    value={postizKeyDraft}
                    onChange={(e) => setPostizKeyDraft(e.target.value)}
                    placeholder={settings?.postiz_configured ? `Saved (${settings.postiz_api_key})` : 'Paste Postiz API key…'}
                    className="input-field w-full text-sm"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={testingPostiz || syncingPostiz}
                    onClick={() => handleSaveAndTestPostiz(true)}
                    className="btn-primary px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    {testingPostiz || syncingPostiz ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                    <span>Connect &amp; Sync</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* PATH B: Direct OAuth2 + 1-Click HTTPS Tunnel */}
        {linkPath === 'oauth' && (
          <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-5">
            {/* Tunnel / HTTPS Public Origin Bar */}
            <div className={`p-4 rounded-[10px] border space-y-3 ${
              isHttpsOrigin
                ? 'bg-emerald-500/[0.06] border-emerald-500/25'
                : 'bg-amber-500/[0.06] border-amber-500/25'
            }`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    {isHttpsOrigin
                      ? <ShieldCheck size={16} className="text-emerald-400 shrink-0" aria-hidden="true" />
                      : <AlertCircle size={16} className="text-amber-300 shrink-0" aria-hidden="true" />
                    }
                    <h3 className="text-sm font-medium text-ink">
                      {isHttpsOrigin ? 'HTTPS OAuth Origin Ready' : 'Plain HTTP Localhost Active — Enable HTTPS for Meta & TikTok'}
                    </h3>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Meta (Facebook, Instagram, Threads) and TikTok block non-HTTPS redirect callbacks. Start a free 1-click Cloudflare Quick Tunnel to get an instant <code className="text-ink2">https://*.trycloudflare.com</code> callback URL.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {tunnel.running ? (
                    <button
                      type="button"
                      disabled={tunnelBusy}
                      onClick={() => handleToggleTunnel(false)}
                      className="px-3.5 py-2 rounded-lg text-xs font-medium bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-200 inline-flex items-center gap-1.5"
                    >
                      {tunnelBusy ? <Loader2 size={13} className="animate-spin" /> : <Unlink size={13} />}
                      <span>Stop HTTPS Tunnel</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={tunnelBusy}
                      onClick={() => handleToggleTunnel(true)}
                      className="btn-primary px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      {tunnelBusy ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                      <span>{tunnelBusy ? 'Starting HTTPS Tunnel…' : 'Start 1-Click HTTPS Tunnel'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-muted">Active Callback Origin:</span>
                <code className="px-2 py-0.5 rounded bg-black/40 border border-white/[0.08] font-mono text-ink2">
                  {activeOrigin}
                </code>
                <CopyButton value={activeOrigin} label="Copy Origin" />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <KeyRound size={16} className="text-brass" aria-hidden="true" />
                  <h3 className="text-base font-medium text-ink">Native OAuth2 Apps &amp; Redirect URIs</h3>
                </div>
                <p className="text-xs text-muted mt-1">
                  Enter your Client ID &amp; Secret once, add the exact Redirect URI below into your app console, save, and click Connect Account.
                </p>
              </div>
              <div className="flex items-center flex-wrap gap-2 shrink-0">
                <CopyButton value={postizEnvTemplate} label="Copy .env for Local Postiz" />
                <button
                  type="button"
                  disabled={savingOauth}
                  onClick={handleSaveOauthApps}
                  className="btn-primary px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                >
                  {savingOauth ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  <span>{savingOauth ? 'Saving…' : 'Save OAuth App Keys'}</span>
                </button>
              </div>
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
        )}

        {/* PATH C: Self-Hosted Postiz (:4007) & Instant Direct Webhooks */}
        {linkPath === 'postiz_instant' && (
          <div className="space-y-5">
            {/* Instant Zero-OAuth Channels */}
            <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
              <div>
                <div className="flex items-center gap-2">
                  <Send size={16} className="text-brass" aria-hidden="true" />
                  <h3 className="text-base font-medium text-ink">Instant Direct Channels (30 Seconds, Zero OAuth)</h3>
                </div>
                <p className="text-xs text-muted mt-1">
                  Link Bluesky, Discord, Telegram, or n8n/Make Webhooks directly inside Peakclips without developer portals.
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

            {/* Local Postiz (:4007) */}
            <section className="card rounded-[12px] p-5 border border-white/[0.08] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Globe size={16} className="text-brass" aria-hidden="true" />
                    <h3 className="text-base font-medium text-ink">Self-Hosted Postiz Bridge (:4007)</h3>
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
                    Local Postiz requires its provider keys in <code className="text-ink2">.env</code> (<code className="text-ink2">YOUTUBE_CLIENT_ID</code>, <code className="text-ink2">FACEBOOK_APP_ID</code>, <code className="text-ink2">TIKTOK_CLIENT_ID</code>). Register callback URLs under <code className="text-ink2">http://localhost:4007/integrations/social/&lt;platform&gt;</code>, then copy your API key from Settings → Public API.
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
                    placeholder="http://postiz:5000/api/public/v1…"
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
                <a
                  href={derivePostizWebUrl(postizUrl)}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-2 rounded-lg text-xs bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-ink2 inline-flex items-center gap-1.5"
                >
                  <span>Open Postiz</span>
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
                <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
                  <CopyButton value="docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d" label="Copy Compose Cmd" />
                </div>
              </div>

              {settings?.postiz_configured && postizProviders.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06]">
                  <div className="text-xs font-medium text-ink2 mb-2">
                    Link a Social Account via Postiz OAuth (validates provider keys before opening):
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
          </div>
        )}
      </div>

      {/* 3. Workflow & Automation Preferences */}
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
    </div>
  );
}
