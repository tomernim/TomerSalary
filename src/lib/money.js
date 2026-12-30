/**
 * Integer-agorot money arithmetic & Jerusalem calendar helpers (pure ESM).
 *
 * ROUNDING POLICY
 * ---------------
 * - All currency calculations operate in exact integer agorot (1 NIS = 100 agorot).
 * - Rounding rule: half away from zero (half-up for non-negative values):
 *     0.5 -> 1, 1.5 -> 2, -0.5 -> -1, -1.5 -> -2.
 * - Before computing `Math.floor(abs + 0.5)`, IEEE-754 representation noise is snapped
 *   via `Number(abs.toPrecision(15))` so classic float traps such as
 *   `1.005 * 100 === 100.49999999999999` and `35.855 * 100 === 3585.4999999999995`
 *   round cleanly to `101` and `3586`.
 * - Non-finite inputs (NaN, Infinity, -Infinity) return 0. Negative zero (-0) is never returned.
 * - Percentage and rate lines are rounded per line via `mulRateAgorot`; totals are exact
 *   sums of line agorot via `sumAgorot`.
 */
import { getLocalTodayYMD, isValidYMDString } from './israeliHolidays.js';
import { getIsraelDstDeltaMinutes } from './israeliZmanim.js';

export const AGOROT_PER_SHEKEL = 100;

const HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const ilsFormatter = new Intl.NumberFormat('he-IL', {
  style: 'currency',
  currency: 'ILS',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateDotFormatter = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const timeHMFormatter = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/**
 * Format a finite number using he-IL Intl formatting (non-finite -> '0').
 */
export function formatNumberIL(num, { minFractionDigits = 0, maxFractionDigits = 2 } = {}) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('he-IL', {
    minimumFractionDigits: minFractionDigits,
    maximumFractionDigits: maxFractionDigits,
  }).format(n === 0 ? 0 : n);
}

/**
 * Format a YYYY-MM-DD date as DD.MM.YYYY in Asia/Jerusalem using Intl.
 * Returns '—' for invalid input.
 */
export function formatDateDotIL(ymd) {
  const str = String(ymd || '').trim();
  if (!isValidYMDString(str)) return '—';
  const [y, m, d] = str.split('-').map(Number);
  const parts = dateDotFormatter.formatToParts(new Date(Date.UTC(y, m - 1, d, 12)));
  const day = parts.find((p) => p.type === 'day')?.value || String(d).padStart(2, '0');
  const month = parts.find((p) => p.type === 'month')?.value || String(m).padStart(2, '0');
  const year = parts.find((p) => p.type === 'year')?.value || String(y);
  return `${day}.${month}.${year}`;
}

/**
 * Format a Date, epoch ms, or ISO timestamp as HH:MM in Asia/Jerusalem using Intl.
 * Returns '' for invalid input.
 */
export function formatTimeHMJerusalem(dateOrMs) {
  if (dateOrMs === null || dateOrMs === undefined || dateOrMs === '') return '';
  const dt = dateOrMs instanceof Date ? dateOrMs : new Date(dateOrMs);
  if (!Number.isFinite(dt.getTime())) return '';
  const parts = timeHMFormatter.formatToParts(dt);
  let hour = parts.find((p) => p.type === 'hour')?.value || '00';
  const minute = parts.find((p) => p.type === 'minute')?.value || '00';
  if (hour === '24') hour = '00';
  return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

/**
 * Round a finite number to the nearest integer using half-away-from-zero semantics.
 * Never returns -0; non-finite values return 0.
 */
export function roundHalfAwayFromZero(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num === 0) return 0;
  const sign = num < 0 ? -1 : 1;
  const abs = Math.abs(num);
  // Snap 15-digit decimal precision to eliminate IEEE-754 .49999999999999 artifacts
  const snapped = Number(abs.toPrecision(15));
  const rounded = Math.floor(snapped + 0.5);
  return rounded === 0 ? 0 : sign * rounded;
}

/**
 * Convert shekels (number or numeric string) into integer agorot (half away from zero).
 */
export function toAgorot(shekels) {
  if (shekels === '' || shekels === null || shekels === undefined || typeof shekels === 'boolean') {
    return 0;
  }
  const num = Number(shekels);
  if (!Number.isFinite(num)) return 0;
  return roundHalfAwayFromZero(num * AGOROT_PER_SHEKEL);
}

/**
 * Convert integer agorot to an exact 2-decimal NIS number (never -0).
 */
export function fromAgorot(agorot) {
  const ag = roundHalfAwayFromZero(agorot);
  return ag === 0 ? 0 : ag / AGOROT_PER_SHEKEL;
}

/**
 * Format integer agorot as Hebrew ILS currency string (e.g. "₪1,234.56").
 * When `signed` is true, positive amounts are prefixed with "+".
 */
export function formatAgorot(agorot, { signed = false } = {}) {
  const ag = roundHalfAwayFromZero(agorot);
  const formatted = ilsFormatter.format(fromAgorot(ag));
  if (signed && ag > 0) {
    return `+${formatted}`;
  }
  return formatted;
}

/**
 * Sum integer agorot safely. Accepts varargs and/or arrays (flattened one level).
 */
export function sumAgorot(...values) {
  let total = 0;
  for (const item of values) {
    if (Array.isArray(item)) {
      for (const sub of item) {
        total += roundHalfAwayFromZero(sub);
      }
    } else {
      total += roundHalfAwayFromZero(item);
    }
  }
  return total === 0 ? 0 : total;
}

/**
 * Multiply integer agorot by a decimal rate, rounding per line half away from zero.
 */
export function mulRateAgorot(baseAgorot, rate) {
  const base = roundHalfAwayFromZero(baseAgorot);
  const r = Number(rate);
  if (base === 0 || !Number.isFinite(r) || r === 0) return 0;
  return roundHalfAwayFromZero(base * r);
}

/**
 * Multiply integer agorot by an exact rational fraction (numerator / denominator)
 * without intermediate floating rounding, rounding the final result half away from zero.
 */
export function mulFractionAgorot(baseAgorot, numerator, denominator) {
  const base = roundHalfAwayFromZero(baseAgorot);
  const num = Number(numerator);
  const den = Number(denominator);
  if (base === 0 || !Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num === 0) {
    return 0;
  }
  return roundHalfAwayFromZero((base * num) / den);
}

/* ==========================================================================
   Asia/Jerusalem Date & DST-Safe Calendar Helpers
   ========================================================================== */

/**
 * Return today's calendar date in Asia/Jerusalem as YYYY-MM-DD.
 */
export function todayYMDJerusalem(dateObj = new Date()) {
  return getLocalTodayYMD(dateObj);
}

/**
 * Return current month in Asia/Jerusalem as YYYY-MM.
 */
export function currentMonthJerusalem(dateObj = new Date()) {
  return todayYMDJerusalem(dateObj).slice(0, 7);
}

/**
 * Attribute a YYYY-MM-DD string, YYYY-MM string, or Date object to a YYYY-MM month key
 * in Asia/Jerusalem. Returns null for invalid inputs.
 */
export function getMonthKeyForDate(ymdOrDate) {
  if (typeof ymdOrDate === 'string') {
    const trimmed = ymdOrDate.trim();
    if (YM_RE.test(trimmed)) return trimmed;
    if (isValidYMDString(trimmed)) return trimmed.slice(0, 7);
    return null;
  }
  if (ymdOrDate instanceof Date && Number.isFinite(ymdOrDate.getTime())) {
    return getLocalTodayYMD(ymdOrDate).slice(0, 7);
  }
  return null;
}

/**
 * DST-safe UTC calendar math: add integer days to a YYYY-MM-DD string.
 */
export function addDaysYMD(ymd, deltaDays) {
  if (!isValidYMDString(String(ymd || ''))) return null;
  const delta = Math.trunc(Number(deltaDays || 0));
  if (!Number.isFinite(delta)) return null;
  const [y, m, d] = String(ymd).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * DST-safe integer day difference (ymdB - ymdA). Returns null for invalid dates.
 */
export function diffDaysYMD(ymdA, ymdB) {
  if (!isValidYMDString(String(ymdA || '')) || !isValidYMDString(String(ymdB || ''))) return null;
  const [ay, am, ad] = String(ymdA).split('-').map(Number);
  const [by, bm, bd] = String(ymdB).split('-').map(Number);
  const aUtc = Date.UTC(ay, am - 1, ad);
  const bUtc = Date.UTC(by, bm - 1, bd);
  return Math.round((bUtc - aUtc) / 86400000);
}

/**
 * Compute real elapsed duration in integer minutes for a shift on `ymd` from `startTime`
 * to `endTime` (HH:MM), handling midnight crossings and Israel DST transitions
 * (+60m fall-back, -60m spring-forward). Returns null on invalid input.
 */
export function getShiftDurationMinutes(ymd, startTime, endTime) {
  const dateStr = String(ymd || '').trim();
  const sStr = String(startTime || '').trim();
  const eStr = String(endTime || '').trim();
  if (!isValidYMDString(dateStr) || !HHMM_RE.test(sStr) || !HHMM_RE.test(eStr)) {
    return null;
  }
  const [sh, sm] = sStr.split(':').map(Number);
  const [eh, em] = eStr.split(':').map(Number);
  const startMin = sh * 60 + sm;
  let endMin = eh * 60 + em;
  if (endMin <= startMin) {
    endMin += 1440;
  }
  const wallMinutes = endMin - startMin;
  const dstDelta = getIsraelDstDeltaMinutes(dateStr, startMin, endMin);
  return Math.max(0, wallMinutes + dstDelta);
}
