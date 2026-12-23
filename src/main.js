import './styles/m3-expressive.css';
import {
  DEFAULT_SETTINGS,
  GENERAL_SECTOR_PRESET,
  HEBREW_DAYS_FULL,
  HEBREW_DAYS_SHORT,
  HEBREW_MONTHS,
  ISRAEL_LABOR_LAW_2026,
  SECURITY_ROLES,
  SECURITY_SECTOR_LAW_2026,
  SECURITY_SECTOR_PRESET,
  calculatePayroll,
  formatCurrencyILS,
  formatMinutesToHM,
  formatShortHebDate,
  getEffectiveHourlyRate,
  getMinimumWageForSettings,
  getSecurityHavraaDays,
  getSecurityMinimumWage,
  normalizeSettings,
  parseDateYMD,
  previewSingleShift,
  summarizePayrollSubset,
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
} from './lib/israeliNetSalary.js';
import {
  PREFERRED_SERVICE_TYPES,
  PREFERRED_WORK_2026,
  PREFERRED_WORK_INDUSTRIES,
  calculatePreferredWorkProgress,
} from './lib/preferredWorkGrant.js';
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

function getViewReferenceYmd() {
  return `${getMonthKey(state.viewYear, state.viewMonth)}-01`;
}

function getFilteredPayroll() {
  const monthRefYmd = getViewReferenceYmd();
  const monthPrefix = getMonthKey(state.viewYear, state.viewMonth) + '-';
  const payrollAll = calculatePayroll(state.shifts, state.settings, { referenceYmd: monthRefYmd });
  const monthShifts = payrollAll.shifts.filter((s) => String(s.date || '').startsWith(monthPrefix));
  const monthWeekKeys = new Set(monthShifts.map((s) => s.weekKey));
  const weeks = payrollAll.weeks.filter((w) => monthWeekKeys.has(w.weekKey));

  const summary = summarizePayrollSubset({
    calculatedShifts: monthShifts,
    weeks,
    weeklyInsights: payrollAll.weeklyInsights,
    settings: payrollAll.settings,
    baseHourlyRate: payrollAll.baseHourlyRate,
    referenceYmd: monthRefYmd,
  });

  return {
    settings: payrollAll.settings,
    baseHourlyRate: payrollAll.baseHourlyRate,
    activeMinWage: summary.activeMinWage,
    workweekConfig: summary.workweekConfig,
    havraa: summary.havraa,
    shifts: monthShifts,
    weeks,
    insights: summary.insights,
    netEstimate: summary.netEstimate,
    totals: summary.totals,
  };
}

function formatYMDDisplay(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) return '—';
  const [y, m, d] = String(ymd).split('-');
  return `${d}.${m}.${y}`;
}

function formatHebrewMonthKey(monthKey) {
  const [yr, mo] = String(monthKey || '').split('-').map(Number);
  if (!yr || !mo || mo < 1 || mo > 12) return String(monthKey || '');
  return `${HEBREW_MONTHS[mo - 1]} ${yr}`;
}

function getPreferredStatusTone(overallStatus) {
  if (overallStatus === 'eligible_full' || overallStatus === 'eligible_partial') return 'primary';
  if (overallStatus === 'in_progress') return 'secondary';
  if (overallStatus === 'warning' || overallStatus === 'needs_setup') return 'tertiary';
  return 'error';
}

function getPreferredWorkSummary() {
  const d = new Date();
  const todayYmd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return calculatePreferredWorkProgress({
    shifts: state.shifts,
    settings: normalizeSettings(state.settings),
    todayYmd,
  });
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
    preferredWorkEligible: shiftObj.preferredWorkEligible !== false,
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
  const isSecurity = payroll.settings.employmentSector === 'security';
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
  rows.push([`סיכום חודשי (${state.viewYear})`, `${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}`]);
  rows.push(['ענף תעסוקה', isSecurity ? `ענף השמירה והאבטחה (${payroll.activeMinWage.roleName})` : 'עובד כללי במשק']);
  rows.push(['שכר בסיס שעתי', payroll.baseHourlyRate.toFixed(2)]);
  rows.push(['סה"כ שכר עבודה', payroll.totals.workPay.toFixed(2)]);
  rows.push(['דמי נסיעות', payroll.totals.travelPay.toFixed(2)]);
  if (payroll.totals.havraaPay > 0) {
    rows.push([`דמי הבראה חודשיים (${payroll.havraa.days} ימים)`, payroll.totals.havraaPay.toFixed(2)]);
  }
  rows.push(['סה"כ ברוטו משוער', payroll.totals.grandTotalPay.toFixed(2)]);
  if (net.khTaxableBenefit > 0) {
    rows.push(['זקיפת שווי קה"ש (לצרכי מס)', net.khTaxableBenefit.toFixed(2)]);
  }
  rows.push(['מס הכנסה (משוער)', (-net.incomeTax).toFixed(2)]);
  rows.push(['ביטוח לאומי (עובד)', (-net.nationalInsurance).toFixed(2)]);
  rows.push(['ביטוח בריאות (עובד)', (-net.healthTax).toFixed(2)]);
  rows.push(['הפרשת עובד לפנסיה', (-net.pensionEmployee).toFixed(2)]);
  if (net.khEmployee > 0) rows.push(['קרן השתלמות (עובד)', (-net.khEmployee).toFixed(2)]);
  rows.push(['שכר נטו משוער בבנק', net.netSalary.toFixed(2)]);
  if (net.totalEmployerBenefits > 0) {
    rows.push(['הפרשות מעסיק (פנסיה + פיצויים + קה"ש)', net.totalEmployerBenefits.toFixed(2)]);
  }

  const csvContent = '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sachar-${getMonthKey(state.viewYear, state.viewMonth)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('קובץ ה-CSV יוצא בהצלחה (כולל חישוב נטו והבראה)');
}

/* ==========================================================================
   Modal Helpers
   ========================================================================== */

function openShiftModal(existing = null) {
  const s = normalizeSettings(state.settings);
  const isSecurity = s.employmentSector === 'security';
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
          preferredWorkEligible: existing.preferredWorkEligible !== false,
        }
      : {
          id: null,
          date: todayStr,
          startTime: isSecurity ? '07:00' : '08:00',
          endTime: isSecurity ? '15:00' : '17:06',
          breakMinutes: isSecurity ? Number(s.defaultBreakMinutes || 0) : Number(s.defaultBreakMinutes || 30),
          breakPaid: Boolean(s.breakPaid),
          dayType: 'regular',
          useCustomRate: false,
          customHourlyRate: '',
          preferredWorkEligible: true,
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
    { id: 'preferred', label: 'מועדפת', icon: ICONS.award },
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
  const isSecurity = normalizeSettings(state.settings).employmentSector === 'security';
  const titles = {
    dashboard: {
      title: 'שכר+ · מעקב שעות, ברוטו ונטו',
      sub: isSecurity
        ? 'מצב ענף השמירה והאבטחה (2026–2027) · שבת 36ש׳, פנסיה מוגדלת, קה"ש, הבראה ו-9 ימי חג'
        : 'חישוב מלא לפי חוקי העבודה, מדרגות המס (2026–2027) ו-9 ימי החג הממלכתיים בישראל',
    },
    preferred: {
      title: 'מד התקדמות · מענק עבודה מועדפת (2026)',
      sub: 'מעקב אוטומטי מהמשמרות לפי סעיף 174 לחוק הביטוח הלאומי · 150 ימים ו-6 חודשים מלאים · עד 11,461 ₪',
    },
    settings: {
      title: 'הגדרות ענף, שכר, מסים וחגים',
      sub: 'בחר ענף (שמירה ואבטחה / כללי), דרגת הכשרה, שבוע עבודה, הבראה, פנסיה ונקודות זיכוי',
    },
    law: {
      title: 'מדריך חוקי העבודה, ענף האבטחה ומסים (2026–2027)',
      sub: 'טבלאות שכר מינימום באבטחה (2026–2027), צווי הרחבה, לוח 9 ימי החג ומדרגות המס',
    },
  };
  const info = titles[state.tab] || titles.dashboard;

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
  const s = payroll.settings;
  const isSecurity = s.employmentSector === 'security';
  const ww = payroll.workweekConfig;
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
            <button class="sector-pill" data-action="set-tab" data-tab="settings" title="שנה ענף תעסוקה או דרגה">
              <span class="icon">${isSecurity ? ICONS.shield : ICONS.gavel}</span>
              <span>${isSecurity ? `אבטחה · ${payroll.activeMinWage.roleName.split(' ')[0] === 'עובד' ? 'שמירה' : payroll.activeMinWage.roleName.split('(')[0].trim()}` : 'עובד כללי'}</span>
            </button>
            <button class="wage-pill tabular" data-action="set-tab" data-tab="settings" title="ערוך שכר בסיס">
              <span>${payroll.baseHourlyRate.toFixed(2)} ₪/שעה</span>
              <span class="icon" style="width:15px;height:15px">${ICONS.edit}</span>
            </button>
          </div>
        </div>

        <div class="hero-salary-block">
          <div class="hero-eyebrow">
            ${
              isNetView
                ? `שכר נטו משוער בבנק (${isSecurity ? 'אבטחה · ' : ''}מס הכנסה 2026–2027, ביטוח לאומי, פנסיה${s.enableKerenHishtalmut ? ' וקה"ש' : ''})`
                : `שכר ברוטו משוער לחודש (כולל שעות נוספות, חגים, נסיעות${t.havraaPay > 0 ? ' והבראה' : ''})`
            }
          </div>
          <div class="hero-amount tabular" id="hero-total-pay">${formatCurrencyILS(isNetView ? net.netSalary : t.grandTotalPay)}</div>
          <div class="hero-subline tabular">
            ${
              isNetView
                ? `<span>ברוטו כולל: <strong>${formatCurrencyILS(t.grandTotalPay)}</strong></span>
                   <span>סה"כ ניכויים: ${formatCurrencyILS(net.totalDeductions)} (${net.effectiveDeductionPct}%)</span>
                   <span>נקודות זיכוי: ${s.creditPoints}</span>`
                : `<span>נטו משוער בבנק: <strong>${formatCurrencyILS(net.netSalary)}</strong></span>
                   <span>עבודה: ${formatCurrencyILS(t.workPay)}</span>
                   <span>נסיעות (${t.uniqueDaysWorked} ימים): ${formatCurrencyILS(t.travelPay)}</span>
                   ${t.havraaPay > 0 ? `<span>הבראה (${payroll.havraa.days} ימים): ${formatCurrencyILS(t.havraaPay)}</span>` : ''}`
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
            <span class="kpi-meta tabular">${t.fullTimeProgressPct}% מתקן ${ww.monthlyHours} ש׳ (${t.shiftCount} משמרות)</span>
          </div>
          <div class="kpi-card tone-secondary">
            <span class="kpi-label">שעות נוספות</span>
            <span class="kpi-value tabular">${formatMinutesToHM(t.totalOtMinutes)}</span>
            <span class="kpi-meta tabular">${formatCurrencyILS(b.ot125.pay + b.ot150.pay + b.rest175.pay + b.rest200.pay)}</span>
          </div>
          <div class="kpi-card tone-tertiary">
            <span class="kpi-label">${isSecurity && s.securityWeekend36h !== false ? 'שבת 36ש׳ וחג (150%+)' : 'שבת וחג (150%+)'}</span>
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

    <!-- Net Salary Payslip Simulation Card (2026-2027) -->
    ${renderNetPayslipCard(t, net, payroll.havraa, s)}

    <!-- Preferred Work Grant Compact Tracker (2026) -->
    ${s.preferredWorkEnabled !== false ? renderPreferredDashboardCard(getPreferredWorkSummary()) : ''}

    <!-- Breakdown & Weekly Cap Chart -->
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
          ${renderBucketRow(isSecurity && s.securityWeekend36h !== false ? 'שבת אבטחה 36ש׳ / חג (150%)' : 'מנוחה שבועית / חג (150%)', b.rest150, 'var(--md-tier-rest)')}
          ${renderBucketRow('נוספות בשבת / חג — 2 ראשונות (175%)', b.rest175, 'var(--md-tier-rest-ot)')}
          ${renderBucketRow('נוספות בשבת / חג — מהשעה ה-3 (200%)', b.rest200, 'var(--md-tier-rest-ot)')}
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2>מעקב תקן ${ww.weeklyCapHours} שעות שבועי</h2>
            <div class="card-subtitle">שבוע עבודה בישראל: ראשון עד שבת${isSecurity ? ' · היתר אבטחה עד 37 ש"נ/שבוע' : ''}</div>
          </div>
          <span class="tag-pill neutral">קו תקן: ${ww.weeklyCapHours}ש׳</span>
        </div>

        ${
          payroll.weeks.length === 0
            ? `<p class="card-subtitle">הוסף משמרות לחודש זה כדי לראות את הפריסה השבועית מול תקן ${ww.weeklyCapHours} השעות.</p>`
            : `<div class="weekly-chart tabular">
                ${payroll.weeks
                  .map((w) => {
                    const maxScaleMin = Math.max(54 * 60, w.totalMinutes);
                    const regPct = Math.min(100, (w.regularMinutes / maxScaleMin) * 100);
                    const otPct = Math.min(100 - regPct, (w.totalOtMinutes / maxScaleMin) * 100);
                    const capLeftPct = (ww.weeklyCapMin / maxScaleMin) * 100;
                    return `
                    <div class="week-row">
                      <div class="week-row-head">
                        <span>שבוע <bdi class="ltr-inline">${formatShortHebDate(w.weekKey)} – ${formatShortHebDate(w.weekEndYMD)}</bdi></span>
                        <span>${formatMinutesToHM(w.totalMinutes)} ש׳ ${w.totalOtMinutes > 0 ? `(${formatMinutesToHM(w.totalOtMinutes)} נוספות)` : ''} · ${formatCurrencyILS(w.totalPay)}</span>
                      </div>
                      <div class="week-bar-track" title="רגילות: ${formatMinutesToHM(w.regularMinutes)} | נוספות: ${formatMinutesToHM(w.totalOtMinutes)}">
                        <div class="week-bar-reg" style="width:${regPct.toFixed(1)}%"></div>
                        ${otPct > 0 ? `<div class="week-bar-ot" style="width:${otPct.toFixed(1)}%"></div>` : ''}
                        <div class="week-cap-line" style="right:${capLeftPct.toFixed(1)}%" title="תקן ${ww.weeklyCapHours} שעות שבועיות"></div>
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

function renderNetPayslipCard(totals, net, havraa, s = normalizeSettings(state.settings)) {
  const isSecurity = s.employmentSector === 'security';
  const g = Math.max(1, net.grossTotal);
  const netBarSegs = [
    { label: 'נטו בבנק', val: net.netSalary, color: 'var(--md-tier-100)' },
    { label: 'מס הכנסה', val: net.incomeTax, color: 'var(--md-tier-rest)' },
    { label: 'ביטוח לאומי ובריאות', val: net.btlTotal, color: 'var(--md-tier-150)' },
    { label: 'פנסיה וקה"ש', val: net.pensionEmployee + net.khEmployee, color: 'var(--md-tier-125)' },
  ].filter((x) => x.val > 0);

  const employerParts = [];
  if (net.employerPension > 0) employerParts.push(`פנסיה ${formatCurrencyILS(net.employerPension)}`);
  if (net.employerSeverance > 0) employerParts.push(`פיצויים ${formatCurrencyILS(net.employerSeverance)}`);
  if (net.employerKH > 0) employerParts.push(`קה"ש ${formatCurrencyILS(net.employerKH)}`);

  return `
    <section class="payslip-card" aria-label="אומדן שכר נטו וניכויי חובה 2026-2027" id="net-payslip-card">
      <div class="card-header">
        <div>
          <h2>אומדן תלוש שכר — מברוטו לנטו (2026–2027) ${isSecurity ? '· אבטחה' : ''}</h2>
          <div class="card-subtitle">מדרגות מס הכנסה 2026–2027, ${s.creditPoints} נק׳ זיכוי, ביטוח לאומי (7,703 ₪), ${
            isSecurity ? 'פנסיה מוגדלת (7%/7.5%/8.33%+6% + 5% נסיעות) וקה"ש' : 'פנסיה וקרן השתלמות'
          }</div>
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
              מתוך ברוטו של <strong>${formatCurrencyILS(net.grossTotal)}</strong>${
                totals.havraaPay > 0 ? ` (כולל הבראה ${formatCurrencyILS(totals.havraaPay)})` : ''
              } · סה"כ ניכויים: ${formatCurrencyILS(net.totalDeductions)} (${net.effectiveDeductionPct}%)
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
                  <span>הפרשות מעסיק לחיסכון שלך (${employerParts.join(' · ')}):</span>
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
                }${net.khTaxableBenefit > 0 ? ` · כולל זקיפת שווי קה"ש (+${formatCurrencyILS(net.khTaxableBenefit)})` : ''}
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
              <div style="font-weight:700">הפרשת עובד לפנסיה (${s.enablePension ? (isSecurity ? `${s.pensionEmployeePct}% + 5% נסיעות` : `${s.pensionEmployeePct}%`) : 'כבוי'})</div>
              <div class="payslip-deduction-meta">
                ${
                  isSecurity
                    ? `שכר קובע (צו אבטחה): ${formatCurrencyILS(net.pensionBase)} (עבודה, נוספות, שבת, הבראה ונסיעות) · מעסיק 7.5% + פיצויים 8.33%/6%`
                    : `שכר קובע לפנסיה: ${formatCurrencyILS(net.pensionBase)} (${s.pensionBaseMode === 'all_work' ? 'כלל שכר עבודה' : 'שעות רגילות ללא נוספות — לפי החוק'})`
                }
              </div>
            </div>
            <strong>${net.pensionEmployee > 0 ? `<bdi class="ltr-inline">-${formatCurrencyILS(net.pensionEmployee)}</bdi>` : formatCurrencyILS(0)}</strong>
          </div>

          ${
            s.enableKerenHishtalmut
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">קרן השתלמות (${isSecurity ? 'חובה באבטחה · ' : ''}עובד ${s.khEmployeePct}%)</div>
                    <div class="payslip-deduction-meta">
                      בסיס ${formatCurrencyILS(net.khBase)}${
                        isSecurity
                          ? ` (${(s.securityKhBaseMode || 'min_wage') === 'min_wage' ? 'מינימום 35.40 ₪ + הבראה' : 'יסוד בפועל + הבראה'})`
                          : ''
                      } · מעסיק ${s.khEmployerPct}% (<bdi class="ltr-inline">+${formatCurrencyILS(net.employerKH)}</bdi>)
                    </div>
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

function renderPreferredDashboardCard(pw) {
  const statusTone = getPreferredStatusTone(pw.overallStatus);
  const agriDaysMarkPct = ((pw.targetDaysAgriculture / pw.targetDays) * 100).toFixed(2);
  const agriMonthsMarkPct = ((pw.targetMonthsAgriculture / pw.targetMonths) * 100).toFixed(2);

  const deadlineNote = pw.completionDeadline
    ? pw.isCompletionWindowExpired
      ? `חלון 24 ח׳ הסתיים ב-<bdi class="ltr-inline">${formatYMDDisplay(pw.completionDeadline)}</bdi>`
      : `יעד 24 ח׳${pw.miluimDays > 0 ? ` (+${pw.miluimDays} מיל׳)` : ''}: <strong><bdi class="ltr-inline">${formatYMDDisplay(pw.completionDeadline)}</bdi></strong>`
    : 'הזן תאריך שחרור למעקב מועדים';

  return `
    <section class="pw-dashboard-card" aria-label="מד התקדמות למענק עבודה מועדפת" id="pw-dashboard-card">
      <div class="card-header" style="margin-bottom:4px">
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <span class="rail-pill" style="width:40px;height:40px;background:var(--md-primary-container);color:var(--md-on-primary-container);flex-shrink:0">
            <span class="icon">${ICONS.award}</span>
          </span>
          <div style="min-width:0">
            <h2>מד התקדמות · מענק עבודה מועדפת (2026)</h2>
            <div class="card-subtitle">
              ${escapeHtml(pw.industryInfo.shortName)}${pw.isClerical ? ' · פקידות (לא מוכר)' : ''}${pw.apply5To6 ? ' · כלל שבוע 5→6 פעיל' : ''} · אומדן מענק: <strong>${formatCurrencyILS(pw.estimatedFullGrant)}</strong>
            </div>
          </div>
        </div>
        <span class="tag-pill ${statusTone}">${escapeHtml(pw.statusLabel)}</span>
      </div>

      <div class="pw-dash-bars tabular">
        <div class="pw-bar-box">
          <div class="pw-bar-head">
            <span>ימי עבודה מלאים מוכרים</span>
            <span><strong>${pw.totalCreditedDays}</strong> / ${pw.targetDays} (${pw.daysProgressPct}%)</span>
          </div>
          <div class="pw-bar-track" role="progressbar" aria-valuenow="${pw.daysProgressPct}" aria-valuemin="0" aria-valuemax="100" aria-label="התקדמות ימי עבודה מועדפת">
            <div class="pw-bar-fill" style="width:${pw.daysProgressPct}%"></div>
            ${
              pw.supportsAgriculturePartial
                ? `<div class="pw-bar-milestone" style="inset-inline-start:${agriDaysMarkPct}%" title="מענק חלקי בחקלאות: 100 ימים (${formatCurrencyILS(pw.estimatedAgricultureGrant)})"></div>`
                : ''
            }
          </div>
        </div>

        <div class="pw-bar-box">
          <div class="pw-bar-head">
            <span>חודשים מלאים (תנאי מצטבר)</span>
            <span><strong>${pw.totalFullMonths.toFixed(1)}</strong> / ${pw.targetMonths} ח׳ (${pw.monthsProgressPct}%)</span>
          </div>
          <div class="pw-bar-track" role="progressbar" aria-valuenow="${pw.monthsProgressPct}" aria-valuemin="0" aria-valuemax="100" aria-label="התקדמות חודשי עבודה מועדפת">
            <div class="pw-bar-fill tone-secondary" style="width:${pw.monthsProgressPct}%"></div>
            ${
              pw.supportsAgriculturePartial
                ? `<div class="pw-bar-milestone" style="inset-inline-start:${agriMonthsMarkPct}%" title="מענק חלקי בחקלאות: 4 חודשים"></div>`
                : ''
            }
          </div>
        </div>
      </div>

      <div class="pw-dash-foot tabular">
        <div style="display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center">
          <span>שווי נצבר: <strong>${formatCurrencyILS(pw.accruedValueILS)}</strong></span>
          <span>נותרו: <strong>${pw.remainingDaysFull} ימים</strong> ו-<strong>${pw.remainingMonthsFull.toFixed(1)} ח׳</strong></span>
          <span>${deadlineNote}</span>
        </div>
        <button class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-tab" data-tab="preferred">
          <span class="icon">${ICONS.award}</span>
          <span>לפרטים, תנאים והגדרות מועדפת</span>
        </button>
      </div>
    </section>
  `;
}

function renderPreferredWorkView() {
  const pw = getPreferredWorkSummary();
  const s = pw.settings;
  const statusTone = getPreferredStatusTone(pw.overallStatus);
  const ringRadius = 58;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - pw.overallProgressPct / 100);
  const agriDaysMarkPct = ((pw.targetDaysAgriculture / pw.targetDays) * 100).toFixed(2);
  const agriMonthsMarkPct = ((pw.targetMonthsAgriculture / pw.targetMonths) * 100).toFixed(2);

  const criterionDotSymbol = {
    pass: '✓',
    progress: '…',
    warning: '!',
    fail: '✕',
    pending: '•',
  };

  const criterionTagTone = {
    pass: 'primary',
    progress: 'secondary',
    warning: 'tertiary',
    fail: 'error',
    pending: 'neutral',
  };

  const formatCountdown = (daysDiff, futurePrefix = 'נותרו') => {
    if (daysDiff === null) return 'הזן תאריך שחרור';
    if (daysDiff > 0) return `${futurePrefix} ${daysDiff} ימים`;
    if (daysDiff === 0) return 'חל היום!';
    return `חלף לפני ${Math.abs(daysDiff)} ימים`;
  };

  const totalLoggedNetHours = pw.monthlyBreakdown.reduce((acc, m) => acc + m.totalNetHours, 0);

  return `
    <!-- Expressive Hero Ring & Dual Progress Card -->
    <section class="pw-hero-card" aria-label="סיכום התקדמות למענק עבודה מועדפת" id="pw-hero-card">
      <div class="hero-shape-decor">${M3_SHAPES.softBurst}</div>

      <div class="pw-hero-grid">
        <div class="pw-ring-wrap" role="img" aria-label="התקדמות כוללת למענק: ${pw.overallProgressPct} אחוזים">
          <svg class="pw-ring-svg" viewBox="0 0 144 144">
            <circle class="pw-ring-bg" cx="72" cy="72" r="${ringRadius}"></circle>
            <circle
              class="pw-ring-fill"
              cx="72"
              cy="72"
              r="${ringRadius}"
              stroke-dasharray="${ringCircumference.toFixed(2)}"
              stroke-dashoffset="${ringOffset.toFixed(2)}"
            ></circle>
          </svg>
          <div class="pw-ring-center tabular">
            <span class="pw-ring-pct">${Math.round(pw.overallProgressPct)}%</span>
            <span class="pw-ring-sub">השלמה כוללת</span>
          </div>
        </div>

        <div style="min-width:0;width:100%">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
              <span class="tag-pill ${statusTone}">${escapeHtml(pw.statusLabel)}</span>
              ${
                pw.supportsAgriculturePartial
                  ? `<span class="tag-pill secondary">חקלאות: מענק חלקי ב-4 ח׳ / 100 ימים (${formatCurrencyILS(pw.estimatedAgricultureGrant)})</span>`
                  : ''
              }
            </div>
            <button class="m3-btn m3-btn-filled m3-btn-sm" data-action="open-add-shift">
              <span class="icon">${ICONS.add}</span>
              <span>הוסף משמרת</span>
            </button>
          </div>

          <div class="tabular" style="display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 14px;margin-bottom:12px">
            <span style="font-size:0.86rem;font-weight:700;opacity:0.84">סכום מענק מלא צפוי (2026):</span>
            <strong style="font-family:var(--md-font-display);font-size:clamp(1.7rem,3.4vw,2.35rem);font-weight:900;line-height:1">${formatCurrencyILS(pw.estimatedFullGrant)}</strong>
            ${
              pw.unemploymentDeductionILS > 0
                ? `<span style="font-size:0.8rem;font-weight:700;opacity:0.82">(מתוך ${formatCurrencyILS(pw.baseFullGrant)} · קוזזו ${formatCurrencyILS(pw.unemploymentDeductionILS)} בגין ${pw.unemploymentDays} ימי אבטלה)</span>`
                : `<span style="font-size:0.8rem;font-weight:600;opacity:0.78">(תעריף ביטוח לאומי מ-01.01.2026 · חייב במס הכנסה)</span>`
            }
          </div>

          <div class="pw-dash-bars tabular" style="margin-top:0">
            <div class="pw-bar-box">
              <div class="pw-bar-head">
                <span>1. מכסת ימים (${pw.loggedActualFullDays} בפועל${pw.fiveToSixBonusDays > 0 ? ` + ${pw.fiveToSixBonusDays} המרת 5→6` : ''}${pw.priorDays > 0 ? ` + ${pw.priorDays} קודמים` : ''})</span>
                <span><strong>${pw.totalCreditedDays}</strong> / ${pw.targetDays} (${pw.daysProgressPct}%)</span>
              </div>
              <div class="pw-bar-track">
                <div class="pw-bar-fill" style="width:${pw.daysProgressPct}%"></div>
                ${
                  pw.supportsAgriculturePartial
                    ? `<div class="pw-bar-milestone" style="inset-inline-start:${agriDaysMarkPct}%" title="מענק חלקי בחקלאות: 100 ימים"></div>`
                    : ''
                }
              </div>
            </div>

            <div class="pw-bar-box">
              <div class="pw-bar-head">
                <span>2. משך תקופה (${pw.loggedFullMonths.toFixed(1)} מהיומן${pw.priorMonths > 0 ? ` + ${pw.priorMonths.toFixed(1)} קודמים` : ''})</span>
                <span><strong>${pw.totalFullMonths.toFixed(1)}</strong> / ${pw.targetMonths} ח׳ (${pw.monthsProgressPct}%)</span>
              </div>
              <div class="pw-bar-track">
                <div class="pw-bar-fill tone-secondary" style="width:${pw.monthsProgressPct}%"></div>
                ${
                  pw.supportsAgriculturePartial
                    ? `<div class="pw-bar-milestone" style="inset-inline-start:${agriMonthsMarkPct}%" title="מענק חלקי בחקלאות: 4 חודשים"></div>`
                    : ''
                }
              </div>
            </div>
          </div>

          <div class="pw-hero-stats tabular">
            <div class="pw-mini-stat">
              <span>נותרו להשלמת המענק</span>
              <strong>${pw.remainingDaysFull} ימים · ${pw.remainingMonthsFull.toFixed(1)} ח׳</strong>
            </div>
            <div class="pw-mini-stat">
              <span>שווי נצבר (${pw.valuePerCreditedDay.toFixed(2)} ₪/יום)</span>
              <strong style="color:var(--md-primary)">${formatCurrencyILS(pw.accruedValueILS)}</strong>
            </div>
            <div class="pw-mini-stat">
              <span>סיום משוער (${pw.avgCreditedDaysPerMonth > 0 ? `~${pw.avgCreditedDaysPerMonth} י׳/ח׳` : 'ללא קצב'})</span>
              <strong>${pw.projectedCompletionDate ? `<bdi class="ltr-inline">${formatYMDDisplay(pw.projectedCompletionDate)}</bdi>` : 'הזן משמרות'}</strong>
            </div>
            <div class="pw-mini-stat">
              <span>מועד גג 24 ח׳${pw.miluimDays > 0 ? ` (+${pw.miluimDays} מיל׳)` : ''}</span>
              <strong>${pw.completionDeadline ? `<bdi class="ltr-inline">${formatYMDDisplay(pw.completionDeadline)}</bdi>` : 'הזן שחרור'}</strong>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Smart Context Alerts -->
    ${
      pw.alerts.length > 0
        ? `
      <section class="insights-stack" aria-label="התראות וטיפים למענק עבודה מועדפת">
        ${pw.alerts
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

    <!-- Configuration & Live 5-Criterion Checklist -->
    <section class="section-grid" aria-label="הגדרות ובדיקת תנאי זכאות">
      <!-- Card A: Personal Eligibility Settings -->
      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2>נתונים אישיים ותנאי העבודה שלך</h2>
            <div class="card-subtitle">כל שינוי נשמר אוטומטית (מקומית או ב-Firebase) ומעדכן את מד ההתקדמות</div>
          </div>
          <span class="tag-pill ${pw.industryEligible && pw.serviceEligible ? 'primary' : 'error'}">
            ${pw.industryEligible && pw.serviceEligible ? 'פרופיל זכאי' : 'נדרשת בדיקה'}
          </span>
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">הצג מד התקדמות מקוצר בדשבורד הראשי</div>
            <div class="field-hint">מציג כרטיס התקדמות מהיר מתחת לתלוש הנטו במסך "משמרות"</div>
          </div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredWorkEnabled !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredWorkEnabled" aria-label="הצג מד מועדפת בדשבורד"></button>
        </div>

        <div class="field-row-2">
          <div class="field-group">
            <label class="field-label" for="pw-service-type">סטטוס שירות (זכאות אישית)</label>
            <select id="pw-service-type" class="m3-select" data-setting-input="preferredServiceType">
              ${PREFERRED_SERVICE_TYPES.map(
                (t) => `<option value="${t.id}" ${s.preferredServiceType === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`,
              ).join('')}
            </select>
          </div>

          <div class="field-group">
            <label class="field-label" for="pw-discharge-date">תאריך שחרור משירות חובה / לאומי</label>
            <input id="pw-discharge-date" class="m3-input tabular" type="date" value="${escapeHtml(s.preferredDischargeDate || '')}" data-setting-input="preferredDischargeDate" />
            <span class="field-hint">משמש לחישוב שנה 1, חלון 24 ח׳ (+מילואים) ודדליין 42 ח׳.</span>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="pw-industry">ענף ואתר העבודה (לפי רשימת ביטוח לאומי)</label>
          <select id="pw-industry" class="m3-select" data-setting-input="preferredIndustry">
            ${PREFERRED_WORK_INDUSTRIES.map(
              (ind) => `<option value="${ind.id}" ${s.preferredIndustry === ind.id ? 'selected' : ''}>${escapeHtml(ind.name)}</option>`,
            ).join('')}
          </select>
          <span class="field-hint">
            <strong>מוכר:</strong> ${escapeHtml(pw.industryInfo.examples)} · <strong>חריגים:</strong> ${escapeHtml(pw.industryInfo.exclusions)}
          </span>
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">האם התפקיד הוא פקידותי / משרדי?</div>
            <div class="field-hint">עבודת פקידות (קבלה, הנה"ח, מזכירות, מרכזייה) אינה מוכרת כעבודה מועדפת באף ענף</div>
          </div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredIsClerical ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredIsClerical" aria-label="תפקיד פקידותי"></button>
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">כלל המרת שבוע עבודה 5 ימים = 6 ימים מוכרים</div>
            <div class="field-hint">${
              s.workweekType === '6_days'
                ? 'שבוע העבודה בהגדרות מוגדר כ-6 ימים (ספירה 1:1). החלף ל-5 ימים בהגדרות להפעלת הבונוס.'
                : 'לפי ביטוח לאומי: עובד במקום של 5 ימים בשבוע שעובד 5 ימים מלאים מקבל זיכוי של 6 ימים (25 שבועות = 150 ימים).'
            }</div>
          </div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredCount5As6 !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredCount5As6" aria-label="כלל 5 ימים שווים 6"></button>
        </div>

        ${
          pw.startedWithinFirstYear === false
            ? `
          <div class="m3-switch-row" style="background:color-mix(in srgb, var(--md-tertiary-container) 45%, transparent);padding:10px 12px;border-radius:16px">
            <div>
              <div class="field-label">זכאות לדמי אבטלה ביום תחילת העבודה (חובה מעל שנה מהשחרור)</div>
              <div class="field-hint">סמן פעיל אם צברת 12 חודשי עבודה מתוך 18 לפני תחילת המועדפת (כולל עד 6 ח׳ שירות חובה + מילואים)</div>
            </div>
            <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredYear2UnemploymentEligible ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredYear2UnemploymentEligible" aria-label="אימות זכאות לדמי אבטלה בשנה השנייה"></button>
          </div>`
            : ''
        }

        <div class="field-row-2" style="margin-top:8px">
          <div class="field-group">
            <label class="field-label" for="pw-miluim-days">ימי מילואים בשנתיים מהשחרור</label>
            <input id="pw-miluim-days" class="m3-input tabular" type="number" min="0" max="730" step="1" value="${Number(s.preferredMiluimDays || 0)}" data-setting-input="preferredMiluimDays" />
            <span class="field-hint">כל יום מילואים מאריך את חלון ה-24 חודשים ביום נוסף.</span>
          </div>

          <div class="field-group">
            <label class="field-label" for="pw-unemp-days">ימי דמי אבטלה (11 ח׳ לפני התחלה)</label>
            <input id="pw-unemp-days" class="m3-input tabular" type="number" min="0" max="138" step="1" value="${Number(s.preferredUnemploymentDays || 0)}" data-setting-input="preferredUnemploymentDays" />
            <span class="field-hint">מפחית מהמענק ביחס של ימים / 138 (סעיף 174(ג)).</span>
          </div>
        </div>

        <div style="margin-top:8px;padding-top:12px;border-top:1px solid var(--md-outline-variant)">
          <div class="field-label" style="margin-bottom:8px">צבירה קודמת ממקום עבודה מועדף אחר (לפני השימוש באתר)</div>
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="pw-prior-days">ימי עבודה מוכרים קודמים</label>
              <input id="pw-prior-days" class="m3-input tabular" type="number" min="0" max="150" step="1" value="${Number(s.preferredPriorDays || 0)}" data-setting-input="preferredPriorDays" />
            </div>
            <div class="field-group">
              <label class="field-label" for="pw-prior-months">חודשים מלאים קודמים</label>
              <input id="pw-prior-months" class="m3-input tabular" type="number" min="0" max="6" step="0.1" value="${Number(s.preferredPriorMonths || 0)}" data-setting-input="preferredPriorMonths" />
            </div>
          </div>
          <div class="field-group" style="margin-bottom:0">
            <label class="field-label" for="pw-prior-start">תאריך תחילת עבודה מועדפת קודמת (אופציונלי)</label>
            <input id="pw-prior-start" class="m3-input tabular" type="date" value="${escapeHtml(s.preferredPriorStartDate || '')}" data-setting-input="preferredPriorStartDate" />
            <span class="field-hint">אם התחלת עבודה מועדפת קודמת בתוך 12 חודשים מהשחרור — הזן תאריך זה כדי לקבל את הפטור מאכשרת אבטלה.</span>
          </div>
        </div>
      </div>

      <!-- Card B: Live 5 Criteria Checklist + Statutory Deadlines -->
      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2>בדיקת 5 תנאי הזכאות (סעיף 174)</h2>
            <div class="card-subtitle">בדיקה חיה מול המשמרות וההגדרות שהוזנו</div>
          </div>
          <span class="tag-pill neutral tabular">${pw.criteria.filter((c) => c.status === 'pass').length} / ${pw.criteria.length} הושלמו</span>
        </div>

        <div class="pw-criteria-list">
          ${pw.criteria
            .map(
              (c) => `
            <div class="pw-criterion-item">
              <span class="pw-criterion-dot ${c.status}" aria-hidden="true">${criterionDotSymbol[c.status] || '•'}</span>
              <div style="min-width:0">
                <div class="pw-criterion-title">${escapeHtml(c.title)}</div>
                <div class="pw-criterion-detail">${escapeHtml(c.detail)}</div>
              </div>
              <span class="tag-pill ${criterionTagTone[c.status] || 'neutral'} tabular">${escapeHtml(c.summary)}</span>
            </div>`,
            )
            .join('')}
        </div>

        <div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--md-outline-variant)">
          <h3 style="font-size:0.98rem;font-weight:800;margin-bottom:4px">לוח מועדים סטטוטוריים מהשחרור</h3>
          <div class="card-subtitle">מחושב אוטומטית מתאריך השחרור ${pw.dischargeDate ? `(<bdi class="ltr-inline">${formatYMDDisplay(pw.dischargeDate)}</bdi>)` : '(טרם הוזן)'}</div>

          <div class="pw-timeline-grid tabular">
            <div class="pw-timeline-box">
              <span>תום שנה ראשונה (12 ח׳)</span>
              <strong><bdi class="ltr-inline">${formatYMDDisplay(pw.year1Deadline)}</bdi></strong>
              <small>${
                pw.startedWithinFirstYear === true
                  ? '✓ התחלת בשנה ה-1 (פטור מאבטלה)'
                  : formatCountdown(pw.daysUntilYear1Deadline, 'נותרו')
              }</small>
            </div>
            <div class="pw-timeline-box">
              <span>יעד השלמה (24 ח׳${pw.miluimDays > 0 ? `+${pw.miluimDays}י׳` : ''})</span>
              <strong><bdi class="ltr-inline">${formatYMDDisplay(pw.completionDeadline)}</bdi></strong>
              <small>${formatCountdown(pw.daysUntilCompletionDeadline, 'נותרו')}</small>
            </div>
            <div class="pw-timeline-box">
              <span>דדליין הגשת תביעה (42 ח׳)</span>
              <strong><bdi class="ltr-inline">${formatYMDDisplay(pw.claimDeadline)}</bdi></strong>
              <small>${formatCountdown(pw.daysUntilClaimDeadline, 'נותרו')}</small>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Monthly Form 1520 Table -->
    <section class="surface-card" style="margin-bottom:20px" aria-label="פירוט חודשי לטופס אישור מעסיק 1520">
      <div class="card-header">
        <div>
          <h2>פירוט חודשי לאישור מעסיק (טופס בל/1520)</h2>
          <div class="card-subtitle">
            ריכוז אוטומטי מכל המשמרות שלך בחלון הזכאות ·
            ${pw.loggedActualFullDays} ימים מלאים בפועל${pw.fiveToSixBonusDays > 0 ? ` + ${pw.fiveToSixBonusDays} ימי בונוס 5→6` : ''}${
              pw.partialShortDaysCount > 0 ? ` · ${pw.partialShortDaysCount} ימים קצרים (<7ש׳)` : ''
            }${pw.excludedOptOutShifts > 0 ? ` · ${pw.excludedOptOutShifts} משמרות שהוחרגו` : ''}
          </div>
        </div>
        <span class="tag-pill primary tabular">${pw.loggedCreditedDays} ימים מהיומן</span>
      </div>

      ${
        pw.monthlyBreakdown.length === 0
          ? `<p class="card-subtitle">טרם נרשמו משמרות בטווח הזכאות. הוסף משמרות בלשונית "משמרות" או הזן צבירה קודמת למעלה כדי לראות כאן את הטבלה החודשית לטופס 1520.</p>`
          : `
        <div class="law-table-wrap">
          <table class="law-table tabular">
            <thead>
              <tr>
                <th>חודש</th>
                <th>ימים מלאים בפועל</th>
                <th>בונוס שבוע 5→6</th>
                <th>סה"כ ימים מוכרים</th>
                <th>ימים קצרים (&lt;7ש׳)</th>
                <th>שעות נטו</th>
                <th>ממוצע ש׳/יום</th>
                <th>חלק מחודש מלא</th>
              </tr>
            </thead>
            <tbody>
              ${pw.monthlyBreakdown
                .map(
                  (m) => `
                <tr>
                  <td><strong>${escapeHtml(formatHebrewMonthKey(m.monthKey))}</strong></td>
                  <td>${m.actualFullDays}</td>
                  <td>${m.bonus5To6Days > 0 ? `+${m.bonus5To6Days}` : '0'}</td>
                  <td><strong>${m.creditedDays}</strong></td>
                  <td>${m.partialShortDays > 0 ? `<span style="color:var(--md-error)">${m.partialShortDays}</span>` : '0'}</td>
                  <td>${m.totalNetHours.toFixed(1)} ש׳</td>
                  <td>${m.avgHoursPerDay.toFixed(1)} ש׳</td>
                  <td><strong>${m.monthFraction.toFixed(2)}</strong> ח׳</td>
                </tr>`,
                )
                .join('')}
              <tr style="font-weight:800;background:var(--md-surface-container)">
                <td>סה"כ מהיומן${pw.priorDays > 0 || pw.priorMonths > 0 ? ' (לפני צבירה קודמת)' : ''}</td>
                <td>${pw.loggedActualFullDays}</td>
                <td>${pw.fiveToSixBonusDays > 0 ? `+${pw.fiveToSixBonusDays}` : '0'}</td>
                <td>${pw.loggedCreditedDays}</td>
                <td>${pw.partialShortDaysCount}</td>
                <td>${totalLoggedNetHours.toFixed(1)} ש׳</td>
                <td>—</td>
                <td>${pw.loggedFullMonths.toFixed(2)} ח׳</td>
              </tr>
            </tbody>
          </table>
        </div>`
      }
    </section>

    <!-- Complete 2026 Preferred Work Legal Guide -->
    <div class="law-grid">
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>6 הענפים המוכרים וכללי אבטחה ושמירה (2026)</h2>
            <div class="card-subtitle">לפי רשימת העבודות הנדרשות בביטוח הלאומי</div>
          </div>
          <span class="tag-pill primary">אבטחה · 6 אתרים בלבד</span>
        </div>
        <ul class="law-list">
          <li><strong>6 הענפים המוכרים:</strong> (1) אתרי בנייה, (2) מפעלי תעשייה ובתי מלאכה, (3) תחנות דלק, (4) בתי מלון וספינות נוסעים, (5) אתרי גידול חקלאיים ובתי אריזה, (6) טיפול וסיוע אישי לאנשים עם מוגבלות.</li>
          <li><strong>אבטחה ושמירה — היכן מוכר?</strong> שמירה, אבטחה וניקיון מוכרים <strong>רק</strong> ב-6 סוגי אתרים: אתרי בנייה, מפעלי תעשייה, תחנות דלק, בתי מלון, אתרי גידול חקלאיים ובתי אריזה.</li>
          <li><strong>אתרי אבטחה שאינם מוכרים:</strong> קניונים, בתי ספר ומוסדות חינוך, בתי חולים, בנקים, משרדים ממשלתיים, שמירה ביישובים חקלאיים (לא אתר גידול), וקצא"א.</li>
          <li><strong>חברת שמירה (קבלן):</strong> אם אתה מועסק דרך חברת שמירה אך מוצב במלון / מפעל / אתר בנייה — ודא שבטופס <code>בל/1520</code> מצוין במפורש <strong>האתר הפיזי</strong> שבו עבדת.</li>
          <li><strong>עבודה פקידותית פסולה בכל ענף:</strong> פקידי קבלה, מזכירות, טלפנים, מרכזייה, הנהלת חשבונות ומוקדנים אינם זכאים למענק באף אחד מהענפים.</li>
        </ul>
      </section>

      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>150 ימים ו-6 חודשים מלאים (תנאים מצטברים)</h2>
            <div class="card-subtitle">כללי ספירת ימים, המרת שבוע 5→6 וימים שלא נספרים</div>
          </div>
          <span class="tag-pill secondary">תנאי כפול</span>
        </div>
        <ul class="law-list">
          <li><strong>חובה לעמוד בשני התנאים יחד:</strong> גם <strong>150 ימי עבודה מלאים</strong> וגם <strong>6 חודשים מלאים</strong> (רצופים או לא רצופים; ניתן לשלב בין מעסיקים וענפים). ביטוח לאומי דוחה תביעה של מי שצבר 150 ימים ב-5.5 חודשים בלבד!</li>
          <li><strong>כלל המרת שבוע 5 ימים = 6 ימים:</strong> במקום עבודה הנהוג בו שבוע בן 5 ימים, כל שבוע של 5 ימי עבודה מלאים נספר כ-<strong>6 ימים</strong> (כלומר 25 שבועות × 5 ימים = 125 ימים בפועל → 150 ימים מוכרים).</li>
          <li><strong>יום עבודה מלא:</strong> לפי הנהוג בענף (בדרך כלל 8 ש׳ ביום רגיל, 7 ש׳ בלילה/שישי/ערב חג). שעות נוספות (למשל משמרת 12 ש׳) נספרות לכל היותר כיום עבודה 1 בתאריך אחד.</li>
          <li><strong>ימים שלא נספרים במניין:</strong> ימי חופשה בתשלום, ימי מחלה, ימי חג שלא עבדת בהם, ימי מילואים וימי הודעה מוקדמת — אינם נספרים כימי עבודה.</li>
        </ul>
      </section>

      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>סכומי 2026, מענק חלקי וקיזוז דמי אבטלה</h2>
            <div class="card-subtitle">סעיף 174(ג)-(ד) לחוק הביטוח הלאומי (עדכון 01.01.2026)</div>
          </div>
          <span class="tag-pill tertiary tabular">11,461 ₪</span>
        </div>
        <ul class="law-list">
          <li><strong>מענק מלא (2026):</strong> <strong>${PREFERRED_WORK_2026.FULL_GRANT_ILS.toLocaleString('he-IL')} ₪</strong> (מחושב כ-50% מדמי האבטלה היומיים המזעריים לחייל משוחרר × 138 ימים, ומתעדכן ב-1 בינואר מדי שנה).</li>
          <li><strong>מענק חלקי בחקלאות ובתי אריזה:</strong> עבודה בלתי מקצועית של לפחות <strong>4 חודשים מלאים ו-100 ימים</strong> מזכה במענק חלקי של <strong>${PREFERRED_WORK_2026.AGRICULTURE_PARTIAL_GRANT_ILS.toLocaleString('he-IL')} ₪</strong> (ואם תשלים 6 ח׳ / 150 ימים תקבל את היתרה).</li>
          <li><strong>מענק חלקי ב"עבודה לא מתאימה":</strong> עבודה שאינה מתאימה למקצועך (בעל תעודת מקצוע), מרוחקת 60+ ק"מ ללא לינה והסעה, או מנוגדת למגבלה רפואית — מזכה במענק יחסי כבר מ-<strong>25 ימים רצופים</strong> (בחודשים 1–21) או <strong>3 חודשים רצופים</strong> (בחודשים 22–24).</li>
          <li><strong>קיזוז דמי אבטלה (סעיף 174(ג)):</strong> דמי אבטלה ששולמו ב-<strong>11 החודשים שקדמו לתחילת המועדפת</strong> מפחיתים את המענק ביחס של <code>ימי אבטלה / 138</code> (למשל 20 ימי אבטלה → כ-9,800 ₪ במקום 11,461 ₪).</li>
        </ul>
      </section>

      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>מועדים, הגשת תביעה ומס הכנסה</h2>
            <div class="card-subtitle">טפסים נדרשים וטיפים חשובים לחיסכון במס</div>
          </div>
          <span class="tag-pill neutral">טופס בל/1502</span>
        </div>
        <ul class="law-list">
          <li><strong>חלון השנה הראשונה (12 ח׳):</strong> התחלת עבודה מועדפת בתוך שנה מהשחרור פוטרת לחלוטין מבדיקת זכאות לדמי אבטלה. התחלה <strong>אחרי 12 ח׳</strong> מחייבת זכאות לדמי אבטלה ביום ההתחלה (12 ח׳ עבודה מתוך 18, כולל עד 6 ח׳ שירות חובה + מילואים) וצירוף תלושי 18 ח׳.</li>
          <li><strong>חלון השלמה (24 ח׳ + מילואים):</strong> יש להשלים את 150 הימים ו-6 החודשים בתוך שנתיים מהשחרור — וכל יום מילואים בשנתיים אלו <strong>מאריך את התקופה ביום נוסף</strong>.</li>
          <li><strong>הגשת התביעה (עד 42 ח׳ מהשחרור):</strong> מגישים מקוון באתר ביטוח לאומי (<code>טופס בל/1502</code>) בצירוף <strong>אישור מעסיק (<code>טופס 1520</code>)</strong> עם פירוט ימי העבודה החודשיים ותעודת שחרור.</li>
          <li><strong>חשוב מאוד — מס הכנסה:</strong> המענק <strong>חייב במס הכנסה</strong> וביטוח לאומי <strong>אינו מנכה מס במקור</strong>! מומלץ לבצע <strong>תיאום מס</strong> או לנצל את נקודות הזיכוי לחייל משוחרר (2 נק׳ ל-36 ח׳ לשירות מלא; 1 נק׳ ל-12–22 ח׳) כדי להימנע מחוב מס בסוף השנה.</li>
        </ul>
      </section>
    </div>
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

  const warningsHtml =
    shift.warnings && shift.warnings.length > 0
      ? `<div class="shift-warnings-list">
          ${shift.warnings
            .map((w) => `<div class="shift-warning-note"><span class="icon">${ICONS.warning}</span><span>${escapeHtml(w)}</span></div>`)
            .join('')}
        </div>`
      : '';

  const isOptedOutPreferred = shift.preferredWorkEligible === false;
  const displayTags = [
    ...(shift.tags || []),
    ...(isOptedOutPreferred ? [{ label: 'לא נספר למועדפת', tone: 'neutral' }] : []),
  ];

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
          displayTags.length > 0
            ? `<div class="shift-tags">
                ${displayTags.map((tag) => `<span class="tag-pill ${tag.tone}">${escapeHtml(tag.label)}</span>`).join('')}
              </div>`
            : ''
        }

        <div class="shift-tiers">${tierPills}</div>
        ${warningsHtml}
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
  const s = normalizeSettings(state.settings);
  const isSecurity = s.employmentSector === 'security';
  const refYmd = getViewReferenceYmd();
  const effRate = getEffectiveHourlyRate(s);
  const activeMinWage = getMinimumWageForSettings(s, refYmd);
  const belowMin = effRate > 0 && effRate < activeMinWage.hourly - 0.001;
  const jan2027Min = isSecurity ? getSecurityMinimumWage(s.securityRole || 'guard', '2027-01-01') : null;
  const havraaDays = getSecurityHavraaDays(s.securitySeniorityYears);
  const fullMonthlyHavraa = Math.round(((havraaDays * SECURITY_SECTOR_LAW_2026.HAVRAA_DAILY_RATE) / 12) * 100) / 100;

  const needsSecuritySync =
    isSecurity &&
    (Math.abs(Number(s.pensionEmployeePct) - 7.0) > 0.01 ||
      Math.abs(Number(s.pensionEmployerPct) - 7.5) > 0.01 ||
      Math.abs(Number(s.severancePct) - 8.33) > 0.05 ||
      !s.enableKerenHishtalmut);

  const activeTier =
    SECURITY_SECTOR_LAW_2026.HAVRAA_SENIORITY_TIERS.find(
      (t) => Number(s.securitySeniorityYears || 1) >= t.minYear && Number(s.securitySeniorityYears || 1) <= t.maxYear,
    ) || SECURITY_SECTOR_LAW_2026.HAVRAA_SENIORITY_TIERS[0];

  return `
    <div class="settings-grid">
      <!-- Card 0 (Full Width): Sector & Security Extension Order Settings -->
      <section class="surface-card settings-card-full" aria-label="ענף תעסוקה ותנאי אבטחה">
        <div class="card-header">
          <div>
            <h2>ענף תעסוקה וחוקי ענף השמירה והאבטחה</h2>
            <div class="card-subtitle">בחר בין צווי ההרחבה בענף השמירה והאבטחה (ברירת מחדל) לבין חוקי העבודה הכלליים במשק</div>
          </div>
          <span class="tag-pill ${isSecurity ? 'primary' : 'neutral'}">
            ${isSecurity ? 'ענף השמירה והאבטחה · 2026–2027' : 'עובד כללי במשק'}
          </span>
        </div>

        <div class="field-group">
          <label class="field-label">מצב חישוב חוקי עבודה</label>
          <div class="m3-btn-group" role="group" aria-label="בחירת ענף תעסוקה">
            <button type="button" class="m3-btn-group-item ${isSecurity ? 'active' : ''}" data-action="set-sector" data-sector="security" id="btn-sector-security">
              ענף השמירה והאבטחה (צו הרחבה 2014 + 2022)
            </button>
            <button type="button" class="m3-btn-group-item ${!isSecurity ? 'active' : ''}" data-action="set-sector" data-sector="general" id="btn-sector-general">
              עובד כללי במשק (חוקים כלליים)
            </button>
          </div>
        </div>

        ${
          isSecurity
            ? `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="select-security-role">דרגת הכשרה / תפקיד באבטחה (למינימום הענפי)</label>
              <select id="select-security-role" class="m3-select" data-setting-input="securityRole">
                ${SECURITY_ROLES.map((r) => {
                  const w = getSecurityMinimumWage(r.id, refYmd);
                  return `<option value="${r.id}" ${(s.securityRole || 'guard') === r.id ? 'selected' : ''}>${escapeHtml(r.name)} — ${w.hourly.toFixed(2)} ₪/ש׳</option>`;
                }).join('')}
              </select>
              <span class="field-hint">
                מינימום ${activeMinWage.periodLabel}: <strong>${activeMinWage.hourly.toFixed(2)} ₪/ש׳</strong> (${activeMinWage.monthly.toLocaleString('he-IL')} ₪/חודש)${
                  refYmd < '2027-01-01' && jan2027Min && jan2027Min.hourly > activeMinWage.hourly
                    ? ` · מ-01.01.2027 עולה ל-<strong>${jan2027Min.hourly.toFixed(2)} ₪/ש׳</strong>`
                    : ''
                }
              </span>
            </div>

            <div class="field-group">
              <label class="field-label" for="select-security-seniority">ותק בענף לדמי הבראה חודשיים (${SECURITY_SECTOR_LAW_2026.HAVRAA_DAILY_RATE.toFixed(2)} ₪/יום)</label>
              <select id="select-security-seniority" class="m3-select" data-setting-input="securitySeniorityYears" ${!s.securityIncludeHavraa ? 'disabled' : ''}>
                ${SECURITY_SECTOR_LAW_2026.HAVRAA_SENIORITY_TIERS.map(
                  (tier) =>
                    `<option value="${tier.sampleYear}" ${activeTier.id === tier.id ? 'selected' : ''}>${escapeHtml(tier.label)}</option>`,
                ).join('')}
              </select>
              <span class="field-hint">משולם יחסית לשעות הרגילות (עד 182 ש׳) ונכלל בבסיס הפנסיה וקרן ההשתלמות.</span>
            </div>
          </div>

          <div class="field-row-2" style="margin-top:4px">
            <div class="m3-switch-row" style="margin-bottom:0">
              <div>
                <div class="field-label">חלון שבת קבוע 36 שעות (שישי 16:00 – ראשון 04:00)</div>
                <div class="field-hint">סעיף 9 בצו 2022 · כבה רק עבור מאבטחי טיולים ומשלחות</div>
              </div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.securityWeekend36h !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="securityWeekend36h" aria-label="חלון שבת 36 שעות באבטחה"></button>
            </div>

            <div class="m3-switch-row" style="margin-bottom:0">
              <div>
                <div class="field-label">כלול דמי הבראה חודשיים בחישוב השכר</div>
                <div class="field-hint">1/12 מהזכאות השנתית (עד ${formatCurrencyILS(fullMonthlyHavraa)} למשרה מלאה)</div>
              </div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.securityIncludeHavraa ? 'true' : 'false'}" data-action="toggle-setting" data-key="securityIncludeHavraa" aria-label="דמי הבראה חודשיים באבטחה"></button>
            </div>
          </div>

          ${
            needsSecuritySync
              ? `
            <div class="security-sync-strip">
              <span>זיהינו שהגדרות הפנסיה/קה"ש השמורות שלך שונות משיעורי צו ההרחבה באבטחה (7% עובד · 7.5% מעסיק · 8.33% פיצויים + קה"ש חובה).</span>
              <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="sync-security-rates">
                <span class="icon">${ICONS.shield}</span>
                <span>החל שיעורי צו אבטחה</span>
              </button>
            </div>`
              : ''
          }`
            : ''
        }
      </section>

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
              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-min-wage-hourly">
                ${isSecurity ? `מינימום אבטחה (${activeMinWage.hourly.toFixed(2)} ₪)` : `מינימום 2026 (${activeMinWage.hourly.toFixed(2)} ₪)`}
              </button>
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
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-min-wage-monthly">
              הגדר ${activeMinWage.label} (${activeMinWage.monthly.toLocaleString('he-IL')} ₪)
            </button>
          </div>`
        }

        ${
          belowMin
            ? `<div class="error-box">שים לב: שכר הבסיס (${effRate.toFixed(2)} ₪/ש׳) נמוך מ${escapeHtml(activeMinWage.label)} (${activeMinWage.hourly.toFixed(2)} ₪/ש׳ · ${activeMinWage.periodLabel}).</div>`
            : ''
        }

        <div class="field-row-2">
          <div class="field-group">
            <label class="field-label" for="input-travel-daily">דמי נסיעות ליום עבודה (₪)</label>
            <input id="input-travel-daily" class="m3-input tabular" type="number" step="0.5" min="0" value="${s.travelDaily}" data-setting-input="travelDaily" />
            <span class="field-hint">תקרה יומית: 22.60 ₪ ליום${isSecurity ? ' · באבטחה מופרשים 5%+5% לפנסיה' : ''}</span>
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
            <div class="card-subtitle">תקן שעות נוספות (42ש׳ / 40ש׳ ציבורי) וזיהוי אוטומטי של 9 ימי החג</div>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label">מתכונת שבוע העבודה במקום העבודה</label>
          <div class="m3-btn-group" role="group">
            <button class="m3-btn-group-item ${s.workweekType === '5_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days">5 ימים · 42ש׳</button>
            <button class="m3-btn-group-item ${s.workweekType === '5_days_40h' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days_40h">ציבורי · 40ש׳</button>
            <button class="m3-btn-group-item ${s.workweekType === '6_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="6_days">6 ימים · 42ש׳</button>
          </div>
          <span class="field-hint">
            ${
              s.workweekType === '5_days_40h'
                ? '5 ימים בני 8 שעות (מגזר ציבורי מ-09/2024 · 173.33 ש׳ חודשיות) · שישי עד 7ש׳'
                : s.workweekType === '6_days'
                  ? '8 שעות ביום חול + 7 שעות בשישי ובערבי חג (עד 42 ש׳ שבועיות)'
                  : '4 ימים בני 8.6 שעות + יום מקוצר 7.6 שעות · שישי עד 7 שעות (סעיף 2 לחוק)'
            }
          </span>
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

        <div class="field-row-2">
          <div class="field-group">
            <label class="field-label">יום המנוחה השבועי (150%+)</label>
            <div class="m3-btn-group" role="group">
              <button class="m3-btn-group-item ${s.restDay === 'saturday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="saturday">שבת</button>
              <button class="m3-btn-group-item ${s.restDay === 'friday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="friday">שישי</button>
              <button class="m3-btn-group-item ${s.restDay === 'sunday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="sunday">ראשון</button>
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="select-holiday-eve-hours">תקן ערב חג (ב-5 ימים)</label>
            <select id="select-holiday-eve-hours" class="m3-select" data-setting-input="holidayEveHours" ${s.workweekType === '6_days' ? 'disabled' : ''}>
              <option value="7" ${Number(s.holidayEveHours) !== 8 ? 'selected' : ''}>7 שעות (נוהג נפוץ)</option>
              <option value="8" ${Number(s.holidayEveHours) === 8 ? 'selected' : ''}>8 שעות (תקרה ב-5 ימים)</option>
            </select>
            <span class="field-hint">ערב יום כיפור תמיד 6ש׳ (ב-5 ימים); ב-6 ימים כל ערב חג עד 7ש׳.</span>
          </div>
        </div>

        ${
          isSecurity && s.securityWeekend36h !== false
            ? `<div class="holiday-callout eve" style="margin-bottom:12px">
                 <span class="icon">${ICONS.shield}</span>
                 <span>שעות השבת באבטחה מחושבות כחלון קבוע של <strong>36 שעות (שישי 16:00 – ראשון 04:00)</strong>. העיר להלן משמשת לזמני כניסה ויציאה של <strong>9 ימי החג הממלכתיים</strong>.</span>
               </div>`
            : ''
        }

        <div class="field-group">
          <label class="field-label">זמני כניסת ויציאת ${isSecurity && s.securityWeekend36h !== false ? 'חגים' : 'שבת וחג'}</label>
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
            <label class="field-label" for="select-israel-city">עיר בישראל (לחישוב דינמי של זמני כניסה ויציאה)</label>
            <select id="select-israel-city" class="m3-select" data-setting-input="city">
              ${ISRAEL_CITIES.map(
                (c) =>
                  `<option value="${c.id}" ${(s.city || 'tel_aviv') === c.id ? 'selected' : ''}>${escapeHtml(c.name)} (${c.candleOffsetMin} דק׳ לפני שקיעה)</option>`,
              ).join('')}
            </select>

            <div class="zmanim-preview-card" id="zmanim-preview-card">
              <div class="zmanim-preview-head">
                <strong>זמני השבת הקרובה ב${escapeHtml(preview.city.name)}</strong>
                <span class="tag-pill primary tabular"><bdi class="ltr-inline">${formatShortHebDate(preview.fridayYmd)}–${formatShortHebDate(preview.saturdayYmd)}</bdi></span>
              </div>
              <div class="zmanim-preview-times tabular">
                <div class="zmanim-time-pill">
                  <span>כניסת שבת הלכתית</span>
                  <strong><bdi class="ltr-inline">${preview.entryTime}</bdi></strong>
                </div>
                <div class="zmanim-time-pill">
                  <span>צאת שבת הלכתית</span>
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
            <div class="field-hint">מחושב דינמית לכל שנה (2026, 2027, 2028+): ראש השנה, כיפור, סוכות, פסח, עצמאות ושבועות + ערבי חג (ללא חול המועד/חנוכה/פורים)</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.autoDetectHolidays !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoDetectHolidays" aria-label="זיהוי אוטומטי של חגים"></button>
        </div>
      </section>

      <!-- Card 3: 2026-2027 Net Salary, Tax Credit Points, Pension & Keren Hishtalmut -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>חישוב נטו — מסים, פנסיה וקה"ש (2026–2027)</h2>
            <div class="card-subtitle">שווי נקודת זיכוי ב-2026–2027: ${ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY} ₪ לחודש</div>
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
            <div class="field-label">${isSecurity ? 'פנסיה מוגדלת באבטחה (7% עובד · 7.5% מעסיק · 8.33%/6% פיצויים)' : 'הפרשת חובה לפנסיה (כולל זיכוי מס 35% סעיף 45א)'}</div>
            <div class="field-hint">${isSecurity ? 'חל על שכר יסוד, נוספות, שבת/חג והבראה + 5%/5% על דמי נסיעות' : 'חלק עובד יורד מהנטו; מעסיק מוסיף 6.5% תגמולים + 6% פיצויים'}</div>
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
            ${
              isSecurity
                ? `<div class="field-group">
                     <label class="field-label" for="select-security-kh-base">בסיס קרן השתלמות (אבטחה)</label>
                     <select id="select-security-kh-base" class="m3-select" data-setting-input="securityKhBaseMode" ${!s.enableKerenHishtalmut ? 'disabled' : ''}>
                       <option value="min_wage" ${(s.securityKhBaseMode || 'min_wage') === 'min_wage' ? 'selected' : ''}>שכר מינימום כללי (35.40 ₪) + הבראה — צו 2022</option>
                       <option value="actual_base" ${s.securityKhBaseMode === 'actual_base' ? 'selected' : ''}>שכר יסוד בפועל + הבראה (הסכם מיטיב)</option>
                     </select>
                   </div>`
                : `<div class="field-group">
                     <label class="field-label" for="select-pension-base">שכר קובע לפנסיה</label>
                     <select id="select-pension-base" class="m3-select" data-setting-input="pensionBaseMode">
                       <option value="regular_base" ${s.pensionBaseMode === 'regular_base' ? 'selected' : ''}>שעות רגילות בלבד (לפי החוק)</option>
                       <option value="all_work" ${s.pensionBaseMode === 'all_work' ? 'selected' : ''}>כלל שכר עבודה (כולל נוספות)</option>
                     </select>
                   </div>`
            }
          </div>`
            : ''
        }

        <div class="m3-switch-row">
          <div>
            <div class="field-label">קרן השתלמות (${isSecurity ? 'חובה בצו אבטחה: ' : ''}2.5% עובד · 7.5% מעסיק)</div>
            <div class="field-hint">תקרה פטורה ממס: 15,712 ₪ לחודש</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.enableKerenHishtalmut ? 'true' : 'false'}" data-action="toggle-setting" data-key="enableKerenHishtalmut" aria-label="קרן השתלמות"></button>
        </div>

        ${
          s.enableKerenHishtalmut
            ? `<div class="m3-switch-row" style="margin-bottom:0">
                 <div>
                   <div class="field-label">הגבל הפרשה לתקרה הפטורה (15,712 ₪)</div>
                   <div class="field-hint">אם כבוי והבסיס מעל 15,712 ₪ — המערכת תזקוף שווי למס הכנסה וביטוח לאומי</div>
                 </div>
                 <button class="m3-switch" role="switch" aria-checked="${s.khCapToExempt ? 'true' : 'false'}" data-action="toggle-setting" data-key="khCapToExempt" aria-label="הגבלת קה״ש לתקרה הפטורה"></button>
               </div>`
            : ''
        }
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
            <div class="field-label">הפסקה בתשלום כברירת מחדל</div>
            <div class="field-hint">${isSecurity ? 'מומלץ באבטחה — כאשר נדרשים להישאר בעמדה אסור לנכות הפסקה' : 'סמן אם המעסיק משלם עבור ההפסקה או מחייב להישאר במקום העבודה'}</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.breakPaid ? 'true' : 'false'}" data-action="toggle-setting" data-key="breakPaid" aria-label="הפסקה בתשלום כברירת מחדל"></button>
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
            <div class="field-hint">${isSecurity ? 'מומלץ להשאיר כבוי באבטחה (ניכוי מותר רק בעזיבת עמדה)' : 'יופעל כשלא הוזנה הפסקה ידנית למשמרת'}</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.autoBreakOver6h ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoBreakOver6h" aria-label="ניכוי הפסקה אוטומטי"></button>
        </div>

        ${
          !isSecurity
            ? `<div class="m3-switch-row">
                 <div>
                   <div class="field-label">עבודת כפיים (התראת הפסקה מעל 6 שעות)</div>
                   <div class="field-hint">בעבודה שאינה כפיים ההתראה מופיעה מעל 9 ש׳ (5 ימים) או 8 ש׳ (6 ימים)</div>
                 </div>
                 <button class="m3-switch" role="switch" aria-checked="${s.isManualLabor ? 'true' : 'false'}" data-action="toggle-setting" data-key="isManualLabor" aria-label="עבודת כפיים"></button>
               </div>`
            : ''
        }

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
  const s = normalizeSettings(state.settings);
  const isSecurity = s.employmentSector === 'security';
  const rate = getEffectiveHourlyRate(s);
  const activeMinWage = getMinimumWageForSettings(s, getViewReferenceYmd());
  const holidayYear = state.holidayGuideYear;
  const yearHolidays = getStatutoryHolidaysForYear(holidayYear);
  const baseYears = [2026, 2027, 2028];
  const holidayYearChoices = baseYears.includes(holidayYear)
    ? baseYears
    : [holidayYear - 1, holidayYear, holidayYear + 1];
  const isAutoTimes = s.shabbatTimeMode !== 'manual';
  const activeCity = getCityById(s.city);

  const securityMinWageRows = SECURITY_ROLES.map((role) => {
    const w2026 = getSecurityMinimumWage(role.id, '2026-12-01');
    const w2027Jan = getSecurityMinimumWage(role.id, '2027-01-01');
    const w2027Apr = getSecurityMinimumWage(role.id, '2027-04-01');
    const isActive = isSecurity && (s.securityRole || 'guard') === role.id;
    return `
      <tr class="${isActive ? 'is-active-role' : ''}">
        <td>
          ${escapeHtml(role.name)}
          ${isActive ? ' <span class="tag-pill primary" style="margin-right:6px">הדרגה שלך</span>' : ''}
        </td>
        <td class="tabular"><strong>${w2026.hourly.toFixed(2)} ₪</strong> <span style="opacity:0.7">(${w2026.monthly.toLocaleString('he-IL')} ₪)</span></td>
        <td class="tabular"><strong>${w2027Jan.hourly.toFixed(2)} ₪</strong> <span style="opacity:0.7">(${w2027Jan.monthly.toLocaleString('he-IL')} ₪)</span></td>
        <td class="tabular">${escapeHtml(role.supplementLabel2027)} <span style="opacity:0.7">(${w2027Apr.hourly.toFixed(2)} ₪+)</span></td>
      </tr>
    `;
  }).join('');

  return `
    <div class="law-rates-banner">
      <h2>התעריפים שלך לפי חוק שעות עבודה ומנוחה ${isSecurity ? '· צו הרחבה אבטחה' : ''}</h2>
      <p style="margin:6px 0 0;opacity:0.86">
        מחושב אוטומטית על בסיס שכר היסוד שהזנת (${rate.toFixed(2)} ₪ לשעה · מינימום רלוונטי: ${activeMinWage.hourly.toFixed(2)} ₪):
      </p>
      <div class="law-rate-pills tabular">
        <div class="law-rate-pill"><span>רגילה · 100%</span><strong>${formatCurrencyILS(rate)}</strong></div>
        <div class="law-rate-pill"><span>נוספות (1–2) · 125%</span><strong>${formatCurrencyILS(rate * 1.25)}</strong></div>
        <div class="law-rate-pill"><span>נוספות (3+) · 150%</span><strong>${formatCurrencyILS(rate * 1.5)}</strong></div>
        <div class="law-rate-pill"><span>שבת / חג · 150%</span><strong>${formatCurrencyILS(rate * 1.5)}</strong></div>
        <div class="law-rate-pill"><span>שבת/חג נוספות (1–2) · 175%</span><strong>${formatCurrencyILS(rate * 1.75)}</strong></div>
        <div class="law-rate-pill"><span>שבת/חג נוספות (3+) · 200%</span><strong>${formatCurrencyILS(rate * 2.0)}</strong></div>
      </div>
    </div>

    <!-- Security & Guarding Sector Dedicated 2026-2027 Section -->
    <section class="surface-card" style="margin-bottom:18px" aria-label="זכויות ענף השמירה והאבטחה 2026-2027">
      <div class="card-header">
        <div>
          <h2>ענף השמירה והאבטחה — שכר מינימום מדורג וזכויות (2026–2027)</h2>
          <div class="card-subtitle">מעודכן לפי צווי ההרחבה 2014 + 2022, חוזר ועדת המעקב מרץ 2026 ופעימות ינואר/אפריל 2027 (חל במגזר הפרטי והציבורי)</div>
        </div>
        <span class="tag-pill primary">צו הרחבה 2014 + 2022</span>
      </div>

      <div class="law-table-wrap" style="margin-bottom:16px">
        <table class="law-table">
          <thead>
            <tr>
              <th>דרגת הכשרה / תפקיד</th>
              <th>01.04.2026 – 31.12.2026</th>
              <th>החל מ-01.01.2027</th>
              <th>פעימת 01.04.2027 (לפני עדכון מינימום כללי)</th>
            </tr>
          </thead>
          <tbody>
            ${securityMinWageRows}
          </tbody>
        </table>
      </div>

      <div class="law-grid">
        <article class="law-card">
          <h3>חלון שבת 36 שעות והיתר שעות נוספות</h3>
          <ul>
            <li><strong>שבת אבטחה קבועה (סעיף 9 בצו 2022):</strong> החל מ-<strong>יום שישי ב-16:00</strong> ועד <strong>יום ראשון ב-04:00</strong> (36 שעות רצופות ב-150%/175%/200%, ללא תלות בשקיעה או צאת הכוכבים). <em>חריג: מאבטחי טיולים ומשלחות לפי זמני השבת ההלכתיים.</em></li>
            <li><strong>היתר שעות נוספות שגרתי באבטחה:</strong> עד <strong>4 שעות נוספות ביום רגיל</strong> (12.6 ש׳ ביום 8.6 ש׳), עד <strong>5 שעות נוספות בערב מנוחה</strong> (12 ש׳), עד <strong>37 שעות נוספות בשבוע</strong> ועד <strong>74 שעות נוספות ב-4 שבועות רצופים</strong>.</li>
            <li><strong>היתרי חירום זמניים:</strong> בתקופות חירום (חרבות ברזל / שאגת הארי 2026) ניתנו היתרים זמניים עד 14 שעות ביום בהסכמת העובד + הפסקה נוספת — רק כל עוד היתר החירום בתוקף.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>פנסיה מוגדלת וקרן השתלמות חובה</h3>
          <ul>
            <li><strong>פנסיה על שכר יסוד + הבראה (סעיף 9):</strong> <strong>7% עובד</strong> · <strong>7.5% תגמולי מעסיק</strong> · <strong>8.33% פיצויים</strong>.</li>
            <li><strong>פנסיה על שעות נוספות, שבת וחג:</strong> <strong>7% עובד</strong> · <strong>7.5% תגמולי מעסיק</strong> · <strong>6% פיצויים</strong> (סה"כ 13.5% מעסיק).</li>
            <li><strong>פנסיה על דמי נסיעות:</strong> <strong>5% עובד</strong> + <strong>5% מעסיק</strong>.</li>
            <li><strong>קרן השתלמות חובה (סעיף 10 / צו 2022 סעיף 7):</strong> <strong>2.5% עובד</strong> + <strong>7.5% מעסיק</strong> על בסיס שכר מינימום כללי (<strong>35.40 ₪/ש׳</strong> עד 182 ש׳) + דמי הבראה. חובה מהיום הראשון במגזר הציבורי ובחילופי קבלנים, ולאחר חודשיים רטרואקטיבית מיום 1 במגזר הפרטי.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>דמי הבראה חודשיים, שי לחג וחופשה</h3>
          <ul>
            <li><strong>דמי הבראה חודשיים (סעיף 11):</strong> תעריף <strong>511.60 ₪ ליום</strong> המשולם מדי חודש (1/12 יחסי להיקף המשרה עד 182 ש׳): שנים 1–3: <strong>7 ימים</strong> (298.43 ₪/חודש) · 4–10: <strong>9 ימים</strong> · 11–15: <strong>10 ימים</strong> · 16–19: <strong>11 ימים</strong> · 20–24: <strong>12 ימים</strong> · 25+: <strong>13 ימים</strong>.</li>
            <li><strong>שי לחג במזומן בלבד (סעיף 13):</strong> <strong>300 ₪ במזומן בתלוש</strong> בראש השנה ו-<strong>300 ₪</strong> בפסח (יחסי להיקף משרה ב-3 החודשים הקודמים) — <strong>אסור</strong> להעניק תווים או מתנה במקום כסף!</li>
            <li><strong>חופשה שנתית מוגדלת (סעיף 15):</strong> שנים 1–4: 12 ימים · שנה 5: 13 ימים · שנה 6: <strong>18 ימים</strong> · שנים 7–8: <strong>19 ימים</strong> · שנה 9+: <strong>23 ימים</strong> (למשרת 5 ימים).</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>הפסקות בעמדה, חגים, מטווחים וניכויים אסורים</h3>
          <ul>
            <li><strong>הפסקה בעמדת שמירה:</strong> אסור לחברה לנכות הפסקה משכר מאבטח אם אינו רשאי לעזוב את העמדה/אתר בחופשיות — כל זמן ההימצאות בעמדה הוא שעת עבודה בתשלום מלא (100%).</li>
            <li><strong>עבודה בחג באבטחה (סעיף 19 וע"ע 38313-03-18):</strong> מזכה בגמול <strong>150%</strong> (+175%/200% בנוספות) + יום מנוחה חלופי ללא תשלום (בשונה מעובד שעתי כללי הזכאי ל-250% אם שובץ בכפייה).</li>
            <li><strong>מטווחים, הכשרות ורענונים:</strong> זמן מטווח ורענון הוא זמן עבודה מלא בשכר + נסיעות, ועלות ההכשרה על חשבון המעסיק בלבד.</li>
            <li><strong>איסור ניכויים ופיקדונות:</strong> אסור לגבות פיקדון או לנכות מהשכר עבור מדים, אגרת/ביטוח נשק, מכשירי קשר או הכשרה.</li>
          </ul>
        </article>
      </div>
    </section>

    <!-- Dynamic 9 Statutory Israeli Holidays Calendar (2026, 2027, 2028+) -->
    <section class="surface-card" style="margin-bottom:18px" aria-label="לוח 9 ימי החג הממלכתיים">
      <div class="card-header">
        <div>
          <h2>לוח 9 ימי החג המזכים ב-150%+ לשנת ${holidayYear} (מזוהה אוטומטית)</h2>
          <div class="card-subtitle">רק ימי השבתון הקבועים בחוק — מחושב דינמית לכל שנה לפי הלוח העברי ${
            isAutoTimes
              ? `וזמני כניסה/יציאה ב<strong>${escapeHtml(activeCity.name)}</strong>`
              : `(שעות ידניות: ${escapeHtml(s.shabbatStart)}–${escapeHtml(s.shabbatEnd)})`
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
            const holTimes = getEffectiveShabbatTimesForDate(h.date, s);
            const eveTimes = h.eveDate ? getEffectiveShabbatTimesForDate(h.eveDate, s) : null;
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
        <h3>תקן יום ושבוע עבודה (חוק כללי)</h3>
        <ul>
          <li><strong>5 ימים במגזר הפרטי (42 ש׳):</strong> 4 ימים בני 8.6 שעות (8:36) + יום מקוצר בן 7.6 שעות (7:36) = 182 שעות חודשיות.</li>
          <li><strong>5 ימים במגזר הציבורי (40 ש׳ מ-09/2024):</strong> 5 ימים בני 8 שעות = 173.33 שעות חודשיות.</li>
          <li><strong>יום שישי / ערב מנוחה וערב חג (סעיף 2):</strong> לא יעלה על <strong>7 שעות</strong> (בכל מתכונת); ב<strong>ערב יום כיפור</strong> תקן היום ב-5 ימים הוא <strong>6 שעות</strong> בלבד!</li>
          <li><strong>משמרת לילה (סעיף 22):</strong> שעתיים ומעלה בין 22:00 ל-06:00 ← תקן <strong>7 שעות</strong>. אסור להעסיק בלילה יותר משבוע אחד בתוך שבועיים רצופים ללא היתר.</li>
        </ul>
      </article>

      <article class="law-card">
        <h3>מדרגות מס הכנסה וביטוח לאומי (2026–2027)</h3>
        <ul>
          <li><strong>מס הכנסה 2026–2027 (מוקפא ל-2027):</strong> 10% עד 7,010 ₪ · 14% עד 10,060 ₪ · <strong>20% עד 19,000 ₪</strong> · <strong>31% עד 25,100 ₪</strong> · 35% עד 46,690 ₪ · 47% עד 60,130 ₪ · 50% מעל (כולל 3% מס יסף).</li>
          <li><strong>נקודת זיכוי (2026–2027):</strong> <strong>242 ₪ לחודש</strong> (2.25 לגבר = 544.50 ₪ · 2.75 לאישה = 665.50 ₪).</li>
          <li><strong>ביטוח לאומי ובריאות (2026):</strong> 4.27% (1.04% + 3.23%) עד <strong>7,703 ₪</strong>, ו-12.17% (7% + 5.17%) מעל 7,703 ₪ עד תקרת <strong>51,910 ₪</strong>. <em>שיעור 1.04% הוארך ל-2027 (בכפוף לאישור הכנסת); תקרות המדרגה יעודכנו למדד בינואר 2027.</em></li>
        </ul>
      </article>

      <article class="law-card">
        <h3>מנוחה שבועית, חגים וגמול מצטבר</h3>
        <ul>
          <li><strong>תעריף בסיס במנוחה/חג:</strong> 150% מהשכר הרגיל · 2 שעות נוספות ראשונות = <strong>175%</strong> · מהשעה ה-3 = <strong>200%</strong>.</li>
          <li><strong>עובד שעתי כללי בחג:</strong> עובד ששובץ לעבוד בחג שלא מבחירתו (לאחר 3 חודשי ותק) זכאי ל-150% + 100% דמי חג = <strong>250%</strong> (בענף האבטחה חל צו ההרחבה: 150% + יום מנוחה חלופי).</li>
          <li><strong>מגבלות ההיתר הכללי במשק:</strong> עד 12 שעות ביום, עד 16 שעות נוספות בשבוע, ועד 58 שעות בשבוע הכולל משמרת לילה.</li>
        </ul>
      </article>

      <article class="law-card">
        <h3>שכר מינימום, הבראה, פנסיה והפסקות</h3>
        <ul>
          <li><strong>שכר מינימום כללי (מאפריל 2026):</strong> <strong>6,443.85 ₪</strong> לחודש (182 ש׳) · <strong>35.40 ₪</strong> לשעה · 297.41 ₪ יומי (5 ימים) / 257.75 ₪ (6 ימים). העדכון הבא: אפריל 2027.</li>
          <li><strong>דמי הבראה (מגזר פרטי, מאוגוסט 2026):</strong> <strong>451.50 ₪ ליום</strong> (הפחתת יום ההבראה בוטלה בסוף 2025). <strong>נסיעות:</strong> תקרה יומית <strong>22.60 ₪</strong>.</li>
          <li><strong>פנסיה כללית וקה"ש:</strong> 6% עובד (זיכוי 35% סעיף 45א עד 9,700 ₪) · 6.5% מעסיק · 6% פיצויים. קה"ש פטורה ממס עד תקרת שכר <strong>15,712 ₪</strong> (מעבר לכך נזקף שווי למס).</li>
          <li><strong>הפסקות בחוק:</strong> בעבודת כפיים מעל 6 ש׳ (45 דק׳, 30 רצופות); בעבודה שאינה כפיים — מעל 9 ש׳ (5 ימים), 8 ש׳ (6 ימים) או 7 ש׳ (ערב חג/שישי).</li>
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

  const s = normalizeSettings(state.settings);
  const isSecurity36h = s.employmentSector === 'security' && s.securityWeekend36h !== false;
  const z = getEffectiveShabbatTimesForDate(shift.date, s);
  const locSuffix = z.mode === 'auto' && z.city ? ` ב${escapeHtml(z.city.name)}` : '';
  const blocks = [];

  const info = s.autoDetectHolidays !== false ? getIsraeliHolidayInfo(shift.date) : null;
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
      const eveHours =
        info.id === 'erev_yom_kippur' && s.workweekType !== '6_days'
          ? 6
          : s.workweekType === '6_days'
            ? 7
            : Number(s.holidayEveHours) === 8
              ? 8
              : 7;
      blocks.push(`
        <div class="holiday-callout eve">
          <span class="icon">${ICONS.sparkles}</span>
          <span>זוהה ערב חג בחוק: <strong>${escapeHtml(info.name)}</strong> — תקן יום מקוצר (${eveHours}ש׳) + 150% מכניסת החג (<bdi class="ltr-inline">${z.entryTime}</bdi>${locSuffix}).</span>
        </div>`);
    } else if (info.kind === 'non_statutory') {
      blocks.push(`
        <div class="holiday-callout non-statutory">
          <span class="icon">${ICONS.info}</span>
          <span>תאריך זה חל ב<strong>${escapeHtml(info.name)}</strong> — אינו חג שבתון בחוק ולכן מחושב כיום חול רגיל (100%).</span>
        </div>`);
    }
  }

  // Weekly rest window callout (36h fixed Security window or halachic/manual Shabbat)
  const { dayOfWeek } = parseDateYMD(shift.date);
  const restDay = s.restDay || 'saturday';
  const eveDow = restDay === 'friday' ? 4 : restDay === 'sunday' ? 6 : 5;
  const restDow = restDay === 'friday' ? 5 : restDay === 'sunday' ? 0 : 6;
  const afterRestDow = restDay === 'friday' ? 6 : restDay === 'sunday' ? 1 : 0;
  const restLabel = restDay === 'friday' ? 'יום שישי' : restDay === 'sunday' ? 'יום ראשון' : 'שבת';

  if (shift.dayType !== 'weekday_only') {
    if (isSecurity36h) {
      if (dayOfWeek === eveDow && info?.kind !== 'holiday_eve' && info?.kind !== 'holiday') {
        blocks.push(`
          <div class="holiday-callout eve">
            <span class="icon">${ICONS.shield}</span>
            <span>צו הרחבה אבטחה (36 שעות): תקן ערב מנוחה <strong>7 שעות</strong> · שעות החל מ-<strong><bdi class="ltr-inline">16:00</bdi></strong> מחושבות אוטומטית ב-<bdi class="ltr-inline">150%+</bdi> (ללא תלות בשקיעה).</span>
          </div>`);
      } else if (dayOfWeek === restDow && info?.kind !== 'holiday') {
        blocks.push(`
          <div class="holiday-callout statutory">
            <span class="icon">${ICONS.shield}</span>
            <span>צו הרחבה אבטחה (36 שעות): כל שעות ${restLabel} (00:00–24:00) מחושבות אוטומטית ב-<bdi class="ltr-inline">150% / 175% / 200%</bdi>.</span>
          </div>`);
      } else if (dayOfWeek === afterRestDow && info?.kind !== 'holiday') {
        blocks.push(`
          <div class="holiday-callout eve">
            <span class="icon">${ICONS.shield}</span>
            <span>צו הרחבה אבטחה (36 שעות): שעות בין <strong><bdi class="ltr-inline">00:00</bdi></strong> ל-<strong><bdi class="ltr-inline">04:00</bdi></strong> לפנות בוקר מחושבות אוטומטית ב-<bdi class="ltr-inline">150%+</bdi>.</span>
          </div>`);
      }
    } else {
      if (dayOfWeek === eveDow && info?.kind !== 'holiday_eve' && info?.kind !== 'holiday') {
        blocks.push(`
          <div class="holiday-callout eve">
            <span class="icon">${ICONS.sun}</span>
            <span>ערב ${restLabel}: תקן <strong>7 שעות</strong> (סעיף 2 לחוק) · כניסת ${restLabel}${locSuffix} בתאריך זה: <strong><bdi class="ltr-inline">${z.entryTime}</bdi></strong> (<bdi class="ltr-inline">150%+</bdi>).</span>
          </div>`);
      } else if (dayOfWeek === restDow && info?.kind !== 'holiday') {
        blocks.push(`
          <div class="holiday-callout statutory">
            <span class="icon">${ICONS.moon}</span>
            <span>צאת ${restLabel}${locSuffix} בתאריך זה: <strong><bdi class="ltr-inline">${z.exitTime}</bdi></strong> — שעות עד שעה זו יחושבו אוטומטית ב-<bdi class="ltr-inline">150%+</bdi>.</span>
          </div>`);
      }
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
  const isSecurity = normalizeSettings(state.settings).employmentSector === 'security';
  const defaultRate = getEffectiveHourlyRate(state.settings);
  const defaultRateDisplay = Number.isInteger(defaultRate) ? String(defaultRate) : defaultRate.toFixed(2);
  const recentCustomRates = getRecentCustomRates();

  const templatesHtml = isSecurity
    ? `
      <button type="button" class="m3-chip" data-action="apply-template" data-start="07:00" data-end="15:00" data-break="0">בוקר <bdi class="ltr-inline">07:00–15:00</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="15:00" data-end="23:00" data-break="0">צהריים <bdi class="ltr-inline">15:00–23:00</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="23:00" data-end="07:00" data-break="0">לילה <bdi class="ltr-inline">23:00–07:00</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="07:00" data-end="19:00" data-break="0">12 ש׳ <bdi class="ltr-inline">07:00–19:00</bdi></button>
    `
    : `
      <button type="button" class="m3-chip" data-action="apply-template" data-start="08:00" data-end="17:06" data-break="30">בוקר <bdi class="ltr-inline">08:00–17:06</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="14:00" data-end="22:30" data-break="30">ערב <bdi class="ltr-inline">14:00–22:30</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="22:00" data-end="06:30" data-break="30">לילה <bdi class="ltr-inline">22:00–06:30</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="08:00" data-end="15:00" data-break="0">שישי <bdi class="ltr-inline">08:00–15:00</bdi></button>
    `;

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
          <span class="field-label">${isSecurity ? 'תבניות משמרות אבטחה' : 'תבניות מהירות'}</span>
          <div class="chip-row">
            ${templatesHtml}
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
            <label class="field-label">ספירה למענק עבודה מועדפת</label>
            <div class="m3-btn-group" role="group" aria-label="האם לספור משמרת זו למענק עבודה מועדפת">
              <button type="button" class="m3-btn-group-item ${shift.preferredWorkEligible !== false ? 'active' : ''}" data-action="shift-preferred-eligible" data-val="true">
                כן — ספור למועדפת
              </button>
              <button type="button" class="m3-btn-group-item ${shift.preferredWorkEligible === false ? 'active' : ''}" data-action="shift-preferred-eligible" data-val="false">
                לא — החרג מהמענק
              </button>
            </div>
            <span class="field-hint">החרג משמרת זו אם אינה באתר מוכר (למשל משמרת בקניון/משרד) או שאינה נספרת כימי עבודה.</span>
          </div>

          <div class="field-group">
            <label class="field-label" for="shift-note">הערה (אופציונלי)</label>
            <input id="shift-note" class="m3-input" type="text" placeholder="${isSecurity ? 'למשל: עמדת שער ראשי, סיור, מטווח, החלפה...' : 'למשל: משמרת צהריים, כוננות, החלפה...'}" value="${escapeHtml(shift.note || '')}" data-shift-field="note" />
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

  const warningsHtml =
    preview.warnings && preview.warnings.length > 0
      ? `<div class="shift-warnings-list">
          ${preview.warnings
            .map(
              (w) => `<div class="shift-warning-note"><span class="icon">${ICONS.warning}</span><span>${escapeHtml(w)}</span></div>`,
            )
            .join('')}
        </div>`
      : '';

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
    ${warningsHtml}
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
    state.tab === 'preferred'
      ? renderPreferredWorkView()
      : state.tab === 'settings'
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

    case 'shift-preferred-eligible':
      if (state.modal?.type === 'shift') {
        state.modal.shift.preferredWorkEligible = target.dataset.val !== 'false';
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

    case 'set-sector': {
      const nextSector = target.dataset.sector === 'general' ? 'general' : 'security';
      const preset = nextSector === 'security' ? SECURITY_SECTOR_PRESET : GENERAL_SECTOR_PRESET;
      await persistSettings(preset);
      showToast(
        nextSector === 'security'
          ? 'עברת למצב ענף השמירה והאבטחה (36ש׳ שבת, 7%/7.5%/8.33% פנסיה, קה"ש והבראה)'
          : 'עברת למצב עובד כללי במשק (חוקי העבודה הכלליים)',
      );
      break;
    }

    case 'sync-security-rates':
      await persistSettings({
        pensionEmployeePct: SECURITY_SECTOR_PRESET.pensionEmployeePct,
        pensionEmployerPct: SECURITY_SECTOR_PRESET.pensionEmployerPct,
        severancePct: SECURITY_SECTOR_PRESET.severancePct,
        enableKerenHishtalmut: true,
        khEmployeePct: SECURITY_SECTOR_PRESET.khEmployeePct,
        khEmployerPct: SECURITY_SECTOR_PRESET.khEmployerPct,
        breakPaid: true,
      });
      showToast('שיעורי הפנסיה, הפיצויים וקה"ש סונכרנו לצו ההרחבה בענף האבטחה');
      break;

    case 'setting-set': {
      const key = target.dataset.key;
      const val = target.dataset.type === 'number' ? Number(target.dataset.val) : target.dataset.val;
      const patch = { [key]: val };
      if (key === 'workweekType') {
        if (val === '5_days_40h') {
          patch.monthlyHoursDivisor = ISRAEL_LABOR_LAW_2026.PUBLIC_MONTHLY_HOURS;
        } else if (Math.abs(Number(state.settings.monthlyHoursDivisor) - ISRAEL_LABOR_LAW_2026.PUBLIC_MONTHLY_HOURS) < 0.1) {
          patch.monthlyHoursDivisor = ISRAEL_LABOR_LAW_2026.FULL_TIME_MONTHLY_HOURS;
        }
      }
      await persistSettings(patch);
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
      const currentVal = Boolean(normalizeSettings(state.settings)[key]);
      await persistSettings({ [key]: !currentVal });
      break;
    }

    case 'set-min-wage-hourly': {
      const minW = getMinimumWageForSettings(state.settings, getViewReferenceYmd());
      await persistSettings({ hourlyRate: minW.hourly });
      showToast(`עודכן ל${minW.label} (${minW.hourly.toFixed(2)} ₪ לשעה)`);
      break;
    }

    case 'set-min-wage-monthly': {
      const minW = getMinimumWageForSettings(state.settings, getViewReferenceYmd());
      await persistSettings({ monthlySalary: minW.monthly, monthlyHoursDivisor: 182 });
      showToast(`עודכן ל${minW.label} (${minW.monthly.toLocaleString('he-IL')} ₪ לחודש)`);
      break;
    }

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
    const isNum =
      e.target.type === 'number' ||
      settingKey === 'monthlyHoursDivisor' ||
      settingKey === 'securitySeniorityYears' ||
      settingKey === 'holidayEveHours' ||
      settingKey === 'preferredMiluimDays' ||
      settingKey === 'preferredUnemploymentDays' ||
      settingKey === 'preferredPriorDays' ||
      settingKey === 'preferredPriorMonths';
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
    const isNum =
      e.target.type === 'number' ||
      settingKey === 'monthlyHoursDivisor' ||
      settingKey === 'securitySeniorityYears' ||
      settingKey === 'holidayEveHours' ||
      settingKey === 'preferredMiluimDays' ||
      settingKey === 'preferredUnemploymentDays' ||
      settingKey === 'preferredPriorDays' ||
      settingKey === 'preferredPriorMonths';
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
