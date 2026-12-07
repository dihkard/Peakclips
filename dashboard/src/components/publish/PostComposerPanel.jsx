import React from 'react';
import {
  Calendar,
  Check,
  Clock,
  Globe,
  Hash,
  Loader2,
  Rocket,
  Send,
  Sparkles,
  Zap,
} from 'lucide-react';
import SegmentedControl from '../ui/SegmentedControl';
import { PLATFORM_LABELS } from './constants';

export default function PostComposerPanel({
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
}) {
  return (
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
                            const isInactive = acc.status && acc.status !== 'connected';
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                disabled={Boolean(isInactive)}
                                onClick={() =>
                                  setSelectedConnIds((prev) =>
                                    prev.includes(acc.id) ? prev.filter((x) => x !== acc.id) : [...prev, acc.id]
                                  )
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs border transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-1.5 ${
                                  isInactive
                                    ? 'opacity-45 cursor-not-allowed bg-white/[0.02] border-white/[0.06] text-muted'
                                    : selected
                                      ? 'bg-brass/20 border-brass/55 text-brass font-medium'
                                      : 'bg-white/[0.03] border-white/[0.08] text-muted hover:text-ink'
                                }`}
                              >
                                {selected && !isInactive && <Check size={12} aria-hidden="true" />}
                                <span>{acc.account_name || acc.platform}</span>
                                <span className="text-[10px] opacity-70">
                                  ({acc.platform}{isInactive ? ` · ${acc.status}` : ''})
                                </span>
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

  );
}
