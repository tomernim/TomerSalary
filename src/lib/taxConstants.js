/**
 * Per-tax-year Israeli payroll & tax constants registry (pure ESM).
 *
 * MONETARY REPRESENTATION
 * -----------------------
 * Canonical monetary values are stored in integer agorot (`*Agorot` fields, 1 NIS = 100 agorot).
 * Companion shekel fields are derived via `fromAgorot(...)` for readability and compatibility.
 *
 * PROVENANCE
 * ----------
 * Only values verified by the project lead on 2026-12-30 are encoded here:
 * - 2026: Verified income tax brackets (after March 2026 widening, retroactive to 2026-01-01),
 *   credit point ₪242/mo, BTL reduced ceiling ₪7,703, max ceiling ₪51,910, NI 1.04%/7%,
 *   Health 3.23%/5.17%, min wage from 2026-04-01 ₪6,443.85/mo (₪35.40/h on 182h),
 *   havraa private ₪451.50/day.
 * - 2025: Verified brackets BEFORE widening (20%≤16,150, 31%≤22,440), credit point ₪242/mo,
 *   BTL reduced ceiling ₪7,522, max ceiling ₪50,695, NI 1.04%/7%, Health 3.23%/5.17%.
 *   Non-tax fields not independently verified for 2025 reuse 2026 values and are listed
 *   under `provisionalFields`.
 * - 2027: Marked `provisional: true` — brackets & credit point are frozen by law, while
 *   BTL ceilings and minimum wage are NOT yet verified against official sources, so 2026
 *   values are reused with a visible Hebrew warning in the UI.
 */
import { currentMonthJerusalem, fromAgorot, todayYMDJerusalem } from './money.js';

export const PROVISIONAL_2027_WARNING =
  'קבועי 2027 טרם אומתו מול מקורות רשמיים — מוצגים ערכי 2026';

export const SUPPORTED_TAX_YEARS = Object.freeze([2025, 2026, 2027]);

const TAX_SOURCE_URL = 'https://www.gov.il/he/departments/israel_tax_authority';
const BTL_SOURCE_URL = 'https://www.btl.gov.il/Insurance/Rates/Pages/default.aspx';

function makeBracket(upToAgorot, rate) {
  return Object.freeze({
    upToAgorot,
    upTo: upToAgorot === Infinity ? Infinity : fromAgorot(upToAgorot),
    rate,
  });
}

const SHARED_NI_RATES = Object.freeze({ reduced: 0.0104, full: 0.07 });
const SHARED_HEALTH_RATES = Object.freeze({ reduced: 0.0323, full: 0.0517 });
const SHARED_PENSION_CREDIT = Object.freeze({
  rate: 0.35,
  capAgorot: 970000,
  cap: fromAgorot(970000),
  maxPct: 0.07,
});
const SHARED_MIN_WAGE_2026 = Object.freeze({
  monthlyAgorot: 644385,
  hourlyAgorot: 3540,
  monthly: fromAgorot(644385),
  hourly: fromAgorot(3540),
  hoursBase: 182,
  effectiveFrom: '2026-04-01',
});

const BRACKETS_2025 = Object.freeze([
  makeBracket(701000, 0.10),
  makeBracket(1006000, 0.14),
  makeBracket(1615000, 0.20),
  makeBracket(2244000, 0.31),
  makeBracket(4669000, 0.35),
  makeBracket(6013000, 0.47),
  makeBracket(Infinity, 0.50), // Includes 3% earned-income surtax (מס יסף)
]);

const BRACKETS_2026 = Object.freeze([
  makeBracket(701000, 0.10),
  makeBracket(1006000, 0.14),
  makeBracket(1900000, 0.20),
  makeBracket(2510000, 0.31),
  makeBracket(4669000, 0.35),
  makeBracket(6013000, 0.47),
  makeBracket(Infinity, 0.50), // Includes 3% earned-income surtax (מס יסף)
]);

export const TAX_CONSTANTS_BY_YEAR = Object.freeze({
  2025: Object.freeze({
    year: 2025,
    effectiveFrom: '2025-01-01',
    sourceUrl: TAX_SOURCE_URL,
    btlSourceUrl: BTL_SOURCE_URL,
    sourceLabel: 'רשות המסים (לוח ניכויים) וביטוח לאומי',
    verifiedOn: '2026-12-30',
    provisional: false,
    note: 'לפני ריווח המדרגות',
    brackets: BRACKETS_2025,
    creditPointMonthlyAgorot: 24200,
    creditPointAnnualAgorot: 290400,
    creditPointMonthly: fromAgorot(24200),
    creditPointAnnual: fromAgorot(290400),
    niReducedCeilingAgorot: 752200,
    niReducedCeiling: fromAgorot(752200),
    niCeilingAgorot: 5069500,
    niCeiling: fromAgorot(5069500),
    niRates: SHARED_NI_RATES,
    healthRates: SHARED_HEALTH_RATES,
    pensionCredit: SHARED_PENSION_CREDIT,
    khExemptCapAgorot: 1571200,
    khExemptCap: fromAgorot(1571200),
    khExemptEmployerRate: 0.075,
    minWage: Object.freeze({
      ...SHARED_MIN_WAGE_2026,
      provisional: true,
    }),
    havraaPrivateDailyAgorot: 45150,
    havraaPrivateDaily: fromAgorot(45150),
    travelDailyCapAgorot: 2260,
    travelDailyCap: fromAgorot(2260),
    provisionalFields: Object.freeze(['minWage', 'havraaPrivateDaily', 'travelDailyCap']),
  }),
  2026: Object.freeze({
    year: 2026,
    effectiveFrom: '2026-01-01',
    sourceUrl: TAX_SOURCE_URL,
    btlSourceUrl: BTL_SOURCE_URL,
    sourceLabel: 'רשות המסים וביטוח לאומי',
    verifiedOn: '2026-12-30',
    provisional: false,
    note: 'לאחר ריווח מדרגות 20% ו-31% רטרואקטיבית מ-01.01.2026',
    brackets: BRACKETS_2026,
    creditPointMonthlyAgorot: 24200,
    creditPointAnnualAgorot: 290400,
    creditPointMonthly: fromAgorot(24200),
    creditPointAnnual: fromAgorot(290400),
    niReducedCeilingAgorot: 770300,
    niReducedCeiling: fromAgorot(770300),
    niCeilingAgorot: 5191000,
    niCeiling: fromAgorot(5191000),
    niRates: SHARED_NI_RATES,
    healthRates: SHARED_HEALTH_RATES,
    pensionCredit: SHARED_PENSION_CREDIT,
    khExemptCapAgorot: 1571200,
    khExemptCap: fromAgorot(1571200),
    khExemptEmployerRate: 0.075,
    minWage: SHARED_MIN_WAGE_2026,
    havraaPrivateDailyAgorot: 45150,
    havraaPrivateDaily: fromAgorot(45150),
    travelDailyCapAgorot: 2260,
    travelDailyCap: fromAgorot(2260),
    provisionalFields: Object.freeze([]),
  }),
  2027: Object.freeze({
    year: 2027,
    effectiveFrom: '2027-01-01',
    sourceUrl: TAX_SOURCE_URL,
    btlSourceUrl: BTL_SOURCE_URL,
    sourceLabel: 'רשות המסים וביטוח לאומי (ערכי 2026)',
    verifiedOn: '2026-12-30',
    provisional: true,
    provisionalWarning: PROVISIONAL_2027_WARNING,
    note: 'מדרגות מס ונקודת זיכוי מוקפאות בחוק; תקרות ב״ל ושכר מינימום ממתינים לאימות',
    brackets: BRACKETS_2026,
    creditPointMonthlyAgorot: 24200,
    creditPointAnnualAgorot: 290400,
    creditPointMonthly: fromAgorot(24200),
    creditPointAnnual: fromAgorot(290400),
    niReducedCeilingAgorot: 770300,
    niReducedCeiling: fromAgorot(770300),
    niCeilingAgorot: 5191000,
    niCeiling: fromAgorot(5191000),
    niRates: SHARED_NI_RATES,
    healthRates: SHARED_HEALTH_RATES,
    pensionCredit: SHARED_PENSION_CREDIT,
    khExemptCapAgorot: 1571200,
    khExemptCap: fromAgorot(1571200),
    khExemptEmployerRate: 0.075,
    minWage: Object.freeze({
      ...SHARED_MIN_WAGE_2026,
      provisional: true,
    }),
    havraaPrivateDailyAgorot: 45150,
    havraaPrivateDaily: fromAgorot(45150),
    travelDailyCapAgorot: 2260,
    travelDailyCap: fromAgorot(2260),
    provisionalFields: Object.freeze([
      'niReducedCeiling',
      'niCeiling',
      'minWage',
      'havraaPrivateDaily',
      'travelDailyCap',
    ]),
  }),
});

export const ANNUAL_CONSTANTS_CHECKLIST = Object.freeze([
  Object.freeze({
    id: 'tax_booklet',
    period: 'דצמבר–ינואר',
    title: 'חוברת ניכויים של רשות המסים',
    detail: 'אימות מדרגות מס הכנסה, שווי נקודת זיכוי, תקרת פנסיה סעיף 45א ותקרת קרן השתלמות פטורה.',
    url: TAX_SOURCE_URL,
  }),
  Object.freeze({
    id: 'btl_rates',
    period: 'ינואר',
    title: 'דף שיעורים ותקרות ביטוח לאומי',
    detail: 'עדכון תקרת השכר המופחתת, תקרת ההכנסה המקסימלית, ושיעורי ביטוח לאומי ומס בריאות לעובד.',
    url: BTL_SOURCE_URL,
  }),
  Object.freeze({
    id: 'min_wage_april',
    period: 'אפריל',
    title: 'עדכון שכר מינימום כללי ופעימות אבטחה',
    detail: 'עדכון שכר מינימום חודשי/שעתי (בסיס 182 ש׳) ודרגות צו ההרחבה בענף השמירה והאבטחה.',
    url: 'https://www.gov.il/he/departments/topics/extension_orders',
  }),
  Object.freeze({
    id: 'havraa_orders',
    period: 'יולי–אוגוסט',
    title: 'דמי הבראה, נסיעות וצווי הרחבה',
    detail: 'בדיקת עדכוני יום הבראה (פרטי ואבטחה), תקרת נסיעות יומית ותיקונים רטרואקטיביים.',
    url: 'https://www.gov.il/he/departments/topics/extension_orders',
  }),
  Object.freeze({
    id: 'golden_fixtures',
    period: 'לאחר כל עדכון',
    title: 'עדכון verifiedOn ובדיקות Golden Fixtures',
    detail: 'עדכון תאריך verifiedOn וקובצי tests/fixtures/golden-payslip.*.json והרצת npm test לפני פריסה.',
    url: null,
  }),
]);

const VERIFIED_YEARS = Object.freeze(
  SUPPORTED_TAX_YEARS.filter((y) => !TAX_CONSTANTS_BY_YEAR[y].provisional).sort((a, b) => a - b),
);

/**
 * Retrieve constants for a given tax year.
 * Returns exact entry with `fallback: false` when present, otherwise returns the
 * nearest earlier verified year (or earliest verified year if before 2025) with `fallback: true`.
 */
export function getConstantsForYear(year) {
  const fallbackCurrentYear = Number(todayYMDJerusalem().slice(0, 4));
  const parsed =
    year === null || year === undefined || year === '' ? fallbackCurrentYear : Number(year);
  const requestedYear = Number.isFinite(parsed) ? Math.trunc(parsed) : fallbackCurrentYear;

  const exact = TAX_CONSTANTS_BY_YEAR[requestedYear];
  if (exact) {
    return {
      ...exact,
      requestedYear,
      fallback: false,
    };
  }

  let chosenYear = VERIFIED_YEARS[0];
  for (const vy of VERIFIED_YEARS) {
    if (vy <= requestedYear) chosenYear = vy;
  }

  return {
    ...TAX_CONSTANTS_BY_YEAR[chosenYear],
    requestedYear,
    fallback: true,
  };
}

/**
 * Retrieve constants for a given month (`'YYYY-MM'`, `'YYYY-MM-DD'`, or `{ year, month }`).
 * Defaults to the current Asia/Jerusalem month.
 */
export function getConstantsForMonth(yyyyMm = null) {
  let monthKey = null;
  let year = null;

  if (typeof yyyyMm === 'string') {
    const trimmed = yyyyMm.trim();
    const m = trimmed.match(/^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/);
    if (m) {
      year = Number(m[1]);
      monthKey = `${m[1]}-${m[2]}`;
    }
  } else if (yyyyMm && typeof yyyyMm === 'object') {
    const y = Number(yyyyMm.year);
    const mo = Number(yyyyMm.month);
    if (Number.isInteger(y) && Number.isInteger(mo) && mo >= 1 && mo <= 12) {
      year = y;
      monthKey = `${y}-${String(mo).padStart(2, '0')}`;
    }
  }

  if (!monthKey) {
    monthKey = currentMonthJerusalem();
    year = Number(monthKey.slice(0, 4));
  }

  return {
    ...getConstantsForYear(year),
    monthKey,
  };
}

/**
 * Convenience resolver accepting a constants object, a `'YYYY-MM'` / `'YYYY-MM-DD'` string,
 * a numeric year, or null/undefined (defaults to current Asia/Jerusalem month).
 */
export function resolveTaxConstants(input = null) {
  if (input && typeof input === 'object' && Array.isArray(input.brackets)) {
    return input;
  }
  if (typeof input === 'string') {
    return getConstantsForMonth(input);
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    return getConstantsForYear(input);
  }
  return getConstantsForMonth(currentMonthJerusalem());
}
