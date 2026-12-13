import './styles/m3-expressive.css';
import {
  DEFAULT_SETTINGS,
  HEBREW_DAYS_FULL,
  HEBREW_DAYS_SHORT,
  HEBREW_MONTHS,
  ISRAEL_LABOR_LAW_2026,
  calculatePayroll,
  formatCurrencyILS,
  formatMinutesToHM,
  formatShortHebDate,
  getEffectiveHourlyRate,
  parseDateYMD,
  previewSingleShift,
} from './lib/israeliLaborLaw.js';
import {
  getIsraeliHolidayInfo,
  getStatutoryHolidaysForYear,
} from './lib/israeliHolidays.js';
import {
  ISRAEL_CITIES,
  getCityById,
  getEffectiveShabbatTimesForDate,
  getUpcomingShabbatPreview,
} from './lib/israeliZmanim.js';
import {
  ISRAEL_TAX_2026,
  calculateIsraeliNetSalary,
} from './lib/israeliNetSalary.js';
import { ICONS, M3_SHAPES } from './lib/icons.js';
import { createSampleShiftsForMonth } from './lib/sampleData.js';
import {
  batchDeleteCloudShifts,
  batchUpsertCloudShifts,
  clearRuntimeConfig,
  deleteCloudShift,
  getActiveFirebaseConfig,
  initFirebaseIfConfigured,
  loginWithGoogle,
  logoutFirebase,
  localStore,
  saveCloudSettings,
  saveRuntimeConfig,
  subscribeAuth,
  subscribeCloudData,
  translateFirebaseError,
  upsertCloudShift,
} from './lib/firebaseService.js';

const CLOCK_STORAGE_KEY = 'sachar_live_clock_start_v1';

const PALETTES = [
  { id: 'mediterranean', name: 'ים-תיכון', colors: ['#006B5E', '#8CF5E1', '#B34B24'] },
  { id: 'citrus', name: 'הדרים', colors: ['#8A5100', '#FFDCBE', '#3F6743'] },
  { id: 'ocean', name: 'אוקיינוס', colors: ['#1858A8', '#D6E3FF', '#B14A38'] },
  { id: 'pomegranate', name: 'רימון', colors: ['#9C2F4F', '#FFD9E1', '#37664E'] },
];

const now = new Date();

// Application State
const state = {
  tab: 'dashboard', // 'dashboard' | 'settings' | 'law'
  heroMode: 'gross', // 'gross' | 'net'
  viewYear: now.getFullYear(),
  viewMonth: now.getMonth() + 1, // 1..12
  holidayGuideYear: now.getFullYear(),
  filter: 'all', // 'all' | 'overtime' | 'night' | 'rest'
  settings: { ...DEFAULT_SETTINGS },
  shifts: [],
  user: null,
  firebaseReady: false,
  firebaseSource: 'none',
  cloudSynced: false,
  modal: null,
  authError: '',
  authMessage: '',
  authBusy: false,
  liveClockStart: loadLiveClockStart(),
  toast: null,
};

let unsubAuth = null;
let unsubCloud = null;
let toastTimer = null;
let clockInterval = null;

function loadLiveClockStart() {
  try {
    const raw = localStorage.getItem(CLOCK_STORAGE_KEY);
    if (!raw) return null;
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 ? ts : null;
  } catch {
    return null;
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showToast(message) {
  state.toast = message;
  clearTimeout(toastTimer);
  renderToastOnly();
  toastTimer = setTimeout(() => {
    state.toast = null;
    renderToastOnly();
  }, 3400);
}

function renderToastOnly() {
  const existing = document.getElementById('sachar-toast');
  if (!state.toast) {
    if (existing) existing.remove();
    return;
  }
  if (existing) {
    existing.querySelector('span:last-child').textContent = state.toast;
    return;
  }
  const el = document.createElement('div');
  el.id = 'sachar-toast';
  el.className = 'snackbar';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="icon">${ICONS.check}</span><span>${escapeHtml(state.toast)}</span>`;
  document.body.appendChild(el);
}

function applyThemeAttributes() {
  const palette = state.settings.themePalette || 'mediterranean';
  const theme = state.settings.colorScheme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-palette', palette);
  document.documentElement.setAttribute('data-theme', theme);
}

function getMonthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function getFilteredPayroll() {
  const monthPrefix = getMonthKey(state.viewYear, state.viewMonth) + '-';
  const payrollAll = calculatePayroll(state.shifts, state.settings);
  const monthShifts = payrollAll.shifts.filter((s) => String(s.date || '').startsWith(monthPrefix));

  const bucketKeys = ['regular100', 'ot125', 'ot150', 'rest150', 'rest175', 'rest200'];
  const buckets = {};
  for (const k of bucketKeys) {
    buckets[k] = {
      minutes: 0,
      pay: 0,
      hours: 0,
      rateMultiplier: payrollAll.totals.buckets[k].rateMultiplier,
      label: payrollAll.totals.buckets[k].label,
    };
  }

  let totalNetMinutes = 0;
  let totalGrossMinutes = 0;
  let totalBreakMinutes = 0;
  let workPay = 0;
  const uniqueDates = new Set();
  const monthWeekKeys = new Set();

  for (const s of monthShifts) {
    totalNetMinutes += s.netMinutes;
    totalGrossMinutes += s.grossMinutes;
    totalBreakMinutes += s.unpaidBreakMin;
    workPay += s.totalPay;
    if (s.netMinutes > 0) uniqueDates.add(s.date);
    monthWeekKeys.add(s.weekKey);
    for (const k of bucketKeys) {
      buckets[k].minutes += s.buckets[k].minutes;
      buckets[k].pay += s.buckets[k].pay;
    }
  }

  for (const k of bucketKeys) {
    buckets[k].hours = Math.round((buckets[k].minutes / 60) * 100) / 100;
    buckets[k].pay = Math.round(buckets[k].pay * 100) / 100;
  }

  const totalRegularMinutes = buckets.regular100.minutes + buckets.rest150.minutes;
  const regularBasePay =
    Math.round(monthShifts.reduce((acc, s) => acc + (s.regularBasePay || 0), 0) * 100) / 100;

  const uniqueDaysWorked = uniqueDates.size;
  let travelPay = uniqueDaysWorked * Math.max(0, Number(state.settings.travelDaily || 0));
  if (Number(state.settings.travelMonthlyCap) > 0) {
    travelPay = Math.min(travelPay, Number(state.settings.travelMonthlyCap));
  }
  workPay = Math.round(workPay * 100) / 100;
  travelPay = Math.round(travelPay * 100) / 100;
  const grandTotalPay = Math.round((workPay + travelPay) * 100) / 100;

  const totalOtMinutes =
    buckets.ot125.minutes + buckets.ot150.minutes + buckets.rest175.minutes + buckets.rest200.minutes;
  const totalRestMinutes =
    buckets.rest150.minutes + buckets.rest175.minutes + buckets.rest200.minutes;

  const weeks = payrollAll.weeks.filter((w) => monthWeekKeys.has(w.weekKey));

  const insights = payrollAll.insights.filter((ins) => {
    if (ins.id === 'min_wage') return true;
    if (ins.id.startsWith('weekly_ot_') || ins.id.startsWith('night_week_')) {
      return Array.from(monthWeekKeys).some((wk) => ins.id.endsWith(wk));
    }
    if (ins.id === 'max_daily_12h') return monthShifts.some((s) => s.netMinutes > ISRAEL_LABOR_LAW_2026.MAX_DAILY_HOURS_LEGAL * 60);
    if (ins.id === 'short_rest_between') return monthShifts.some((s) => s.shortRestWarning);
    return true;
  });

  const netEstimate = calculateIsraeliNetSalary({
    grossTotal: grandTotalPay,
    workPay,
    regularBasePay,
    settings: state.settings,
  });

  return {
    settings: payrollAll.settings,
    baseHourlyRate: payrollAll.baseHourlyRate,
    shifts: monthShifts,
    weeks,
    insights,
    netEstimate,
    totals: {
      shiftCount: monthShifts.length,
      uniqueDaysWorked,
      totalGrossMinutes,
      totalBreakMinutes,
      totalNetMinutes,
      totalNetHours: Math.round((totalNetMinutes / 60) * 100) / 100,
      totalRegularMinutes,
      totalOtMinutes,
      totalOtHours: Math.round((totalOtMinutes / 60) * 100) / 100,
      totalRestMinutes,
      totalRestHours: Math.round((totalRestMinutes / 60) * 100) / 100,
      regularBasePay,
      workPay,
      travelPay,
      grandTotalPay,
      avgEffectiveHourly:
        totalNetMinutes > 0
          ? Math.round((workPay / (totalNetMinutes / 60)) * 100) / 100
          : payrollAll.baseHourlyRate,
      fullTimeProgressPct: Math.min(
        150,
        Math.round((totalNetMinutes / (ISRAEL_LABOR_LAW_2026.FULL_TIME_MONTHLY_HOURS * 60)) * 100),
      ),
      buckets,
    },
  };
}

function filterShiftList(calculatedShifts) {
  const list = [...calculatedShifts].sort((a, b) => b.startAbs - a.startAbs);
  if (state.filter === 'overtime') return list.filter((s) => s.otMinutes > 0);
  if (state.filter === 'night') return list.filter((s) => s.isNightShift);
  if (state.filter === 'rest') {
    return list.filter(
      (s) =>
        s.restMinutesCount > 0 ||
        s.statutoryHolidayMinutesCount > 0 ||
        s.dayType === 'holiday' ||
        s.dayType === 'shabbat',
    );
  }
  return list;
}

/**
 * Parse Firebase Config from JSON OR raw JS snippet copied directly from Firebase Console.
 */
function parseFirebaseConfigInput(rawText) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('יש להדביק את אובייקט ההגדרות של Firebase.');

  try {
    const parsed = JSON.parse(text);
    if (parsed && parsed.apiKey) return parsed;
  } catch {
    // Fallback: extract fields from JS snippet
  }

  const keys = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
  const result = {};
  for (const key of keys) {
    const re = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
    const m = text.match(re);
    if (m) result[key] = m[1].trim();
  }

  if (!result.apiKey || !result.projectId || !result.appId) {
    throw new Error('לא הצלחנו לזהות apiKey, projectId ו-appId. הדבק את אובייקט firebaseConfig מ-Firebase Console.');
  }
  return result;
}

/* ==========================================================================
   Persistence Operations
   ========================================================================== */

async function persistSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  applyThemeAttributes();

  if (state.user) {
    try {
      await saveCloudSettings(state.user.uid, patch);
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    localStore.saveSettings(state.settings);
  }
  render();
}

async function saveShift(shiftObj) {
  const customRateNum = shiftObj.useCustomRate ? Number(shiftObj.customHourlyRate) : NaN;
  const shift = {
    id: shiftObj.id || `sh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    date: shiftObj.date,
    startTime: shiftObj.startTime,
    endTime: shiftObj.endTime,
    breakMinutes: Number(shiftObj.breakMinutes || 0),
    breakPaid: Boolean(shiftObj.breakPaid),
    dayType: shiftObj.dayType || 'regular',
    customHourlyRate:
      Number.isFinite(customRateNum) && customRateNum > 0
        ? Math.round(customRateNum * 100) / 100
        : null,
    note: String(shiftObj.note || '').trim(),
  };

  const parsed = parseDateYMD(shift.date);
  state.viewYear = parsed.year;
  state.viewMonth = parsed.month;

  if (state.user) {
    try {
      await upsertCloudShift(state.user.uid, shift);
      showToast('המשמרת נשמרה וסונכרנה ל-Firebase');
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    const idx = state.shifts.findIndex((s) => s.id === shift.id);
    if (idx >= 0) state.shifts[idx] = shift;
    else state.shifts.push(shift);
    localStore.saveShifts(state.shifts);
    showToast('המשמרת נשמרה בהצלחה');
  }

  state.modal = null;
  render();
}

async function removeShift(shiftId) {
  if (state.user) {
    try {
      await deleteCloudShift(state.user.uid, shiftId);
      showToast('המשמרת נמחקה מהענן');
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    state.shifts = state.shifts.filter((s) => s.id !== shiftId);
    localStore.saveShifts(state.shifts);
    showToast('המשמרת נמחקה');
  }
  render();
}

async function loadSampleDataForCurrentMonth() {
  const samples = createSampleShiftsForMonth(state.viewYear, state.viewMonth);
  if (state.user) {
    try {
      await batchUpsertCloudShifts(state.user.uid, samples);
      showToast('נטענו משמרות לדוגמה לענן');
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    const existingIds = new Set(state.shifts.map((s) => s.id));
    for (const s of samples) {
      if (!existingIds.has(s.id)) state.shifts.push(s);
    }
    localStore.saveShifts(state.shifts);
    showToast('נטענו משמרות לדוגמה לחודש זה');
  }
  render();
}

async function removeSampleShifts() {
  const sampleIds = state.shifts
    .filter((s) => String(s.id || '').startsWith('sample-'))
    .map((s) => s.id);
  if (sampleIds.length === 0) return;

  if (state.user) {
    try {
      await batchDeleteCloudShifts(state.user.uid, sampleIds);
      showToast(`נמחקו ${sampleIds.length} משמרות דוגמה מהענן`);
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    const idSet = new Set(sampleIds);
    state.shifts = state.shifts.filter((s) => !idSet.has(s.id));
    localStore.saveShifts(state.shifts);
    showToast(`נמחקו ${sampleIds.length} משמרות דוגמה`);
  }
  render();
}

/* ==========================================================================
   Firebase Auth Lifecycle Binding
   ========================================================================== */

function bindFirebaseAuth() {
  if (unsubAuth) {
    unsubAuth();
    unsubAuth = null;
  }
  if (unsubCloud) {
    unsubCloud();
    unsubCloud = null;
  }

  const initRes = initFirebaseIfConfigured();
  state.firebaseReady = initRes.ready;
  state.firebaseSource = initRes.source;

  if (!initRes.ready) {
    state.user = null;
    state.cloudSynced = false;
    loadLocalState();
    render();
    return;
  }

  unsubAuth = subscribeAuth((user) => {
    state.user = user;
    if (unsubCloud) {
      unsubCloud();
      unsubCloud = null;
    }

    if (!user) {
      state.cloudSynced = false;
      loadLocalState();
      render();
      return;
    }

    // Cloud Firestore is the sole source of truth when signed in.
    // Never upload localStorage shifts or localStorage settings into Firestore automatically.
    state.cloudSynced = false;
    state.shifts = [];
    state.settings = { ...DEFAULT_SETTINGS };
    applyThemeAttributes();

    unsubCloud = subscribeCloudData(user.uid, {
      onSettings: (cloudSettings) => {
        state.settings = cloudSettings ? { ...DEFAULT_SETTINGS, ...cloudSettings } : { ...DEFAULT_SETTINGS };
        applyThemeAttributes();
        render();
      },
      onShifts: (cloudShifts) => {
        state.cloudSynced = true;
        state.shifts = cloudShifts;
        render();
      },
      onError: (err) => {
        showToast(translateFirebaseError(err));
      },
    });

    render();
  });
}

function loadLocalState() {
  state.settings = localStore.loadSettings();
  state.shifts = localStore.loadShifts();
  applyThemeAttributes();
}

/* ==========================================================================
   Live Clock-In / Clock-Out Timer
   ========================================================================== */

function startLiveClock() {
  const startTs = Date.now();
  state.liveClockStart = startTs;
  localStorage.setItem(CLOCK_STORAGE_KEY, String(startTs));
  ensureClockTicker();
  showToast('שעון הנוכחות הופעל — עבודה נעימה!');
  render();
}

function stopLiveClockAndOpenModal() {
  if (!state.liveClockStart) return;
  const startDate = new Date(state.liveClockStart);
  const endDate = new Date();
  localStorage.removeItem(CLOCK_STORAGE_KEY);
  state.liveClockStart = null;
  if (clockInterval) {
    clearInterval(clockInterval);
    clockInterval = null;
  }

  const ymd = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}-${String(startDate.getDate()).padStart(2, '0')}`;
  const startHM = `${String(startDate.getHours()).padStart(2, '0')}:${String(startDate.getMinutes()).padStart(2, '0')}`;
  let endHM = `${String(endDate.getHours()).padStart(2, '0')}:${String(endDate.getMinutes()).padStart(2, '0')}`;
  if (endHM === startHM) {
    const plusOne = new Date(endDate.getTime() + 60000);
    endHM = `${String(plusOne.getHours()).padStart(2, '0')}:${String(plusOne.getMinutes()).padStart(2, '0')}`;
  }

  openShiftModal({
    date: ymd,
    startTime: startHM,
    endTime: endHM,
    breakMinutes: state.settings.defaultBreakMinutes || 0,
    breakPaid: state.settings.breakPaid,
    dayType: 'regular',
    note: 'הוחתם בשעון נוכחות חי',
  });
}

function formatElapsedHMS(startTs) {
  const sec = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function ensureClockTicker() {
  if (clockInterval) clearInterval(clockInterval);
  if (!state.liveClockStart) return;
  clockInterval = setInterval(() => {
    const el = document.getElementById('live-clock-readout');
    if (el && state.liveClockStart) {
      el.textContent = formatElapsedHMS(state.liveClockStart);
    }
  }, 1000);
}

/* ==========================================================================
   CSV Export (UTF-8 BOM for Hebrew Excel compatibility)
   ========================================================================== */

function exportMonthCSV() {
  const payroll = getFilteredPayroll();
  const net = payroll.netEstimate;
  const rows = [
    [
      'תאריך',
      'יום',
      'כניסה',
      'יציאה',
      'הפסקה (דק׳)',
      'שעות נטו',
      'שכר בסיס לשעה (₪)',
      '100% רגילות',
      '125% נוספות',
      '150% נוספות',
      '150% שבת/חג',
      '175% שבת/חג',
      '200% שבת/חג',
      'חג שזוהה',
      'סה"כ לתשלום (₪)',
      'הערות',
    ],
  ];

  for (const s of payroll.shifts) {
    rows.push([
      s.date,
      HEBREW_DAYS_FULL[s.dateInfo.dayOfWeek],
      s.startTime,
      s.endTime,
      s.unpaidBreakMin,
      (s.netMinutes / 60).toFixed(2),
      s.baseHourlyRate.toFixed(2),
      (s.buckets.regular100.minutes / 60).toFixed(2),
      (s.buckets.ot125.minutes / 60).toFixed(2),
      (s.buckets.ot150.minutes / 60).toFixed(2),
      (s.buckets.rest150.minutes / 60).toFixed(2),
      (s.buckets.rest175.minutes / 60).toFixed(2),
      (s.buckets.rest200.minutes / 60).toFixed(2),
      `"${(s.detectedHolidayNames || []).join(' / ')}"`,
      s.totalPay.toFixed(2),
      `"${String(s.note || '').replaceAll('"', '""')}"`,
    ]);
  }

  rows.push([]);
  rows.push(['סיכום חודשי (2026)', `${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}`]);
  rows.push(['שכר בסיס שעתי', payroll.baseHourlyRate.toFixed(2)]);
  rows.push(['סה"כ שכר עבודה', payroll.totals.workPay.toFixed(2)]);
  rows.push(['דמי נסיעות', payroll.totals.travelPay.toFixed(2)]);
  rows.push(['סה"כ ברוטו משוער', payroll.totals.grandTotalPay.toFixed(2)]);
  rows.push(['מס הכנסה (משוער)', (-net.incomeTax).toFixed(2)]);
  rows.push(['ביטוח לאומי (עובד)', (-net.nationalInsurance).toFixed(2)]);
  rows.push(['ביטוח בריאות (עובד)', (-net.healthTax).toFixed(2)]);
  rows.push(['הפרשת עובד לפנסיה', (-net.pensionEmployee).toFixed(2)]);
  if (net.khEmployee > 0) rows.push(['קרן השתלמות (עובד)', (-net.khEmployee).toFixed(2)]);
  rows.push(['שכר נטו משוער בבנק', net.netSalary.toFixed(2)]);

  const csvContent = '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sachar-${getMonthKey(state.viewYear, state.viewMonth)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('קובץ ה-CSV יוצא בהצלחה (כולל חישוב נטו)');
}

/* ==========================================================================
   Modal Helpers
   ========================================================================== */

function openShiftModal(existing = null) {
  const todayStr = `${state.viewYear}-${String(state.viewMonth).padStart(2, '0')}-${String(
    Math.min(now.getDate(), new Date(Date.UTC(state.viewYear, state.viewMonth, 0)).getUTCDate()),
  ).padStart(2, '0')}`;

  const existingCustomRate =
    existing && Number(existing.customHourlyRate) > 0 ? Number(existing.customHourlyRate) : '';

  state.modal = {
    type: 'shift',
    shift: existing
      ? {
          ...existing,
          useCustomRate: Boolean(existingCustomRate),
          customHourlyRate: existingCustomRate,
        }
      : {
          id: null,
          date: todayStr,
          startTime: '08:00',
          endTime: '17:06',
          breakMinutes: state.settings.defaultBreakMinutes || 30,
          breakPaid: state.settings.breakPaid,
          dayType: 'regular',
          useCustomRate: false,
          customHourlyRate: '',
          note: '',
        },
  };
  render();
}

function openAuthModal(mode = null) {
  state.authError = '';
  state.authMessage = '';
  const initialMode = mode || (state.firebaseReady ? 'login' : 'config');
  state.modal = { type: 'auth', mode: initialMode };
  render();
}

/* ==========================================================================
   HTML View Builders
   ========================================================================== */

function renderNavigationRail() {
  const navItems = [
    { id: 'dashboard', label: 'משמרות', icon: ICONS.dashboard },
    { id: 'settings', label: 'הגדרות', icon: ICONS.tune },
    { id: 'law', label: 'חוקי עבודה', icon: ICONS.gavel },
  ];

  return `
    <aside class="nav-rail" aria-label="ניווט ראשי">
      <div class="brand-badge" title="שכר+ | Material 3 Expressive">
        <span class="shape-bg">${M3_SHAPES.softBurst}</span>
        <span class="brand-letter">₪+</span>
      </div>

      <button class="rail-fab" data-action="open-add-shift" title="הוסף משמרת חדשה" aria-label="הוסף משמרת חדשה">
        <span class="icon icon-lg">${ICONS.add}</span>
      </button>

      <nav class="rail-items">
        ${navItems
          .map(
            (item) => `
          <button class="rail-item ${state.tab === item.id ? 'active' : ''}" data-action="set-tab" data-tab="${item.id}">
            <span class="rail-pill"><span class="icon">${item.icon}</span></span>
            <span>${item.label}</span>
          </button>`,
          )
          .join('')}
      </nav>

      <div class="rail-footer">
        <button class="icon-btn" data-action="toggle-theme" title="החלף מצב בהיר / כהה" aria-label="החלף מצב תצוגה">
          <span class="icon">${state.settings.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
        </button>
      </div>
    </aside>

    <nav class="mobile-nav" aria-label="ניווט מובייל">
      ${navItems
        .map(
          (item) => `
        <button class="mobile-nav-item ${state.tab === item.id ? 'active' : ''}" data-action="set-tab" data-tab="${item.id}">
          <span class="mobile-nav-pill"><span class="icon">${item.icon}</span></span>
          <span>${item.label}</span>
        </button>`,
        )
        .join('')}
    </nav>
  `;
}

function renderTopBar() {
  const titles = {
    dashboard: { title: 'שכר+ · מעקב שעות, ברוטו ונטו', sub: 'חישוב מלא לפי חוקי העבודה, מדרגות המס (2026) ו-9 ימי החג הממלכתיים בישראל' },
    settings: { title: 'הגדרות שכר, מסים וחגים', sub: 'התאם שכר בסיס, תקן שבוע עבודה, נקודות זיכוי, פנסיה וזיהוי חגים אוטומטי' },
    law: { title: 'מדריך חוקי העבודה, חגים ומסים (2026)', sub: 'כללי שעות נוספות, לוח 9 ימי החג המזכים ב-150%+ ומדרגות המס העדכניות' },
  };
  const info = titles[state.tab];

  let authChipHtml;
  if (state.user) {
    const displayName = state.user.displayName || state.user.email?.split('@')[0] || 'משתמש מחובר';
    const initial = displayName.charAt(0).toUpperCase();
    authChipHtml = `
      <button class="auth-chip" data-action="open-auth" data-mode="account" id="btn-auth-status">
        <span class="auth-avatar">
          ${state.user.photoURL ? `<img src="${escapeHtml(state.user.photoURL)}" alt="" />` : escapeHtml(initial)}
        </span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">${escapeHtml(displayName)}</span>
          <span class="auth-chip-status"><span class="status-dot online"></span>מסונכרן ל-Firebase</span>
        </span>
      </button>
    `;
  } else {
    authChipHtml = `
      <button class="auth-chip" data-action="open-auth" id="btn-auth-status">
        <span class="auth-avatar"><span class="icon">${ICONS.firebase}</span></span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">${state.firebaseReady ? 'התחבר עם Firebase' : 'חבר חשבון Firebase'}</span>
          <span class="auth-chip-status"><span class="status-dot local"></span>${state.firebaseReady ? 'שמירה מקומית · התחבר לסנכרון' : 'מצב מקומי · לחץ להגדרה'}</span>
        </span>
      </button>
    `;
  }

  return `
    <header class="top-bar">
      <div class="top-bar-title">
        <div>
          <h1>${info.title}</h1>
          <div class="top-bar-subtitle">${info.sub}</div>
        </div>
      </div>

      <div class="top-bar-actions">
        <button class="icon-btn icon-btn-tonal" data-action="cycle-palette" title="החלף פלטת צבעים דינמית" aria-label="החלף פלטת צבעים">
          <span class="icon">${ICONS.palette}</span>
        </button>
        <button class="icon-btn icon-btn-tonal" data-action="toggle-theme" title="מצב בהיר / כהה" aria-label="מצב בהיר או כהה">
          <span class="icon">${state.settings.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
        </button>
        ${authChipHtml}
      </div>
    </header>
  `;
}

function renderDashboardView() {
  const payroll = getFilteredPayroll();
  const t = payroll.totals;
  const b = t.buckets;
  const net = payroll.netEstimate;
  const totalMin = Math.max(1, t.totalNetMinutes);

  const tierSegments = [
    { key: 'regular100', label: 'רגילות 100%', min: b.regular100.minutes, color: 'var(--md-tier-100)' },
    { key: 'ot125', label: 'נוספות 125%', min: b.ot125.minutes, color: 'var(--md-tier-125)' },
    { key: 'ot150', label: 'נוספות 150%', min: b.ot150.minutes, color: 'var(--md-tier-150)' },
    { key: 'rest150', label: 'שבת/חג 150%', min: b.rest150.minutes, color: 'var(--md-tier-rest)' },
    {
      key: 'restOt',
      label: 'שבת/חג 175%-200%',
      min: b.rest175.minutes + b.rest200.minutes,
      color: 'var(--md-tier-rest-ot)',
    },
  ].filter((seg) => seg.min > 0);

  const filteredShifts = filterShiftList(payroll.shifts);
  const isNetView = state.heroMode === 'net';

  return `
    <!-- Hero Grid -->
    <section class="hero-grid" aria-label="סיכום שכר חודשי">
      <div class="hero-card">
        <div class="hero-shape-decor">${M3_SHAPES.softBurst}</div>

        <div class="hero-header-row">
          <div class="month-nav" role="group" aria-label="בחירת חודש">
            <button class="icon-btn" data-action="prev-month" title="חודש קודם" aria-label="חודש קודם">
              <span class="icon">${ICONS.chevronRight}</span>
            </button>
            <span class="month-nav-label">${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}</span>
            <button class="icon-btn" data-action="next-month" title="חודש הבא" aria-label="חודש הבא">
              <span class="icon">${ICONS.chevronLeft}</span>
            </button>
          </div>

          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <div class="m3-btn-group" role="group" aria-label="תצוגת ברוטו או נטו">
              <button class="m3-btn-group-item ${!isNetView ? 'active' : ''}" data-action="set-hero-mode" data-mode="gross" id="btn-hero-gross">ברוטו</button>
              <button class="m3-btn-group-item ${isNetView ? 'active' : ''}" data-action="set-hero-mode" data-mode="net" id="btn-hero-net">נטו משוער</button>
            </div>
            <button class="wage-pill tabular" data-action="set-tab" data-tab="settings" title="ערוך שכר בסיס">
              <span>${payroll.baseHourlyRate.toFixed(2)} ₪/שעה</span>
              <span class="icon" style="width:15px;height:15px">${ICONS.edit}</span>
            </button>
          </div>
        </div>

        <div class="hero-salary-block">
          <div class="hero-eyebrow">
            ${isNetView ? 'שכר נטו משוער בבנק (אחרי מס הכנסה 2026, ביטוח לאומי, בריאות ופנסיה)' : 'שכר ברוטו משוער לחודש (כולל שעות נוספות, חגים ונסיעות)'}
          </div>
          <div class="hero-amount tabular" id="hero-total-pay">${formatCurrencyILS(isNetView ? net.netSalary : t.grandTotalPay)}</div>
          <div class="hero-subline tabular">
            ${
              isNetView
                ? `<span>ברוטו כולל: <strong>${formatCurrencyILS(t.grandTotalPay)}</strong></span>
                   <span>סה"כ ניכויים: ${formatCurrencyILS(net.totalDeductions)} (${net.effectiveDeductionPct}%)</span>
                   <span>נקודות זיכוי: ${state.settings.creditPoints}</span>`
                : `<span>נטו משוער בבנק: <strong>${formatCurrencyILS(net.netSalary)}</strong></span>
                   <span>עבודה: ${formatCurrencyILS(t.workPay)}</span>
                   <span>נסיעות (${t.uniqueDaysWorked} ימים): ${formatCurrencyILS(t.travelPay)}</span>`
            }
          </div>
        </div>

        <div class="tier-bar-wrap">
          <div class="tier-bar" role="img" aria-label="התפלגות מדרגות שכר">
            ${
              tierSegments.length
                ? tierSegments
                    .map(
                      (seg) =>
                        `<div class="tier-segment" style="width:${((seg.min / totalMin) * 100).toFixed(2)}%;background:${seg.color}" title="${seg.label}: ${formatMinutesToHM(seg.min)} ש׳"></div>`,
                    )
                    .join('')
                : '<div class="tier-segment" style="width:100%;background:var(--md-outline-variant);opacity:0.4"></div>'
            }
          </div>
          <div class="tier-legend tabular">
            ${tierSegments
              .map(
                (seg) => `
              <span class="legend-item">
                <span class="legend-swatch" style="background:${seg.color}"></span>
                <span>${seg.label} (${formatMinutesToHM(seg.min)})</span>
              </span>`,
              )
              .join('')}
          </div>
        </div>
      </div>

      <!-- Right Column: Live Clock-In + 4 KPIs -->
      <div class="hero-side">
        <div class="live-clock-card ${state.liveClockStart ? 'running' : ''}">
          <div class="live-clock-info">
            <span class="live-clock-label">${state.liveClockStart ? 'משמרת פעילה כעת' : 'שעון נוכחות חי'}</span>
            <span class="live-clock-timer tabular" id="live-clock-readout">
              ${state.liveClockStart ? formatElapsedHMS(state.liveClockStart) : 'מוכן להחתמה'}
            </span>
          </div>
          ${
            state.liveClockStart
              ? `<button class="m3-btn m3-btn-filled" data-action="stop-clock" id="btn-live-clock">
                  <span class="icon">${ICONS.stop}</span>
                  <span>סיים ושמור</span>
                </button>`
              : `<button class="m3-btn m3-btn-tonal" data-action="start-clock" id="btn-live-clock">
                  <span class="icon">${ICONS.play}</span>
                  <span>התחל משמרת</span>
                </button>`
          }
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">שעות נטו בחודש</span>
            <span class="kpi-value tabular">${formatMinutesToHM(t.totalNetMinutes)}</span>
            <span class="kpi-meta tabular">${t.fullTimeProgressPct}% מתקן 182 ש׳ (${t.shiftCount} משמרות)</span>
          </div>
          <div class="kpi-card tone-secondary">
            <span class="kpi-label">שעות נוספות</span>
            <span class="kpi-value tabular">${formatMinutesToHM(t.totalOtMinutes)}</span>
            <span class="kpi-meta tabular">${formatCurrencyILS(b.ot125.pay + b.ot150.pay + b.rest175.pay + b.rest200.pay)}</span>
          </div>
          <div class="kpi-card tone-tertiary">
            <span class="kpi-label">שבת וחג (150%+)</span>
            <span class="kpi-value tabular">${formatMinutesToHM(t.totalRestMinutes)}</span>
            <span class="kpi-meta tabular">${formatCurrencyILS(b.rest150.pay + b.rest175.pay + b.rest200.pay)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">שכר נטו משוער</span>
            <span class="kpi-value tabular" style="color:var(--md-primary)">${formatCurrencyILS(net.netSalary)}</span>
            <span class="kpi-meta tabular">ניכויים: ${net.effectiveDeductionPct}% · מדרגה ${Math.round(net.marginalTaxRate * 100)}%</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Legal Compliance Insights -->
    ${
      payroll.insights.length > 0
        ? `
      <section class="insights-stack" aria-label="תובנות זכויות עבודה">
        ${payroll.insights
          .map(
            (ins) => `
          <div class="insight-banner ${ins.severity}">
            <span class="icon">${ins.severity === 'warning' ? ICONS.warning : ICONS.info}</span>
            <div>
              <strong>${escapeHtml(ins.title)}</strong>
              <span>${escapeHtml(ins.detail)}</span>
            </div>
          </div>`,
          )
          .join('')}
      </section>`
        : ''
    }

    <!-- Net Salary Payslip Simulation Card (2026) -->
    ${renderNetPayslipCard(t, net)}

    <!-- Breakdown & Weekly 42h Chart -->
    <section class="section-grid" aria-label="פירוט מדרגות שכר ושבועות">
      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2>פירוט לפי מדרגות שכר בחוק</h2>
            <div class="card-subtitle">חישוב מצטבר (100% · 125% · 150% · 175% · 200%)</div>
          </div>
          <span class="tag-pill primary tabular">${t.totalNetHours.toFixed(2)} שעות</span>
        </div>

        <div class="bucket-list tabular">
          ${renderBucketRow('שעות רגילות (100%)', b.regular100, 'var(--md-tier-100)')}
          ${renderBucketRow('נוספות שעתיים ראשונות (125%)', b.ot125, 'var(--md-tier-125)')}
          ${renderBucketRow('נוספות מהשעה ה-3 (150%)', b.ot150, 'var(--md-tier-150)')}
          ${renderBucketRow('מנוחה שבועית / חג (150%)', b.rest150, 'var(--md-tier-rest)')}
          ${renderBucketRow('נוספות בשבת / חג — 2 ראשונות (175%)', b.rest175, 'var(--md-tier-rest-ot)')}
          ${renderBucketRow('נוספות בשבת / חג — מהשעה ה-3 (200%)', b.rest200, 'var(--md-tier-rest-ot)')}
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2>מעקב תקן 42 שעות שבועי</h2>
            <div class="card-subtitle">שבוע עבודה בישראל: ראשון עד שבת</div>
          </div>
          <span class="tag-pill neutral">קו תקן: 42ש׳</span>
        </div>

        ${
          payroll.weeks.length === 0
            ? `<p class="card-subtitle">הוסף משמרות לחודש זה כדי לראות את הפריסה השבועית מול תקן 42 השעות.</p>`
            : `<div class="weekly-chart tabular">
                ${payroll.weeks
                  .map((w) => {
                    const maxScaleMin = Math.max(54 * 60, w.totalMinutes);
                    const regPct = Math.min(100, (w.regularMinutes / maxScaleMin) * 100);
                    const otPct = Math.min(100 - regPct, (w.totalOtMinutes / maxScaleMin) * 100);
                    const capLeftPct = ((42 * 60) / maxScaleMin) * 100;
                    return `
                    <div class="week-row">
                      <div class="week-row-head">
                        <span>שבוע <bdi class="ltr-inline">${formatShortHebDate(w.weekKey)} – ${formatShortHebDate(w.weekEndYMD)}</bdi></span>
                        <span>${formatMinutesToHM(w.totalMinutes)} ש׳ ${w.totalOtMinutes > 0 ? `(${formatMinutesToHM(w.totalOtMinutes)} נוספות)` : ''} · ${formatCurrencyILS(w.totalPay)}</span>
                      </div>
                      <div class="week-bar-track" title="רגילות: ${formatMinutesToHM(w.regularMinutes)} | נוספות: ${formatMinutesToHM(w.totalOtMinutes)}">
                        <div class="week-bar-reg" style="width:${regPct.toFixed(1)}%"></div>
                        ${otPct > 0 ? `<div class="week-bar-ot" style="width:${otPct.toFixed(1)}%"></div>` : ''}
                        <div class="week-cap-line" style="right:${capLeftPct.toFixed(1)}%" title="תקן 42 שעות שבועיות"></div>
                      </div>
                    </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </section>

    <!-- Shifts List -->
    <section aria-label="רשימת משמרות">
      <div class="shifts-header">
        <div>
          <h2>יומן משמרות · ${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}</h2>
        </div>

        <div class="shifts-toolbar">
          <div class="chip-row" role="group" aria-label="סינון משמרות">
            ${[
              { id: 'all', label: `הכל (${payroll.shifts.length})` },
              { id: 'overtime', label: 'שעות נוספות' },
              { id: 'night', label: 'משמרות לילה' },
              { id: 'rest', label: 'שבת וחג' },
            ]
              .map(
                (f) => `
              <button class="m3-chip ${state.filter === f.id ? 'active' : ''}" data-action="set-filter" data-filter="${f.id}">
                ${f.label}
              </button>`,
              )
              .join('')}
          </div>

          ${(() => {
            const sampleCount = state.shifts.filter((s) => String(s.id || '').startsWith('sample-')).length;
            return sampleCount > 0
              ? `<button class="m3-btn m3-btn-danger m3-btn-sm" data-action="delete-sample-shifts" title="מחק את כל משמרות הדוגמה בלחיצה אחת">
                   <span class="icon">${ICONS.trash}</span>
                   <span>מחק דוגמאות (${sampleCount})</span>
                 </button>`
              : '';
          })()}
          <button class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-csv" title="ייצא דוח ל-Excel / CSV">
            <span class="icon">${ICONS.download}</span>
            <span>CSV</span>
          </button>
          <button class="m3-btn m3-btn-outlined m3-btn-sm" data-action="print-report" title="הדפס דוח שכר">
            <span class="icon">${ICONS.print}</span>
            <span>הדפסה</span>
          </button>
          <button class="m3-btn m3-btn-filled m3-btn-sm" data-action="open-add-shift" id="btn-add-shift-inline">
            <span class="icon">${ICONS.add}</span>
            <span>הוסף משמרת</span>
          </button>
        </div>
      </div>

      ${
        filteredShifts.length === 0
          ? renderEmptyShiftsState(payroll.shifts.length > 0)
          : `<div class="shifts-list">
              ${filteredShifts.map(renderShiftCard).join('')}
            </div>`
      }
    </section>
  `;
}

function renderNetPayslipCard(totals, net) {
  const s = state.settings;
  const g = Math.max(1, net.grossTotal);
  const netBarSegs = [
    { label: 'נטו בבנק', val: net.netSalary, color: 'var(--md-tier-100)' },
    { label: 'מס הכנסה', val: net.incomeTax, color: 'var(--md-tier-rest)' },
    { label: 'ביטוח לאומי ובריאות', val: net.btlTotal, color: 'var(--md-tier-150)' },
    { label: 'פנסיה וקה"ש', val: net.pensionEmployee + net.khEmployee, color: 'var(--md-tier-125)' },
  ].filter((x) => x.val > 0);

  return `
    <section class="payslip-card" aria-label="אומדן שכר נטו וניכויי חובה 2026" id="net-payslip-card">
      <div class="card-header">
        <div>
          <h2>אומדן תלוש שכר — מברוטו לנטו (2026)</h2>
          <div class="card-subtitle">מדרגות מס הכנסה 2026 (לאחר הריווח), ${s.creditPoints} נק׳ זיכוי, ביטוח לאומי (תקרת 7,703 ₪) ופנסיה</div>
        </div>
        <button class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-tab" data-tab="settings">
          <span class="icon">${ICONS.tune}</span>
          <span>התאם מסים ופנסיה</span>
        </button>
      </div>

      <div class="payslip-grid">
        <div class="payslip-summary-box tabular">
          <div>
            <div class="kpi-label">שכר נטו משוער לחשבון הבנק</div>
            <div class="payslip-net-amount" id="payslip-net-amount">${formatCurrencyILS(net.netSalary)}</div>
            <div class="payslip-deduction-meta" style="margin-top:4px">
              מתוך ברוטו של <strong>${formatCurrencyILS(net.grossTotal)}</strong> · סה"כ ניכויים: ${formatCurrencyILS(net.totalDeductions)} (${net.effectiveDeductionPct}%)
            </div>
          </div>

          <div>
            <div class="tier-bar" role="img" aria-label="חלוקת ברוטו לנטו וניכויים">
              ${
                netBarSegs.length
                  ? netBarSegs
                      .map((seg) => `<div class="tier-segment" style="width:${((seg.val / g) * 100).toFixed(2)}%;background:${seg.color}" title="${seg.label}: ${formatCurrencyILS(seg.val)}"></div>`)
                      .join('')
                  : '<div class="tier-segment" style="width:100%;background:var(--md-outline-variant);opacity:0.4"></div>'
              }
            </div>
            <div class="tier-legend" style="margin-top:8px">
              ${netBarSegs
                .map(
                  (seg) => `
                <span class="legend-item">
                  <span class="legend-swatch" style="background:${seg.color}"></span>
                  <span>${seg.label} (${Math.round((seg.val / g) * 100)}%)</span>
                </span>`,
                )
                .join('')}
            </div>
          </div>

          ${
            net.totalEmployerBenefits > 0
              ? `<div class="employer-strip">
                  <span>הפרשות מעסיק נוספות לחיסכון שלך (לא יורד מהנטו):</span>
                  <span><bdi class="ltr-inline">+${formatCurrencyILS(net.totalEmployerBenefits)}</bdi></span>
                </div>`
              : ''
          }
        </div>

        <div class="bucket-list tabular">
          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">מס הכנסה (מדרגה שולית ${Math.round(net.marginalTaxRate * 100)}%)</div>
              <div class="payslip-deduction-meta">
                מס לפני זיכויים ${formatCurrencyILS(net.grossIncomeTax)} · זיכוי ${s.creditPoints} נק׳ (<bdi class="ltr-inline">-${formatCurrencyILS(net.creditPointsValue)}</bdi>)${
                  net.pensionTaxCredit45a > 0 ? ` · זיכוי פנסיה סעיף 45א (<bdi class="ltr-inline">-${formatCurrencyILS(net.pensionTaxCredit45a)}</bdi>)` : ''
                }
              </div>
            </div>
            <strong style="color:${net.incomeTax > 0 ? 'var(--md-tier-rest)' : 'var(--md-primary)'}">
              ${net.incomeTax > 0 ? `<bdi class="ltr-inline">-${formatCurrencyILS(net.incomeTax)}</bdi>` : formatCurrencyILS(0)}
            </strong>
          </div>

          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">ביטוח לאומי (חלק עובד)</div>
              <div class="payslip-deduction-meta">1.04% עד 7,703 ₪ · 7.00% מעל (עד תקרת 51,910 ₪)</div>
            </div>
            <strong><bdi class="ltr-inline">-${formatCurrencyILS(net.nationalInsurance)}</bdi></strong>
          </div>

          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">דמי ביטוח בריאות (חלק עובד)</div>
              <div class="payslip-deduction-meta">3.23% עד 7,703 ₪ · 5.17% מעל (עד תקרת 51,910 ₪)</div>
            </div>
            <strong><bdi class="ltr-inline">-${formatCurrencyILS(net.healthTax)}</bdi></strong>
          </div>

          <div class="payslip-deduction-row" style="${!s.enablePension ? 'opacity:0.55' : ''}">
            <div>
              <div style="font-weight:700">הפרשת עובד לפנסיה (${s.enablePension ? `${s.pensionEmployeePct}%` : 'כבוי'})</div>
              <div class="payslip-deduction-meta">
                שכר קובע לפנסיה: ${formatCurrencyILS(net.pensionBase)} (${s.pensionBaseMode === 'all_work' ? 'כלל שכר עבודה' : 'שעות רגילות ללא נוספות — לפי החוק'})
              </div>
            </div>
            <strong>${net.pensionEmployee > 0 ? `<bdi class="ltr-inline">-${formatCurrencyILS(net.pensionEmployee)}</bdi>` : formatCurrencyILS(0)}</strong>
          </div>

          ${
            s.enableKerenHishtalmut
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">קרן השתלמות (חלק עובד ${s.khEmployeePct}%)</div>
                    <div class="payslip-deduction-meta">המעסיק מפריש בנוסף ${s.khEmployerPct}% (<bdi class="ltr-inline">+${formatCurrencyILS(net.employerKH)}</bdi>)</div>
                  </div>
                  <strong><bdi class="ltr-inline">-${formatCurrencyILS(net.khEmployee)}</bdi></strong>
                </div>`
              : ''
          }
        </div>
      </div>
    </section>
  `;
}

function renderBucketRow(label, bucket, color) {
  const dimmed = bucket.minutes === 0 ? 'style="opacity:0.55"' : '';
  return `
    <div class="bucket-row" ${dimmed}>
      <div class="bucket-name">
        <span class="legend-swatch" style="background:${color}"></span>
        <span>${label}</span>
      </div>
      <div class="bucket-hours">${formatMinutesToHM(bucket.minutes)} ש׳</div>
      <div class="bucket-pay">${formatCurrencyILS(bucket.pay)}</div>
    </div>
  `;
}

function renderShiftCard(shift) {
  const badgeClass =
    shift.restMinutesCount > 0 || shift.statutoryHolidayMinutesCount > 0 || shift.dayType === 'holiday' || shift.dayType === 'shabbat'
      ? 'is-rest'
      : shift.isNightShift
        ? 'is-night'
        : '';

  const tierPills = Object.values(shift.buckets)
    .filter((b) => b.minutes > 0)
    .map((b) => `<span class="tier-chip tabular"><bdi class="ltr-inline">${formatMinutesToHM(b.minutes)} × ${Math.round(b.rateMultiplier * 100)}%</bdi></span>`)
    .join('');

  return `
    <article class="shift-card" data-shift-id="${escapeHtml(shift.id)}">
      <div class="shift-date-badge ${badgeClass}">
        <span class="shift-date-day tabular">${shift.dateInfo.day}</span>
        <span class="shift-date-dow">יום ${HEBREW_DAYS_SHORT[shift.dateInfo.dayOfWeek]}</span>
      </div>

      <div class="shift-main">
        <div class="shift-top-line">
          <span class="shift-time-range tabular"><bdi class="ltr-inline">${escapeHtml(shift.startTime)} – ${escapeHtml(shift.endTime)}${shift.crossesMidnight ? ' (+1)' : ''}</bdi></span>
          <span class="shift-net-pill tabular">${formatMinutesToHM(shift.netMinutes)} ש׳ נטו${shift.unpaidBreakMin > 0 ? ` · ניכוי ${shift.unpaidBreakMin} דק׳` : ''}</span>
          ${shift.note ? `<span class="shift-note">${escapeHtml(shift.note)}</span>` : ''}
        </div>

        ${
          shift.tags.length > 0
            ? `<div class="shift-tags">
                ${shift.tags.map((tag) => `<span class="tag-pill ${tag.tone}">${escapeHtml(tag.label)}</span>`).join('')}
              </div>`
            : ''
        }

        <div class="shift-tiers">${tierPills}</div>
      </div>

      <div class="shift-end-col">
        <div class="shift-pay tabular">${formatCurrencyILS(shift.totalPay)}</div>
        <div class="shift-actions">
          <button class="icon-btn" data-action="edit-shift" data-id="${escapeHtml(shift.id)}" title="ערוך משמרת" aria-label="ערוך משמרת">
            <span class="icon">${ICONS.edit}</span>
          </button>
          <button class="icon-btn" data-action="delete-shift" data-id="${escapeHtml(shift.id)}" title="מחק משמרת" aria-label="מחק משמרת">
            <span class="icon">${ICONS.trash}</span>
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderEmptyShiftsState(hasUnfilteredShifts) {
  return `
    <div class="empty-state">
      <div class="empty-shape">
        <span class="shape-bg">${M3_SHAPES.clover}</span>
        <span class="icon icon-lg" style="position:relative;z-index:1">${ICONS.clock}</span>
      </div>
      <h3>${hasUnfilteredShifts ? 'אין משמרות שתואמות לסינון שנבחר' : `אין משמרות לחודש ${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}`}</h3>
      <p class="card-subtitle" style="max-width:420px">
        ${
          hasUnfilteredShifts
            ? 'נסה לעבור לסינון "הכל" כדי לראות את כל המשמרות בחודש.'
            : 'התחל להזין משמרות, הפעל את שעון הנוכחות החי או טען שבוע לדוגמה כדי לראות את חישוב השכר בפעולה.'
        }
      </p>
      <div class="chip-row" style="justify-content:center">
        <button class="m3-btn m3-btn-filled" data-action="open-add-shift">
          <span class="icon">${ICONS.add}</span>
          <span>הוסף משמרת ראשונה</span>
        </button>
        ${
          hasUnfilteredShifts
            ? `<button class="m3-btn m3-btn-tonal" data-action="set-filter" data-filter="all">הצג הכל</button>`
            : `<button class="m3-btn m3-btn-tonal" data-action="load-samples">טען משמרות לדוגמה</button>`
        }
      </div>
    </div>
  `;
}

/* ==========================================================================
   Settings View
   ========================================================================== */

function renderSettingsView() {
  const s = state.settings;
  const effRate = getEffectiveHourlyRate(s);
  const belowMin = effRate > 0 && effRate < ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY - 0.001;

  return `
    <div class="settings-grid">
      <!-- Card 1: Base Wage -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>שכר בסיס ונסיעות</h2>
            <div class="card-subtitle">הבסיס לכל חישובי 100%, 125%, 150%, 175% ו-200%</div>
          </div>
          <span class="tag-pill primary tabular">${effRate.toFixed(2)} ₪/שעה</span>
        </div>

        <div class="field-group">
          <label class="field-label">שיטת הזנת שכר</label>
          <div class="m3-btn-group" role="group">
            <button class="m3-btn-group-item ${s.wageType === 'hourly' ? 'active' : ''}" data-action="setting-set" data-key="wageType" data-val="hourly">שכר שעתי (₪/שעה)</button>
            <button class="m3-btn-group-item ${s.wageType === 'monthly' ? 'active' : ''}" data-action="setting-set" data-key="wageType" data-val="monthly">שכר חודשי ברוטו</button>
          </div>
        </div>

        ${
          s.wageType === 'hourly'
            ? `
          <div class="field-group">
            <label class="field-label" for="input-hourly-rate">
              <span>שכר בסיס לשעה (₪)</span>
              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-min-wage-hourly">שכר מינימום 2026 (${ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY.toFixed(2)} ₪)</button>
            </label>
            <input id="input-hourly-rate" class="m3-input tabular" type="number" step="0.1" min="0" value="${s.hourlyRate}" data-setting-input="hourlyRate" />
          </div>`
            : `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-monthly-salary">שכר חודשי ברוטו (₪)</label>
              <input id="input-monthly-salary" class="m3-input tabular" type="number" step="50" min="0" value="${s.monthlySalary}" data-setting-input="monthlySalary" />
            </div>
            <div class="field-group">
              <label class="field-label" for="select-divisor">מכסת שעות חודשית למשרה מלאה</label>
              <select id="select-divisor" class="m3-select" data-setting-input="monthlyHoursDivisor">
                <option value="182" ${Number(s.monthlyHoursDivisor) === 182 ? 'selected' : ''}>182 שעות (מגזר פרטי — 42ש׳/שבוע)</option>
                <option value="173.33" ${Math.abs(Number(s.monthlyHoursDivisor) - 173.33) < 0.1 ? 'selected' : ''}>173.33 שעות (מגזר ציבורי — 40ש׳/שבוע)</option>
                <option value="186" ${Number(s.monthlyHoursDivisor) === 186 ? 'selected' : ''}>186 שעות (תקן ישן)</option>
              </select>
            </div>
          </div>
          <div style="margin-bottom:14px">
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-min-wage-monthly">הגדר שכר מינימום חודשי 2026 (${ISRAEL_LABOR_LAW_2026.MIN_WAGE_MONTHLY.toLocaleString('he-IL')} ₪)</button>
          </div>`
        }

        ${
          belowMin
            ? `<div class="error-box">שים לב: שכר הבסיס (${effRate.toFixed(2)} ₪/ש׳) נמוך משכר המינימום החוקי בישראל (35.40 ₪/ש׳ החל מאפריל 2026).</div>`
            : ''
        }

        <div class="field-row-2">
          <div class="field-group">
            <label class="field-label" for="input-travel-daily">דמי נסיעות ליום עבודה (₪)</label>
            <input id="input-travel-daily" class="m3-input tabular" type="number" step="0.5" min="0" value="${s.travelDaily}" data-setting-input="travelDaily" />
            <span class="field-hint">תקרה יומית נפוצה: 22.60 ₪ ליום</span>
          </div>
          <div class="field-group">
            <label class="field-label" for="input-travel-cap">תקרת נסיעות חודשית (₪, 0 = ללא)</label>
            <input id="input-travel-cap" class="m3-input tabular" type="number" step="10" min="0" value="${s.travelMonthlyCap}" data-setting-input="travelMonthlyCap" />
            <span class="field-hint">למשל מחיר חופשי חודשי</span>
          </div>
        </div>
      </section>

      <!-- Card 2: Workweek, Rest Day & Auto Holidays -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>שבוע עבודה, שבת וחגים בישראל</h2>
            <div class="card-subtitle">תקן שעות נוספות וזיהוי אוטומטי של 9 ימי החג החוקיים</div>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label">מתכונת שבוע העבודה במקום העבודה</label>
          <div class="m3-btn-group" role="group">
            <button class="m3-btn-group-item ${s.workweekType === '5_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days">5 ימים (8.6ש׳ + יום 7.6ש׳)</button>
            <button class="m3-btn-group-item ${s.workweekType === '6_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="6_days">6 ימים (8ש׳ + שישי 7ש׳)</button>
          </div>
        </div>

        ${
          s.workweekType === '5_days'
            ? `
          <div class="field-group">
            <label class="field-label">היום המקוצר בשבוע (7 שעות ו-36 דקות — צו 42 שעות)</label>
            <div class="m3-btn-group" role="group">
              ${[0, 1, 2, 3, 4]
                .map(
                  (d) => `
                <button class="m3-btn-group-item ${Number(s.shortenedDay) === d ? 'active' : ''}" data-action="setting-set" data-key="shortenedDay" data-val="${d}" data-type="number">
                  ${HEBREW_DAYS_SHORT[d]}
                </button>`,
                )
                .join('')}
            </div>
          </div>`
            : ''
        }

        <div class="field-group">
          <label class="field-label">יום המנוחה השבועי (150% / 175% / 200%)</label>
          <div class="m3-btn-group" role="group">
            <button class="m3-btn-group-item ${s.restDay === 'saturday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="saturday">שבת</button>
            <button class="m3-btn-group-item ${s.restDay === 'friday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="friday">שישי</button>
            <button class="m3-btn-group-item ${s.restDay === 'sunday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="sunday">ראשון</button>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label">זמני כניסת ויציאת שבת / חג</label>
          <div class="m3-btn-group" role="group" aria-label="אופן קביעת זמני שבת וחג">
            <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode !== 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="auto" id="btn-shabbat-auto">אוטומטי לפי עיר ותאריך</button>
            <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode === 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="manual" id="btn-shabbat-manual">שעה קבועה ידנית</button>
          </div>
        </div>

        ${
          s.shabbatTimeMode !== 'manual'
            ? (() => {
                const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                const preview = getUpcomingShabbatPreview(todayYmd, s);
                return `
          <div class="field-group">
            <label class="field-label" for="select-israel-city">עיר בישראל (לחישוב דינמי של כניסה ויציאה בכל תאריך)</label>
            <select id="select-israel-city" class="m3-select" data-setting-input="city">
              ${ISRAEL_CITIES.map(
                (c) =>
                  `<option value="${c.id}" ${(s.city || 'tel_aviv') === c.id ? 'selected' : ''}>${escapeHtml(c.name)} (${c.candleOffsetMin} דק׳ לפני שקיעה)</option>`,
              ).join('')}
            </select>

            <div class="zmanim-preview-card" id="zmanim-preview-card">
              <div class="zmanim-preview-head">
                <strong>שבת הקרובה ב${escapeHtml(preview.city.name)}</strong>
                <span class="tag-pill primary tabular"><bdi class="ltr-inline">${formatShortHebDate(preview.fridayYmd)}–${formatShortHebDate(preview.saturdayYmd)}</bdi></span>
              </div>
              <div class="zmanim-preview-times tabular">
                <div class="zmanim-time-pill">
                  <span>כניסת שבת (שישי)</span>
                  <strong><bdi class="ltr-inline">${preview.entryTime}</bdi></strong>
                </div>
                <div class="zmanim-time-pill">
                  <span>צאת שבת (מוצ"ש)</span>
                  <strong><bdi class="ltr-inline">${preview.exitTime}</bdi></strong>
                </div>
              </div>
              <div class="field-hint">מתעדכן אוטומטית לכל תאריך בשנה (שקיעה פחות ${preview.city.candleOffsetMin} דק׳ · צאת הכוכבים 8.5° · כולל שעון קיץ/חורף).</div>
            </div>
          </div>`;
              })()
            : `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-shabbat-start">כניסת שבת / חג (קבוע)</label>
              <input id="input-shabbat-start" class="m3-input tabular" type="time" value="${escapeHtml(s.shabbatStart)}" data-setting-input="shabbatStart" />
            </div>
            <div class="field-group">
              <label class="field-label" for="input-shabbat-end">צאת שבת / חג (קבוע)</label>
              <input id="input-shabbat-end" class="m3-input tabular" type="time" value="${escapeHtml(s.shabbatEnd)}" data-setting-input="shabbatEnd" />
            </div>
          </div>`
        }

        <div class="m3-switch-row" style="margin-top:10px;margin-bottom:0">
          <div>
            <div class="field-label">זיהוי אוטומטי של חגים בישראל (9 ימי חג חוקיים בלבד)</div>
            <div class="field-hint">מחושב דינמית לפי הלוח העברי לכל שנה (2026, 2027, 2028+): ראש השנה, כיפור, סוכות, פסח, עצמאות ושבועות + ערבי חג (ללא חול המועד/חנוכה/פורים)</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.autoDetectHolidays !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoDetectHolidays" aria-label="זיהוי אוטומטי של חגים"></button>
        </div>
      </section>

      <!-- Card 3: 2026 Net Salary, Tax Credit Points, Pension & Keren Hishtalmut -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>חישוב נטו — מס הכנסה, ביטוח לאומי ופנסיה (2026)</h2>
            <div class="card-subtitle">שווי נקודת זיכוי ב-2026: ${ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY} ₪ לחודש</div>
          </div>
          <span class="tag-pill secondary tabular"><bdi class="ltr-inline">-${formatCurrencyILS(Number(s.creditPoints || 0) * ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY)}</bdi>/חודש</span>
        </div>

        <div class="field-group">
          <label class="field-label" for="input-credit-points">נקודות זיכוי ממס הכנסה</label>
          <div class="chip-row" style="margin-bottom:6px">
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.25 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.25" data-type="number">גבר תושב (2.25)</button>
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.75 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.75" data-type="number">אישה תושבת (2.75)</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="2">+2 חייל/ת משוחרר/ת</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="1">+1 תואר אקדמי</button>
          </div>
          <input id="input-credit-points" class="m3-input tabular" type="number" step="0.25" min="0" max="25" value="${s.creditPoints}" data-setting-input="creditPoints" />
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">הפרשת חובה לפנסיה (כולל זיכוי מס 35% סעיף 45א)</div>
            <div class="field-hint">חלק עובד יורד מהנטו; מעסיק מוסיף 6.5% תגמולים + פיצויים</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.enablePension ? 'true' : 'false'}" data-action="toggle-setting" data-key="enablePension" aria-label="הפעל הפרשת פנסיה"></button>
        </div>

        ${
          s.enablePension
            ? `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-pension-pct">אחוז הפרשת עובד לפנסיה (%)</label>
              <input id="input-pension-pct" class="m3-input tabular" type="number" step="0.5" min="0" max="7" value="${s.pensionEmployeePct}" data-setting-input="pensionEmployeePct" />
            </div>
            <div class="field-group">
              <label class="field-label" for="select-pension-base">שכר קובע לפנסיה</label>
              <select id="select-pension-base" class="m3-select" data-setting-input="pensionBaseMode">
                <option value="regular_base" ${s.pensionBaseMode === 'regular_base' ? 'selected' : ''}>שעות רגילות בלבד (לפי החוק)</option>
                <option value="all_work" ${s.pensionBaseMode === 'all_work' ? 'selected' : ''}>כלל שכר עבודה (כולל נוספות)</option>
              </select>
            </div>
          </div>`
            : ''
        }

        <div class="m3-switch-row">
          <div>
            <div class="field-label">קרן השתלמות (2.5% עובד · 7.5% מעסיק)</div>
            <div class="field-hint">עד תקרה פטורה ממס של 15,712 ₪ לחודש</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.enableKerenHishtalmut ? 'true' : 'false'}" data-action="toggle-setting" data-key="enableKerenHishtalmut" aria-label="קרן השתלמות"></button>
        </div>
      </section>

      <!-- Card 4: Breaks, Night & Personalization -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>הפסקות, עיצוב M3 Expressive וענן</h2>
            <div class="card-subtitle">כללי הפסקות, פלטת צבעים דינמית וחיבור Firebase</div>
          </div>
        </div>

        <div class="field-row-2">
          <div class="field-group">
            <label class="field-label" for="input-default-break">הפסקה כברירת מחדל (דקות)</label>
            <input id="input-default-break" class="m3-input tabular" type="number" min="0" max="180" step="5" value="${s.defaultBreakMinutes}" data-setting-input="defaultBreakMinutes" />
          </div>
          <div class="field-group">
            <label class="field-label" for="input-night-bonus">תוספת הסכמית ללילה (%)</label>
            <input id="input-night-bonus" class="m3-input tabular" type="number" min="0" max="100" step="5" value="${s.nightBonusPercent}" data-setting-input="nightBonusPercent" />
          </div>
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">חוק 8 שעות מנוחה בין משמרות</div>
            <div class="field-hint">פחות מ-8ש׳ הפסקה מאוחד לשעות נוספות</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.enforce8hRestRule ? 'true' : 'false'}" data-action="toggle-setting" data-key="enforce8hRestRule" aria-label="חוק 8 שעות מנוחה"></button>
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">ניכוי הפסקה אוטומטי (30 דק׳) מעל 6 שעות</div>
            <div class="field-hint">יופעל כשלא הוזנה הפסקה ידנית למשמרת</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.autoBreakOver6h ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoBreakOver6h" aria-label="ניכוי הפסקה אוטומטי"></button>
        </div>

        <div class="field-group">
          <label class="field-label">פלטת צבעים דינמית (Material 3 Expressive)</label>
          <div class="palette-grid">
            ${PALETTES.map(
              (p) => `
              <button class="palette-option ${s.themePalette === p.id ? 'active' : ''}" data-action="setting-set" data-key="themePalette" data-val="${p.id}">
                <span class="palette-dots">
                  ${p.colors.map((c) => `<span class="palette-dot" style="background:${c}"></span>`).join('')}
                </span>
                <span>${p.name}</span>
              </button>`,
            ).join('')}
          </div>
        </div>

        <div class="chip-row" style="margin-top:10px">
          <button class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-auth" data-mode="${state.firebaseSource === 'env' ? (state.user ? 'account' : 'login') : 'config'}">
            <span class="icon">${ICONS.firebase}</span>
            <span>${state.firebaseSource === 'env' ? (state.user ? 'חשבון Firebase' : 'התחבר עם Firebase') : 'הגדרת Firebase'}</span>
          </button>
          <button class="m3-btn m3-btn-outlined m3-btn-sm" data-action="toggle-theme">
            <span class="icon">${s.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
            <span>${s.colorScheme === 'dark' ? 'מצב בהיר' : 'מצב כהה'}</span>
          </button>
          <button class="m3-btn m3-btn-outlined m3-btn-sm" data-action="load-samples">טען דוגמה</button>
        </div>
      </section>
    </div>
  `;
}

/* ==========================================================================
   Israeli Labor Law, Holidays & 2026 Tax Guide View
   ========================================================================== */

function renderLawGuideView() {
  const rate = getEffectiveHourlyRate(state.settings);
  const holidayYear = state.holidayGuideYear;
  const yearHolidays = getStatutoryHolidaysForYear(holidayYear);
  const baseYears = [2026, 2027, 2028];
  const holidayYearChoices = baseYears.includes(holidayYear)
    ? baseYears
    : [holidayYear - 1, holidayYear, holidayYear + 1];
  const isAutoTimes = state.settings.shabbatTimeMode !== 'manual';
  const activeCity = getCityById(state.settings.city);

  return `
    <div class="law-rates-banner">
      <h2>התעריפים שלך לפי חוק שעות עבודה ומנוחה</h2>
      <p style="margin:6px 0 0;opacity:0.86">מחושב אוטומטית על בסיס שכר היסוד שהזנת (${rate.toFixed(2)} ₪ לשעה):</p>
      <div class="law-rate-pills tabular">
        <div class="law-rate-pill"><span>רגילה · 100%</span><strong>${formatCurrencyILS(rate)}</strong></div>
        <div class="law-rate-pill"><span>נוספות (1–2) · 125%</span><strong>${formatCurrencyILS(rate * 1.25)}</strong></div>
        <div class="law-rate-pill"><span>נוספות (3+) · 150%</span><strong>${formatCurrencyILS(rate * 1.5)}</strong></div>
        <div class="law-rate-pill"><span>שבת / חג · 150%</span><strong>${formatCurrencyILS(rate * 1.5)}</strong></div>
        <div class="law-rate-pill"><span>שבת/חג נוספות (1–2) · 175%</span><strong>${formatCurrencyILS(rate * 1.75)}</strong></div>
        <div class="law-rate-pill"><span>שבת/חג נוספות (3+) · 200%</span><strong>${formatCurrencyILS(rate * 2.0)}</strong></div>
      </div>
    </div>

    <!-- Dynamic 9 Statutory Israeli Holidays Calendar (2026, 2027, 2028+) -->
    <section class="surface-card" style="margin-bottom:18px" aria-label="לוח 9 ימי החג הממלכתיים">
      <div class="card-header">
        <div>
          <h2>לוח 9 ימי החג המזכים ב-150%+ לשנת ${holidayYear} (מזוהה אוטומטית)</h2>
          <div class="card-subtitle">רק ימי השבתון הקבועים בחוק — מחושב דינמית לכל שנה לפי הלוח העברי ${
            isAutoTimes
              ? `וזמני כניסה/יציאה ב<strong>${escapeHtml(activeCity.name)}</strong>`
              : `(שעות ידניות: ${escapeHtml(state.settings.shabbatStart)}–${escapeHtml(state.settings.shabbatEnd)})`
          }</div>
        </div>
        <div class="holiday-year-controls">
          <div class="m3-btn-group" role="group" aria-label="בחירת שנת לוח חגים">
            <button type="button" class="m3-btn-group-item" data-action="step-holiday-year" data-delta="-1" title="שנה קודמת" aria-label="שנה קודמת">
              <span class="icon">${ICONS.chevronRight}</span>
            </button>
            ${holidayYearChoices
              .map(
                (y) =>
                  `<button type="button" class="m3-btn-group-item tabular ${y === holidayYear ? 'active' : ''}" data-action="set-holiday-year" data-year="${y}" id="btn-holiday-year-${y}">${y}</button>`,
              )
              .join('')}
            <button type="button" class="m3-btn-group-item" data-action="step-holiday-year" data-delta="1" title="שנה הבאה" aria-label="שנה הבאה">
              <span class="icon">${ICONS.chevronLeft}</span>
            </button>
          </div>
          <span class="tag-pill tertiary">9 ימי חג חוקיים</span>
        </div>
      </div>

      <div class="holiday-year-grid tabular">
        ${yearHolidays
          .map((h) => {
            const holTimes = getEffectiveShabbatTimesForDate(h.date, state.settings);
            const eveTimes = h.eveDate ? getEffectiveShabbatTimesForDate(h.eveDate, state.settings) : null;
            const isRosh1 = h.id === 'rosh_hashanah_1';
            let metaLine;
            if (h.eveDate && eveTimes) {
              const exitPart = isRosh1
                ? 'ממשיך ליום ב׳'
                : `צאת חג <bdi class="ltr-inline">${holTimes.exitTime}</bdi>`;
              metaLine = `ערב חג (${HEBREW_DAYS_FULL[h.eveDayOfWeek]} <bdi class="ltr-inline">${formatShortHebDate(h.eveDate)}</bdi>): כניסה <bdi class="ltr-inline">${eveTimes.entryTime}</bdi> · ${exitPart}`;
            } else {
              metaLine = `המשך רציף מיום א׳ · צאת חג <bdi class="ltr-inline">${holTimes.exitTime}</bdi>`;
            }
            return `
          <div class="holiday-year-item">
            <strong>${escapeHtml(h.name)}</strong>
            <span>יום ${HEBREW_DAYS_FULL[h.dayOfWeek]} · <bdi class="ltr-inline">${formatShortHebDate(h.date)}.${holidayYear}</bdi></span>
            <span class="holiday-eve-meta">${metaLine}</span>
          </div>`;
          })
          .join('')}
      </div>

      <div class="holiday-callout non-statutory" style="margin-top:14px;margin-bottom:0">
        <span class="icon">${ICONS.info}</span>
        <span><strong>חשוב לדעת:</strong> חול המועד (פסח/סוכות), חנוכה, פורים, ל"ג בעומר, ט"ו בשבט ותשעה באב <strong>אינם</strong> מזכים בגמול חג (150%) לפי החוק — ולכן המערכת מחשבת אותם כרגיל (100%)!</span>
      </div>
    </section>

    <div class="law-grid">
      <article class="law-card">
        <h3>תקן יום ושבוע עבודה (42 שעות)</h3>
        <ul>
          <li><strong>5 ימי עבודה:</strong> 4 ימים בני 8.6 שעות (8:36) + יום מקוצר אחד בן 7.6 שעות (7:36) = 42 שעות שבועיות.</li>
          <li><strong>6 ימי עבודה:</strong> 8 שעות ביום חול + 7 שעות ביום שישי, עד תקרת 42 שעות רגילות בשבוע (א׳–ש׳).</li>
          <li><strong>משמרת לילה:</strong> לפחות שעתיים בין 22:00 ל-06:00 ← תקן היום יורד ל-<strong>7 שעות</strong>.</li>
        </ul>
      </article>

      <article class="law-card">
        <h3>מדרגות מס הכנסה וביטוח לאומי (2026)</h3>
        <ul>
          <li><strong>מס הכנסה 2026 (לאחר הריווח):</strong> 10% עד 7,010 ₪ · 14% עד 10,060 ₪ · <strong>20% עד 19,000 ₪</strong> · <strong>31% עד 25,100 ₪</strong> · 35% עד 46,690 ₪ · 47% עד 60,130 ₪ · 50% מעל.</li>
          <li><strong>נקודת זיכוי 2026:</strong> 242 ₪ לחודש (2.25 נק׳ לגבר = 544.50 ₪ · 2.75 נק׳ לאישה = 665.50 ₪).</li>
          <li><strong>ביטוח לאומי ובריאות 2026:</strong> 4.27% (1.04% + 3.23%) עד <strong>7,703 ₪</strong>, ו-12.17% (7% + 5.17%) מעל 7,703 ₪ עד תקרת 51,910 ₪.</li>
        </ul>
      </article>

      <article class="law-card">
        <h3>מנוחה שבועית (שבת) וחג בשיטה המצטברת</h3>
        <ul>
          <li><strong>תעריף בסיס במנוחה/חג:</strong> 150% מהשכר הרגיל על כל שעה בתוך שעות השבת או החג.</li>
          <li><strong>שעות נוספות בשבת/חג:</strong> 2 שעות נוספות ראשונות = <strong>175%</strong>, מהשעה ה-3 = <strong>200%</strong>.</li>
          <li><strong>ערב חג:</strong> תקן יום עבודה מקוצר (7 שעות) + שעות מכניסת החג מחושבות אוטומטית ב-150%+.</li>
        </ul>
      </article>

      <article class="law-card">
        <h3>שכר מינימום (2026), פנסיה והפסקות</h3>
        <ul>
          <li><strong>שכר מינימום (מאפריל 2026):</strong> 6,443.85 ₪ לחודש למשרה מלאה (182 ש׳) ו-<strong>35.40 ₪ לשעה</strong>.</li>
          <li><strong>פנסיה חובה:</strong> 6% עובד (עם זיכוי מס 35% לפי סעיף 45א עד תקרת 9,700 ₪), 6.5% תגמולי מעסיק ו-6% פיצויים.</li>
          <li><strong>הבהרה:</strong> החישוב הינו אומדן ברוטו ונטו על בסיס החוק הכללי ואינו מחליף ייעוץ משפטי או תלוש שכר רשמי.</li>
        </ul>
      </article>
    </div>
  `;
}

/* ==========================================================================
   Modals: Shift Add/Edit Modal & Firebase Auth / Config Modal
   ========================================================================== */

function renderModal() {
  if (!state.modal) return '';
  if (state.modal.type === 'shift') return renderShiftModal(state.modal.shift);
  if (state.modal.type === 'auth') return renderAuthModal(state.modal.mode);
  return '';
}

function renderShiftHolidayCallout(shift) {
  if (!shift.date) return '';

  const z = getEffectiveShabbatTimesForDate(shift.date, state.settings);
  const locSuffix = z.mode === 'auto' && z.city ? ` ב${escapeHtml(z.city.name)}` : '';
  const blocks = [];

  const info = state.settings.autoDetectHolidays !== false ? getIsraeliHolidayInfo(shift.date) : null;
  if (info) {
    if (info.kind === 'holiday') {
      const endText = info.continuesNextDay
        ? ' (ממשיך ברצף ליום ב׳)'
        : ` עד צאת החג (<bdi class="ltr-inline">${z.exitTime}</bdi>${locSuffix})`;
      blocks.push(`
        <div class="holiday-callout statutory">
          <span class="icon">${ICONS.sparkles}</span>
          <span>זוהה חג שבתון בחוק: <strong>${escapeHtml(info.name)}</strong> — תעריף 150%/175%/200%${endText}!</span>
        </div>`);
    } else if (info.kind === 'holiday_eve') {
      blocks.push(`
        <div class="holiday-callout eve">
          <span class="icon">${ICONS.sparkles}</span>
          <span>זוהה ערב חג בחוק: <strong>${escapeHtml(info.name)}</strong> — תקן יום מקוצר (7ש׳) + 150% מכניסת החג (<bdi class="ltr-inline">${z.entryTime}</bdi>${locSuffix}).</span>
        </div>`);
    } else if (info.kind === 'non_statutory') {
      blocks.push(`
        <div class="holiday-callout non-statutory">
          <span class="icon">${ICONS.info}</span>
          <span>תאריך זה חל ב<strong>${escapeHtml(info.name)}</strong> — אינו חג שבתון בחוק ולכן מחושב כיום חול רגיל (100%).</span>
        </div>`);
    }
  }

  // Also show dynamic Shabbat / weekly rest entry or exit time on eve/rest day
  const { dayOfWeek } = parseDateYMD(shift.date);
  const restDay = state.settings.restDay || 'saturday';
  const eveDow = restDay === 'friday' ? 4 : restDay === 'sunday' ? 6 : 5;
  const restDow = restDay === 'friday' ? 5 : restDay === 'sunday' ? 0 : 6;
  const restLabel = restDay === 'friday' ? 'יום שישי' : restDay === 'sunday' ? 'יום ראשון' : 'שבת';

  if (shift.dayType !== 'weekday_only') {
    if (dayOfWeek === eveDow && info?.kind !== 'holiday_eve' && info?.kind !== 'holiday') {
      blocks.push(`
        <div class="holiday-callout eve">
          <span class="icon">${ICONS.sun}</span>
          <span>כניסת ${restLabel}${locSuffix} בתאריך זה: <strong><bdi class="ltr-inline">${z.entryTime}</bdi></strong> — שעות משעה זו יחושבו אוטומטית ב-<bdi class="ltr-inline">150%+</bdi>.</span>
        </div>`);
    } else if (dayOfWeek === restDow && info?.kind !== 'holiday') {
      blocks.push(`
        <div class="holiday-callout statutory">
          <span class="icon">${ICONS.moon}</span>
          <span>צאת ${restLabel}${locSuffix} בתאריך זה: <strong><bdi class="ltr-inline">${z.exitTime}</bdi></strong> — שעות עד שעה זו יחושבו אוטומטית ב-<bdi class="ltr-inline">150%+</bdi>.</span>
        </div>`);
    }
  }

  return blocks.join('');
}

function getRecentCustomRates() {
  const seen = new Set();
  const out = [];
  const sorted = [...state.shifts].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  for (const s of sorted) {
    const r = Number(s.customHourlyRate);
    if (Number.isFinite(r) && r > 0 && !seen.has(r)) {
      seen.add(r);
      out.push(r);
      if (out.length >= 4) break;
    }
  }
  return out;
}

function renderShiftModal(shift) {
  const preview = previewSingleShift(normalizeShiftForPreview(shift), state.shifts, state.settings);
  const isEdit = Boolean(shift.id);
  const defaultRate = getEffectiveHourlyRate(state.settings);
  const defaultRateDisplay = Number.isInteger(defaultRate) ? String(defaultRate) : defaultRate.toFixed(2);
  const recentCustomRates = getRecentCustomRates();

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="shift-modal-title">
        <div class="modal-header">
          <h2 id="shift-modal-title">${isEdit ? 'עריכת משמרת' : 'הוספת משמרת חדשה'}</h2>
          <button class="icon-btn" data-action="close-modal" aria-label="סגור">
            <span class="icon">${ICONS.close}</span>
          </button>
        </div>

        <!-- Quick Shift Templates -->
        <div class="field-group">
          <span class="field-label">תבניות מהירות</span>
          <div class="chip-row">
            <button type="button" class="m3-chip" data-action="apply-template" data-start="08:00" data-end="17:06" data-break="30">בוקר <bdi class="ltr-inline">08:00–17:06</bdi></button>
            <button type="button" class="m3-chip" data-action="apply-template" data-start="14:00" data-end="22:30" data-break="30">ערב <bdi class="ltr-inline">14:00–22:30</bdi></button>
            <button type="button" class="m3-chip" data-action="apply-template" data-start="22:00" data-end="06:30" data-break="30">לילה <bdi class="ltr-inline">22:00–06:30</bdi></button>
            <button type="button" class="m3-chip" data-action="apply-template" data-start="08:00" data-end="15:00" data-break="0">שישי <bdi class="ltr-inline">08:00–15:00</bdi></button>
          </div>
        </div>

        <form id="shift-form">
          <div class="field-group">
            <label class="field-label" for="shift-date">תאריך המשמרת</label>
            <input id="shift-date" class="m3-input tabular" type="date" required value="${escapeHtml(shift.date)}" data-shift-field="date" />
          </div>

          <div id="shift-holiday-callout">${renderShiftHolidayCallout(shift)}</div>

          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="shift-start">שעת התחלה</label>
              <input id="shift-start" class="m3-input tabular" type="time" required value="${escapeHtml(shift.startTime)}" data-shift-field="startTime" />
            </div>
            <div class="field-group">
              <label class="field-label" for="shift-end">שעת סיום (תומך במעבר חצות)</label>
              <input id="shift-end" class="m3-input tabular" type="time" required value="${escapeHtml(shift.endTime)}" data-shift-field="endTime" />
            </div>
          </div>

          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="shift-break">הפסקה (דקות)</label>
              <input id="shift-break" class="m3-input tabular" type="number" min="0" max="240" step="5" value="${Number(shift.breakMinutes || 0)}" data-shift-field="breakMinutes" />
            </div>
            <div class="field-group">
              <label class="field-label">סוג הפסקה</label>
              <div class="m3-btn-group">
                <button type="button" class="m3-btn-group-item ${!shift.breakPaid ? 'active' : ''}" data-action="shift-break-paid" data-val="false">לא בתשלום</button>
                <button type="button" class="m3-btn-group-item ${shift.breakPaid ? 'active' : ''}" data-action="shift-break-paid" data-val="true">בתשלום</button>
              </div>
            </div>
          </div>

          <!-- Per-Shift Base Hourly Wage Override -->
          <div class="field-group">
            <label class="field-label">שכר בסיס למשמרת זו</label>
            <div class="m3-btn-group" role="group" aria-label="בחירת שכר בסיס למשמרת">
              <button type="button" class="m3-btn-group-item ${!shift.useCustomRate ? 'active' : ''}" data-action="shift-rate-mode" data-val="default" id="btn-shift-rate-default">
                ברירת מחדל (${defaultRateDisplay} ₪/ש׳)
              </button>
              <button type="button" class="m3-btn-group-item ${shift.useCustomRate ? 'active' : ''}" data-action="shift-rate-mode" data-val="custom" id="btn-shift-rate-custom">
                שכר שונה למשמרת זו
              </button>
            </div>
            ${
              shift.useCustomRate
                ? `
              <div class="custom-rate-input-wrap">
                <input id="shift-custom-rate" class="m3-input tabular" type="number" min="1" step="0.5" required placeholder="הזן שכר שעתי בסיסי למשמרת (₪)" value="${escapeHtml(shift.customHourlyRate ?? '')}" data-shift-field="customHourlyRate" />
                ${
                  recentCustomRates.length > 0
                    ? `<div class="chip-row">
                         ${recentCustomRates
                           .map(
                             (r) =>
                               `<button type="button" class="m3-chip tabular" data-action="apply-custom-rate" data-rate="${r}">${Number.isInteger(r) ? r : r.toFixed(2)} ₪/ש׳</button>`,
                           )
                           .join('')}
                       </div>`
                    : ''
                }
                <span class="field-hint">כל חוקי השעות הנוספות (<bdi class="ltr-inline">125%/150%</bdi>) והשבת/חג (<bdi class="ltr-inline">150%/175%/200%</bdi>) יחושבו אוטומטית על בסיס שכר זה.</span>
              </div>`
                : ''
            }
          </div>

          <div class="field-group">
            <label class="field-label">סיווג יום</label>
            <div class="m3-btn-group" style="width:100%;justify-content:space-between">
              ${[
                { id: 'regular', label: 'אוטומטי (חג/שבת)' },
                { id: 'holiday_eve', label: 'ערב חג' },
                { id: 'holiday', label: 'חג 150%+' },
                { id: 'weekday_only', label: 'חול בלבד' },
              ]
                .map(
                  (dt) => `
                <button type="button" class="m3-btn-group-item ${shift.dayType === dt.id ? 'active' : ''}" style="flex:1;padding:0 6px;font-size:0.78rem" data-action="shift-day-type" data-val="${dt.id}">
                  ${dt.label}
                </button>`,
                )
                .join('')}
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="shift-note">הערה (אופציונלי)</label>
            <input id="shift-note" class="m3-input" type="text" placeholder="למשל: משמרת צהריים, כוננות, החלפה..." value="${escapeHtml(shift.note || '')}" data-shift-field="note" />
          </div>

          <!-- Instant Live Calculation Preview -->
          <div class="modal-preview-box" id="shift-live-preview">
            ${renderShiftPreviewInner(preview)}
          </div>

          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-outlined" data-action="close-modal">ביטול</button>
            <button type="submit" class="m3-btn m3-btn-filled" id="btn-save-shift">
              <span class="icon">${ICONS.check}</span>
              <span>${isEdit ? 'שמור שינויים' : 'שמור משמרת'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderShiftPreviewInner(preview) {
  if (!preview) {
    return `<div style="font-size:0.88rem;font-weight:600">הזן תאריך ושעות כדי לראות חישוב בזמן אמת</div>`;
  }
  const pills = Object.values(preview.buckets)
    .filter((b) => b.minutes > 0)
    .map((b) => `<span class="tag-pill primary tabular"><bdi class="ltr-inline">${formatMinutesToHM(b.minutes)} × ${Math.round(b.rateMultiplier * 100)}%</bdi></span>`)
    .join('');

  return `
    <div class="modal-preview-top">
      <div>
        <div style="font-size:0.8rem;font-weight:700;opacity:0.8">חישוב צפוי למשמרת זו</div>
        <div class="tabular" style="font-size:0.86rem;font-weight:600">${formatMinutesToHM(preview.netMinutes)} שעות נטו · תקן יומי ${(preview.activeThresholdMin / 60).toFixed(1)} ש׳ · ${preview.baseHourlyRate.toFixed(2)} ₪/ש׳</div>
      </div>
      <div class="modal-preview-pay tabular">${formatCurrencyILS(preview.totalPay)}</div>
    </div>
    <div class="shift-tags">
      ${preview.tags.map((tag) => `<span class="tag-pill ${tag.tone}">${escapeHtml(tag.label)}</span>`).join('')}
      ${pills}
    </div>
  `;
}

function renderAuthModal(mode) {
  const { config, source } = getActiveFirebaseConfig();

  if (state.user && mode !== 'config') {
    const u = state.user;
    return `
      <div class="modal-backdrop" data-action="close-modal-backdrop">
        <div class="modal-sheet" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>חשבון Firebase מחובר</h2>
            <button class="icon-btn" data-action="close-modal" aria-label="סגור"><span class="icon">${ICONS.close}</span></button>
          </div>

          <div style="display:flex;align-items:center;gap:14px;padding:16px;border-radius:20px;background:var(--md-surface-low);margin-bottom:16px">
            <span class="auth-avatar" style="width:48px;height:48px;font-size:1.2rem">
              ${u.photoURL ? `<img src="${escapeHtml(u.photoURL)}" alt="" />` : escapeHtml((u.displayName || u.email || 'U').charAt(0).toUpperCase())}
            </span>
            <div>
              <div style="font-weight:800;font-size:1.05rem">${escapeHtml(u.displayName || 'משתמש Firebase')}</div>
              <div style="font-size:0.86rem;color:var(--md-on-surface-variant)">${escapeHtml(u.email || '')}</div>
              <div class="auth-chip-status" style="margin-top:4px"><span class="status-dot online"></span>פרויקט: ${escapeHtml(config?.projectId || '')}</div>
            </div>
          </div>

          <p class="card-subtitle">כל המשמרות והגדרות השכר שלך נשמרות אוטומטית ובזמן אמת ב-Cloud Firestore ומאובטחות לחשבונך בלבד.</p>

          <div class="modal-actions" style="justify-content:${source === 'env' ? 'flex-end' : 'space-between'}">
            ${source === 'env' ? '' : '<button type="button" class="m3-btn m3-btn-outlined" data-action="auth-switch-mode" data-mode="config">הגדרות פרויקט</button>'}
            <button type="button" class="m3-btn m3-btn-danger" data-action="firebase-logout">
              <span class="icon">${ICONS.logout}</span>
              <span>התנתק</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  const effectiveMode = source === 'env' ? 'login' : mode === 'config' ? 'config' : 'login';

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-sheet" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h2>${effectiveMode === 'config' ? 'הגדרת חיבור Firebase' : 'התחברות עם Google'}</h2>
          <button class="icon-btn" data-action="close-modal" aria-label="סגור"><span class="icon">${ICONS.close}</span></button>
        </div>

        ${
          source === 'env'
            ? ''
            : `
          <div class="m3-btn-group" style="width:100%;margin-bottom:16px">
            <button type="button" class="m3-btn-group-item ${effectiveMode === 'login' ? 'active' : ''}" style="flex:1" data-action="auth-switch-mode" data-mode="login">התחברות</button>
            <button type="button" class="m3-btn-group-item ${effectiveMode === 'config' ? 'active' : ''}" style="flex:1" data-action="auth-switch-mode" data-mode="config">חיבור פרויקט</button>
          </div>`
        }

        ${state.authError ? `<div class="error-box">${escapeHtml(state.authError)}</div>` : ''}
        ${state.authMessage ? `<div class="success-box">${escapeHtml(state.authMessage)}</div>` : ''}

        ${
          effectiveMode === 'config'
            ? `
          <p class="card-subtitle" style="margin-bottom:12px">
            העתק את אובייקט <code>firebaseConfig</code> מ-<strong>Firebase Console → Project Settings → Your apps</strong> והדבק כאן (אפשר גם להגדיר בקובץ <code>.env</code>).
          </p>
          <form id="firebase-config-form">
            <div class="field-group">
              <label class="field-label" for="firebase-config-textarea">אובייקט firebaseConfig (JSON או JS)</label>
              <textarea id="firebase-config-textarea" class="m3-textarea" placeholder='{\n  "apiKey": "AIza...",\n  "authDomain": "my-app.firebaseapp.com",\n  "projectId": "my-app",\n  "appId": "1:123:web:abc"\n}'>${
                config ? escapeHtml(JSON.stringify(config, null, 2)) : ''
              }</textarea>
              <span class="field-hint">ודא שהפעלת ב-Firebase Console את <strong>Authentication → Google</strong> ואת <strong>Cloud Firestore</strong>.</span>
            </div>
            <div class="modal-actions" style="justify-content:space-between">
              ${
                source === 'runtime'
                  ? `<button type="button" class="m3-btn m3-btn-danger m3-btn-sm" data-action="clear-firebase-config">נתק הגדרות</button>`
                  : `<span></span>`
              }
              <button type="submit" class="m3-btn m3-btn-filled">שמור וחבר ל-Firebase</button>
            </div>
          </form>
        `
            : !state.firebaseReady
              ? `
          <div class="insight-banner warning" style="margin-bottom:14px">
            <span class="icon">${ICONS.firebase}</span>
            <div>
              <strong>פרויקט Firebase טרם הוגדר</strong>
              <span>כדי להתחבר ולסנכרן משמרות לענן, הדבק את פרטי הפרויקט שלך בלשונית "חיבור פרויקט" (או בקובץ <code>.env</code>). בינתיים האתר עובד במלואו בשמירה מקומית!</span>
            </div>
          </div>
          <button type="button" class="m3-btn m3-btn-filled" style="width:100%" data-action="auth-switch-mode" data-mode="config">
            <span class="icon">${ICONS.firebase}</span>
            <span>הגדר פרטי פרויקט Firebase עכשיו</span>
          </button>
        `
              : `
          <p class="card-subtitle" style="margin-bottom:18px;font-size:0.92rem">
            התחבר באמצעות חשבון Google כדי לשמור ולסנכרן אוטומטית את כל המשמרות, שכר הבסיס והגדרות המס שלך ב-Firebase מכל מכשיר.
          </p>

          <button type="button" class="m3-btn m3-btn-filled" style="width:100%;height:50px;font-size:0.98rem" data-action="firebase-google-login" ${state.authBusy ? 'disabled' : ''}>
            <span class="icon" style="background:#fff;border-radius:50%;width:26px;height:26px;padding:4px">${ICONS.google}</span>
            <span>${state.authBusy ? 'מתחבר לחשבון Google...' : 'המשך עם חשבון Google'}</span>
          </button>
        `
        }
      </div>
    </div>
  `;
}

/* ==========================================================================
   Main Render & Event Delegation
   ========================================================================== */

function render() {
  applyThemeAttributes();

  const root = document.getElementById('app');
  const viewHtml =
    state.tab === 'settings'
      ? renderSettingsView()
      : state.tab === 'law'
        ? renderLawGuideView()
        : renderDashboardView();

  root.innerHTML = `
    <div class="app-shell">
      ${renderNavigationRail()}
      <main class="main-content">
        ${renderTopBar()}
        ${viewHtml}
      </main>
    </div>

    ${
      state.tab === 'dashboard'
        ? `<div class="mobile-fab-wrap">
            <button class="m3-fab" data-action="open-add-shift" id="fab-add-shift">
              <span class="icon icon-lg">${ICONS.add}</span>
              <span>הוסף משמרת</span>
            </button>
          </div>`
        : ''
    }

    ${renderModal()}
  `;

  ensureClockTicker();
}

function normalizeShiftForPreview(shift) {
  const num = shift.useCustomRate ? Number(shift.customHourlyRate) : NaN;
  return {
    ...shift,
    customHourlyRate: Number.isFinite(num) && num > 0 ? num : null,
  };
}

function updateShiftPreviewLive() {
  if (!state.modal || state.modal.type !== 'shift') return;
  const previewBox = document.getElementById('shift-live-preview');
  if (previewBox) {
    const preview = previewSingleShift(normalizeShiftForPreview(state.modal.shift), state.shifts, state.settings);
    previewBox.innerHTML = renderShiftPreviewInner(preview);
  }
  const holidayBox = document.getElementById('shift-holiday-callout');
  if (holidayBox) {
    holidayBox.innerHTML = renderShiftHolidayCallout(state.modal.shift);
  }
}

// Global Click Delegation
document.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;

  const action = target.dataset.action;
  if (action === 'close-modal-backdrop' && e.target !== target) return;

  switch (action) {
    case 'set-tab':
      state.tab = target.dataset.tab;
      render();
      break;

    case 'set-hero-mode':
      state.heroMode = target.dataset.mode === 'net' ? 'net' : 'gross';
      render();
      break;

    case 'prev-month':
      state.viewMonth -= 1;
      if (state.viewMonth < 1) {
        state.viewMonth = 12;
        state.viewYear -= 1;
        state.holidayGuideYear = state.viewYear;
      }
      render();
      break;

    case 'next-month':
      state.viewMonth += 1;
      if (state.viewMonth > 12) {
        state.viewMonth = 1;
        state.viewYear += 1;
        state.holidayGuideYear = state.viewYear;
      }
      render();
      break;

    case 'set-holiday-year': {
      const yr = Number(target.dataset.year);
      if (Number.isFinite(yr) && yr >= 2020 && yr <= 2050) {
        state.holidayGuideYear = yr;
        render();
      }
      break;
    }

    case 'step-holiday-year': {
      const delta = Number(target.dataset.delta || 0);
      state.holidayGuideYear = Math.min(2050, Math.max(2020, state.holidayGuideYear + delta));
      render();
      break;
    }

    case 'set-filter':
      state.filter = target.dataset.filter;
      render();
      break;

    case 'toggle-theme':
      await persistSettings({ colorScheme: state.settings.colorScheme === 'dark' ? 'light' : 'dark' });
      break;

    case 'cycle-palette': {
      const idx = PALETTES.findIndex((p) => p.id === state.settings.themePalette);
      const next = PALETTES[(idx + 1) % PALETTES.length];
      await persistSettings({ themePalette: next.id });
      showToast(`פלטת צבעים: ${next.name}`);
      break;
    }

    case 'open-add-shift':
      openShiftModal(null);
      break;

    case 'edit-shift': {
      const found = state.shifts.find((s) => s.id === target.dataset.id);
      if (found) openShiftModal(found);
      break;
    }

    case 'delete-shift':
      await removeShift(target.dataset.id);
      break;

    case 'close-modal':
    case 'close-modal-backdrop':
      state.modal = null;
      render();
      break;

    case 'start-clock':
      startLiveClock();
      break;

    case 'stop-clock':
      stopLiveClockAndOpenModal();
      break;

    case 'apply-template':
      if (state.modal?.type === 'shift') {
        state.modal.shift.startTime = target.dataset.start;
        state.modal.shift.endTime = target.dataset.end;
        state.modal.shift.breakMinutes = Number(target.dataset.break || 0);
        render();
      }
      break;

    case 'shift-break-paid':
      if (state.modal?.type === 'shift') {
        state.modal.shift.breakPaid = target.dataset.val === 'true';
        render();
      }
      break;

    case 'shift-day-type':
      if (state.modal?.type === 'shift') {
        state.modal.shift.dayType = target.dataset.val;
        render();
      }
      break;

    case 'shift-rate-mode':
      if (state.modal?.type === 'shift') {
        const isCustom = target.dataset.val === 'custom';
        state.modal.shift.useCustomRate = isCustom;
        if (!isCustom) {
          state.modal.shift.customHourlyRate = '';
        }
        render();
        if (isCustom) {
          const inp = document.getElementById('shift-custom-rate');
          if (inp) inp.focus();
        }
      }
      break;

    case 'apply-custom-rate':
      if (state.modal?.type === 'shift') {
        state.modal.shift.useCustomRate = true;
        state.modal.shift.customHourlyRate = Number(target.dataset.rate);
        render();
      }
      break;

    case 'setting-set': {
      const key = target.dataset.key;
      const val = target.dataset.type === 'number' ? Number(target.dataset.val) : target.dataset.val;
      await persistSettings({ [key]: val });
      break;
    }

    case 'add-credit-points': {
      const delta = Number(target.dataset.delta || 0);
      const next = Math.round((Number(state.settings.creditPoints || 0) + delta) * 100) / 100;
      await persistSettings({ creditPoints: Math.min(25, Math.max(0, next)) });
      showToast(`עודכן ל-${next} נקודות זיכוי`);
      break;
    }

    case 'toggle-setting': {
      const key = target.dataset.key;
      await persistSettings({ [key]: !state.settings[key] });
      break;
    }

    case 'set-min-wage-hourly':
      await persistSettings({ hourlyRate: ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY });
      showToast('עודכן לשכר המינימום השעתי 2026 (35.40 ₪)');
      break;

    case 'set-min-wage-monthly':
      await persistSettings({ monthlySalary: ISRAEL_LABOR_LAW_2026.MIN_WAGE_MONTHLY, monthlyHoursDivisor: 182 });
      showToast('עודכן לשכר המינימום החודשי 2026 (6,443.85 ₪)');
      break;

    case 'load-samples':
      await loadSampleDataForCurrentMonth();
      break;

    case 'delete-sample-shifts':
      await removeSampleShifts();
      break;

    case 'export-csv':
      exportMonthCSV();
      break;

    case 'print-report':
      window.print();
      break;

    case 'open-auth':
      openAuthModal(target.dataset.mode || null);
      break;

    case 'auth-switch-mode':
      state.authError = '';
      state.authMessage = '';
      state.modal = { type: 'auth', mode: target.dataset.mode };
      render();
      break;

    case 'firebase-google-login':
      state.authError = '';
      state.authBusy = true;
      render();
      try {
        await loginWithGoogle();
        state.modal = null;
        showToast('התחברת בהצלחה עם Google!');
      } catch (err) {
        state.authError = translateFirebaseError(err);
      } finally {
        state.authBusy = false;
        render();
      }
      break;

    case 'firebase-logout':
      await logoutFirebase();
      state.modal = null;
      showToast('התנתקת מהחשבון');
      render();
      break;

    case 'clear-firebase-config':
      await clearRuntimeConfig();
      state.authMessage = 'הגדרות ה-Firebase הוסרו. האתר עבר למצב מקומי.';
      bindFirebaseAuth();
      break;
  }
});

// Live Input Delegation
document.addEventListener('input', (e) => {
  const shiftField = e.target.dataset?.shiftField;
  if (shiftField && state.modal?.type === 'shift') {
    state.modal.shift[shiftField] = shiftField === 'breakMinutes' ? Number(e.target.value || 0) : e.target.value;
    updateShiftPreviewLive();
    return;
  }

  const settingKey = e.target.dataset?.settingInput;
  if (settingKey) {
    const isNum = e.target.type === 'number' || settingKey === 'monthlyHoursDivisor';
    const val = isNum ? Number(e.target.value || 0) : e.target.value;
    state.settings = { ...state.settings, [settingKey]: val };
    if (state.user) {
      saveCloudSettings(state.user.uid, { [settingKey]: val }).catch(() => {});
    } else {
      localStore.saveSettings(state.settings);
    }
  }
});

document.addEventListener('change', (e) => {
  const shiftField = e.target.dataset?.shiftField;
  if (shiftField && state.modal?.type === 'shift') {
    state.modal.shift[shiftField] = shiftField === 'breakMinutes' ? Number(e.target.value || 0) : e.target.value;
    updateShiftPreviewLive();
    return;
  }

  const settingKey = e.target.dataset?.settingInput;
  if (settingKey) {
    const isNum = e.target.type === 'number' || settingKey === 'monthlyHoursDivisor';
    const val = isNum ? Number(e.target.value || 0) : e.target.value;
    state.settings = { ...state.settings, [settingKey]: val };
    if (state.user) {
      saveCloudSettings(state.user.uid, { [settingKey]: val }).catch(() => {});
    } else {
      localStore.saveSettings(state.settings);
    }
    render();
  }
});

// Form Submissions
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'shift-form') {
    e.preventDefault();
    if (state.modal?.type === 'shift') {
      await saveShift(state.modal.shift);
    }
    return;
  }

  if (e.target.id === 'firebase-config-form') {
    e.preventDefault();
    state.authError = '';
    state.authMessage = '';
    try {
      const raw = document.getElementById('firebase-config-textarea').value;
      const cfg = parseFirebaseConfigInput(raw);
      await saveRuntimeConfig(cfg);
      bindFirebaseAuth();
      state.modal = { type: 'auth', mode: 'login' };
      state.authMessage = `פרויקט "${cfg.projectId}" חובר בהצלחה! כעת ניתן להתחבר.`;
      render();
    } catch (err) {
      state.authError = err.message || 'שגיאה בפירוק ההגדרות';
      render();
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.modal) {
    state.modal = null;
    render();
  }
});

// Boot
applyThemeAttributes();
bindFirebaseAuth();
