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
  getLocalTodayYMD,
  isValidYMDString,
} from './israeliHolidays.js';
import {
  ISRAEL_CITIES,
  getEffectiveShabbatTimesForDate,
  getIsraelDstDeltaMinutes,
} from './israeliZmanim.js';
import {
  DEFAULT_TAX_SETTINGS,
  calculateIsraeliNetSalary,
} from './israeliNetSalary.js';
import {
  formatAgorot,
  fromAgorot,
  mulFractionAgorot,
  roundHalfAwayFromZero,
  sumAgorot,
  toAgorot,
} from './money.js';
import {
  DEFAULT_PREFERRED_WORK_SETTINGS,
  PREFERRED_SERVICE_TYPES,
  PREFERRED_WORK_INDUSTRIES,
  addMonthsYMD,
} from './preferredWorkGrant.js';

/**
 * Money rounding policy for labor-law pay lines:
 * - Per-line pay buckets, leave pay, havraa, travel allowance, and monthly totals
 *   are computed in integer agorot using half-away-from-zero rounding via `money.js`.
 * - Totals are exact sums of line agorot (`sumAgorot`), and public shekel values are
 *   derived via `fromAgorot(...)`. Companion `*Agorot` fields are exposed alongside them.
 */

export const ENTRY_TYPES = [
  { id: 'work', label: 'משמרת עבודה', shortLabel: 'עבודה', tone: 'primary' },
  { id: 'vacation', label: 'יום חופשה (100%)', shortLabel: 'חופשה', tone: 'secondary' },
  { id: 'sick', label: 'יום מחלה (0%/50%/100%)', shortLabel: 'מחלה', tone: 'tertiary' },
  { id: 'holiday_pay', label: 'דמי חג בתשלום (100%)', shortLabel: 'דמי חג', tone: 'secondary' },
  { id: 'miluim', label: 'יום מילואים (מאריך מועדפת)', shortLabel: 'מילואים', tone: 'primary' },
];

export const ENTRY_TYPE_MAP = Object.fromEntries(ENTRY_TYPES.map((e) => [e.id, e]));

export const ENTRY_TYPE_IDS = ENTRY_TYPES.map((e) => e.id);

export const ISRAEL_LABOR_LAW_2026 = {
  sourceUrl: 'https://www.btl.gov.il/Mediniyut/GeneralData/Pages/default.aspx',
  verifiedOn: '2026-12-30',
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
  sourceUrl: 'https://www.gov.il/he/departments/topics/extension_orders',
  verifiedOn: '2026-12-30',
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

export function getAnnualVacationDaysEntitlement(seniorityYears = 1, sector = 'security', workweekType = '5_days_9h') {
  const y = Math.max(1, Math.floor(Number(seniorityYears || 1)));
  if (sector === 'security') {
    if (y <= 4) return 12;
    if (y === 5) return 13;
    if (y === 6) return 18;
    if (y <= 8) return 19;
    return 23;
  }
  if (workweekType === '6_days') {
    // General Israeli Annual Leave Law (6-day workweek: 14 days in yrs 1-4, 16 yr 5, 18 yr 6, 21 yr 7, +1/yr up to 24)
    if (y <= 4) return 14;
    if (y === 5) return 16;
    if (y === 6) return 18;
    if (y === 7) return 21;
    if (y === 8) return 22;
    if (y === 9) return 23;
    return 24;
  }
  // General Israeli Annual Leave Law (5-day workweek)
  if (y <= 5) return 12;
  if (y === 6) return 14;
  if (y === 7) return 15;
  if (y === 8) return 16;
  if (y === 9) return 17;
  if (y === 10) return 18;
  if (y === 11) return 19;
  return 20;
}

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
  globalOvertimePayAgorot: 0,    // Canonical v3 integer agorot companion
  isManualLabor: false,          // General sector break rule: manual labor (>6h) vs non-manual (>9h/8h/7h)
  wageType: 'hourly',            // 'hourly' | 'monthly'
  hourlyRate: 45.0,              // Base hourly wage in NIS
  hourlyRateAgorot: 4500,        // Canonical v3 integer agorot companion
  monthlySalary: 8190.0,         // Base monthly gross salary in NIS
  monthlySalaryAgorot: 819000,   // Canonical v3 integer agorot companion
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
  travelDailyAgorot: 2260,       // Canonical v3 integer agorot companion
  travelMonthlyCap: 0,           // Optional monthly travel cap (0 = no cap)
  travelMonthlyCapAgorot: 0,     // Canonical v3 integer agorot companion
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

const HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export const SETTINGS_MONEY_FIELDS = [
  ['hourlyRate', 'hourlyRateAgorot', 10000000],
  ['monthlySalary', 'monthlySalaryAgorot', 1000000000],
  ['travelDaily', 'travelDailyAgorot', 1000000],
  ['travelMonthlyCap', 'travelMonthlyCapAgorot', 10000000],
  ['globalOvertimePay', 'globalOvertimePayAgorot', 100000000],
];

export const SETTINGS_NUMERIC_BOUNDS = {
  securitySeniorityYears: [0, 100],
  salaryPayDay: [1, 31],
  minWeeklyShifts: [0, 7],
  globalOvertimePay: [0, 1000000],
  globalOvertimePayAgorot: [0, 100000000],
  hourlyRate: [0, 100000],
  hourlyRateAgorot: [0, 10000000],
  monthlySalary: [0, 10000000],
  monthlySalaryAgorot: [0, 1000000000],
  monthlyHoursDivisor: [1, 744],
  shortenedDay: [0, 6],
  holidayEveHours: [1, 12],
  defaultBreakMinutes: [0, 1440],
  autoBreakMinutes: [0, 1440],
  travelDaily: [0, 10000],
  travelDailyAgorot: [0, 1000000],
  travelMonthlyCap: [0, 100000],
  travelMonthlyCapAgorot: [0, 10000000],
  nightBonusPercent: [0, 200],
  creditPoints: [0, 50],
  pensionEmployeePct: [0, 100],
  pensionEmployerPct: [0, 100],
  severancePct: [0, 100],
  khEmployeePct: [0, 100],
  khEmployerPct: [0, 100],
  preferredMiluimDays: [0, 1500],
  preferredUnemploymentDays: [0, 365],
  preferredPriorDays: [0, 365],
  preferredPriorMonths: [0, 24],
};

const SETTINGS_ENUMS = {
  employmentSector: ['security', 'general'],
  securityRole: SECURITY_ROLES.map((r) => r.id),
  wageType: ['hourly', 'monthly'],
  workweekType: ['5_days_9h', '5_days', '5_days_40h', '6_days'],
  restDay: ['saturday', 'friday', 'sunday'],
  shabbatTimeMode: ['auto', 'manual'],
  city: ISRAEL_CITIES.map((c) => c.id),
  themePalette: ['mediterranean', 'citrus', 'ocean', 'pomegranate'],
  colorScheme: ['light', 'dark'],
  pensionBaseMode: ['regular_base', 'all_work'],
  securityKhBaseMode: ['actual_base', 'min_wage'],
  preferredServiceType: PREFERRED_SERVICE_TYPES.map((t) => t.id),
  preferredIndustry: PREFERRED_WORK_INDUSTRIES.map((ind) => ind.id),
};

const SETTINGS_BOOLEANS = new Set([
  'securityWeekend36h',
  'securityIncludeHavraa',
  'useCompanyShuttle',
  'isManualLabor',
  'autoDetectHolidays',
  'breakPaid',
  'autoBreakOver6h',
  'enforce8hRestRule',
  'enablePension',
  'enableKerenHishtalmut',
  'khCapToExempt',
  'preferredWorkEnabled',
  'preferredIsClerical',
  'preferredCount5As6',
  'preferredYear2UnemploymentEligible',
]);

const SETTINGS_DATES = new Set(['employmentStartDate', 'preferredDischargeDate', 'preferredPriorStartDate']);
const SETTINGS_TIMES = new Set(['shabbatStart', 'shabbatEnd']);

function resolveNullableRatePair(rawObj, maxAgorot = 10000000) {
  const hasAg =
    rawObj.customHourlyRateAgorot !== null &&
    rawObj.customHourlyRateAgorot !== undefined &&
    rawObj.customHourlyRateAgorot !== '';
  const hasSh =
    rawObj.customHourlyRate !== null &&
    rawObj.customHourlyRate !== undefined &&
    rawObj.customHourlyRate !== '';
  const preferAg =
    hasAg &&
    Number.isInteger(Number(rawObj.customHourlyRateAgorot)) &&
    (Number(rawObj.schemaVersion) >= 3 || !hasSh);

  if (preferAg) {
    const ag = Number(rawObj.customHourlyRateAgorot);
    if (Number.isFinite(ag) && ag > 0 && ag <= maxAgorot) {
      return { customHourlyRateAgorot: ag, customHourlyRate: fromAgorot(ag) };
    }
  }
  if (hasSh) {
    const rawRate = Number(rawObj.customHourlyRate);
    if (Number.isFinite(rawRate) && rawRate > 0) {
      const ag = toAgorot(rawRate);
      if (ag > 0 && ag <= maxAgorot) {
        return { customHourlyRateAgorot: ag, customHourlyRate: fromAgorot(ag) };
      }
    }
  }
  return { customHourlyRateAgorot: null, customHourlyRate: null };
}

export function sanitizeCustomTemplates(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim().slice(0, 60);
    const startTime = HHMM_RE.test(String(item.startTime || '')) ? String(item.startTime) : '07:00';
    const endTime = HHMM_RE.test(String(item.endTime || '')) ? String(item.endTime) : '16:00';
    if (!name) continue;
    const breakNum = Number(item.breakMinutes);
    const breakMinutes = Number.isFinite(breakNum) ? Math.max(0, Math.min(1440, Math.round(breakNum))) : 0;
    const { customHourlyRate, customHourlyRateAgorot } = resolveNullableRatePair(item);
    const dayType = ['regular', 'holiday_eve', 'holiday', 'weekday_only', 'shabbat'].includes(item.dayType)
      ? item.dayType
      : 'regular';
    const entryType = ENTRY_TYPE_IDS.includes(item.entryType) ? item.entryType : 'work';
    out.push({
      id: String(item.id || `tpl-${out.length + 1}`).slice(0, 64),
      name,
      startTime,
      endTime,
      breakMinutes,
      breakPaid: Boolean(item.breakPaid),
      dayType,
      entryType,
      customHourlyRate,
      customHourlyRateAgorot,
      usedCompanyShuttle: item.usedCompanyShuttle === true ? true : item.usedCompanyShuttle === false ? false : null,
      note: String(item.note || '').trim().slice(0, 200),
    });
  }
  return out;
}

/**
 * Sanitize and clamp any partial settings patch to exact Firestore Security Rules bounds.
 * Guarantees client writes never trigger `permission-denied` due to out-of-range inputs or NaN.
 * Synchronizes shekel & integer-agorot money field pairs.
 */
export function clampSettingsPatch(patch = {}) {
  const clean = {};
  if (!patch || typeof patch !== 'object') return clean;
  for (const [key, val] of Object.entries(patch)) {
    if (SETTINGS_BOOLEANS.has(key)) {
      clean[key] = Boolean(val);
    } else if (key in SETTINGS_NUMERIC_BOUNDS) {
      const [min, max] = SETTINGS_NUMERIC_BOUNDS[key];
      const fallback = DEFAULT_SETTINGS[key];
      const parsed = val === '' || val === null || val === undefined ? fallback : Number(val);
      const safe = Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
      clean[key] = key.endsWith('Agorot') ? roundHalfAwayFromZero(safe) : safe;
    } else if (key in SETTINGS_ENUMS) {
      if (SETTINGS_ENUMS[key].includes(val)) {
        clean[key] = val;
      }
    } else if (SETTINGS_DATES.has(key)) {
      const str = String(val ?? '').trim();
      clean[key] = str === '' || isValidYMDString(str) ? str : '';
    } else if (SETTINGS_TIMES.has(key)) {
      const str = String(val ?? '').trim();
      clean[key] = str === '' || HHMM_RE.test(str) ? str : '';
    }
  }

  // Synchronize money field pairs (shekel <-> integer agorot)
  const preferAgorot = Number(patch.schemaVersion) >= 3;
  for (const [shKey, agKey, maxAg] of SETTINGS_MONEY_FIELDS) {
    const hasSh = Object.prototype.hasOwnProperty.call(clean, shKey);
    const hasAg = Object.prototype.hasOwnProperty.call(clean, agKey);
    if (!hasSh && !hasAg) continue;
    const rawAgValid =
      hasAg &&
      patch[agKey] !== '' &&
      patch[agKey] !== null &&
      patch[agKey] !== undefined &&
      Number.isInteger(Number(patch[agKey]));

    if (rawAgValid && (preferAgorot || !hasSh)) {
      const clampedAg = Math.max(0, Math.min(maxAg, clean[agKey]));
      clean[agKey] = clampedAg;
      clean[shKey] = fromAgorot(clampedAg);
    } else if (hasSh) {
      const ag = Math.max(0, Math.min(maxAg, toAgorot(clean[shKey])));
      clean[agKey] = ag;
      clean[shKey] = fromAgorot(ag);
    } else if (hasAg) {
      const clampedAg = Math.max(0, Math.min(maxAg, clean[agKey]));
      clean[agKey] = clampedAg;
      clean[shKey] = fromAgorot(clampedAg);
    }
  }

  return clean;
}

/**
 * Sanitize and validate a shift object so it strictly satisfies firestore.rules before persisting.
 */
export function sanitizeShiftForStorage(rawShift = {}, settings = {}) {
  const s = normalizeSettings(settings);
  const entryType = ENTRY_TYPE_IDS.includes(rawShift.entryType) ? rawShift.entryType : 'work';
  const date = isValidYMDString(String(rawShift.date || '')) ? String(rawShift.date) : getLocalTodayYMD();
  const isLeave = entryType !== 'work';
  const defaultStart = s.employmentSector === 'security' ? '07:00' : '08:00';
  const defaultEnd = s.employmentSector === 'security' ? '16:00' : '17:00';
  const startTime = isLeave
    ? '08:00'
    : HHMM_RE.test(String(rawShift.startTime || ''))
      ? String(rawShift.startTime)
      : defaultStart;
  const endTime = isLeave
    ? '16:24'
    : HHMM_RE.test(String(rawShift.endTime || ''))
      ? String(rawShift.endTime)
      : defaultEnd;
  const rawBreak = Number(rawShift.breakMinutes);
  const breakMinutes = isLeave
    ? 0
    : Number.isFinite(rawBreak)
      ? Math.max(0, Math.min(1440, Math.round(rawBreak)))
      : 0;
  const breakPaid = isLeave ? true : Boolean(rawShift.breakPaid);
  const dayType = !isLeave && ['regular', 'holiday_eve', 'holiday', 'weekday_only', 'shabbat'].includes(rawShift.dayType)
    ? rawShift.dayType
    : 'regular';
  const { customHourlyRate, customHourlyRateAgorot } = resolveNullableRatePair(rawShift);
  const usedCompanyShuttle = isLeave
    ? null
    : rawShift.usedCompanyShuttle === true
      ? true
      : rawShift.usedCompanyShuttle === false
        ? false
        : null;
  const preferredWorkEligible = isLeave ? false : rawShift.preferredWorkEligible !== false;
  const rawPaidH = rawShift.paidHours !== null && rawShift.paidHours !== undefined && rawShift.paidHours !== ''
    ? Number(rawShift.paidHours)
    : NaN;
  const paidHours =
    isLeave && entryType !== 'miluim' && Number.isFinite(rawPaidH) && rawPaidH > 0
      ? Math.round(Math.min(24, rawPaidH) * 100) / 100
      : null;

  const out = {
    id: String(rawShift.id || `sh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`).slice(0, 128),
    date,
    startTime,
    endTime,
    breakMinutes,
    breakPaid,
    dayType,
    entryType,
    customHourlyRate,
    customHourlyRateAgorot,
    usedCompanyShuttle,
    preferredWorkEligible,
    note: String(rawShift.note || '').trim().slice(0, 1000),
  };
  if (paidHours !== null) {
    out.paidHours = paidHours;
  }
  return out;
}

export const PAYSLIP_AUDIT_KEYS = [
  'totalHours',
  'workPay',
  'havraaPay',
  'travelPay',
  'grossTotal',
  'incomeTax',
  'btlTotal',
  'pensionEmployee',
  'khEmployee',
  'netSalary',
  'employerPension',
  'employerSeverance',
  'employerKH',
];

const PAYSLIP_AUDIT_KEY_SET = new Set(PAYSLIP_AUDIT_KEYS);
const AUDIT_MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Validate and sanitize payslip audit comparison inputs stored in localStorage / JSON backups.
 * Guards against prototype pollution, invalid month keys, unknown fields, and non-finite numbers.
 */
export function sanitizePayslipAudit(rawAudit) {
  if (!rawAudit || typeof rawAudit !== 'object' || Array.isArray(rawAudit)) return {};
  const clean = {};
  let count = 0;
  for (const [monthKey, entry] of Object.entries(rawAudit)) {
    if (count >= 240) break;
    if (!AUDIT_MONTH_KEY_RE.test(monthKey)) continue;
    const year = Number(monthKey.slice(0, 4));
    if (year < 2020 || year > 2050) continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;

    const cleanMonth = {};
    for (const [k, v] of Object.entries(entry)) {
      if (!PAYSLIP_AUDIT_KEY_SET.has(k)) continue;
      if (v === '' || v === null || v === undefined || typeof v === 'boolean' || typeof v === 'object') {
        continue;
      }
      const num = Number(v);
      const maxVal = k === 'totalHours' ? 744 : 10000000;
      if (!Number.isFinite(num) || num < 0 || num > maxVal) continue;
      cleanMonth[k] = String(Math.round((num + Number.EPSILON) * 100) / 100);
    }
    if (Object.keys(cleanMonth).length > 0) {
      clean[monthKey] = cleanMonth;
      count += 1;
    }
  }
  return clean;
}

/**
 * Build a complete version 3 JSON backup payload (settings, shifts, custom templates, payslipAudit).
 */
export function buildBackupPayload({
  settings,
  shifts,
  customTemplates,
  payslipAudit,
  exportedAt,
} = {}) {
  return {
    app: 'TomerSalary',
    version: 3,
    exportedAt: exportedAt || new Date().toISOString(),
    settings: normalizeSettings(settings),
    shifts: Array.isArray(shifts) ? shifts : [],
    customTemplates: sanitizeCustomTemplates(customTemplates || []),
    payslipAudit: sanitizePayslipAudit(payslipAudit),
  };
}

/**
 * Parse and sanitize a JSON backup payload (backward compatible with v1/v2/v3 backups and supports v4 trash/templates).
 * Returns null if the payload structure is invalid.
 */
export function parseBackupPayload(parsed, fallbackSettings = DEFAULT_SETTINGS) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.shifts)) {
    return null;
  }
  const validSettings =
    parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
      ? clampSettingsPatch(parsed.settings)
      : null;
  const shiftSettings = validSettings || fallbackSettings;
  const validShifts = parsed.shifts
    .map((sh) => sanitizeShiftForStorage(sh, shiftSettings))
    .filter(Boolean);
  const rawTemplates = Array.isArray(parsed.templates)
    ? parsed.templates
    : Array.isArray(parsed.customTemplates)
      ? parsed.customTemplates
      : Array.isArray(parsed.settings?.customTemplates)
        ? parsed.settings.customTemplates
        : [];
  const validTemplates = sanitizeCustomTemplates(rawTemplates);
  const rawTrashShifts = Array.isArray(parsed.trash?.shifts) ? parsed.trash.shifts : [];
  const rawTrashTemplates = Array.isArray(parsed.trash?.templates) ? parsed.trash.templates : [];
  const validTrashShifts = rawTrashShifts
    .map((sh) => sanitizeShiftForStorage(sh, shiftSettings))
    .filter(Boolean);
  const validTrashTemplates = sanitizeCustomTemplates(rawTrashTemplates);
  const validAudit = sanitizePayslipAudit(parsed.payslipAudit);
  return {
    version: Number(parsed.version || 1),
    settings: validSettings,
    shifts: validShifts,
    templates: validTemplates,
    customTemplates: validTemplates,
    trash: {
      shifts: validTrashShifts,
      templates: validTrashTemplates,
    },
    payslipAudit: validAudit,
    auditMonthCount: Object.keys(validAudit).length,
  };
}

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

  // Enforce strict finite numeric types clamped to safe ranges
  for (const [key, [min, max]] of Object.entries(SETTINGS_NUMERIC_BOUNDS)) {
    const val = coerceFiniteNumber(merged[key], sectorBase[key]);
    merged[key] = Math.max(min, Math.min(max, key.endsWith('Agorot') ? roundHalfAwayFromZero(val) : val));
  }

  // Synchronize money field pairs (prefer integer *Agorot for v3 or when only *Agorot was provided)
  const preferAgorot = Number(safeInput.schemaVersion) >= 3;
  for (const [shKey, agKey, maxAg] of SETTINGS_MONEY_FIELDS) {
    const hasSh = Object.prototype.hasOwnProperty.call(safeInput, shKey);
    const hasAg = Object.prototype.hasOwnProperty.call(safeInput, agKey);
    const agRaw = safeInput[agKey];
    const agValid =
      hasAg &&
      agRaw !== '' &&
      agRaw !== null &&
      agRaw !== undefined &&
      typeof agRaw !== 'boolean' &&
      Number.isInteger(Number(agRaw));

    let ag;
    if (agValid && (preferAgorot || !hasSh)) {
      ag = Math.max(0, Math.min(maxAg, Number(agRaw)));
    } else if (hasSh) {
      ag = Math.max(0, Math.min(maxAg, toAgorot(merged[shKey])));
    } else {
      ag = Math.max(0, Math.min(maxAg, toAgorot(sectorBase[shKey])));
    }
    merged[agKey] = ag;
    merged[shKey] = fromAgorot(ag);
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
  const dailyRateAgorot = toAgorot(dailyRate);
  const days = getSecurityHavraaDays(s.securitySeniorityYears);
  const fullMonthlyHavraaAgorot = mulFractionAgorot(dailyRateAgorot, days, 12);
  const fullMonthlyHavraa = fromAgorot(fullMonthlyHavraaAgorot);

  if (s.employmentSector !== 'security' || !s.securityIncludeHavraa || shiftCount <= 0 || totalRegularMinutes <= 0) {
    return {
      enabled: s.employmentSector === 'security' && Boolean(s.securityIncludeHavraa),
      days,
      dailyRate,
      dailyRateAgorot,
      fullMonthlyHavraa,
      fullMonthlyHavraaAgorot,
      jobScope: 0,
      havraaPay: 0,
      havraaPayAgorot: 0,
    };
  }

  const fullTimeMin = ISRAEL_LABOR_LAW_2026.FULL_TIME_MONTHLY_HOURS * 60;
  const jobScope = Math.min(1, Math.max(0, Number(totalRegularMinutes)) / fullTimeMin);
  const havraaPayAgorot = roundHalfAwayFromZero(jobScope * ((days * dailyRateAgorot) / 12));
  const havraaPay = fromAgorot(havraaPayAgorot);

  return {
    enabled: true,
    days,
    dailyRate,
    dailyRateAgorot,
    fullMonthlyHavraa,
    fullMonthlyHavraaAgorot,
    jobScope: round2(jobScope * 100) / 100,
    havraaPay,
    havraaPayAgorot,
  };
}

/**
 * Parse YYYY-MM-DD into timezone-safe calendar info and UTC day number.
 */
export function parseDateYMD(dateStr) {
  const safeStr = isValidYMDString(String(dateStr || '')) ? String(dateStr) : '2026-01-01';
  const [y, m, d] = safeStr.split('-').map(Number);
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
  const safeDay = Number.isFinite(Number(dayNumber)) ? Math.floor(Number(dayNumber)) : 20454;
  const d = new Date(safeDay * 86400000);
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
  const safeH = Number.isFinite(h) ? Math.max(0, Math.min(23, Math.floor(h))) : 0;
  const safeM = Number.isFinite(m) ? Math.max(0, Math.min(59, Math.floor(m))) : 0;
  return safeH * 60 + safeM;
}

/**
 * Resolve effective base hourly rate from settings.
 */
export function getEffectiveHourlyRate(settings) {
  const s = normalizeSettings(settings);
  if (s.wageType === 'monthly') {
    const divisor = Number(s.monthlyHoursDivisor) > 0 ? Number(s.monthlyHoursDivisor) : 182;
    return fromAgorot(s.monthlySalaryAgorot) / divisor;
  }
  return fromAgorot(s.hourlyRateAgorot);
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
 * - Erev Yom Kippur in 5-day workweek -> 6h (360m, shorter than 7h night shift!)
 * - Night shift (>=2h in 22:00–06:00) -> 7h (420m)
 * - Holiday eve in 6-day workweek -> 7h (420m, Section 2 cap)
 * - Holiday eve in 5-day workweek -> 7h or 8h (configured)
 * - Rest-day eve (Friday for Saturday rest) -> 7h (420m, Section 2 cap for ALL workweeks)
 * - 6-day regular day -> 8h (480m)
 * - 5-day public sector (40h/week) -> 8h (480m)
 * - 5-day 9h contract -> 9h (540m)
 * - 5-day private sector (42h/week) -> 7.6h on shortened day, 8.6h on other days
 */
export function getDailyThresholdMinutes(shift, dayOfWeek, isNightShift, autoHolidayInfo, settings) {
  const isAutoHolidayEve =
    shift.dayType === 'regular' &&
    settings.autoDetectHolidays !== false &&
    autoHolidayInfo?.kind === 'holiday_eve';
  const isHolidayEve = shift.dayType === 'holiday_eve' || isAutoHolidayEve;
  const isErevYomKippur = isHolidayEve && autoHolidayInfo?.id === 'erev_yom_kippur';

  // Erev Yom Kippur statutory 6-hour day in 5-day workplaces takes precedence even over 7h night shift
  if (isErevYomKippur && settings.workweekType !== '6_days') {
    return ISRAEL_LABOR_LAW_2026.DAILY_EREV_YOM_KIPPUR_MIN; // 6h
  }

  if (isNightShift) {
    return ISRAEL_LABOR_LAW_2026.DAILY_NIGHT_SHIFT_MIN; // 7h
  }

  if (isHolidayEve) {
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
 * Default statutory paid daily hours for paid leave entries (vacation / sick / holiday_pay / miluim).
 */
export function getDefaultLeaveDayHours(settings = {}) {
  const s = normalizeSettings(settings);
  if (s.workweekType === '6_days' || s.workweekType === '5_days_40h') return 8;
  // Standard 5-day 42h workweek average daily hours: 42 / 5 = 8.4h
  return 8.4;
}

/**
 * Build raw timing geometry for a shift (or non-work paid leave entry),
 * including real-world Israel DST transitions (+60m fall-back / -60m spring-forward).
 */
function prepareShift(shift, settings) {
  const dateInfo = parseDateYMD(shift.date);
  const autoHolidayInfo = getIsraeliHolidayInfo(shift.date);
  const weekStartDayNumber = dateInfo.dayNumber - dateInfo.dayOfWeek;
  const entryType = ENTRY_TYPE_IDS.includes(shift.entryType) ? shift.entryType : 'work';

  if (entryType !== 'work') {
    const rawPaidH = Number(shift.paidHours);
    const paidHours =
      entryType === 'miluim'
        ? 0
        : Number.isFinite(rawPaidH) && rawPaidH > 0
          ? Math.min(24, rawPaidH)
          : getDefaultLeaveDayHours(settings);
    const paidMinutes = Math.round(paidHours * 60);
    const startAbs = dateInfo.dayNumber * 1440 + 8 * 60;
    return {
      ...shift,
      entryType,
      paidHours,
      dateInfo,
      autoHolidayInfo,
      crossesMidnight: false,
      startAbs,
      endAbs: startAbs + paidMinutes,
      grossMinutes: paidMinutes,
      rawBreakMin: 0,
      isBreakPaid: true,
      unpaidBreakMin: 0,
      netMinutes: paidMinutes,
      breakStartAbs: startAbs,
      breakEndAbs: startAbs,
      nightWindowMinutes: 0,
      isNightShift: false,
      dstDeltaMin: 0,
      workMinuteSequence: [],
      dailyThresholdMin: paidMinutes,
      weekStartDayNumber,
      weekKey: dayNumberToYMD(weekStartDayNumber),
    };
  }

  const startMin = parseTimeHM(shift.startTime);
  let endMin = parseTimeHM(shift.endTime);
  const crossesMidnight = endMin <= startMin;
  if (crossesMidnight) {
    endMin += 1440;
  }

  const startAbs = dateInfo.dayNumber * 1440 + startMin;
  const endAbs = dateInfo.dayNumber * 1440 + endMin;
  const wallMinutes = Math.max(0, endAbs - startAbs);
  const dstDeltaMin = getIsraelDstDeltaMinutes(shift.date, startMin, endMin);

  // Build exact sequence of local wall-clock minutes worked, accounting for Israel DST transitions at 02:00
  const transitionDayStart = (dateInfo.dayNumber + 1) * 1440;
  const rawSequence = [];
  if (dstDeltaMin === 60) {
    // Fall-back (IDT -> IST): 01:00–02:00 occurs twice
    const repeatStart = transitionDayStart + 60;
    const repeatEnd = transitionDayStart + 120;
    for (let m = startAbs; m < endAbs; m++) {
      rawSequence.push(m);
      if (m === repeatEnd - 1 && startAbs <= repeatStart && endAbs >= repeatEnd) {
        for (let r = repeatStart; r < repeatEnd; r++) {
          rawSequence.push(r);
        }
      }
    }
  } else if (dstDeltaMin === -60) {
    // Spring-forward (IST -> IDT): 02:00–03:00 does not exist
    const skipStart = transitionDayStart + 120;
    const skipEnd = transitionDayStart + 180;
    for (let m = startAbs; m < endAbs; m++) {
      if (m >= skipStart && m < skipEnd) continue;
      rawSequence.push(m);
    }
  } else {
    for (let m = startAbs; m < endAbs; m++) {
      rawSequence.push(m);
    }
  }

  const grossMinutes = rawSequence.length;

  // Determine unpaid break minutes safely (guard against NaN / negative)
  const isBreakPaid = shift.breakPaid !== undefined ? Boolean(shift.breakPaid) : Boolean(settings.breakPaid);
  const parsedBreak =
    shift.breakMinutes !== undefined && shift.breakMinutes !== null && shift.breakMinutes !== ''
      ? Number(shift.breakMinutes)
      : Number(settings.defaultBreakMinutes || 0);
  let rawBreakMin = Number.isFinite(parsedBreak) ? Math.max(0, Math.round(parsedBreak)) : 0;

  if (rawBreakMin === 0 && settings.autoBreakOver6h && grossMinutes > 360) {
    const autoB = Number(settings.autoBreakMinutes || 30);
    rawBreakMin = Number.isFinite(autoB) ? Math.max(0, Math.round(autoB)) : 30;
  }

  const unpaidBreakMin = isBreakPaid ? 0 : Math.min(rawBreakMin, grossMinutes);
  const netMinutes = Math.max(0, grossMinutes - unpaidBreakMin);

  // Excise unpaid break around shift midpoint so partial Shabbat/holiday/night windows stay fair
  const breakStartIdx = Math.floor((grossMinutes - unpaidBreakMin) / 2);
  const breakEndIdx = breakStartIdx + unpaidBreakMin;
  const breakStartAbs = startAbs + Math.floor((wallMinutes - Math.min(unpaidBreakMin, wallMinutes)) / 2);
  const breakEndAbs = breakStartAbs + Math.min(unpaidBreakMin, wallMinutes);

  const workMinuteSequence = [];
  let nightWindowMinutes = 0;
  for (let i = 0; i < rawSequence.length; i++) {
    if (i >= breakStartIdx && i < breakEndIdx) continue;
    const absMin = rawSequence[i];
    workMinuteSequence.push(absMin);
    if (isNightWindowMinute(absMin)) nightWindowMinutes++;
  }

  const isNightShift = nightWindowMinutes >= ISRAEL_LABOR_LAW_2026.NIGHT_QUALIFY_MIN;
  const dailyThresholdMin = getDailyThresholdMinutes(shift, dateInfo.dayOfWeek, isNightShift, autoHolidayInfo, settings);

  return {
    ...shift,
    entryType: 'work',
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
    dstDeltaMin,
    workMinuteSequence,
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
    regular100: { minutes: 0, pay: 0, payAgorot: 0, rateMultiplier: 1.0, label: 'רגילות 100%' },
    ot125: { minutes: 0, pay: 0, payAgorot: 0, rateMultiplier: 1.25, label: 'נוספות 125%' },
    ot150: { minutes: 0, pay: 0, payAgorot: 0, rateMultiplier: 1.5, label: 'נוספות 150%' },
    rest150: { minutes: 0, pay: 0, payAgorot: 0, rateMultiplier: 1.5, label: 'שבת/חג 150%' },
    rest175: { minutes: 0, pay: 0, payAgorot: 0, rateMultiplier: 1.75, label: 'שבת/חג 175%' },
    rest200: { minutes: 0, pay: 0, payAgorot: 0, rateMultiplier: 2.0, label: 'שבת/חג 200%' },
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
    (calculatedShifts.length > 0 ? calculatedShifts[calculatedShifts.length - 1].date : getLocalTodayYMD());
  const activeMinWage = getMinimumWageForSettings(settings, effectiveRefYmd);

  const totalBuckets = createEmptyBuckets();
  const uniqueWorkDates = new Set();
  const travelEligibleDates = new Set();
  let workedNetMinutes = 0;

  const leaveSummary = {
    vacationDays: 0,
    sickDays: 0,
    holidayPayDays: 0,
    miluimDays: 0,
    totalLeavePay: 0,
    totalLeavePayAgorot: 0,
  };

  for (const s of calculatedShifts) {
    const isWork = !s.entryType || s.entryType === 'work';
    if (isWork) {
      workedNetMinutes += s.netMinutes;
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
    } else {
      if (s.entryType === 'vacation') leaveSummary.vacationDays += 1;
      else if (s.entryType === 'sick') leaveSummary.sickDays += 1;
      else if (s.entryType === 'holiday_pay') leaveSummary.holidayPayDays += 1;
      else if (s.entryType === 'miluim') leaveSummary.miluimDays += 1;
      const shiftPayAg =
        Number.isFinite(s.totalPayAgorot) ? s.totalPayAgorot : toAgorot(s.totalPay);
      leaveSummary.totalLeavePayAgorot = sumAgorot(leaveSummary.totalLeavePayAgorot, shiftPayAg);
    }
    for (const [k, b] of Object.entries(s.buckets)) {
      totalBuckets[k].minutes += b.minutes;
      const bPayAg = Number.isFinite(b.payAgorot) ? b.payAgorot : toAgorot(b.pay);
      totalBuckets[k].payAgorot = sumAgorot(totalBuckets[k].payAgorot, bPayAg);
    }
  }
  leaveSummary.totalLeavePay = fromAgorot(leaveSummary.totalLeavePayAgorot);

  const totalNetMinutes = calculatedShifts.reduce((acc, s) => acc + s.netMinutes, 0);
  const totalGrossMinutes = calculatedShifts.reduce((acc, s) => acc + s.grossMinutes, 0);
  const totalBreakMinutes = calculatedShifts.reduce((acc, s) => acc + s.unpaidBreakMin, 0);
  const totalWorkPayAgorot = sumAgorot(Object.values(totalBuckets).map((b) => b.payAgorot));
  const totalRegularMinutes = totalBuckets.regular100.minutes + totalBuckets.rest150.minutes;
  const regularBasePayAgorot = sumAgorot(
    calculatedShifts.map((s) =>
      Number.isFinite(s.regularBasePayAgorot) ? s.regularBasePayAgorot : toAgorot(s.regularBasePay),
    ),
  );
  const weekdayRegularPayAgorot = totalBuckets.regular100.payAgorot;

  // Clause 26: optional written monthly global overtime compensation (active only in months with actual worked hours)
  const globalOvertimePayAgorot = workedNetMinutes > 0 ? Math.max(0, settings.globalOvertimePayAgorot) : 0;
  const effectiveWorkPayAgorot = sumAgorot(totalWorkPayAgorot, globalOvertimePayAgorot);
  // Security Severance Split: 8.33% on regular base pay (including 100% base portion of rest150),
  // 6% on overtime + 50% Shabbat/holiday supplement + global OT
  const otAndRestPayAgorot = sumAgorot(
    Math.max(0, totalWorkPayAgorot - regularBasePayAgorot),
    globalOvertimePayAgorot,
  );

  const uniqueDaysWorked = uniqueWorkDates.size;
  const travelDaysWorked = travelEligibleDates.size;
  const shuttleDaysCount = Math.max(0, uniqueDaysWorked - travelDaysWorked);
  let travelPayAgorot = travelDaysWorked * Math.max(0, settings.travelDailyAgorot);
  if (settings.travelMonthlyCapAgorot > 0) {
    travelPayAgorot = Math.min(travelPayAgorot, settings.travelMonthlyCapAgorot);
  }

  const havraa = calculateMonthlyHavraa({
    totalRegularMinutes,
    shiftCount: calculatedShifts.length,
    settings,
  });
  const havraaPayAgorot = havraa.havraaPayAgorot;

  const grandTotalPayAgorot = sumAgorot(effectiveWorkPayAgorot, travelPayAgorot, havraaPayAgorot);
  const totalWorkPay = fromAgorot(totalWorkPayAgorot);
  const globalOvertimePay = fromAgorot(globalOvertimePayAgorot);
  const effectiveWorkPay = fromAgorot(effectiveWorkPayAgorot);
  const regularBasePay = fromAgorot(regularBasePayAgorot);
  const weekdayRegularPay = fromAgorot(weekdayRegularPayAgorot);
  const otAndRestPay = fromAgorot(otAndRestPayAgorot);
  const travelPay = fromAgorot(travelPayAgorot);
  const havraaPay = fromAgorot(havraaPayAgorot);
  const grandTotalPay = fromAgorot(grandTotalPayAgorot);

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
      payAgorot: b.payAgorot,
      pay: fromAgorot(b.payAgorot),
    };
  }

  const netEstimate = calculateIsraeliNetSalary({
    grossTotalAgorot: grandTotalPayAgorot,
    workPayAgorot: effectiveWorkPayAgorot,
    regularBasePayAgorot,
    weekdayRegularPayAgorot: regularBasePayAgorot,
    otAndRestPayAgorot,
    travelPayAgorot,
    havraaPayAgorot,
    totalRegularMinutes,
    referenceYmd: effectiveRefYmd,
    settings,
  });

  // Assemble insights for this subset
  const insights = [];

  if (netEstimate.constantsMeta?.provisional && netEstimate.constantsMeta.provisionalWarning) {
    insights.push({
      id: 'provisional_tax_constants',
      severity: 'warning',
      title: netEstimate.constantsMeta.provisionalWarning,
      detail: netEstimate.constantsMeta.note || 'תקרות ביטוח לאומי ושכר מינימום ממתינים לאימות רשמי.',
    });
  }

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

  // Warn if both globalOvertimePay AND hourly overtime were calculated in the same month
  if (globalOvertimePay > 0 && totalOtMinutes > 0) {
    insights.push({
      id: 'global_ot_overlap',
      severity: 'info',
      title: 'גמול שעות נוספות גלובלי + שעות נוספות בפועל באותו חודש',
      detail: `הוגדר גמול ש"נ גלובלי (${globalOvertimePay.toLocaleString('he-IL')} ₪) ובנוסף חושבו ${(totalOtMinutes / 60).toFixed(1)} שעות נוספות בפועל. ברוב ההסכמים הגמול הגלובלי מחליף תשלום שעתי על ש"נ עד המכסה שסוכמה — ודא שאין כפל.`,
    });
  }

  const overlappingShifts = calculatedShifts.filter((s) => s.overlapWarning);
  if (overlappingShifts.length > 0) {
    insights.push({
      id: 'overlapping_shifts',
      severity: 'warning',
      title: `זוהו ${overlappingShifts.length} משמרות עם חפיפת שעות`,
      detail: 'ישנן שתי משמרות או יותר שהשעות שלהן חופפות זו לזו. בדוק את שעות הכניסה והיציאה כדי למנוע ספירה כפולה של שעות עבודה.',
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
    const over12Shifts = calculatedShifts.filter((s) => (!s.entryType || s.entryType === 'work') && s.netMinutes > ISRAEL_LABOR_LAW_2026.MAX_DAILY_HOURS_LEGAL * 60);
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
    const unpaidBreakShifts = calculatedShifts.filter((s) => (!s.entryType || s.entryType === 'work') && s.unpaidBreakMin > 0);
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
    isValidYMDString(String(settings.employmentStartDate)) &&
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
    leaveSummary,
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
      regularBasePay,
      regularBasePayAgorot,
      weekdayRegularPay,
      weekdayRegularPayAgorot,
      otAndRestPay,
      otAndRestPayAgorot,
      workPay: totalWorkPay,
      workPayAgorot: totalWorkPayAgorot,
      globalOvertimePay,
      globalOvertimePayAgorot,
      travelPay,
      travelPayAgorot,
      havraaPay,
      havraaPayAgorot,
      grandTotalPay,
      grandTotalPayAgorot,
      avgEffectiveHourly: totalNetMinutes > 0 ? round2(effectiveWorkPay / (totalNetMinutes / 60)) : round2(baseHourlyRate),
      fullTimeProgressPct: Math.min(150, Math.round((totalNetMinutes / (workweekConfig.monthlyHours * 60)) * 100)),
      leaveSummary,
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

  // Prepare & sort shifts chronologically (allow leave entries even without startTime/endTime)
  const prepared = shifts
    .filter((s) => s && isValidYMDString(String(s.date || '')) && ((s.entryType && s.entryType !== 'work') || (s.startTime && s.endTime)))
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
        totalPayAgorot: 0,
        hasNightShift: false,
        shiftCount: 0,
        buckets: createEmptyBuckets(),
      });
    }
    return weeklyState.get(weekKey);
  };

  // Track continuous work shifts (< 8h rest or same calendar day)
  let prevEndAbs = null;
  let prevWorkDate = null;
  let prevDailyWorkMin = 0;
  let prevDailyOtMin = 0;
  let prevThresholdMin = 0;

  // Track consecutive sick days (Israeli Sick Pay Law: Day 1=0%, Day 2=50%, Day 3=50%, Day 4+=100%)
  let prevSickDayNumber = null;
  let sickStreak = 0;

  const calculatedShifts = [];
  const { eveDow, restDow, afterRestDow } = getRestDayIndices(settings.restDay);

  for (const shift of prepared) {
    const week = getWeek(shift.weekKey, shift.weekStartDayNumber);
    const buckets = createEmptyBuckets();

    // Per-shift custom base hourly rate override (if provided and > 0)
    const { customHourlyRate: resolvedCustomRate, customHourlyRateAgorot: resolvedCustomRateAg } =
      resolveNullableRatePair(shift);
    const hasCustomRate = resolvedCustomRateAg !== null && resolvedCustomRateAg > 0;
    const shiftBaseHourly = hasCustomRate ? fromAgorot(resolvedCustomRateAg) : baseHourlyRate;
    const shiftBaseHourlyAgorot = hasCustomRate ? resolvedCustomRateAg : toAgorot(baseHourlyRate);

    // --- Handle non-work paid leave entries (vacation / sick / holiday_pay / miluim) ---
    if (shift.entryType !== 'work') {
      const tags = [];
      const warnings = [];
      let payMultiplier = 1.0;
      let sickDayIndex = null;

      if (shift.entryType === 'sick') {
        if (prevSickDayNumber !== null && shift.dateInfo.dayNumber - prevSickDayNumber === 1) {
          sickStreak += 1;
        } else if (prevSickDayNumber !== null && shift.dateInfo.dayNumber === prevSickDayNumber) {
          // Same day duplicate sick entry keeps current streak
        } else {
          sickStreak = 1;
        }
        prevSickDayNumber = shift.dateInfo.dayNumber;
        sickDayIndex = sickStreak;
        payMultiplier = sickStreak === 1 ? 0 : sickStreak <= 3 ? 0.5 : 1.0;
        const pctLbl = `${Math.round(payMultiplier * 100)}%`;
        tags.push({
          id: 'leave_sick',
          label: `יום מחלה #${sickStreak} (${pctLbl})`,
          tone: payMultiplier === 0 ? 'neutral' : 'tertiary',
        });
      } else if (shift.entryType === 'vacation') {
        tags.push({ id: 'leave_vacation', label: 'יום חופשה בתשלום (100%)', tone: 'secondary' });
      } else if (shift.entryType === 'holiday_pay') {
        tags.push({ id: 'leave_holiday_pay', label: 'דמי חג בתשלום (100%)', tone: 'secondary' });
        if (
          settings.employmentStartDate &&
          isValidYMDString(String(settings.employmentStartDate)) &&
          shift.date < addMonthsYMD(String(settings.employmentStartDate), 3)
        ) {
          warnings.push('דמי חג משולמים לפי החוק לעובד שעתי/יומי לאחר 3 חודשי ותק במקום העבודה (אלא אם הוסכם אחרת).');
        }
      } else if (shift.entryType === 'miluim') {
        payMultiplier = 0;
        tags.push({ id: 'leave_miluim', label: 'יום מילואים (+1 יום לחלון מועדפת)', tone: 'primary' });
      }

      const leavePayAgorot = roundHalfAwayFromZero((shift.netMinutes / 60) * shiftBaseHourly * payMultiplier * 100);
      const leavePay = fromAgorot(leavePayAgorot);
      if (payMultiplier > 0) {
        buckets.regular100.minutes = shift.netMinutes;
        buckets.regular100.payAgorot = leavePayAgorot;
        buckets.regular100.pay = leavePay;
      }

      calculatedShifts.push({
        ...shift,
        zmanim: resolveHolidayTimes(shift.date),
        buckets,
        totalPay: leavePay,
        totalPayAgorot: leavePayAgorot,
        baseHourlyRate: round2(shiftBaseHourly),
        baseHourlyRateAgorot: shiftBaseHourlyAgorot,
        hasCustomRate,
        customHourlyRate: hasCustomRate ? fromAgorot(resolvedCustomRateAg) : null,
        customHourlyRateAgorot: hasCustomRate ? resolvedCustomRateAg : null,
        regularBasePay: leavePay,
        regularBasePayAgorot: leavePayAgorot,
        effectiveHourlyRate: round2(shiftBaseHourly * payMultiplier),
        sickDayIndex,
        sickPayRate: shift.entryType === 'sick' ? payMultiplier : null,
        otMinutes: 0,
        dailyOtMinutesInShift: 0,
        weeklyOtMinutesInShift: 0,
        restMinutesCount: 0,
        shabbatMinutesCount: 0,
        statutoryHolidayMinutesCount: 0,
        detectedHolidayNames: [],
        nonStatutoryHolidayName: null,
        restGapMinutes: null,
        shortRestWarning: false,
        overlapWarning: false,
        continuedFromPrevious: false,
        overSecurityDailyLimit: false,
        isErevYomKippur: false,
        activeThresholdMin: shift.dailyThresholdMin,
        tags,
        warnings,
      });
      continue;
    }

    // --- Work shift calculation ---
    let restGapMinutes = null;
    let shortRestWarning = false;
    let overlapWarning = false;
    let continuedFromPrevious = false;
    const isSameCalendarDay = prevWorkDate !== null && shift.date === prevWorkDate;

    if (prevEndAbs !== null) {
      const gap = shift.startAbs - prevEndAbs;
      if (gap < 0) {
        overlapWarning = true;
        continuedFromPrevious = true;
      } else if (gap < ISRAEL_LABOR_LAW_2026.MIN_REST_BETWEEN_SHIFTS_MIN) {
        restGapMinutes = gap;
        shortRestWarning = true;
        if (settings.enforce8hRestRule || isSameCalendarDay) {
          continuedFromPrevious = true;
        }
      } else if (isSameCalendarDay) {
        // Split shift on the same calendar workday accumulates toward the same daily OT threshold
        continuedFromPrevious = true;
      }
    }

    let dailyWorkMin = continuedFromPrevious ? prevDailyWorkMin : 0;
    let dailyOtMin = continuedFromPrevious ? prevDailyOtMin : 0;
    const activeThresholdMin = continuedFromPrevious
      ? Math.min(prevThresholdMin, shift.dailyThresholdMin)
      : shift.dailyThresholdMin;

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

    for (const m of shift.workMinuteSequence) {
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

      // Accumulate minutes into week
      week.buckets[bucketKey].minutes += 1;
    }

    // Compute each bucket's pay once in integer agorot (half away from zero)
    let shiftTotalPayAgorot = 0;
    for (const [k, b] of Object.entries(buckets)) {
      if (b.minutes > 0) {
        const payAgorot = roundHalfAwayFromZero(
          (b.minutes / 60) * shiftEffectiveHourly * b.rateMultiplier * 100,
        );
        b.payAgorot = payAgorot;
        b.pay = fromAgorot(payAgorot);
        shiftTotalPayAgorot = sumAgorot(shiftTotalPayAgorot, payAgorot);
        week.buckets[k].payAgorot = sumAgorot(week.buckets[k].payAgorot, payAgorot);
        week.buckets[k].pay = fromAgorot(week.buckets[k].payAgorot);
      }
    }
    const shiftTotalPay = fromAgorot(shiftTotalPayAgorot);
    const shiftOtMinutes = buckets.ot125.minutes + buckets.ot150.minutes + buckets.rest175.minutes + buckets.rest200.minutes;
    const holidayNameList = Array.from(detectedHolidayNames);

    // Update weekly aggregates
    week.totalMinutes += shift.netMinutes;
    week.totalOtMinutes += shiftOtMinutes;
    week.totalPayAgorot = sumAgorot(week.totalPayAgorot, shiftTotalPayAgorot);
    week.totalPay = fromAgorot(week.totalPayAgorot);
    week.shiftCount += 1;
    if (shift.isNightShift) week.hasNightShift = true;

    // Update continuous shift state (prevEndAbs never moves backwards on enveloped overlaps)
    prevEndAbs = prevEndAbs === null ? shift.endAbs : Math.max(prevEndAbs, shift.endAbs);
    prevWorkDate = shift.date;
    prevDailyWorkMin = dailyWorkMin;
    prevDailyOtMin = dailyOtMin;
    prevThresholdMin = activeThresholdMin;

    // Build descriptive tags for display
    const tags = [];
    if (shift.isNightShift) tags.push({ id: 'night', label: 'משמרת לילה (תקן 7ש׳)', tone: 'secondary' });
    if (shift.dstDeltaMin === 60) {
      tags.push({ id: 'dst_fallback', label: 'מעבר שעון חורף (+1ש׳ בפועל)', tone: 'primary' });
    } else if (shift.dstDeltaMin === -60) {
      tags.push({ id: 'dst_spring', label: 'מעבר שעון קיץ (-1ש׳ בפועל)', tone: 'neutral' });
    }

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
    if (overlapWarning) {
      tags.push({ id: 'overlap', label: 'חפיפת שעות עם משמרת קודמת', tone: 'error' });
    } else if (shortRestWarning) {
      const gapH = (restGapMinutes / 60).toFixed(1);
      tags.push({
        id: 'short_rest',
        label: continuedFromPrevious ? `המשך משמרת (${gapH}ש׳ מנוחה)` : `פחות מ-8ש׳ מנוחה (${gapH}ש׳)`,
        tone: 'error',
      });
    } else if (continuedFromPrevious && isSameCalendarDay) {
      tags.push({ id: 'split_shift', label: 'משמרת מפוצלת (אותו יום)', tone: 'secondary' });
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
    if (overlapWarning) {
      warnings.push('קיימת חפיפת שעות עם משמרת קודמת — בדוק את שעות הכניסה והיציאה כדי למנוע כפילות.');
    }
    let overSecurityDailyLimit = false;
    if (isSecurity) {
      const maxDailyOtH =
        isRestEve || isHolidayEve
          ? SECURITY_SECTOR_LAW_2026.MAX_DAILY_OT_EVE
          : SECURITY_SECTOR_LAW_2026.MAX_DAILY_OT_REGULAR;
      if (dailyOtMin > maxDailyOtH * 60) {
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
    const shiftRegularBasePayAgorot = roundHalfAwayFromZero(
      (shiftRegularMinutes / 60) * shiftEffectiveHourly * 100,
    );
    const shiftRegularBasePay = fromAgorot(shiftRegularBasePayAgorot);

    calculatedShifts.push({
      ...shift,
      zmanim: shiftZmanim,
      buckets,
      totalPay: shiftTotalPay,
      totalPayAgorot: shiftTotalPayAgorot,
      baseHourlyRate: round2(shiftBaseHourly),
      baseHourlyRateAgorot: shiftBaseHourlyAgorot,
      hasCustomRate,
      customHourlyRate: hasCustomRate ? fromAgorot(resolvedCustomRateAg) : null,
      customHourlyRateAgorot: hasCustomRate ? resolvedCustomRateAg : null,
      regularBasePay: shiftRegularBasePay,
      regularBasePayAgorot: shiftRegularBasePayAgorot,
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
      overlapWarning,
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
      totalPayAgorot: w.totalPayAgorot,
      totalPay: fromAgorot(w.totalPayAgorot),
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
  // Scope preview to shifts within ±14 days so typing doesn't recalculate multi-year history
  const refDay = parseDateYMD(candidateShift.date).dayNumber;
  const nearby = existingShifts.filter((s) => {
    if (!s || s.id === candidateShift.id || !s.date) return false;
    const d = parseDateYMD(s.date).dayNumber;
    return Math.abs(d - refDay) <= 14;
  });
  const merged = [...nearby, { ...candidateShift, id: tempId }];
  const result = calculatePayroll(merged, settings, { referenceYmd: candidateShift.date });
  return result.shifts.find((s) => s.id === tempId) || null;
}

export function round2(n) {
  return fromAgorot(toAgorot(n));
}

export function formatMinutesToHM(minutes) {
  const m = Math.max(0, Math.round(Number(minutes || 0)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}:${String(rem).padStart(2, '0')}`;
}

export function formatCurrencyILS(amount) {
  return formatAgorot(toAgorot(amount));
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
