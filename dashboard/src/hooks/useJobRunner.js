import { useCallback, useEffect, useRef } from 'react';
import { apiFetch } from '../lib/api';
import { JobPollError, pollFailureAction } from '../lib/jobPoll';
import { clearPendingJob, peekPendingJob } from '../lib/pendingJob';

export const SESSION_KEY = 'peakclips_session';
export const SESSION_MAX_AGE = 86400000; // 24 hours

export const readableError = (raw) => {
  const text = String(raw || '').trim();
  try {
    const body = JSON.parse(text);
    const d = body?.detail ?? body;
    if (typeof d === 'string' && d) return d.slice(0, 300);
    if (d && typeof d.message === 'string') return d.message.slice(0, 300);
  } catch (_) {
    /* not JSON */
  }
  return text.replace(/^Error:\s*/, '').slice(0, 300) || 'Something went wrong.';
};

export const pollJob = async (jobId) => {
  const res = await apiFetch(`/api/status/${jobId}`);
  if (!res.ok) throw new JobPollError(res.status);
  return res.json();
};

export function useJobPoll({
  jobId,
  step,
  pollIntervalMs = 2000,
  onStatus,
  onCompleted,
  onFailed,
  onClearSession,
}) {
  const callbacksRef = useRef({ onStatus, onCompleted, onFailed, onClearSession });
  callbacksRef.current = { onStatus, onCompleted, onFailed, onClearSession };

  useEffect(() => {
    if (!jobId || (step !== 'processing' && step !== 'downloading')) return undefined;
    let active = true;
    let consecutiveErrors = 0;

    const tick = async () => {
      if (!active) return;
      try {
        const data = await pollJob(jobId);
        if (!active) return;
        consecutiveErrors = 0;
        callbacksRef.current.onStatus?.(data);
        if (data.status === 'completed') {
          callbacksRef.current.onCompleted?.(data);
        } else if (data.status === 'failed' || data.status === 'cancelled') {
          callbacksRef.current.onFailed?.(data);
        }
      } catch (err) {
        if (!active) return;
        consecutiveErrors += 1;
        const action = pollFailureAction(err, consecutiveErrors);
        if (action === 'clear') {
          callbacksRef.current.onClearSession?.();
        }
      }
    };

    const timer = setInterval(tick, pollIntervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [jobId, step, pollIntervalMs]);
}

export function usePendingJobResume({ billingEnabled, isSignedIn, handleProcess }) {
  const handleProcessRef = useRef(null);
  const resumedStampRef = useRef(0);

  useEffect(() => {
    handleProcessRef.current = handleProcess;
  });

  const resumeIfPending = useCallback(() => {
    if (!billingEnabled || !isSignedIn) return;
    const pending = peekPendingJob();
    if (!pending || pending.stamp === resumedStampRef.current) return;
    resumedStampRef.current = pending.stamp;
    clearPendingJob();
    handleProcessRef.current?.(pending.data);
  }, [billingEnabled, isSignedIn]);

  useEffect(() => {
    resumeIfPending();
  }, [resumeIfPending]);
}
