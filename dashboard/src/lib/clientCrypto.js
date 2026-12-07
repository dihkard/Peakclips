// Client-side obfuscation helper for local API key persistence in browser storage.
const SECRET_KEY = import.meta.env.VITE_ENCRYPTION_KEY || "Peakclips-Static-Salt-Change-Me";
const ENCRYPTION_PREFIX = "ENC:";

export function encryptSecret(text) {
  if (!text) return '';
  try {
    const xor = text
      .split('')
      .map((c, i) =>
        String.fromCharCode(c.charCodeAt(0) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length))
      )
      .join('');
    return ENCRYPTION_PREFIX + btoa(xor);
  } catch (e) {
    console.error('Encryption failed', e);
    return text;
  }
}

export function decryptSecret(text) {
  if (!text) return '';
  if (text.startsWith(ENCRYPTION_PREFIX)) {
    try {
      const raw = text.slice(ENCRYPTION_PREFIX.length);
      const xor = atob(raw);
      return xor
        .split('')
        .map((c, i) =>
          String.fromCharCode(c.charCodeAt(0) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length))
        )
        .join('');
    } catch (_) {
      return '';
    }
  }
  return text;
}
