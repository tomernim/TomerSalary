import './styles/m3-expressive.css';
import {
  DEFAULT_SETTINGS,
  ENTRY_TYPES,
  ENTRY_TYPE_MAP,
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
  clampSettingsPatch,
  formatCurrencyILS,
  formatMinutesToHM,
  formatShortHebDate,
  getDefaultLeaveDayHours,
  getEffectiveHourlyRate,
  getMinimumWageForSettings,
  getSecurityHavraaDays,
  getSecurityMinimumWage,
  normalizeSettings,
  parseDateYMD,
  previewSingleShift,
  sanitizeCustomTemplates,
  sanitizeShiftForStorage,
  summarizePayrollSubset,
} from './lib/israeliLaborLaw.js';
import {
  getIsraeliHolidayInfo,
  getLocalTodayYMD,
  isValidYMDString,
} from './lib/israeliHolidays.js';
import {
  ISRAEL_CITIES,
  getEffectiveShabbatTimesForDate,
  getUpcomingShabbatPreview,
} from './lib/israeliZmanim.js';
import { ISRAEL_TAX_2026 } from './lib/israeliNetSalary.js';
import { calculatePreferredWorkProgress } from './lib/preferredWorkGrant.js';
import { ICONS, M3_SHAPES } from './lib/icons.js';
import { renderCalendarGridView } from './views/calendarGridView.js';
import { getBuiltInShiftTemplates, renderBulkShiftModal } from './views/bulkShiftModal.js';
import {
  batchDeleteCloudShifts,
  batchUpsertCloudShifts,
  batchUpsertCloudTemplates,
  clearRuntimeConfig,
  deleteCloudShift,
  deleteCloudTemplate,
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
  upsertCloudTemplate,
} from './lib/firebaseService.js';

const CLOCK_STORAGE_KEY = 'sachar_live_clock_start_v1';
const AUDIT_STORAGE_KEY = 'sachar_payslip_audit_v1';
const THEME_CACHE_KEY = 'sachar_theme_cache_v1';

const PALETTES = [
  { id: 'mediterranean', name: 'ים-תיכון', colors: ['#006B5E', '#8CF5E1', '#B34B24'], themeLight: '#006B5E', themeDark: '#0D1514' },
  { id: 'citrus', name: 'הדרים', colors: ['#8A5100', '#FFDCBE', '#3F6743'], themeLight: '#8A5100', themeDark: '#17130E' },
  { id: 'ocean', name: 'אוקיינוס', colors: ['#1858A8', '#D6E3FF', '#B14A38'], themeLight: '#1858A8', themeDark: '#0E141D' },
  { id: 'pomegranate', name: 'רימון', colors: ['#9C2F4F', '#FFD9E1', '#37664E'], themeLight: '#9C2F4F', themeDark: '#1A1114' },
];

const NUMERIC_SETTING_KEYS = new Set([
  'hourlyRate',
  'monthlySalary',
  'monthlyHoursDivisor',
  'securitySeniorityYears',
  'holidayEveHours',
  'globalOvertimePay',
  'minWeeklyShifts',
  'salaryPayDay',
  'shortenedDay',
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
]);

function getTodayParts() {
  const ymd = getLocalTodayYMD();
  const [year, month, day] = ymd.split('-').map(Number);
  return { ymd, year, month, day };
}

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

function loadPayslipAuditStore() {
  try {
    const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePayslipAuditStore(obj) {
  try {
    localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // ignore quota errors
  }
}

const initToday = getTodayParts();

// Application State
const state = {
  tab: 'dashboard', // 'dashboard' | 'annual' | 'preferred' | 'settings' | 'law'
  heroMode: 'gross', // 'gross' | 'net'
  analyticsTab: 'payslip', // 'payslip' | 'tiers' | 'weeks'
  lawSubTab: null, // 'security' | 'holidays' | 'general'
  annualSubTab: 'summary', // 'summary' | 'audit'
  annualYear: initToday.year,
  auditYear: initToday.year,
  auditMonth: initToday.month,
  payslipAudit: loadPayslipAuditStore(),
  dashboardViewMode: 'list', // 'list' | 'calendar'
  shiftSearch: '',
  shiftSort: 'desc', // 'desc' (newest first) | 'asc' (oldest first)
  showAllInsights: false,
  viewYear: initToday.year,
  viewMonth: initToday.month, // 1..12
  holidayGuideYear: initToday.year,
  filter: 'all', // 'all' | 'overtime' | 'night' | 'rest' | 'leave'
  settings: { ...DEFAULT_SETTINGS },
  shifts: [],
  customTemplates: [],
  user: null,
  firebaseReady: false,
  firebaseSource: 'none',
  authLoading: false,
  cloudSynced: false,
  cloudFromCache: false,
  cloudError: '',
  pendingLocalImport: null, // array of unsynced local shifts when logged into cloud
  localImportDismissed: false,
  modal: null,
  authError: '',
  authMessage: '',
  authBusy: false,
  authDraftConfig: '',
  liveClockStart: loadLiveClockStart(),
  toast: null, // { message, actionLabel?, actionType? }
  undoDelete: null, // { shift, timerId }
  isSavingShift: false,
  openAccordions: new Set(),
  lastFocusedEl: null,
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  lazyError: {},
  lastRenderedTab: null,
};

let unsubAuth = null;
let unsubCloud = null;
let toastTimer = null;
let clockInterval = null;
let pendingSettingsPatch = {};
let settingsDebounceTimer = null;
let hasCheckedLocalMigrationForUid = null;

// Lazy-loaded tab view modules (downloaded only when opened)
const lazyViews = {
  preferred: null,
  law: null,
  annual: null,
};

const lazyInFlight = {
  preferred: false,
  law: false,
  annual: false,
};

const LAZY_TAB_LOADERS = {
  preferred: {
    load: () => import('./views/preferredWorkView.js').then((m) => m.renderPreferredWorkView),
    errorMsg: 'שגיאה בטעינת לשונית עבודה מועדפת. בדוק את חיבור האינטרנט ונסה שוב.',
  },
  law: {
    load: () => import('./views/lawGuideView.js').then((m) => m.renderLawGuideView),
    errorMsg: 'שגיאה בטעינת מדריך חוקי העבודה. בדוק את חיבור האינטרנט ונסה שוב.',
  },
  annual: {
    load: () => import('./views/annualAuditView.js').then((m) => m.renderAnnualAuditView),
    errorMsg: 'שגיאה בטעינת לשונית הסיכום השנתי ובדיקת התלוש. נסה שוב.',
  },
};

function ensureLazyTab(tab, forceRetry = false) {
  const spec = LAZY_TAB_LOADERS[tab];
  if (!spec || lazyViews[tab] || lazyInFlight[tab]) return;
  if (state.lazyError[tab] && !forceRetry) return;

  state.lazyError[tab] = '';
  lazyInFlight[tab] = true;
  spec
    .load()
    .then((renderFn) => {
      lazyViews[tab] = renderFn;
    })
    .catch((err) => {
      console.error(`Failed to load lazy tab "${tab}":`, err);
      state.lazyError[tab] = spec.errorMsg;
    })
    .finally(() => {
      lazyInFlight[tab] = false;
      if (state.tab === tab) render();
    });
}

// Lightweight memoization caches so UI toggles never recompute shifts unnecessarily
let payrollMemo = null;
let preferredMemo = null;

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

function announceLive(message) {
  let region = document.getElementById('sachar-live-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'sachar-live-region';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.appendChild(region);
  }
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

function showToast(message, options = {}) {
  const { duration = 3600, actionLabel = '', actionType = '' } = options;
  state.toast = { message, actionLabel, actionType };
  clearTimeout(toastTimer);
  renderToastOnly();
  announceLive(message);
  toastTimer = setTimeout(() => {
    state.toast = null;
    renderToastOnly();
  }, duration);
}

function renderToastOnly() {
  const existing = document.getElementById('sachar-toast');
  if (!state.toast) {
    if (existing) existing.remove();
    return;
  }
  const html = `
    <span class="icon">${ICONS.check}</span>
    <span class="snackbar-msg">${escapeHtml(state.toast.message)}</span>
    ${
      state.toast.actionLabel && state.toast.actionType
        ? `<button type="button" class="snackbar-action" data-action="${escapeHtml(state.toast.actionType)}">
             <span class="icon" style="width:16px;height:16px">${ICONS.undo}</span>
             <span>${escapeHtml(state.toast.actionLabel)}</span>
           </button>`
        : ''
    }
  `;
  if (existing) {
    existing.innerHTML = html;
    return;
  }
  const el = document.createElement('div');
  el.id = 'sachar-toast';
  el.className = 'snackbar';
  el.setAttribute('role', 'status');
  el.innerHTML = html;
  document.body.appendChild(el);
}

function applyThemeAttributes() {
  const palette = state.settings.themePalette || 'mediterranean';
  const theme = state.settings.colorScheme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-palette', palette);
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ themePalette: palette, colorScheme: theme }));
  } catch {
    // ignore storage quota errors
  }
  const meta = document.getElementById('themeColorMeta');
  if (meta) {
    const palObj = PALETTES.find((p) => p.id === palette) || PALETTES[0];
    meta.setAttribute('content', theme === 'dark' ? palObj.themeDark : palObj.themeLight);
  }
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
    leaveSummary: summary.leaveSummary,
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
  const todayYmd = getLocalTodayYMD();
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
  let list = [...calculatedShifts].sort((a, b) =>
    state.shiftSort === 'asc' ? a.startAbs - b.startAbs : b.startAbs - a.startAbs,
  );

  if (state.filter === 'overtime') list = list.filter((s) => s.otMinutes > 0);
  else if (state.filter === 'night') list = list.filter((s) => s.isNightShift);
  else if (state.filter === 'rest') {
    list = list.filter(
      (s) =>
        s.restMinutesCount > 0 ||
        s.statutoryHolidayMinutesCount > 0 ||
        s.dayType === 'holiday' ||
        s.dayType === 'shabbat',
    );
  } else if (state.filter === 'leave') {
    list = list.filter((s) => (s.entryType || 'work') !== 'work');
  }

  const q = String(state.shiftSearch || '').trim().toLowerCase();
  if (q) {
    list = list.filter((s) => {
      const hay = [
        s.date,
        formatShortHebDate(s.date),
        HEBREW_DAYS_FULL[s.dateInfo?.dayOfWeek ?? 0],
        s.note || '',
        s.startTime || '',
        s.endTime || '',
        ENTRY_TYPE_MAP[s.entryType || 'work']?.label || '',
        ...(s.detectedHolidayNames || []),
        ...(s.tags || []).map((t) => t.label),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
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
   Persistence Operations (Debounced Settings, Offline-Safe Shifts, Undo Delete)
   ========================================================================== */

function flushPendingSettingsWrite() {
  clearTimeout(settingsDebounceTimer);
  settingsDebounceTimer = null;
  const patchKeys = Object.keys(pendingSettingsPatch);
  if (patchKeys.length === 0) return;
  const patch = clampSettingsPatch(pendingSettingsPatch);
  pendingSettingsPatch = {};

  if (state.user) {
    saveCloudSettings(state.user.uid, patch).catch((err) => {
      showToast(translateFirebaseError(err));
    });
  } else {
    const ok = localStore.saveSettings(state.settings);
    if (!ok) showToast('אזהרה: לא ניתן לשמור הגדרות בזיכרון המקומי של הדפדפן.');
  }
}

function queueSettingInputChange(key, value) {
  const clampedPatch = clampSettingsPatch({ [key]: value });
  state.settings = { ...state.settings, ...clampedPatch };
  applyThemeAttributes();

  if (state.user) {
    pendingSettingsPatch = { ...pendingSettingsPatch, ...clampedPatch };
    clearTimeout(settingsDebounceTimer);
    settingsDebounceTimer = setTimeout(flushPendingSettingsWrite, 500);
  } else {
    localStore.saveSettings(state.settings);
  }
}

async function persistSettings(patch) {
  const clamped = clampSettingsPatch(patch);
  state.settings = { ...state.settings, ...clamped };
  applyThemeAttributes();

  if (state.user) {
    // Cancel overlapping debounced keys so direct click wins
    for (const k of Object.keys(clamped)) delete pendingSettingsPatch[k];
    try {
      await raceWithOfflineGrace(saveCloudSettings(state.user.uid, clamped));
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    const ok = localStore.saveSettings(state.settings);
    if (!ok) showToast('אזהרה: אחסון הדפדפן מלא או חסום — השינוי זמני בלבד.');
  }
  render();
}

/**
 * Resolves with `{ queuedOffline: true }` if offline or write ack takes >2.5s
 * (Firestore persists locally in IndexedDB and syncs automatically on reconnect),
 * while STILL rejecting fast on real validation / permission-denied errors!
 */
function raceWithOfflineGrace(promise, graceMs = 2500) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    promise.catch((err) => showToast(translateFirebaseError(err)));
    return Promise.resolve({ queuedOffline: true });
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ queuedOffline: true });
      }
    }, graceMs);

    promise.then(
      (res) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ queuedOffline: false, res });
        }
      },
      (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        } else {
          showToast(translateFirebaseError(err));
        }
      },
    );
  });
}

function validateShiftDraft(shiftObj) {
  if (!isValidYMDString(shiftObj.date)) {
    return 'יש לבחור תאריך תקין למשמרת.';
  }
  const entryType = shiftObj.entryType || 'work';
  if (entryType === 'work') {
    if (!shiftObj.startTime || !shiftObj.endTime) {
      return 'יש להזין שעת התחלה ושעת סיום.';
    }
    if (shiftObj.startTime === shiftObj.endTime) {
      return 'שעת ההתחלה ושעת הסיום זהות — יש להזין טווח משמרת תקין.';
    }
  } else if (entryType !== 'miluim') {
    const ph = Number(shiftObj.paidHours);
    if (!Number.isFinite(ph) || ph <= 0 || ph > 24) {
      return 'יש להזין מספר שעות משולמות תקין (בין 0.5 ל-24).';
    }
  }
  if (shiftObj.useCustomRate) {
    const r = Number(shiftObj.customHourlyRate);
    if (!Number.isFinite(r) || r <= 0 || r > 100000) {
      return 'שכר שעתי מותאם חייב להיות מספר חיובי עד 100,000 ₪.';
    }
  }
  if (String(shiftObj.note || '').length > 1000) {
    return 'ההערה ארוכה מ-1,000 תווים.';
  }
  return null;
}

async function saveShift(shiftObj) {
  if (state.isSavingShift) return;
  const validationError = validateShiftDraft(shiftObj);
  if (validationError) {
    if (state.modal?.type === 'shift') {
      state.modal.error = validationError;
      render();
    }
    return;
  }

  const shift = sanitizeShiftForStorage(
    {
      ...shiftObj,
      customHourlyRate: shiftObj.useCustomRate ? Number(shiftObj.customHourlyRate) : null,
    },
    state.settings,
  );
  if (!shift) {
    if (state.modal?.type === 'shift') {
      state.modal.error = 'נתוני המשמרת אינם תקינים.';
      render();
    }
    return;
  }

  const fromLiveClock = Boolean(state.modal?.fromLiveClock);
  state.isSavingShift = true;
  if (state.modal?.type === 'shift') {
    state.modal.error = '';
    render();
  }

  const parsed = parseDateYMD(shift.date);
  state.viewYear = parsed.year;
  state.viewMonth = parsed.month;

  try {
    if (state.user) {
      const outcome = await raceWithOfflineGrace(upsertCloudShift(state.user.uid, shift));
      showToast(
        outcome.queuedOffline
          ? 'המשמרת נשמרה מקומית ותסונכרן אוטומטית עם חזרת החיבור'
          : 'המשמרת נשמרה וסונכרנה ל-Firebase',
      );
    } else {
      const idx = state.shifts.findIndex((s) => s.id === shift.id);
      if (idx >= 0) {
        const next = [...state.shifts];
        next[idx] = shift;
        state.shifts = next;
      } else {
        state.shifts = [...state.shifts, shift];
      }
      const ok = localStore.saveShifts(state.shifts);
      showToast(ok ? 'המשמרת נשמרה בהצלחה' : 'המשמרת נשמרה בזיכרון הפעיל (שגיאת אחסון מקומי)');
    }

    if (fromLiveClock) {
      clearLiveClockState();
    }
    closeModal();
  } catch (err) {
    if (state.modal?.type === 'shift') {
      state.modal.error = translateFirebaseError(err);
    } else {
      showToast(translateFirebaseError(err));
    }
    render();
  } finally {
    state.isSavingShift = false;
  }
}

async function saveBulkShifts(bulk) {
  const dates = [...new Set(bulk.selectedDates || [])].filter(isValidYMDString).sort();
  if (dates.length === 0) {
    bulk.error = 'יש לבחור לפחות תאריך אחד בלוח השנה.';
    render();
    return;
  }

  const validationError = validateShiftDraft({ ...bulk, date: dates[0] });
  if (validationError) {
    bulk.error = validationError;
    render();
    return;
  }

  bulk.error = '';
  bulk.saving = true;
  render();

  const nowTs = Date.now();
  const toSave = dates
    .map((date, idx) =>
      sanitizeShiftForStorage(
        {
          id: `sh-${nowTs}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          date,
          entryType: bulk.entryType || 'work',
          startTime: bulk.startTime,
          endTime: bulk.endTime,
          breakMinutes: bulk.breakMinutes,
          breakPaid: bulk.breakPaid,
          paidHours: bulk.paidHours,
          dayType: bulk.dayType || 'regular',
          customHourlyRate: bulk.useCustomRate ? Number(bulk.customHourlyRate) : null,
          usedCompanyShuttle: bulk.usedCompanyShuttle,
          preferredWorkEligible: bulk.preferredWorkEligible !== false,
          note: bulk.note || '',
        },
        state.settings,
      ),
    )
    .filter(Boolean);

  try {
    if (state.user) {
      const outcome = await raceWithOfflineGrace(batchUpsertCloudShifts(state.user.uid, toSave), 4000);
      showToast(
        outcome.queuedOffline
          ? `נשמרו ${toSave.length} רישומים מקומית ויסונכרנו בחזרת החיבור`
          : `נשמרו וסונכרנו ${toSave.length} רישומים לענן`,
      );
    } else {
      state.shifts = [...state.shifts, ...toSave];
      localStore.saveShifts(state.shifts);
      showToast(`נשמרו ${toSave.length} רישומים בהצלחה`);
    }

    const firstParsed = parseDateYMD(dates[0]);
    state.viewYear = firstParsed.year;
    state.viewMonth = firstParsed.month;
    closeModal();
  } catch (err) {
    bulk.saving = false;
    bulk.error = translateFirebaseError(err);
    render();
  }
}

function commitPendingUndoDelete() {
  if (!state.undoDelete) return;
  const { shift, timerId } = state.undoDelete;
  clearTimeout(timerId);
  state.undoDelete = null;

  if (state.user) {
    deleteCloudShift(state.user.uid, shift.id).catch((err) => {
      showToast(translateFirebaseError(err));
    });
  } else {
    localStore.saveShifts(state.shifts);
  }
}

function removeShiftWithUndo(shiftId) {
  const target = state.shifts.find((s) => s.id === shiftId);
  if (!target) return;

  // Commit any previous pending delete first
  commitPendingUndoDelete();

  // Optimistically remove from view
  state.shifts = state.shifts.filter((s) => s.id !== shiftId);
  if (!state.user) {
    localStore.saveShifts(state.shifts);
  }

  const timerId = setTimeout(() => {
    commitPendingUndoDelete();
  }, 5000);

  state.undoDelete = { shift: target, timerId };
  showToast('המשמרת נמחקה', { duration: 5000, actionLabel: 'בטל', actionType: 'undo-delete' });
  render();
}

function undoLastDelete() {
  if (!state.undoDelete) return;
  const { shift, timerId } = state.undoDelete;
  clearTimeout(timerId);
  state.undoDelete = null;

  if (!state.shifts.some((s) => s.id === shift.id)) {
    state.shifts = [...state.shifts, shift];
    if (!state.user) {
      localStore.saveShifts(state.shifts);
    }
  }
  showToast('המחיקה בוטלה והמשמרת שוחזרה');
  render();
}

async function loadSampleDataForCurrentMonth() {
  const { createSampleShiftsForMonth } = await import('./lib/sampleData.js');
  const samples = createSampleShiftsForMonth(state.viewYear, state.viewMonth, state.settings);
  if (state.user) {
    try {
      const outcome = await raceWithOfflineGrace(batchUpsertCloudShifts(state.user.uid, samples), 4000);
      showToast(
        outcome.queuedOffline
          ? 'משמרות לדוגמה נשמרו מקומית ויסונכרנו בחזרת החיבור'
          : 'נטענו משמרות לדוגמה לענן',
      );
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

async function executeRemoveSampleShifts() {
  const sampleIds = state.shifts
    .filter((s) => String(s.id || '').startsWith('sample-'))
    .map((s) => s.id);
  if (sampleIds.length === 0) return;

  if (state.user) {
    try {
      await raceWithOfflineGrace(batchDeleteCloudShifts(state.user.uid, sampleIds), 4000);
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

async function importPendingLocalShiftsToCloud() {
  if (!state.user || !Array.isArray(state.pendingLocalImport) || state.pendingLocalImport.length === 0) return;
  const toImport = state.pendingLocalImport
    .map((sh) => sanitizeShiftForStorage(sh, state.settings))
    .filter(Boolean);
  try {
    await raceWithOfflineGrace(batchUpsertCloudShifts(state.user.uid, toImport), 4000);
    localStore.clearLocalShifts();
    state.pendingLocalImport = null;
    state.localImportDismissed = true;
    showToast(`יובאו ${toImport.length} משמרות מקומיות לחשבון הענן בהצלחה!`);
    render();
  } catch (err) {
    showToast(translateFirebaseError(err));
  }
}

async function saveCustomTemplateFromData(tplData) {
  const name = String(tplData.name || '').trim().slice(0, 60);
  if (!name) {
    showToast('יש להזין שם לתבנית האישית.');
    return false;
  }
  const existing = Array.isArray(state.customTemplates) ? state.customTemplates : [];
  if (existing.length >= 12) {
    showToast('ניתן לשמור עד 12 תבניות אישיות. מחק תבנית ישנה כדי להוסיף חדשה.');
    return false;
  }
  const [cleanTpl] = sanitizeCustomTemplates([
    {
      id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      startTime: tplData.startTime || '07:00',
      endTime: tplData.endTime || '16:00',
      breakMinutes: Number(tplData.breakMinutes || 0),
      breakPaid: Boolean(tplData.breakPaid),
      dayType: tplData.dayType || 'regular',
      entryType: tplData.entryType || 'work',
      customHourlyRate: tplData.useCustomRate ? Number(tplData.customHourlyRate) : null,
      usedCompanyShuttle: tplData.usedCompanyShuttle ?? null,
      note: String(tplData.note || '').slice(0, 200),
    },
  ]);
  if (!cleanTpl) {
    showToast('פרטי התבנית אינם תקינים.');
    return false;
  }

  try {
    if (state.user) {
      await raceWithOfflineGrace(upsertCloudTemplate(state.user.uid, cleanTpl));
    } else {
      state.customTemplates = [...existing, cleanTpl];
      localStore.saveTemplates(state.customTemplates);
    }
    showToast(`התבנית "${cleanTpl.name}" נשמרה!`);
    render();
    return true;
  } catch (err) {
    showToast(translateFirebaseError(err));
    return false;
  }
}

async function deleteCustomTemplateById(tplId) {
  if (!tplId) return;
  try {
    if (state.user) {
      await raceWithOfflineGrace(deleteCloudTemplate(state.user.uid, tplId));
    } else {
      state.customTemplates = (state.customTemplates || []).filter((t) => t.id !== tplId);
      localStore.saveTemplates(state.customTemplates);
    }
    showToast('התבנית האישית נמחקה');
    render();
  } catch (err) {
    showToast(translateFirebaseError(err));
  }
}

/* ==========================================================================
   JSON Full Backup & Restore
   ========================================================================== */

function exportJsonBackup() {
  const payload = {
    app: 'TomerSalary',
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: normalizeSettings(state.settings),
    shifts: state.shifts,
    customTemplates: state.customTemplates,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sachar-backup-${getLocalTodayYMD()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast(`קובץ הגיבוי יוצא (${state.shifts.length} משמרות, ${state.customTemplates.length} תבניות והגדרות)`);
}

function handleJsonBackupFileSelected(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    showToast('קובץ הגיבוי גדול מדי (מעל 5MB).');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || ''));
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.shifts)) {
        showToast('קובץ הגיבוי אינו תקין — לא נמצא מערך משמרות.');
        return;
      }
      const validSettings =
        parsed.settings && typeof parsed.settings === 'object' ? clampSettingsPatch(parsed.settings) : null;
      const validShifts = parsed.shifts
        .map((sh) => sanitizeShiftForStorage(sh, validSettings || state.settings))
        .filter(Boolean);
      const rawTemplates = Array.isArray(parsed.customTemplates)
        ? parsed.customTemplates
        : Array.isArray(parsed.settings?.customTemplates)
          ? parsed.settings.customTemplates
          : [];
      const validTemplates = sanitizeCustomTemplates(rawTemplates);

      openConfirmModal({
        title: 'שחזור מגיבוי JSON',
        message: `נמצאו ${validShifts.length} משמרות תקינות${validTemplates.length > 0 ? `, ${validTemplates.length} תבניות` : ''}${validSettings ? ' והגדרות מלאות' : ''}. השחזור יוסיף/יעדכן את הנתונים בחשבון שלך.`,
        confirmLabel: `שחזר ${validShifts.length} משמרות`,
        tone: 'primary',
        onConfirm: async () => {
          if (validSettings) {
            await persistSettings(validSettings);
          }
          if (validShifts.length > 0) {
            if (state.user) {
              await raceWithOfflineGrace(batchUpsertCloudShifts(state.user.uid, validShifts), 5000);
            } else {
              const byId = new Map(state.shifts.map((s) => [s.id, s]));
              for (const sh of validShifts) byId.set(sh.id, sh);
              state.shifts = [...byId.values()];
              localStore.saveShifts(state.shifts);
            }
          }
          if (validTemplates.length > 0) {
            if (state.user) {
              await raceWithOfflineGrace(batchUpsertCloudTemplates(state.user.uid, validTemplates), 4000);
            } else {
              const byId = new Map((state.customTemplates || []).map((t) => [t.id, t]));
              for (const tpl of validTemplates) byId.set(tpl.id, tpl);
              state.customTemplates = [...byId.values()].slice(0, 12);
              localStore.saveTemplates(state.customTemplates);
            }
          }
          showToast(`שוחזרו ${validShifts.length} משמרות בהצלחה!`);
          render();
        },
      });
    } catch {
      showToast('לא ניתן לקרוא את קובץ ה-JSON. ודא שזהו קובץ גיבוי תקין.');
    }
  };
  reader.readAsText(file);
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

  state.cloudError = '';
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

  state.authLoading = true;
  render();

  unsubAuth = subscribeAuth(
    (user) => {
      state.authLoading = false;
      state.cloudError = '';
      state.user = user;
      if (unsubCloud) {
        unsubCloud();
        unsubCloud = null;
      }

      if (!user) {
        state.cloudSynced = false;
        state.cloudFromCache = false;
        state.pendingLocalImport = null;
        hasCheckedLocalMigrationForUid = null;
        loadLocalState();
        render();
        return;
      }

      state.cloudSynced = false;
      state.shifts = [];
      state.customTemplates = [];
      state.settings = { ...DEFAULT_SETTINGS };
      applyThemeAttributes();

      unsubCloud = subscribeCloudData(user.uid, {
        onSettings: (cloudSettings, meta) => {
          state.cloudError = '';
          const nextSettings = cloudSettings
            ? { ...DEFAULT_SETTINGS, ...cloudSettings }
            : { ...DEFAULT_SETTINGS };
          state.settings = nextSettings;
          applyThemeAttributes();

          // Avoid tearing down DOM focus while the user is actively typing in a setting input
          const active = document.activeElement;
          const isEditingSetting =
            Boolean(meta?.hasPendingWrites) &&
            active &&
            active.dataset?.settingInput &&
            active.closest('.main-content');
          if (!isEditingSetting) {
            render();
          }
        },
        onShifts: (cloudShifts, meta) => {
          state.cloudError = '';
          state.cloudSynced = true;
          state.cloudFromCache = Boolean(meta?.fromCache);

          // If an undo-delete is currently pending locally, keep that shift hidden until resolved
          if (state.undoDelete) {
            const hiddenId = state.undoDelete.shift.id;
            state.shifts = cloudShifts.filter((s) => s.id !== hiddenId);
          } else {
            state.shifts = cloudShifts;
          }

          // Check once per signed-in session for unsynced local shifts to offer explicit import
          if (hasCheckedLocalMigrationForUid !== user.uid && !state.localImportDismissed) {
            hasCheckedLocalMigrationForUid = user.uid;
            if (localStore.hasSavedLocalData()) {
              const localShifts = localStore.loadShifts();
              const cloudIds = new Set(cloudShifts.map((s) => s.id));
              const unsynced = localShifts.filter(
                (sh) => sh && sh.id && !String(sh.id).startsWith('sample-') && !cloudIds.has(sh.id),
              );
              if (unsynced.length > 0) {
                state.pendingLocalImport = unsynced;
              }
            }
          }
          render();
        },
        onTemplates: (cloudTemplates) => {
          state.customTemplates = sanitizeCustomTemplates(cloudTemplates);
          render();
        },
        onError: (err) => {
          const msg = translateFirebaseError(err);
          state.cloudError = msg;
          showToast(msg);
          render();
        },
      });

      render();
    },
    (err) => {
      state.authLoading = false;
      state.cloudError = translateFirebaseError(err);
      loadLocalState();
      render();
    },
  );
}

function loadLocalState() {
  state.settings = localStore.loadSettings();
  state.shifts = localStore.loadShifts();
  state.customTemplates = sanitizeCustomTemplates(localStore.loadTemplates());
  applyThemeAttributes();
}

/* ==========================================================================
   Live Clock-In / Clock-Out Timer
   ========================================================================== */

function clearLiveClockState() {
  try {
    localStorage.removeItem(CLOCK_STORAGE_KEY);
  } catch {
    // ignore
  }
  state.liveClockStart = null;
  if (clockInterval) {
    clearInterval(clockInterval);
    clockInterval = null;
  }
}

function startLiveClock() {
  const startTs = Date.now();
  state.liveClockStart = startTs;
  try {
    localStorage.setItem(CLOCK_STORAGE_KEY, String(startTs));
  } catch {
    // ignore storage quota errors
  }
  ensureClockTicker();
  showToast('שעון הנוכחות הופעל — עבודה נעימה!');
  render();
}

function stopLiveClockAndOpenModal() {
  if (!state.liveClockStart) return;
  const startDate = new Date(state.liveClockStart);
  const endDate = new Date();
  const elapsedHours = (endDate.getTime() - startDate.getTime()) / 3600000;

  const ymd = getLocalTodayYMD(startDate);
  const startHM = `${String(startDate.getHours()).padStart(2, '0')}:${String(startDate.getMinutes()).padStart(2, '0')}`;
  let endHM = `${String(endDate.getHours()).padStart(2, '0')}:${String(endDate.getMinutes()).padStart(2, '0')}`;
  if (endHM === startHM) {
    const plusOne = new Date(endDate.getTime() + 60000);
    endHM = `${String(plusOne.getHours()).padStart(2, '0')}:${String(plusOne.getMinutes()).padStart(2, '0')}`;
  }

  // Keep liveClockStart intact until the shift is actually saved (or explicitly cancelled!)
  openShiftModal(
    {
      date: ymd,
      startTime: startHM,
      endTime: endHM,
      breakMinutes: state.settings.defaultBreakMinutes || 0,
      breakPaid: state.settings.breakPaid,
      dayType: 'regular',
      entryType: 'work',
      note: elapsedHours > 24 ? 'הוחתם בשעון חי (בדוק שעת סיום — עברו מעל 24 ש׳)' : 'הוחתם בשעון נוכחות חי',
    },
    { fromLiveClock: true },
  );
}

function formatClockStartHM(startTs) {
  const d = new Date(startTs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatElapsedHMS(startTs) {
  const sec = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function ensureClockTicker() {
  if (clockInterval) {
    clearInterval(clockInterval);
    clockInterval = null;
  }
  if (!state.liveClockStart || state.tab !== 'dashboard') return;
  clockInterval = setInterval(() => {
    const el = document.getElementById('live-clock-readout');
    if (el && state.liveClockStart) {
      el.textContent = formatElapsedHMS(state.liveClockStart);
    }
  }, 1000);
}

/* ==========================================================================
   CSV Exporters (RFC-4180 Safe + UTF-8 BOM for Hebrew Excel)
   ========================================================================== */

function downloadCsvFile(rows, filename) {
  const csvContent = '\uFEFF' + rows.map((r) => r.map(csvSafeCell).join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportMonthCSV() {
  const payroll = getFilteredPayroll();
  const net = payroll.netEstimate;
  const isSecurity = payroll.settings.employmentSector === 'security';
  const rows = [
    [
      'תאריך',
      'יום',
      'סוג רישום',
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
    const et = s.entryType || 'work';
    rows.push([
      s.date,
      HEBREW_DAYS_FULL[s.dateInfo.dayOfWeek],
      ENTRY_TYPE_MAP[et]?.shortLabel || 'עבודה',
      et === 'work' ? s.startTime : '—',
      et === 'work' ? s.endTime : '—',
      s.unpaidBreakMin,
      (s.netMinutes / 60).toFixed(2),
      s.baseHourlyRate.toFixed(2),
      (s.buckets.regular100.minutes / 60).toFixed(2),
      (s.buckets.ot125.minutes / 60).toFixed(2),
      (s.buckets.ot150.minutes / 60).toFixed(2),
      (s.buckets.rest150.minutes / 60).toFixed(2),
      (s.buckets.rest175.minutes / 60).toFixed(2),
      (s.buckets.rest200.minutes / 60).toFixed(2),
      (s.detectedHolidayNames || []).join(' / '),
      s.totalPay.toFixed(2),
      s.note || '',
    ]);
  }

  rows.push([]);
  rows.push([`סיכום חודשי (${state.viewYear})`, `${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}`]);
  rows.push(['ענף תעסוקה', isSecurity ? `ענף השמירה והאבטחה (${payroll.activeMinWage.roleName})` : 'עובד כללי במשק']);
  rows.push(['שכר בסיס שעתי', payroll.baseHourlyRate.toFixed(2)]);
  rows.push(['סה"כ שכר עבודה והיעדרויות', payroll.totals.workPay.toFixed(2)]);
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

  downloadCsvFile(rows, `sachar-${getMonthKey(state.viewYear, state.viewMonth)}.csv`);
  showToast('קובץ ה-CSV יוצא בהצלחה (כולל נטו, הבראה והיעדרויות)');
}

function exportForm1520CSV() {
  const pw = getPreferredWorkSummary();
  const rows = [
    ['טופס עזר בל/1520 — פירוט חודשי למענק עבודה מועדפת'],
    ['ענף', pw.industryInfo.name, 'תאריך שחרור', pw.dischargeDate || 'לא הוזן'],
    ['סה"כ ימים מוכרים', pw.totalCreditedDays, 'חודשים מלאים', pw.totalFullMonths.toFixed(2)],
    ['ימי מילואים (הארכה)', pw.miluimDays, 'יעד השלמה', pw.completionDeadline || '—'],
    [],
    ['חודש', 'ימים מלאים', 'בונוס 5->6', 'סה"כ מוכרים', 'מתחת ל-7 שעות', 'שעות נטו', 'חלק מחודש'],
  ];
  for (const m of pw.monthlyBreakdown) {
    rows.push([
      m.monthKey,
      m.actualFullDays,
      m.bonus5To6Days,
      m.creditedDays,
      m.partialShortDays,
      m.totalNetHours.toFixed(1),
      m.monthFraction.toFixed(2),
    ]);
  }
  rows.push([
    'סה"כ מהיומן',
    pw.loggedActualFullDays,
    pw.fiveToSixBonusDays,
    pw.loggedCreditedDays,
    pw.partialShortDaysCount,
    pw.monthlyBreakdown.reduce((a, m) => a + m.totalNetHours, 0).toFixed(1),
    pw.loggedFullMonths.toFixed(2),
  ]);

  downloadCsvFile(rows, `form-1520-preferred-work-${getLocalTodayYMD()}.csv`);
  showToast('דוח בל/1520 יוצא לקובץ CSV בהצלחה');
}

/* ==========================================================================
   Modal Helpers & Focus Restoration
   ========================================================================== */

function rememberFocusBeforeModal() {
  if (!state.modal && document.activeElement instanceof HTMLElement) {
    state.lastFocusedEl = document.activeElement;
  }
}

function closeModal() {
  const toFocus = state.lastFocusedEl;
  state.modal = null;
  state.lastFocusedEl = null;
  render();
  if (toFocus && document.contains(toFocus)) {
    requestAnimationFrame(() => toFocus.focus());
  }
}

function openConfirmModal({ title, message, confirmLabel = 'אישור', tone = 'danger', onConfirm }) {
  rememberFocusBeforeModal();
  state.modal = {
    type: 'confirm',
    title,
    message,
    confirmLabel,
    tone,
    onConfirm,
  };
  render();
}

function openShiftModal(existing = null, options = {}) {
  rememberFocusBeforeModal();
  const s = normalizeSettings(state.settings);
  const isSecurity = s.employmentSector === 'security';
  const today = getTodayParts();
  const defaultDate =
    options.defaultDate && isValidYMDString(options.defaultDate)
      ? options.defaultDate
      : `${state.viewYear}-${String(state.viewMonth).padStart(2, '0')}-${String(
          Math.min(today.day, new Date(Date.UTC(state.viewYear, state.viewMonth, 0)).getUTCDate()),
        ).padStart(2, '0')}`;

  const existingCustomRate =
    existing && Number(existing.customHourlyRate) > 0 ? Number(existing.customHourlyRate) : '';

  state.modal = {
    type: 'shift',
    fromLiveClock: Boolean(options.fromLiveClock),
    error: '',
    templateName: '',
    shift: existing
      ? {
          ...existing,
          entryType: existing.entryType || 'work',
          paidHours: existing.paidHours ?? getDefaultLeaveDayHours(s),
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
          date: defaultDate,
          entryType: 'work',
          startTime: isSecurity ? '07:00' : '08:00',
          endTime: isSecurity ? '16:00' : '17:06',
          breakMinutes: isSecurity ? Number(s.defaultBreakMinutes || 0) : Number(s.defaultBreakMinutes || 30),
          breakPaid: Boolean(s.breakPaid),
          paidHours: getDefaultLeaveDayHours(s),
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

function openBulkShiftModal() {
  rememberFocusBeforeModal();
  const s = normalizeSettings(state.settings);
  const isSecurity = s.employmentSector === 'security';
  state.modal = {
    type: 'bulk',
    bulk: {
      year: state.viewYear,
      month: state.viewMonth,
      selectedDates: [],
      entryType: 'work',
      startTime: isSecurity ? '07:00' : '08:00',
      endTime: isSecurity ? '16:00' : '17:06',
      breakMinutes: isSecurity ? Number(s.defaultBreakMinutes || 0) : Number(s.defaultBreakMinutes || 30),
      breakPaid: Boolean(s.breakPaid),
      paidHours: getDefaultLeaveDayHours(s),
      dayType: 'regular',
      useCustomRate: false,
      customHourlyRate: '',
      usedCompanyShuttle: null,
      preferredWorkEligible: true,
      note: '',
      templateName: '',
      error: '',
      saving: false,
    },
  };
  render();
}

function openAuthModal(mode = null) {
  rememberFocusBeforeModal();
  state.authError = '';
  state.authMessage = '';
  state.authDraftConfig = '';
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
    { id: 'annual', label: 'שנתי ותלוש', icon: ICONS.chart },
    { id: 'preferred', label: 'מועדפת', icon: ICONS.award },
    { id: 'settings', label: 'הגדרות', icon: ICONS.tune },
    { id: 'law', label: 'חוקי עבודה', icon: ICONS.gavel },
  ];

  return `
    <a href="#main-content" class="skip-link">דלג לתוכן הראשי</a>
    <aside class="nav-rail" aria-label="ניווט ראשי">
      <div class="brand-badge" title="שכר+ | Material 3 Expressive">
        <span class="shape-bg">${M3_SHAPES.softBurst}</span>
        <span class="brand-letter">₪+</span>
      </div>

      <button type="button" class="rail-fab" data-action="open-add-shift" title="הוסף משמרת חדשה" aria-label="הוסף משמרת חדשה">
        <span class="icon icon-lg">${ICONS.add}</span>
      </button>

      <nav class="rail-items">
        ${navItems
          .map(
            (item) => `
          <button type="button" class="rail-item ${state.tab === item.id ? 'active' : ''}" ${state.tab === item.id ? 'aria-current="page"' : ''} data-action="set-tab" data-tab="${item.id}">
            <span class="rail-pill"><span class="icon">${item.icon}</span></span>
            <span>${item.label}</span>
          </button>`,
          )
          .join('')}
      </nav>

      <div class="rail-footer">
        <button type="button" class="icon-btn" data-action="toggle-theme" title="החלף מצב בהיר / כהה" aria-label="החלף מצב תצוגה">
          <span class="icon">${state.settings.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
        </button>
      </div>
    </aside>

    <nav class="mobile-nav" aria-label="ניווט מובייל">
      ${navItems
        .map(
          (item) => `
        <button type="button" class="mobile-nav-item ${state.tab === item.id ? 'active' : ''}" ${state.tab === item.id ? 'aria-current="page"' : ''} data-action="set-tab" data-tab="${item.id}">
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
    annual: {
      title: 'שנתי (106) ובדיקת תלוש',
      sub: 'אומדן החזר מס שנתי, יתרת חופשה והשוואה מול תלוש המעסיק',
    },
    preferred: {
      title: 'מענק עבודה מועדפת (2026)',
      sub: '150 ימים ו-6 חודשים מלאים · עד 11,461 ₪',
    },
    settings: {
      title: 'הגדרות',
      sub: 'ענף, שכר בסיס, מסים, פנסיה, גיבוי ועיצוב',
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
      <button type="button" class="auth-chip" data-action="open-auth" id="btn-auth-status" disabled>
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
    const syncText = state.isOffline
      ? 'לא מקוון (שמור מקומית)'
      : state.cloudError
        ? 'שגיאת סנכרון'
        : state.cloudSynced
          ? 'מסונכרן לענן'
          : 'מסנכרן...';
    const dotClass = state.cloudError || state.isOffline ? 'local' : 'online';
    authChipHtml = `
      <button type="button" class="auth-chip" data-action="open-auth" data-mode="account" id="btn-auth-status">
        <span class="auth-avatar">
          ${safePhoto ? `<img src="${escapeHtml(safePhoto)}" alt="" referrerpolicy="no-referrer" />` : escapeHtml(initial)}
        </span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">${escapeHtml(displayName)}</span>
          <span class="auth-chip-status"><span class="status-dot ${dotClass}"></span>${syncText}</span>
        </span>
      </button>
    `;
  } else {
    authChipHtml = `
      <button type="button" class="auth-chip" data-action="open-auth" id="btn-auth-status">
        <span class="auth-avatar"><span class="icon">${ICONS.firebase}</span></span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">${state.firebaseReady ? 'התחבר עם Google' : 'חבר Firebase'}</span>
          <span class="auth-chip-status"><span class="status-dot local"></span>${state.isOffline ? 'לא מקוון' : 'מצב מקומי'}</span>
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
        <button type="button" class="icon-btn icon-btn-tonal" data-action="cycle-palette" title="החלף פלטת צבעים" aria-label="החלף פלטת צבעים">
          <span class="icon">${ICONS.palette}</span>
        </button>
        <button type="button" class="icon-btn icon-btn-tonal" data-action="toggle-theme" title="מצב בהיר / כהה" aria-label="מצב בהיר או כהה">
          <span class="icon">${state.settings.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
        </button>
        ${authChipHtml}
      </div>
    </header>
  `;
}

function renderSystemStatusBanners() {
  const banners = [];
  if (state.isOffline) {
    banners.push(`
      <div class="insight-banner info" role="status">
        <span class="icon">${ICONS.cloudOff}</span>
        <div>
          <strong>מצב לא מקוון (Offline)</strong>
          <span>האפליקציה ממשיכה לעבוד במלואה. כל שינוי נשמר אוטומטית ויסונכרן לענן ברגע שהחיבור יחזור.</span>
        </div>
      </div>
    `);
  }
  if (state.cloudError) {
    banners.push(`
      <div class="insight-banner warning" role="alert">
        <span class="icon">${ICONS.warning}</span>
        <div style="flex:1">
          <strong>בעיה בסנכרון הענן</strong>
          <span>${escapeHtml(state.cloudError)}</span>
        </div>
        <div class="chip-row" style="align-items:center">
          <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="retry-cloud-sync">נסה שוב</button>
          ${state.user ? `<button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="firebase-logout">התנתק</button>` : ''}
        </div>
      </div>
    `);
  }
  if (state.user && Array.isArray(state.pendingLocalImport) && state.pendingLocalImport.length > 0 && !state.localImportDismissed) {
    banners.push(`
      <div class="insight-banner info">
        <span class="icon">${ICONS.upload}</span>
        <div style="flex:1">
          <strong>נמצאו ${state.pendingLocalImport.length} משמרות שמורות מקומית במכשיר זה</strong>
          <span>האם לייבא אותן לחשבון הענן שלך כדי שיהיו זמינות בכל המכשירים?</span>
        </div>
        <div class="chip-row" style="align-items:center">
          <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="import-local-to-cloud">ייבא לענן</button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="dismiss-local-import">התעלם</button>
        </div>
      </div>
    `);
  }
  return banners.length > 0 ? `<section class="insights-stack">${banners.join('')}</section>` : '';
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
  const today = getTodayParts();
  const isCurrentMonth = state.viewYear === today.year && state.viewMonth === today.month;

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
  const isSyncingCloud = !state.cloudError && (state.authLoading || (Boolean(state.user) && !state.cloudSynced));
  const leaveCount = payroll.shifts.filter((sh) => (sh.entryType || 'work') !== 'work').length;
  const elapsedHours = state.liveClockStart ? (Date.now() - state.liveClockStart) / 3600000 : 0;

  const sortedInsights = [...payroll.insights].sort((a, bItem) =>
    a.severity === 'warning' && bItem.severity !== 'warning'
      ? -1
      : bItem.severity === 'warning' && a.severity !== 'warning'
        ? 1
        : 0,
  );
  const visibleInsights = state.showAllInsights ? sortedInsights : sortedInsights.slice(0, 2);
  const hiddenInsightsCount = sortedInsights.length - visibleInsights.length;

  const animateHero = state.lastRenderedTab !== 'dashboard';

  return `
    <!-- Hero Grid -->
    <section class="hero-grid" aria-label="סיכום שכר חודשי">
      <div class="hero-card ${animateHero ? 'animate-enter' : ''}">
        <div class="hero-shape-decor">${M3_SHAPES.softBurst}</div>

        <div class="hero-header-row">
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
            <div class="month-nav" role="group" aria-label="בחירת חודש">
              <button type="button" class="icon-btn" data-action="prev-month" title="חודש קודם" aria-label="חודש קודם">
                <span class="icon">${ICONS.chevronRight}</span>
              </button>
              <span class="month-nav-label">${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}</span>
              <button type="button" class="icon-btn" data-action="next-month" title="חודש הבא" aria-label="חודש הבא">
                <span class="icon">${ICONS.chevronLeft}</span>
              </button>
            </div>
            ${
              !isCurrentMonth
                ? `<button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="jump-today" title="חזור לחודש הנוכחי">
                     <span class="icon" style="width:15px;height:15px">${ICONS.today}</span>
                     <span>החודש</span>
                   </button>`
                : ''
            }
          </div>

          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <div class="m3-btn-group" role="group" aria-label="תצוגת ברוטו או נטו">
              <button type="button" class="m3-btn-group-item ${!isNetView ? 'active' : ''}" aria-pressed="${!isNetView}" data-action="set-hero-mode" data-mode="gross" id="btn-hero-gross">ברוטו</button>
              <button type="button" class="m3-btn-group-item ${isNetView ? 'active' : ''}" aria-pressed="${isNetView}" data-action="set-hero-mode" data-mode="net" id="btn-hero-net">נטו משוער</button>
            </div>
            <button type="button" class="wage-pill tabular" data-action="set-tab" data-tab="settings" title="ערוך ענף ושכר בסיס">
              <span class="nowrap">${payroll.baseHourlyRate.toFixed(2)} ₪/ש׳${isSecurity ? ' · אבטחה' : ''}</span>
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
            <span class="live-clock-label">
              ${
                state.liveClockStart
                  ? `פעיל מ-${formatClockStartHM(state.liveClockStart)}${elapsedHours > 16 ? ' · בדוק אם שכחת לעצור!' : ''}`
                  : 'שעון נוכחות חי'
              }
            </span>
            <span class="live-clock-timer tabular" id="live-clock-readout">
              ${state.liveClockStart ? formatElapsedHMS(state.liveClockStart) : 'מוכן להחתמה'}
            </span>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            ${
              state.liveClockStart
                ? `<button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="stop-clock" id="btn-live-clock">
                    <span class="icon">${ICONS.stop}</span>
                    <span>סיים ושמור</span>
                  </button>
                  <button type="button" class="icon-btn" data-action="cancel-clock" title="בטל שעון פעיל ללא שמירה" aria-label="בטל שעון פעיל">
                    <span class="icon">${ICONS.close}</span>
                  </button>`
                : `<button type="button" class="m3-btn m3-btn-tonal" data-action="start-clock" id="btn-live-clock">
                    <span class="icon">${ICONS.play}</span>
                    <span>התחל משמרת</span>
                  </button>`
            }
          </div>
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

    <!-- Shifts Section (List OR Calendar Grid!) -->
    <section aria-label="יומן משמרות">
      <div class="shifts-header">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px">
          <h2>יומן משמרות · ${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}</h2>
          <div class="m3-btn-group" role="group" aria-label="תצוגת רשימה או לוח שנה">
            <button type="button" class="m3-btn-group-item ${state.dashboardViewMode === 'list' ? 'active' : ''}" aria-pressed="${state.dashboardViewMode === 'list'}" data-action="set-dashboard-view" data-view="list">
              <span class="icon" style="width:15px;height:15px">${ICONS.listView}</span>
              <span>רשימה</span>
            </button>
            <button type="button" class="m3-btn-group-item ${state.dashboardViewMode === 'calendar' ? 'active' : ''}" aria-pressed="${state.dashboardViewMode === 'calendar'}" data-action="set-dashboard-view" data-view="calendar">
              <span class="icon" style="width:15px;height:15px">${ICONS.calendarGrid}</span>
              <span>לוח שנה</span>
            </button>
          </div>
        </div>

        <div class="shifts-toolbar">
          ${(() => {
            const sampleCount = state.shifts.filter((sh) => String(sh.id || '').startsWith('sample-')).length;
            return sampleCount > 0
              ? `<button type="button" class="m3-btn m3-btn-danger m3-btn-sm" data-action="delete-sample-shifts" title="מחק משמרות דוגמה">
                   <span class="icon">${ICONS.trash}</span>
                   <span>מחק דוגמאות (${sampleCount})</span>
                 </button>`
              : '';
          })()}
          <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-bulk-add" id="btn-bulk-add" title="הזנה מהירה למספר ימים ותבניות">
            <span class="icon">${ICONS.layers}</span>
            <span>הזנה מרובה</span>
          </button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-csv" title="ייצא דוח ל-Excel / CSV">
            <span class="icon">${ICONS.download}</span>
            <span>CSV</span>
          </button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="print-report" title="הדפס תלוש ודוח מלא">
            <span class="icon">${ICONS.print}</span>
            <span>הדפסה</span>
          </button>
          <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="open-add-shift" id="btn-add-shift-inline">
            <span class="icon">${ICONS.add}</span>
            <span>הוסף משמרת</span>
          </button>
        </div>
      </div>

      ${
        state.dashboardViewMode === 'list'
          ? `
      <div class="shifts-filter-bar">
        <div class="chip-row" role="group" aria-label="סינון משמרות">
          ${[
            { id: 'all', label: `הכל (${payroll.shifts.length})` },
            { id: 'overtime', label: 'נוספות' },
            { id: 'night', label: 'לילה' },
            { id: 'rest', label: 'שבת/חג' },
            ...(leaveCount > 0 ? [{ id: 'leave', label: `חופשה/מחלה (${leaveCount})` }] : []),
          ]
            .map(
              (f) => `
            <button type="button" class="m3-chip ${state.filter === f.id ? 'active' : ''}" aria-pressed="${state.filter === f.id}" data-action="set-filter" data-filter="${f.id}">
              ${f.label}
            </button>`,
            )
            .join('')}
        </div>

        <div class="shifts-search-sort">
          <div class="search-input-wrap">
            <span class="icon" aria-hidden="true">${ICONS.search}</span>
            <input
              id="shift-search-input"
              type="search"
              class="m3-input search-input"
              placeholder="חפש הערה, חג או תאריך..."
              aria-label="חיפוש משמרות"
              value="${escapeHtml(state.shiftSearch)}"
              data-action-input="shift-search"
            />
          </div>
          <button type="button" class="m3-chip" data-action="toggle-shift-sort" title="שנה סדר מיון">
            <span class="icon" style="width:15px;height:15px">${ICONS.sort}</span>
            <span>${state.shiftSort === 'asc' ? 'ישן→חדש' : 'חדש→ישן'}</span>
          </button>
        </div>
      </div>`
          : ''
      }

      ${
        isSyncingCloud && payroll.shifts.length === 0
          ? `<div class="lazy-loading-box"><span class="icon">${ICONS.firebase}</span><span>מסנכרן משמרות מהענן...</span></div>`
          : state.dashboardViewMode === 'calendar'
            ? renderCalendarGridView({
                viewYear: state.viewYear,
                viewMonth: state.viewMonth,
                shifts: payroll.shifts,
                settings: state.settings,
                todayYmd: today.ymd,
              })
            : filteredShifts.length === 0
              ? renderEmptyShiftsState(payroll.shifts.length > 0)
              : `<div class="shifts-list">
                  ${filteredShifts.map(renderShiftCard).join('')}
                </div>`
      }
    </section>

    <!-- Single Unified Analytics Card (Payslip / Rate Tiers / Weekly Cap) -->
    ${renderUnifiedAnalyticsCard(payroll)}

    <!-- Print-Only Full Monthly Payslip (renders cleanly on light paper regardless of active tab/theme) -->
    ${renderPrintOnlyPayslip(payroll)}
  `;
}

function formatSignedILS(amount) {
  const num = Number(amount || 0);
  if (Math.abs(num) < 0.005) return formatCurrencyILS(0);
  const formatted = formatCurrencyILS(Math.abs(num))
    .replace(/[\u200E\u200F\u202A-\u202E]/g, '')
    .trim();
  return `<bdi class="ltr-inline">${num < 0 ? '-' : '+'}${formatted}</bdi>`;
}

function renderPrintOnlyPayslip(payroll) {
  const s = payroll.settings;
  const isSecurity = s.employmentSector === 'security';
  const t = payroll.totals;
  const b = t.buckets;
  const net = payroll.netEstimate;
  const ls = payroll.leaveSummary || {};

  return `
    <section class="print-only-payslip" aria-hidden="true">
      <div class="print-header">
        <div>
          <h2>שכר+ · דוח שכר ותלוש משוער — ${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}</h2>
          <div>${isSecurity ? `ענף השמירה והאבטחה (${escapeHtml(payroll.activeMinWage.roleName)})` : 'עובד כללי במשק'} · תעריף בסיס: ${payroll.baseHourlyRate.toFixed(2)} ₪/ש׳</div>
        </div>
        <div>הופק בתאריך: ${getLocalTodayYMD()}</div>
      </div>

      <div class="print-summary-grid tabular">
        <div><span>ברוטו משוער:</span><strong>${formatCurrencyILS(t.grandTotalPay)}</strong></div>
        <div><span>נטו משוער בבנק:</span><strong>${formatCurrencyILS(net.netSalary)}</strong></div>
        <div><span>סה"כ שעות נטו:</span><strong>${formatMinutesToHM(t.totalNetMinutes)} ש׳</strong></div>
        <div><span>הפרשות מעסיק:</span><strong>${formatCurrencyILS(net.totalEmployerBenefits)}</strong></div>
      </div>

      <table class="law-table tabular" style="margin-bottom:14px">
        <thead>
          <tr><th>רכיב שכר / ניכוי</th><th>שעות / פירוט</th><th>סכום (₪)</th></tr>
        </thead>
        <tbody>
          <tr><td>רגילות 100%</td><td>${formatMinutesToHM(b.regular100.minutes)}</td><td>${formatCurrencyILS(b.regular100.pay)}</td></tr>
          <tr><td>נוספות 125%</td><td>${formatMinutesToHM(b.ot125.minutes)}</td><td>${formatCurrencyILS(b.ot125.pay)}</td></tr>
          <tr><td>נוספות 150%</td><td>${formatMinutesToHM(b.ot150.minutes)}</td><td>${formatCurrencyILS(b.ot150.pay)}</td></tr>
          <tr><td>שבת / חג 150%</td><td>${formatMinutesToHM(b.rest150.minutes)}</td><td>${formatCurrencyILS(b.rest150.pay)}</td></tr>
          <tr><td>שבת / חג 175%–200%</td><td>${formatMinutesToHM(b.rest175.minutes + b.rest200.minutes)}</td><td>${formatCurrencyILS(b.rest175.pay + b.rest200.pay)}</td></tr>
          ${t.globalOvertimePay > 0 ? `<tr><td>גמול שעות נוספות גלובלי</td><td>סעיף 26</td><td>${formatCurrencyILS(t.globalOvertimePay)}</td></tr>` : ''}
          ${t.travelPay > 0 ? `<tr><td>דמי נסיעות</td><td>${t.travelDaysWorked} ימים</td><td>${formatCurrencyILS(t.travelPay)}</td></tr>` : ''}
          ${t.havraaPay > 0 ? `<tr><td>דמי הבראה חודשיים</td><td>${payroll.havraa.days} ימים/שנה</td><td>${formatCurrencyILS(t.havraaPay)}</td></tr>` : ''}
          ${ls.vacationDays || ls.sickDays || ls.miluimDays ? `<tr><td>היעדרויות</td><td>חופשה: ${ls.vacationDays || 0} · מחלה: ${ls.sickDays || 0} · מילואים: ${ls.miluimDays || 0}</td><td>כלול בעבודה</td></tr>` : ''}
          <tr><td><strong>סה"כ ברוטו</strong></td><td></td><td><strong>${formatCurrencyILS(t.grandTotalPay)}</strong></td></tr>
          <tr><td>מס הכנסה (${s.creditPoints} נק׳)</td><td>מדרגה ${Math.round(net.marginalTaxRate * 100)}%</td><td>${formatSignedILS(-net.incomeTax)}</td></tr>
          <tr><td>ביטוח לאומי + בריאות</td><td>ב"ל ${formatCurrencyILS(net.nationalInsurance)} · בריאות ${formatCurrencyILS(net.healthTax)}</td><td>${formatSignedILS(-net.btlTotal)}</td></tr>
          <tr><td>פנסיה עובד + קה"ש עובד</td><td>פנסיה ${formatCurrencyILS(net.pensionEmployee)} · קה"ש ${formatCurrencyILS(net.khEmployee)}</td><td>${formatSignedILS(-(net.pensionEmployee + net.khEmployee))}</td></tr>
          <tr><td><strong>נטו משוער לבנק</strong></td><td></td><td><strong>${formatCurrencyILS(net.netSalary)}</strong></td></tr>
        </tbody>
      </table>

      <table class="law-table tabular">
        <thead>
          <tr><th>תאריך</th><th>יום</th><th>סוג / שעות</th><th>נטו</th><th>הערות</th><th>לתשלום</th></tr>
        </thead>
        <tbody>
          ${[...payroll.shifts]
            .sort((a, c) => a.startAbs - c.startAbs)
            .map((sh) => {
              const et = sh.entryType || 'work';
              const span = et === 'work' ? `${sh.startTime}–${sh.endTime}` : ENTRY_TYPE_MAP[et]?.shortLabel || et;
              return `<tr><td>${escapeHtml(sh.date)}</td><td>${HEBREW_DAYS_SHORT[sh.dateInfo.dayOfWeek]}</td><td>${escapeHtml(span)}</td><td>${formatMinutesToHM(sh.netMinutes)}</td><td>${escapeHtml(sh.note || '')}</td><td>${formatCurrencyILS(sh.totalPay)}</td></tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </section>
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
                  <span>${formatSignedILS(net.totalEmployerBenefits)}</span>
                </div>`
              : ''
          }
        </div>

        <div class="bucket-list tabular">
          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">מס הכנסה (מדרגה ${Math.round(net.marginalTaxRate * 100)}%)</div>
              <div class="payslip-deduction-meta">
                ${escapeHtml(s.creditPoints)} נק׳ זיכוי (${formatSignedILS(-net.creditPointsValue)})${
                  net.pensionTaxCredit45a > 0 ? ` · פנסיה 45א (${formatSignedILS(-net.pensionTaxCredit45a)})` : ''
                }
              </div>
            </div>
            <strong style="color:${net.incomeTax > 0 ? 'var(--md-tier-rest)' : 'var(--md-primary)'}">
              ${net.incomeTax > 0 ? formatSignedILS(-net.incomeTax) : formatCurrencyILS(0)}
            </strong>
          </div>

          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">ביטוח לאומי ובריאות</div>
              <div class="payslip-deduction-meta">ביטוח לאומי ${formatCurrencyILS(net.nationalInsurance)} · בריאות ${formatCurrencyILS(net.healthTax)}</div>
            </div>
            <strong>${formatSignedILS(-net.btlTotal)}</strong>
          </div>

          <div class="payslip-deduction-row ${!s.enablePension ? 'is-muted-row' : ''}">
            <div>
              <div style="font-weight:700">פנסיה (${s.enablePension ? `${escapeHtml(s.pensionEmployeePct)}%` : 'כבוי'})</div>
              <div class="payslip-deduction-meta">שכר קובע: ${formatCurrencyILS(net.pensionBase)}</div>
            </div>
            <strong>${net.pensionEmployee > 0 ? formatSignedILS(-net.pensionEmployee) : formatCurrencyILS(0)}</strong>
          </div>

          ${
            s.enableKerenHishtalmut
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">קרן השתלמות (${escapeHtml(s.khEmployeePct)}% עובד)</div>
                    <div class="payslip-deduction-meta">בסיס ${formatCurrencyILS(net.khBase)} · מעסיק ${formatSignedILS(net.employerKH)}${
                      net.khTaxableBenefit > 0 ? ` · זקיפת שווי ${formatCurrencyILS(net.khTaxableBenefit)}` : ''
                    }</div>
                  </div>
                  <strong>${formatSignedILS(-net.khEmployee)}</strong>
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
                      isSecurity && Number(s.minWeeklyShifts ?? 5) > 0 ? ` · ${w.shiftCount}/${Number(s.minWeeklyShifts ?? 5)} משמ׳` : ''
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
            <button type="button" role="tab" id="analytics-tab-payslip" aria-controls="analytics-tabpanel" aria-selected="${tab === 'payslip'}" class="m3-btn-group-item ${tab === 'payslip' ? 'active' : ''}" data-action="set-analytics-tab" data-subtab="payslip">תלוש נטו</button>
            <button type="button" role="tab" id="analytics-tab-tiers" aria-controls="analytics-tabpanel" aria-selected="${tab === 'tiers'}" class="m3-btn-group-item ${tab === 'tiers' ? 'active' : ''}" data-action="set-analytics-tab" data-subtab="tiers">מדרגות (${t.totalNetHours.toFixed(1)}ש׳)</button>
            <button type="button" role="tab" id="analytics-tab-weeks" aria-controls="analytics-tabpanel" aria-selected="${tab === 'weeks'}" class="m3-btn-group-item ${tab === 'weeks' ? 'active' : ''}" data-action="set-analytics-tab" data-subtab="weeks">תקן ${ww.weeklyCapHours}ש׳</button>
          </div>
          <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-payslip-audit" title="השווה תלוש זה מול המעסיק">
            <span class="icon" style="width:15px;height:15px">${ICONS.receipt}</span>
            <span>השווה תלוש</span>
          </button>
        </div>
      </div>

      <div id="analytics-tabpanel" role="tabpanel" aria-labelledby="analytics-tab-${tab}">
        ${bodyHtml}
      </div>
    </section>
  `;
}

function renderBucketRow(label, bucket, color) {
  const dimmed = bucket.minutes === 0 ? 'is-muted-row' : '';
  return `
    <div class="bucket-row ${dimmed}">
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
  const et = shift.entryType || 'work';
  const isLeave = et !== 'work';
  const badgeClass = isLeave
    ? `is-leave is-leave-${et}`
    : shift.restMinutesCount > 0 || shift.statutoryHolidayMinutesCount > 0 || shift.dayType === 'holiday' || shift.dayType === 'shabbat'
      ? 'is-rest'
      : shift.isNightShift
        ? 'is-night'
        : '';

  const tierPills =
    et === 'miluim'
      ? ''
      : et === 'sick'
        ? `<span class="tier-chip tabular"><bdi class="ltr-inline">${formatMinutesToHM(shift.netMinutes)} × ${Math.round((shift.sickPayRate ?? 0) * 100)}%</bdi></span>`
        : Object.values(shift.buckets)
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

  const isOptedOutPreferred = !isLeave && shift.preferredWorkEligible === false;
  const globalShuttle = Boolean(normalizeSettings(state.settings).useCompanyShuttle);
  const shuttleTag =
    !isLeave && shift.usedCompanyShuttle === true
      ? [{ label: 'הסעת חברה (0 ₪ נסיעות)', tone: 'neutral' }]
      : !isLeave && shift.usedCompanyShuttle === false && globalShuttle
        ? [{ label: 'הגעה עצמאית (נסיעות)', tone: 'neutral' }]
        : [];
  const displayTags = [
    ...(shift.tags || []),
    ...shuttleTag,
    ...(isOptedOutPreferred ? [{ label: 'לא נספר למועדפת', tone: 'neutral' }] : []),
  ];

  const titleLine = isLeave
    ? `<span class="shift-time-range">${escapeHtml(ENTRY_TYPE_MAP[et]?.label || et)}</span>
       ${
         et === 'miluim'
           ? `<span class="shift-net-pill">תגמול ביטוח לאומי (+1 יום מועדפת)</span>`
           : `<span class="shift-net-pill tabular">${formatMinutesToHM(shift.netMinutes)} ש׳ משולמות</span>`
       }`
    : `<span class="shift-time-range tabular"><bdi class="ltr-inline">${escapeHtml(shift.startTime)} – ${escapeHtml(shift.endTime)}${shift.crossesMidnight ? ' (+1)' : ''}</bdi></span>
       <span class="shift-net-pill tabular">${formatMinutesToHM(shift.netMinutes)} ש׳ נטו${shift.unpaidBreakMin > 0 ? ` · ניכוי ${shift.unpaidBreakMin} דק׳` : ''}</span>`;

  return `
    <article class="shift-card ${isLeave ? 'shift-card-leave' : ''}" data-shift-id="${escapeHtml(shift.id)}">
      <div class="shift-date-badge ${badgeClass}">
        <span class="shift-date-day tabular">${shift.dateInfo.day}</span>
        <span class="shift-date-dow">יום ${HEBREW_DAYS_SHORT[shift.dateInfo.dayOfWeek]}</span>
      </div>

      <div class="shift-main">
        <div class="shift-top-line">
          ${titleLine}
          ${shift.note ? `<span class="shift-note">${escapeHtml(shift.note)}</span>` : ''}
        </div>

        ${
          displayTags.length > 0
            ? `<div class="shift-tags">
                ${displayTags.map((tag) => `<span class="tag-pill ${tag.tone}">${escapeHtml(tag.label)}</span>`).join('')}
              </div>`
            : ''
        }

        ${tierPills ? `<div class="shift-tiers">${tierPills}</div>` : ''}
        ${warningsHtml}
      </div>

      <div class="shift-end-col">
        <div class="shift-pay tabular">${et === 'miluim' ? 'מילואים' : formatCurrencyILS(shift.totalPay)}</div>
        <div class="shift-actions">
          <button type="button" class="icon-btn" data-action="duplicate-shift" data-id="${escapeHtml(shift.id)}" title="שכפל משמרת" aria-label="שכפל משמרת">
            <span class="icon">${ICONS.copy}</span>
          </button>
          <button type="button" class="icon-btn" data-action="edit-shift" data-id="${escapeHtml(shift.id)}" title="ערוך משמרת" aria-label="ערוך משמרת">
            <span class="icon">${ICONS.edit}</span>
          </button>
          <button type="button" class="icon-btn" data-action="delete-shift" data-id="${escapeHtml(shift.id)}" title="מחק משמרת" aria-label="מחק משמרת">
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
      <h3>${hasUnfilteredShifts ? 'אין משמרות שתואמות לסינון או לחיפוש' : `אין משמרות לחודש ${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}`}</h3>
      <p class="card-subtitle" style="max-width:440px">
        ${
          hasUnfilteredShifts
            ? 'נסה לנקות את החיפוש או לעבור לסינון "הכל" כדי לראות את כל המשמרות בחודש.'
            : 'התחל להזין משמרות, השתמש בהזנה המרובה לשיבוץ שבועי מהיר, הפעל את השעון החי או טען שבוע לדוגמה.'
        }
      </p>
      <div class="chip-row" style="justify-content:center">
        ${
          hasUnfilteredShifts
            ? `<button type="button" class="m3-btn m3-btn-tonal" data-action="reset-shift-filters">הצג את כל המשמרות</button>`
            : `<button type="button" class="m3-btn m3-btn-filled" data-action="open-add-shift">
                 <span class="icon">${ICONS.add}</span>
                 <span>הוסף משמרת ראשונה</span>
               </button>
               <button type="button" class="m3-btn m3-btn-tonal" data-action="open-bulk-add">
                 <span class="icon">${ICONS.layers}</span>
                 <span>הזנה מרובה</span>
               </button>
               <button type="button" class="m3-btn m3-btn-outlined" data-action="load-samples">טען משמרות לדוגמה</button>`
        }
      </div>
    </div>
  `;
}

/* ==========================================================================
   Settings View
   ========================================================================== */

function isAccordionOpen(id, defaultOpen = false) {
  if (state.openAccordions.has(id)) return true;
  if (state.openAccordions.has(`!${id}`)) return false;
  return defaultOpen;
}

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
  const customTemplates = Array.isArray(state.customTemplates) ? state.customTemplates : [];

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
      Number(s.minWeeklyShifts ?? 5) !== 5);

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
          <div class="m3-btn-group m3-btn-group-grid-2" role="group" aria-label="בחירת ענף תעסוקה">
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
              <label class="field-label" for="input-min-weekly-shifts">יעד משמרות שבועי בהסכם (0 = ללא יעד)</label>
              <input id="input-min-weekly-shifts" class="m3-input tabular" type="number" min="0" max="7" step="1" value="${Number(s.minWeeklyShifts ?? 5)}" data-setting-input="minWeeklyShifts" />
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
          <span class="tag-pill primary tabular nowrap">${effRate.toFixed(2)} ₪/שעה</span>
        </div>

        <div class="field-group">
          <label class="field-label">שיטת הזנת שכר</label>
          <div class="m3-btn-group m3-btn-group-grid-2" role="group">
            <button type="button" class="m3-btn-group-item ${s.wageType === 'hourly' ? 'active' : ''}" data-action="setting-set" data-key="wageType" data-val="hourly">שכר שעתי (₪/שעה)</button>
            <button type="button" class="m3-btn-group-item ${s.wageType === 'monthly' ? 'active' : ''}" data-action="setting-set" data-key="wageType" data-val="monthly">שכר חודשי ברוטו</button>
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
            <input id="input-hourly-rate" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="100000" value="${escapeHtml(s.hourlyRate)}" data-setting-input="hourlyRate" />
          </div>`
            : `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-monthly-salary">שכר חודשי ברוטו (₪)</label>
              <input id="input-monthly-salary" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="10000000" value="${escapeHtml(s.monthlySalary)}" data-setting-input="monthlySalary" />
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
            ? `<div class="error-box" role="alert">שים לב: שכר הבסיס (${effRate.toFixed(2)} ₪/ש׳) נמוך מ${escapeHtml(activeMinWage.label)} (${activeMinWage.hourly.toFixed(2)} ₪/ש׳ · ${activeMinWage.periodLabel}).</div>`
            : ''
        }

        <div class="m3-switch-row">
          <div>
            <div class="field-label">הגעה בהסעות החברה כברירת מחדל (סעיף 17)</div>
            <div class="field-hint">בהסעת חברה אין זכאות לדמי נסיעות או פנסיית נסיעות · ניתן לשנות נקודתית בכל משמרת</div>
          </div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.useCompanyShuttle ? 'true' : 'false'}" data-action="toggle-setting" data-key="useCompanyShuttle" aria-label="הגעה בהסעות החברה"></button>
        </div>

        <div class="field-row-2 ${s.useCompanyShuttle ? 'is-muted-row' : ''}">
          <div class="field-group">
            <label class="field-label" for="input-travel-daily">דמי נסיעות ליום עבודה (₪)</label>
            <input id="input-travel-daily" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="10000" value="${escapeHtml(s.travelDaily)}" data-setting-input="travelDaily" />
            <span class="field-hint">${s.useCompanyShuttle ? 'מושהה כברירת מחדל (הסעת חברה פעילה)' : `תקרה יומית: 22.60 ₪ ליום${isSecurity ? ' · 5%+5% פנסיה' : ''}`}</span>
          </div>
          <div class="field-group">
            <label class="field-label" for="input-travel-cap">תקרת נסיעות חודשית (₪, 0 = ללא)</label>
            <input id="input-travel-cap" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="100000" value="${escapeHtml(s.travelMonthlyCap)}" data-setting-input="travelMonthlyCap" />
            <span class="field-hint">למשל מחיר חופשי חודשי</span>
          </div>
        </div>

        <details class="m3-accordion" data-accordion-id="set-global-ot" ${isAccordionOpen('set-global-ot', Number(s.globalOvertimePay || 0) > 0) ? 'open' : ''}>
          <summary>גמול שעות נוספות גלובליות (אופציונלי — סעיף 26)</summary>
          <div class="m3-accordion-body">
            <div class="field-group" style="margin-bottom:0">
              <label class="field-label" for="input-global-ot">גמול שעות נוספות גלובלי חודשי (₪ ברוטו, 0 = לפי שעות בפועל)</label>
              <input id="input-global-ot" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="1000000" value="${Number(s.globalOvertimePay || 0)}" data-setting-input="globalOvertimePay" />
              <span class="field-hint">רלוונטי רק אם סוכם בכתב על גמול ש"נ גלובלי (סעיף 26). מתווסף לברוטו ולפנסיה (7%/7.5%/6%) בחודשים עם שעות עבודה בפועל.</span>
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
          <div class="m3-btn-group m3-btn-group-grid-2" role="group">
            <button type="button" class="m3-btn-group-item ${s.workweekType === '5_days_9h' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days_9h">5 ימים · 9ש׳/יום (42ש׳)</button>
            <button type="button" class="m3-btn-group-item ${s.workweekType === '5_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days">5 ימים · 8.6/7.6ש׳</button>
            <button type="button" class="m3-btn-group-item ${s.workweekType === '5_days_40h' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days_40h">ציבורי · 40ש׳</button>
            <button type="button" class="m3-btn-group-item ${s.workweekType === '6_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="6_days">6 ימים · 42ש׳</button>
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
                <button type="button" class="m3-btn-group-item ${Number(s.shortenedDay) === d ? 'active' : ''}" data-action="setting-set" data-key="shortenedDay" data-val="${d}" data-type="number">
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
                const todayYmd = getLocalTodayYMD();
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

        <details class="m3-accordion" data-accordion-id="set-shabbat-adv" ${isAccordionOpen('set-shabbat-adv') ? 'open' : ''}>
          <summary>הגדרות שבת וחגים מתקדמות</summary>
          <div class="m3-accordion-body">
            <div class="field-row-2">
              <div class="field-group">
                <label class="field-label">יום המנוחה השבועי</label>
                <div class="m3-btn-group m3-btn-group-grid-3" role="group">
                  <button type="button" class="m3-btn-group-item ${s.restDay === 'saturday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="saturday">שבת</button>
                  <button type="button" class="m3-btn-group-item ${s.restDay === 'friday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="friday">שישי</button>
                  <button type="button" class="m3-btn-group-item ${s.restDay === 'sunday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="sunday">ראשון</button>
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
              <div class="m3-btn-group m3-btn-group-grid-2" role="group">
                <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode !== 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="auto" id="btn-shabbat-auto">אוטומטי לפי עיר</button>
                <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode === 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="manual" id="btn-shabbat-manual">שעה קבועה ידנית</button>
              </div>
            </div>

            <div class="m3-switch-row" style="margin-bottom:0">
              <div>
                <div class="field-label">זיהוי אוטומטי של 9 ימי החג הממלכתיים</div>
                <div class="field-hint">ראש השנה, כיפור, סוכות, פסח, עצמאות ושבועות</div>
              </div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.autoDetectHolidays !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoDetectHolidays" aria-label="זיהוי אוטומטי של חגים"></button>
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
          <span class="tag-pill secondary tabular nowrap"><bdi class="ltr-inline">-${formatCurrencyILS(Number(s.creditPoints || 0) * ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY)}</bdi>/ח׳</span>
        </div>

        <div class="field-group">
          <label class="field-label" for="input-credit-points">נקודות זיכוי ממס הכנסה</label>
          <div class="chip-row" style="margin-bottom:6px">
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.25 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.25" data-type="number">גבר (2.25)</button>
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.75 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.75" data-type="number">אישה (2.75)</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="2">+2 משוחרר/ת</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="1">+1 תואר</button>
          </div>
          <input id="input-credit-points" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="50" value="${escapeHtml(s.creditPoints)}" data-setting-input="creditPoints" />
        </div>

        <div class="m3-switch-row">
          <div>
            <div class="field-label">${isSecurity ? 'פנסיה מוגדלת באבטחה (7% עובד · 7.5% מעסיק)' : 'הפרשת חובה לפנסיה (6% עובד · 6.5% מעסיק)'}</div>
            <div class="field-hint">כולל זיכוי מס 35% לפי סעיף 45א</div>
          </div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.enablePension ? 'true' : 'false'}" data-action="toggle-setting" data-key="enablePension" aria-label="הפעל הפרשת פנסיה"></button>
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
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.enableKerenHishtalmut ? 'true' : 'false'}" data-action="toggle-setting" data-key="enableKerenHishtalmut" aria-label="קרן השתלמות"></button>
        </div>

        <details class="m3-accordion" data-accordion-id="set-pension-adv" ${isAccordionOpen('set-pension-adv') ? 'open' : ''}>
          <summary>אחוזי הפרשה ובסיס פנסיה / קה"ש</summary>
          <div class="m3-accordion-body">
            ${
              s.enablePension
                ? `<div class="field-row-2">
                     <div class="field-group">
                       <label class="field-label" for="input-pension-pct">אחוז עובד לפנסיה (%)</label>
                       <input id="input-pension-pct" class="m3-input tabular" type="number" step="any" inputmode="decimal" min="0" max="100" value="${escapeHtml(s.pensionEmployeePct)}" data-setting-input="pensionEmployeePct" />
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
                     <button type="button" class="m3-switch" role="switch" aria-checked="${s.khCapToExempt ? 'true' : 'false'}" data-action="toggle-setting" data-key="khCapToExempt" aria-label="הגבלת קה״ש לתקרה הפטורה"></button>
                   </div>`
                : ''
            }
          </div>
        </details>
      </section>

      <!-- Card 4: Appearance, Templates, Backup & Cloud -->
      <section class="surface-card">
        <div class="card-header">
          <div>
            <h2>עיצוב, גיבוי, תבניות וענן</h2>
            <div class="card-subtitle">פלטת צבעים, גיבוי JSON מלא, תבניות אישיות וחיבור Firebase</div>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label">פלטת צבעים (Material 3 Expressive)</label>
          <div class="palette-grid">
            ${PALETTES.map(
              (p) => `
              <button type="button" class="palette-option ${s.themePalette === p.id ? 'active' : ''}" aria-pressed="${s.themePalette === p.id}" data-action="setting-set" data-key="themePalette" data-val="${p.id}">
                <span class="palette-dots">
                  ${p.colors.map((c) => `<span class="palette-dot" style="background:${c}"></span>`).join('')}
                </span>
                <span>${p.name}</span>
              </button>`,
            ).join('')}
          </div>
        </div>

        <div class="chip-row" style="margin-bottom:12px">
          <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-auth" data-mode="${state.firebaseSource === 'env' ? (state.user ? 'account' : 'login') : 'config'}">
            <span class="icon">${ICONS.firebase}</span>
            <span>${state.firebaseSource === 'env' ? (state.user ? 'חשבון Firebase' : 'התחבר עם Google') : 'הגדרת Firebase'}</span>
          </button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="toggle-theme">
            <span class="icon">${s.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
            <span>${s.colorScheme === 'dark' ? 'מצב בהיר' : 'מצב כהה'}</span>
          </button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-json-backup">
            <span class="icon">${ICONS.download}</span>
            <span>גיבוי JSON</span>
          </button>
          <label class="m3-btn m3-btn-outlined m3-btn-sm" style="cursor:pointer">
            <span class="icon">${ICONS.upload}</span>
            <span>שחזור JSON</span>
            <input type="file" accept=".json,application/json" id="input-json-restore" class="sr-only" />
          </label>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="load-samples">טען דוגמה</button>
        </div>

        ${
          customTemplates.length > 0
            ? `<div class="field-group" style="margin-bottom:10px">
                <span class="field-label">תבניות משמרת אישיות (${customTemplates.length}/12)</span>
                <div class="chip-row">
                  ${customTemplates
                    .map(
                      (tpl) => `
                    <span class="template-chip-wrap">
                      <span class="m3-chip active">${escapeHtml(tpl.name)} · <bdi class="ltr-inline">${escapeHtml(tpl.startTime)}–${escapeHtml(tpl.endTime)}</bdi></span>
                      <button type="button" class="template-chip-del" data-action="delete-custom-template" data-id="${escapeHtml(tpl.id)}" aria-label="מחק תבנית ${escapeHtml(tpl.name)}">×</button>
                    </span>`,
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }

        <details class="m3-accordion" data-accordion-id="set-breaks-adv" ${isAccordionOpen('set-breaks-adv') ? 'open' : ''}>
          <summary>הגדרות הפסקות, תוספת לילה וחוק 8 שעות</summary>
          <div class="m3-accordion-body">
            <div class="field-row-2">
              <div class="field-group">
                <label class="field-label" for="input-default-break">הפסקה כברירת מחדל (דק׳)</label>
                <input id="input-default-break" class="m3-input tabular" type="number" min="0" max="1440" step="1" inputmode="numeric" value="${escapeHtml(s.defaultBreakMinutes)}" data-setting-input="defaultBreakMinutes" />
              </div>
              <div class="field-group">
                <label class="field-label" for="input-night-bonus">תוספת הסכמית ללילה (%)</label>
                <input id="input-night-bonus" class="m3-input tabular" type="number" min="0" max="200" step="any" inputmode="decimal" value="${escapeHtml(s.nightBonusPercent)}" data-setting-input="nightBonusPercent" />
              </div>
            </div>

            <div class="m3-switch-row">
              <div>
                <div class="field-label">הפסקה בתשלום כברירת מחדל</div>
                <div class="field-hint">${isSecurity ? 'מומלץ באבטחה כשאין אפשרות לעזוב עמדה' : 'כאשר המעסיק משלם על ההפסקה'}</div>
              </div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.breakPaid ? 'true' : 'false'}" data-action="toggle-setting" data-key="breakPaid" aria-label="הפסקה בתשלום"></button>
            </div>

            <div class="m3-switch-row">
              <div>
                <div class="field-label">חוק 8 שעות מנוחה בין משמרות</div>
                <div class="field-hint">פחות מ-8ש׳ הפסקה מאוחד לשעות נוספות</div>
              </div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.enforce8hRestRule ? 'true' : 'false'}" data-action="toggle-setting" data-key="enforce8hRestRule" aria-label="חוק 8 שעות מנוחה"></button>
            </div>

            <div class="m3-switch-row" style="margin-bottom:${!isSecurity ? '8px' : '0'}">
              <div>
                <div class="field-label">ניכוי הפסקה אוטומטי (30 דק׳) מעל 6 שעות</div>
                <div class="field-hint">${isSecurity ? 'מומלץ כבוי באבטחה' : 'כשלא הוזנה הפסקה ידנית'}</div>
              </div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.autoBreakOver6h ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoBreakOver6h" aria-label="ניכוי הפסקה אוטומטי"></button>
            </div>

            ${
              !isSecurity
                ? `<div class="m3-switch-row" style="margin-bottom:0">
                     <div>
                       <div class="field-label">עבודת כפיים (התראת הפסקה מעל 6 ש׳)</div>
                       <div class="field-hint">שאינה כפיים: התראה מעל 9 ש׳ (5 ימים) או 8 ש׳ (6 ימים)</div>
                     </div>
                     <button type="button" class="m3-switch" role="switch" aria-checked="${s.isManualLabor ? 'true' : 'false'}" data-action="toggle-setting" data-key="isManualLabor" aria-label="עבודת כפיים"></button>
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
   Modals: Shift Add/Edit, Bulk Add, Confirm, Firebase Auth / Config
   ========================================================================== */

function renderModal(wasModalOpen) {
  if (!state.modal) return '';
  const rerenderClass = wasModalOpen ? 'is-rerender' : '';
  if (state.modal.type === 'shift') return renderShiftModal(state.modal.shift, rerenderClass);
  if (state.modal.type === 'bulk') {
    const html = renderBulkShiftModal({
      bulk: state.modal.bulk,
      settings: state.settings,
      existingShifts: state.shifts,
      customTemplates: state.customTemplates,
    });
    return wasModalOpen
      ? html.replace('class="modal-backdrop"', 'class="modal-backdrop is-rerender"').replace('class="modal-sheet ', 'class="modal-sheet is-rerender ')
      : html;
  }
  if (state.modal.type === 'confirm') return renderConfirmModal(state.modal, rerenderClass);
  if (state.modal.type === 'auth') return renderAuthModal(state.modal.mode, rerenderClass);
  return '';
}

function renderConfirmModal(m, rerenderClass) {
  return `
    <div class="modal-backdrop ${rerenderClass}" data-action="close-modal-backdrop">
      <div class="modal-sheet ${rerenderClass}" style="max-width:440px" role="alertdialog" aria-modal="true" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-desc">
        <div class="modal-header">
          <h2 id="confirm-modal-title">${escapeHtml(m.title)}</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור">
            <span class="icon">${ICONS.close}</span>
          </button>
        </div>
        <p id="confirm-modal-desc" class="card-subtitle" style="font-size:0.94rem;margin-bottom:18px;line-height:1.55">${escapeHtml(m.message)}</p>
        <div class="modal-actions">
          <button type="button" class="m3-btn m3-btn-outlined" data-action="close-modal">ביטול</button>
          <button type="button" class="m3-btn ${m.tone === 'primary' ? 'm3-btn-filled' : 'm3-btn-danger'}" data-action="confirm-modal-ok" id="btn-confirm-ok">
            <span>${escapeHtml(m.confirmLabel || 'אישור')}</span>
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderShiftHolidayCallout(shift) {
  if (!shift.date || !isValidYMDString(shift.date)) return '';
  if ((shift.entryType || 'work') !== 'work') return '';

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

function renderShiftModal(shift, rerenderClass) {
  const norm = normalizeSettings(state.settings);
  const preview = previewSingleShift(normalizeShiftForPreview(shift), state.shifts, state.settings);
  const isEdit = Boolean(shift.id);
  const isSecurity = norm.employmentSector === 'security';
  const defaultRate = getEffectiveHourlyRate(state.settings);
  const defaultRateDisplay = Number.isInteger(defaultRate) ? String(defaultRate) : defaultRate.toFixed(2);
  const recentCustomRates = getRecentCustomRates();
  const entryType = shift.entryType || 'work';
  const isWork = entryType === 'work';
  const isMiluim = entryType === 'miluim';

  const builtInTemplates = getBuiltInShiftTemplates(norm);
  const customTemplates = Array.isArray(state.customTemplates) ? state.customTemplates : [];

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

  const noteLen = String(shift.note || '').length;

  return `
    <div class="modal-backdrop ${rerenderClass}" data-action="close-modal-backdrop">
      <div class="modal-sheet ${rerenderClass}" role="dialog" aria-modal="true" aria-labelledby="shift-modal-title">
        <div class="modal-header">
          <h2 id="shift-modal-title">${isEdit ? 'עריכת רישום משמרת' : 'הוספת משמרת / היעדרות'}</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור">
            <span class="icon">${ICONS.close}</span>
          </button>
        </div>

        <form id="shift-form">
          ${state.modal?.error ? `<div class="error-box" role="alert">${escapeHtml(state.modal.error)}</div>` : ''}

          <!-- Entry Type Selector (Work vs Paid Leave) -->
          <div class="field-group">
            <span class="field-label">סוג יום</span>
            <div class="m3-btn-group m3-btn-group-grid-5" role="group" aria-label="בחירת סוג רישום">
              ${Object.values(ENTRY_TYPES)
                .map(
                  (et) => `
                <button
                  type="button"
                  class="m3-btn-group-item ${entryType === et.id ? 'active' : ''}"
                  data-action="shift-entry-type"
                  data-val="${et.id}"
                >${escapeHtml(et.shortLabel)}</button>`,
                )
                .join('')}
            </div>
          </div>

          ${
            isWork
              ? `
          <!-- Quick Shift Templates (Built-in + Saved Custom) -->
          <div class="field-group">
            <span class="field-label">${isSecurity ? 'תבניות אבטחה ותבניות אישיות' : 'תבניות מהירות ואישיות'}</span>
            <div class="chip-row">
              ${builtInTemplates
                .map(
                  (tpl) =>
                    `<button type="button" class="m3-chip" data-action="apply-template" data-start="${tpl.startTime}" data-end="${tpl.endTime}" data-break="${tpl.breakMinutes}" data-break-paid="${tpl.breakPaid ? 'true' : 'false'}">${escapeHtml(tpl.name)} <bdi class="ltr-inline">${tpl.startTime}–${tpl.endTime}</bdi></button>`,
                )
                .join('')}
              ${customTemplates
                .map(
                  (tpl) => `
                <button type="button" class="m3-chip active" data-action="apply-custom-template" data-id="${escapeHtml(tpl.id)}">
                  <span class="icon" style="width:14px;height:14px">${ICONS.bookmark}</span>
                  <span>${escapeHtml(tpl.name)}</span>
                  <bdi class="ltr-inline">${escapeHtml(tpl.startTime)}–${escapeHtml(tpl.endTime)}</bdi>
                </button>`,
                )
                .join('')}
            </div>
          </div>`
              : `
          <div class="insight-banner info" style="margin-bottom:12px">
            <span class="icon">${ICONS.info}</span>
            <div>
              <strong>${escapeHtml(ENTRY_TYPE_MAP[entryType]?.label || entryType)}</strong>
              <span>${
                entryType === 'sick'
                  ? 'דמי מחלה לפי חוק: יום 1 (0%), ימים 2–3 (50%), יום 4 ואילך ברצף (100%). ימים עוקבים מזוהים אוטומטית.'
                  : entryType === 'miluim'
                    ? 'ימי מילואים מאריכים אוטומטית את חלון ה-24 חודשים למענק עבודה מועדפת (יום מול יום).'
                    : entryType === 'holiday_pay'
                      ? 'דמי חג (100% שכר רגיל ללא נסיעות).'
                      : 'יום חופשה שנתית בתשלום (100% שכר רגיל, ללא דמי נסיעות).'
              }</span>
            </div>
          </div>`
          }

          <div class="field-group">
            <label class="field-label" for="shift-date">תאריך</label>
            <input id="shift-date" class="m3-input tabular" type="date" required value="${escapeHtml(shift.date)}" data-shift-field="date" />
          </div>

          <div id="shift-holiday-callout">${renderShiftHolidayCallout(shift)}</div>

          ${
            isWork
              ? `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="shift-start">שעת התחלה</label>
              <input id="shift-start" class="m3-input tabular" type="time" required value="${escapeHtml(shift.startTime)}" data-shift-field="startTime" />
            </div>
            <div class="field-group">
              <label class="field-label" for="shift-end">שעת סיום (תומך במעבר חצות)</label>
              <input id="shift-end" class="m3-input tabular" type="time" required value="${escapeHtml(shift.endTime)}" data-shift-field="endTime" />
            </div>
          </div>`
              : !isMiluim
                ? `
          <div class="field-group">
            <label class="field-label" for="shift-paid-hours">שעות משולמות ליום (תקן יום עבודה)</label>
            <input id="shift-paid-hours" class="m3-input tabular" type="number" min="0.5" max="24" step="any" inputmode="decimal" required value="${escapeHtml(shift.paidHours ?? getDefaultLeaveDayHours(norm))}" data-shift-field="paidHours" />
            <span class="field-hint">ברירת מחדל: ${getDefaultLeaveDayHours(norm)} שעות לפי מתכונת העבודה שלך.</span>
          </div>`
                : ''
          }

          <div class="field-group">
            <label class="field-label" for="shift-note">
              <span>הערה (אופציונלי)</span>
              <span class="field-hint tabular" id="shift-note-counter">${noteLen}/1000</span>
            </label>
            <input id="shift-note" class="m3-input" type="text" maxlength="1000" placeholder="${isSecurity ? 'למשל: עמדת שער ראשי, סיור, מטווח, החלפה...' : 'למשל: משמרת צהריים, כוננות, החלפה...'}" value="${escapeHtml(shift.note || '')}" data-shift-field="note" />
          </div>

          ${
            isWork
              ? `
          <details class="m3-accordion" style="margin-bottom:14px" ${hasShiftOverrides ? 'open' : ''}>
            <summary>אפשרויות נוספות (הפסקה, שכר שונה, הסעה, סיווג יום, תבנית ומועדפת)</summary>
            <div class="m3-accordion-body">
              <div class="field-row-2">
                <div class="field-group">
                  <label class="field-label" for="shift-break">הפסקה (דקות)</label>
                  <input id="shift-break" class="m3-input tabular" type="number" min="0" max="240" step="1" inputmode="numeric" value="${Number(shift.breakMinutes || 0)}" data-shift-field="breakMinutes" />
                </div>
                <div class="field-group">
                  <label class="field-label">סוג הפסקה</label>
                  <div class="m3-btn-group m3-btn-group-grid-2">
                    <button type="button" class="m3-btn-group-item ${!shift.breakPaid ? 'active' : ''}" data-action="shift-break-paid" data-val="false">לא בתשלום</button>
                    <button type="button" class="m3-btn-group-item ${shift.breakPaid ? 'active' : ''}" data-action="shift-break-paid" data-val="true">בתשלום</button>
                  </div>
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">שכר בסיס למשמרת זו</label>
                <div class="m3-btn-group m3-btn-group-grid-2" role="group" aria-label="בחירת שכר בסיס למשמרת">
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
                    <input id="shift-custom-rate" class="m3-input tabular" type="number" min="1" max="100000" step="any" inputmode="decimal" required placeholder="הזן שכר שעתי בסיסי למשמרת (₪)" value="${escapeHtml(shift.customHourlyRate ?? '')}" data-shift-field="customHourlyRate" />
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
                <div class="m3-btn-group m3-btn-group-grid-3" role="group" aria-label="אופן הגעה למשמרת">
                  <button type="button" class="m3-btn-group-item ${shuttleMode === 'default' ? 'active' : ''}" data-action="shift-company-shuttle" data-val="default">
                    ברירת מחדל (${norm.useCompanyShuttle ? 'הסעה' : 'נסיעות'})
                  </button>
                  <button type="button" class="m3-btn-group-item ${shuttleMode === 'true' ? 'active' : ''}" data-action="shift-company-shuttle" data-val="true">
                    הסעת חברה (0 ₪)
                  </button>
                  <button type="button" class="m3-btn-group-item ${shuttleMode === 'false' ? 'active' : ''}" data-action="shift-company-shuttle" data-val="false">
                    הגעה עצמאית
                  </button>
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">סיווג יום</label>
                <div class="m3-btn-group m3-btn-group-grid-5" role="group" aria-label="סיווג יום המשמרת">
                  ${[
                    { id: 'regular', label: 'אוטומטי' },
                    { id: 'holiday_eve', label: 'ערב חג' },
                    { id: 'holiday', label: 'חג 150%+' },
                    { id: 'shabbat', label: 'שבת 150%+' },
                    { id: 'weekday_only', label: 'חול בלבד' },
                  ]
                    .map(
                      (dt) => `
                    <button type="button" class="m3-btn-group-item ${shift.dayType === dt.id ? 'active' : ''}" data-action="shift-day-type" data-val="${dt.id}">
                      ${dt.label}
                    </button>`,
                    )
                    .join('')}
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">ספירה למענק עבודה מועדפת</label>
                <div class="m3-btn-group m3-btn-group-grid-2" role="group" aria-label="האם לספור משמרת זו למענק עבודה מועדפת">
                  <button type="button" class="m3-btn-group-item ${shift.preferredWorkEligible !== false ? 'active' : ''}" data-action="shift-preferred-eligible" data-val="true">
                    כן — ספור למועדפת
                  </button>
                  <button type="button" class="m3-btn-group-item ${shift.preferredWorkEligible === false ? 'active' : ''}" data-action="shift-preferred-eligible" data-val="false">
                    לא — החרג מהמענק
                  </button>
                </div>
              </div>

              <div class="bulk-save-template-row" style="margin-bottom:0">
                <input
                  id="shift-template-name"
                  class="m3-input"
                  type="text"
                  maxlength="40"
                  placeholder="שמור משמרת זו כתבנית (שם תבנית)..."
                  value="${escapeHtml(state.modal?.templateName || '')}"
                  data-shift-modal-meta="templateName"
                />
                <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="shift-save-template">
                  <span class="icon">${ICONS.bookmark}</span>
                  <span>שמור תבנית</span>
                </button>
              </div>
            </div>
          </details>`
              : ''
          }

          <!-- Instant Live Calculation Preview -->
          <div class="modal-preview-box" id="shift-live-preview">
            ${renderShiftPreviewInner(preview)}
          </div>

          <div class="modal-actions modal-actions-sticky">
            <button type="button" class="m3-btn m3-btn-outlined" data-action="close-modal">ביטול</button>
            <button type="submit" class="m3-btn m3-btn-filled" id="btn-save-shift" ${state.isSavingShift ? 'disabled' : ''}>
              <span class="icon">${ICONS.check}</span>
              <span>${state.isSavingShift ? 'שומר...' : isEdit ? 'שמור שינויים' : 'שמור משמרת'}</span>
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
  const et = preview.entryType || 'work';
  const pills =
    et === 'miluim'
      ? ''
      : et === 'sick'
        ? `<span class="tag-pill warning tabular"><bdi class="ltr-inline">${formatMinutesToHM(preview.netMinutes)} × ${Math.round((preview.sickPayRate ?? 0) * 100)}%</bdi></span>`
        : Object.values(preview.buckets)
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
        <div style="font-size:0.8rem;font-weight:700;opacity:0.82">חישוב צפוי לרישום זה</div>
        <div class="tabular" style="font-size:0.86rem;font-weight:600">
          ${
            et === 'miluim'
              ? 'יום מילואים · מאריך את חלון המועדפת ביום אחד'
              : et !== 'work'
                ? `${formatMinutesToHM(preview.netMinutes)} שעות משולמות · ${preview.baseHourlyRate.toFixed(2)} ₪/ש׳`
                : `${formatMinutesToHM(preview.netMinutes)} שעות נטו · תקן יומי ${(preview.activeThresholdMin / 60).toFixed(1)} ש׳ · ${preview.baseHourlyRate.toFixed(2)} ₪/ש׳`
          }
        </div>
      </div>
      <div class="modal-preview-pay tabular">${et === 'miluim' ? 'מילואים' : formatCurrencyILS(preview.totalPay)}</div>
    </div>
    <div class="shift-tags">
      ${preview.tags.map((tag) => `<span class="tag-pill ${tag.tone}">${escapeHtml(tag.label)}</span>`).join('')}
      ${pills}
    </div>
    ${warningsHtml}
  `;
}

function renderAuthModal(mode, rerenderClass) {
  const { config, source } = getActiveFirebaseConfig();

  if (state.user && mode !== 'config') {
    const u = state.user;
    const safePhoto = safeHttpsUrl(u.photoURL);
    return `
      <div class="modal-backdrop ${rerenderClass}" data-action="close-modal-backdrop">
        <div class="modal-sheet ${rerenderClass}" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
          <div class="modal-header">
            <h2 id="auth-modal-title">חשבון Firebase מחובר</h2>
            <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור"><span class="icon">${ICONS.close}</span></button>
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
  const textareaValue = state.authDraftConfig || (config ? JSON.stringify(config, null, 2) : '');

  return `
    <div class="modal-backdrop ${rerenderClass}" data-action="close-modal-backdrop">
      <div class="modal-sheet ${rerenderClass}" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
        <div class="modal-header">
          <h2 id="auth-modal-title">${effectiveMode === 'config' ? 'הגדרת חיבור Firebase' : 'התחברות עם Google'}</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור"><span class="icon">${ICONS.close}</span></button>
        </div>

        ${
          source === 'env'
            ? ''
            : `
          <div class="m3-btn-group m3-btn-group-grid-2" style="width:100%;margin-bottom:16px">
            <button type="button" class="m3-btn-group-item ${effectiveMode === 'login' ? 'active' : ''}" data-action="auth-switch-mode" data-mode="login">התחברות</button>
            <button type="button" class="m3-btn-group-item ${effectiveMode === 'config' ? 'active' : ''}" data-action="auth-switch-mode" data-mode="config">חיבור פרויקט</button>
          </div>`
        }

        ${state.authError ? `<div class="error-box" role="alert">${escapeHtml(state.authError)}</div>` : ''}
        ${state.authMessage ? `<div class="success-box" role="status">${escapeHtml(state.authMessage)}</div>` : ''}

        ${
          effectiveMode === 'config'
            ? `
          <p class="card-subtitle" style="margin-bottom:12px">
            העתק את אובייקט <code>firebaseConfig</code> מ-<strong>Firebase Console → Project Settings → Your apps</strong> והדבק כאן (אפשר גם להגדיר בקובץ <code>.env</code>).
          </p>
          <form id="firebase-config-form">
            <div class="field-group">
              <label class="field-label" for="firebase-config-textarea">אובייקט firebaseConfig (JSON או JS)</label>
              <textarea id="firebase-config-textarea" class="m3-textarea" placeholder='{\n  "apiKey": "AIza...",\n  "authDomain": "my-app.firebaseapp.com",\n  "projectId": "my-app",\n  "appId": "1:123:web:abc"\n}'>${escapeHtml(textareaValue)}</textarea>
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

function renderLazyErrorOrLoading(tabKey, icon, loadingText) {
  if (state.lazyError[tabKey]) {
    return `
      <div class="lazy-loading-box" style="flex-direction:column;gap:12px">
        <span class="icon">${ICONS.warning}</span>
        <span>${escapeHtml(state.lazyError[tabKey])}</span>
        <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="retry-lazy-tab" data-tab="${tabKey}">נסה שוב</button>
      </div>
    `;
  }
  return `<div class="lazy-loading-box"><span class="icon">${icon}</span><span>${loadingText}</span></div>`;
}

/* ==========================================================================
   Main Render & Event Delegation
   ========================================================================== */

function render() {
  applyThemeAttributes();

  const root = document.getElementById('app');
  const existingModalSheet = root.querySelector('.modal-sheet');
  const wasModalOpen = Boolean(existingModalSheet);
  const prevModalScrollTop = existingModalSheet ? existingModalSheet.scrollTop : 0;

  let viewHtml;
  try {
    if (state.tab === 'preferred') {
      if (lazyViews.preferred) {
        viewHtml = lazyViews.preferred(getPreferredWorkSummary(), state.openAccordions);
      } else {
        ensureLazyTab('preferred');
        viewHtml = renderLazyErrorOrLoading('preferred', ICONS.award, 'טוען מד עבודה מועדפת...');
      }
    } else if (state.tab === 'annual') {
      if (lazyViews.annual) {
        viewHtml = lazyViews.annual({
          shifts: state.shifts,
          settings: state.settings,
          annualYear: state.annualYear,
          annualSubTab: state.annualSubTab,
          auditYear: state.auditYear,
          auditMonth: state.auditMonth,
          auditInputs: state.payslipAudit,
        });
      } else {
        ensureLazyTab('annual');
        viewHtml = renderLazyErrorOrLoading('annual', ICONS.chart, 'טוען סיכום שנתי (106) ובדיקת תלוש...');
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
        viewHtml = renderLazyErrorOrLoading('law', ICONS.gavel, 'טוען מדריך חוקי עבודה...');
      }
    } else {
      viewHtml = renderDashboardView();
    }
  } catch (err) {
    console.error('View render error:', err);
    viewHtml = `
      <div class="lazy-loading-box" style="flex-direction:column;gap:12px">
        <span class="icon">${ICONS.warning}</span>
        <span>אירעה שגיאה בהצגת הלשונית. נסה שוב או חזור ללוח השכר.</span>
        <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-tab" data-tab="dashboard">חזרה ללוח השכר</button>
      </div>
    `;
  }

  root.innerHTML = `
    <div class="app-shell">
      ${renderNavigationRail()}
      <main class="main-content" id="main-content" tabindex="-1">
        ${renderTopBar()}
        ${renderSystemStatusBanners()}
        ${viewHtml}
      </main>
    </div>

    ${
      state.tab === 'dashboard'
        ? `<div class="mobile-fab-wrap">
            <button type="button" class="m3-fab" data-action="open-add-shift" id="fab-add-shift" aria-label="הוסף משמרת חדשה">
              <span class="icon icon-lg">${ICONS.add}</span>
              <span>הוסף משמרת</span>
            </button>
          </div>`
        : ''
    }

    ${renderModal(wasModalOpen)}
  `;

  state.lastRenderedTab = state.tab;

  const newModalSheet = root.querySelector('.modal-sheet');
  if (newModalSheet) {
    if (wasModalOpen) {
      newModalSheet.scrollTop = prevModalScrollTop;
    } else {
      const firstFocusable = newModalSheet.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])');
      if (firstFocusable instanceof HTMLElement) {
        requestAnimationFrame(() => firstFocusable.focus());
      }
    }
  }

  ensureClockTicker();
}

function normalizeShiftForPreview(shift) {
  const num = shift.useCustomRate ? Number(shift.customHourlyRate) : NaN;
  const paidHoursNum = Number(shift.paidHours);
  return {
    ...shift,
    entryType: shift.entryType || 'work',
    paidHours: Number.isFinite(paidHoursNum) && paidHoursNum > 0 ? paidHoursNum : null,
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

function updatePayslipAuditLive() {
  const panel = document.getElementById('panel-annual-content');
  if (panel && lazyViews.annual?.patchDom) {
    const patched = lazyViews.annual.patchDom(panel, {
      shifts: state.shifts,
      settings: state.settings,
      annualYear: state.annualYear,
      annualSubTab: state.annualSubTab,
      auditYear: state.auditYear,
      auditMonth: state.auditMonth,
      auditInputs: state.payslipAudit,
    });
    if (patched) return;
  }
  render();
}

/* ==========================================================================
   Global Event Delegation (Clicks, Inputs, Accordions, Keyboard A11y, Online)
   ========================================================================== */

// Preserve <details> accordion open/close state across renders
document.addEventListener(
  'toggle',
  (e) => {
    const el = e.target;
    if (el instanceof HTMLDetailsElement && el.dataset?.accordionId) {
      const id = el.dataset.accordionId;
      if (el.open) {
        state.openAccordions.add(id);
        state.openAccordions.delete(`!${id}`);
      } else {
        state.openAccordions.delete(id);
        state.openAccordions.add(`!${id}`);
      }
    }
  },
  true,
);

// Online / Offline reactivity
window.addEventListener('online', () => {
  state.isOffline = false;
  showToast('החיבור לאינטרנט חזר — מסנכרן נתונים');
  render();
});
window.addEventListener('offline', () => {
  state.isOffline = true;
  render();
});

// Flush debounced settings & pending undo delete before page unload
window.addEventListener('beforeunload', () => {
  flushPendingSettingsWrite();
  commitPendingUndoDelete();
});

// Global Click Delegation
document.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;

  const action = target.dataset.action;
  if (action === 'close-modal-backdrop' && e.target !== target) return;

  switch (action) {
    case 'set-tab':
      flushPendingSettingsWrite();
      state.tab = target.dataset.tab;
      ensureLazyTab(state.tab);
      render();
      break;

    case 'retry-lazy-tab':
      ensureLazyTab(target.dataset.tab, true);
      render();
      break;

    case 'retry-cloud-sync':
      bindFirebaseAuth();
      break;

    case 'import-local-to-cloud':
      await importPendingLocalShiftsToCloud();
      break;

    case 'dismiss-local-import':
      state.localImportDismissed = true;
      state.pendingLocalImport = null;
      render();
      break;

    case 'undo-delete':
      undoLastDelete();
      break;

    case 'set-analytics-tab':
      state.analyticsTab = target.dataset.subtab || 'payslip';
      render();
      break;

    case 'set-law-subtab':
      state.lawSubTab = target.dataset.subtab || 'security';
      render();
      break;

    case 'set-annual-subtab':
      state.annualSubTab = target.dataset.subtab === 'audit' ? 'audit' : 'summary';
      render();
      break;

    case 'set-annual-year': {
      const yr = Number(target.dataset.year);
      if (Number.isInteger(yr) && yr >= 2020 && yr <= 2050) {
        state.annualYear = yr;
        render();
      }
      break;
    }

    case 'jump-to-month': {
      const yr = Number(target.dataset.year);
      const mo = Number(target.dataset.month);
      if (Number.isInteger(yr) && Number.isInteger(mo) && mo >= 1 && mo <= 12) {
        state.viewYear = yr;
        state.viewMonth = mo;
        state.tab = 'dashboard';
        render();
      }
      break;
    }

    case 'open-payslip-audit':
      state.auditYear = state.viewYear;
      state.auditMonth = state.viewMonth;
      state.annualSubTab = 'audit';
      state.tab = 'annual';
      ensureLazyTab('annual');
      render();
      break;

    case 'audit-prev-month':
      state.auditMonth -= 1;
      if (state.auditMonth < 1) {
        state.auditMonth = 12;
        state.auditYear -= 1;
      }
      render();
      break;

    case 'audit-next-month':
      state.auditMonth += 1;
      if (state.auditMonth > 12) {
        state.auditMonth = 1;
        state.auditYear += 1;
      }
      render();
      break;

    case 'audit-clear-month': {
      const mk = target.dataset.monthKey;
      if (mk && state.payslipAudit[mk]) {
        delete state.payslipAudit[mk];
        savePayslipAuditStore(state.payslipAudit);
        showToast('שדות ההשוואה נוקו');
        render();
      }
      break;
    }

    case 'set-dashboard-view':
      state.dashboardViewMode = target.dataset.view === 'calendar' ? 'calendar' : 'list';
      render();
      break;

    case 'toggle-shift-sort':
      state.shiftSort = state.shiftSort === 'asc' ? 'desc' : 'asc';
      render();
      break;

    case 'reset-shift-filters':
      state.filter = 'all';
      state.shiftSearch = '';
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

    case 'jump-today': {
      const today = getTodayParts();
      state.viewYear = today.year;
      state.viewMonth = today.month;
      state.holidayGuideYear = today.year;
      render();
      break;
    }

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

    case 'open-add-shift-date':
      openShiftModal(null, { defaultDate: target.dataset.date });
      break;

    case 'open-bulk-add':
      openBulkShiftModal();
      break;

    case 'edit-shift': {
      const found = state.shifts.find((s) => s.id === target.dataset.id);
      if (found) openShiftModal(found);
      break;
    }

    case 'duplicate-shift': {
      const found = state.shifts.find((s) => s.id === target.dataset.id);
      if (found) {
        // Default duplicate date to +1 day for effortless next-day entry
        const { dayNumber } = parseDateYMD(found.date);
        const nextDateObj = new Date(Date.UTC(1970, 0, 1 + dayNumber + 1));
        const nextYmd = `${nextDateObj.getUTCFullYear()}-${String(nextDateObj.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDateObj.getUTCDate()).padStart(2, '0')}`;
        openShiftModal({ ...found, id: null, date: nextYmd });
      }
      break;
    }

    case 'delete-shift':
      removeShiftWithUndo(target.dataset.id);
      break;

    case 'close-modal':
    case 'close-modal-backdrop':
      closeModal();
      break;

    case 'confirm-modal-ok': {
      const fn = state.modal?.onConfirm;
      closeModal();
      if (typeof fn === 'function') await fn();
      break;
    }

    case 'start-clock':
      startLiveClock();
      break;

    case 'stop-clock':
      stopLiveClockAndOpenModal();
      break;

    case 'cancel-clock':
      clearLiveClockState();
      showToast('שעון הנוכחות בוטל');
      render();
      break;

    case 'shift-entry-type':
      if (state.modal?.type === 'shift') {
        const et = target.dataset.val;
        state.modal.shift.entryType = et;
        if (et !== 'work' && !(Number(state.modal.shift.paidHours) > 0)) {
          state.modal.shift.paidHours = getDefaultLeaveDayHours(state.settings);
        }
        render();
      }
      break;

    case 'apply-template':
      if (state.modal?.type === 'shift') {
        state.modal.shift.entryType = 'work';
        state.modal.shift.startTime = target.dataset.start;
        state.modal.shift.endTime = target.dataset.end;
        state.modal.shift.breakMinutes = Number(target.dataset.break || 0);
        if (target.dataset.breakPaid !== undefined) {
          state.modal.shift.breakPaid = target.dataset.breakPaid === 'true';
        }
        render();
      }
      break;

    case 'apply-custom-template': {
      if (state.modal?.type === 'shift') {
        const tpl = (state.customTemplates || []).find((t) => t.id === target.dataset.id);
        if (tpl) {
          state.modal.shift.entryType = tpl.entryType || 'work';
          state.modal.shift.startTime = tpl.startTime;
          state.modal.shift.endTime = tpl.endTime;
          state.modal.shift.breakMinutes = tpl.breakMinutes;
          state.modal.shift.breakPaid = tpl.breakPaid;
          state.modal.shift.dayType = tpl.dayType || 'regular';
          state.modal.shift.usedCompanyShuttle = tpl.usedCompanyShuttle ?? null;
          if (tpl.customHourlyRate > 0) {
            state.modal.shift.useCustomRate = true;
            state.modal.shift.customHourlyRate = tpl.customHourlyRate;
          } else {
            state.modal.shift.useCustomRate = false;
            state.modal.shift.customHourlyRate = '';
          }
          if (tpl.note) state.modal.shift.note = tpl.note;
          render();
        }
      }
      break;
    }

    case 'shift-save-template':
      if (state.modal?.type === 'shift') {
        const saved = await saveCustomTemplateFromData({
          ...state.modal.shift,
          name: state.modal.templateName,
        });
        if (saved) {
          state.modal.templateName = '';
          render();
        }
      }
      break;

    case 'delete-custom-template':
      await deleteCustomTemplateById(target.dataset.id);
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

    // --- Bulk Shift Modal Actions ---
    case 'bulk-entry-type':
      if (state.modal?.type === 'bulk') {
        state.modal.bulk.entryType = target.dataset.val;
        render();
      }
      break;

    case 'bulk-apply-template':
      if (state.modal?.type === 'bulk') {
        state.modal.bulk.entryType = 'work';
        state.modal.bulk.startTime = target.dataset.start;
        state.modal.bulk.endTime = target.dataset.end;
        state.modal.bulk.breakMinutes = Number(target.dataset.break || 0);
        state.modal.bulk.breakPaid = target.dataset.breakPaid === 'true';
        render();
      }
      break;

    case 'bulk-apply-custom-template':
      if (state.modal?.type === 'bulk') {
        const tpl = (state.customTemplates || []).find((t) => t.id === target.dataset.id);
        if (tpl) {
          state.modal.bulk.entryType = tpl.entryType || 'work';
          state.modal.bulk.startTime = tpl.startTime;
          state.modal.bulk.endTime = tpl.endTime;
          state.modal.bulk.breakMinutes = tpl.breakMinutes;
          state.modal.bulk.breakPaid = tpl.breakPaid;
          state.modal.bulk.usedCompanyShuttle = tpl.usedCompanyShuttle ?? null;
          if (tpl.note) state.modal.bulk.note = tpl.note;
          render();
        }
      }
      break;

    case 'bulk-break-paid':
      if (state.modal?.type === 'bulk') {
        state.modal.bulk.breakPaid = target.dataset.val === 'true';
        render();
      }
      break;

    case 'bulk-shuttle':
      if (state.modal?.type === 'bulk') {
        const v = target.dataset.val;
        state.modal.bulk.usedCompanyShuttle = v === 'true' ? true : v === 'false' ? false : null;
        render();
      }
      break;

    case 'bulk-prev-month':
      if (state.modal?.type === 'bulk') {
        state.modal.bulk.month -= 1;
        if (state.modal.bulk.month < 1) {
          state.modal.bulk.month = 12;
          state.modal.bulk.year -= 1;
        }
        render();
      }
      break;

    case 'bulk-next-month':
      if (state.modal?.type === 'bulk') {
        state.modal.bulk.month += 1;
        if (state.modal.bulk.month > 12) {
          state.modal.bulk.month = 1;
          state.modal.bulk.year += 1;
        }
        render();
      }
      break;

    case 'bulk-toggle-date':
      if (state.modal?.type === 'bulk') {
        const d = target.dataset.date;
        const set = new Set(state.modal.bulk.selectedDates || []);
        if (set.has(d)) set.delete(d);
        else set.add(d);
        state.modal.bulk.selectedDates = [...set].sort();
        render();
      }
      break;

    case 'bulk-select-weekdays':
      if (state.modal?.type === 'bulk') {
        const { year, month } = state.modal.bulk;
        const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const set = new Set(state.modal.bulk.selectedDates || []);
        for (let day = 1; day <= daysInMonth; day++) {
          const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
          if (dow >= 0 && dow <= 4) {
            set.add(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
          }
        }
        state.modal.bulk.selectedDates = [...set].sort();
        render();
      }
      break;

    case 'bulk-select-week':
      if (state.modal?.type === 'bulk') {
        const today = getTodayParts();
        const anchorDate = new Date(Date.UTC(today.year, today.month - 1, today.day));
        const sunOffset = anchorDate.getUTCDay();
        const set = new Set(state.modal.bulk.selectedDates || []);
        for (let i = 0; i < 5; i++) {
          const dt = new Date(Date.UTC(today.year, today.month - 1, today.day - sunOffset + i));
          set.add(
            `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`,
          );
        }
        state.modal.bulk.year = today.year;
        state.modal.bulk.month = today.month;
        state.modal.bulk.selectedDates = [...set].sort();
        render();
      }
      break;

    case 'bulk-clear-dates':
      if (state.modal?.type === 'bulk') {
        state.modal.bulk.selectedDates = [];
        render();
      }
      break;

    case 'bulk-save-template':
      if (state.modal?.type === 'bulk') {
        const saved = await saveCustomTemplateFromData({
          ...state.modal.bulk,
          name: state.modal.bulk.templateName,
        });
        if (saved) {
          state.modal.bulk.templateName = '';
          render();
        }
      }
      break;

    // --- Settings Actions ---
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
      const rawNext = Math.round((Number(state.settings.creditPoints || 0) + delta) * 100) / 100;
      const clampedNext = Math.min(50, Math.max(0, rawNext));
      await persistSettings({ creditPoints: clampedNext });
      showToast(`עודכן ל-${clampedNext} נקודות זיכוי`);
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

    case 'delete-sample-shifts': {
      const count = state.shifts.filter((s) => String(s.id || '').startsWith('sample-')).length;
      if (count > 0) {
        openConfirmModal({
          title: 'מחיקת משמרות לדוגמה',
          message: `האם למחוק את כל ${count} משמרות הדוגמה? משמרות אישיות שהזנת לא ייפגעו.`,
          confirmLabel: `מחק ${count} דוגמאות`,
          tone: 'danger',
          onConfirm: executeRemoveSampleShifts,
        });
      }
      break;
    }

    case 'export-csv':
      exportMonthCSV();
      break;

    case 'export-1520-csv':
      exportForm1520CSV();
      break;

    case 'export-json-backup':
      exportJsonBackup();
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
        closeModal();
        showToast('התחברת בהצלחה עם Google!');
      } catch (err) {
        state.authError = translateFirebaseError(err);
      } finally {
        state.authBusy = false;
        render();
      }
      break;

    case 'firebase-logout':
      flushPendingSettingsWrite();
      commitPendingUndoDelete();
      try {
        await logoutFirebase();
        closeModal();
        showToast('התנתקת מהחשבון');
      } catch (err) {
        showToast(translateFirebaseError(err));
      }
      break;

    case 'clear-firebase-config':
      openConfirmModal({
        title: 'ניתוק הגדרות Firebase',
        message: 'האם להסיר את הגדרות חיבור ה-Firebase ולעבור לעבודה מקומית?',
        confirmLabel: 'נתק ועבור למקומי',
        tone: 'danger',
        onConfirm: async () => {
          try {
            await clearRuntimeConfig();
            state.authMessage = 'הגדרות ה-Firebase הוסרו. האתר עבר למצב מקומי.';
            bindFirebaseAuth();
          } catch (err) {
            showToast(translateFirebaseError(err));
          }
        },
      });
      break;
  }
});

// Live Input Delegation
document.addEventListener('input', (e) => {
  const el = e.target;

  // Shift search input (preserve focus + caret without full render teardown)
  if (el.dataset?.actionInput === 'shift-search') {
    const cursorPos = el.selectionStart;
    state.shiftSearch = el.value;
    render();
    const nextInp = document.getElementById('shift-search-input');
    if (nextInp) {
      nextInp.focus();
      if (typeof cursorPos === 'number') nextInp.setSelectionRange(cursorPos, cursorPos);
    }
    return;
  }

  // Payslip Audit Diff live inputs (patch computed slots in place so <input type="number"> keeps native focus & caret)
  if (el.dataset?.auditInput) {
    const key = el.dataset.auditInput;
    const mk = el.dataset.monthKey;
    if (!state.payslipAudit[mk]) state.payslipAudit[mk] = {};
    if (el.value === '') {
      delete state.payslipAudit[mk][key];
      if (Object.keys(state.payslipAudit[mk]).length === 0) delete state.payslipAudit[mk];
    } else {
      state.payslipAudit[mk][key] = el.value;
    }
    savePayslipAuditStore(state.payslipAudit);
    updatePayslipAuditLive();
    return;
  }

  // Shift modal meta (e.g. templateName)
  if (el.dataset?.shiftModalMeta && state.modal?.type === 'shift') {
    state.modal[el.dataset.shiftModalMeta] = el.value;
    return;
  }

  // Shift modal fields
  const shiftField = el.dataset?.shiftField;
  if (shiftField && state.modal?.type === 'shift') {
    state.modal.shift[shiftField] =
      shiftField === 'breakMinutes' || shiftField === 'paidHours'
        ? el.value === ''
          ? ''
          : Number(el.value)
        : el.value;
    if (shiftField === 'note') {
      const counter = document.getElementById('shift-note-counter');
      if (counter) counter.textContent = `${String(el.value || '').length}/1000`;
      return;
    }
    updateShiftPreviewLive();
    return;
  }

  // Bulk modal fields
  const bulkField = el.dataset?.bulkField;
  if (bulkField && state.modal?.type === 'bulk') {
    state.modal.bulk[bulkField] =
      bulkField === 'breakMinutes' || bulkField === 'paidHours'
        ? Number(el.value || 0)
        : el.value;
    return;
  }

  // Settings numeric/date/text inputs (debounced cloud save, zero focus loss!)
  const settingKey = el.dataset?.settingInput;
  if (settingKey) {
    const isNum = el.type === 'number' || NUMERIC_SETTING_KEYS.has(settingKey);
    const val = isNum ? (el.value === '' ? 0 : Number(el.value)) : el.value;
    queueSettingInputChange(settingKey, val);
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;

  // JSON Backup Restore File Input
  if (el.id === 'input-json-restore' && el.files?.[0]) {
    handleJsonBackupFileSelected(el.files[0]);
    el.value = '';
    return;
  }

  const shiftField = el.dataset?.shiftField;
  if (shiftField && state.modal?.type === 'shift') {
    state.modal.shift[shiftField] =
      shiftField === 'breakMinutes' || shiftField === 'paidHours' ? Number(el.value || 0) : el.value;
    if (shiftField !== 'note') updateShiftPreviewLive();
    return;
  }

  const bulkField = el.dataset?.bulkField;
  if (bulkField && state.modal?.type === 'bulk') {
    state.modal.bulk[bulkField] =
      bulkField === 'breakMinutes' || bulkField === 'paidHours' ? Number(el.value || 0) : el.value;
    if (bulkField !== 'note' && bulkField !== 'templateName') render();
    return;
  }

  const settingKey = el.dataset?.settingInput;
  if (settingKey) {
    const isNum = el.type === 'number' || NUMERIC_SETTING_KEYS.has(settingKey);
    const val = isNum ? (el.value === '' ? 0 : Number(el.value)) : el.value;
    queueSettingInputChange(settingKey, val);
    flushPendingSettingsWrite();
    render();
  }
});

// Flush debounced setting writes when leaving a setting field
document.addEventListener(
  'blur',
  (e) => {
    if (e.target?.dataset?.settingInput) {
      flushPendingSettingsWrite();
    }
  },
  true,
);

// Form Submissions
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'shift-form') {
    e.preventDefault();
    if (state.modal?.type === 'shift') {
      await saveShift(state.modal.shift);
    }
    return;
  }

  if (e.target.id === 'bulk-shift-form') {
    e.preventDefault();
    if (state.modal?.type === 'bulk') {
      await saveBulkShifts(state.modal.bulk);
    }
    return;
  }

  if (e.target.id === 'firebase-config-form') {
    e.preventDefault();
    state.authError = '';
    state.authMessage = '';
    const raw = document.getElementById('firebase-config-textarea')?.value || '';
    state.authDraftConfig = raw;
    try {
      const cfg = parseFirebaseConfigInput(raw);
      await saveRuntimeConfig(cfg);
      state.authDraftConfig = '';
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

// Accessible Keyboard Handling: Escape, Modal Focus Trap, and RTL Tablist Arrows
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.modal) {
    e.preventDefault();
    closeModal();
    return;
  }

  // Modal Focus Trap (Tab / Shift+Tab stays inside open modal-sheet)
  if (e.key === 'Tab' && state.modal) {
    const sheet = document.querySelector('.modal-sheet');
    if (sheet) {
      const focusables = [...sheet.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')];
      if (focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    return;
  }

  // WAI-ARIA RTL Tablist Navigation (ArrowRight = previous in RTL, ArrowLeft = next in RTL)
  const activeTab = document.activeElement;
  if (activeTab?.getAttribute('role') === 'tab' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
    const tablist = activeTab.closest('[role="tablist"]');
    if (!tablist) return;
    const tabs = [...tablist.querySelectorAll('[role="tab"]:not([disabled])')];
    const idx = tabs.indexOf(activeTab);
    if (idx < 0) return;
    e.preventDefault();
    let nextIdx = idx;
    if (e.key === 'ArrowLeft') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowRight') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    tabs[nextIdx].click();
    requestAnimationFrame(() => {
      const updated = document.getElementById(tabs[nextIdx].id);
      if (updated) updated.focus();
    });
  }
});

// Register Offline PWA Service Worker cleanly (relative path supports GitHub Pages subpath)
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker registration is optional in non-HTTPS/private contexts
    });
  });
}

// Boot
applyThemeAttributes();
bindFirebaseAuth();
