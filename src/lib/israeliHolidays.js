/**
 * Israeli Statutory Holidays Detector (פקודת סדרי השלטון והמשפט סעיף 18א + חוק יום העצמאות)
 *
 * Detects ONLY the 9 official statutory Jewish/Israeli holidays that legally entitle
 * employees to holiday pay / overtime premiums (150% / 175% / 200%), plus their statutory
 * holiday eves (ערבי חג — shortened workday + holiday rate after sundown):
 *
 * 1. ראש השנה יום א׳ (א׳ בתשרי)
 * 2. ראש השנה יום ב׳ (ב׳ בתשרי)
 * 3. יום הכיפורים (י׳ בתשרי)
 * 4. סוכות - חג ראשון (ט"ו בתשרי)
 * 5. שמיני עצרת / שמחת תורה (כ"ב בתשרי)
 * 6. פסח - חג ראשון (ט"ו בניסן)
 * 7. שביעי של פסח (כ"א בניסן)
 * 8. יום העצמאות (ה׳ באייר — כולל הקדמה לג׳/ד׳ או דחייה לו׳ באייר לפי החוק)
 * 9. שבועות (ו׳ בסיוון)
 *
 * Explicitly EXCLUDES non-statutory days (חנוכה, פורים, חול המועד פסח/סוכות, ל"ג בעומר,
 * תשעה באב, ט"ו בשבט, יום השואה, יום ירושלים), which are regular 100% workdays by law.
 */

const hebrewFormatter = new Intl.DateTimeFormat('en-u-ca-hebrew', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const hebrewDateCache = new Map();
const holidayCache = new Map();

/**
 * Normalize Intl Hebrew month names across browser/Node ICU implementations.
 */
function normalizeHebrewMonth(rawMonth) {
  const m = String(rawMonth || '').trim().toLowerCase();
  if (m.startsWith('tishr')) return 'tishri';
  if (m.startsWith('hesh') || m.startsWith('chesh')) return 'heshvan';
  if (m.startsWith('kis')) return 'kislev';
  if (m.startsWith('tev')) return 'tevet';
  if (m.startsWith('shev') || m.startsWith('shv')) return 'shevat';
  if (m.includes('adar')) return m.includes('ii') || m.includes('2') ? 'adar2' : m.includes('i') || m.includes('1') ? 'adar1' : 'adar';
  if (m.startsWith('nis')) return 'nisan';
  if (m.startsWith('iy')) return 'iyar';
  if (m.startsWith('siv') || m.startsWith('siw')) return 'sivan';
  if (m.startsWith('tam')) return 'tamuz';
  if (m === 'av') return 'av';
  if (m.startsWith('elul')) return 'elul';
  return m;
}

const israelDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Return today's date in Israel timezone (Asia/Jerusalem) as YYYY-MM-DD,
 * avoiding UTC midnight drift between 00:00 and 03:00 Israel time.
 */
export function getLocalTodayYMD(dateObj = new Date()) {
  const parts = Object.fromEntries(
    israelDateFormatter.formatToParts(dateObj).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Validate a Gregorian YYYY-MM-DD calendar date string strictly.
 */
export function isValidYMDString(ymd) {
  if (typeof ymd !== 'string' || !YMD_RE.test(ymd)) return false;
  const [y, m, d] = ymd.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Convert a Gregorian YYYY-MM-DD date to Hebrew calendar parts + weekday (0=Sun..6=Sat).
 */
export function getHebrewDateInfo(ymd) {
  if (!isValidYMDString(ymd)) {
    return { ymd: String(ymd || ''), dow: 0, hDay: 1, hMonth: 'tishri', hYear: 5786, invalid: true };
  }
  if (hebrewDateCache.has(ymd)) return hebrewDateCache.get(ymd);

  const [y, m, d] = String(ymd).split('-').map(Number);
  // Use 12:00 UTC to avoid any edge timezone shifts
  const utcDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const parts = Object.fromEntries(
    hebrewFormatter.formatToParts(utcDate).map((p) => [p.type, p.value]),
  );

  const info = {
    ymd,
    dow: utcDate.getUTCDay(), // 0=Sun..6=Sat
    hDay: Number(parts.day),
    hMonth: normalizeHebrewMonth(parts.month),
    hYear: Number(parts.year),
  };

  hebrewDateCache.set(ymd, info);
  return info;
}

/**
 * Compute observed day of Iyar for Yom HaAtzmaut under the Independence Day Law:
 * - If 5 Iyar falls on Friday (5) -> moved earlier to Thursday (4 Iyar)
 * - If 5 Iyar falls on Saturday (6) -> moved earlier to Thursday (3 Iyar)
 * - If 5 Iyar falls on Monday (1) -> postponed to Tuesday (6 Iyar)
 * - Otherwise (Tue/Wed/Thu) -> stays on 5 Iyar
 */
function getObservedIndependenceIyarDay(hDay, dow) {
  const dowOf5Iyar = (((dow + (5 - hDay)) % 7) + 7) % 7;
  if (dowOf5Iyar === 5) return 4;
  if (dowOf5Iyar === 6) return 3;
  if (dowOf5Iyar === 1) return 6;
  return 5;
}

/**
 * Check if a Gregorian YYYY-MM-DD date is one of Israel's 9 statutory holidays,
 * one of their statutory holiday eves, or a notable non-statutory Jewish holiday (100% regular).
 *
 * @param {string} ymd - YYYY-MM-DD
 * @returns {null | { kind: 'holiday' | 'holiday_eve' | 'non_statutory', id: string, name: string, continuesNextDay?: boolean, nextHolidayName?: string }}
 */
export function getIsraeliHolidayInfo(ymd) {
  if (!isValidYMDString(ymd)) return null;
  if (holidayCache.has(ymd)) return holidayCache.get(ymd);

  const { hDay, hMonth, dow } = getHebrewDateInfo(ymd);
  let result = null;

  // --- Statutory Holidays (9 official days granting 150% / 175% / 200%) ---
  if (hMonth === 'tishri') {
    if (hDay === 1) result = { kind: 'holiday', id: 'rosh_hashanah_1', name: 'ראש השנה (יום א׳)', continuesNextDay: true };
    else if (hDay === 2) result = { kind: 'holiday', id: 'rosh_hashanah_2', name: 'ראש השנה (יום ב׳)', continuesNextDay: false };
    else if (hDay === 9) result = { kind: 'holiday_eve', id: 'erev_yom_kippur', name: 'ערב יום הכיפורים', nextHolidayName: 'יום הכיפורים' };
    else if (hDay === 10) result = { kind: 'holiday', id: 'yom_kippur', name: 'יום הכיפורים', continuesNextDay: false };
    else if (hDay === 14) result = { kind: 'holiday_eve', id: 'erev_sukkot', name: 'ערב סוכות', nextHolidayName: 'סוכות' };
    else if (hDay === 15) result = { kind: 'holiday', id: 'sukkot_1', name: 'סוכות (חג ראשון)', continuesNextDay: false };
    else if (hDay >= 16 && hDay <= 20) result = { kind: 'non_statutory', id: 'chol_hamoed_sukkot', name: 'חול המועד סוכות' };
    else if (hDay === 21) result = { kind: 'holiday_eve', id: 'erev_simchat_torah', name: 'ערב שמחת תורה (הושענא רבה)', nextHolidayName: 'שמיני עצרת / שמחת תורה' };
    else if (hDay === 22) result = { kind: 'holiday', id: 'simchat_torah', name: 'שמיני עצרת / שמחת תורה', continuesNextDay: false };
  } else if (hMonth === 'elul') {
    if (hDay === 29) result = { kind: 'holiday_eve', id: 'erev_rosh_hashanah', name: 'ערב ראש השנה', nextHolidayName: 'ראש השנה' };
  } else if (hMonth === 'nisan') {
    if (hDay === 14) result = { kind: 'holiday_eve', id: 'erev_pesach', name: 'ערב פסח', nextHolidayName: 'פסח' };
    else if (hDay === 15) result = { kind: 'holiday', id: 'pesach_1', name: 'פסח (חג ראשון)', continuesNextDay: false };
    else if (hDay >= 16 && hDay <= 19) result = { kind: 'non_statutory', id: 'chol_hamoed_pesach', name: 'חול המועד פסח' };
    else if (hDay === 20) result = { kind: 'holiday_eve', id: 'erev_pesach_7', name: 'ערב שביעי של פסח', nextHolidayName: 'שביעי של פסח' };
    else if (hDay === 21) result = { kind: 'holiday', id: 'pesach_7', name: 'שביעי של פסח', continuesNextDay: false };
  } else if (hMonth === 'iyar') {
    if (hDay >= 2 && hDay <= 6) {
      const obsDay = getObservedIndependenceIyarDay(hDay, dow);
      if (hDay === obsDay) {
        result = { kind: 'holiday', id: 'yom_haatzmaut', name: 'יום העצמאות', continuesNextDay: false };
      } else if (hDay === obsDay - 1) {
        result = { kind: 'holiday_eve', id: 'erev_yom_haatzmaut', name: 'ערב יום העצמאות (יום הזיכרון)', nextHolidayName: 'יום העצמאות' };
      }
    } else if (hDay === 18) {
      result = { kind: 'non_statutory', id: 'lag_baomer', name: 'ל"ג בעומר' };
    }
  } else if (hMonth === 'sivan') {
    if (hDay === 5) result = { kind: 'holiday_eve', id: 'erev_shavuot', name: 'ערב שבועות', nextHolidayName: 'שבועות' };
    else if (hDay === 6) result = { kind: 'holiday', id: 'shavuot', name: 'שבועות', continuesNextDay: false };
  } else if (hMonth === 'kislev') {
    if (hDay >= 25) result = { kind: 'non_statutory', id: 'hanukkah', name: 'חנוכה' };
  } else if (hMonth === 'tevet') {
    if (hDay <= 2) {
      result = { kind: 'non_statutory', id: 'hanukkah', name: 'חנוכה' };
    } else if (hDay === 3) {
      // In 29-day Kislev years (חסרה), Hanukkah's 8th day falls on 3 Tevet (3 days before 3 Tevet is 29 Kislev)
      const [gy, gm, gd] = ymd.split('-').map(Number);
      const threeDaysAgo = new Date(Date.UTC(gy, gm - 1, gd - 3));
      const prevYmd = `${threeDaysAgo.getUTCFullYear()}-${String(threeDaysAgo.getUTCMonth() + 1).padStart(2, '0')}-${String(threeDaysAgo.getUTCDate()).padStart(2, '0')}`;
      const prevInfo = getHebrewDateInfo(prevYmd);
      if (prevInfo.hMonth === 'kislev' && prevInfo.hDay === 29) {
        result = { kind: 'non_statutory', id: 'hanukkah', name: 'חנוכה' };
      }
    }
  } else if (hMonth === 'adar' || hMonth === 'adar2') {
    if (hDay === 14) result = { kind: 'non_statutory', id: 'purim', name: 'פורים' };
    else if (hDay === 15) result = { kind: 'non_statutory', id: 'shushan_purim', name: 'שושן פורים' };
  } else if (hMonth === 'av') {
    if (hDay === 9) result = { kind: 'non_statutory', id: 'tisha_bav', name: 'תשעה באב' };
  }

  holidayCache.set(ymd, result);
  return result;
}

/**
 * Check if an absolute UTC minute falls inside an Israeli statutory holiday window
 * (from candle-lighting / holiday entry on a statutory holiday eve until nightfall / exit
 * on the statutory holiday, continuously across both days of Rosh Hashanah; Yom HaAtzmaut
 * follows the statutory 20:00–20:00 window per the Independence Day Law).
 *
 * Accepts either a per-date resolver `(ymd) => ({ entryMin, exitMin })` for dynamic city-based
 * times, or legacy fixed numeric `(holidayStartMin, holidayEndMin)`.
 */
export function isMinuteInStatutoryHoliday(absMin, dayNumberToYMD, holidayStartOrResolver, holidayEndMin) {
  const dayNumber = Math.floor(absMin / 1440);
  const minOfDay = ((absMin % 1440) + 1440) % 1440;
  const ymd = dayNumberToYMD(dayNumber);
  const info = getIsraeliHolidayInfo(ymd);

  if (!info) return null;

  const resolveBounds = () => {
    // Yom HaAtzmaut is statutory 20:00 (end of Yom HaZikaron ceremony) to 20:00 next evening
    if (info.id === 'yom_haatzmaut' || info.id === 'erev_yom_haatzmaut') {
      return { entryMin: 20 * 60, exitMin: 20 * 60 };
    }
    if (typeof holidayStartOrResolver === 'function') {
      const t = holidayStartOrResolver(ymd);
      return { entryMin: t.entryMin, exitMin: t.exitMin };
    }
    return { entryMin: holidayStartOrResolver, exitMin: holidayEndMin };
  };

  if (info.kind === 'holiday') {
    if (info.continuesNextDay) return info;
    const { exitMin } = resolveBounds();
    if (minOfDay < exitMin) {
      return info;
    }
    return null;
  }

  if (info.kind === 'holiday_eve') {
    const { entryMin } = resolveBounds();
    if (minOfDay >= entryMin) {
      return {
        kind: 'holiday',
        id: info.id,
        name: info.nextHolidayName || info.name,
      };
    }
    return null;
  }

  return null;
}

/**
 * List all 9 statutory Israeli holidays for any Gregorian calendar year (2025, 2026, 2027, 2028+),
 * dynamically computed via the Hebrew calendar (sorted chronologically), including each holiday's
 * statutory eve date when applicable.
 */
export function getStatutoryHolidaysForYear(year) {
  const list = [];
  for (let m = 1; m <= 12; m++) {
    const dim = new Date(Date.UTC(year, m, 0)).getUTCDate();
    for (let d = 1; d <= dim; d++) {
      const ymd = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const info = getIsraeliHolidayInfo(ymd);
      if (info && info.kind === 'holiday') {
        const dt = new Date(Date.UTC(year, m - 1, d));
        const prevDt = new Date(Date.UTC(year, m - 1, d - 1));
        const prevYmd = `${prevDt.getUTCFullYear()}-${String(prevDt.getUTCMonth() + 1).padStart(2, '0')}-${String(prevDt.getUTCDate()).padStart(2, '0')}`;
        const prevInfo = getIsraeliHolidayInfo(prevYmd);
        const hasEve = prevInfo && prevInfo.kind === 'holiday_eve';
        list.push({
          date: ymd,
          dayOfWeek: dt.getUTCDay(),
          name: info.name,
          id: info.id,
          eveDate: hasEve ? prevYmd : null,
          eveDayOfWeek: hasEve ? prevDt.getUTCDay() : null,
          eveName: hasEve ? prevInfo.name : null,
        });
      }
    }
  }
  return list;
}
