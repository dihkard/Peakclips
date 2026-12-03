import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Film,
  Flame,
  Loader2,
  Radio,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import SignalTimeline from './SignalTimeline';
import Modal from './ui/Modal';

export default function LocalHistoryTab({ onOpenLiveSession }) {
  const [jobs, setJobs] = useState([]);
  const [liveSessions, setLiveSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [inspecting, setInspecting] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'bursts'

  const loadHistory = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/history/local');
      if (res.ok) {
        const data = await res.json();
        setJobs(data.jobs || []);
        setLiveSessions(data.liveSessions || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  useEffect(() => {
    if (!inspecting) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setInspecting(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [inspecting]);

  const handleInspect = async (jobId) => {
    const res = await apiFetch(`/api/jobs/${jobId}/intelligence`);
    if (res.ok) {
      setInspecting(await res.json());
    }
  };

  const handleDelete = async (jobId) => {
    const res = await apiFetch(`/api/history/local/${jobId}`, { method: 'DELETE' });
    if (res.ok) {
      setJobs((prev) => prev.filter((j) => j.job_id !== jobId));
      if (inspecting?.job_id === jobId) setInspecting(null);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (filterMode === 'bursts' && (job.signal_summary?.chat_bursts || 0) <= 0) {
        return false;
      }
      if (!normalizedQuery) return true;
      const haystack = [
        job.title,
        job.job_id,
        job.content_focus,
        job.ai_provider,
        job.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [jobs, filterMode, normalizedQuery]);

  const filteredLiveSessions = useMemo(() => {
    return liveSessions.filter((s) => {
      if (filterMode === 'bursts' && (s.chat_explosion_peak || 0) <= 0) {
        return false;
      }
      if (!normalizedQuery) return true;
      const haystack = [s.title, s.session_id, s.platform, s.status]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [liveSessions, filterMode, normalizedQuery]);

  const hasAnyRecords = jobs.length > 0 || liveSessions.length > 0;
  const hasFilteredRecords =
    filteredJobs.length > 0 || filteredLiveSessions.length > 0;

  return (
    <div className="max-w-5xl mx-auto px-6 sm:px-8 py-6 sm:py-8 space-y-6">
      <div className="space-y-1">
        <h1 className="text-[28px] leading-[1.15] tracking-[-0.02em] font-medium text-[#ededed]">
          Local history
        </h1>
        <p className="text-sm text-[#a1a1aa]">
          Every VOD run, signal timeline, chat explosion report, and live stream session saved locally on disk
        </p>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search
              size={16}
              strokeWidth={1.5}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9898a1] pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search"
              aria-label="Search local history"
              className="w-full h-10 pl-9 pr-8 rounded-[8px] bg-[#09090b] border border-white/[0.08] text-sm text-[#ededed] placeholder:text-[#9898a1] outline-none focus:border-white/[0.24] transition-[border-color] duration-150"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-[6px] flex items-center justify-center text-[#9898a1] hover:text-[#ededed] transition-colors duration-150"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            )}
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-[8px] bg-[#09090b] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`h-8 px-3 rounded-[6px] text-xs font-medium border transition-[background-color,border-color,color] duration-150 ${
                filterMode === 'all'
                  ? 'bg-[#18181b] border-white/[0.14] text-[#ededed]'
                  : 'bg-transparent border-transparent text-[#9898a1] hover:text-[#ededed]'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('bursts')}
              className={`h-8 px-3 rounded-[6px] text-xs font-medium border transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-2 ${
                filterMode === 'bursts'
                  ? 'bg-[#18181b] border-white/[0.14] text-[#ededed]'
                  : 'bg-transparent border-transparent text-[#9898a1] hover:text-[#ededed]'
              }`}
            >
              With chat bursts
            </button>
          </div>
        </div>

        <span className="text-xs font-mono tabular-nums text-[#9898a1]">
          {filteredJobs.length} VOD · {filteredLiveSessions.length} live
        </span>
      </div>

      {loading ? (
        <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-6 flex items-center gap-2 text-xs text-[#9898a1]">
          <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-[#ededed]" />
          Loading local sessions
        </div>
      ) : hasAnyRecords && !hasFilteredRecords ? (
        <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-6 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-[#a1a1aa]">No sessions match your current filter</span>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setFilterMode('all');
            }}
            className="h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs font-medium text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* VOD History */}
          <div className="space-y-3">
            <h2 className="text-sm font-medium text-[#ededed] flex items-center gap-2 tabular-nums">
              <Film size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
              VOD and video clip jobs ({filteredJobs.length})
            </h2>
            {filteredJobs.length === 0 ? (
              <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-6 text-xs text-[#9898a1] text-center">
                No completed local video jobs indexed yet. Process a video or URL in Clip Generator to build your archive.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredJobs.map((job) => (
                  <div
                    key={job.job_id}
                    className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs px-2 py-1 rounded-[6px] bg-[#18181b] text-[#a1a1aa] border border-white/[0.08]">
                            {job.status}
                          </span>
                          <span className="text-sm font-medium text-[#ededed] truncate">
                            {job.title || job.job_id}
                          </span>
                        </div>
                        {job.content_focus && (
                          <p className="text-xs text-[#9898a1] truncate">
                            Focus: {job.content_focus}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(job.job_id)}
                        className="h-8 w-8 rounded-[8px] flex items-center justify-center text-[#9898a1] hover:text-[#e5484d] transition-colors duration-150 shrink-0"
                        title="Remove from local index"
                        aria-label="Remove job from local index"
                      >
                        <Trash2 size={16} strokeWidth={1.5} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-xs font-mono tabular-nums text-[#9898a1]">
                      <div className="flex flex-wrap items-center gap-3">
                        <span>
                          {job.clips_count || 0} {(job.clips_count || 0) === 1 ? 'clip' : 'clips'} · {job.ai_provider || 'ai'}
                        </span>
                        {(job.signal_summary?.chat_bursts || 0) > 0 && (
                          <span className="text-[#c98a3b] inline-flex items-center gap-1">
                            <Flame size={16} strokeWidth={1.5} />
                            {job.signal_summary.chat_bursts}{' '}
                            {job.signal_summary.chat_bursts === 1 ? 'chat burst' : 'chat bursts'}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleInspect(job.job_id)}
                        className="inline-flex items-center gap-2 h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs font-sans font-medium text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150"
                      >
                        <BookOpen size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                        Intelligence report
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live History */}
          {filteredLiveSessions.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-medium text-[#ededed] flex items-center gap-2 tabular-nums">
                <Radio size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                Live stream sessions ({filteredLiveSessions.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredLiveSessions.map((s) => (
                  <div
                    key={s.session_id}
                    className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs px-2 py-1 rounded-[6px] bg-[#18181b] text-[#a1a1aa] border border-white/[0.08]">
                          {s.status}
                        </span>
                        <span className="text-sm font-medium text-[#ededed] truncate">
                          {s.title}
                        </span>
                      </div>
                      <div className="text-xs font-mono tabular-nums text-[#9898a1]">
                        {s.platform} · {s.clips_created || 0} {(s.clips_created || 0) === 1 ? 'clip' : 'clips'} · Peak chat{' '}
                        {Math.round(s.chat_explosion_peak || 0)}/100
                      </div>
                    </div>
                    {onOpenLiveSession && (
                      <button
                        type="button"
                        onClick={() => onOpenLiveSession(s.session_id)}
                        className="h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs font-medium text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150 shrink-0"
                      >
                        Open
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Intelligence Inspection Modal */}
      <Modal
        isOpen={Boolean(inspecting)}
        onClose={() => setInspecting(null)}
        eyebrow="Job intelligence"
        title={inspecting?.record?.title || inspecting?.job_id}
        size="xl"
      >
        {inspecting && (
          <SignalTimeline
            episodeContext={inspecting.episode_context}
            signalSummary={inspecting.signal_summary}
            signalTimeline={inspecting.signal_timeline}
            chatBursts={inspecting.chat_bursts}
            clips={inspecting.shorts || []}
          />
        )}
      </Modal>
    </div>
  );
}
