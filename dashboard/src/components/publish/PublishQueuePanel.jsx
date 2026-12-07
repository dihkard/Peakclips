import React from 'react';
import { Clock, ExternalLink, Loader2, Play, RefreshCw, Send, Trash2 } from 'lucide-react';
import { ENGINE_LABELS, PLATFORM_LABELS, STATUS_BADGE } from './constants';

export default function PublishQueuePanel({
  queueSummary,
  queueFilter,
  setQueueFilter,
  queuePosts,
  actingPostId,
  handleQueueAction,
}) {
  return (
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

  );
}
