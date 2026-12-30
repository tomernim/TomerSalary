/**
 * Israeli Preferred / Required Work Grant Engine (מענק עבודה נדרשת / מועדפת — 2026)
 *
 * Implements Section 174 of the National Insurance Law (חוק הביטוח הלאומי, סעיף 174):
 * - Official 2026 Full Grant (from 01.01.2026): 11,461 ₪ (50% of soldier daily unemployment rate × 138 days)
 * - Official 2026 Agriculture Partial Grant (4 months / 100 days): 7,641 ₪
 * - Cumulative quantitative criteria:
 *   1) At least 150 credited full workdays (or 100 in unskilled agriculture & packing houses)
 *   2) At least 6 full calendar months (continuous or non-continuous; 4 in agriculture)
 * - Bituach Leumi 5-day workweek conversion rule: working 5 full days in a 5-day workplace week counts as 6 days
 * - Exclusions: vacation, sick leave, unworked holidays, and miluim days do NOT count as workdays
 * - Time windows:
 *   - Start within 12 months of discharge -> exempt from unemployment eligibility check
 *   - Start after 12 months of discharge -> requires unemployment eligibility (12/18 months incl. up to 6m service + miluim)
 *   - Complete within 24 months from discharge + cumulative miluim days served during those 24 months
 *   - Claim submission deadline: up to 42 months (3.5 years) from discharge (Form 1502 + Employer Form 1520)
 * - Unemployment benefit deduction (Section 174(c)): days received in the 11 months before starting reduce grant by days / 138
 * - Security & Guarding rule: recognized ONLY in 6 specific site types (construction, factories, gas stations, hotels,
 *   agricultural farms, packing houses); clerical/office work is disqualified in ALL industries.
 */

import { getIsraeliHolidayInfo, getLocalTodayYMD } from './israeliHolidays.js';

export const PREFERRED_WORK_2026 = {
  sourceUrl: 'https://www.btl.gov.il/benefits/Demobilized_Soldier/Pages/default.aspx',
  verifiedOn: '2026-12-30',
  FULL_GRANT_ILS: 11461,                       // Effective 01.01.2026 (Bituach Leumi)
  AGRICULTURE_PARTIAL_GRANT_ILS: 7641,         // 4 full months / 100 days in agriculture & packing houses
  UNEMPLOYMENT_BENCHMARK_DAYS: 138,            // Section 174(c) denominator for grant & unemployment deduction
  SOLDIER_MIN_DAILY_UNEMPLOYMENT_ILS: 144.62,  // Discharged soldier daily unemployment floor (April 2026)
  TARGET_DAYS_FULL: 150,                       // 150 credited workdays for full grant
  TARGET_MONTHS_FULL: 6,                       // 6 full months (cumulative with 150 days!)
  TARGET_DAYS_AGRICULTURE: 100,                // 100 credited workdays for agriculture partial grant
  TARGET_MONTHS_AGRICULTURE: 4,                // 4 full months for agriculture partial grant
  PARTIAL_UNSUITABLE_MIN_DAYS_21M: 25,         // 25 continuous days in months 1–21 for unsuitable work
  PARTIAL_UNSUITABLE_MIN_MONTHS_LAST_Q: 3,     // 3 continuous months in months 22–24
  FIRST_YEAR_EXEMPT_MONTHS: 12,                // Start within 12m -> no unemployment qualification required
  COMPLETION_WINDOW_MONTHS: 24,                // 24m from discharge (+ cumulative miluim days)
  CLAIM_DEADLINE_MONTHS: 42,                   // 42m (3.5 years) max to submit claim
  MIN_FULL_DAY_MINUTES: 420,                   // 7h net (covers 8h/8.6h regular + 7h night/Friday/eve shifts)
  MIN_FULL_DAY_EREV_YK_MINUTES: 360,           // 6h full statutory day on Erev Yom Kippur
  FIVE_DAY_FULL_WEEK_THRESHOLD: 5,             // 5 full days in a 5-day workplace week -> counts as 6
  FIVE_DAY_FULL_WEEK_CREDIT: 6,
};

export const PREFERRED_SERVICE_TYPES = [
  {
    id: 'idf',
    label: 'משוחרר/ת שירות חובה בצה"ל',
    shortLabel: 'שירות חובה צה"ל',
    eligible: true,
    detail: 'כולל מי ששוחרר לפני תום השירות המלא (לא כולל שירות קבע).',
  },
  {
    id: 'national_24',
    label: 'מסיים/ת 24 חודשי שירות לאומי / אזרחי',
    shortLabel: 'שירות לאומי (24 ח׳)',
    eligible: true,
    detail: 'זכאות מלאה זהה למשוחררי צה"ל לאחר השלמת 24 חודשי שירות.',
  },
  {
    id: 'national_marriage',
    label: 'שירות לאומי (6+ ח׳) שהופסק עקב נישואים',
    shortLabel: 'שירות לאומי (נישואים)',
    eligible: true,
    detail: 'בת שירות לאומי שהשלימה לפחות 6 חודשים ונישאה תוך 30 יום מההפסקה.',
  },
  {
    id: 'not_eligible',
    label: 'איני זכאי/ת (שירות קבע / טרם שוחררתי)',
    shortLabel: 'לא זכאי',
    eligible: false,
    detail: 'המענק מיועד למשוחררי שירות חובה ולמסיימי שירות לאומי-אזרחי בלבד.',
  },
];

export const PREFERRED_WORK_INDUSTRIES = [
  {
    id: 'hotels',
    name: 'בתי מלון וספינות נוסעים (כולל אבטחת מלון / קב"ט)',
    shortName: 'בתי מלון',
    eligible: true,
    securityAllowed: true,
    supportsAgriculturePartial: false,
    examples: 'אבטחת מלון, מלצרות, חדרנות, טבחות, שטיפת כלים, ניקיון ותחזוקה.',
    exclusions: 'לא מוכר: פקידי קבלה, טלפנים, מרכזייה, הנהלת חשבונות או בר/פקידות.',
  },
  {
    id: 'industry',
    name: 'מפעלי תעשייה ובתי מלאכה (כולל אבטחת מפעל)',
    shortName: 'תעשייה ומלאכה',
    eligible: true,
    securityAllowed: true,
    supportsAgriculturePartial: false,
    examples: 'אבטחת מפעל, עבודת ייצור בלתי מקצועית, אריזה, מסגרות, ריתוך, חשמלאות, מכונאות, בתי דפוס.',
    exclusions: 'לא מוכר: פקידות, או עובד מקצועי (כולל הייטק) בעל תעודת מקצוע המועסק במקצועו (אלא אם ברשימה).',
  },
  {
    id: 'construction',
    name: 'אתרי בנייה (כולל אבטחת אתר בנייה ועבודה מקצועית)',
    shortName: 'אתרי בנייה',
    eligible: true,
    securityAllowed: true,
    supportsAgriculturePartial: false,
    examples: 'כל עבודה באתר בנייה (כולל מקצועית), שמירה ואבטחת אתר, ניקיון באתר, התקנת מעליות בבנייה.',
    exclusions: 'לא מוכר: עבודה פקידותית/משרדית.',
  },
  {
    id: 'gas_stations',
    name: 'תחנות דלק (כולל תדלוק ואבטחת תחנה)',
    shortName: 'תחנות דלק',
    eligible: true,
    securityAllowed: true,
    supportsAgriculturePartial: false,
    examples: 'תדלוק, שטיפת רכב, תיקון תקרים, סיכה, אבטחה ושמירה בתחנה.',
    exclusions: 'לא מוכר: חנות נוחות או מסעדה הצמודה לתחנה בלבד, חנות חלפים, פקידות.',
  },
  {
    id: 'agriculture',
    name: 'אתרי גידול חקלאיים ובתי אריזה (מענק חלקי גם ב-4 ח׳ / 100 ימים)',
    shortName: 'חקלאות ובתי אריזה',
    eligible: true,
    securityAllowed: true,
    supportsAgriculturePartial: true,
    examples: 'קטיף, חממות, משתלות גידול, בתי אריזה, נהיגת טרקטור/מלגזה, אבטחת אתר גידול/בית אריזה וניקיון.',
    exclusions: 'לא מוכר: אבטחת יישוב חקלאי, חנות פרחים/מכירה בלבד, פקידות.',
  },
  {
    id: 'caregiving',
    name: 'טיפול וסיוע אישי לאנשים עם מוגבלות',
    shortName: 'טיפול באנשים עם מוגבלות',
    eligible: true,
    securityAllowed: false,
    supportsAgriculturePartial: false,
    examples: 'סיוע אישי והשגחה בבית המטופל (עם זכאות לגמלת שירותים מיוחדים/סיעוד/ילד נכה) או במוסד שיקומי/סיעודי.',
    exclusions: 'לא מוכר: טיפול בבן משפחה, עבודות משק בית בלבד, אבטחה. נדרש טופס אישור העסקה ייעודי.',
  },
  {
    id: 'security_non_eligible',
    name: 'אבטחה / שמירה באתר שאינו מוכר (קניון, בי"ס, משרד, בנק, בי"ח, יישוב)',
    shortName: 'אבטחה (אתר לא מוכר)',
    eligible: false,
    securityAllowed: false,
    supportsAgriculturePartial: false,
    examples: 'קניונים, מוסדות חינוך, בתי חולים, משרדים ממשלתיים, בנקים, אבטחת יישובים חקלאיים או קצא"א.',
    exclusions: 'אבטחה מוכרת למועדפת רק ב-6 מקומות: אתרי בנייה, מפעלי תעשייה, תחנות דלק, מלונות, אתרי גידול חקלאיים ובתי אריזה.',
  },
];

export const DEFAULT_PREFERRED_WORK_SETTINGS = {
  preferredWorkEnabled: true,
  preferredServiceType: 'idf',
  preferredDischargeDate: '',
  preferredIndustry: 'hotels',
  preferredIsClerical: false,
  preferredMiluimDays: 0,
  preferredUnemploymentDays: 0,
  preferredPriorDays: 0,
  preferredPriorMonths: 0,
  preferredPriorStartDate: '',
  preferredCount5As6: true,
  preferredYear2UnemploymentEligible: false,
};

function round1(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 10) / 10;
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function isValidYMD(str) {
  return typeof str === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str);
}

function parseYMDParts(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d);
  const dateObj = new Date(utcMs);
  return {
    year: y,
    month: m,
    day: d,
    dayOfWeek: dateObj.getUTCDay(), // 0=Sun..6=Sat
    dayNumber: Math.floor(utcMs / 86400000),
  };
}

function dayNumToYMD(dayNumber) {
  const d = new Date(dayNumber * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addMonthsYMD(ymd, monthsToAdd) {
  if (!isValidYMD(ymd)) return null;
  const { year, month, day } = parseYMDParts(ymd);
  const totalMonths = year * 12 + (month - 1) + Number(monthsToAdd || 0);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function addDaysYMD(ymd, daysToAdd) {
  if (!isValidYMD(ymd)) return null;
  const { dayNumber } = parseYMDParts(ymd);
  return dayNumToYMD(dayNumber + Math.round(Number(daysToAdd || 0)));
}

export function diffDaysYMD(fromYmd, toYmd) {
  if (!isValidYMD(fromYmd) || !isValidYMD(toYmd)) return null;
  return parseYMDParts(toYmd).dayNumber - parseYMDParts(fromYmd).dayNumber;
}

function getDaysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseHM(timeStr) {
  const [h, m] = String(timeStr || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Compute net working minutes for a raw shift if not pre-calculated by calculatePayroll().
 */
function resolveShiftNetMinutes(shift, settings) {
  if (typeof shift.netMinutes === 'number' && Number.isFinite(shift.netMinutes)) {
    return Math.max(0, shift.netMinutes);
  }
  const startMin = parseHM(shift.startTime);
  let endMin = parseHM(shift.endTime);
  if (endMin <= startMin) endMin += 1440;
  const grossMinutes = Math.max(0, endMin - startMin);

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
  return Math.max(0, grossMinutes - unpaidBreakMin);
}

/**
 * Count Sunday–Thursday workdays in a given calendar month (for 5-day full-month cap calculation).
 */
function countSunThuWeekdaysInMonth(year, month) {
  const days = getDaysInMonth(year, month);
  let count = 0;
  for (let d = 1; d <= days; d++) {
    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    if (dow >= 0 && dow <= 4) count++;
  }
  return count;
}

/**
 * Calculate comprehensive Preferred Work Grant (מענק עבודה מועדפת / נדרשת) progress,
 * criteria checklist, time windows, monthly Form-1520 table, and completion forecast.
 *
 * @param {Object} params
 * @param {Array} params.shifts - All user shifts (raw or calculatedShifts from calculatePayroll)
 * @param {Object} [params.settings={}] - App & preferred work settings
 * @param {string} [params.todayYmd] - Reference date YYYY-MM-DD (defaults to Israel local today)
 */
export function calculatePreferredWorkProgress({
  shifts = [],
  settings: userSettings = {},
  todayYmd = null,
}) {
  const s = { ...DEFAULT_PREFERRED_WORK_SETTINGS, ...userSettings };
  const refToday = isValidYMD(todayYmd) ? todayYmd : getLocalTodayYMD();

  const serviceInfo =
    PREFERRED_SERVICE_TYPES.find((t) => t.id === s.preferredServiceType) || PREFERRED_SERVICE_TYPES[0];
  const industryInfo =
    PREFERRED_WORK_INDUSTRIES.find((ind) => ind.id === s.preferredIndustry) || PREFERRED_WORK_INDUSTRIES[0];

  const isClerical = Boolean(s.preferredIsClerical);
  const serviceEligible = serviceInfo.eligible;
  const securityIndustryMismatch = s.employmentSector === 'security' && !industryInfo.securityAllowed;
  const industryEligible = industryInfo.eligible && !isClerical && !securityIndustryMismatch;
  const supportsAgriculturePartial = industryInfo.supportsAgriculturePartial && !isClerical && !securityIndustryMismatch;

  const dischargeDate = isValidYMD(s.preferredDischargeDate) ? s.preferredDischargeDate : null;
  const manualMiluimDays = Math.max(0, Math.round(Number(s.preferredMiluimDays || 0)));

  // Auto-count unique logged Miluim days (entryType === 'miluim') occurring on/after discharge date
  const loggedMiluimDateSet = new Set();
  for (const sh of shifts) {
    if (!sh || sh.entryType !== 'miluim' || !isValidYMD(sh.date)) continue;
    if (dischargeDate && sh.date < dischargeDate) continue;
    loggedMiluimDateSet.add(sh.date);
  }
  const loggedMiluimDays = loggedMiluimDateSet.size;
  const miluimDays = manualMiluimDays + loggedMiluimDays;

  const unemploymentDays = Math.min(
    PREFERRED_WORK_2026.UNEMPLOYMENT_BENCHMARK_DAYS,
    Math.max(0, Math.round(Number(s.preferredUnemploymentDays || 0))),
  );
  const priorDays = Math.max(0, Math.round(Number(s.preferredPriorDays || 0)));
  const priorMonths = Math.max(0, round2(Number(s.preferredPriorMonths || 0)));
  const priorStartDate = isValidYMD(s.preferredPriorStartDate) ? s.preferredPriorStartDate : null;

  // Time windows from discharge date
  const year1Deadline = dischargeDate ? addMonthsYMD(dischargeDate, PREFERRED_WORK_2026.FIRST_YEAR_EXEMPT_MONTHS) : null;
  const baseCompletionDeadline = dischargeDate ? addMonthsYMD(dischargeDate, PREFERRED_WORK_2026.COMPLETION_WINDOW_MONTHS) : null;
  const completionDeadline = baseCompletionDeadline ? addDaysYMD(baseCompletionDeadline, miluimDays) : null;
  const claimDeadline = dischargeDate ? addMonthsYMD(dischargeDate, PREFERRED_WORK_2026.CLAIM_DEADLINE_MONTHS) : null;

  const daysUntilYear1Deadline = year1Deadline ? diffDaysYMD(refToday, year1Deadline) : null;
  const daysUntilCompletionDeadline = completionDeadline ? diffDaysYMD(refToday, completionDeadline) : null;
  const daysUntilClaimDeadline = claimDeadline ? diffDaysYMD(refToday, claimDeadline) : null;
  const isCompletionWindowExpired = completionDeadline ? refToday > completionDeadline : false;
  const isClaimWindowExpired = claimDeadline ? refToday > claimDeadline : false;

  // Grant amount calculation (Section 174(c): 11,461 ₪ reduced by unemploymentDays / 138)
  const unempFactor =
    (PREFERRED_WORK_2026.UNEMPLOYMENT_BENCHMARK_DAYS - unemploymentDays) /
    PREFERRED_WORK_2026.UNEMPLOYMENT_BENCHMARK_DAYS;
  const estimatedFullGrant = Math.round(PREFERRED_WORK_2026.FULL_GRANT_ILS * unempFactor);
  const estimatedAgricultureGrant = Math.round(PREFERRED_WORK_2026.AGRICULTURE_PARTIAL_GRANT_ILS * unempFactor);
  const unemploymentDeductionILS = PREFERRED_WORK_2026.FULL_GRANT_ILS - estimatedFullGrant;

  // Aggregate logged WORK shifts by unique calendar date (leave/sick/vacation/miluim do NOT count toward 150 workdays)
  const dateMap = new Map();
  let excludedOptOutShifts = 0;
  let excludedBeforeDischargeShifts = 0;
  let excludedAfterDeadlineShifts = 0;
  let excludedLeaveShifts = 0;

  for (const sh of shifts) {
    if (!sh || !isValidYMD(sh.date)) continue;

    if (sh.entryType && sh.entryType !== 'work') {
      excludedLeaveShifts++;
      continue;
    }

    if (!sh.startTime || !sh.endTime) continue;

    if (sh.preferredWorkEligible === false) {
      excludedOptOutShifts++;
      continue;
    }
    if (dischargeDate && sh.date < dischargeDate) {
      excludedBeforeDischargeShifts++;
      continue;
    }
    if (completionDeadline && sh.date > completionDeadline) {
      excludedAfterDeadlineShifts++;
      continue;
    }

    const netMin = resolveShiftNetMinutes(sh, s);
    if (netMin <= 0) continue;

    if (!dateMap.has(sh.date)) {
      dateMap.set(sh.date, {
        date: sh.date,
        netMinutes: 0,
        shiftCount: 0,
      });
    }
    const entry = dateMap.get(sh.date);
    entry.netMinutes += netMin;
    entry.shiftCount += 1;
  }

  // Classify each unique calendar date as full qualifying day vs short/partial day
  const sortedDates = Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const qualifyingDates = [];
  const partialShortDates = [];

  for (const d of sortedDates) {
    const holInfo = getIsraeliHolidayInfo(d.date);
    const minRequiredMin =
      holInfo?.id === 'erev_yom_kippur' && s.workweekType !== '6_days'
        ? PREFERRED_WORK_2026.MIN_FULL_DAY_EREV_YK_MINUTES
        : PREFERRED_WORK_2026.MIN_FULL_DAY_MINUTES;

    if (d.netMinutes >= minRequiredMin) {
      const parts = parseYMDParts(d.date);
      const weekKey = dayNumToYMD(parts.dayNumber - parts.dayOfWeek);
      qualifyingDates.push({
        ...d,
        ...parts,
        monthKey: d.date.slice(0, 7),
        weekKey,
      });
    } else {
      partialShortDates.push({
        ...d,
        monthKey: d.date.slice(0, 7),
      });
    }
  }

  // Apply Bituach Leumi 5-day-workweek -> 6-day credit rule per Sunday-Saturday week
  const apply5To6 = s.preferredCount5As6 !== false && s.workweekType !== '6_days';
  const weekGroups = new Map();
  for (const qd of qualifyingDates) {
    if (!weekGroups.has(qd.weekKey)) {
      weekGroups.set(qd.weekKey, []);
    }
    weekGroups.get(qd.weekKey).push(qd);
  }

  let fiveToSixBonusDays = 0;
  const bonusByMonth = new Map();
  for (const [, daysInWeek] of weekGroups.entries()) {
    if (apply5To6 && daysInWeek.length === PREFERRED_WORK_2026.FIVE_DAY_FULL_WEEK_THRESHOLD) {
      fiveToSixBonusDays += 1;
      // Credit the +1 week completion bonus to the month of the 5th day in that week
      const fifthDayMonth = daysInWeek[daysInWeek.length - 1].monthKey;
      bonusByMonth.set(fifthDayMonth, (bonusByMonth.get(fifthDayMonth) || 0) + 1);
    }
  }

  // Build monthly breakdown (useful for Bituach Leumi Employer Form 1520!)
  const monthMap = new Map();
  const ensureMonth = (monthKey) => {
    if (!monthMap.has(monthKey)) {
      const [yr, mo] = monthKey.split('-').map(Number);
      monthMap.set(monthKey, {
        monthKey,
        year: yr,
        month: mo,
        actualFullDays: 0,
        bonus5To6Days: 0,
        creditedDays: 0,
        partialShortDays: 0,
        totalNetMinutes: 0,
        monthFraction: 0,
      });
    }
    return monthMap.get(monthKey);
  };

  for (const qd of qualifyingDates) {
    const m = ensureMonth(qd.monthKey);
    m.actualFullDays += 1;
    m.totalNetMinutes += qd.netMinutes;
  }
  for (const pd of partialShortDates) {
    const m = ensureMonth(pd.monthKey);
    m.partialShortDays += 1;
    m.totalNetMinutes += pd.netMinutes;
  }
  for (const [mk, bonus] of bonusByMonth.entries()) {
    const m = ensureMonth(mk);
    m.bonus5To6Days += bonus;
  }

  const monthlyBreakdown = Array.from(monthMap.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((m) => {
      const creditedDays = m.actualFullDays + m.bonus5To6Days;
      const daysInCalendarMonth = getDaysInMonth(m.year, m.month);
      const sunThuCount = apply5To6 ? countSunThuWeekdaysInMonth(m.year, m.month) : 25;
      // Full month threshold: 24 credited days in Feb OR 30-day months starting on Friday (only 20 Sun-Thu weekdays -> max 20+4=24), else 25
      const fullMonthDaysCap = daysInCalendarMonth <= 29 || (apply5To6 && sunThuCount <= 20) ? 24 : 25;
      const monthFraction = Math.min(1, creditedDays / fullMonthDaysCap);
      const totalDaysWithShifts = m.actualFullDays + m.partialShortDays;
      const avgHoursPerDay =
        totalDaysWithShifts > 0 ? round1(m.totalNetMinutes / 60 / totalDaysWithShifts) : 0;

      return {
        ...m,
        creditedDays,
        totalNetHours: round1(m.totalNetMinutes / 60),
        avgHoursPerDay,
        monthFraction: round2(monthFraction),
      };
    });

  const loggedActualFullDays = qualifyingDates.length;
  const loggedCreditedDays = loggedActualFullDays + fiveToSixBonusDays;
  const totalCreditedDays = loggedCreditedDays + priorDays;

  const loggedFullMonths = round2(monthlyBreakdown.reduce((acc, m) => acc + m.monthFraction, 0));
  const totalFullMonths = round2(loggedFullMonths + priorMonths);

  // Earliest eligible preferred work date (for Year-1 start check)
  const firstLoggedDate = qualifyingDates.length > 0 ? qualifyingDates[0].date : null;
  const lastLoggedDate = qualifyingDates.length > 0 ? qualifyingDates[qualifyingDates.length - 1].date : null;
  const validPriorStart =
    priorStartDate && (!dischargeDate || priorStartDate >= dischargeDate) ? priorStartDate : null;
  let firstWorkDate = firstLoggedDate;
  if (validPriorStart && (!firstWorkDate || validPriorStart < firstWorkDate)) {
    firstWorkDate = validPriorStart;
  }

  // Year-1 Start Rule (starting within 12m of discharge exempts from unemployment eligibility requirement)
  let startedWithinFirstYear = null; // null = unknown (no discharge date or no work started yet)
  let unemploymentRuleStatus = 'pending'; // 'exempt' | 'met' | 'required_unconfirmed' | 'pending'
  if (dischargeDate) {
    if (firstWorkDate) {
      startedWithinFirstYear = firstWorkDate <= year1Deadline;
      if (startedWithinFirstYear) {
        unemploymentRuleStatus = 'exempt';
      } else {
        unemploymentRuleStatus = s.preferredYear2UnemploymentEligible ? 'met' : 'required_unconfirmed';
      }
    } else if (refToday <= year1Deadline) {
      unemploymentRuleStatus = 'pending_year1';
    } else {
      startedWithinFirstYear = false;
      unemploymentRuleStatus = s.preferredYear2UnemploymentEligible ? 'met' : 'required_unconfirmed';
    }
  }

  // Progress percentages (Full 150d / 6m AND Agriculture 100d / 4m)
  const targetDays = PREFERRED_WORK_2026.TARGET_DAYS_FULL;
  const targetMonths = PREFERRED_WORK_2026.TARGET_MONTHS_FULL;

  const remainingDaysFull = Math.max(0, targetDays - totalCreditedDays);
  const remainingMonthsFull = Math.max(0, round2(targetMonths - totalFullMonths));

  const daysProgressPct = Math.min(100, round1((totalCreditedDays / targetDays) * 100));
  const monthsProgressPct = Math.min(100, round1((totalFullMonths / targetMonths) * 100));
  // Overall completion reflects BOTH cumulative requirements (days AND 6 full months)
  const overallProgressPct = Math.min(daysProgressPct, monthsProgressPct);

  const remainingDaysAgriculture = Math.max(0, PREFERRED_WORK_2026.TARGET_DAYS_AGRICULTURE - totalCreditedDays);
  const remainingMonthsAgriculture = Math.max(0, round2(PREFERRED_WORK_2026.TARGET_MONTHS_AGRICULTURE - totalFullMonths));

  // Pace & Projected Completion Date
  let avgCreditedDaysPerMonth = 0;
  let projectedCompletionDate = null;
  let onTrackForDeadline = null;

  if (remainingDaysFull === 0 && remainingMonthsFull === 0) {
    projectedCompletionDate = lastLoggedDate || refToday;
    if (completionDeadline) {
      onTrackForDeadline = projectedCompletionDate <= completionDeadline;
    }
  } else if (loggedCreditedDays > 0 && monthlyBreakdown.length > 0) {
    // Use actual weekly pace only once >= 2 active weeks exist; during Week 1 assume full-time (~5.75 credited/wk ≈ 25/mo)
    const activeWeekCount = weekGroups.size;
    const avgCreditedPerWeek =
      activeWeekCount >= 2 ? loggedCreditedDays / activeWeekCount : Math.max(loggedCreditedDays, 5.75);
    avgCreditedDaysPerMonth = round1(Math.min(30, avgCreditedPerWeek * 4.33));

    if (avgCreditedPerWeek > 0) {
      const calendarDaysForRemainingDays = Math.ceil((remainingDaysFull / avgCreditedPerWeek) * 7);
      const calendarDaysForRemainingMonths = Math.ceil(remainingMonthsFull * 30.44);
      const projectedDaysNeeded = Math.max(calendarDaysForRemainingDays, calendarDaysForRemainingMonths);
      const anchorDate = lastLoggedDate && lastLoggedDate > refToday ? lastLoggedDate : refToday;
      projectedCompletionDate = addDaysYMD(anchorDate, projectedDaysNeeded);
    }

    if (completionDeadline && projectedCompletionDate) {
      onTrackForDeadline = projectedCompletionDate <= completionDeadline;
    }
  }

  // Overall eligibility verdicts (require dischargeDate so statutory 12m/24m/42m windows are verified)
  const quantitativeFullMet = remainingDaysFull === 0 && remainingMonthsFull === 0;
  const quantitativeAgriMet =
    supportsAgriculturePartial && remainingDaysAgriculture === 0 && remainingMonthsAgriculture === 0;

  const isEligibleFull =
    Boolean(dischargeDate) &&
    serviceEligible &&
    industryEligible &&
    quantitativeFullMet &&
    !isClaimWindowExpired &&
    unemploymentRuleStatus !== 'required_unconfirmed' &&
    estimatedFullGrant > 0;

  const isEligibleAgriculturePartial =
    Boolean(dischargeDate) &&
    serviceEligible &&
    quantitativeAgriMet &&
    !isClaimWindowExpired &&
    unemploymentRuleStatus !== 'required_unconfirmed' &&
    estimatedAgricultureGrant > 0;

  // Value accrued proportionally so far (informational motivation metric)
  const valuePerCreditedDay = round2(estimatedFullGrant / targetDays);
  const accruedValueILS = Math.min(
    estimatedFullGrant,
    Math.round((Math.min(totalCreditedDays, targetDays) / targetDays) * estimatedFullGrant),
  );

  // Build live 5-criterion eligibility checklist
  const criteria = [
    {
      id: 'service_status',
      title: '1. זכאות אישית (שחרור משירות חובה / לאומי)',
      status: serviceEligible ? 'pass' : 'fail',
      summary: serviceInfo.shortLabel,
      detail: serviceInfo.detail,
    },
    {
      id: 'industry_role',
      title: '2. ענף ותפקיד מוכרים כעבודה נדרשת',
      status: industryEligible ? 'pass' : 'fail',
      summary: isClerical
        ? 'עבודה פקידותית (לא מוכר)'
        : securityIndustryMismatch
          ? 'אבטחה בענף זה אינה מוכרת'
          : industryInfo.shortName,
      detail: isClerical
        ? 'עבודה פקידותית/משרדית (קבלה, מזכירות, הנה"ח, מרכזייה) אינה מוכרת כעבודה מועדפת באף ענף.'
        : securityIndustryMismatch
          ? 'עבודת אבטחה ושמירה אינה מוכרת בענף זה — אבטחה מוכרת רק באתרי בנייה, מפעלים, תחנות דלק, בתי מלון, חקלאות ובתי אריזה.'
          : industryEligible
            ? `${industryInfo.examples} (${industryInfo.exclusions})`
            : industryInfo.exclusions,
    },
    {
      id: 'workdays_quota',
      title: '3. מכסת ימי עבודה מלאים (150 ימים מוכרים)',
      status: remainingDaysFull === 0 ? 'pass' : totalCreditedDays > 0 ? 'progress' : 'pending',
      summary: `${totalCreditedDays} / ${targetDays} ימים (${daysProgressPct}%)`,
      detail:
        `${loggedActualFullDays} ימים מלאים מהמשמרות` +
        (fiveToSixBonusDays > 0 ? ` + ${fiveToSixBonusDays} ימי המרת שבוע 5→6` : '') +
        (priorDays > 0 ? ` + ${priorDays} ימים קודמים` : '') +
        (partialShortDates.length > 0
          ? ` · שים לב: ${partialShortDates.length} ימים קצרים מ-7 ש׳ לא נספרו כימי משרה מלאה.`
          : ' · ימי חופשה, מחלה ומילואים לא נספרים.'),
    },
    {
      id: 'full_months',
      title: '4. משך תקופת עבודה (6 חודשים מלאים — תנאי מצטבר)',
      status: remainingMonthsFull === 0 ? 'pass' : totalFullMonths > 0 ? 'progress' : 'pending',
      summary: `${totalFullMonths.toFixed(1)} / ${targetMonths} חודשים (${monthsProgressPct}%)`,
      detail:
        remainingDaysFull === 0 && remainingMonthsFull > 0
          ? `השלמת כבר ${totalCreditedDays} ימי עבודה, אך לפי ביטוח לאומי חובה להשלים גם 6 חודשים מלאים (נותרו כ-${remainingMonthsFull.toFixed(1)} חודשים).`
          : 'חובה להשלים לפחות 6 חודשים מלאים (רצופים או לא רצופים; ניתן לשלב בין מעסיקים וענפים מוכרים).',
    },
    {
      id: 'time_windows',
      title: '5. חלונות זמן (שנה ראשונה, שנתיים+מילואים ו-42 ח׳ לתביעה)',
      status: !dischargeDate
        ? 'pending'
        : isClaimWindowExpired || (isCompletionWindowExpired && !quantitativeFullMet && !quantitativeAgriMet)
          ? 'fail'
          : unemploymentRuleStatus === 'required_unconfirmed' || onTrackForDeadline === false
            ? 'warning'
            : 'pass',
      summary: !dischargeDate
        ? 'יש להזין תאריך שחרור'
        : isClaimWindowExpired
          ? 'חלפו 42 חודשים מהשחרור'
          : unemploymentRuleStatus === 'exempt'
            ? 'התחלה בשנה ה-1 (פטור מאכשרת אבטלה)'
            : unemploymentRuleStatus === 'required_unconfirmed'
              ? 'התחלה אחרי שנה — נדרשת זכאות לאבטלה'
              : `יעד השלמה: ${completionDeadline}`,
      detail: !dischargeDate
        ? 'הזן את תאריך השחרור כדי לחשב אוטומטית את תום השנה הראשונה, יעד 24 החודשים (+מילואים) ומועד הגשת התביעה (42 חודשים).'
        : isClaimWindowExpired
          ? `המועד האחרון להגשת התביעה (42 חודשים מהשחרור) היה ${claimDeadline}.`
          : unemploymentRuleStatus === 'required_unconfirmed'
            ? `התחלת לעבוד אחרי ${year1Deadline} (מעל שנה מהשחרור) — נדרשת זכאות לדמי אבטלה ביום תחילת העבודה (12 ח׳ עבודה מתוך 18, כולל עד 6 ח׳ שירות חובה + מילואים) וצירוף תלושי 18 חודשים.`
            : `חלון השלמה עד ${completionDeadline}${miluimDays > 0 ? ` (כולל הארכת ${miluimDays} ימי מילואים${loggedMiluimDays > 0 ? `, מתוכם ${loggedMiluimDays} מהיומן` : ''})` : ''} · הגשת תביעה עד ${claimDeadline}.`,
    },
  ];

  // Overall status headline for UI badge
  let overallStatus = 'in_progress';
  let statusLabel = 'בתהליך צבירה';
  if (!serviceEligible || !industryEligible) {
    overallStatus = 'ineligible';
    statusLabel = !serviceEligible
      ? 'לא עומד בתנאי שירות'
      : isClerical
        ? 'תפקיד פקידותי לא מוכר'
        : 'ענף / אתר לא מוכר';
  } else if (isClaimWindowExpired) {
    overallStatus = 'expired';
    statusLabel = 'חלף מועד הגשת התביעה (42 ח׳)';
  } else if (isEligibleFull) {
    overallStatus = 'eligible_full';
    statusLabel = 'זכאי/ת למענק המלא — ניתן להגיש תביעה!';
  } else if (isEligibleAgriculturePartial) {
    overallStatus = 'eligible_partial';
    statusLabel = 'זכאי/ת למענק חלקי בחקלאות (4 ח׳ / 100 ימים)';
  } else if (isCompletionWindowExpired) {
    overallStatus = 'expired';
    statusLabel = 'חלון 24 החודשים (+מילואים) הסתיים';
  } else if (!dischargeDate) {
    overallStatus = 'needs_setup';
    statusLabel = 'הזן תאריך שחרור לחישוב מלא';
  } else if (unemploymentRuleStatus === 'required_unconfirmed') {
    overallStatus = 'warning';
    statusLabel = 'נדרש אימות זכאות לדמי אבטלה';
  }

  // Warnings / smart tips specific to user's data
  const alerts = [];
  if (s.employmentSector === 'security' && securityIndustryMismatch) {
    alerts.push({
      severity: 'warning',
      title: 'אתר האבטחה / הענף שנבחר אינו מזכה במענק עבודה מועדפת',
      detail:
        'לפי ביטוח לאומי, אבטחה ושמירה מוכרות רק באתרי בנייה, מפעלי תעשייה, תחנות דלק, בתי מלון, אתרי גידול חקלאיים ובתי אריזה — ולא בקניונים, בתי ספר, בתי חולים, בנקים, משרדים, טיפול באנשים עם מוגבלות או יישובים חקלאיים.',
    });
  }
  if (s.employmentSector === 'security' && industryEligible && industryInfo.securityAllowed) {
    alerts.push({
      severity: 'info',
      title: 'טיפ חשוב למאבטחים המועסקים דרך חברת שמירה',
      detail:
        'ודא שבטופס אישור המעסיק (בל/1520) מצוין במפורש האתר הפיזי שבו הוצבת (למשל בית מלון / מפעל / אתר בנייה), ולא רק כתובת משרדי חברת השמירה.',
    });
  }
  if (remainingDaysFull === 0 && remainingMonthsFull > 0 && industryEligible && serviceEligible) {
    alerts.push({
      severity: 'warning',
      title: 'השלמת 150 ימים — אך טרם הושלמו 6 חודשים מלאים!',
      detail: `לפי הנהלים הרשמיים של הביטוח הלאומי, גם לאחר 150 ימי עבודה לא ניתן לקבל את המענק לפני השלמת 6 חודשים מלאים (חסרים כ-${remainingMonthsFull.toFixed(1)} חודשים).`,
    });
  }
  if (partialShortDates.length > 0) {
    alerts.push({
      severity: 'info',
      title: `${partialShortDates.length} ימי עבודה קצרים מ-7 שעות לא נספרו במכסה`,
      detail:
        'ביטוח לאומי דורש עבודה במשרה מלאה הנהוגה בענף (ככלל 8 שעות ביום, או 7 שעות בלילה/ערב מנוחה). משמרות קצרות יותר עלולות שלא להיחשב כיום מלא.',
    });
  }
  if (excludedBeforeDischargeShifts > 0) {
    alerts.push({
      severity: 'info',
      title: `${excludedBeforeDischargeShifts} משמרות לפני תאריך השחרור לא נכללו`,
      detail: 'רק ימי עבודה שבוצעו מיום השחרור משירות החובה/לאומי ואילך נספרים לטובת המענק.',
    });
  }
  if (excludedAfterDeadlineShifts > 0) {
    alerts.push({
      severity: 'warning',
      title: `${excludedAfterDeadlineShifts} משמרות לאחר תום חלון ה-24 חודשים (+מילואים) לא נכללו`,
      detail: `תאריך הגג לצבירת ימי עבודה היה ${completionDeadline}. אם שירתת במילואים במהלך השנתיים, הזן את ימי המילואים להארכת החלון.`,
    });
  }
  if (onTrackForDeadline === false && !quantitativeFullMet && !isCompletionWindowExpired) {
    alerts.push({
      severity: 'warning',
      title: 'בקצב המשמרות הנוכחי קיים סיכון לפספוס מועד היעד',
      detail: `הסיום המשוער (${projectedCompletionDate}) חורג מתום חלון הזכאות (${completionDeadline}). שקול להגביר תדירות משמרות או לוודא שהוזנו כל ימי המילואים.`,
    });
  }
  if (unemploymentDays > 0) {
    alerts.push({
      severity: 'info',
      title: `קיזוז דמי אבטלה: הופחתו ${unemploymentDeductionILS.toLocaleString('he-IL')} ₪ מהמענק`,
      detail: `לפי סעיף 174(ג), קבלת ${unemploymentDays} ימי דמי אבטלה ב-11 החודשים שקדמו לתחילת העבודה המועדפת מפחיתה את המענק ביחס של ${unemploymentDays}/138.`,
    });
  }

  return {
    settings: s,
    todayYmd: refToday,
    serviceInfo,
    industryInfo,
    serviceEligible,
    industryEligible,
    isClerical,
    supportsAgriculturePartial,
    overallStatus,
    statusLabel,
    isEligibleFull,
    isEligibleAgriculturePartial,
    // Grant amounts
    baseFullGrant: PREFERRED_WORK_2026.FULL_GRANT_ILS,
    estimatedFullGrant,
    estimatedAgricultureGrant,
    unemploymentDays,
    unemploymentDeductionILS,
    valuePerCreditedDay,
    accruedValueILS,
    // Day & month metrics
    targetDays,
    targetMonths,
    loggedActualFullDays,
    fiveToSixBonusDays,
    loggedCreditedDays,
    priorDays,
    totalCreditedDays,
    remainingDaysFull,
    daysProgressPct,
    loggedFullMonths,
    priorMonths,
    totalFullMonths,
    remainingMonthsFull,
    monthsProgressPct,
    overallProgressPct,
    // Agriculture milestone metrics
    targetDaysAgriculture: PREFERRED_WORK_2026.TARGET_DAYS_AGRICULTURE,
    targetMonthsAgriculture: PREFERRED_WORK_2026.TARGET_MONTHS_AGRICULTURE,
    remainingDaysAgriculture,
    remainingMonthsAgriculture,
    // Shift filtering stats
    partialShortDaysCount: partialShortDates.length,
    excludedOptOutShifts,
    excludedBeforeDischargeShifts,
    excludedAfterDeadlineShifts,
    excludedLeaveShifts,
    apply5To6,
    // Time windows & pace
    dischargeDate,
    manualMiluimDays,
    loggedMiluimDays,
    miluimDays,
    firstWorkDate,
    lastLoggedDate,
    year1Deadline,
    baseCompletionDeadline,
    completionDeadline,
    claimDeadline,
    daysUntilYear1Deadline,
    daysUntilCompletionDeadline,
    daysUntilClaimDeadline,
    isCompletionWindowExpired,
    isClaimWindowExpired,
    startedWithinFirstYear,
    unemploymentRuleStatus,
    avgCreditedDaysPerMonth,
    projectedCompletionDate,
    onTrackForDeadline,
    // Details
    monthlyBreakdown,
    criteria,
    alerts,
  };
}
