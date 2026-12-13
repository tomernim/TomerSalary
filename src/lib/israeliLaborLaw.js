/**
 * Israeli Labor Law Salary & Working Hours Engine (2026)
 *
 * Implements:
 * - חוק שעות עבודה ומנוחה, התשי"א-1951
 * - צו ההרחבה לקיצור שבוע העבודה ל-42 שעות (182 שעות חודשיות)
 * - שכר מינימום בישראל (החל מ-01.04.2026: 6,443.85 ₪ לחודש / 35.40 ₪ לשעה)
 * - משמרת לילה (לפחות שעתיים בין 22:00 ל-06:00 => תקן יום עבודה 7 שעות)
 * - גמול שעות נוספות יומי ושבועי (125% שעתיים ראשונות, 150% מהשעה השלישית)
 * - גמול מנוחה שבועית (שבת/שישי/ראשון) ו-9 ימי החג הממלכתיים בישראל בשיטה המצטברת (150%, 175%, 200%)
 * - זיהוי אוטומטי של חגים וערבי חג חוקיים בלבד (ללא חול המועד, חנוכה או פורים)
 * - חוק 8 שעות מנוחה בין משמרות
 * - אומדן שכר נטו לשנת 2026 (מס הכנסה, נקודות זיכוי, ביטוח לאומי, מס בריאות, פנסיה וקרן השתלמות)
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

export const ISRAEL_LABOR_LAW_2026 = {
  MIN_WAGE_HOURLY: 35.4,
  MIN_WAGE_MONTHLY: 6443.85,
  FULL_TIME_MONTHLY_HOURS: 182,
  WEEKLY_CAP_HOURS: 42,
  WEEKLY_CAP_MIN: 42 * 60,
  DAILY_5DAY_REGULAR_MIN: Math.round(8.6 * 60),   // 516 min (8h 36m)
  DAILY_5DAY_SHORTENED_MIN: Math.round(7.6 * 60), // 456 min (7h 36m)
  DAILY_6DAY_REGULAR_MIN: 8 * 60,                 // 480 min
  DAILY_6DAY_EVE_MIN: 7 * 60,                     // 420 min
  DAILY_NIGHT_SHIFT_MIN: 7 * 60,                  // 420 min
  NIGHT_START_MIN: 22 * 60,                       // 22:00
  NIGHT_END_MIN: 6 * 60,                          // 06:00
  NIGHT_QUALIFY_MIN: 120,                         // 2 hours inside 22:00-06:00
  OT_TIER1_LIMIT_MIN: 120,                        // 2 hours at +25%
  MIN_REST_BETWEEN_SHIFTS_MIN: 8 * 60,            // 8 hours
  MAX_DAILY_HOURS_LEGAL: 12,
  MAX_WEEKLY_OT_LEGAL: 16,
  MAX_NIGHT_WEEK_HOURS: 58,
};

export const DEFAULT_SETTINGS = {
  wageType: 'hourly',           // 'hourly' | 'monthly'
  hourlyRate: 45.0,             // Base hourly wage in NIS
  monthlySalary: 8190.0,        // Base monthly gross salary in NIS
  monthlyHoursDivisor: 182,     // 182 (42h/week private), 186 (legacy), 173.33 (public 40h)
  workweekType: '5_days',       // '5_days' | '6_days'
  shortenedDay: 4,              // 0=Sun .. 4=Thu (default Thursday)
  restDay: 'saturday',          // 'saturday' | 'friday' | 'sunday'
  shabbatTimeMode: 'auto',      // 'auto' (dynamic by city & date) | 'manual' (fixed shabbatStart/shabbatEnd)
  city: 'tel_aviv',             // Israeli city ID for dynamic candle lighting & nightfall
  shabbatStart: '17:00',        // Manual fallback rest/holiday entry time on eve day
  shabbatEnd: '20:00',          // Manual fallback rest/holiday exit time on rest/holiday day
  holidayEveHours: 7,           // 7 or 8 hours on holiday eve
  autoDetectHolidays: true,     // Automatically detect Israel's 9 statutory holidays & eves
  defaultBreakMinutes: 0,       // Default unpaid break minutes
  breakPaid: false,             // Whether default break is paid
  autoBreakOver6h: false,       // Auto-deduct break for shifts > 6h if breakMinutes not set
  autoBreakMinutes: 30,         // Minutes for auto-break
  travelDaily: 22.6,            // Daily travel allowance (NIS per unique workday)
  travelMonthlyCap: 0,          // Optional monthly travel cap (0 = no cap)
  nightBonusPercent: 0,         // Optional contractual night shift bonus % (statutory is 0%)
  enforce8hRestRule: true,      // Treat <8h rest between shifts as continuation for OT
  themePalette: 'mediterranean', // M3 Expressive seed palette
  colorScheme: 'light',         // 'light' | 'dark'
  ...DEFAULT_TAX_SETTINGS,
};

export const HEBREW_DAYS_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
export const HEBREW_DAYS_FULL = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export const HEBREW_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
];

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
  const s = { ...DEFAULT_SETTINGS, ...settings };
  if (s.wageType === 'monthly') {
    const divisor = Number(s.monthlyHoursDivisor) > 0 ? Number(s.monthlyHoursDivisor) : 182;
    return Number(s.monthlySalary || 0) / divisor;
  }
  return Number(s.hourlyRate || 0);
}

/**
 * Return the rest day index (0=Sun..6=Sat) and its eve day index.
 */
function getRestDayIndices(restDay) {
  if (restDay === 'friday') return { eveDow: 4, restDow: 5 };
  if (restDay === 'sunday') return { eveDow: 6, restDow: 0 };
  return { eveDow: 5, restDow: 6 }; // Saturday (default)
}

/**
 * Check if an absolute minute falls inside the weekly rest window
 * (either dynamic daily sunset/nightfall for the selected Israeli city, or manual fixed hours).
 */
export function isMinuteInRestWindow(absMin, settings) {
  const dayNumber = Math.floor(absMin / 1440);
  const minOfDay = ((absMin % 1440) + 1440) % 1440;
  // Unix epoch 1970-01-01 was Thursday (dayOfWeek = 4)
  const dow = (((dayNumber + 4) % 7) + 7) % 7;

  const { eveDow, restDow } = getRestDayIndices(settings.restDay);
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
 * Compute daily regular threshold in minutes for a shift based on Israeli Labor Law.
 */
export function getDailyThresholdMinutes(shift, dayOfWeek, isNightShift, autoHolidayInfo, settings) {
  if (isNightShift) {
    return ISRAEL_LABOR_LAW_2026.DAILY_NIGHT_SHIFT_MIN; // 7h
  }

  const isAutoHolidayEve =
    shift.dayType === 'regular' &&
    settings.autoDetectHolidays !== false &&
    autoHolidayInfo?.kind === 'holiday_eve';

  if (shift.dayType === 'holiday_eve' || isAutoHolidayEve) {
    const eveH = Number(settings.holidayEveHours) === 8 ? 8 : 7;
    return eveH * 60;
  }

  if (settings.workweekType === '6_days') {
    const { eveDow } = getRestDayIndices(settings.restDay);
    if (dayOfWeek === eveDow) {
      return ISRAEL_LABOR_LAW_2026.DAILY_6DAY_EVE_MIN; // 7h (Friday / rest eve)
    }
    return ISRAEL_LABOR_LAW_2026.DAILY_6DAY_REGULAR_MIN; // 8h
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
 * Calculate complete payroll breakdown (gross + 2026 net salary estimate) under Israeli Labor Law.
 */
export function calculatePayroll(shifts = [], userSettings = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...userSettings };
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
  const totalBuckets = createEmptyBuckets();
  const uniqueWorkDates = new Set();
  const insights = [];

  // Minimum wage check
  if (baseHourlyRate > 0 && baseHourlyRate < ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY - 0.001) {
    insights.push({
      id: 'min_wage',
      severity: 'warning',
      title: 'שכר הבסיס נמוך משכר המינימום',
      detail: `שכר המינימום החוקי בישראל (מאפריל 2026) הוא ${ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY.toFixed(2)} ₪ לשעה (${ISRAEL_LABOR_LAW_2026.MIN_WAGE_MONTHLY.toLocaleString('he-IL')} ₪ לחודש). השכר המוגדר כעת הוא ${baseHourlyRate.toFixed(2)} ₪ לשעה.`,
    });
  }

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

      // Determine overtime tier (daily first, then weekly > 42h regular cap)
      const isDailyOt = dailyWorkMin >= activeThresholdMin;
      const isWeeklyOt = !isDailyOt && week.regularMinutes >= ISRAEL_LABOR_LAW_2026.WEEKLY_CAP_MIN;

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

      // Accumulate into week & grand total
      week.buckets[bucketKey].minutes += 1;
      week.buckets[bucketKey].pay += minPay;
      totalBuckets[bucketKey].minutes += 1;
      totalBuckets[bucketKey].pay += minPay;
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

    if (shift.netMinutes > 0) {
      uniqueWorkDates.add(shift.date);
    }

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

    if (shift.dayType === 'holiday') {
      const nameSuffix = shift.autoHolidayInfo?.kind === 'holiday' ? `: ${shift.autoHolidayInfo.name}` : '';
      tags.push({ id: 'holiday', label: `חג${nameSuffix} (150%+)`, tone: 'tertiary' });
    } else if (shift.dayType === 'holiday_eve' || isAutoEve) {
      const eveName = isAutoEve ? shift.autoHolidayInfo.name : 'ערב חג';
      tags.push({
        id: 'holiday_eve',
        label: `${eveName} (תקן ${Number(settings.holidayEveHours) === 8 ? 8 : 7}ש׳)`,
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
      const { eveDow, restDow } = getRestDayIndices(settings.restDay);
      let shabbatLabel = 'מנוחה שבועית (150%+)';
      if (shabbatMinutesCount < shift.netMinutes) {
        if (shift.dateInfo.dayOfWeek === eveDow) {
          shabbatLabel = `שבת מ-${shiftZmanim.entryTime} (150%+)`;
        } else if (shift.dateInfo.dayOfWeek === restDow) {
          shabbatLabel = `שבת עד ${shiftZmanim.exitTime} (150%+)`;
        } else {
          shabbatLabel = 'חלקית בשבת (150%+)';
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

    if (
      !shift.isNightShift &&
      shift.dayType !== 'holiday_eve' &&
      !isAutoEve &&
      settings.workweekType === '5_days' &&
      shift.dateInfo.dayOfWeek === Number(settings.shortenedDay)
    ) {
      tags.push({ id: 'short_day', label: 'יום מקוצר (7.6ש׳)', tone: 'neutral' });
    }
    if (weeklyOtMinutesInShift > 0) {
      tags.push({ id: 'weekly_ot', label: 'שעות נוספות שבועיות (>42ש׳)', tone: 'primary' });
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
    if (shift.netMinutes > ISRAEL_LABOR_LAW_2026.MAX_DAILY_HOURS_LEGAL * 60) {
      warnings.push('חריגה ממקסימום 12 שעות עבודה יומיות המותרות בחוק');
    }
    if (shift.grossMinutes > 360 && shift.rawBreakMin === 0) {
      warnings.push('ביום עבודה מעל 6 שעות קיימת זכאות להפסקה של 45 דק׳ (30 רצופות)');
    }
    if (hasCustomRate && shiftBaseHourly < ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY - 0.001) {
      warnings.push(`שכר השעה המותאם (${shiftBaseHourly.toFixed(2)} ₪) נמוך משכר המינימום החוקי (${ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY.toFixed(2)} ₪)`);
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
      activeThresholdMin,
      tags,
      warnings,
    });
  }

  // Build weekly list and check weekly legal limits
  const weeks = Array.from(weeklyState.values())
    .sort((a, b) => a.weekStartDayNumber - b.weekStartDayNumber)
    .map((w) => {
      const overMaxOt = w.totalOtMinutes > ISRAEL_LABOR_LAW_2026.MAX_WEEKLY_OT_LEGAL * 60;
      const overNightCap = w.hasNightShift && w.totalMinutes > ISRAEL_LABOR_LAW_2026.MAX_NIGHT_WEEK_HOURS * 60;

      if (overMaxOt) {
        insights.push({
          id: `weekly_ot_${w.weekKey}`,
          severity: 'warning',
          title: `חריגה ממכסת שעות נוספות בשבוע ${formatShortHebDate(w.weekKey)}`,
          detail: `נצברו ${(w.totalOtMinutes / 60).toFixed(1)} שעות נוספות בשבוע זה (המגבלה הכללית בחוק היא 16 שעות נוספות בשבוע).`,
        });
      }
      if (overNightCap) {
        insights.push({
          id: `night_week_${w.weekKey}`,
          severity: 'warning',
          title: `חריגה בשבוע משמרת לילה (${formatShortHebDate(w.weekKey)})`,
          detail: `נצברו ${(w.totalMinutes / 60).toFixed(1)} שעות בשבוע הכולל משמרת לילה (המקסימום בחוק הוא 58 שעות).`,
        });
      }

      return {
        ...w,
        totalPay: round2(w.totalPay),
        overMaxOt,
        overNightCap,
      };
    });

  const over12Shifts = calculatedShifts.filter((s) => s.netMinutes > ISRAEL_LABOR_LAW_2026.MAX_DAILY_HOURS_LEGAL * 60);
  if (over12Shifts.length > 0) {
    insights.push({
      id: 'max_daily_12h',
      severity: 'info',
      title: `${over12Shifts.length} משמרות חורגות מ-12 שעות עבודה`,
      detail: 'לפי ההיתר הכללי לחוק שעות עבודה ומנוחה, יום עבודה לא יעלה על 12 שעות כולל שעות נוספות.',
    });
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

  // Totals
  const totalNetMinutes = calculatedShifts.reduce((acc, s) => acc + s.netMinutes, 0);
  const totalGrossMinutes = calculatedShifts.reduce((acc, s) => acc + s.grossMinutes, 0);
  const totalBreakMinutes = calculatedShifts.reduce((acc, s) => acc + s.unpaidBreakMin, 0);
  const totalWorkPay = Object.values(totalBuckets).reduce((acc, b) => acc + b.pay, 0);
  const totalRegularMinutes = totalBuckets.regular100.minutes + totalBuckets.rest150.minutes;
  // Statutory pension base (base 100% rate per shift for non-overtime hours)
  const regularBasePay = calculatedShifts.reduce((acc, s) => acc + s.regularBasePay, 0);

  const uniqueDaysWorked = uniqueWorkDates.size;
  let travelPay = uniqueDaysWorked * Math.max(0, Number(settings.travelDaily || 0));
  if (Number(settings.travelMonthlyCap) > 0) {
    travelPay = Math.min(travelPay, Number(settings.travelMonthlyCap));
  }

  const grandTotalPay = totalWorkPay + travelPay;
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
    workPay: round2(totalWorkPay),
    regularBasePay: round2(regularBasePay),
    settings,
  });

  return {
    settings,
    baseHourlyRate: round2(baseHourlyRate),
    shifts: calculatedShifts,
    weeks,
    insights,
    netEstimate,
    totals: {
      shiftCount: calculatedShifts.length,
      uniqueDaysWorked,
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
      workPay: round2(totalWorkPay),
      travelPay: round2(travelPay),
      grandTotalPay: round2(grandTotalPay),
      avgEffectiveHourly: totalNetMinutes > 0 ? round2(totalWorkPay / (totalNetMinutes / 60)) : round2(baseHourlyRate),
      fullTimeProgressPct: Math.min(150, Math.round((totalNetMinutes / (ISRAEL_LABOR_LAW_2026.FULL_TIME_MONTHLY_HOURS * 60)) * 100)),
      buckets: roundedBuckets,
    },
  };
}

/**
 * Preview calculation for a single unsaved shift (in context of existing shifts for weekly 42h accuracy).
 */
export function previewSingleShift(candidateShift, existingShifts = [], settings = {}) {
  const tempId = '__preview_shift__';
  const filtered = existingShifts.filter((s) => s.id !== candidateShift.id);
  const merged = [...filtered, { ...candidateShift, id: tempId }];
  const result = calculatePayroll(merged, settings);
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

export function formatFullHebDate(ymd) {
  const { day, month, dayOfWeek } = parseDateYMD(ymd);
  return `יום ${HEBREW_DAYS_FULL[dayOfWeek]}, ${day} ב${HEBREW_MONTHS[month - 1]}`;
}
