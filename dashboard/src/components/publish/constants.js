export const PLATFORM_LABELS = {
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

export const ENGINE_LABELS = {
  postiz: 'Postiz',
  direct: 'Direct',
  upload_post: 'Upload-Post',
};

export const STATUS_BADGE = {
  published: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  scheduled: 'bg-amber-500/15 text-amber-200 border-amber-500/30',
  queued: 'bg-sky-500/15 text-sky-200 border-sky-500/30',
  publishing: 'bg-sky-500/15 text-sky-200 border-sky-500/30',
  draft: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
  failed: 'bg-red-500/15 text-red-300 border-red-500/30',
  disabled: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30',
  reauth_required: 'bg-amber-500/15 text-amber-200 border-amber-500/30',
};

export function formatDuration(sec) {
  if (!sec || Number.isNaN(Number(sec))) return '';
  const total = Math.round(Number(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

export function derivePostizWebUrl(apiUrl) {
  const raw = String(apiUrl || '').trim();
  if (!raw) return 'http://localhost:4007';
  try {
    const parsed = new URL(raw);
    // Docker-internal service name is unreachable from the host browser.
    if (parsed.hostname === 'postiz') {
      return 'http://localhost:4007';
    }
    return parsed.origin;
  } catch {
    return 'http://localhost:4007';
  }
}
