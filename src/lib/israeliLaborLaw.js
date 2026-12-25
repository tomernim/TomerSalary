/**
 * Israeli Labor Law & Security Sector Salary Engine (2026–2027)
 *
 * Implements:
 * - חוק שעות עבודה ומנוחה, התשי"א-1951 (כולל סעיף 2: ערב מנוחה/ערב חג עד 7 שעות, ערב יום כיפור 6 שעות, סעיף 22: רצף לילות)
 * - צו ההרחבה לקיצור שבוע העבודה ל-42 שעות (182 שעות חודשיות) + שבוע עבודה 40 שעות במגזר הציבורי (173.33 שעות)
 * - שכר מינימום כללי בישראל (מ-01.04.2026: 6,443.85 ₪ לחודש / 35.40 ₪ לשעה)
 * - צווי ההרחבה בענף השמירה והאבטחה (2014 + 2022 + עדכוני שכר מרץ 2026 ופעימות ינואר/אפריל 2027):
 *   * שכר מינימום ענפי מדורג לפי דרגת הכשרה (39.11–56.64 ₪ ב-2026; 39.53–56.64 ₪ מ-01.01.2027)
 *   * חלון מנוחה שבועית קבוע של 36 שעות (שישי 16:00 עד ראשון 04:00, סעיף 9 בצו 2022)
 *   * היתר שעות נוספות שגרתי לאבטחה (עד 4 ש"נ ביום רגיל, 5 בערב מנוחה, 37 בשבוע, 74 ב-4 שבועות רצופים)
 *   * דמי הבראה חודשיים (511.60 ₪/יום, 7–13 ימים לפי ותק) הכלולים בבסיס פנסיה וקרן השתלמות
 *   * פנסיה מוגדלת (7% עובד / 7.5% מעסיק / 8.33% פיצויים ביסוד + 6% בנוספות/שבת + 5% בנסיעות)
 *   * קרן השתלמות חובה (2.5% עובד / 7.5% מעסיק על בסיס שכר מינימום כללי 35.40 ₪ + הבראה)
 * - משמרת לילה (לפחות שעתיים בין 22:00 ל-06:00 => תקן יום עבודה 7 שעות)
 * - גמול שעות נוספות יומי ושבועי (125% שעתיים ראשונות, 150% מהשעה השלישית)
 * - גמול מנוחה שבועית ו-9 ימי החג הממלכתיים בישראל בשיטה המצטברת (150%, 175%, 200%)
 * - חוק 8 שעות מנוחה בין משמרות
 * - אומדן שכר נטו לשנות המס 2026–2027 (מס הכנסה, נקודות זיכוי, ביטוח לאומי, מס בריאות, פנסיה וקה"ש)
 */

import {
  getIsraeliHolidayInfo,
  isMinuteInStatutoryHoliday,
} from './israeliHolidays.js';
import {
  getEffectiveShabbatTimesForDate,
} from './israeliZmanim.js';
import {
  DEFAULT_TAX_SETTINGS,
  calculateIsraeliNetSalary,
} from './israeliNetSalary.js';
import {
  DEFAULT_PREFERRED_WORK_SETTINGS,
  addMonthsYMD,
} from './preferredWorkGrant.js';

export const ISRAEL_LABOR_LAW_2026 = {
  MIN_WAGE_HOURLY: 35.4,
  MIN_WAGE_MONTHLY: 6443.85,
  MIN_WAGE_DAILY_5DAY: 297.41,
  MIN_WAGE_DAILY_6DAY: 257.75,
  FULL_TIME_MONTHLY_HOURS: 182,
  PUBLIC_MONTHLY_HOURS: 173.33,
  WEEKLY_CAP_HOURS: 42,
  WEEKLY_CAP_MIN: 42 * 60,
  PUBLIC_WEEKLY_CAP_HOURS: 40,
  PUBLIC_WEEKLY_CAP_MIN: 40 * 60,
  DAILY_5DAY_REGULAR_MIN: Math.round(8.6 * 60),   // 516 min (8h 36m)
  DAILY_5DAY_SHORTENED_MIN: Math.round(7.6 * 60), // 456 min (7h 36m)
  DAILY_5DAY_9H_MIN: 9 * 60,                      // 540 min (9h/day, 42h/week — Ghanem ruling & 9h shift contracts)
  DAILY_40H_REGULAR_MIN: 8 * 60,                  // 480 min (public sector 40h/week)
  DAILY_6DAY_REGULAR_MIN: 8 * 60,                 // 480 min
  DAILY_6DAY_EVE_MIN: 7 * 60,                     // 420 min
  DAILY_REST_EVE_MIN: 7 * 60,                     // 420 min (Section 2: Friday / rest-day eve cap)
  DAILY_EREV_YOM_KIPPUR_MIN: 6 * 60,              // 360 min (5-day week statutory Erev Yom Kippur)
  DAILY_NIGHT_SHIFT_MIN: 7 * 60,                  // 420 min
  NIGHT_START_MIN: 22 * 60,                       // 22:00
  NIGHT_END_MIN: 6 * 60,                          // 06:00
  NIGHT_QUALIFY_MIN: 120,                         // 2 hours inside 22:00-06:00
  OT_TIER1_LIMIT_MIN: 120,                        // 2 hours at +25%
  MIN_REST_BETWEEN_SHIFTS_MIN: 8 * 60,            // 8 hours
  MAX_DAILY_HOURS_LEGAL: 12,
  MAX_WEEKLY_OT_LEGAL: 16,
  MAX_NIGHT_WEEK_HOURS: 58,
  HAVRAA_PRIVATE_DAILY_2026: 451.5,               // Updated Aug 2026 (private sector)
  TRAVEL_DAILY_CAP_2026: 22.6,
};

export const SECURITY_SECTOR_LAW_2026 = {
  // 36-hour fixed weekly rest window (Section 9, 2022 Extension Order, effective 01.09.2022)
  // Saturday rest: Friday 16:00 -> Sunday 04:00 (shifted ±1 day for Friday/Sunday rest)
  WEEKEND_START_MIN: 16 * 60,      // 16:00 on eve day (Friday)
  WEEKEND_END_MIN: 4 * 60,         // 04:00 on day after rest day (Sunday)
  WEEKEND_DURATION_HOURS: 36,
  // Routine Security Overtime Permit (היתר כללי לעבודה בשעות נוספות בענף השמירה)
  MAX_DAILY_OT_REGULAR: 4,         // Up to 4 OT hours/day (12.6h on 8.6h day)
  MAX_DAILY_OT_EVE: 5,             // Up to 5 OT hours on rest-day eve (12h on 7h day)
  MAX_WEEKLY_OT_ROUTINE: 37,       // Up to 37 OT hours per week
  MAX_4WEEK_OT_ROUTINE: 74,        // Up to 74 OT hours in any 4 consecutive weeks
  // Monthly Convalescence Pay (דמי הבראה — Section 11, 2014 Extension Order)
  HAVRAA_DAILY_RATE: 511.6,
  HAVRAA_SENIORITY_TIERS: [
    { id: '1_3', minYear: 1, maxYear: 3, sampleYear: 1, days: 7, label: 'שנים 1–3 (7 ימים · 298.43 ₪/חודש)' },
    { id: '4_10', minYear: 4, maxYear: 10, sampleYear: 4, days: 9, label: 'שנים 4–10 (9 ימים · 383.70 ₪/חודש)' },
    { id: '11_15', minYear: 11, maxYear: 15, sampleYear: 11, days: 10, label: 'שנים 11–15 (10 ימים · 426.33 ₪/חודש)' },
    { id: '16_19', minYear: 16, maxYear: 19, sampleYear: 16, days: 11, label: 'שנים 16–19 (11 ימים · 468.97 ₪/חודש)' },
    { id: '20_24', minYear: 20, maxYear: 24, sampleYear: 20, days: 12, label: 'שנים 20–24 (12 ימים · 511.60 ₪/חודש)' },
    { id: '25_plus', minYear: 25, maxYear: Infinity, sampleYear: 25, days: 13, label: 'שנה 25+ (13 ימים · 554.23 ₪/חודש)' },
  ],
  // Cash holiday gift (Section 13 — Rosh Hashanah & Pesach; cash only, no vouchers)
  HOLIDAY_GIFT_CASH_PER_HOLIDAY: 300,
  // Enhanced annual vacation days (Section 15, 2014 Extension Order + Annual Leave Law)
  VACATION_DAYS_BY_YEAR: [
    { years: '1–4', days: 12 },
    { years: '5', days: 13 },
    { years: '6', days: 18 },
    { years: '7–8', days: 19 },
    { years: '9+', days: 23 },
  ],
};

/**
 * Security & Guarding sector statutory minimum wage tiers (March 2026 Circular + Jan/Apr 2027 steps).
 * Base general minimum wage from 01.04.2026: 6,443.85 ₪/mo (35.40 ₪/h).
 */
export const SECURITY_ROLES = [
  {
    id: 'guard',
    name: 'עובד שמירה / מאבטח רגיל',
    shortName: 'שומר / מאבטח רגיל',
    supplementLabel2026: '+675 ₪ מעל מינימום',
    supplementLabel2027: '+750 ₪ (01/27) · +800 ₪ (04/27)',
    add2026: 675,
    add2027Jan: 750,
    add2027Apr: 800,
    pctAboveGeneral: 0,
  },
  {
    id: 'supervisor',
    name: 'אחראי שמירה / אחמ"ש',
    shortName: 'אחראי שמירה (אחמ"ש)',
    supplementLabel2026: '+683 ₪ מעל מינימום',
    supplementLabel2027: '+850 ₪ (01/27) · +900 ₪ (04/27)',
    add2026: 683,
    add2027Jan: 850,
    add2027Apr: 900,
    pctAboveGeneral: 0,
  },
  {
    id: 'inspector_4d',
    name: 'בודק ביטחוני (הכשרה 4 ימים)',
    shortName: 'בודק ביטחוני 4 ימים',
    supplementLabel2026: '+683 ₪ / +10% (הגבוה)',
    supplementLabel2027: 'רצפת שומר +750 / +800 ₪',
    add2026: 683,
    add2027Jan: 750,
    add2027Apr: 800,
    pctAboveGeneral: 0.10,
  },
  {
    id: 'basic_6d',
    name: 'מאבטח בסיס / בודק אירועים (6 ימים)',
    shortName: 'מאבטח בסיס (6 ימים)',
    supplementLabel2026: '+15% מעל מינימום',
    supplementLabel2027: '+15% מעל מינימום',
    add2026: 675,
    add2027Jan: 750,
    add2027Apr: 800,
    pctAboveGeneral: 0.15,
  },
  {
    id: 'advanced_b_8d',
    name: 'מאבטח מתקדם ב׳ (הכשרה 8 ימים)',
    shortName: 'מתקדם ב׳ (8 ימים)',
    supplementLabel2026: '+30% מעל מינימום',
    supplementLabel2027: '+30% מעל מינימום',
    add2026: 675,
    add2027Jan: 750,
    add2027Apr: 800,
    pctAboveGeneral: 0.30,
  },
  {
    id: 'advanced_a_15d',
    name: 'מאבטח מתקדם א׳ (הכשרה 15 ימים)',
    shortName: 'מתקדם א׳ (15 ימים)',
    supplementLabel2026: '+40% מעל מינימום',
    supplementLabel2027: '+40% מעל מינימום',
    add2026: 675,
    add2027Jan: 750,
    add2027Apr: 800,
    pctAboveGeneral: 0.40,
  },
  {
    id: 'senior_20d',
    name: 'מאבטח עוטף ירושלים (20 ימים) / בכיר ב׳ (24 ימים)',
    shortName: 'מאבטח בכיר / עוטף (20–24 ימים)',
    supplementLabel2026: '+60% מעל מינימום',
    supplementLabel2027: '+60% מעל מינימום',
    add2026: 675,
    add2027Jan: 750,
    add2027Apr: 800,
    pctAboveGeneral: 0.60,
  },
];

export const SECURITY_SECTOR_PRESET = {
  employmentSector: 'security',
  workweekType: '5_days_9h',
  monthlyHoursDivisor: 182,
  defaultBreakMinutes: 0,
  breakPaid: true,
  autoBreakOver6h: false,
  pensionEmployeePct: 7.0,
  pensionEmployerPct: 7.5,
  severancePct: 8.33,
  enableKerenHishtalmut: true,
  khEmployeePct: 2.5,
  khEmployerPct: 7.5,
  khCapToExempt: false,
  securityKhBaseMode: 'actual_base',
  securityWeekend36h: true,
  securityIncludeHavraa: true,
};

/**
 * One-click preset matching the signed Security Guard Employment Contract
 * (5-day 42h workweek, 9h standard shifts with daily OT from hour 10 + weekly OT > 42h,
 * min 5 shifts/week, payday 9th, Section 14 pension 7%/7.5%/8.33% retro after 1m,
 * KH 2.5%/7.5% on actual base+havraa uncapped retro after 2m, start date 27.12.2026).
 * Does not overwrite custom hourlyRate.
 */
export const SECURITY_CONTRACT_PRESET = {
  ...SECURITY_SECTOR_PRESET,
  securityRole: 'guard',
  enablePension: true,
  securitySeniorityYears: 1,
  employmentStartDate: '2026-12-27',
  salaryPayDay: 9,
  minWeeklyShifts: 5,
};

export const GENERAL_SECTOR_PRESET = {
  employmentSector: 'general',
  workweekType: '5_days',
  monthlyHoursDivisor: 182,
  defaultBreakMinutes: 0,
  breakPaid: false,
  pensionEmployeePct: 6.0,
  pensionEmployerPct: 6.5,
  severancePct: 6.0,
  enableKerenHishtalmut: false,
  khEmployeePct: 2.5,
  khEmployerPct: 7.5,
  securityIncludeHavraa: false,
};

export const DEFAULT_SETTINGS = {
  employmentSector: 'security',  // 'security' (ענף השמירה והאבטחה — ברירת מחדל) | 'general' (עובד כללי במשק)
  securityRole: 'guard',         // Role/training tier from SECURITY_ROLES
  securityWeekend36h: true,      // Fixed 36h weekly rest: Fri 16:00 -> Sun 04:00 (Section 9, 2022 Order)
  securityIncludeHavraa: true,   // Monthly pro-rata convalescence pay (511.60 ₪/day, 1/12 per month, Clause 36)
  securitySeniorityYears: 1,     // Years of seniority for security havraa (1..25+)
  employmentStartDate: '2026-12-27', // Contract start date (for 1m pension & 2m KH retro tracking, Clauses 18 & 24)
  salaryPayDay: 9,               // Monthly payday deadline (9th of each month, Clause 15)
  minWeeklyShifts: 5,            // Minimum shifts per week under contract (Clause 26)
  useCompanyShuttle: false,      // Company-organized shuttles waive daily travel pay (Clause 17)
  globalOvertimePay: 0,          // Optional written monthly global overtime compensation (Clause 26)
  isManualLabor: false,          // General sector break rule: manual labor (>6h) vs non-manual (>9h/8h/7h)
  wageType: 'hourly',            // 'hourly' | 'monthly'
  hourlyRate: 45.0,              // Base hourly wage in NIS
  monthlySalary: 8190.0,         // Base monthly gross salary in NIS
  monthlyHoursDivisor: 182,      // 182 (42h/week private), 186 (legacy), 173.33 (public 40h)
  workweekType: '5_days_9h',     // '5_days_9h' | '5_days' | '5_days_40h' | '6_days'
  shortenedDay: 4,               // 0=Sun .. 4=Thu (default Thursday; used in '5_days' 8.6/7.6 mode)
  restDay: 'saturday',           // 'saturday' | 'friday' | 'sunday'
  shabbatTimeMode: 'auto',       // 'auto' (dynamic by city & date) | 'manual' (fixed shabbatStart/shabbatEnd)
  city: 'tel_aviv',              // Israeli city ID for dynamic candle lighting & nightfall
  shabbatStart: '17:00',         // Manual fallback rest/holiday entry time on eve day
  shabbatEnd: '20:00',           // Manual fallback rest/holiday exit time on rest/holiday day
  holidayEveHours: 7,            // 7 or 8 hours on holiday eve (5-day week)
  autoDetectHolidays: true,      // Automatically detect Israel's 9 statutory holidays & eves
  defaultBreakMinutes: 0,        // Default break minutes
  breakPaid: true,               // In security sector, post breaks must be paid (false in general preset)
  autoBreakOver6h: false,        // Auto-deduct break for shifts > 6h if breakMinutes not set
  autoBreakMinutes: 30,          // Minutes for auto-break
  travelDaily: 22.6,             // Daily travel allowance (NIS per unique workday)
  travelMonthlyCap: 0,           // Optional monthly travel cap (0 = no cap)
  nightBonusPercent: 0,          // Optional contractual night shift bonus % (statutory is 0%)
  enforce8hRestRule: true,       // Treat <8h rest between shifts as continuation for OT
  themePalette: 'mediterranean', // M3 Expressive seed palette
  colorScheme: 'light',          // 'light' | 'dark'
  ...DEFAULT_TAX_SETTINGS,
  ...DEFAULT_PREFERRED_WORK_SETTINGS,
};

export const HEBREW_DAYS_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
export const HEBREW_DAYS_FULL = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export const HEBREW_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
];

/**
 * Merge user settings with sector-appropriate defaults so callers specifying
 * { employmentSector: 'general' } receive general pension/KH/break defaults unless overridden.
 */
function coerceFiniteNumber(val, fallback) {
  if (val === '' || val === null || val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeSettings(userSettings = {}) {
  const safeInput = userSettings && typeof userSettings === 'object' ? userSettings : {};
  const sector = safeInput.employmentSector === 'general' ? 'general' : DEFAULT_SETTINGS.employmentSector;
  const sectorBase =
    sector === 'general'
      ? { ...DEFAULT_SETTINGS, ...GENERAL_SECTOR_PRESET }
      : { ...DEFAULT_SETTINGS, ...SECURITY_SECTOR_PRESET };
  const merged = { ...sectorBase, ...safeInput, employmentSector: sector };

  // Enforce strict numeric types so untrusted storage/Firestore data cannot inject strings into calculations or DOM
  const numericKeys = [
    'securitySeniorityYears',
    'salaryPayDay',
    'minWeeklyShifts',
    'globalOvertimePay',
    'hourlyRate',
    'monthlySalary',
    'monthlyHoursDivisor',
    'shortenedDay',
    'holidayEveHours',
    'defaultBreakMinutes',
    'autoBreakMinutes',
    'travelDaily',
    'travelMonthlyCap',
    'nightBonusPercent',
    'creditPoints',
    'pensionEmployeePct',
    'pensionEmployerPct',
    'severancePct',
    'khEmployeePct',
    'khEmployerPct',
    'preferredMiluimDays',
    'preferredUnemploymentDays',
    'preferredPriorDays',
    'preferredPriorMonths',
  ];
  for (const key of numericKeys) {
    merged[key] = coerceFiniteNumber(merged[key], sectorBase[key]);
  }

  return merged;
}

/**
 * Return active weekly & monthly full-time workweek parameters (42h/182h vs public 40h/173.33h).
 */
export function getWorkweekConfig(settings = {}) {
  const isPublic40h = settings.workweekType === '5_days_40h';
  if (isPublic40h) {
    return {
      isPublic40h: true,
      weeklyCapHours: ISRAEL_LABOR_LAW_2026.PUBLIC_WEEKLY_CAP_HOURS,
      weeklyCapMin: ISRAEL_LABOR_LAW_2026.PUBLIC_WEEKLY_CAP_MIN,
      monthlyHours: ISRAEL_LABOR_LAW_2026.PUBLIC_MONTHLY_HOURS,
      label: '40 שעות/שבוע (מגזר ציבורי)',
    };
  }
  return {
    isPublic40h: false,
    weeklyCapHours: ISRAEL_LABOR_LAW_2026.WEEKLY_CAP_HOURS,
    weeklyCapMin: ISRAEL_LABOR_LAW_2026.WEEKLY_CAP_MIN,
    monthlyHours: ISRAEL_LABOR_LAW_2026.FULL_TIME_MONTHLY_HOURS,
    label:
      settings.workweekType === '6_days'
        ? '42 שעות/שבוע (6 ימים)'
        : settings.workweekType === '5_days_9h'
          ? '42 שעות/שבוע (5 ימים · תקן 9ש׳/יום)'
          : '42 שעות/שבוע (5 ימים · 8.6/7.6ש׳)',
  };
}

/**
 * Compute statutory Security Sector minimum wage for a given role and date (2026 vs Jan/Apr 2027).
 */
export function getSecurityMinimumWage(roleId = 'guard', referenceYmd = '2026-12-01') {
  const role = SECURITY_ROLES.find((r) => r.id === roleId) || SECURITY_ROLES[0];
  const ymd = String(referenceYmd || '2026-12-01');
  const baseMonthly = ISRAEL_LABOR_LAW_2026.MIN_WAGE_MONTHLY;
  const baseHourly = ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY;

  let fixedAdd;
  let periodId;
  let periodLabel;
  let pendingApril2027GeneralUpdate = false;

  if (ymd >= '2027-04-01') {
    fixedAdd = role.add2027Apr;
    periodId = '2027_apr';
    periodLabel = 'החל מ-01.04.2027 (לפני עדכון מינימום כללי)';
    pendingApril2027GeneralUpdate = true;
  } else if (ymd >= '2027-01-01') {
    fixedAdd = role.add2027Jan;
    periodId = '2027_jan';
    periodLabel = 'החל מ-01.01.2027';
  } else {
    fixedAdd = role.add2026;
    periodId = '2026_apr';
    periodLabel = 'אפריל–דצמבר 2026';
  }

  const fixedMonthly = round2(baseMonthly + fixedAdd);
  const pctMonthly = role.pctAboveGeneral > 0 ? round2(baseMonthly * (1 + role.pctAboveGeneral)) : 0;

  let monthly;
  let hourly;
  if (pctMonthly > fixedMonthly) {
    monthly = pctMonthly;
    hourly = round2(baseHourly * (1 + role.pctAboveGeneral));
  } else {
    monthly = fixedMonthly;
    hourly = round2(fixedMonthly / ISRAEL_LABOR_LAW_2026.FULL_TIME_MONTHLY_HOURS);
  }

  return {
    roleId: role.id,
    roleName: role.name,
    roleShortName: role.shortName,
    monthly,
    hourly,
    periodId,
    periodLabel,
    pendingApril2027GeneralUpdate,
  };
}

/**
 * Return active statutory minimum wage (hourly & monthly) for current settings and reference date.
 */
export function getMinimumWageForSettings(userSettings = {}, referenceYmd = '2026-12-01') {
  const s = normalizeSettings(userSettings);
  if (s.employmentSector === 'security') {
    const sec = getSecurityMinimumWage(s.securityRole || 'guard', referenceYmd);
    return {
      sector: 'security',
      hourly: sec.hourly,
      monthly: sec.monthly,
      label: `מינימום אבטחה — ${sec.roleShortName}`,
      periodLabel: sec.periodLabel,
      roleName: sec.roleName,
      roleId: sec.roleId,
      pendingApril2027GeneralUpdate: sec.pendingApril2027GeneralUpdate,
    };
  }
  return {
    sector: 'general',
    hourly: ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY,
    monthly: ISRAEL_LABOR_LAW_2026.MIN_WAGE_MONTHLY,
    label: 'שכר המינימום הכללי במשק',
    periodLabel: 'מאפריל 2026',
    roleName: 'עובד כללי במשק',
    roleId: 'general',
    pendingApril2027GeneralUpdate: false,
  };
}

/**
 * Return annual convalescence days (ימי הבראה) for a Security Sector employee by seniority year.
 */
export function getSecurityHavraaDays(seniorityYears = 1) {
  const y = Math.max(1, Math.floor(Number(seniorityYears || 1)));
  const tier =
    SECURITY_SECTOR_LAW_2026.HAVRAA_SENIORITY_TIERS.find((t) => y >= t.minYear && y <= t.maxYear) ||
    SECURITY_SECTOR_LAW_2026.HAVRAA_SENIORITY_TIERS[0];
  return tier.days;
}

/**
 * Calculate monthly pro-rata convalescence pay (דמי הבראה חודשיים) in Security Sector.
 * Formula (Section 11, 2014 Order): jobScope (regularHours / 182, max 1) * (days * 511.60 / 12).
 */
export function calculateMonthlyHavraa({ totalRegularMinutes = 0, shiftCount = 0, settings = {} }) {
  const s = normalizeSettings(settings);
  const dailyRate = SECURITY_SECTOR_LAW_2026.HAVRAA_DAILY_RATE;
  const days = getSecurityHavraaDays(s.securitySeniorityYears);
  const fullMonthlyHavraa = round2((days * dailyRate) / 12);

  if (s.employmentSector !== 'security' || !s.securityIncludeHavraa || shiftCount <= 0 || totalRegularMinutes <= 0) {
    return {
      enabled: s.employmentSector === 'security' && Boolean(s.securityIncludeHavraa),
      days,
      dailyRate,
      fullMonthlyHavraa,
      jobScope: 0,
      havraaPay: 0,
    };
  }

  const fullTimeMin = ISRAEL_LABOR_LAW_2026.FULL_TIME_MONTHLY_HOURS * 60;
  const jobScope = Math.min(1, Math.max(0, Number(totalRegularMinutes)) / fullTimeMin);
  const havraaPay = round2(jobScope * ((days * dailyRate) / 12));

  return {
    enabled: true,
    days,
    dailyRate,
    fullMonthlyHavraa,
    jobScope: round2(jobScope * 100) / 100,
    havraaPay,
  };
}

/**
 * Parse YYYY-MM-DD into timezone-safe calendar info and UTC day number.
 */
export function parseDateYMD(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d);
  const dateObj = new Date(utcMs);
  return {
    year: y,
    month: m, // 1..12
    day: d,
    dayOfWeek: dateObj.getUTCDay(), // 0=Sun..6=Sat
    dayNumber: Math.floor(utcMs / 86400000),
  };
}

/**
 * Format UTC dayNumber back to YYYY-MM-DD.
 */
export function dayNumberToYMD(dayNumber) {
  const d = new Date(dayNumber * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Parse HH:MM into minutes from midnight (0..1439).
 */
export function parseTimeHM(timeStr) {
  const [h, m] = String(timeStr || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Resolve effective base hourly rate from settings.
 */
export function getEffectiveHourlyRate(settings) {
  const s = normalizeSettings(settings);
  if (s.wageType === 'monthly') {
    const divisor = Number(s.monthlyHoursDivisor) > 0 ? Number(s.monthlyHoursDivisor) : 182;
    return Number(s.monthlySalary || 0) / divisor;
  }
  return Number(s.hourlyRate || 0);
}

/**
 * Return the rest day index (0=Sun..6=Sat), its eve day index, and the day immediately after rest.
 */
function getRestDayIndices(restDay) {
  if (restDay === 'friday') return { eveDow: 4, restDow: 5, afterRestDow: 6 };
  if (restDay === 'sunday') return { eveDow: 6, restDow: 0, afterRestDow: 1 };
  return { eveDow: 5, restDow: 6, afterRestDow: 0 }; // Saturday (default)
}

/**
 * Check if an absolute minute falls inside the weekly rest window:
 * - Security sector (Section 9, 2022 Order, default): fixed 36 hours (Fri 16:00 -> Sun 04:00, shifted for Fri/Sun rest)
 * - General sector (or security tour guards with securityWeekend36h=false): dynamic solar zmanim or manual hours
 */
export function isMinuteInRestWindow(absMin, settings) {
  const dayNumber = Math.floor(absMin / 1440);
  const minOfDay = ((absMin % 1440) + 1440) % 1440;
  // Unix epoch 1970-01-01 was Thursday (dayOfWeek = 4)
  const dow = (((dayNumber + 4) % 7) + 7) % 7;

  const { eveDow, restDow, afterRestDow } = getRestDayIndices(settings.restDay);

  // Security Sector 36-hour fixed weekly rest window (Fri 16:00 -> Sun 04:00)
  if (settings.employmentSector === 'security' && settings.securityWeekend36h !== false) {
    if (dow === eveDow && minOfDay >= SECURITY_SECTOR_LAW_2026.WEEKEND_START_MIN) return true;
    if (dow === restDow) return true;
    if (dow === afterRestDow && minOfDay < SECURITY_SECTOR_LAW_2026.WEEKEND_END_MIN) return true;
    return false;
  }

  if (dow !== eveDow && dow !== restDow) return false;

  const ymd = dayNumberToYMD(dayNumber);
  const zmanim = getEffectiveShabbatTimesForDate(ymd, settings);

  if (dow === eveDow && minOfDay >= zmanim.entryMin) return true;
  if (dow === restDow && minOfDay < zmanim.exitMin) return true;
  return false;
}

/**
 * Check if a minute of day is in the statutory night window (22:00 - 06:00).
 */
function isNightWindowMinute(absMin) {
  const minOfDay = ((absMin % 1440) + 1440) % 1440;
  return minOfDay >= ISRAEL_LABOR_LAW_2026.NIGHT_START_MIN || minOfDay < ISRAEL_LABOR_LAW_2026.NIGHT_END_MIN;
}

/**
 * Compute daily regular threshold in minutes for a shift based on Israeli Labor Law:
 * - Night shift (>=2h in 22:00–06:00) -> 7h (420m)
 * - Erev Yom Kippur in 5-day workweek -> 6h (360m)
 * - Holiday eve in 6-day workweek -> 7h (420m, Section 2 cap)
 * - Holiday eve in 5-day workweek -> 7h or 8h (configured)
 * - Rest-day eve (Friday for Saturday rest) -> 7h (420m, Section 2 cap for ALL workweeks)
 * - 6-day regular day -> 8h (480m)
 * - 5-day public sector (40h/week) -> 8h (480m)
 * - 5-day private sector (42h/week) -> 7.6h on shortened day, 8.6h on other days
 */
export function getDailyThresholdMinutes(shift, dayOfWeek, isNightShift, autoHolidayInfo, settings) {
  const isAutoHolidayEve =
    shift.dayType === 'regular' &&
    settings.autoDetectHolidays !== false &&
    autoHolidayInfo?.kind === 'holiday_eve';
  const isHolidayEve = shift.dayType === 'holiday_eve' || isAutoHolidayEve;
  const isErevYomKippur = isHolidayEve && autoHolidayInfo?.id === 'erev_yom_kippur';

  if (isNightShift) {
    return ISRAEL_LABOR_LAW_2026.DAILY_NIGHT_SHIFT_MIN; // 7h
  }

  if (isHolidayEve) {
    // Erev Yom Kippur statutory 6-hour day in 5-day workplaces
    if (isErevYomKippur && settings.workweekType !== '6_days') {
      return ISRAEL_LABOR_LAW_2026.DAILY_EREV_YOM_KIPPUR_MIN; // 6h
    }
    // Section 2 of Hours of Work and Rest Law: 6-day holiday eve is always capped at 7h
    if (settings.workweekType === '6_days') {
      return ISRAEL_LABOR_LAW_2026.DAILY_6DAY_EVE_MIN; // 7h
    }
    const eveH = Number(settings.holidayEveHours) === 8 ? 8 : 7;
    return eveH * 60;
  }

  // Section 2(b) of Hours of Work and Rest Law: day before weekly rest (Friday) never exceeds 7h
  const { eveDow } = getRestDayIndices(settings.restDay);
  if (dayOfWeek === eveDow) {
    return ISRAEL_LABOR_LAW_2026.DAILY_REST_EVE_MIN; // 7h
  }

  if (settings.workweekType === '6_days') {
    return ISRAEL_LABOR_LAW_2026.DAILY_6DAY_REGULAR_MIN; // 8h
  }

  if (settings.workweekType === '5_days_40h') {
    return ISRAEL_LABOR_LAW_2026.DAILY_40H_REGULAR_MIN; // 8h (40h = 5 * 8h)
  }

  if (settings.workweekType === '5_days_9h') {
    // 5-day 42h workweek with 9h regular daily threshold (daily OT from hour 10 + weekly OT > 42h)
    return ISRAEL_LABOR_LAW_2026.DAILY_5DAY_9H_MIN; // 9h (540m)
  }

  // 5-day workweek (42h = 4 * 8.6h + 1 * 7.6h)
  if (dayOfWeek === Number(settings.shortenedDay)) {
    return ISRAEL_LABOR_LAW_2026.DAILY_5DAY_SHORTENED_MIN; // 7.6h (7h 36m)
  }
  return ISRAEL_LABOR_LAW_2026.DAILY_5DAY_REGULAR_MIN; // 8.6h (8h 36m)
}

/**
 * Build raw timing geometry for a shift.
 */
function prepareShift(shift, settings) {
  const dateInfo = parseDateYMD(shift.date);
  const startMin = parseTimeHM(shift.startTime);
  let endMin = parseTimeHM(shift.endTime);
  const crossesMidnight = endMin <= startMin;
  if (crossesMidnight) {
    endMin += 1440;
  }

  const startAbs = dateInfo.dayNumber * 1440 + startMin;
  const endAbs = dateInfo.dayNumber * 1440 + endMin;
  const grossMinutes = Math.max(0, endAbs - startAbs);

  // Determine unpaid break minutes
  const isBreakPaid = shift.breakPaid !== undefined ? Boolean(shift.breakPaid) : Boolean(settings.breakPaid);
  let rawBreakMin = shift.breakMinutes !== undefined && shift.breakMinutes !== null && shift.breakMinutes !== ''
    ? Math.max(0, Math.round(Number(shift.breakMinutes)))
    : Math.max(0, Math.round(Number(settings.defaultBreakMinutes || 0)));

  if (rawBreakMin === 0 && settings.autoBreakOver6h && grossMinutes > 360) {
    rawBreakMin = Math.max(0, Math.round(Number(settings.autoBreakMinutes || 30)));
  }

  const unpaidBreakMin = isBreakPaid ? 0 : Math.min(rawBreakMin, grossMinutes);
  const netMinutes = Math.max(0, grossMinutes - unpaidBreakMin);

  // Excise unpaid break around shift midpoint so partial Shabbat/holiday/night windows stay fair
  const breakStartAbs = startAbs + Math.floor((grossMinutes - unpaidBreakMin) / 2);
  const breakEndAbs = breakStartAbs + unpaidBreakMin;

  // Count net working minutes inside 22:00 - 06:00 for statutory night shift detection
  let nightWindowMinutes = 0;
  for (let m = startAbs; m < endAbs; m++) {
    if (m >= breakStartAbs && m < breakEndAbs) continue;
    if (isNightWindowMinute(m)) nightWindowMinutes++;
  }

  const autoHolidayInfo = getIsraeliHolidayInfo(shift.date);
  const isNightShift = nightWindowMinutes >= ISRAEL_LABOR_LAW_2026.NIGHT_QUALIFY_MIN;
  const dailyThresholdMin = getDailyThresholdMinutes(shift, dateInfo.dayOfWeek, isNightShift, autoHolidayInfo, settings);

  // Israeli workweek starts Sunday (dayOfWeek === 0)
  const weekStartDayNumber = dateInfo.dayNumber - dateInfo.dayOfWeek;

  return {
    ...shift,
    dateInfo,
    autoHolidayInfo,
    crossesMidnight,
    startAbs,
    endAbs,
    grossMinutes,
    rawBreakMin,
    isBreakPaid,
    unpaidBreakMin,
    netMinutes,
    breakStartAbs,
    breakEndAbs,
    nightWindowMinutes,
    isNightShift,
    dailyThresholdMin,
    weekStartDayNumber,
    weekKey: dayNumberToYMD(weekStartDayNumber),
  };
}

/**
 * Create empty rate bucket structure (minutes & pay).
 */
function createEmptyBuckets() {
  return {
    regular100: { minutes: 0, pay: 0, rateMultiplier: 1.0, label: 'רגילות 100%' },
    ot125: { minutes: 0, pay: 0, rateMultiplier: 1.25, label: 'נוספות 125%' },
    ot150: { minutes: 0, pay: 0, rateMultiplier: 1.5, label: 'נוספות 150%' },
    rest150: { minutes: 0, pay: 0, rateMultiplier: 1.5, label: 'שבת/חג 150%' },
    rest175: { minutes: 0, pay: 0, rateMultiplier: 1.75, label: 'שבת/חג 175%' },
    rest200: { minutes: 0, pay: 0, rateMultiplier: 2.0, label: 'שבת/חג 200%' },
  };
}

/**
 * Summarize any set or monthly subset of calculated shifts + weeks into totals, havraa,
 * net salary estimate, and legal insights. Shared by calculatePayroll() and UI month filtering
 * so totals and deductions never drift between full and monthly views.
 */
export function summarizePayrollSubset({
  calculatedShifts = [],
  weeks = [],
  weeklyInsights = [],
  settings: userSettings = {},
  baseHourlyRate: providedBaseRate = null,
  referenceYmd = null,
}) {
  const settings = normalizeSettings(userSettings);
  const isSecurity = settings.employmentSector === 'security';
  const workweekConfig = getWorkweekConfig(settings);
  const baseHourlyRate = providedBaseRate !== null ? Number(providedBaseRate) : getEffectiveHourlyRate(settings);

  const effectiveRefYmd =
    referenceYmd ||
    (calculatedShifts.length > 0 ? calculatedShifts[calculatedShifts.length - 1].date : new Date().toISOString().slice(0, 10));
  const activeMinWage = getMinimumWageForSettings(settings, effectiveRefYmd);

  const totalBuckets = createEmptyBuckets();
  const uniqueWorkDates = new Set();
  const travelEligibleDates = new Set();

  for (const s of calculatedShifts) {
    if (s.netMinutes > 0) {
      uniqueWorkDates.add(s.date);
      // Clause 17: company-organized shuttles waive daily travel pay & travel pension
      const isShuttle =
        s.usedCompanyShuttle !== undefined && s.usedCompanyShuttle !== null
          ? Boolean(s.usedCompanyShuttle)
          : Boolean(settings.useCompanyShuttle);
      if (!isShuttle) {
        travelEligibleDates.add(s.date);
      }
    }
    for (const [k, b] of Object.entries(s.buckets)) {
      totalBuckets[k].minutes += b.minutes;
      totalBuckets[k].pay += b.pay;
    }
  }

  const totalNetMinutes = calculatedShifts.reduce((acc, s) => acc + s.netMinutes, 0);
  const totalGrossMinutes = calculatedShifts.reduce((acc, s) => acc + s.grossMinutes, 0);
  const totalBreakMinutes = calculatedShifts.reduce((acc, s) => acc + s.unpaidBreakMin, 0);
  const totalWorkPay = Object.values(totalBuckets).reduce((acc, b) => acc + b.pay, 0);
  const totalRegularMinutes = totalBuckets.regular100.minutes + totalBuckets.rest150.minutes;
  const regularBasePay = calculatedShifts.reduce((acc, s) => acc + s.regularBasePay, 0);
  const weekdayRegularPay = totalBuckets.regular100.pay;

  // Clause 26: optional written monthly global overtime compensation (active only in months with worked shifts)
  const globalOvertimePay = calculatedShifts.length > 0 ? Math.max(0, Number(settings.globalOvertimePay || 0)) : 0;
  const effectiveWorkPay = totalWorkPay + globalOvertimePay;
  const otAndRestPay = Math.max(0, totalWorkPay - weekdayRegularPay) + globalOvertimePay;

  const uniqueDaysWorked = uniqueWorkDates.size;
  const travelDaysWorked = travelEligibleDates.size;
  const shuttleDaysCount = Math.max(0, uniqueDaysWorked - travelDaysWorked);
  let travelPay = travelDaysWorked * Math.max(0, Number(settings.travelDaily || 0));
  if (Number(settings.travelMonthlyCap) > 0) {
    travelPay = Math.min(travelPay, Number(settings.travelMonthlyCap));
  }

  const havraa = calculateMonthlyHavraa({
    totalRegularMinutes,
    shiftCount: calculatedShifts.length,
    settings,
  });
  const havraaPay = havraa.havraaPay;

  const grandTotalPay = effectiveWorkPay + travelPay + havraaPay;
  const totalOtMinutes =
    totalBuckets.ot125.minutes +
    totalBuckets.ot150.minutes +
    totalBuckets.rest175.minutes +
    totalBuckets.rest200.minutes;
  const totalRestMinutes =
    totalBuckets.rest150.minutes +
    totalBuckets.rest175.minutes +
    totalBuckets.rest200.minutes;

  const roundedBuckets = {};
  for (const [k, b] of Object.entries(totalBuckets)) {
    roundedBuckets[k] = {
      ...b,
      hours: round2(b.minutes / 60),
      pay: round2(b.pay),
    };
  }

  const netEstimate = calculateIsraeliNetSalary({
    grossTotal: round2(grandTotalPay),
    workPay: round2(effectiveWorkPay),
    regularBasePay: round2(regularBasePay),
    weekdayRegularPay: round2(weekdayRegularPay),
    otAndRestPay: round2(otAndRestPay),
    travelPay: round2(travelPay),
    havraaPay: round2(havraaPay),
    totalRegularMinutes,
    settings,
  });

  // Assemble insights for this subset
  const insights = [];

  if (baseHourlyRate > 0 && baseHourlyRate < activeMinWage.hourly - 0.001) {
    insights.push({
      id: 'min_wage',
      severity: 'warning',
      title: isSecurity ? `שכר הבסיס נמוך ממינימום האבטחה (${activeMinWage.hourly.toFixed(2)} ₪)` : 'שכר הבסיס נמוך משכר המינימום',
      detail: isSecurity
        ? `לפי צו ההרחבה בענף השמירה והאבטחה (${activeMinWage.periodLabel}), שכר המינימום לדרגת "${activeMinWage.roleName}" הוא ${activeMinWage.hourly.toFixed(2)} ₪ לשעה (${activeMinWage.monthly.toLocaleString('he-IL')} ₪ לחודש). השכר המוגדר כעת הוא ${baseHourlyRate.toFixed(2)} ₪ לשעה.`
        : `שכר המינימום החוקי בישראל (${activeMinWage.periodLabel}) הוא ${activeMinWage.hourly.toFixed(2)} ₪ לשעה (${activeMinWage.monthly.toLocaleString('he-IL')} ₪ לחודש). השכר המוגדר כעת הוא ${baseHourlyRate.toFixed(2)} ₪ לשעה.`,
    });
  }

  // Include weekly insights for the weeks in this subset
  const weekKeySet = new Set(weeks.map((w) => w.weekKey));
  for (const ins of weeklyInsights) {
    if (!ins.weekKey || weekKeySet.has(ins.weekKey)) {
      insights.push(ins);
    }
  }

  // Daily max hours / OT insights
  if (isSecurity) {
    const overSecurityDaily = calculatedShifts.filter((s) => s.overSecurityDailyLimit);
    if (overSecurityDaily.length > 0) {
      insights.push({
        id: 'security_daily_ot',
        severity: 'warning',
        title: `${overSecurityDaily.length} משמרות חורגות מהיתר השעות הנוספות השגרתי באבטחה`,
        detail: 'בהיתר השגרתי לענף השמירה מותרות עד 4 שעות נוספות ביום רגיל (12.6 ש׳ ביום 8.6 ש׳) ועד 5 שעות נוספות בערב מנוחה (12 ש׳). מעבר לכך נדרש היתר חירום/מיוחד בתוקף והסכמת העובד.',
      });
    }
  } else {
    const over12Shifts = calculatedShifts.filter((s) => s.netMinutes > ISRAEL_LABOR_LAW_2026.MAX_DAILY_HOURS_LEGAL * 60);
    if (over12Shifts.length > 0) {
      insights.push({
        id: 'max_daily_12h',
        severity: 'info',
        title: `${over12Shifts.length} משמרות חורגות מ-12 שעות עבודה`,
        detail: 'לפי ההיתר הכללי לחוק שעות עבודה ומנוחה, יום עבודה לא יעלה על 12 שעות כולל שעות נוספות.',
      });
    }
  }

  if (isSecurity) {
    const unpaidBreakShifts = calculatedShifts.filter((s) => s.unpaidBreakMin > 0);
    if (unpaidBreakShifts.length > 0) {
      insights.push({
        id: 'security_unpaid_break',
        severity: 'warning',
        title: `נוכתה הפסקה ללא תשלום ב-${unpaidBreakShifts.length} משמרות אבטחה`,
        detail: 'בענף השמירה והאבטחה, אם נדרשת להישאר בעמדה או באתר במהלך ההפסקה ולא ניתן לצאת ממקום העבודה בחופשיות — אסור לנכות הפסקה והיא חייבת בתשלום מלא (100%).',
      });
    }
  }

  const shortRestShifts = calculatedShifts.filter((s) => s.shortRestWarning);
  if (shortRestShifts.length > 0) {
    insights.push({
      id: 'short_rest_between',
      severity: 'info',
      title: `זוהו ${shortRestShifts.length} משמרות עם פחות מ-8 שעות מנוחה`,
      detail: settings.enforce8hRestRule
        ? 'המערכת איחדה משמרות אלו כהמשך יום עבודה לצורך חישוב שעות נוספות, בהתאם לפסיקת בתי הדין לעבודה.'
        : 'שים לב: לפי החוק, משמרת שמתחילה פחות מ-8 שעות מסיום הקודמת עשויה לזכות בשעות נוספות כהמשך המשמרת הקודמת.',
    });
  }

  // Clauses 18 & 24: Retroactive pension (after 1m) & KH (after 2m) notice from employmentStartDate
  if (
    isSecurity &&
    settings.employmentStartDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(settings.employmentStartDate)) &&
    calculatedShifts.length > 0
  ) {
    const startDate = String(settings.employmentStartDate);
    const latestShiftYmd = calculatedShifts.reduce((max, s) => (s.date > max ? s.date : max), '');
    const checkYmd = effectiveRefYmd > latestShiftYmd ? effectiveRefYmd : latestShiftYmd;
    const pensionActiveDate = addMonthsYMD(startDate, 1);
    const khActiveDate = addMonthsYMD(startDate, 2);

    if (checkYmd >= startDate && checkYmd < pensionActiveDate) {
      insights.push({
        id: 'contract_retro_pension_kh',
        severity: 'info',
        title: `חודש עבודה ראשון — פנסיה (חודש) וקה״ש (חודשיים) יופרשו רטרואקטיבית מ-${formatDotHebDate(startDate)}`,
        detail: `לפי סעיפים 18 ו-24 להסכם העבודה, פנסיה (${settings.pensionEmployeePct}%/${settings.pensionEmployerPct}%/${settings.severancePct}%) מופרשת בתום חודש עבודה (${formatDotHebDate(pensionActiveDate)}) וקרן השתלמות (${settings.khEmployeePct}%/${settings.khEmployerPct}%) בתום חודשיים (${formatDotHebDate(khActiveDate)}) — שתיהן רטרואקטיבית מיום 1. האומדן מציג את הנטו המלא כולל ההפרשות.`,
      });
    } else if (checkYmd >= pensionActiveDate && checkYmd < khActiveDate) {
      insights.push({
        id: 'contract_retro_kh',
        severity: 'info',
        title: `קרן השתלמות נכנסת לתוקף ב-${formatDotHebDate(khActiveDate)} (רטרו מ-${formatDotHebDate(startDate)})`,
        detail: `לפי סעיף 24 להסכם העבודה, הפרשות לקרן השתלמות (${settings.khEmployeePct}% עובד + ${settings.khEmployerPct}% מעסיק על שכר יסוד + הבראה) מבוצעות בתום חודשיים עבודה ורטרואקטיבית מיום העבודה הראשון.`,
      });
    }
  }

  return {
    activeMinWage,
    workweekConfig,
    havraa,
    netEstimate,
    insights,
    totals: {
      shiftCount: calculatedShifts.length,
      uniqueDaysWorked,
      travelDaysWorked,
      shuttleDaysCount,
      totalGrossMinutes,
      totalBreakMinutes,
      totalNetMinutes,
      totalNetHours: round2(totalNetMinutes / 60),
      totalRegularMinutes,
      totalOtMinutes,
      totalOtHours: round2(totalOtMinutes / 60),
      totalRestMinutes,
      totalRestHours: round2(totalRestMinutes / 60),
      regularBasePay: round2(regularBasePay),
      weekdayRegularPay: round2(weekdayRegularPay),
      otAndRestPay: round2(otAndRestPay),
      workPay: round2(totalWorkPay),
      globalOvertimePay: round2(globalOvertimePay),
      travelPay: round2(travelPay),
      havraaPay: round2(havraaPay),
      grandTotalPay: round2(grandTotalPay),
      avgEffectiveHourly: totalNetMinutes > 0 ? round2(effectiveWorkPay / (totalNetMinutes / 60)) : round2(baseHourlyRate),
      fullTimeProgressPct: Math.min(150, Math.round((totalNetMinutes / (workweekConfig.monthlyHours * 60)) * 100)),
      buckets: roundedBuckets,
    },
  };
}

/**
 * Calculate complete payroll breakdown (gross + 2026–2027 net salary estimate)
 * under Israeli Labor Law and the Security & Guarding Sector Extension Orders.
 */
export function calculatePayroll(shifts = [], userSettings = {}, options = {}) {
  const settings = normalizeSettings(userSettings);
  const isSecurity = settings.employmentSector === 'security';
  const workweekConfig = getWorkweekConfig(settings);
  const baseHourlyRate = getEffectiveHourlyRate(settings);
  const resolveHolidayTimes = (ymd) => getEffectiveShabbatTimesForDate(ymd, settings);

  // Prepare & sort shifts chronologically
  const prepared = shifts
    .filter((s) => s && s.date && s.startTime && s.endTime)
    .map((s) => prepareShift(s, settings))
    .sort((a, b) => a.startAbs - b.startAbs || String(a.id || '').localeCompare(String(b.id || '')));

  // Weekly tracking maps (keyed by Sunday YYYY-MM-DD)
  const weeklyState = new Map();
  const getWeek = (weekKey, weekStartDayNumber) => {
    if (!weeklyState.has(weekKey)) {
      weeklyState.set(weekKey, {
        weekKey,
        weekStartDayNumber,
        weekEndYMD: dayNumberToYMD(weekStartDayNumber + 6),
        regularMinutes: 0,
        weeklyOnlyOtMinutes: 0,
        totalMinutes: 0,
        totalOtMinutes: 0,
        totalPay: 0,
        hasNightShift: false,
        shiftCount: 0,
        buckets: createEmptyBuckets(),
      });
    }
    return weeklyState.get(weekKey);
  };

  // Track continuous shifts (< 8h rest between shifts)
  let prevEndAbs = null;
  let prevDailyWorkMin = 0;
  let prevDailyOtMin = 0;
  let prevThresholdMin = 0;

  const calculatedShifts = [];
  const { eveDow, restDow, afterRestDow } = getRestDayIndices(settings.restDay);

  for (const shift of prepared) {
    const week = getWeek(shift.weekKey, shift.weekStartDayNumber);
    const buckets = createEmptyBuckets();

    // Check <8h rest rule from previous shift
    let restGapMinutes = null;
    let shortRestWarning = false;
    let continuedFromPrevious = false;

    if (prevEndAbs !== null) {
      const gap = shift.startAbs - prevEndAbs;
      if (gap >= 0 && gap < ISRAEL_LABOR_LAW_2026.MIN_REST_BETWEEN_SHIFTS_MIN) {
        restGapMinutes = gap;
        shortRestWarning = true;
        if (settings.enforce8hRestRule) {
          continuedFromPrevious = true;
        }
      }
    }

    let dailyWorkMin = continuedFromPrevious ? prevDailyWorkMin : 0;
    let dailyOtMin = continuedFromPrevious ? prevDailyOtMin : 0;
    const activeThresholdMin = continuedFromPrevious ? prevThresholdMin : shift.dailyThresholdMin;

    // Per-shift custom base hourly rate override (if provided and > 0)
    const rawCustomRate =
      shift.customHourlyRate !== undefined &&
      shift.customHourlyRate !== null &&
      shift.customHourlyRate !== ''
        ? Number(shift.customHourlyRate)
        : NaN;
    const hasCustomRate = Number.isFinite(rawCustomRate) && rawCustomRate > 0;
    const shiftBaseHourly = hasCustomRate ? rawCustomRate : baseHourlyRate;

    // Effective hourly rate (includes optional contractual night shift premium if configured)
    const nightMultiplier = shift.isNightShift && Number(settings.nightBonusPercent) > 0
      ? 1 + Number(settings.nightBonusPercent) / 100
      : 1;
    const shiftEffectiveHourly = shiftBaseHourly * nightMultiplier;
    const ratePerMinute = shiftEffectiveHourly / 60;

    let restMinutesCount = 0;
    let shabbatMinutesCount = 0;
    let statutoryHolidayMinutesCount = 0;
    const detectedHolidayNames = new Set();
    let weeklyOtMinutesInShift = 0;
    let dailyOtMinutesInShift = 0;

    const shiftZmanim = resolveHolidayTimes(shift.date);
    const holidayEveStartAbs = shift.dateInfo.dayNumber * 1440 + shiftZmanim.entryMin;

    for (let m = shift.startAbs; m < shift.endAbs; m++) {
      // Skip unpaid break window
      if (m >= shift.breakStartAbs && m < shift.breakEndAbs) continue;

      // Determine if this minute is in Shabbat / weekly rest / Israeli statutory holiday
      let isRestOrHoliday = false;
      if (shift.dayType === 'weekday_only') {
        isRestOrHoliday = false;
      } else if (shift.dayType === 'holiday') {
        isRestOrHoliday = true;
        statutoryHolidayMinutesCount++;
      } else if (shift.dayType === 'shabbat') {
        isRestOrHoliday = true;
        shabbatMinutesCount++;
      } else if (shift.dayType === 'holiday_eve') {
        const inEveHoliday = m >= holidayEveStartAbs;
        const inRest = isMinuteInRestWindow(m, settings);
        if (inEveHoliday) statutoryHolidayMinutesCount++;
        if (inRest) shabbatMinutesCount++;
        isRestOrHoliday = inEveHoliday || inRest;
      } else {
        // 'regular' (auto-detection mode)
        const inRest = isMinuteInRestWindow(m, settings);
        const autoHol =
          settings.autoDetectHolidays !== false
            ? isMinuteInStatutoryHoliday(m, dayNumberToYMD, resolveHolidayTimes)
            : null;
        if (inRest) shabbatMinutesCount++;
        if (autoHol) {
          statutoryHolidayMinutesCount++;
          detectedHolidayNames.add(autoHol.name);
        }
        isRestOrHoliday = inRest || Boolean(autoHol);
      }

      if (isRestOrHoliday) restMinutesCount++;

      // Determine overtime tier (daily first, then weekly > 42h or 40h regular cap)
      const isDailyOt = dailyWorkMin >= activeThresholdMin;
      const isWeeklyOt = !isDailyOt && week.regularMinutes >= workweekConfig.weeklyCapMin;

      let bucketKey;
      if (!isDailyOt && !isWeeklyOt) {
        bucketKey = isRestOrHoliday ? 'rest150' : 'regular100';
        week.regularMinutes++;
      } else {
        let isTier1;
        if (isDailyOt) {
          isTier1 = dailyOtMin < ISRAEL_LABOR_LAW_2026.OT_TIER1_LIMIT_MIN;
          dailyOtMinutesInShift++;
        } else {
          isTier1 = dailyOtMin < ISRAEL_LABOR_LAW_2026.OT_TIER1_LIMIT_MIN &&
            week.weeklyOnlyOtMinutes < ISRAEL_LABOR_LAW_2026.OT_TIER1_LIMIT_MIN;
          week.weeklyOnlyOtMinutes++;
          weeklyOtMinutesInShift++;
        }
        dailyOtMin++;

        if (isRestOrHoliday) {
          bucketKey = isTier1 ? 'rest175' : 'rest200';
        } else {
          bucketKey = isTier1 ? 'ot125' : 'ot150';
        }
      }

      dailyWorkMin++;

      const b = buckets[bucketKey];
      b.minutes += 1;
      const minPay = ratePerMinute * b.rateMultiplier;
      b.pay += minPay;

      // Accumulate into week
      week.buckets[bucketKey].minutes += 1;
      week.buckets[bucketKey].pay += minPay;
    }

    const shiftTotalPay = Object.values(buckets).reduce((acc, b) => acc + b.pay, 0);
    const shiftOtMinutes = buckets.ot125.minutes + buckets.ot150.minutes + buckets.rest175.minutes + buckets.rest200.minutes;
    const holidayNameList = Array.from(detectedHolidayNames);

    // Update weekly aggregates
    week.totalMinutes += shift.netMinutes;
    week.totalOtMinutes += shiftOtMinutes;
    week.totalPay += shiftTotalPay;
    week.shiftCount += 1;
    if (shift.isNightShift) week.hasNightShift = true;

    // Update continuous shift state
    prevEndAbs = shift.endAbs;
    prevDailyWorkMin = dailyWorkMin;
    prevDailyOtMin = dailyOtMin;
    prevThresholdMin = activeThresholdMin;

    // Build descriptive tags for display
    const tags = [];
    if (shift.isNightShift) tags.push({ id: 'night', label: 'משמרת לילה (תקן 7ש׳)', tone: 'secondary' });

    const isAutoEve =
      shift.dayType === 'regular' &&
      settings.autoDetectHolidays !== false &&
      shift.autoHolidayInfo?.kind === 'holiday_eve';
    const isHolidayEve = shift.dayType === 'holiday_eve' || isAutoEve;
    const isErevYomKippur = isHolidayEve && shift.autoHolidayInfo?.id === 'erev_yom_kippur';
    const isRestEve = shift.dateInfo.dayOfWeek === eveDow;
    const isSecurity36h = isSecurity && settings.securityWeekend36h !== false;

    if (shift.dayType === 'holiday') {
      const nameSuffix = shift.autoHolidayInfo?.kind === 'holiday' ? `: ${shift.autoHolidayInfo.name}` : '';
      tags.push({ id: 'holiday', label: `חג${nameSuffix} (150%+)`, tone: 'tertiary' });
    } else if (isHolidayEve) {
      const eveName = isAutoEve ? shift.autoHolidayInfo.name : 'ערב חג';
      const eveThresholdH = round2(shift.dailyThresholdMin / 60);
      tags.push({
        id: 'holiday_eve',
        label: `${eveName} (תקן ${eveThresholdH}ש׳)`,
        tone: 'secondary',
      });
      if (statutoryHolidayMinutesCount > 0) {
        const hLabel = holidayNameList.length ? `כניסת ${holidayNameList[0]}` : 'כניסת חג';
        tags.push({ id: 'auto_holiday', label: `${hLabel} (150%+)`, tone: 'tertiary' });
      }
    } else if (statutoryHolidayMinutesCount > 0) {
      const hName = holidayNameList.length ? holidayNameList.join(' / ') : 'חג ישראלי';
      const prefix = statutoryHolidayMinutesCount === shift.netMinutes ? `חג: ${hName}` : `חלקית בחג: ${hName}`;
      tags.push({ id: 'auto_holiday', label: `${prefix} (150%+)`, tone: 'tertiary' });
    } else if (shabbatMinutesCount > 0) {
      let shabbatLabel;
      if (isSecurity36h) {
        if (shabbatMinutesCount === shift.netMinutes) {
          shabbatLabel = 'שבת אבטחה 36ש׳ (150%+)';
        } else if (shift.dateInfo.dayOfWeek === eveDow) {
          shabbatLabel = 'שבת אבטחה מ-16:00 (150%+)';
        } else if (shift.dateInfo.dayOfWeek === afterRestDow) {
          shabbatLabel = 'שבת אבטחה עד 04:00 (150%+)';
        } else {
          shabbatLabel = 'חלקית בשבת אבטחה 36ש׳ (150%+)';
        }
      } else {
        shabbatLabel = 'מנוחה שבועית (150%+)';
        if (shabbatMinutesCount < shift.netMinutes) {
          if (shift.dateInfo.dayOfWeek === eveDow) {
            shabbatLabel = `שבת מ-${shiftZmanim.entryTime} (150%+)`;
          } else if (shift.dateInfo.dayOfWeek === restDow) {
            shabbatLabel = `שבת עד ${shiftZmanim.exitTime} (150%+)`;
          } else {
            shabbatLabel = 'חלקית בשבת (150%+)';
          }
        }
      }
      tags.push({
        id: 'shabbat',
        label: shabbatLabel,
        tone: 'tertiary',
      });
    } else if (shift.dayType === 'weekday_only') {
      tags.push({ id: 'weekday_only', label: 'חול בלבד (ידני)', tone: 'neutral' });
    }

    if (!shift.isNightShift && !isHolidayEve && isRestEve) {
      tags.push({ id: 'rest_eve', label: 'ערב מנוחה (תקן 7ש׳)', tone: 'neutral' });
    } else if (
      !shift.isNightShift &&
      !isHolidayEve &&
      settings.workweekType === '5_days' &&
      shift.dateInfo.dayOfWeek === Number(settings.shortenedDay)
    ) {
      tags.push({ id: 'short_day', label: 'יום מקוצר (7.6ש׳)', tone: 'neutral' });
    }

    if (weeklyOtMinutesInShift > 0) {
      tags.push({ id: 'weekly_ot', label: `שעות נוספות שבועיות (>${workweekConfig.weeklyCapHours}ש׳)`, tone: 'primary' });
    }
    if (shortRestWarning) {
      const gapH = (restGapMinutes / 60).toFixed(1);
      tags.push({
        id: 'short_rest',
        label: continuedFromPrevious ? `המשך משמרת (${gapH}ש׳ מנוחה)` : `פחות מ-8ש׳ מנוחה (${gapH}ש׳)`,
        tone: 'error',
      });
    }
    if (hasCustomRate) {
      const rateDisplay = Number.isInteger(shiftBaseHourly)
        ? String(shiftBaseHourly)
        : shiftBaseHourly.toFixed(2);
      tags.push({
        id: 'custom_rate',
        label: `שכר מותאם (${rateDisplay} ₪/ש׳)`,
        tone: 'primary',
      });
    }

    // Shift-level legal warnings
    const warnings = [];
    let overSecurityDailyLimit = false;
    if (isSecurity) {
      const maxDailyOtH =
        isRestEve || isHolidayEve
          ? SECURITY_SECTOR_LAW_2026.MAX_DAILY_OT_EVE
          : SECURITY_SECTOR_LAW_2026.MAX_DAILY_OT_REGULAR;
      if (dailyOtMinutesInShift > maxDailyOtH * 60) {
        overSecurityDailyLimit = true;
        warnings.push(
          isRestEve || isHolidayEve
            ? `חריגה מהיתר האבטחה השגרתי בערב מנוחה (עד ${maxDailyOtH} שעות נוספות / 12 ש׳ סה"כ)`
            : `חריגה מהיתר האבטחה השגרתי ליום עבודה (עד ${maxDailyOtH} שעות נוספות ביום רגיל)`,
        );
      }
      if (shift.unpaidBreakMin > 0) {
        warnings.push('נוכתה הפסקה ללא תשלום — בענף השמירה, אם נדרשת להישאר בעמדה, ההפסקה חייבת בתשלום מלא');
      } else if (shift.grossMinutes > 360 && shift.rawBreakMin === 0) {
        warnings.push('משמרת מעל 6 שעות — אם ניתן לעזוב את העמדה יש זכאות להפסקה; אם חייבים להישאר בעמדה, הזמן משולם במלואו');
      }
    } else {
      if (shift.netMinutes > ISRAEL_LABOR_LAW_2026.MAX_DAILY_HOURS_LEGAL * 60) {
        warnings.push('חריגה ממקסימום 12 שעות עבודה יומיות המותרות בחוק');
      }
      if (shift.rawBreakMin === 0) {
        if (settings.isManualLabor) {
          if (shift.grossMinutes > 360) {
            warnings.push('בעבודת כפיים מעל 6 שעות קיימת זכאות להפסקה של 45 דק׳ (30 רצופות); אם נדרשת להישאר במקום העבודה — ההפסקה בתשלום');
          }
        } else {
          const nonManualTriggerMin =
            isRestEve || isHolidayEve
              ? 7 * 60
              : settings.workweekType === '6_days'
                ? 8 * 60
                : 9 * 60;
          if (shift.grossMinutes > nonManualTriggerMin) {
            warnings.push(
              `בעבודה שאינה עבודת כפיים מעל ${nonManualTriggerMin / 60} שעות קיימת זכאות להפסקה של 45 דק׳ (30 רצופות)`,
            );
          }
        }
      }
    }

    const shiftMinWage = getMinimumWageForSettings(settings, shift.date);
    if (hasCustomRate && shiftBaseHourly < shiftMinWage.hourly - 0.001) {
      warnings.push(
        `שכר השעה המותאם (${shiftBaseHourly.toFixed(2)} ₪) נמוך מ${shiftMinWage.label} (${shiftMinWage.hourly.toFixed(2)} ₪)`,
      );
    }

    const shiftRegularMinutes = buckets.regular100.minutes + buckets.rest150.minutes;
    const shiftRegularBasePay = round2((shiftRegularMinutes / 60) * shiftBaseHourly);

    calculatedShifts.push({
      ...shift,
      zmanim: shiftZmanim,
      buckets,
      totalPay: round2(shiftTotalPay),
      baseHourlyRate: round2(shiftBaseHourly),
      hasCustomRate,
      customHourlyRate: hasCustomRate ? round2(shiftBaseHourly) : null,
      regularBasePay: shiftRegularBasePay,
      effectiveHourlyRate: round2(shiftEffectiveHourly),
      otMinutes: shiftOtMinutes,
      dailyOtMinutesInShift,
      weeklyOtMinutesInShift,
      restMinutesCount,
      shabbatMinutesCount,
      statutoryHolidayMinutesCount,
      detectedHolidayNames: holidayNameList,
      nonStatutoryHolidayName:
        shift.autoHolidayInfo?.kind === 'non_statutory' ? shift.autoHolidayInfo.name : null,
      restGapMinutes,
      shortRestWarning,
      continuedFromPrevious,
      overSecurityDailyLimit,
      isErevYomKippur,
      activeThresholdMin,
      tags,
      warnings,
    });
  }

  // Build weekly list and check weekly, 4-week, and consecutive-night legal limits
  const weeklyInsights = [];
  const sortedRawWeeks = Array.from(weeklyState.values()).sort(
    (a, b) => a.weekStartDayNumber - b.weekStartDayNumber,
  );

  const weeks = sortedRawWeeks.map((w, idx) => {
    let overMaxOt = false;
    let overNightCap = false;
    let over4WeekOt = false;
    let consecutiveNightWarning = false;

    // 4-consecutive-calendar-weeks OT sum (W-3 .. W)
    const fourWeekOtMinutes = sortedRawWeeks
      .filter(
        (other) =>
          other.weekStartDayNumber >= w.weekStartDayNumber - 21 &&
          other.weekStartDayNumber <= w.weekStartDayNumber,
      )
      .reduce((acc, item) => acc + item.totalOtMinutes, 0);

    if (isSecurity) {
      overMaxOt = w.totalOtMinutes > SECURITY_SECTOR_LAW_2026.MAX_WEEKLY_OT_ROUTINE * 60;
      over4WeekOt = fourWeekOtMinutes > SECURITY_SECTOR_LAW_2026.MAX_4WEEK_OT_ROUTINE * 60;

      if (overMaxOt) {
        weeklyInsights.push({
          id: `weekly_ot_${w.weekKey}`,
          weekKey: w.weekKey,
          severity: 'warning',
          title: `חריגה ממכסת שעות נוספות באבטחה בשבוע ${formatShortHebDate(w.weekKey)}`,
          detail: `נצברו ${(w.totalOtMinutes / 60).toFixed(1)} שעות נוספות בשבוע זה (המגבלה בהיתר השגרתי לענף השמירה היא 37 שעות נוספות בשבוע).`,
        });
      }
      if (over4WeekOt) {
        weeklyInsights.push({
          id: `security_4week_ot_${w.weekKey}`,
          weekKey: w.weekKey,
          severity: 'warning',
          title: `חריגה ממכסת 74 שעות נוספות ב-4 שבועות (עד ${formatShortHebDate(w.weekEndYMD)})`,
          detail: `נצברו ${(fourWeekOtMinutes / 60).toFixed(1)} שעות נוספות ב-4 שבועות רצופים. ההיתר השגרתי בענף השמירה מגביל ל-74 שעות נוספות בכל 4 שבועות רצופים.`,
        });
      }
    } else {
      overMaxOt = w.totalOtMinutes > ISRAEL_LABOR_LAW_2026.MAX_WEEKLY_OT_LEGAL * 60;
      overNightCap = w.hasNightShift && w.totalMinutes > ISRAEL_LABOR_LAW_2026.MAX_NIGHT_WEEK_HOURS * 60;

      if (overMaxOt) {
        weeklyInsights.push({
          id: `weekly_ot_${w.weekKey}`,
          weekKey: w.weekKey,
          severity: 'warning',
          title: `חריגה ממכסת שעות נוספות בשבוע ${formatShortHebDate(w.weekKey)}`,
          detail: `נצברו ${(w.totalOtMinutes / 60).toFixed(1)} שעות נוספות בשבוע זה (המגבלה הכללית בחוק היא 16 שעות נוספות בשבוע).`,
        });
      }
      if (overNightCap) {
        weeklyInsights.push({
          id: `night_week_${w.weekKey}`,
          weekKey: w.weekKey,
          severity: 'warning',
          title: `חריגה בשבוע משמרת לילה (${formatShortHebDate(w.weekKey)})`,
          detail: `נצברו ${(w.totalMinutes / 60).toFixed(1)} שעות בשבוע הכולל משמרת לילה (המקסימום בחוק הוא 58 שעות).`,
        });
      }
    }

    // Section 22 of Hours of Work and Rest Law: max 1 week of night work in any 2 consecutive weeks
    if (
      idx > 0 &&
      w.hasNightShift &&
      sortedRawWeeks[idx - 1].hasNightShift &&
      w.weekStartDayNumber - sortedRawWeeks[idx - 1].weekStartDayNumber === 7
    ) {
      consecutiveNightWarning = true;
      weeklyInsights.push({
        id: `consecutive_night_${w.weekKey}`,
        weekKey: w.weekKey,
        severity: 'warning',
        title: `עבודת לילה שני שבועות ברציפות (${formatShortHebDate(w.weekKey)})`,
        detail: 'לפי סעיף 22 לחוק שעות עבודה ומנוחה, אין להעסיק עובד בעבודת לילה יותר משבוע אחד בתוך שבועיים רצופים (אלא בהיתר מיוחד של משרד העבודה).',
      });
    }

    return {
      ...w,
      totalPay: round2(w.totalPay),
      fourWeekOtMinutes,
      overMaxOt,
      overNightCap,
      over4WeekOt,
      consecutiveNightWarning,
    };
  });

  const summary = summarizePayrollSubset({
    calculatedShifts,
    weeks,
    weeklyInsights,
    settings,
    baseHourlyRate,
    referenceYmd: options.referenceYmd || null,
  });

  return {
    settings,
    baseHourlyRate: round2(baseHourlyRate),
    activeMinWage: summary.activeMinWage,
    workweekConfig: summary.workweekConfig,
    havraa: summary.havraa,
    shifts: calculatedShifts,
    weeks,
    weeklyInsights,
    insights: summary.insights,
    netEstimate: summary.netEstimate,
    totals: summary.totals,
  };
}

/**
 * Preview calculation for a single unsaved shift (in context of existing shifts for weekly cap accuracy).
 */
export function previewSingleShift(candidateShift, existingShifts = [], settings = {}) {
  const tempId = '__preview_shift__';
  const filtered = existingShifts.filter((s) => s.id !== candidateShift.id);
  const merged = [...filtered, { ...candidateShift, id: tempId }];
  const result = calculatePayroll(merged, settings, { referenceYmd: candidateShift.date });
  return result.shifts.find((s) => s.id === tempId) || null;
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function formatMinutesToHM(minutes) {
  const m = Math.max(0, Math.round(Number(minutes || 0)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}:${String(rem).padStart(2, '0')}`;
}

export function formatCurrencyILS(amount) {
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount || 0));
}

export function formatShortHebDate(ymd) {
  const { day, month } = parseDateYMD(ymd);
  return `${day}.${month}`;
}

export function formatDotHebDate(ymd) {
  const { day, month, year } = parseDateYMD(ymd);
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`;
}

export function formatFullHebDate(ymd) {
  const { day, month, dayOfWeek } = parseDateYMD(ymd);
  return `יום ${HEBREW_DAYS_FULL[dayOfWeek]}, ${day} ב${HEBREW_MONTHS[month - 1]}`;
}
