/**
 * Dynamic Israeli Shabbat & Holiday Times Engine (כניסת ויציאת שבת/חג לפי עיר ותאריך)
 *
 * Pure offline astronomical calculator using the NOAA / Jean Meeus solar position equations:
 * - Sunset (שקיעה): solar zenith 90.833° (standard refraction + solar semi-diameter)
 * - Candle lighting / Shabbat & Holiday entry (כניסת שבת/חג): city custom offset before sunset
 *   (40 min Jerusalem / Petah Tikva / Beit Shemesh, 30 min Haifa / Zikhron Ya'akov, 20 min most cities)
 * - Nightfall / Havdalah / Shabbat & Holiday exit (צאת השבת/החג): solar depression 8.5° below horizon
 *   (zenith 98.5° — standard Hebcal / Israeli calendar method)
 * - Automatic Israel Daylight Saving Time (IST UTC+2 / IDT UTC+3) via Intl `Asia/Jerusalem`
 *   for every year (2025, 2026, 2027, 2028+).
 */

export const ISRAEL_CITIES = [
  // Major metropolitan centers first for quick access
  { id: 'tel_aviv', name: 'תל אביב - יפו', region: 'מרכז', lat: 32.0853, lon: 34.7818, candleOffsetMin: 20 },
  { id: 'jerusalem', name: 'ירושלים', region: 'ירושלים', lat: 31.7683, lon: 35.2137, candleOffsetMin: 40 },
  { id: 'haifa', name: 'חיפה', region: 'צפון', lat: 32.794, lon: 34.9896, candleOffsetMin: 30 },
  { id: 'beer_sheva', name: 'באר שבע', region: 'דרום', lat: 31.253, lon: 34.7915, candleOffsetMin: 20 },
  { id: 'rishon_lezion', name: 'ראשון לציון', region: 'מרכז', lat: 31.973, lon: 34.7925, candleOffsetMin: 20 },
  { id: 'petah_tikva', name: 'פתח תקווה', region: 'מרכז', lat: 32.084, lon: 34.8878, candleOffsetMin: 40 },
  { id: 'ashdod', name: 'אשדוד', region: 'דרום', lat: 31.8044, lon: 34.6553, candleOffsetMin: 20 },
  { id: 'netanya', name: 'נתניה', region: 'שרון', lat: 32.3215, lon: 34.8532, candleOffsetMin: 20 },
  { id: 'holon', name: 'חולון', region: 'מרכז', lat: 32.0114, lon: 34.7748, candleOffsetMin: 20 },
  { id: 'bnei_brak', name: 'בני ברק', region: 'מרכז', lat: 32.0834, lon: 34.8344, candleOffsetMin: 20 },
  { id: 'ramat_gan', name: 'רמת גן', region: 'מרכז', lat: 32.0684, lon: 34.8248, candleOffsetMin: 20 },
  { id: 'rehovot', name: 'רחובות', region: 'שפלה', lat: 31.8928, lon: 34.8113, candleOffsetMin: 20 },
  { id: 'bat_yam', name: 'בת ים', region: 'מרכז', lat: 32.0171, lon: 34.7454, candleOffsetMin: 20 },
  { id: 'herzliya', name: 'הרצליה', region: 'שרון', lat: 32.1624, lon: 34.8447, candleOffsetMin: 20 },
  { id: 'kfar_saba', name: 'כפר סבא', region: 'שרון', lat: 32.175, lon: 34.9069, candleOffsetMin: 20 },
  { id: 'raanana', name: 'רעננה', region: 'שרון', lat: 32.1848, lon: 34.8713, candleOffsetMin: 20 },
  { id: 'modiin', name: 'מודיעין-מכבים-רעות', region: 'מרכז', lat: 31.8969, lon: 35.0095, candleOffsetMin: 20 },
  { id: 'beit_shemesh', name: 'בית שמש', region: 'ירושלים', lat: 31.747, lon: 34.9881, candleOffsetMin: 40 },
  { id: 'ashkelon', name: 'אשקלון', region: 'דרום', lat: 31.6688, lon: 34.5743, candleOffsetMin: 20 },
  { id: 'hadera', name: 'חדרה', region: 'שרון', lat: 32.434, lon: 34.9197, candleOffsetMin: 20 },
  { id: 'zikhron_yaakov', name: 'זכרון יעקב', region: 'צפון', lat: 32.5707, lon: 34.9516, candleOffsetMin: 30 },
  { id: 'tiberias', name: 'טבריה', region: 'צפון', lat: 32.7922, lon: 35.5312, candleOffsetMin: 20 },
  { id: 'tzfat', name: 'צפת', region: 'צפון', lat: 32.9646, lon: 35.496, candleOffsetMin: 20 },
  { id: 'nazareth', name: 'נצרת / נוף הגליל', region: 'צפון', lat: 32.6996, lon: 35.3035, candleOffsetMin: 20 },
  { id: 'nahariya', name: 'נהריה', region: 'צפון', lat: 33.0089, lon: 35.0981, candleOffsetMin: 20 },
  { id: 'kiryat_shmona', name: 'קריית שמונה', region: 'צפון', lat: 33.2073, lon: 35.5721, candleOffsetMin: 20 },
  { id: 'ariel', name: 'אריאל', region: 'שומרון', lat: 32.1065, lon: 35.1845, candleOffsetMin: 20 },
  { id: 'eilat', name: 'אילת', region: 'דרום', lat: 29.5577, lon: 34.9519, candleOffsetMin: 20 },
];

const CITY_MAP = new Map(ISRAEL_CITIES.map((c) => [c.id, c]));

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const israelTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const zmanimCache = new Map();

export function getCityById(cityId) {
  return CITY_MAP.get(cityId) || CITY_MAP.get('tel_aviv');
}

export function formatMinutesAsClock(totalMin) {
  const clamped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseHM(timeStr, fallbackMin) {
  const [h, m] = String(timeStr || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallbackMin;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

/**
 * Compute UTC minutes from 00:00 UTC for an evening solar event at the given zenith angle
 * using NOAA / Jean Meeus equations (accurate to < 30 seconds across Israel).
 *
 * @param {number} year
 * @param {number} month - 1..12
 * @param {number} day - 1..31
 * @param {number} lat - Latitude in degrees north
 * @param {number} lon - Longitude in degrees east
 * @param {number} zenithDeg - Solar zenith angle (90.833° sunset, 98.5° nightfall/Havdalah)
 * @returns {number} Minutes from 00:00 UTC
 */
function calcSolarEventUtcMinutes(year, month, day, lat, lon, zenithDeg) {
  // Julian Day at 12:00 UTC (close to Israeli evening ~15:00-17:00 UTC for high accuracy)
  const utcMs = Date.UTC(year, month - 1, day, 15, 0, 0);
  const jd = utcMs / 86400000 + 2440587.5;
  const jc = (jd - 2451545.0) / 36525.0;

  // Geometric mean longitude & anomaly of the Sun (degrees)
  const l0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const m = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);

  const mRad = m * DEG2RAD;
  const eqCenter =
    Math.sin(mRad) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * mRad) * (0.019993 - 0.000101 * jc) +
    Math.sin(3 * mRad) * 0.000289;

  const sunTrueLong = l0 + eqCenter;
  const omega = 125.04 - 1934.136 * jc;
  const sunAppLong = sunTrueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG2RAD);

  // Mean & corrected obliquity of the ecliptic
  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * DEG2RAD);

  // Solar declination
  const sinDecl = Math.sin(obliqCorr * DEG2RAD) * Math.sin(sunAppLong * DEG2RAD);
  const declRad = Math.asin(sinDecl);

  // Equation of time (minutes)
  const y = Math.tan((obliqCorr / 2) * DEG2RAD) ** 2;
  const l0Rad = l0 * DEG2RAD;
  const eqTime =
    4 *
    RAD2DEG *
    (y * Math.sin(2 * l0Rad) -
      2 * e * Math.sin(mRad) +
      4 * e * y * Math.sin(mRad) * Math.cos(2 * l0Rad) -
      0.5 * y * y * Math.sin(4 * l0Rad) -
      1.25 * e * e * Math.sin(2 * mRad));

  // Hour angle for evening event at zenithDeg
  const latRad = lat * DEG2RAD;
  const cosHa =
    Math.cos(zenithDeg * DEG2RAD) / (Math.cos(latRad) * Math.cos(declRad)) -
    Math.tan(latRad) * Math.tan(declRad);

  const clampedCosHa = Math.max(-1, Math.min(1, cosHa));
  const haDeg = Math.acos(clampedCosHa) * RAD2DEG;

  // Solar noon in UTC minutes (positive east longitude shifts solar noon earlier)
  const solarNoonUtcMin = 720 - 4 * lon - eqTime;

  // Evening event (sunset / nightfall) is solarNoon + hourAngle * 4 minutes
  return solarNoonUtcMin + haDeg * 4;
}

const YMD_VALID_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseSafeYmdParts(ymd) {
  if (typeof ymd !== 'string' || !YMD_VALID_RE.test(ymd)) return [2026, 1, 1];
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return [2026, 1, 1];
  }
  return [y, m, d];
}

/**
 * Determine Israel timezone offset in minutes (UTC+2 = 120 in winter, UTC+3 = 180 in summer)
 * at a given UTC timestamp using IANA `Asia/Jerusalem` DST rules.
 */
function getIsraelOffsetMinutes(utcMs) {
  if (!Number.isFinite(utcMs)) return 120;
  const parts = Object.fromEntries(
    israelTimeFormatter.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour) % 24;
  const localAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    0,
  );
  return Math.round((localAsUtc - utcMs) / 60000);
}

/**
 * Compute real-world elapsed minute adjustment (+60 on fall-back IDT->IST, -60 on spring-forward
 * IST->IDT, 0 otherwise) when a shift crosses an Israel Daylight Saving Time transition.
 *
 * @param {string} ymd - Shift start date YYYY-MM-DD
 * @param {number} startMin - Start minutes from 00:00 (0..1439)
 * @param {number} endMin - End minutes from start date's 00:00 (may exceed 1440 if crossing midnight)
 * @returns {number} +60, -60, or 0
 */
export function getIsraelDstDeltaMinutes(ymd, startMin, endMin) {
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) return 0;
  if (typeof ymd !== 'string' || !YMD_VALID_RE.test(ymd)) return 0;
  const [y, m, d] = parseSafeYmdParts(ymd);

  const resolveOffsetForWallMin = (wallMin) => {
    const naiveUtcMs = Date.UTC(y, m - 1, d, 0, wallMin, 0);
    const approxOff = getIsraelOffsetMinutes(naiveUtcMs - 150 * 60000);
    const refinedUtcMs = naiveUtcMs - approxOff * 60000;
    return getIsraelOffsetMinutes(refinedUtcMs);
  };

  const startOff = resolveOffsetForWallMin(startMin);
  const endOff = resolveOffsetForWallMin(endMin);
  const delta = startOff - endOff;
  if (delta === 60 || delta === -60) return delta;
  return 0;
}

/**
 * Compute dynamic Shabbat / Holiday entry & exit times for a Gregorian YYYY-MM-DD date and Israeli city.
 *
 * @param {string} ymd - YYYY-MM-DD
 * @param {string} [cityId='tel_aviv']
 * @returns {{
 *   ymd: string,
 *   city: { id: string, name: string, region: string, lat: number, lon: number, candleOffsetMin: number },
 *   sunsetMin: number,
 *   entryMin: number,
 *   exitMin: number,
 *   sunsetTime: string,
 *   entryTime: string,
 *   exitTime: string,
 *   tzOffsetMin: number,
 *   isDST: boolean
 * }}
 */
export function getSolarZmanimForDate(ymd, cityId = 'tel_aviv') {
  const city = getCityById(cityId);
  const [y, m, d] = parseSafeYmdParts(ymd);
  const safeYmd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const cacheKey = `${city.id}|${safeYmd}`;
  if (zmanimCache.has(cacheKey)) return zmanimCache.get(cacheKey);

  const sunsetUtcMin = calcSolarEventUtcMinutes(y, m, d, city.lat, city.lon, 90.833);
  const tzaitUtcMin = calcSolarEventUtcMinutes(y, m, d, city.lat, city.lon, 98.5);

  const dayStartUtcMs = Date.UTC(y, m - 1, d, 0, 0, 0);
  const sunsetUtcMs = dayStartUtcMs + Math.round(sunsetUtcMin) * 60000;
  const tzOffsetMin = getIsraelOffsetMinutes(sunsetUtcMs);

  // Round to nearest local minute (floor for candle lighting to stay halachically on the safe/earlier side)
  const sunsetMin = Math.round(sunsetUtcMin + tzOffsetMin);
  const entryMin = Math.floor(sunsetUtcMin + tzOffsetMin - city.candleOffsetMin);
  const exitMin = Math.round(tzaitUtcMin + tzOffsetMin);

  const result = {
    ymd: safeYmd,
    city,
    sunsetMin,
    entryMin,
    exitMin,
    sunsetTime: formatMinutesAsClock(sunsetMin),
    entryTime: formatMinutesAsClock(entryMin),
    exitTime: formatMinutesAsClock(exitMin),
    tzOffsetMin,
    isDST: tzOffsetMin === 180,
  };

  zmanimCache.set(cacheKey, result);
  return result;
}

/**
 * Resolve effective Shabbat / Holiday entry & exit times for a date based on user settings:
 * - 'auto' (default): dynamic astronomical calculation by date + Israeli city + Israel DST
 * - 'manual': user's fixed `shabbatStart` / `shabbatEnd`
 */
export function getEffectiveShabbatTimesForDate(ymd, settings = {}) {
  if (settings.shabbatTimeMode === 'manual') {
    const entryMin = parseHM(settings.shabbatStart || '17:00', 17 * 60);
    const exitMin = parseHM(settings.shabbatEnd || '20:00', 20 * 60);
    return {
      mode: 'manual',
      ymd,
      city: null,
      entryMin,
      exitMin,
      entryTime: formatMinutesAsClock(entryMin),
      exitTime: formatMinutesAsClock(exitMin),
      sunsetMin: null,
      sunsetTime: null,
      isDST: null,
    };
  }

  const z = getSolarZmanimForDate(ymd, settings.city || 'tel_aviv');
  return {
    mode: 'auto',
    ...z,
  };
}

/**
 * Helper: get the upcoming (or current) weekend's Friday entry and Saturday exit times
 * for previewing dynamic Shabbat times in Settings.
 */
export function getUpcomingShabbatPreview(fromYmd, settings = {}) {
  const [y, m, d] = parseSafeYmdParts(fromYmd);
  const baseUtc = new Date(Date.UTC(y, m - 1, d));
  const dow = baseUtc.getUTCDay(); // 0=Sun..6=Sat
  // Find the Friday of the current/upcoming Shabbat:
  // If today is Sat (6), show yesterday's Fri (-1) and today's Sat (0); else next Fri (5 - dow).
  const offsetToFriday = dow === 6 ? -1 : 5 - dow;
  const friUtc = new Date(Date.UTC(y, m - 1, d + offsetToFriday));
  const satUtc = new Date(Date.UTC(y, m - 1, d + offsetToFriday + 1));

  const fmtYMD = (dt) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;

  const fridayYmd = fmtYMD(friUtc);
  const saturdayYmd = fmtYMD(satUtc);

  const friTimes = getEffectiveShabbatTimesForDate(fridayYmd, settings);
  const satTimes = getEffectiveShabbatTimesForDate(saturdayYmd, settings);

  return {
    fridayYmd,
    saturdayYmd,
    entryTime: friTimes.entryTime,
    exitTime: satTimes.exitTime,
    sunsetTime: friTimes.sunsetTime,
    city: friTimes.city,
    mode: friTimes.mode,
    isDST: friTimes.isDST,
  };
}
