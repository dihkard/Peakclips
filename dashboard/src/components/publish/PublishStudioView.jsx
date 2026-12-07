import React from 'react';
import { Calendar, CheckSquare, Film, Loader2, RefreshCw, Rocket, Send, Sliders, Sparkles, Zap } from 'lucide-react';
import ClipStudioCard from './ClipStudioCard';
import PostComposerPanel from './PostComposerPanel';
import PublishQueuePanel from './PublishQueuePanel';

export default function PublishStudioView({
  mergedClips,
  mergedBatches,
  visibleClips,
  selectedBatchId,
  setSelectedBatchId,
  clipFilter,
  setClipFilter,
  checkedClipIds,
  setCheckedClipIds,
  handleSelectTopClips,
  handleBulkPublish,
  bulkBusy,
  activeClip,
  populateComposerFromClip,
  handleToggleClipCheck,
  handleGenerateCopyForClip,
  loadAll,
  onNavigateTab,
  setMainTab,
  composerProps,
  queueProps,
}) {
  return (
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


              <PostComposerPanel {...composerProps} />
            </div>
          )}
          <PublishQueuePanel {...queueProps} />
        </div>
  );
}
