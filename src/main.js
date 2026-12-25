import './styles/m3-expressive.css';
import {
  DEFAULT_SETTINGS,
  GENERAL_SECTOR_PRESET,
  HEBREW_DAYS_FULL,
  HEBREW_DAYS_SHORT,
  HEBREW_MONTHS,
  ISRAEL_LABOR_LAW_2026,
  SECURITY_CONTRACT_PRESET,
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
import { getIsraeliHolidayInfo } from './lib/israeliHolidays.js';
import {
  ISRAEL_CITIES,
  getEffectiveShabbatTimesForDate,
  getUpcomingShabbatPreview,
} from './lib/israeliZmanim.js';
import { ISRAEL_TAX_2026 } from './lib/israeliNetSalary.js';
import { calculatePreferredWorkProgress } from './lib/preferredWorkGrant.js';
import { ICONS, M3_SHAPES } from './lib/icons.js';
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
  tab: 'dashboard', // 'dashboard' | 'preferred' | 'settings' | 'law'
  heroMode: 'gross', // 'gross' | 'net'
  analyticsTab: 'payslip', // 'payslip' | 'tiers' | 'weeks'
  lawSubTab: null, // 'security' | 'holidays' | 'general'
  showAllInsights: false,
  viewYear: now.getFullYear(),
  viewMonth: now.getMonth() + 1, // 1..12
  holidayGuideYear: now.getFullYear(),
  filter: 'all', // 'all' | 'overtime' | 'night' | 'rest'
  settings: { ...DEFAULT_SETTINGS },
  shifts: [],
  user: null,
  firebaseReady: false,
  firebaseSource: 'none',
  authLoading: false,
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

// Lazy-loaded tab view modules (downloaded only when opened)
const lazyViews = {
  preferred: null,
  law: null,
};

function ensureLazyTab(tab) {
  if (tab === 'preferred' && !lazyViews.preferred) {
    import('./views/preferredWorkView.js').then((mod) => {
      lazyViews.preferred = mod.renderPreferredWorkView;
      if (state.tab === 'preferred') render();
    });
  } else if (tab === 'law' && !lazyViews.law) {
    import('./views/lawGuideView.js').then((mod) => {
      lazyViews.law = mod.renderLawGuideView;
      if (state.tab === 'law') render();
    });
  }
}

// Lightweight memoization caches so UI toggles never recompute shifts unnecessarily
let payrollMemo = null;
let preferredMemo = null;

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

function safeHttpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

function csvSafeCell(val) {
  const raw = String(val ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(raw.trimStart()) ? `'${raw}` : raw;
  return `"${neutralized.replaceAll('"', '""')}"`;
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
  if (
    payrollMemo &&
    payrollMemo.shifts === state.shifts &&
    payrollMemo.settings === state.settings &&
    payrollMemo.viewYear === state.viewYear &&
    payrollMemo.viewMonth === state.viewMonth
  ) {
    return payrollMemo.value;
  }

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

  const value = {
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

  payrollMemo = {
    shifts: state.shifts,
    settings: state.settings,
    viewYear: state.viewYear,
    viewMonth: state.viewMonth,
    value,
  };
  return value;
}

function getPreferredWorkSummary() {
  const d = new Date();
  const todayYmd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (
    preferredMemo &&
    preferredMemo.shifts === state.shifts &&
    preferredMemo.settings === state.settings &&
    preferredMemo.todayYmd === todayYmd
  ) {
    return preferredMemo.value;
  }
  const value = calculatePreferredWorkProgress({
    shifts: state.shifts,
    settings: normalizeSettings(state.settings),
    todayYmd,
  });
  preferredMemo = { shifts: state.shifts, settings: state.settings, todayYmd, value };
  return value;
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
    usedCompanyShuttle:
      shiftObj.usedCompanyShuttle === true
        ? true
        : shiftObj.usedCompanyShuttle === false
          ? false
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
    if (idx >= 0) {
      const next = [...state.shifts];
      next[idx] = shift;
      state.shifts = next;
    } else {
      state.shifts = [...state.shifts, shift];
    }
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
  const { createSampleShiftsForMonth } = await import('./lib/sampleData.js');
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
    const added = samples.filter((s) => !existingIds.has(s.id));
    state.shifts = [...state.shifts, ...added];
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
    state.authLoading = false;
    state.cloudSynced = false;
    loadLocalState();
    render();
    return;
  }

  // Paint the UI shell immediately (0ms wait) while Firebase Auth loads in background
  state.authLoading = true;
  render();

  unsubAuth = subscribeAuth((user) => {
    state.authLoading = false;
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
      csvSafeCell(s.date),
      csvSafeCell(HEBREW_DAYS_FULL[s.dateInfo.dayOfWeek]),
      csvSafeCell(s.startTime),
      csvSafeCell(s.endTime),
      s.unpaidBreakMin,
      (s.netMinutes / 60).toFixed(2),
      s.baseHourlyRate.toFixed(2),
      (s.buckets.regular100.minutes / 60).toFixed(2),
      (s.buckets.ot125.minutes / 60).toFixed(2),
      (s.buckets.ot150.minutes / 60).toFixed(2),
      (s.buckets.rest150.minutes / 60).toFixed(2),
      (s.buckets.rest175.minutes / 60).toFixed(2),
      (s.buckets.rest200.minutes / 60).toFixed(2),
      csvSafeCell((s.detectedHolidayNames || []).join(' / ')),
      s.totalPay.toFixed(2),
      csvSafeCell(s.note || ''),
    ]);
  }

  rows.push([]);
  rows.push([csvSafeCell(`סיכום חודשי (${state.viewYear})`), csvSafeCell(`${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}`)]);
  rows.push(['ענף תעסוקה', csvSafeCell(isSecurity ? `ענף השמירה והאבטחה (${payroll.activeMinWage.roleName})` : 'עובד כללי במשק')]);
  rows.push(['שכר בסיס שעתי', payroll.baseHourlyRate.toFixed(2)]);
  rows.push(['סה"כ שכר עבודה', payroll.totals.workPay.toFixed(2)]);
  if (payroll.totals.globalOvertimePay > 0) {
    rows.push(['גמול שעות נוספות גלובליות', payroll.totals.globalOvertimePay.toFixed(2)]);
  }
  const travelRowLabel =
    payroll.totals.shuttleDaysCount > 0
      ? `דמי נסיעות (${payroll.totals.travelDaysWorked} ימי נסיעות · ${payroll.totals.shuttleDaysCount} בהסעה)`
      : 'דמי נסיעות';
  rows.push([travelRowLabel, payroll.totals.travelPay.toFixed(2)]);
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
          usedCompanyShuttle:
            existing.usedCompanyShuttle === true
              ? true
              : existing.usedCompanyShuttle === false
                ? false
                : null,
          preferredWorkEligible: existing.preferredWorkEligible !== false,
        }
      : {
          id: null,
          date: todayStr,
          startTime: isSecurity ? '07:00' : '08:00',
          endTime: isSecurity ? '16:00' : '17:06',
          breakMinutes: isSecurity ? Number(s.defaultBreakMinutes || 0) : Number(s.defaultBreakMinutes || 30),
          breakPaid: Boolean(s.breakPaid),
          dayType: 'regular',
          useCustomRate: false,
          customHourlyRate: '',
          usedCompanyShuttle: null,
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
      title: 'שכר+',
      sub: isSecurity
        ? 'ענף השמירה והאבטחה (2026–2027) · ברוטו, נטו ו-9 חגים'
        : 'מעקב שעות, ברוטו ונטו לפי חוקי העבודה בישראל (2026–2027)',
    },
    preferred: {
      title: 'מענק עבודה מועדפת (2026)',
      sub: '150 ימים ו-6 חודשים מלאים · עד 11,461 ₪',
    },
    settings: {
      title: 'הגדרות',
      sub: 'ענף, שכר בסיס, מסים, פנסיה ועיצוב',
    },
    law: {
      title: 'חוקי עבודה ומסים (2026–2027)',
      sub: 'טבלאות שכר באבטחה, לוח 9 חגים ומדרגות מס',
    },
  };
  const info = titles[state.tab] || titles.dashboard;

  let authChipHtml;
  if (state.authLoading) {
    authChipHtml = `
      <button class="auth-chip" data-action="open-auth" id="btn-auth-status" disabled>
        <span class="auth-avatar"><span class="icon">${ICONS.firebase}</span></span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">מתחבר...</span>
          <span class="auth-chip-status"><span class="status-dot local"></span>בודק סנכרון ענן</span>
        </span>
      </button>
    `;
  } else if (state.user) {
    const displayName = state.user.displayName || state.user.email?.split('@')[0] || 'משתמש מחובר';
    const initial = displayName.charAt(0).toUpperCase();
    const safePhoto = safeHttpsUrl(state.user.photoURL);
    authChipHtml = `
      <button class="auth-chip" data-action="open-auth" data-mode="account" id="btn-auth-status">
        <span class="auth-avatar">
          ${safePhoto ? `<img src="${escapeHtml(safePhoto)}" alt="" referrerpolicy="no-referrer" />` : escapeHtml(initial)}
        </span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">${escapeHtml(displayName)}</span>
          <span class="auth-chip-status"><span class="status-dot online"></span>${state.cloudSynced ? 'מסונכרן לענן' : 'מסנכרן...'}</span>
        </span>
      </button>
    `;
  } else {
    authChipHtml = `
      <button class="auth-chip" data-action="open-auth" id="btn-auth-status">
        <span class="auth-avatar"><span class="icon">${ICONS.firebase}</span></span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">${state.firebaseReady ? 'התחבר עם Google' : 'חבר Firebase'}</span>
          <span class="auth-chip-status"><span class="status-dot local"></span>מצב מקומי</span>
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
        <button class="icon-btn icon-btn-tonal" data-action="cycle-palette" title="החלף פלטת צבעים" aria-label="החלף פלטת צבעים">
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

function renderPreferredMiniStrip(pw) {
  return `
    <button type="button" class="pw-mini-strip" data-action="set-tab" data-tab="preferred" id="pw-dashboard-card" aria-label="פתח מד התקדמות למענק עבודה מועדפת">
      <div class="pw-mini-strip-left">
        <span class="pw-mini-strip-icon"><span class="icon">${ICONS.award}</span></span>
        <div class="pw-mini-strip-meta tabular">
          <strong>מענק עבודה מועדפת</strong>
          <span>${pw.totalCreditedDays}/${pw.targetDays} ימים · ${pw.totalFullMonths.toFixed(1)}/${pw.targetMonths} ח׳ · ${formatCurrencyILS(pw.estimatedFullGrant)}</span>
        </div>
      </div>
      <div class="pw-mini-strip-right">
        <div class="pw-bar-track" aria-hidden="true">
          <div class="pw-bar-fill" style="width:${pw.overallProgressPct}%"></div>
        </div>
        <span class="pw-mini-strip-pct tabular">${Math.round(pw.overallProgressPct)}%</span>
      </div>
    </button>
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
  const isSyncingCloud = state.authLoading || (Boolean(state.user) && !state.cloudSynced);

  // Prioritize warnings and cap visible banners to 2 unless expanded
  const sortedInsights = [...payroll.insights].sort((a, bItem) =>
    a.severity === 'warning' && bItem.severity !== 'warning' ? -1 : bItem.severity === 'warning' && a.severity !== 'warning' ? 1 : 0,
  );
  const visibleInsights = state.showAllInsights ? sortedInsights : sortedInsights.slice(0, 2);
  const hiddenInsightsCount = sortedInsights.length - visibleInsights.length;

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
            <button class="wage-pill tabular" data-action="set-tab" data-tab="settings" title="ערוך ענף ושכר בסיס">
              <span>${payroll.baseHourlyRate.toFixed(2)} ₪/ש׳${isSecurity ? ' · אבטחה' : ''}</span>
              <span class="icon" style="width:15px;height:15px">${ICONS.edit}</span>
            </button>
          </div>
        </div>

        <div class="hero-salary-block">
          <div class="hero-eyebrow">
            ${isNetView ? 'שכר נטו משוער בבנק (אחרי מס, ביטוח לאומי ופנסיה)' : 'שכר ברוטו משוער לחודש'}
          </div>
          <div class="hero-amount tabular" id="hero-total-pay">${formatCurrencyILS(isNetView ? net.netSalary : t.grandTotalPay)}</div>
          <div class="hero-subline tabular">
            ${
              isNetView
                ? `<span>ברוטו: <strong>${formatCurrencyILS(t.grandTotalPay)}</strong></span>
                   <span>ניכויים: ${formatCurrencyILS(net.totalDeductions)} (${net.effectiveDeductionPct}%)</span>`
                : `<span>נטו בבנק: <strong>${formatCurrencyILS(net.netSalary)}</strong></span>
                   <span>עבודה: ${formatCurrencyILS(t.workPay)}</span>
                   ${t.globalOvertimePay > 0 ? `<span>ש"נ גלובלי: ${formatCurrencyILS(t.globalOvertimePay)}</span>` : ''}
                   ${
                     t.travelPay > 0
                       ? `<span>נסיעות: ${formatCurrencyILS(t.travelPay)}${t.shuttleDaysCount > 0 ? ` (${t.travelDaysWorked} ימ׳)` : ''}</span>`
                       : t.shuttleDaysCount > 0
                         ? `<span>הסעת חברה (${t.shuttleDaysCount} ימ׳ · 0 ₪ נסיעות)</span>`
                         : ''
                   }
                   ${t.havraaPay > 0 ? `<span>הבראה: ${formatCurrencyILS(t.havraaPay)}</span>` : ''}`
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
          ${
            tierSegments.length
              ? `<div class="tier-legend tabular">
                  ${tierSegments
                    .map(
                      (seg) => `
                    <span class="legend-item">
                      <span class="legend-swatch" style="background:${seg.color}"></span>
                      <span>${seg.label} (${formatMinutesToHM(seg.min)})</span>
                    </span>`,
                    )
                    .join('')}
                </div>`
              : ''
          }
        </div>
      </div>

      <!-- Right Column: Live Clock-In + 4 Compact KPIs -->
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
            <span class="kpi-label">שעות נטו</span>
            <span class="kpi-value tabular">${formatMinutesToHM(t.totalNetMinutes)}</span>
            <span class="kpi-meta tabular">${t.fullTimeProgressPct}% מתקן ${ww.monthlyHours}ש׳ · ${t.shiftCount} משמ׳</span>
          </div>
          <div class="kpi-card tone-secondary">
            <span class="kpi-label">שעות נוספות</span>
            <span class="kpi-value tabular">${formatMinutesToHM(t.totalOtMinutes)}</span>
            <span class="kpi-meta tabular">${formatCurrencyILS(b.ot125.pay + b.ot150.pay + b.rest175.pay + b.rest200.pay)}</span>
          </div>
          <div class="kpi-card tone-tertiary">
            <span class="kpi-label">${isSecurity && s.securityWeekend36h !== false ? 'שבת 36ש׳ וחג' : 'שבת וחג'}</span>
            <span class="kpi-value tabular">${formatMinutesToHM(t.totalRestMinutes)}</span>
            <span class="kpi-meta tabular">${formatCurrencyILS(b.rest150.pay + b.rest175.pay + b.rest200.pay)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">נטו משוער</span>
            <span class="kpi-value tabular" style="color:var(--md-primary)">${formatCurrencyILS(net.netSalary)}</span>
            <span class="kpi-meta tabular">ניכויים ${net.effectiveDeductionPct}% · מדרגה ${Math.round(net.marginalTaxRate * 100)}%</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Ultra-Compact 1-Line Preferred Work Strip -->
    ${s.preferredWorkEnabled !== false ? renderPreferredMiniStrip(getPreferredWorkSummary()) : ''}

    <!-- Capped Legal Compliance Insights -->
    ${
      visibleInsights.length > 0
        ? `
      <section class="insights-stack" aria-label="התראות זכויות עבודה">
        ${visibleInsights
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
        ${
          hiddenInsightsCount > 0 || (state.showAllInsights && sortedInsights.length > 2)
            ? `<button type="button" class="m3-chip insights-more-btn" data-action="toggle-insights">
                 ${state.showAllInsights ? 'הסתר התראות נוספות' : `הצג עוד ${hiddenInsightsCount} התראות`}
               </button>`
            : ''
        }
      </section>`
        : ''
    }

    <!-- Shifts List (Front and Center!) -->
    <section aria-label="רשימת משמרות">
      <div class="shifts-header">
        <div>
          <h2>יומן משמרות · ${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}</h2>
        </div>

        <div class="shifts-toolbar">
          <div class="chip-row" role="group" aria-label="סינון משמרות">
            ${[
              { id: 'all', label: `הכל (${payroll.shifts.length})` },
              { id: 'overtime', label: 'נוספות' },
              { id: 'night', label: 'לילה' },
              { id: 'rest', label: 'שבת/חג' },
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
            const sampleCount = state.shifts.filter((sh) => String(sh.id || '').startsWith('sample-')).length;
            return sampleCount > 0
              ? `<button class="m3-btn m3-btn-danger m3-btn-sm" data-action="delete-sample-shifts" title="מחק משמרות דוגמה">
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
        isSyncingCloud && filteredShifts.length === 0
          ? `<div class="lazy-loading-box"><span class="icon">${ICONS.firebase}</span><span>מסנכרן משמרות מהענן...</span></div>`
          : filteredShifts.length === 0
            ? renderEmptyShiftsState(payroll.shifts.length > 0)
            : `<div class="shifts-list">
                ${filteredShifts.map(renderShiftCard).join('')}
              </div>`
      }
    </section>

    <!-- Single Unified Analytics Card (Payslip / Rate Tiers / Weekly Cap) -->
    ${renderUnifiedAnalyticsCard(payroll)}
  `;
}

function renderUnifiedAnalyticsCard(payroll) {
  const s = payroll.settings;
  const isSecurity = s.employmentSector === 'security';
  const ww = payroll.workweekConfig;
  const t = payroll.totals;
  const b = t.buckets;
  const net = payroll.netEstimate;
  const tab = state.analyticsTab || 'payslip';

  let bodyHtml = '';

  if (tab === 'payslip') {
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

    bodyHtml = `
      <div class="payslip-grid" id="net-payslip-card">
        <div class="payslip-summary-box tabular">
          <div>
            <div class="kpi-label">שכר נטו משוער לחשבון הבנק${isSecurity ? ` · תשלום עד ה-${escapeHtml(s.salaryPayDay || 9)} לחודש` : ''}</div>
            <div class="payslip-net-amount" id="payslip-net-amount">${formatCurrencyILS(net.netSalary)}</div>
            <div class="payslip-deduction-meta" style="margin-top:4px">
              מתוך ברוטו <strong>${formatCurrencyILS(net.grossTotal)}</strong> · ניכויים: ${formatCurrencyILS(net.totalDeductions)} (${net.effectiveDeductionPct}%)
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
                  <span>הפרשות מעסיק (${employerParts.join(' · ')}):</span>
                  <span><bdi class="ltr-inline">+${formatCurrencyILS(net.totalEmployerBenefits)}</bdi></span>
                </div>`
              : ''
          }
        </div>

        <div class="bucket-list tabular">
          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">מס הכנסה (מדרגה ${Math.round(net.marginalTaxRate * 100)}%)</div>
              <div class="payslip-deduction-meta">
                ${escapeHtml(s.creditPoints)} נק׳ זיכוי (<bdi class="ltr-inline">-${formatCurrencyILS(net.creditPointsValue)}</bdi>)${
                  net.pensionTaxCredit45a > 0 ? ` · פנסיה 45א (<bdi class="ltr-inline">-${formatCurrencyILS(net.pensionTaxCredit45a)}</bdi>)` : ''
                }
              </div>
            </div>
            <strong style="color:${net.incomeTax > 0 ? 'var(--md-tier-rest)' : 'var(--md-primary)'}">
              ${net.incomeTax > 0 ? `<bdi class="ltr-inline">-${formatCurrencyILS(net.incomeTax)}</bdi>` : formatCurrencyILS(0)}
            </strong>
          </div>

          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">ביטוח לאומי ובריאות</div>
              <div class="payslip-deduction-meta">ביטוח לאומי ${formatCurrencyILS(net.nationalInsurance)} · בריאות ${formatCurrencyILS(net.healthTax)}</div>
            </div>
            <strong><bdi class="ltr-inline">-${formatCurrencyILS(net.btlTotal)}</bdi></strong>
          </div>

          <div class="payslip-deduction-row" style="${!s.enablePension ? 'opacity:0.55' : ''}">
            <div>
              <div style="font-weight:700">פנסיה (${s.enablePension ? `${escapeHtml(s.pensionEmployeePct)}%` : 'כבוי'})</div>
              <div class="payslip-deduction-meta">שכר קובע: ${formatCurrencyILS(net.pensionBase)}</div>
            </div>
            <strong>${net.pensionEmployee > 0 ? `<bdi class="ltr-inline">-${formatCurrencyILS(net.pensionEmployee)}</bdi>` : formatCurrencyILS(0)}</strong>
          </div>

          ${
            s.enableKerenHishtalmut
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">קרן השתלמות (${escapeHtml(s.khEmployeePct)}% עובד)</div>
                    <div class="payslip-deduction-meta">בסיס ${formatCurrencyILS(net.khBase)} · מעסיק <bdi class="ltr-inline">+${formatCurrencyILS(net.employerKH)}</bdi>${
                      net.khTaxableBenefit > 0 ? ` · זקיפת שווי ${formatCurrencyILS(net.khTaxableBenefit)}` : ''
                    }</div>
                  </div>
                  <strong><bdi class="ltr-inline">-${formatCurrencyILS(net.khEmployee)}</bdi></strong>
                </div>`
              : ''
          }
        </div>
      </div>
    `;
  } else if (tab === 'tiers') {
    bodyHtml = `
      <div class="bucket-list tabular">
        ${renderBucketRow('שעות רגילות (100%)', b.regular100, 'var(--md-tier-100)')}
        ${renderBucketRow('נוספות שעתיים ראשונות (125%)', b.ot125, 'var(--md-tier-125)')}
        ${renderBucketRow('נוספות מהשעה ה-3 (150%)', b.ot150, 'var(--md-tier-150)')}
        ${renderBucketRow(isSecurity && s.securityWeekend36h !== false ? 'שבת אבטחה 36ש׳ / חג (150%)' : 'מנוחה שבועית / חג (150%)', b.rest150, 'var(--md-tier-rest)')}
        ${renderBucketRow('נוספות שבת/חג — 2 ראשונות (175%)', b.rest175, 'var(--md-tier-rest-ot)')}
        ${renderBucketRow('נוספות שבת/חג — מהשעה ה-3 (200%)', b.rest200, 'var(--md-tier-rest-ot)')}
      </div>
    `;
  } else {
    bodyHtml =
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
                    <span>שבוע <bdi class="ltr-inline">${formatShortHebDate(w.weekKey)} – ${formatShortHebDate(w.weekEndYMD)}</bdi>${
                      isSecurity && Number(s.minWeeklyShifts || 0) > 0 ? ` · ${w.shiftCount}/${Number(s.minWeeklyShifts)} משמ׳` : ''
                    }</span>
                    <span>${formatMinutesToHM(w.totalMinutes)} ש׳ ${w.totalOtMinutes > 0 ? `(${formatMinutesToHM(w.totalOtMinutes)} נוספות)` : ''} · ${formatCurrencyILS(w.totalPay)}</span>
                  </div>
                  <div class="week-bar-track">
                    <div class="week-bar-reg" style="width:${regPct.toFixed(1)}%"></div>
                    ${otPct > 0 ? `<div class="week-bar-ot" style="width:${otPct.toFixed(1)}%"></div>` : ''}
                    <div class="week-cap-line" style="right:${capLeftPct.toFixed(1)}%" title="תקן ${ww.weeklyCapHours} שעות שבועיות"></div>
                  </div>
                </div>`;
              })
              .join('')}
          </div>`;
  }

  return `
    <section class="analytics-panel" aria-label="פירוט שכר ותלוש">
      <div class="analytics-panel-head">
        <h2>פירוט שכר ותלוש</h2>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
          <div class="m3-btn-group" role="tablist" aria-label="סוג פירוט שכר">
            <button type="button" role="tab" aria-selected="${tab === 'payslip'}" class="m3-btn-group-item ${tab === 'payslip' ? 'active' : ''}" data-action="set-analytics-tab" data-subtab="payslip">תלוש נטו</button>
            <button type="button" role="tab" aria-selected="${tab === 'tiers'}" class="m3-btn-group-item ${tab === 'tiers' ? 'active' : ''}" data-action="set-analytics-tab" data-subtab="tiers">מדרגות (${t.totalNetHours.toFixed(1)}ש׳)</button>
            <button type="button" role="tab" aria-selected="${tab === 'weeks'}" class="m3-btn-group-item ${tab === 'weeks' ? 'active' : ''}" data-action="set-analytics-tab" data-subtab="weeks">תקן ${ww.weeklyCapHours}ש׳</button>
          </div>
          <button class="icon-btn" data-action="set-tab" data-tab="settings" title="התאם הגדרות שכר ומס" aria-label="הגדרות">
            <span class="icon">${ICONS.tune}</span>
          </button>
        </div>
      </div>

      ${bodyHtml}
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

  const warningsHtml =
    shift.warnings && shift.warnings.length > 0
      ? `<div class="shift-warnings-list">
          ${shift.warnings
            .map((w) => `<div class="shift-warning-note"><span class="icon">${ICONS.warning}</span><span>${escapeHtml(w)}</span></div>`)
            .join('')}
        </div>`
      : '';

  const isOptedOutPreferred = shift.preferredWorkEligible === false;
  const globalShuttle = Boolean(normalizeSettings(state.settings).useCompanyShuttle);
  const shuttleTag =
    shift.usedCompanyShuttle === true
      ? [{ label: 'הסעת חברה (0 ₪ נסיעות)', tone: 'neutral' }]
      : shift.usedCompanyShuttle === false && globalShuttle
        ? [{ label: 'הגעה עצמאית (נסיעות)', tone: 'neutral' }]
        : [];
  const displayTags = [
    ...(shift.tags || []),
    ...shuttleTag,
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

  const needsContractSync =
    isSecurity &&
    (s.workweekType !== '5_days_9h' ||
      Math.abs(Number(s.pensionEmployeePct) - 7.0) > 0.01 ||
      Math.abs(Number(s.pensionEmployerPct) - 7.5) > 0.01 ||
      Math.abs(Number(s.severancePct) - 8.33) > 0.05 ||
      !s.enableKerenHishtalmut ||
      (s.securityKhBaseMode || 'actual_base') !== 'actual_base' ||
      Boolean(s.khCapToExempt) !== false ||
      s.employmentStartDate !== '2026-12-27' ||
      Number(s.salaryPayDay || 9) !== 9 ||
      Number(s.minWeeklyShifts || 5) !== 5);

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
            <div class="card-subtitle">בחר בין צווי ההרחבה ותנאי הסכם האבטחה (ברירת מחדל) לבין חוקי העבודה הכלליים במשק</div>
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
              <span class="field-hint">משולם יחסית לשעות הרגילות (עד 182 ש׳) ונכלל בבסיס הפנסיה וקרן ההשתלמות (סעיף 36).</span>
            </div>
          </div>

          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-employment-start">תאריך תחילת עבודה בהסכם</label>
              <input id="input-employment-start" class="m3-input tabular" type="date" value="${escapeHtml(s.employmentStartDate || '')}" data-setting-input="employmentStartDate" />
              <span class="field-hint">פנסיה לאחר חודש (סעיף 18) וקה״ש לאחר חודשיים (סעיף 24) — רטרו מיום 1.</span>
            </div>

            <div class="field-group">
              <label class="field-label" for="input-min-weekly-shifts">יעד משמרות שבועי בהסכם (סעיף 26)</label>
              <input id="input-min-weekly-shifts" class="m3-input tabular" type="number" min="1" max="7" step="1" value="${Number(s.minWeeklyShifts || 5)}" data-setting-input="minWeeklyShifts" />
              <span class="field-hint">משמרת תקנית 9 שעות · תשלום שכר חודשי עד ה-${escapeHtml(s.salaryPayDay || 9)} לחודש (סעיף 15).</span>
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
            needsContractSync
              ? `
            <div class="security-sync-strip">
              <span>ההגדרות השמורות שונות מתנאי הסכם העבודה החתום (קה"ש על שכר יסוד+הבראה ללא תקרה · 7%/7.5%/8.33% פנסיה · תחילת עבודה 27.12.2026).</span>
              <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="apply-contract-preset" id="btn-apply-contract-preset">
                <span class="icon">${ICONS.shield}</span>
                <span>החל תנאי הסכם העבודה</span>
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
            <input id="input-hourly-rate" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" value="${escapeHtml(s.hourlyRate)}" data-setting-input="hourlyRate" />
          </div>`
            : `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-monthly-salary">שכר חודשי ברוטו (₪)</label>
              <input id="input-monthly-salary" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" value="${escapeHtml(s.monthlySalary)}" data-setting-input="monthlySalary" />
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

        <div class="m3-switch-row">
          <div>
            <div class="field-label">הגעה בהסעות החברה כברירת מחדל (סעיף 17)</div>
            <div class="field-hint">בהסעת חברה אין זכאות לדמי נסיעות או פנסיית נסיעות · ניתן לשנות נקודתית בכל משמרת</div>
          </div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.useCompanyShuttle ? 'true' : 'false'}" data-action="toggle-setting" data-key="useCompanyShuttle" aria-label="הגעה בהסעות החברה"></button>
        </div>

        <div class="field-row-2" style="${s.useCompanyShuttle ? 'opacity:0.65' : ''}">
          <div class="field-group">
            <label class="field-label" for="input-travel-daily">דמי נסיעות ליום עבודה (₪)</label>
            <input id="input-travel-daily" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" value="${escapeHtml(s.travelDaily)}" data-setting-input="travelDaily" />
            <span class="field-hint">${s.useCompanyShuttle ? 'מושהה כברירת מחדל (הסעת חברה פעילה)' : `תקרה יומית: 22.60 ₪ ליום${isSecurity ? ' · 5%+5% פנסיה' : ''}`}</span>
          </div>
          <div class="field-group">
            <label class="field-label" for="input-travel-cap">תקרת נסיעות חודשית (₪, 0 = ללא)</label>
            <input id="input-travel-cap" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" value="${escapeHtml(s.travelMonthlyCap)}" data-setting-input="travelMonthlyCap" />
            <span class="field-hint">למשל מחיר חופשי חודשי</span>
          </div>
        </div>

        <details class="m3-accordion" ${Number(s.globalOvertimePay || 0) > 0 ? 'open' : ''}>
          <summary>גמול שעות נוספות גלובליות (אופציונלי — סעיף 26)</summary>
          <div class="m3-accordion-body">
            <div class="field-group" style="margin-bottom:0">
              <label class="field-label" for="input-global-ot">גמול שעות נוספות גלובלי חודשי (₪ ברוטו, 0 = לפי שעות בפועל)</label>
              <input id="input-global-ot" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" value="${Number(s.globalOvertimePay || 0)}" data-setting-input="globalOvertimePay" />
              <span class="field-hint">רלוונטי רק אם סוכם בכתב על גמול ש"נ גלובלי (סעיף 26). מתווסף לברוטו ולפנסיה (7%/7.5%/6%) בחודשים עם משמרות.</span>
            </div>
          </div>
        </details>
      </section>

      <!-- Card 2: Workweek, Rest Day & Auto Holidays -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>שבוע עבודה, שבת וחגים</h2>
            <div class="card-subtitle">תקן שעות נוספות ועיר לזמני כניסה ויציאה</div>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label">מתכונת שבוע העבודה</label>
          <div class="m3-btn-group" role="group" style="flex-wrap:wrap">
            <button class="m3-btn-group-item ${s.workweekType === '5_days_9h' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days_9h">5 ימים · 9ש׳/יום (42ש׳)</button>
            <button class="m3-btn-group-item ${s.workweekType === '5_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days">5 ימים · 8.6/7.6ש׳</button>
            <button class="m3-btn-group-item ${s.workweekType === '5_days_40h' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days_40h">ציבורי · 40ש׳</button>
            <button class="m3-btn-group-item ${s.workweekType === '6_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="6_days">6 ימים · 42ש׳</button>
          </div>
          ${
            s.workweekType === '5_days_9h'
              ? `<span class="field-hint">במשמרת יום רגילה נוספות מהשעה ה-10 (מעל 9ש׳) + נוספות שבועיות מעל 42ש׳ · לילה, שישי וערב חג בתקן 7ש׳.</span>`
              : ''
          }
        </div>

        ${
          s.workweekType === '5_days'
            ? `
          <div class="field-group">
            <label class="field-label">היום המקוצר בשבוע (7.6 ש׳)</label>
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

        ${
          s.shabbatTimeMode !== 'manual'
            ? (() => {
                const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                const preview = getUpcomingShabbatPreview(todayYmd, s);
                return `
          <div class="field-group">
            <label class="field-label" for="select-israel-city">עיר בישראל (לזמני שבת ו-9 חגים)</label>
            <select id="select-israel-city" class="m3-select" data-setting-input="city">
              ${ISRAEL_CITIES.map(
                (c) =>
                  `<option value="${c.id}" ${(s.city || 'tel_aviv') === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
              ).join('')}
            </select>
            <span class="field-hint tabular">
              שבת קרובה (${formatShortHebDate(preview.fridayYmd)}): כניסה <strong><bdi class="ltr-inline">${preview.entryTime}</bdi></strong> · יציאה <strong><bdi class="ltr-inline">${preview.exitTime}</bdi></strong>${
                isSecurity && s.securityWeekend36h !== false ? ' · באבטחה חל חלון שבת קבוע 36ש׳ (16:00–04:00)' : ''
              }
            </span>
          </div>`;
              })()
            : `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-shabbat-start">כניסת שבת / חג</label>
              <input id="input-shabbat-start" class="m3-input tabular" type="time" value="${escapeHtml(s.shabbatStart)}" data-setting-input="shabbatStart" />
            </div>
            <div class="field-group">
              <label class="field-label" for="input-shabbat-end">צאת שבת / חג</label>
              <input id="input-shabbat-end" class="m3-input tabular" type="time" value="${escapeHtml(s.shabbatEnd)}" data-setting-input="shabbatEnd" />
            </div>
          </div>`
        }

        <details class="m3-accordion">
          <summary>הגדרות שבת וחגים מתקדמות</summary>
          <div class="m3-accordion-body">
            <div class="field-row-2">
              <div class="field-group">
                <label class="field-label">יום המנוחה השבועי</label>
                <div class="m3-btn-group" role="group">
                  <button class="m3-btn-group-item ${s.restDay === 'saturday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="saturday">שבת</button>
                  <button class="m3-btn-group-item ${s.restDay === 'friday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="friday">שישי</button>
                  <button class="m3-btn-group-item ${s.restDay === 'sunday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="sunday">ראשון</button>
                </div>
              </div>
              <div class="field-group">
                <label class="field-label" for="select-holiday-eve-hours">תקן ערב חג (5 ימים)</label>
                <select id="select-holiday-eve-hours" class="m3-select" data-setting-input="holidayEveHours" ${s.workweekType === '6_days' ? 'disabled' : ''}>
                  <option value="7" ${Number(s.holidayEveHours) !== 8 ? 'selected' : ''}>7 שעות (נפוץ)</option>
                  <option value="8" ${Number(s.holidayEveHours) === 8 ? 'selected' : ''}>8 שעות (תקרה)</option>
                </select>
              </div>
            </div>

            <div class="field-group">
              <label class="field-label">אופן קביעת זמני שבת וחג</label>
              <div class="m3-btn-group" role="group">
                <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode !== 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="auto" id="btn-shabbat-auto">אוטומטי לפי עיר</button>
                <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode === 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="manual" id="btn-shabbat-manual">שעה קבועה ידנית</button>
              </div>
            </div>

            <div class="m3-switch-row" style="margin-bottom:0">
              <div>
                <div class="field-label">זיהוי אוטומטי של 9 ימי החג הממלכתיים</div>
                <div class="field-hint">ראש השנה, כיפור, סוכות, פסח, עצמאות ושבועות</div>
              </div>
              <button class="m3-switch" role="switch" aria-checked="${s.autoDetectHolidays !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoDetectHolidays" aria-label="זיהוי אוטומטי של חגים"></button>
            </div>
          </div>
        </details>
      </section>

      <!-- Card 3: 2026-2027 Net Salary, Tax Credit Points, Pension & Keren Hishtalmut -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>מסים, פנסיה וקרן השתלמות</h2>
            <div class="card-subtitle">נקודת זיכוי 2026–2027: ${ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY} ₪/חודש</div>
          </div>
          <span class="tag-pill secondary tabular"><bdi class="ltr-inline">-${formatCurrencyILS(Number(s.creditPoints || 0) * ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY)}</bdi>/ח׳</span>
        </div>

        <div class="field-group">
          <label class="field-label" for="input-credit-points">נקודות זיכוי ממס הכנסה</label>
          <div class="chip-row" style="margin-bottom:6px">
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.25 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.25" data-type="number">גבר (2.25)</button>
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.75 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.75" data-type="number">אישה (2.75)</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="2">+2 משוחרר/ת</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="1">+1 תואר</button>
          </div>
          <input id="input-credit-points" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="25" value="${escapeHtml(s.creditPoints)}" data-setting-input="creditPoints" />
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">${isSecurity ? 'פנסיה מוגדלת באבטחה (7% עובד · 7.5% מעסיק)' : 'הפרשת חובה לפנסיה (6% עובד · 6.5% מעסיק)'}</div>
            <div class="field-hint">כולל זיכוי מס 35% לפי סעיף 45א</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.enablePension ? 'true' : 'false'}" data-action="toggle-setting" data-key="enablePension" aria-label="הפעל הפרשת פנסיה"></button>
        </div>

        <div class="m3-switch-row" style="margin-bottom:4px">
          <div>
            <div class="field-label">קרן השתלמות (${isSecurity ? 'חובה באבטחה · ' : ''}2.5% / 7.5%)</div>
            <div class="field-hint">${
              isSecurity && (s.securityKhBaseMode || 'actual_base') === 'actual_base'
                ? 'סעיף 24: על שכר יסוד בפועל + הבראה (רטרו אחרי חודשיים · זקיפת שווי מעל 15,712 ₪)'
                : 'תקרה פטורה ממס: 15,712 ₪/חודש'
            }</div>
          </div>
          <button class="m3-switch" role="switch" aria-checked="${s.enableKerenHishtalmut ? 'true' : 'false'}" data-action="toggle-setting" data-key="enableKerenHishtalmut" aria-label="קרן השתלמות"></button>
        </div>

        <details class="m3-accordion">
          <summary>אחוזי הפרשה ובסיס פנסיה / קה"ש</summary>
          <div class="m3-accordion-body">
            ${
              s.enablePension
                ? `<div class="field-row-2">
                     <div class="field-group">
                       <label class="field-label" for="input-pension-pct">אחוז עובד לפנסיה (%)</label>
                       <input id="input-pension-pct" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="7" value="${escapeHtml(s.pensionEmployeePct)}" data-setting-input="pensionEmployeePct" />
                     </div>
                     ${
                       isSecurity
                         ? `<div class="field-group">
                              <label class="field-label" for="select-security-kh-base">בסיס קה"ש (אבטחה)</label>
                              <select id="select-security-kh-base" class="m3-select" data-setting-input="securityKhBaseMode" ${!s.enableKerenHishtalmut ? 'disabled' : ''}>
                                <option value="actual_base" ${(s.securityKhBaseMode || 'actual_base') === 'actual_base' ? 'selected' : ''}>יסוד בפועל + הבראה (הסכם · סעיף 24)</option>
                                <option value="min_wage" ${s.securityKhBaseMode === 'min_wage' ? 'selected' : ''}>מינימום 35.40 ₪ + הבראה (צו 2022)</option>
                              </select>
                            </div>`
                         : `<div class="field-group">
                              <label class="field-label" for="select-pension-base">שכר קובע לפנסיה</label>
                              <select id="select-pension-base" class="m3-select" data-setting-input="pensionBaseMode">
                                <option value="regular_base" ${s.pensionBaseMode === 'regular_base' ? 'selected' : ''}>שעות רגילות בלבד (חוק)</option>
                                <option value="all_work" ${s.pensionBaseMode === 'all_work' ? 'selected' : ''}>כלל שכר עבודה</option>
                              </select>
                            </div>`
                     }
                   </div>`
                : ''
            }
            ${
              s.enableKerenHishtalmut
                ? `<div class="m3-switch-row" style="margin-bottom:0">
                     <div>
                       <div class="field-label">הגבל הפרשה לתקרה הפטורה (15,712 ₪)</div>
                       <div class="field-hint">מעבר לכך תיזקף הטבת מס (זקיפת שווי)</div>
                     </div>
                     <button class="m3-switch" role="switch" aria-checked="${s.khCapToExempt ? 'true' : 'false'}" data-action="toggle-setting" data-key="khCapToExempt" aria-label="הגבלת קה״ש לתקרה הפטורה"></button>
                   </div>`
                : ''
            }
          </div>
        </details>
      </section>

      <!-- Card 4: Appearance, Breaks & Cloud -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>עיצוב, הפסקות וסנכרון ענן</h2>
            <div class="card-subtitle">פלטת צבעים, מצב כהה וחיבור Firebase</div>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label">פלטת צבעים (Material 3 Expressive)</label>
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

        <div class="chip-row" style="margin-bottom:10px">
          <button class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-auth" data-mode="${state.firebaseSource === 'env' ? (state.user ? 'account' : 'login') : 'config'}">
            <span class="icon">${ICONS.firebase}</span>
            <span>${state.firebaseSource === 'env' ? (state.user ? 'חשבון Firebase' : 'התחבר עם Google') : 'הגדרת Firebase'}</span>
          </button>
          <button class="m3-btn m3-btn-outlined m3-btn-sm" data-action="toggle-theme">
            <span class="icon">${s.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
            <span>${s.colorScheme === 'dark' ? 'מצב בהיר' : 'מצב כהה'}</span>
          </button>
          <button class="m3-btn m3-btn-outlined m3-btn-sm" data-action="load-samples">טען דוגמה</button>
        </div>

        <details class="m3-accordion">
          <summary>הגדרות הפסקות, תוספת לילה וחוק 8 שעות</summary>
          <div class="m3-accordion-body">
            <div class="field-row-2">
              <div class="field-group">
                <label class="field-label" for="input-default-break">הפסקה כברירת מחדל (דק׳)</label>
                <input id="input-default-break" class="m3-input tabular" type="number" min="0" max="180" step="1" inputmode="numeric" value="${escapeHtml(s.defaultBreakMinutes)}" data-setting-input="defaultBreakMinutes" />
              </div>
              <div class="field-group">
                <label class="field-label" for="input-night-bonus">תוספת הסכמית ללילה (%)</label>
                <input id="input-night-bonus" class="m3-input tabular" type="number" min="0" max="100" step="any" inputmode="decimal" value="${escapeHtml(s.nightBonusPercent)}" data-setting-input="nightBonusPercent" />
              </div>
            </div>

            <div class="m3-switch-row">
              <div>
                <div class="field-label">הפסקה בתשלום כברירת מחדל</div>
                <div class="field-hint">${isSecurity ? 'מומלץ באבטחה כשאין אפשרות לעזוב עמדה' : 'כאשר המעסיק משלם על ההפסקה'}</div>
              </div>
              <button class="m3-switch" role="switch" aria-checked="${s.breakPaid ? 'true' : 'false'}" data-action="toggle-setting" data-key="breakPaid" aria-label="הפסקה בתשלום"></button>
            </div>

            <div class="m3-switch-row">
              <div>
                <div class="field-label">חוק 8 שעות מנוחה בין משמרות</div>
                <div class="field-hint">פחות מ-8ש׳ הפסקה מאוחד לשעות נוספות</div>
              </div>
              <button class="m3-switch" role="switch" aria-checked="${s.enforce8hRestRule ? 'true' : 'false'}" data-action="toggle-setting" data-key="enforce8hRestRule" aria-label="חוק 8 שעות מנוחה"></button>
            </div>

            <div class="m3-switch-row" style="margin-bottom:${!isSecurity ? '8px' : '0'}">
              <div>
                <div class="field-label">ניכוי הפסקה אוטומטי (30 דק׳) מעל 6 שעות</div>
                <div class="field-hint">${isSecurity ? 'מומלץ כבוי באבטחה' : 'כשלא הוזנה הפסקה ידנית'}</div>
              </div>
              <button class="m3-switch" role="switch" aria-checked="${s.autoBreakOver6h ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoBreakOver6h" aria-label="ניכוי הפסקה אוטומטי"></button>
            </div>

            ${
              !isSecurity
                ? `<div class="m3-switch-row" style="margin-bottom:0">
                     <div>
                       <div class="field-label">עבודת כפיים (התראת הפסקה מעל 6 ש׳)</div>
                       <div class="field-hint">שאינה כפיים: התראה מעל 9 ש׳ (5 ימים) או 8 ש׳ (6 ימים)</div>
                     </div>
                     <button class="m3-switch" role="switch" aria-checked="${s.isManualLabor ? 'true' : 'false'}" data-action="toggle-setting" data-key="isManualLabor" aria-label="עבודת כפיים"></button>
                   </div>`
                : ''
            }
          </div>
        </details>
      </section>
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
      <button type="button" class="m3-chip" data-action="apply-template" data-start="07:00" data-end="16:00" data-break="0">בוקר 9ש׳ <bdi class="ltr-inline">07:00–16:00</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="15:00" data-end="00:00" data-break="0">צהריים 9ש׳ <bdi class="ltr-inline">15:00–00:00</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="22:00" data-end="07:00" data-break="0">לילה 9ש׳ <bdi class="ltr-inline">22:00–07:00</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="07:00" data-end="15:00" data-break="0">8ש׳ <bdi class="ltr-inline">07:00–15:00</bdi></button>
      <button type="button" class="m3-chip" data-action="apply-template" data-start="07:00" data-end="19:00" data-break="0">12ש׳ <bdi class="ltr-inline">07:00–19:00</bdi></button>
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
          <span class="field-label">${isSecurity ? 'תבניות משמרות אבטחה (תקן 9 ש׳ בהסכם)' : 'תבניות מהירות'}</span>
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

          <div class="field-group">
            <label class="field-label" for="shift-note">הערה (אופציונלי)</label>
            <input id="shift-note" class="m3-input" type="text" placeholder="${isSecurity ? 'למשל: עמדת שער ראשי, סיור, מטווח, החלפה...' : 'למשל: משמרת צהריים, כוננות, החלפה...'}" value="${escapeHtml(shift.note || '')}" data-shift-field="note" />
          </div>

          ${(() => {
            const norm = normalizeSettings(state.settings);
            const shuttleMode =
              shift.usedCompanyShuttle === true
                ? 'true'
                : shift.usedCompanyShuttle === false
                  ? 'false'
                  : 'default';
            const hasShiftOverrides =
              Boolean(state.modal?.showAdvanced) ||
              Boolean(shift.useCustomRate) ||
              shuttleMode !== 'default' ||
              (shift.dayType && shift.dayType !== 'regular') ||
              shift.preferredWorkEligible === false ||
              Number(shift.breakMinutes || 0) !== Number(norm.defaultBreakMinutes || 0) ||
              Boolean(shift.breakPaid) !== Boolean(norm.breakPaid);
            return `
          <details class="m3-accordion" style="margin-bottom:14px" ${hasShiftOverrides ? 'open' : ''}>
            <summary>אפשרויות נוספות (הפסקה, שכר שונה, הסעה, סיווג יום ומועדפת)</summary>
            <div class="m3-accordion-body">
              <div class="field-row-2">
                <div class="field-group">
                  <label class="field-label" for="shift-break">הפסקה (דקות)</label>
                  <input id="shift-break" class="m3-input tabular" type="number" min="0" max="240" step="1" inputmode="numeric" value="${Number(shift.breakMinutes || 0)}" data-shift-field="breakMinutes" />
                </div>
                <div class="field-group">
                  <label class="field-label">סוג הפסקה</label>
                  <div class="m3-btn-group">
                    <button type="button" class="m3-btn-group-item ${!shift.breakPaid ? 'active' : ''}" data-action="shift-break-paid" data-val="false">לא בתשלום</button>
                    <button type="button" class="m3-btn-group-item ${shift.breakPaid ? 'active' : ''}" data-action="shift-break-paid" data-val="true">בתשלום</button>
                  </div>
                </div>
              </div>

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
                    <input id="shift-custom-rate" class="m3-input tabular" type="number" min="1" step="any" inputmode="decimal" required placeholder="הזן שכר שעתי בסיסי למשמרת (₪)" value="${escapeHtml(shift.customHourlyRate ?? '')}" data-shift-field="customHourlyRate" />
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
                  </div>`
                    : ''
                }
              </div>

              <div class="field-group">
                <label class="field-label">הגעה למשמרת (דמי נסיעות — סעיף 17)</label>
                <div class="m3-btn-group" style="width:100%;justify-content:space-between" role="group" aria-label="אופן הגעה למשמרת">
                  <button type="button" class="m3-btn-group-item ${shuttleMode === 'default' ? 'active' : ''}" style="flex:1;padding:0 6px;font-size:0.78rem" data-action="shift-company-shuttle" data-val="default">
                    ברירת מחדל (${norm.useCompanyShuttle ? 'הסעה' : 'נסיעות'})
                  </button>
                  <button type="button" class="m3-btn-group-item ${shuttleMode === 'true' ? 'active' : ''}" style="flex:1;padding:0 6px;font-size:0.78rem" data-action="shift-company-shuttle" data-val="true">
                    הסעת חברה (0 ₪)
                  </button>
                  <button type="button" class="m3-btn-group-item ${shuttleMode === 'false' ? 'active' : ''}" style="flex:1;padding:0 6px;font-size:0.78rem" data-action="shift-company-shuttle" data-val="false">
                    הגעה עצמאית
                  </button>
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">סיווג יום</label>
                <div class="m3-btn-group" style="width:100%;justify-content:space-between">
                  ${[
                    { id: 'regular', label: 'אוטומטי' },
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

              <div class="field-group" style="margin-bottom:0">
                <label class="field-label">ספירה למענק עבודה מועדפת</label>
                <div class="m3-btn-group" role="group" aria-label="האם לספור משמרת זו למענק עבודה מועדפת">
                  <button type="button" class="m3-btn-group-item ${shift.preferredWorkEligible !== false ? 'active' : ''}" data-action="shift-preferred-eligible" data-val="true">
                    כן — ספור למועדפת
                  </button>
                  <button type="button" class="m3-btn-group-item ${shift.preferredWorkEligible === false ? 'active' : ''}" data-action="shift-preferred-eligible" data-val="false">
                    לא — החרג מהמענק
                  </button>
                </div>
              </div>
            </div>
          </details>`;
          })()}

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
    const safePhoto = safeHttpsUrl(u.photoURL);
    return `
      <div class="modal-backdrop" data-action="close-modal-backdrop">
        <div class="modal-sheet" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>חשבון Firebase מחובר</h2>
            <button class="icon-btn" data-action="close-modal" aria-label="סגור"><span class="icon">${ICONS.close}</span></button>
          </div>

          <div style="display:flex;align-items:center;gap:14px;padding:16px;border-radius:20px;background:var(--md-surface-low);margin-bottom:16px">
            <span class="auth-avatar" style="width:48px;height:48px;font-size:1.2rem">
              ${safePhoto ? `<img src="${escapeHtml(safePhoto)}" alt="" referrerpolicy="no-referrer" />` : escapeHtml((u.displayName || u.email || 'U').charAt(0).toUpperCase())}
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
  let viewHtml;
  if (state.tab === 'preferred') {
    if (lazyViews.preferred) {
      viewHtml = lazyViews.preferred(getPreferredWorkSummary());
    } else {
      ensureLazyTab('preferred');
      viewHtml = `<div class="lazy-loading-box"><span class="icon">${ICONS.award}</span><span>טוען מד עבודה מועדפת...</span></div>`;
    }
  } else if (state.tab === 'settings') {
    viewHtml = renderSettingsView();
  } else if (state.tab === 'law') {
    if (lazyViews.law) {
      viewHtml = lazyViews.law({
        settings: state.settings,
        holidayGuideYear: state.holidayGuideYear,
        lawSubTab: state.lawSubTab,
        refYmd: getViewReferenceYmd(),
      });
    } else {
      ensureLazyTab('law');
      viewHtml = `<div class="lazy-loading-box"><span class="icon">${ICONS.gavel}</span><span>טוען מדריך חוקי עבודה...</span></div>`;
    }
  } else {
    viewHtml = renderDashboardView();
  }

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
      ensureLazyTab(state.tab);
      render();
      break;

    case 'set-analytics-tab':
      state.analyticsTab = target.dataset.subtab || 'payslip';
      render();
      break;

    case 'set-law-subtab':
      state.lawSubTab = target.dataset.subtab || 'security';
      render();
      break;

    case 'toggle-insights':
      state.showAllInsights = !state.showAllInsights;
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
        state.modal.showAdvanced = true;
        state.modal.shift.breakPaid = target.dataset.val === 'true';
        render();
      }
      break;

    case 'shift-day-type':
      if (state.modal?.type === 'shift') {
        state.modal.showAdvanced = true;
        state.modal.shift.dayType = target.dataset.val;
        render();
      }
      break;

    case 'shift-preferred-eligible':
      if (state.modal?.type === 'shift') {
        state.modal.showAdvanced = true;
        state.modal.shift.preferredWorkEligible = target.dataset.val !== 'false';
        render();
      }
      break;

    case 'shift-company-shuttle':
      if (state.modal?.type === 'shift') {
        state.modal.showAdvanced = true;
        const v = target.dataset.val;
        state.modal.shift.usedCompanyShuttle = v === 'true' ? true : v === 'false' ? false : null;
        render();
      }
      break;

    case 'shift-rate-mode':
      if (state.modal?.type === 'shift') {
        const isCustom = target.dataset.val === 'custom';
        state.modal.showAdvanced = true;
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
        state.modal.showAdvanced = true;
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

    case 'apply-contract-preset':
    case 'sync-security-rates':
      await persistSettings(SECURITY_CONTRACT_PRESET);
      showToast('תנאי הסכם העבודה הוחלו ונשמרו (קה"ש יסוד+הבראה, 7%/7.5%/8.33%, תחילה 27.12.2026)');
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
      settingKey === 'globalOvertimePay' ||
      settingKey === 'minWeeklyShifts' ||
      settingKey === 'salaryPayDay' ||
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
      settingKey === 'globalOvertimePay' ||
      settingKey === 'minWeeklyShifts' ||
      settingKey === 'salaryPayDay' ||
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
