/* Remember what an anonymous visitor just tried to process while signing in.
 * URLs survive an OAuth full-page redirect in localStorage; local File objects
 * resume within the same document via the in-memory fallback. */
const PENDING_JOB_KEY = 'os_pending_job';
const PENDING_JOB_TTL_MS = 60 * 60 * 1000;
let pendingJobInMemory = null;

export function stashPendingJob(data) {
  const stamp = Date.now();
  const entry = {
    stamp,
    data: { ...data, payload: typeof data?.payload === 'string' ? data.payload : null },
  };
  pendingJobInMemory = { stamp, data };
  try {
    localStorage.setItem(PENDING_JOB_KEY, JSON.stringify(entry));
  } catch (_) {
    /* private mode: the in-memory copy still covers same-document flows */
  }
  return stamp;
}

export function peekPendingJob() {
  try {
    const raw = localStorage.getItem(PENDING_JOB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.data?.payload && Date.now() - (parsed.stamp || 0) < PENDING_JOB_TTL_MS) {
        return parsed;
      }
      localStorage.removeItem(PENDING_JOB_KEY);
    }
  } catch (_) {
    /* ignore */
  }
  if (pendingJobInMemory && Date.now() - pendingJobInMemory.stamp < PENDING_JOB_TTL_MS) {
    return pendingJobInMemory;
  }
  return null;
}

export function clearPendingJob() {
  pendingJobInMemory = null;
  try {
    localStorage.removeItem(PENDING_JOB_KEY);
  } catch (_) {
    /* ignore */
  }
}
