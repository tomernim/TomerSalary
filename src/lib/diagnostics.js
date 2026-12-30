/**
 * Privacy-preserving client diagnostics & ring-buffer logger (pure ESM).
 * Never stores financial amounts, shift notes, emails, or user IDs.
 */

export const DIAG_LOG_STORAGE_KEY = 'sachar_diag_log_v1';
export const MAX_DIAG_ENTRIES = 100;

let ringBuffer = null;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SHEKEL_AMOUNT_RE = /₪\s*[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?\s*₪/g;
const AIZA_KEY_RE = /AIza[0-9A-Za-z_-]{10,}/g;

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function hydrate() {
  if (ringBuffer !== null) return ringBuffer;
  ringBuffer = [];
  const storage = getStorage();
  if (!storage) return ringBuffer;
  try {
    const raw = storage.getItem(DIAG_LOG_STORAGE_KEY);
    if (!raw) return ringBuffer;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      ringBuffer = parsed.slice(-MAX_DIAG_ENTRIES).filter((e) => e && typeof e === 'object');
    }
  } catch {
    ringBuffer = [];
  }
  return ringBuffer;
}

function persist() {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(DIAG_LOG_STORAGE_KEY, JSON.stringify(ringBuffer.slice(-MAX_DIAG_ENTRIES)));
  } catch {
    // Ignore storage quota / privacy-mode errors
  }
}

/**
 * Redact emails, currency amounts, and API-key-like strings, then truncate.
 */
export function sanitizeDiagText(text, maxLen = 200) {
  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : 200;
  return String(text ?? '')
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(SHEKEL_AMOUNT_RE, '[redacted-amount]')
    .replace(AIZA_KEY_RE, '[redacted-key]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

/**
 * Record a sanitized non-financial diagnostic event in the local ring buffer (max 100 entries).
 */
export function recordDiagnosticEvent(level, kind, detail = {}) {
  const buf = hydrate();
  const safeLevel = ['info', 'warn', 'error'].includes(level) ? level : 'info';
  const entry = {
    ts: new Date().toISOString(),
    level: safeLevel,
    kind: sanitizeDiagText(kind || 'event', 48),
    message: sanitizeDiagText(detail?.message || '', 200),
    source: sanitizeDiagText(detail?.source || '', 120),
    line: Number.isInteger(detail?.line) ? detail.line : null,
    col: Number.isInteger(detail?.col) ? detail.col : null,
    tab: typeof detail?.tab === 'string' ? detail.tab.slice(0, 32) : '',
  };
  buf.push(entry);
  if (buf.length > MAX_DIAG_ENTRIES) {
    buf.splice(0, buf.length - MAX_DIAG_ENTRIES);
  }
  persist();
  return entry;
}

/**
 * Return a shallow copy of the diagnostic ring buffer.
 */
export function getDiagnosticLog() {
  return [...hydrate()];
}

/**
 * Clear the ring buffer (primarily for tests or user reset).
 */
export function clearDiagnosticLog() {
  ringBuffer = [];
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(DIAG_LOG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Build a sanitized JSON diagnostics report suitable for clipboard copy.
 * Strictly excludes financial, shift, settings, email, and UID data.
 */
export function buildDiagnosticsReport({
  appVersion = 'stage-4',
  schemaVersion = 3,
  lastError = null,
  tab = '',
  isOffline = false,
  userAgent = '',
} = {}) {
  const buf = hydrate();
  const safeUserAgent = sanitizeDiagText(
    userAgent || (typeof navigator !== 'undefined' ? navigator.userAgent : ''),
    200,
  );
  const safeLastError = lastError
    ? {
        kind: sanitizeDiagText(lastError.kind || 'error', 48),
        message: sanitizeDiagText(lastError.message || lastError, 240),
        source: sanitizeDiagText(lastError.source || '', 120),
        line: Number.isInteger(lastError.line) ? lastError.line : null,
        col: Number.isInteger(lastError.col) ? lastError.col : null,
        ts: lastError.ts || new Date().toISOString(),
      }
    : null;

  const report = {
    app: 'TomerSalary',
    appVersion: String(appVersion || 'stage-4'),
    schemaVersion: Number(schemaVersion) || 3,
    generatedAt: new Date().toISOString(),
    browser: safeUserAgent || 'unknown',
    online: !isOffline,
    tab: typeof tab === 'string' ? tab.slice(0, 32) : '',
    lastError: safeLastError,
    recentEvents: buf.slice(-25),
  };

  return JSON.stringify(report, null, 2);
}
