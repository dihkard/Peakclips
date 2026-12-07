import React, { memo } from 'react';
import { CheckSquare, Play, Send, Sparkles, Square, Video } from 'lucide-react';
import { getApiUrl } from '../../config';
import { PLATFORM_LABELS, STATUS_BADGE, formatDuration } from './constants';

export const ClipStudioCard = memo(function ClipStudioCard({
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

export default ClipStudioCard;
