/**
 * Shared HTML escaping and URL sanitization helpers (pure ESM).
 */

/**
 * Escape untrusted text for safe insertion into HTML element content or double/single-quoted attributes.
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Validate that a URL string is strictly HTTPS. Returns normalized href or empty string.
 */
export function safeHttpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}
