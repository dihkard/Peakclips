import React from 'react';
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
  Sliders,
  Unlink,
  Video,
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
}) {
  return (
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

  );
}
