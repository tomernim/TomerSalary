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
  sanitizePayslipAudit,
  sanitizeShiftForStorage,
  summarizePayrollSubset,
} from './lib/israeliLaborLaw.js';
import {
  SCHEMA_VERSION,
  buildBackupV4,
  computeAggregateSyncState,
  diffRecords,
  getActiveRecords,
  mergeRemoteRecord,
  mergeRemoteSettings,
  migrateBackup,
  migrateSettings,
  migrateShift,
  migrateTemplate,
  splitTrash,
  stampRecord,
} from './lib/schema.js';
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
import { ISRAEL_TAX_2026, calculateAnnualTaxSummary } from './lib/israeliNetSalary.js';
import { getConstantsForMonth } from './lib/taxConstants.js';
import { calculatePreferredWorkProgress } from './lib/preferredWorkGrant.js';
import { ICONS } from './lib/icons.js';
import { escapeHtml, safeHttpsUrl } from './lib/escape.js';
import { formatNumberIL, formatTimeHMJerusalem } from './lib/money.js';
import { buildDiagnosticsReport, recordDiagnosticEvent } from './lib/diagnostics.js';
import { buildForm106Rows } from './lib/payslipDiff.js';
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
  getDeviceId,
  getFirestoreCacheStatus,
  initFirebaseIfConfigured,
  loginWithGoogle,
  logoutFirebase,
  localStore,
  purgeCloudShift,
  purgeCloudTemplate,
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
const SHIFT_DRAFT_STORAGE_KEY = 'sachar_shift_draft_v1';
const THEME_CACHE_KEY = 'sachar_theme_cache_v1';
const PRE_MIGRATION_BACKUP_PREFIX = `sachar_pre_migration_backup_v${SCHEMA_VERSION}_`;
const SHIFT_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const APP_VERSION_TAG = 'stage-4';
const CLOUD_MIGRATION_BATCH_LIMIT = 100;
const CONFLICT_TOAST_THROTTLE_MS = 8000;
const SHIFT_LIST_PAGE_SIZE = 15;
const HERO_SPIN_PERIOD_SEC = 40;
const HERO_SPIN_EPOCH_MS = Date.now();
const HERO_SOFT_BURST_PATH =
  'M100,6 C110.3,6 111.3,26.4 119.2,28.5 C127,30.6 138,13.4 147,18.6 C156,23.8 146.6,41.9 152.3,47.7 C158.1,53.4 176.2,44 181.4,53 C186.6,62 169.4,73 171.5,80.8 C173.6,88.7 194,89.7 194,100 C194,110.3 173.6,111.3 171.5,119.2 C169.4,127 186.6,138 181.4,147 C176.2,156 158.1,146.6 152.3,152.3 C146.6,158.1 156,176.2 147,181.4 C138,186.6 127,169.4 119.2,171.5 C111.3,173.6 110.3,194 100,194 C89.7,194 88.7,173.6 80.8,171.5 C73,169.4 62,186.6 53,181.4 C44,176.2 53.4,158.1 47.7,152.3 C41.9,146.6 23.8,156 18.6,147 C13.4,138 30.6,127 28.5,119.2 C26.4,111.3 6,110.3 6,100 C6,89.7 26.4,88.7 28.5,80.8 C30.6,73 13.4,62 18.6,53 C23.8,44 41.9,53.4 47.7,47.7 C53.4,41.9 44,23.8 53,18.6 C62,13.4 73,30.6 80.8,28.5 C88.7,26.4 89.7,6 100,6Z';
const PROPORTION_BAR_SELECTOR = '.pw-bar-fill, .week-bar-reg, .week-bar-ot';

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
    return sanitizePayslipAudit(parsed);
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

function loadShiftDraft() {
  try {
    const raw = localStorage.getItem(SHIFT_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.shift) return null;
    const savedAt = Number(parsed.savedAt || 0);
    if (!Number.isFinite(savedAt) || Date.now() - savedAt > SHIFT_DRAFT_MAX_AGE_MS) {
      localStorage.removeItem(SHIFT_DRAFT_STORAGE_KEY);
      return null;
    }
    return parsed.shift;
  } catch {
    return null;
  }
}

function saveShiftDraft(shiftObj) {
  if (!shiftObj || shiftObj.id) return;
  try {
    const draft = {
      date: shiftObj.date || '',
      entryType: shiftObj.entryType || 'work',
      startTime: shiftObj.startTime || '',
      endTime: shiftObj.endTime || '',
      breakMinutes: shiftObj.breakMinutes ?? 0,
      breakPaid: Boolean(shiftObj.breakPaid),
      paidHours: shiftObj.paidHours ?? null,
      dayType: shiftObj.dayType || 'regular',
      useCustomRate: Boolean(shiftObj.useCustomRate),
      customHourlyRate: shiftObj.customHourlyRate ?? '',
      usedCompanyShuttle: shiftObj.usedCompanyShuttle ?? null,
      preferredWorkEligible: shiftObj.preferredWorkEligible !== false,
      note: String(shiftObj.note || '').slice(0, 1000),
    };
    localStorage.setItem(SHIFT_DRAFT_STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), shift: draft }));
  } catch {
    // ignore storage quota errors
  }
}

function clearShiftDraft() {
  try {
    localStorage.removeItem(SHIFT_DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

const initToday = getTodayParts();

// Application State
const state = {
  tab: 'dashboard', // 'dashboard' | 'annual' | 'preferred' | 'settings' | 'law'
  heroMode: 'gross', // 'gross' | 'net'
  analyticsTab: 'payslip', // 'payslip' | 'tiers' | 'weeks'
  lawSubTab: null, // 'security' | 'holidays' | 'general' | 'constants'
  deltaMonthKey: '',
  deltaYearA: 2025,
  deltaYearB: 2026,
  deltaManualGross: '20000',
  annualSubTab: 'summary', // 'summary' | 'audit'
  annualYear: initToday.year,
  auditYear: initToday.year,
  auditMonth: initToday.month,
  payslipAudit: loadPayslipAuditStore(),
  dashboardViewMode: 'list', // 'list' | 'calendar'
  shiftSearch: '',
  shiftSort: 'desc', // 'desc' (newest first) | 'asc' (oldest first)
  showAllInsights: false,
  visibleShiftsCount: SHIFT_LIST_PAGE_SIZE,
  viewYear: initToday.year,
  viewMonth: initToday.month, // 1..12
  holidayGuideYear: initToday.year,
  filter: 'all', // 'all' | 'overtime' | 'night' | 'rest' | 'leave'
  settings: { ...DEFAULT_SETTINGS },
  shifts: [],
  trashShifts: [],
  customTemplates: [],
  trashTemplates: [],
  user: null,
  firebaseReady: false,
  firebaseSource: 'none',
  authLoading: false,
  cloudSynced: false,
  cloudFromCache: false,
  cloudHasPendingWrites: false,
  cloudLoadedSettings: false,
  cloudLoadedShifts: false,
  cloudLoadedTemplates: false,
  cloudPendingSettings: false,
  cloudPendingShifts: false,
  cloudPendingTemplates: false,
  cloudCacheSettings: false,
  cloudCacheShifts: false,
  cloudCacheTemplates: false,
  lastSyncedAt: null,
  cacheFallbackNote: '',
  settingsSaveState: 'idle', // 'idle' | 'saving' | 'saved' | 'error'
  cloudError: '',
  pendingLocalImport: null, // array of unsynced local shifts when logged into cloud
  localImportDismissed: false,
  modal: null,
  confirmClearConfig: false,
  authError: '',
  authMessage: '',
  authBusy: false,
  authDraftConfig: '',
  liveClockStart: loadLiveClockStart(),
  toast: null, // { message, actionLabel?, actionType? }
  undoDelete: null, // { shift, timerId }
  lastDeletedSampleShifts: null,
  lastClearedAudit: null,
  isSavingShift: false,
  openAccordions: new Set(),
  lastFocusedEl: null,
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  lazyError: {},
  lastRenderedTab: null,
  pendingShortcutAction: null,
  fatalError: null,
};

let unsubAuth = null;
let unsubCloud = null;
let toastTimer = null;
let clockInterval = null;
let pendingSettingsPatch = {};
let settingsDebounceTimer = null;
let settingsSavedFadeTimer = null;
let pendingSwWorker = null;
let swRefreshing = false;
let hasCheckedLocalMigrationForUid = null;
let syncedShiftBaseline = new Map();
let syncedTemplateBaseline = new Map();
let syncedSettingsBaseline = null;
const migratedCloudUids = new Set();
const migratedCloudDocKeys = new Set();
let lastConflictToastAt = 0;

function savePreMigrationBackupOnce(snapshotObj) {
  try {
    if (typeof localStorage === 'undefined') return false;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PRE_MIGRATION_BACKUP_PREFIX)) {
        return false; // Already backed up once
      }
    }
    const key = `${PRE_MIGRATION_BACKUP_PREFIX}${getLocalTodayYMD()}`;
    localStorage.setItem(
      key,
      JSON.stringify({
        savedAt: new Date().toISOString(),
        schemaTarget: SCHEMA_VERSION,
        ...snapshotObj,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function notifyConflictThrottled() {
  const now = Date.now();
  if (now - lastConflictToastAt < CONFLICT_TOAST_THROTTLE_MS) return;
  lastConflictToastAt = now;
  showToast('רשומה עודכנה במכשיר אחר');
}

function persistLocalShifts() {
  return localStore.saveShifts([...state.shifts, ...state.trashShifts]);
}

function persistLocalTemplates() {
  return localStore.saveTemplates([...state.customTemplates, ...state.trashTemplates]);
}

function resetCloudBaselines() {
  syncedShiftBaseline = new Map();
  syncedTemplateBaseline = new Map();
  syncedSettingsBaseline = null;
  state.cloudLoadedSettings = false;
  state.cloudLoadedShifts = false;
  state.cloudLoadedTemplates = false;
  state.lastSyncedAt = null;
}

function applyShiftMapToState(shiftMap) {
  const all = [...shiftMap.values()];
  const { active, trash } = splitTrash(all);
  if (state.undoDelete) {
    const hiddenId = state.undoDelete.shift.id;
    state.shifts = active.filter((s) => s.id !== hiddenId);
  } else {
    state.shifts = active;
  }
  state.trashShifts = trash.sort((a, b) =>
    String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')),
  );
}

function applyTemplateMapToState(tplMap) {
  const all = [...tplMap.values()];
  const { active, trash } = splitTrash(all);
  state.customTemplates = active.slice(0, 12);
  state.trashTemplates = trash.sort((a, b) =>
    String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')),
  );
}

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
      recordDiagnosticEvent('error', 'lazy_tab_load', { message: err?.message || 'load_failed', tab });
      state.lazyError[tab] = spec.errorMsg;
    })
    .finally(() => {
      lazyInFlight[tab] = false;
      if (state.tab === tab) render();
    });
}

let lastSyncedQuery = null;

function parseYearMonthParam(raw) {
  const m = String(raw || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 2020 || year > 2050 || month < 1 || month > 12) return null;
  return { year, month };
}

function readStateFromUrl() {
  if (typeof window === 'undefined' || !window.location) return;
  const params = new URLSearchParams(window.location.search);

  const tab = params.get('tab');
  if (['dashboard', 'annual', 'preferred', 'settings', 'law'].includes(tab)) {
    state.tab = tab;
  }

  const ym = parseYearMonthParam(params.get('month'));
  if (ym) {
    state.viewYear = ym.year;
    state.viewMonth = ym.month;
  }

  const view = params.get('view');
  if (view === 'list' || view === 'calendar') {
    state.dashboardViewMode = view;
  }

  const filter = params.get('filter');
  if (['all', 'overtime', 'night', 'rest', 'leave'].includes(filter)) {
    state.filter = filter;
  }

  const q = params.get('q');
  if (typeof q === 'string' && q.length <= 200) {
    state.shiftSearch = q;
  }

  const sort = params.get('sort');
  if (sort === 'asc' || sort === 'desc') {
    state.shiftSort = sort;
  }

  const mode = params.get('mode');
  if (mode === 'gross' || mode === 'net') {
    state.heroMode = mode;
  }

  const analytics = params.get('analytics');
  if (['payslip', 'tiers', 'weeks'].includes(analytics)) {
    state.analyticsTab = analytics;
  }

  const annualSub = params.get('annualSub');
  if (annualSub === 'summary' || annualSub === 'audit') {
    state.annualSubTab = annualSub;
  }

  const annualYear = Number(params.get('annualYear'));
  if (Number.isInteger(annualYear) && annualYear >= 2020 && annualYear <= 2050) {
    state.annualYear = annualYear;
  }

  const auditYm = parseYearMonthParam(params.get('auditMonth'));
  if (auditYm) {
    state.auditYear = auditYm.year;
    state.auditMonth = auditYm.month;
  }

  const lawSub = params.get('lawSub');
  if (['security', 'holidays', 'general', 'constants'].includes(lawSub)) {
    state.lawSubTab = lawSub;
  }

  const holidayYear = Number(params.get('holidayYear'));
  if (Number.isInteger(holidayYear) && holidayYear >= 2020 && holidayYear <= 2050) {
    state.holidayGuideYear = holidayYear;
  }

  const shortcutAction = params.get('action');
  if (shortcutAction === 'add-shift') {
    state.pendingShortcutAction = 'add-shift';
  }

  ensureLazyTab(state.tab);
}

function syncStateToUrl() {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const params = new URLSearchParams();
  const today = getTodayParts();

  if (state.tab !== 'dashboard') params.set('tab', state.tab);

  const currentMonthKey = getMonthKey(today.year, today.month);
  const viewMonthKey = getMonthKey(state.viewYear, state.viewMonth);
  if (viewMonthKey !== currentMonthKey) params.set('month', viewMonthKey);

  if (state.dashboardViewMode !== 'list') params.set('view', state.dashboardViewMode);
  if (state.filter !== 'all') params.set('filter', state.filter);
  if (state.shiftSearch.trim()) params.set('q', state.shiftSearch.trim());
  if (state.shiftSort !== 'desc') params.set('sort', state.shiftSort);
  if (state.heroMode !== 'gross') params.set('mode', state.heroMode);
  if (state.analyticsTab !== 'payslip') params.set('analytics', state.analyticsTab);

  if (state.tab === 'annual') {
    if (state.annualSubTab !== 'summary') params.set('annualSub', state.annualSubTab);
    if (state.annualSubTab === 'summary' && state.annualYear !== today.year) {
      params.set('annualYear', String(state.annualYear));
    }
    if (state.annualSubTab === 'audit') {
      const auditMonthKey = getMonthKey(state.auditYear, state.auditMonth);
      if (auditMonthKey !== currentMonthKey) params.set('auditMonth', auditMonthKey);
    }
  } else if (state.tab === 'law') {
    if (state.lawSubTab) params.set('lawSub', state.lawSubTab);
    if (state.lawSubTab === 'holidays' && state.holidayGuideYear !== today.year) {
      params.set('holidayYear', String(state.holidayGuideYear));
    }
  }

  const nextQuery = params.toString();
  if (nextQuery === lastSyncedQuery) return;
  lastSyncedQuery = nextQuery;

  const basePath = window.location.pathname;
  const hash = window.location.hash || '';
  const nextUrl = nextQuery ? `${basePath}?${nextQuery}${hash}` : `${basePath}${hash}`;
  window.history.replaceState(null, '', nextUrl);
}

// Lightweight memoization caches so UI toggles never recompute shifts unnecessarily
let payrollMemo = null;
let preferredMemo = null;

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
  const {
    duration = 3600,
    actionLabel = '',
    actionType = '',
    icon = '',
    actionIcon = '',
    dismissible = false,
  } = options;
  state.toast = { message, actionLabel, actionType, icon, actionIcon, dismissible };
  clearTimeout(toastTimer);
  toastTimer = null;
  renderToastOnly();
  announceLive(message);
  if (duration > 0) {
    toastTimer = setTimeout(() => {
      state.toast = null;
      renderToastOnly();
    }, duration);
  }
}

function renderToastOnly() {
  const existing = document.getElementById('sachar-toast');
  if (!state.toast) {
    if (existing) existing.remove();
    return;
  }
  const leadingIcon = state.toast.icon || ICONS.check;
  const actionIcon = state.toast.actionIcon || ICONS.undo;
  const html = `
    <span class="icon">${leadingIcon}</span>
    <span class="snackbar-msg">${escapeHtml(state.toast.message)}</span>
    ${
      state.toast.actionLabel && state.toast.actionType
        ? `<button type="button" class="snackbar-action" data-action="${escapeHtml(state.toast.actionType)}">
             <span class="icon" style="width:16px;height:16px">${actionIcon}</span>
             <span>${escapeHtml(state.toast.actionLabel)}</span>
           </button>`
        : ''
    }
    ${
      state.toast.dismissible
        ? `<button type="button" class="snackbar-dismiss" data-action="dismiss-toast" aria-label="סגור הודעה">
             <span class="icon" style="width:18px;height:18px">${ICONS.close}</span>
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
  el.setAttribute('aria-live', 'polite');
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
  const activeShifts = getActiveRecords(state.shifts);
  const payrollAll = calculatePayroll(activeShifts, state.settings, { referenceYmd: monthRefYmd });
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
    shifts: getActiveRecords(state.shifts),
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
  if (!text) throw new Error('יש להדביק את פרטי החיבור לסנכרון הענן.');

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
    throw new Error('לא הצלחנו לזהות apiKey, projectId ו-appId. הדבק את פרטי החיבור המלאים.');
  }
  return result;
}

/* ==========================================================================
   Persistence Operations (Debounced Settings, Offline-Safe Shifts, Undo Delete)
   ========================================================================== */

function getAutosaveLabel(saveState) {
  if (saveState === 'saving') return 'שומר...';
  if (saveState === 'saved') return 'נשמר';
  if (saveState === 'error') return 'שגיאת שמירה';
  return '';
}

function setSettingsSaveState(nextState) {
  state.settingsSaveState = nextState;
  clearTimeout(settingsSavedFadeTimer);
  settingsSavedFadeTimer = null;

  const el = document.getElementById('settings-autosave-indicator');
  if (el) {
    el.dataset.state = nextState;
    el.textContent = getAutosaveLabel(nextState);
  }

  if (nextState === 'saved') {
    settingsSavedFadeTimer = setTimeout(() => {
      if (state.settingsSaveState === 'saved') {
        setSettingsSaveState('idle');
      }
    }, 2400);
  }
}

function recomputeCloudSyncFlags() {
  const agg = computeAggregateSyncState({
    isOffline: state.isOffline,
    cloudError: state.cloudError,
    pendingSettings: state.cloudPendingSettings,
    pendingShifts: state.cloudPendingShifts,
    pendingTemplates: state.cloudPendingTemplates,
    hasLocalPendingPatch: Boolean(state.user && Object.keys(pendingSettingsPatch).length > 0),
    loadedSettings: state.cloudLoadedSettings,
    loadedShifts: state.cloudLoadedShifts,
    loadedTemplates: state.cloudLoadedTemplates,
    cacheSettings: state.cloudCacheSettings,
    cacheShifts: state.cloudCacheShifts,
    cacheTemplates: state.cloudCacheTemplates,
    lastSyncedAt: state.lastSyncedAt,
  });
  state.cloudHasPendingWrites = agg.hasPendingWrites;
  state.cloudFromCache = agg.fromCache;
  if (agg.status === 'cached' || agg.status === 'synced') {
    state.cloudSynced = true;
  }
  if (
    state.user &&
    !state.isOffline &&
    !state.cloudError &&
    agg.allLoaded &&
    !agg.hasPendingWrites &&
    !agg.fromCache
  ) {
    state.lastSyncedAt = new Date().toISOString();
    agg.text = computeAggregateSyncState({
      isOffline: false,
      cloudError: '',
      pendingSettings: false,
      pendingShifts: false,
      pendingTemplates: false,
      hasLocalPendingPatch: false,
      loadedSettings: true,
      loadedShifts: true,
      loadedTemplates: true,
      cacheSettings: false,
      cacheShifts: false,
      cacheTemplates: false,
      lastSyncedAt: state.lastSyncedAt,
    }).text;
  }
  return agg;
}

function getCloudSyncStatusDisplay() {
  return computeAggregateSyncState({
    isOffline: state.isOffline,
    cloudError: state.cloudError,
    pendingSettings: state.cloudPendingSettings,
    pendingShifts: state.cloudPendingShifts,
    pendingTemplates: state.cloudPendingTemplates,
    hasLocalPendingPatch: Boolean(state.user && Object.keys(pendingSettingsPatch).length > 0),
    loadedSettings: state.cloudLoadedSettings,
    loadedShifts: state.cloudLoadedShifts,
    loadedTemplates: state.cloudLoadedTemplates,
    cacheSettings: state.cloudCacheSettings,
    cacheShifts: state.cloudCacheShifts,
    cacheTemplates: state.cloudCacheTemplates,
    lastSyncedAt: state.lastSyncedAt,
  });
}

function updateSyncStatusDom() {
  if (!state.user) return;
  const { text, dotClass } = getCloudSyncStatusDisplay();
  const textEl = document.getElementById('auth-chip-status-text');
  const dotEl = document.getElementById('auth-chip-status-dot');
  if (textEl) textEl.textContent = text;
  if (dotEl) dotEl.className = `status-dot ${dotClass}`;
}

function isUserTypingInLiveInput() {
  const active = document.activeElement;
  return Boolean(
    active &&
      (active.dataset?.settingInput || active.dataset?.auditInput) &&
      active.closest('.main-content'),
  );
}

function requestPersistentStorage() {
  if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.persist !== 'function') {
    return;
  }
  Promise.resolve()
    .then(() => (typeof navigator.storage.persisted === 'function' ? navigator.storage.persisted() : false))
    .then((alreadyPersisted) => (alreadyPersisted ? true : navigator.storage.persist()))
    .catch(() => {
      // Storage persistence is best-effort and optional across browsers
    });
}

function flushPendingSettingsWrite() {
  clearTimeout(settingsDebounceTimer);
  settingsDebounceTimer = null;
  const patchKeys = Object.keys(pendingSettingsPatch);
  if (patchKeys.length === 0) return;
  const patch = clampSettingsPatch(pendingSettingsPatch);
  pendingSettingsPatch = {};
  recomputeCloudSyncFlags();
  updateSyncStatusDom();

  if (state.user) {
    const prevRev = Number.isInteger(state.settings.rev) ? state.settings.rev : 0;
    raceWithOfflineGrace(saveCloudSettings(state.user.uid, patch, { prevRev }))
      .then((outcome) => {
        if (outcome?.res) {
          state.settings = { ...state.settings, ...outcome.res };
        }
        if (Object.keys(pendingSettingsPatch).length === 0) {
          setSettingsSaveState('saved');
        }
      })
      .catch((err) => {
        setSettingsSaveState('error');
        showToast(translateFirebaseError(err));
      });
  } else {
    state.settings = stampRecord(state.settings, { deviceId: getDeviceId(), incrementRev: true });
    const ok = localStore.saveSettings(state.settings);
    if (ok) {
      setSettingsSaveState('saved');
    } else {
      setSettingsSaveState('error');
      showToast('אזהרה: לא ניתן לשמור הגדרות בזיכרון המקומי של הדפדפן.');
    }
  }
}

function queueSettingInputChange(key, value) {
  const clampedPatch = clampSettingsPatch({ [key]: value });
  state.settings = { ...state.settings, ...clampedPatch };
  applyThemeAttributes();
  syncStateToUrl();

  pendingSettingsPatch = { ...pendingSettingsPatch, ...clampedPatch };
  recomputeCloudSyncFlags();
  updateSyncStatusDom();
  setSettingsSaveState('saving');

  clearTimeout(settingsDebounceTimer);
  settingsDebounceTimer = setTimeout(flushPendingSettingsWrite, state.user ? 500 : 350);
}

async function persistSettings(patch) {
  const clamped = clampSettingsPatch(patch);
  state.settings = { ...state.settings, ...clamped };
  applyThemeAttributes();
  syncStateToUrl();

  if (state.user) {
    // Cancel overlapping debounced keys so direct click wins
    for (const k of Object.keys(clamped)) delete pendingSettingsPatch[k];
    try {
      const prevRev = Number.isInteger(state.settings.rev) ? state.settings.rev : 0;
      const outcome = await raceWithOfflineGrace(saveCloudSettings(state.user.uid, clamped, { prevRev }));
      if (outcome?.res) {
        state.settings = { ...state.settings, ...outcome.res };
      }
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    state.settings = stampRecord(state.settings, { deviceId: getDeviceId(), incrementRev: true });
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
    const brk = Number(shiftObj.breakMinutes ?? 0);
    if (!Number.isFinite(brk) || brk < 0 || brk > 240) {
      return 'משך ההפסקה חייב להיות בין 0 ל-240 דקות.';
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

  const existingShift = shiftObj.id
    ? state.shifts.find((s) => s.id === shiftObj.id) ||
      syncedShiftBaseline.get(shiftObj.id) ||
      state.trashShifts.find((s) => s.id === shiftObj.id)
    : null;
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
  const shiftWithMeta = existingShift
    ? {
        ...shift,
        rev: Number.isInteger(existingShift.rev) ? existingShift.rev : 0,
        schemaVersion: SCHEMA_VERSION,
        deletedAt: null,
      }
    : { ...shift, rev: 0, schemaVersion: SCHEMA_VERSION, deletedAt: null };

  const fromLiveClock = Boolean(state.modal?.fromLiveClock);
  state.isSavingShift = true;
  if (state.modal?.type === 'shift') {
    state.modal.error = '';
    render();
  }

  const parsed = parseDateYMD(shiftWithMeta.date);
  state.viewYear = parsed.year;
  state.viewMonth = parsed.month;

  try {
    if (state.user) {
      const outcome = await raceWithOfflineGrace(upsertCloudShift(state.user.uid, shiftWithMeta));
      if (outcome?.res) {
        syncedShiftBaseline.set(outcome.res.id, outcome.res);
      }
      showToast(
        outcome.queuedOffline
          ? 'המשמרת נשמרה מקומית ותסונכרן אוטומטית עם חזרת החיבור'
          : 'המשמרת נשמרה וסונכרנה לענן',
      );
    } else {
      const stamped = stampRecord(shiftWithMeta, {
        deviceId: getDeviceId(),
        incrementRev: true,
        deletedAt: null,
      });
      const idx = state.shifts.findIndex((s) => s.id === stamped.id);
      if (idx >= 0) {
        const next = [...state.shifts];
        next[idx] = stamped;
        state.shifts = next;
      } else {
        state.shifts = [...state.shifts, stamped];
      }
      state.trashShifts = state.trashShifts.filter((s) => s.id !== stamped.id);
      const ok = persistLocalShifts();
      showToast(ok ? 'המשמרת נשמרה בהצלחה' : 'המשמרת נשמרה בזיכרון הפעיל (שגיאת אחסון מקומי)');
    }

    if (fromLiveClock) {
      clearLiveClockState();
    }
    if (!shiftWithMeta.id) {
      clearShiftDraft();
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
          ? `נשמרו ${toSave.length} משמרות מקומית ויסונכרנו בחזרת החיבור`
          : `נשמרו וסונכרנו ${toSave.length} משמרות לענן`,
      );
    } else {
      const stampedBatch = toSave.map((sh) =>
        stampRecord(sh, { deviceId: getDeviceId(), incrementRev: true, deletedAt: null }),
      );
      state.shifts = [...state.shifts, ...stampedBatch];
      persistLocalShifts();
      showToast(`נשמרו ${stampedBatch.length} משמרות בהצלחה`);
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

  const isoNow = new Date().toISOString();
  const tombstoned = stampRecord(shift, {
    deviceId: getDeviceId(),
    now: isoNow,
    incrementRev: true,
    deletedAt: isoNow,
  });

  state.trashShifts = [
    tombstoned,
    ...state.trashShifts.filter((s) => s.id !== tombstoned.id),
  ];

  if (state.user) {
    deleteCloudShift(state.user.uid, shift, { now: isoNow }).catch((err) => {
      showToast(translateFirebaseError(err));
    });
  } else {
    persistLocalShifts();
  }
}

function removeShiftWithUndo(shiftId) {
  const target = state.shifts.find((s) => s.id === shiftId);
  if (!target) return;

  // Commit any previous pending delete first
  commitPendingUndoDelete();

  // Optimistically remove from active view
  state.shifts = state.shifts.filter((s) => s.id !== shiftId);
  if (!state.user) {
    persistLocalShifts();
  }

  const timerId = setTimeout(() => {
    commitPendingUndoDelete();
    render();
  }, 5000);

  state.undoDelete = { shift: target, timerId };
  showToast('המשמרת הועברה לסל המחזור', { duration: 5000, actionLabel: 'בטל', actionType: 'undo-delete' });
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
      persistLocalShifts();
    }
  }
  showToast('המחיקה בוטלה והמשמרת שוחזרה');
  render();
}

async function restoreShiftFromTrash(shiftId) {
  const target = state.trashShifts.find((s) => s.id === shiftId);
  if (!target) return;
  const restored = stampRecord(
    { ...target, conflictOf: undefined },
    { deviceId: getDeviceId(), incrementRev: true, deletedAt: null },
  );
  delete restored.conflictOf;

  if (state.user) {
    try {
      const outcome = await raceWithOfflineGrace(upsertCloudShift(state.user.uid, restored, { incrementRev: false }));
      if (outcome?.res) syncedShiftBaseline.set(outcome.res.id, outcome.res);
      state.trashShifts = state.trashShifts.filter((s) => s.id !== shiftId);
      state.shifts = [...state.shifts.filter((s) => s.id !== restored.id), restored];
      showToast('המשמרת שוחזרה בהצלחה');
      render();
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    state.trashShifts = state.trashShifts.filter((s) => s.id !== shiftId);
    state.shifts = [...state.shifts.filter((s) => s.id !== restored.id), restored];
    persistLocalShifts();
    showToast('המשמרת שוחזרה בהצלחה');
    render();
  }
}

function confirmPurgeShiftFromTrash(shiftId) {
  const target = state.trashShifts.find((s) => s.id === shiftId);
  if (!target) return;
  openConfirmModal({
    title: 'מחיקת משמרת לצמיתות',
    message: `האם למחוק לצמיתות את המשמרת מתאריך ${formatShortHebDate(target.date)}? פעולה זו אינה ניתנת לביטול.`,
    confirmLabel: 'מחק לצמיתות',
    tone: 'danger',
    onConfirm: async () => {
      if (state.user) {
        try {
          await raceWithOfflineGrace(purgeCloudShift(state.user.uid, shiftId));
          syncedShiftBaseline.delete(shiftId);
          state.trashShifts = state.trashShifts.filter((s) => s.id !== shiftId);
          showToast('המשמרת נמחקה לצמיתות');
          render();
        } catch (err) {
          showToast(translateFirebaseError(err));
        }
      } else {
        state.trashShifts = state.trashShifts.filter((s) => s.id !== shiftId);
        persistLocalShifts();
        showToast('המשמרת נמחקה לצמיתות');
        render();
      }
    },
  });
}

async function restoreTemplateFromTrash(tplId) {
  const target = state.trashTemplates.find((t) => t.id === tplId);
  if (!target) return;
  if (state.customTemplates.length >= 12) {
    showToast('לא ניתן לשחזר — קיימות כבר 12 תבניות אישיות פעילות.');
    return;
  }
  const restored = stampRecord(
    { ...target, conflictOf: undefined },
    { deviceId: getDeviceId(), incrementRev: true, deletedAt: null, maxConflictOfLen: 64 },
  );
  delete restored.conflictOf;

  if (state.user) {
    try {
      const outcome = await raceWithOfflineGrace(
        upsertCloudTemplate(state.user.uid, restored, { incrementRev: false }),
      );
      if (outcome?.res) syncedTemplateBaseline.set(outcome.res.id, outcome.res);
      state.trashTemplates = state.trashTemplates.filter((t) => t.id !== tplId);
      state.customTemplates = [...state.customTemplates.filter((t) => t.id !== restored.id), restored].slice(0, 12);
      showToast(`התבנית "${restored.name}" שוחזרה`);
      render();
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    state.trashTemplates = state.trashTemplates.filter((t) => t.id !== tplId);
    state.customTemplates = [...state.customTemplates.filter((t) => t.id !== restored.id), restored].slice(0, 12);
    persistLocalTemplates();
    showToast(`התבנית "${restored.name}" שוחזרה`);
    render();
  }
}

function confirmPurgeTemplateFromTrash(tplId) {
  const target = state.trashTemplates.find((t) => t.id === tplId);
  if (!target) return;
  openConfirmModal({
    title: 'מחיקת תבנית לצמיתות',
    message: `האם למחוק לצמיתות את התבנית "${target.name}"? פעולה זו אינה ניתנת לביטול.`,
    confirmLabel: 'מחק לצמיתות',
    tone: 'danger',
    onConfirm: async () => {
      if (state.user) {
        try {
          await raceWithOfflineGrace(purgeCloudTemplate(state.user.uid, tplId));
          syncedTemplateBaseline.delete(tplId);
          state.trashTemplates = state.trashTemplates.filter((t) => t.id !== tplId);
          showToast('התבנית נמחקה לצמיתות');
          render();
        } catch (err) {
          showToast(translateFirebaseError(err));
        }
      } else {
        state.trashTemplates = state.trashTemplates.filter((t) => t.id !== tplId);
        persistLocalTemplates();
        showToast('התבנית נמחקה לצמיתות');
        render();
      }
    },
  });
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
    const added = samples
      .filter((s) => !existingIds.has(s.id))
      .map((s) => stampRecord(s, { deviceId: getDeviceId(), incrementRev: true, deletedAt: null }));
    state.shifts = [...state.shifts, ...added];
    const addedIds = new Set(added.map((s) => s.id));
    state.trashShifts = state.trashShifts.filter((s) => !addedIds.has(s.id));
    persistLocalShifts();
    showToast('נטענו משמרות לדוגמה לחודש זה');
  }
  render();
}

async function executeRemoveSampleShifts() {
  const sampleShifts = state.shifts.filter((s) => String(s.id || '').startsWith('sample-'));
  if (sampleShifts.length === 0) return;
  const savedCopy = sampleShifts.map((s) => ({ ...s }));

  if (state.user) {
    try {
      await raceWithOfflineGrace(batchDeleteCloudShifts(state.user.uid, sampleShifts), 4000);
      state.lastDeletedSampleShifts = savedCopy;
      showToast(`הועברו ${sampleShifts.length} משמרות דוגמה לסל המחזור`, {
        duration: 6000,
        actionLabel: 'בטל',
        actionType: 'undo-delete-samples',
      });
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    const isoNow = new Date().toISOString();
    const idSet = new Set(sampleShifts.map((s) => s.id));
    const tombstoned = sampleShifts.map((s) =>
      stampRecord(s, { deviceId: getDeviceId(), now: isoNow, incrementRev: true, deletedAt: isoNow }),
    );
    state.lastDeletedSampleShifts = savedCopy;
    state.shifts = state.shifts.filter((s) => !idSet.has(s.id));
    state.trashShifts = [...tombstoned, ...state.trashShifts.filter((s) => !idSet.has(s.id))];
    persistLocalShifts();
    showToast(`הועברו ${sampleShifts.length} משמרות דוגמה לסל המחזור`, {
      duration: 6000,
      actionLabel: 'בטל',
      actionType: 'undo-delete-samples',
    });
  }
  render();
}

async function undoDeleteSampleShifts() {
  const list = state.lastDeletedSampleShifts;
  if (!Array.isArray(list) || list.length === 0) return;
  state.lastDeletedSampleShifts = null;
  const isoNow = new Date().toISOString();
  const restored = list.map((s) =>
    stampRecord(s, { deviceId: getDeviceId(), now: isoNow, incrementRev: true, deletedAt: null }),
  );
  const restoredIds = new Set(restored.map((s) => s.id));
  if (state.user) {
    try {
      await raceWithOfflineGrace(batchUpsertCloudShifts(state.user.uid, restored, { incrementRev: false, now: isoNow }), 4000);
      state.trashShifts = state.trashShifts.filter((s) => !restoredIds.has(s.id));
      state.shifts = [...state.shifts.filter((s) => !restoredIds.has(s.id)), ...restored];
      showToast(`שוחזרו ${restored.length} משמרות דוגמה`);
    } catch (err) {
      showToast(translateFirebaseError(err));
    }
  } else {
    state.trashShifts = state.trashShifts.filter((s) => !restoredIds.has(s.id));
    state.shifts = [...state.shifts.filter((s) => !restoredIds.has(s.id)), ...restored];
    persistLocalShifts();
    showToast(`שוחזרו ${restored.length} משמרות דוגמה`);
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
    showToast(`יובאו ${toImport.length} משמרות מקומיות לחשבון הענן`);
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
      const outcome = await raceWithOfflineGrace(upsertCloudTemplate(state.user.uid, cleanTpl));
      if (outcome?.res) syncedTemplateBaseline.set(outcome.res.id, outcome.res);
    } else {
      const stamped = stampRecord(cleanTpl, {
        deviceId: getDeviceId(),
        incrementRev: true,
        deletedAt: null,
        maxConflictOfLen: 64,
      });
      state.customTemplates = [...existing, stamped];
      persistLocalTemplates();
    }
    showToast(`התבנית "${cleanTpl.name}" נשמרה`);
    render();
    return true;
  } catch (err) {
    showToast(translateFirebaseError(err));
    return false;
  }
}

async function deleteCustomTemplateById(tplId) {
  if (!tplId) return;
  const target = state.customTemplates.find((t) => t.id === tplId);
  if (!target) return;
  const isoNow = new Date().toISOString();
  try {
    if (state.user) {
      await raceWithOfflineGrace(deleteCloudTemplate(state.user.uid, target, { now: isoNow }));
    } else {
      const tombstoned = stampRecord(target, {
        deviceId: getDeviceId(),
        now: isoNow,
        incrementRev: true,
        deletedAt: isoNow,
        maxConflictOfLen: 64,
      });
      state.customTemplates = state.customTemplates.filter((t) => t.id !== tplId);
      state.trashTemplates = [
        tombstoned,
        ...state.trashTemplates.filter((t) => t.id !== tplId),
      ];
      persistLocalTemplates();
    }
    showToast(`התבנית "${target.name}" הועברה לסל המחזור`, {
      duration: 5000,
      actionLabel: 'שחזר',
      actionType: 'restore-last-template',
    });
    state.lastDeletedTemplateId = tplId;
    render();
  } catch (err) {
    showToast(translateFirebaseError(err));
  }
}

/* ==========================================================================
   JSON Full Backup & Restore (Backup v4 with v1-v3 migration)
   ========================================================================== */

function exportJsonBackup() {
  const payload = buildBackupV4({
    settings: state.settings,
    shifts: state.shifts,
    templates: state.customTemplates,
    trash: {
      shifts: state.trashShifts,
      templates: state.trashTemplates,
    },
    payslipAudit: state.payslipAudit,
  });
  const auditCount = Object.keys(payload.payslipAudit).length;
  const trashCount = payload.trash.shifts.length + payload.trash.templates.length;
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sachar-backup-${getLocalTodayYMD()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  const parts = [`${payload.shifts.length} משמרות`, `${payload.templates.length} תבניות`];
  if (trashCount > 0) parts.push(`${trashCount} בסל המחזור`);
  if (auditCount > 0) parts.push(`${auditCount} בדיקות תלוש`);
  parts.push('הגדרות');
  showToast(`קובץ הגיבוי (v4) יוצא (${parts.join(', ')})`);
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
      const backup = migrateBackup(parsed, state.settings);
      if (!backup) {
        showToast('קובץ הגיבוי אינו תקין — לא נמצא מערך משמרות.');
        return;
      }
      const {
        version: backupVersion,
        settingsPatch: validSettings,
        shifts: validShifts,
        templates: validTemplates,
        trash: backupTrash,
        payslipAudit: validAudit,
        auditMonthCount,
        trashCount,
      } = backup;

      const summaryParts = [`${validShifts.length} משמרות פעילות`];
      if (validTemplates.length > 0) summaryParts.push(`${validTemplates.length} תבניות`);
      if (trashCount > 0) summaryParts.push(`${trashCount} פריטים בסל המחזור`);
      if (auditMonthCount > 0) summaryParts.push(`${auditMonthCount} בדיקות תלוש`);
      if (validSettings) summaryParts.push('הגדרות מלאות');

      openConfirmModal({
        title: `שחזור מקובץ גיבוי (v${backupVersion})`,
        message: `נמצאו ${summaryParts.join(', ')}. השחזור יעדכן את הנתונים; רשומות שאינן בגיבוי יועברו לסל המחזור (ללא מחיקה קבועה).`,
        confirmLabel: `שחזר ${validShifts.length} משמרות`,
        tone: 'primary',
        onConfirm: async () => {
          const deviceId = getDeviceId();
          const isoNow = new Date().toISOString();

          if (validSettings) {
            await persistSettings(validSettings);
          }

          const currentAllShifts = [...state.shifts, ...state.trashShifts];
          const targetAllShifts = [...validShifts, ...(backupTrash?.shifts || [])];
          const shiftDiff = diffRecords(currentAllShifts, targetAllShifts, { deviceId, now: isoNow });
          const allShiftWrites = [...shiftDiff.upserts, ...shiftDiff.tombstones];

          if (allShiftWrites.length > 0) {
            if (state.user) {
              await raceWithOfflineGrace(
                batchUpsertCloudShifts(state.user.uid, allShiftWrites, { incrementRev: false, now: isoNow }),
                5000,
              );
              for (const rec of allShiftWrites) syncedShiftBaseline.set(rec.id, rec);
            } else {
              const byId = new Map(currentAllShifts.map((s) => [s.id, s]));
              for (const rec of allShiftWrites) byId.set(rec.id, rec);
              applyShiftMapToState(byId);
              persistLocalShifts();
            }
          }

          const currentAllTemplates = [...state.customTemplates, ...state.trashTemplates];
          const targetAllTemplates = [...validTemplates, ...(backupTrash?.templates || [])];
          const tplDiff = diffRecords(currentAllTemplates, targetAllTemplates, { deviceId, now: isoNow });
          const allTplWrites = [...tplDiff.upserts, ...tplDiff.tombstones];

          if (allTplWrites.length > 0) {
            if (state.user) {
              await raceWithOfflineGrace(
                batchUpsertCloudTemplates(state.user.uid, allTplWrites, { incrementRev: false, now: isoNow }),
                4000,
              );
              for (const rec of allTplWrites) syncedTemplateBaseline.set(rec.id, rec);
            } else {
              const byId = new Map(currentAllTemplates.map((t) => [t.id, t]));
              for (const rec of allTplWrites) byId.set(rec.id, rec);
              applyTemplateMapToState(byId);
              persistLocalTemplates();
            }
          }

          if (auditMonthCount > 0) {
            for (const [mk, fields] of Object.entries(validAudit)) {
              state.payslipAudit[mk] = { ...(state.payslipAudit[mk] || {}), ...fields };
            }
            savePayslipAuditStore(state.payslipAudit);
          }

          const movedCount = shiftDiff.tombstones.length + tplDiff.tombstones.length;
          showToast(
            movedCount > 0
              ? `שוחזרו ${validShifts.length} משמרות (${movedCount} הועברו לסל המחזור)`
              : `שוחזרו ${validShifts.length} משמרות`,
          );
          render();
        },
      });
    } catch {
      showToast('לא ניתן לקרוא את קובץ הגיבוי. ודא שזהו קובץ תקין.');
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
    state.cloudFromCache = false;
    state.cloudHasPendingWrites = false;
    state.cloudPendingSettings = false;
    state.cloudPendingShifts = false;
    state.cloudPendingTemplates = false;
    state.cloudCacheSettings = false;
    state.cloudCacheShifts = false;
    state.cloudCacheTemplates = false;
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
        state.cloudHasPendingWrites = false;
        state.cloudPendingSettings = false;
        state.cloudPendingShifts = false;
        state.cloudPendingTemplates = false;
        state.cloudCacheSettings = false;
        state.cloudCacheShifts = false;
        state.cloudCacheTemplates = false;
        state.cacheFallbackNote = '';
        state.pendingLocalImport = null;
        hasCheckedLocalMigrationForUid = null;
        resetCloudBaselines();
        loadLocalState();
        render();
        return;
      }

      state.cloudSynced = false;
      state.cloudFromCache = false;
      state.cloudHasPendingWrites = false;
      state.cloudPendingSettings = false;
      state.cloudPendingShifts = false;
      state.cloudPendingTemplates = false;
      state.cloudCacheSettings = false;
      state.cloudCacheShifts = false;
      state.cloudCacheTemplates = false;
      state.cacheFallbackNote = getFirestoreCacheStatus().fallbackNote || '';
      resetCloudBaselines();
      state.shifts = [];
      state.trashShifts = [];
      state.customTemplates = [];
      state.trashTemplates = [];
      state.settings = { ...DEFAULT_SETTINGS };
      applyThemeAttributes();
      syncStateToUrl();

      const deviceId = getDeviceId();

      unsubCloud = subscribeCloudData(user.uid, {
        onCacheStatus: (cacheStatus) => {
          state.cacheFallbackNote = cacheStatus?.fallbackNote || '';
          if (state.cacheFallbackNote) render();
        },
        onSettings: (cloudSettings, meta) => {
          state.cloudError = '';
          state.cloudLoadedSettings = true;
          state.cloudPendingSettings = Boolean(meta?.hasPendingWrites);
          state.cloudCacheSettings = Boolean(meta?.fromCache);

          const isLegacySettings = Boolean(cloudSettings && cloudSettings.schemaVersion !== SCHEMA_VERSION);
          const migrated = cloudSettings ? migrateSettings(cloudSettings) : migrateSettings(DEFAULT_SETTINGS);
          const dirtyKeys = Object.keys(pendingSettingsPatch);

          const mergedRes = mergeRemoteSettings(state.settings, migrated, syncedSettingsBaseline, {
            dirtyKeys,
            deviceId,
          });
          if (mergedRes.conflict) notifyConflictThrottled();
          if (mergedRes.settings) {
            state.settings = { ...mergedRes.settings, ...pendingSettingsPatch };
          }
          if (!meta?.hasPendingWrites && migrated) {
            syncedSettingsBaseline = migrated;
            if (isLegacySettings && !migratedCloudDocKeys.has(`${user.uid}:settings`)) {
              migratedCloudDocKeys.add(`${user.uid}:settings`);
              savePreMigrationBackupOnce({
                source: 'cloud-settings',
                settings: cloudSettings,
              });
            }
          }

          recomputeCloudSyncFlags();
          applyThemeAttributes();
          syncStateToUrl();

          if (isUserTypingInLiveInput()) {
            updateSyncStatusDom();
          } else {
            render();
          }
        },
        onShifts: (cloudShifts, meta) => {
          state.cloudError = '';
          state.cloudLoadedShifts = true;
          state.cloudSynced = true;
          state.cloudPendingShifts = Boolean(meta?.hasPendingWrites);
          state.cloudCacheShifts = Boolean(meta?.fromCache);

          const localShiftMap = new Map(
            [...state.shifts, ...state.trashShifts].map((s) => [s.id, s]),
          );
          if (state.undoDelete?.shift?.id) {
            localShiftMap.set(state.undoDelete.shift.id, state.undoDelete.shift);
          }

          const nextShiftMap = new Map();
          const legacyToStamp = [];
          const conflictCopiesToSave = [];

          for (const raw of cloudShifts) {
            const migrated = migrateShift(raw, state.settings);
            if (!migrated) continue;
            if (
              raw.schemaVersion !== SCHEMA_VERSION &&
              !meta?.hasPendingWrites &&
              !migratedCloudDocKeys.has(`${user.uid}:shift:${migrated.id}`)
            ) {
              legacyToStamp.push(migrated);
            }

            const localRec = localShiftMap.get(migrated.id) || null;
            const baselineRec = syncedShiftBaseline.get(migrated.id) || null;
            const isEditingInModal =
              state.modal?.type === 'shift' &&
              state.modal.dirty &&
              state.modal.shift?.id === migrated.id;

            let effectiveLocal = localRec;
            if (isEditingInModal && localRec) {
              effectiveLocal = {
                ...localRec,
                ...sanitizeShiftForStorage(state.modal.shift, state.settings),
                rev: localRec.rev || 0,
                updatedAt: new Date().toISOString(),
                deviceId,
              };
            }

            const merged = mergeRemoteRecord(effectiveLocal, migrated, baselineRec, {
              deviceId,
              maxIdLen: 128,
            });
            if (merged.conflict && merged.conflictCopy) {
              notifyConflictThrottled();
              conflictCopiesToSave.push(merged.conflictCopy);
              nextShiftMap.set(merged.conflictCopy.id, merged.conflictCopy);
            }
            if (merged.winner) {
              nextShiftMap.set(merged.winner.id, merged.winner);
            }
          }

          // Preserve unsynced local-only records that haven't arrived from server yet
          for (const [id, localRec] of localShiftMap.entries()) {
            if (!nextShiftMap.has(id) && meta?.hasPendingWrites) {
              nextShiftMap.set(id, localRec);
            }
          }

          if (!meta?.hasPendingWrites) {
            const nextBaseline = new Map();
            for (const raw of cloudShifts) {
              const migrated = migrateShift(raw, state.settings);
              if (migrated) nextBaseline.set(migrated.id, migrated);
            }
            syncedShiftBaseline = nextBaseline;

            // One-time batch write-back migration if legacy count <= 100
            if (
              !migratedCloudUids.has(`${user.uid}:shifts`) &&
              legacyToStamp.length > 0 &&
              legacyToStamp.length <= CLOUD_MIGRATION_BATCH_LIMIT
            ) {
              migratedCloudUids.add(`${user.uid}:shifts`);
              savePreMigrationBackupOnce({
                source: 'cloud-shifts',
                settings: state.settings,
                shifts: cloudShifts,
                templates: [...state.customTemplates, ...state.trashTemplates],
              });
              for (const rec of legacyToStamp) {
                migratedCloudDocKeys.add(`${user.uid}:shift:${rec.id}`);
              }
              batchUpsertCloudShifts(user.uid, legacyToStamp, { incrementRev: false }).catch(() => {});
            }
          }

          if (conflictCopiesToSave.length > 0) {
            batchUpsertCloudShifts(user.uid, conflictCopiesToSave, { incrementRev: false }).catch(() => {});
            for (const copy of conflictCopiesToSave) {
              syncedShiftBaseline.set(copy.id, copy);
            }
          }

          applyShiftMapToState(nextShiftMap);
          recomputeCloudSyncFlags();

          // Check once per signed-in session for unsynced local shifts to offer explicit import
          if (hasCheckedLocalMigrationForUid !== user.uid && !state.localImportDismissed) {
            hasCheckedLocalMigrationForUid = user.uid;
            if (localStore.hasSavedLocalData()) {
              const localShifts = localStore.loadShifts();
              const cloudIds = new Set([...nextShiftMap.keys()]);
              const unsynced = localShifts.filter(
                (sh) =>
                  sh &&
                  sh.id &&
                  !sh.deletedAt &&
                  !String(sh.id).startsWith('sample-') &&
                  !cloudIds.has(sh.id),
              );
              if (unsynced.length > 0) {
                state.pendingLocalImport = unsynced;
              }
            }
          }
          if (isUserTypingInLiveInput()) {
            updateSyncStatusDom();
          } else {
            render();
          }
        },
        onTemplates: (cloudTemplates, meta) => {
          state.cloudLoadedTemplates = true;
          state.cloudPendingTemplates = Boolean(meta?.hasPendingWrites);
          state.cloudCacheTemplates = Boolean(meta?.fromCache);

          const localTplMap = new Map(
            [...state.customTemplates, ...state.trashTemplates].map((t) => [t.id, t]),
          );
          const nextTplMap = new Map();
          const legacyToStamp = [];
          const conflictCopiesToSave = [];

          for (const raw of cloudTemplates) {
            const migrated = migrateTemplate(raw);
            if (!migrated) continue;
            if (
              raw.schemaVersion !== SCHEMA_VERSION &&
              !meta?.hasPendingWrites &&
              !migratedCloudDocKeys.has(`${user.uid}:tpl:${migrated.id}`)
            ) {
              legacyToStamp.push(migrated);
            }
            const merged = mergeRemoteRecord(
              localTplMap.get(migrated.id) || null,
              migrated,
              syncedTemplateBaseline.get(migrated.id) || null,
              { deviceId, maxIdLen: 64 },
            );
            if (merged.conflict && merged.conflictCopy) {
              notifyConflictThrottled();
              conflictCopiesToSave.push(merged.conflictCopy);
              nextTplMap.set(merged.conflictCopy.id, merged.conflictCopy);
            }
            if (merged.winner) {
              nextTplMap.set(merged.winner.id, merged.winner);
            }
          }

          if (!meta?.hasPendingWrites) {
            const nextBaseline = new Map();
            for (const raw of cloudTemplates) {
              const migrated = migrateTemplate(raw);
              if (migrated) nextBaseline.set(migrated.id, migrated);
            }
            syncedTemplateBaseline = nextBaseline;

            if (
              !migratedCloudUids.has(`${user.uid}:templates`) &&
              legacyToStamp.length > 0 &&
              legacyToStamp.length <= CLOUD_MIGRATION_BATCH_LIMIT
            ) {
              migratedCloudUids.add(`${user.uid}:templates`);
              savePreMigrationBackupOnce({
                source: 'cloud-templates',
                settings: state.settings,
                shifts: [...state.shifts, ...state.trashShifts],
                templates: cloudTemplates,
              });
              for (const rec of legacyToStamp) {
                migratedCloudDocKeys.add(`${user.uid}:tpl:${rec.id}`);
              }
              batchUpsertCloudTemplates(user.uid, legacyToStamp, { incrementRev: false }).catch(() => {});
            }
          }

          if (conflictCopiesToSave.length > 0) {
            batchUpsertCloudTemplates(user.uid, conflictCopiesToSave, { incrementRev: false }).catch(() => {});
            for (const copy of conflictCopiesToSave) {
              syncedTemplateBaseline.set(copy.id, copy);
            }
          }

          applyTemplateMapToState(nextTplMap);
          recomputeCloudSyncFlags();
          if (isUserTypingInLiveInput()) {
            updateSyncStatusDom();
          } else {
            render();
          }
        },
        onError: (err) => {
          const msg = translateFirebaseError(err);
          state.cloudError = msg;
          recomputeCloudSyncFlags();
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
  const rawSettings = localStore.loadSettings();
  const rawShifts = localStore.loadShifts();
  const rawTemplates = localStore.loadTemplates();

  const needsMigration =
    rawSettings?.schemaVersion !== SCHEMA_VERSION ||
    rawShifts.some((sh) => sh && sh.schemaVersion !== SCHEMA_VERSION) ||
    rawTemplates.some((t) => t && t.schemaVersion !== SCHEMA_VERSION);

  if (needsMigration && (rawShifts.length > 0 || rawTemplates.length > 0 || rawSettings)) {
    savePreMigrationBackupOnce({
      source: 'local',
      settings: rawSettings,
      shifts: rawShifts,
      templates: rawTemplates,
    });
  }

  const migratedSettings = migrateSettings(rawSettings) || migrateSettings(DEFAULT_SETTINGS);
  const migratedShifts = rawShifts.map((sh) => migrateShift(sh, migratedSettings)).filter(Boolean);
  const migratedTemplates = rawTemplates.map((t) => migrateTemplate(t)).filter(Boolean);

  state.settings = migratedSettings;
  const shiftParts = splitTrash(migratedShifts);
  state.shifts = shiftParts.active;
  state.trashShifts = shiftParts.trash.sort((a, b) =>
    String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')),
  );
  const tplParts = splitTrash(migratedTemplates);
  state.customTemplates = tplParts.active.slice(0, 12);
  state.trashTemplates = tplParts.trash.sort((a, b) =>
    String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')),
  );

  if (needsMigration) {
    localStore.saveSettings(state.settings);
    persistLocalShifts();
    persistLocalTemplates();
  }

  applyThemeAttributes();
  syncStateToUrl();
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
  showToast('שעון הנוכחות הופעל');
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
  return formatTimeHMJerusalem(startTs);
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
      ? `דמי נסיעות (${payroll.totals.travelDaysWorked} ימי נסיעות, ${payroll.totals.shuttleDaysCount} בהסעה)`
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
  showToast('קובץ האקסל יוצא בהצלחה');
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
  showToast('דוח בל/1520 יוצא לקובץ אקסל');
}

function exportForm106CSV() {
  const year = state.annualYear;
  const s = normalizeSettings(state.settings);
  const payrollAll = calculatePayroll(getActiveRecords(state.shifts), s, { referenceYmd: `${year}-06-01` });
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const prefix = `${year}-${String(m).padStart(2, '0')}-`;
    const monthRefYmd = `${year}-${String(m).padStart(2, '0')}-01`;
    const monthShifts = payrollAll.shifts.filter((sh) => String(sh.date || '').startsWith(prefix));
    const weekKeys = new Set(monthShifts.map((sh) => sh.weekKey));
    const weeks = payrollAll.weeks.filter((w) => weekKeys.has(w.weekKey));
    const summary = summarizePayrollSubset({
      calculatedShifts: monthShifts,
      weeks,
      weeklyInsights: payrollAll.weeklyInsights,
      settings: payrollAll.settings,
      baseHourlyRate: payrollAll.baseHourlyRate,
      referenceYmd: monthRefYmd,
    });
    months.push({ month: m, monthKey: `${year}-${String(m).padStart(2, '0')}`, totals: summary.totals, netEstimate: summary.netEstimate });
  }
  const annual = calculateAnnualTaxSummary(months, s, year);
  const form106Rows = buildForm106Rows(annual, months);

  const rows = [
    [`טופס 106 — סיכום שנתי לשנת ${year}`],
    ['חודשים פעילים', annual.activeMonths],
    [],
    ['רכיב', 'קבוצה', 'סכום שנתי (₪)'],
    ...form106Rows.map((r) => [r.label, r.group, r.amount.toFixed(2)]),
    [],
    ['חודש', 'ברוטו (₪)', 'מס הכנסה (₪)', 'ביטוח לאומי (₪)', 'בריאות (₪)', 'פנסיה עובד (₪)', 'קה״ש עובד (₪)', 'נטו (₪)', 'הפרשות מעסיק (₪)'],
    ...months.map((m) => [
      `${HEBREW_MONTHS[m.month - 1]} ${year}`,
      m.totals.grandTotalPay.toFixed(2),
      m.netEstimate.incomeTax.toFixed(2),
      m.netEstimate.nationalInsurance.toFixed(2),
      m.netEstimate.healthTax.toFixed(2),
      m.netEstimate.pensionEmployee.toFixed(2),
      m.netEstimate.khEmployee.toFixed(2),
      m.netEstimate.netSalary.toFixed(2),
      m.netEstimate.totalEmployerBenefits.toFixed(2),
    ]),
  ];
  downloadCsvFile(rows, `form-106-${year}.csv`);
  showToast(`דוח טופס 106 לשנת ${year} יוצא לאקסל`);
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
  state.confirmClearConfig = false;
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

  const draft = !existing && !options.fromLiveClock ? loadShiftDraft() : null;
  const restoredDraft = Boolean(draft);
  const initialDraftShift = draft
    ? {
        ...draft,
        id: null,
        date: options.defaultDate && isValidYMDString(options.defaultDate)
          ? options.defaultDate
          : isValidYMDString(draft.date)
            ? draft.date
            : defaultDate,
      }
    : null;

  state.modal = {
    type: 'shift',
    fromLiveClock: Boolean(options.fromLiveClock),
    restoredDraft,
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
      : initialDraftShift || {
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
  state.confirmClearConfig = false;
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
      <div class="brand-badge" title="שכר+">
        <span class="brand-letter">₪+</span>
      </div>

      <nav class="rail-items" aria-label="תפריט ניווט">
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
  const titles = {
    dashboard: 'משמרות',
    annual: 'שנתי ותלוש',
    preferred: 'מענק עבודה מועדפת',
    settings: 'הגדרות',
    law: 'חוקי עבודה',
  };
  const title = titles[state.tab] || titles.dashboard;

  let authChipHtml;
  if (state.authLoading) {
    authChipHtml = `
      <button type="button" class="auth-chip" data-action="open-auth" id="btn-auth-status" disabled>
        <span class="auth-avatar"><span class="icon">${ICONS.cloud}</span></span>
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
    const { text: syncText, dotClass } = getCloudSyncStatusDisplay();
    authChipHtml = `
      <button type="button" class="auth-chip" data-action="open-auth" data-mode="account" id="btn-auth-status">
        <span class="auth-avatar">
          ${safePhoto ? `<img src="${escapeHtml(safePhoto)}" alt="" referrerpolicy="no-referrer" />` : escapeHtml(initial)}
        </span>
        <span class="auth-chip-text">
          <span class="auth-chip-name"><bdi>${escapeHtml(displayName)}</bdi></span>
          <span class="auth-chip-status"><span id="auth-chip-status-dot" class="status-dot ${dotClass}"></span><span id="auth-chip-status-text">${syncText}</span></span>
        </span>
      </button>
    `;
  } else {
    authChipHtml = `
      <button type="button" class="auth-chip" data-action="open-auth" id="btn-auth-status">
        <span class="auth-avatar ${state.firebaseReady ? 'is-google' : ''}"><span class="icon">${state.firebaseReady ? ICONS.google : ICONS.cloud}</span></span>
        <span class="auth-chip-text">
          <span class="auth-chip-name">${state.firebaseReady ? 'התחבר עם Google' : 'הגדר סנכרון ענן'}</span>
          <span class="auth-chip-status"><span class="status-dot local"></span>${state.isOffline ? 'לא מקוון' : 'מצב מקומי'}</span>
        </span>
      </button>
    `;
  }

  return `
    <header class="top-bar">
      <div class="top-bar-title">
        <h1>${title}</h1>
      </div>

      <div class="top-bar-actions">
        <span id="settings-autosave-indicator" class="autosave-indicator" role="status" aria-live="polite" data-state="${state.settingsSaveState}">${getAutosaveLabel(state.settingsSaveState)}</span>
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
          <strong>מצב לא מקוון</strong>
          <span>האפליקציה ממשיכה לעבוד במלואה. כל שינוי נשמר אוטומטית ויסונכרן לענן ברגע שהחיבור יחזור.</span>
        </div>
      </div>
    `);
  }
  if (state.cacheFallbackNote) {
    banners.push(`
      <div class="insight-banner warning" role="status">
        <span class="icon">${ICONS.warning}</span>
        <div>
          <strong>מטמון מקומי מוגבל</strong>
          <span>${escapeHtml(state.cacheFallbackNote)}</span>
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
          <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="import-local-to-cloud">ייבא לענן</button>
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
        <div class="pw-mini-strip-meta inline-meta tabular">
          <strong>מענק עבודה מועדפת</strong>
          <span>${pw.totalCreditedDays}/${pw.targetDays} ימים</span>
          <span>${pw.totalFullMonths.toFixed(1)}/${pw.targetMonths} ח׳</span>
          <span>${formatCurrencyILS(pw.estimatedFullGrant)}</span>
        </div>
      </div>
      <div class="pw-mini-strip-right">
        <div class="pw-bar-track" aria-hidden="true">
          <div class="pw-bar-fill" style="width:${pw.overallProgressPct}%"></div>
        </div>
        <span class="pw-mini-strip-pct tabular">${Math.round(pw.overallProgressPct)}%</span>
        <span class="row-cue icon" aria-hidden="true">${ICONS.chevronLeft}</span>
      </div>
    </button>
  `;
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function renderHeroShapeDecor() {
  const delayAttr = prefersReducedMotion()
    ? ''
    : ` style="animation-delay:-${(((Date.now() - HERO_SPIN_EPOCH_MS) / 1000) % HERO_SPIN_PERIOD_SEC).toFixed(2)}s"`;
  return `
      <div class="hero-shape-decor" aria-hidden="true"${delayAttr}>
        <svg viewBox="0 0 200 200" fill="currentColor" focusable="false" aria-hidden="true">
          <path d="${HERO_SOFT_BURST_PATH}" />
        </svg>
      </div>`;
}

function collectProportionBars(container) {
  const map = new Map();
  if (!container) return map;
  const counts = {};
  for (const el of container.querySelectorAll(PROPORTION_BAR_SELECTOR)) {
    const weeklyChart = el.closest('.weekly-chart');
    if (weeklyChart) {
      const weekRows = [...weeklyChart.querySelectorAll('.week-row')];
      const rowIdx = weekRows.indexOf(el.closest('.week-row'));
      const kind = el.classList.contains('week-bar-ot') ? 'ot' : 'reg';
      map.set(`week-${rowIdx}-${kind}`, el);
      continue;
    }
    let scope = 'bar';
    if (el.closest('#pw-dashboard-card')) scope = 'pw-mini';
    else if (el.closest('#pw-hero-card')) scope = 'pw-hero';
    else if (el.closest('[aria-label="זכויות שנתיות וחופשה"]')) scope = 'annual-vac';
    const n = counts[scope] || 0;
    counts[scope] = n + 1;
    map.set(`${scope}-${n}`, el);
  }
  return map;
}

function snapshotProportionBarWidths(container) {
  const snapshot = new Map();
  for (const [key, el] of collectProportionBars(container)) {
    const inlineWidth = el.style?.width || '';
    const track = el.parentElement;
    const trackRect = track?.getBoundingClientRect?.();
    const elRect = el.getBoundingClientRect?.();
    const renderedPct =
      trackRect && elRect && trackRect.width > 0
        ? `${Number(Math.max(0, Math.min(100, (elRect.width / trackRect.width) * 100)).toFixed(2))}%`
        : inlineWidth || '0%';
    snapshot.set(key, { inlineWidth, renderedPct });
  }
  return snapshot;
}

function animateProportionBars(container, prevSnapshot) {
  if (!container || prefersReducedMotion()) return;
  const nextBars = collectProportionBars(container);
  const toAnimate = [];

  for (const [key, el] of nextBars) {
    const targetWidth = el.style?.width || '';
    if (!targetWidth) continue;
    const prev = prevSnapshot.get(key);
    if (prev && prev.inlineWidth === targetWidth) continue;
    const startWidth = prev ? prev.renderedPct : '0%';
    if (Math.abs(parseFloat(startWidth) - parseFloat(targetWidth)) < 0.05) continue;
    toAnimate.push({ el, startWidth, targetWidth });
  }

  if (toAnimate.length === 0) return;

  for (const item of toAnimate) {
    item.el.style.transition = 'none';
    item.el.style.width = item.startWidth;
  }
  void container.offsetWidth;
  for (const item of toAnimate) {
    item.el.style.transition = '';
    item.el.style.width = item.targetWidth;
  }
}

function renderDashboardSkeleton() {
  return `
    <section class="summary-strip summary-skeleton" aria-label="טוען נתוני שכר" aria-busy="true">
      <div class="skeleton-bar" style="width:170px;height:38px"></div>
      <div class="skeleton-bar" style="width:210px;height:38px"></div>
      <div class="skeleton-bar" style="width:120px;height:30px"></div>
      <div class="skeleton-bar" style="width:130px;height:38px"></div>
    </section>

    <section aria-label="טוען משמרות" aria-busy="true">
      <div class="shifts-header">
        <div class="skeleton-bar" style="width:140px;height:28px"></div>
        <div class="skeleton-bar" style="width:220px;height:38px"></div>
      </div>
      <div class="shifts-list">
        ${Array.from({ length: 4 })
          .map(
            () => `
          <div class="shift-card shift-card-skeleton">
            <div class="skeleton-bar" style="width:52px;height:52px;border-radius:16px"></div>
            <div style="display:flex;flex-direction:column;gap:8px;flex:1">
              <div class="skeleton-bar" style="width:45%;height:18px"></div>
              <div class="skeleton-bar" style="width:30%;height:14px"></div>
            </div>
            <div class="skeleton-bar" style="width:84px;height:24px"></div>
          </div>`,
          )
          .join('')}
      </div>
    </section>
  `;
}

function renderDashboardView() {
  const isSyncingCloud = !state.cloudError && (state.authLoading || (Boolean(state.user) && !state.cloudSynced));
  if (isSyncingCloud && state.shifts.length === 0) {
    return renderDashboardSkeleton();
  }

  const payroll = getFilteredPayroll();
  const s = payroll.settings;
  const isSecurity = s.employmentSector === 'security';
  const t = payroll.totals;
  const net = payroll.netEstimate;
  const today = getTodayParts();
  const isCurrentMonth = state.viewYear === today.year && state.viewMonth === today.month;

  const filteredShifts = filterShiftList(payroll.shifts);
  const visibleShifts = filteredShifts.slice(0, state.visibleShiftsCount);
  const remainingShiftsCount = filteredShifts.length - visibleShifts.length;
  const hasShiftsInMonth = payroll.shifts.length > 0;
  const isNetView = state.heroMode === 'net';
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

  return `
    <!-- Compact One-Line Monthly Summary Bar -->
    <section class="summary-strip" aria-label="סיכום שכר חודשי">${renderHeroShapeDecor()}
      <div class="summary-period">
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

      <div class="summary-pay-group">
        <div class="summary-amount tabular" id="hero-total-pay">${formatCurrencyILS(isNetView ? net.netSalary : t.grandTotalPay)}</div>
        <div class="m3-btn-group" role="group" aria-label="תצוגת ברוטו או נטו">
          <button type="button" class="m3-btn-group-item ${!isNetView ? 'active' : ''}" aria-pressed="${!isNetView}" data-action="set-hero-mode" data-mode="gross" id="btn-hero-gross">ברוטו</button>
          <button type="button" class="m3-btn-group-item ${isNetView ? 'active' : ''}" aria-pressed="${isNetView}" data-action="set-hero-mode" data-mode="net" id="btn-hero-net">נטו</button>
        </div>
      </div>

      <div class="summary-meta tabular">
        <span class="summary-hours">${formatMinutesToHM(t.totalNetMinutes)} שעות</span>
        <button type="button" class="wage-pill" data-action="set-tab" data-tab="settings" title="ערוך תעריף שעתי">
          <span class="nowrap">${payroll.baseHourlyRate.toFixed(2)} ₪/ש׳</span>
          <span class="icon" style="width:14px;height:14px">${ICONS.edit}</span>
        </button>
      </div>

      <div class="summary-clock ${state.liveClockStart ? 'running' : ''}">
        ${
          state.liveClockStart
            ? `<span class="summary-clock-timer tabular" id="live-clock-readout" title="${elapsedHours > 16 ? 'שעון פעיל מעל 16 שעות' : `התחיל ב-${formatClockStartHM(state.liveClockStart)}`}">${formatElapsedHMS(state.liveClockStart)}</span>
               <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="stop-clock" id="btn-live-clock">
                 <span class="icon">${ICONS.stop}</span>
                 <span>סיים ושמור</span>
               </button>
               <button type="button" class="icon-btn" data-action="cancel-clock" title="בטל שעון פעיל ללא שמירה" aria-label="בטל שעון פעיל">
                 <span class="icon">${ICONS.close}</span>
               </button>`
            : `<button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="start-clock" id="btn-live-clock">
                 <span class="icon">${ICONS.play}</span>
                 <span>התחל משמרת</span>
               </button>`
        }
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

    <!-- Shifts Section (List OR Calendar Grid) -->
    <section aria-label="יומן משמרות">
      <div class="shifts-header">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px">
          <h2>יומן משמרות</h2>
          ${
            hasShiftsInMonth
              ? `<div class="m3-btn-group" role="group" aria-label="תצוגת רשימה או לוח שנה">
                   <button type="button" class="m3-btn-group-item ${state.dashboardViewMode === 'list' ? 'active' : ''}" aria-pressed="${state.dashboardViewMode === 'list'}" data-action="set-dashboard-view" data-view="list">
                     <span class="icon" style="width:15px;height:15px">${ICONS.listView}</span>
                     <span>רשימה</span>
                   </button>
                   <button type="button" class="m3-btn-group-item ${state.dashboardViewMode === 'calendar' ? 'active' : ''}" aria-pressed="${state.dashboardViewMode === 'calendar'}" data-action="set-dashboard-view" data-view="calendar">
                     <span class="icon" style="width:15px;height:15px">${ICONS.calendarGrid}</span>
                     <span>לוח שנה</span>
                   </button>
                 </div>`
              : ''
          }
        </div>

        ${
          hasShiftsInMonth
            ? `<div class="shifts-toolbar">
                ${(() => {
                  const sampleCount = state.shifts.filter((sh) => String(sh.id || '').startsWith('sample-')).length;
                  return sampleCount > 0
                    ? `<button type="button" class="m3-btn m3-btn-danger m3-btn-sm" data-action="delete-sample-shifts" title="מחק משמרות דוגמה">
                         <span class="icon">${ICONS.trash}</span>
                         <span>מחק דוגמאות (${sampleCount})</span>
                       </button>`
                    : '';
                })()}
                <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-bulk-add" id="btn-bulk-add" title="הוספת משמרות למספר ימים ותבניות">
                  <span class="icon">${ICONS.layers}</span>
                  <span>הזנה מרובה</span>
                </button>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-csv" title="ייצא דוח משמרות לאקסל">
                  <span class="icon">${ICONS.download}</span>
                  <span>ייצוא לאקסל</span>
                </button>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="print-report" title="הדפס תלוש ודוח חודשי">
                  <span class="icon">${ICONS.print}</span>
                  <span>הדפס תלוש</span>
                </button>
                <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="open-add-shift" id="btn-add-shift-inline">
                  <span class="icon">${ICONS.add}</span>
                  <span>הוסף משמרת</span>
                </button>
              </div>`
            : ''
        }
      </div>

      ${
        hasShiftsInMonth && state.dashboardViewMode === 'list'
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
              enterkeyhint="search"
              autocomplete="off"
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
        !hasShiftsInMonth
          ? renderEmptyShiftsState(false)
          : state.dashboardViewMode === 'calendar'
            ? renderCalendarGridView({
                viewYear: state.viewYear,
                viewMonth: state.viewMonth,
                shifts: payroll.shifts,
                settings: state.settings,
                todayYmd: today.ymd,
              })
            : filteredShifts.length === 0
              ? renderEmptyShiftsState(true)
              : `<div class="shifts-list">
                  ${visibleShifts.map(renderShiftCard).join('')}
                </div>
                ${
                  remainingShiftsCount > 0
                    ? `<div class="shifts-show-more">
                         <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="show-more-shifts">
                           <span>הצג עוד משמרות (נותרו ${remainingShiftsCount})</span>
                         </button>
                       </div>`
                    : ''
                }`
      }
    </section>

    <!-- Single Unified Analytics Card (hidden when month has no shifts) -->
    ${hasShiftsInMonth ? renderUnifiedAnalyticsCard(payroll) : ''}

    <!-- Print-Only Full Monthly Payslip -->
    ${hasShiftsInMonth ? renderPrintOnlyPayslip(payroll) : ''}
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
          <h2>שכר+ — דוח שכר ותלוש משוער (${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear})</h2>
          <div>${isSecurity ? `ענף השמירה והאבטחה (${escapeHtml(payroll.activeMinWage.roleName)})` : 'עובד כללי במשק'}, תעריף בסיס: ${payroll.baseHourlyRate.toFixed(2)} ₪/ש׳</div>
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
          ${ls.vacationDays || ls.sickDays || ls.miluimDays ? `<tr><td>היעדרויות</td><td>חופשה: ${ls.vacationDays || 0}, מחלה: ${ls.sickDays || 0}, מילואים: ${ls.miluimDays || 0}</td><td>כלול בעבודה</td></tr>` : ''}
          <tr><td><strong>סה"כ ברוטו</strong></td><td></td><td><strong>${formatCurrencyILS(t.grandTotalPay)}</strong></td></tr>
          <tr><td>מס הכנסה (${s.creditPoints} נק׳)</td><td>מדרגה ${Math.round(net.marginalTaxRate * 100)}%</td><td>${formatSignedILS(-net.incomeTax)}</td></tr>
          <tr><td>ביטוח לאומי + בריאות</td><td>ב"ל ${formatCurrencyILS(net.nationalInsurance)}, בריאות ${formatCurrencyILS(net.healthTax)}</td><td>${formatSignedILS(-net.btlTotal)}</td></tr>
          <tr><td>פנסיה עובד + קה"ש עובד</td><td>פנסיה ${formatCurrencyILS(net.pensionEmployee)}, קה"ש ${formatCurrencyILS(net.khEmployee)}</td><td>${formatSignedILS(-(net.pensionEmployee + net.khEmployee))}</td></tr>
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
              return `<tr><td><bdi class="ltr-inline">${escapeHtml(sh.date)}</bdi></td><td>${HEBREW_DAYS_SHORT[sh.dateInfo.dayOfWeek]}</td><td><bdi class="ltr-inline">${escapeHtml(span)}</bdi></td><td>${formatMinutesToHM(sh.netMinutes)}</td><td><bdi>${escapeHtml(sh.note || '')}</bdi></td><td>${formatCurrencyILS(sh.totalPay)}</td></tr>`;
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
    const employerParts = [];
    if (net.employerPension > 0) employerParts.push(`פנסיה ${formatCurrencyILS(net.employerPension)}`);
    if (net.employerSeverance > 0) employerParts.push(`פיצויים ${formatCurrencyILS(net.employerSeverance)}`);
    if (net.employerKH > 0) employerParts.push(`קה"ש ${formatCurrencyILS(net.employerKH)}`);

    const grossParts = [`עבודה ${formatCurrencyILS(t.workPay)}`];
    if (t.globalOvertimePay > 0) grossParts.push(`ש"נ גלובלי ${formatCurrencyILS(t.globalOvertimePay)}`);
    if (t.travelPay > 0) grossParts.push(`נסיעות ${formatCurrencyILS(t.travelPay)}`);
    if (t.havraaPay > 0) grossParts.push(`הבראה ${formatCurrencyILS(t.havraaPay)}`);

    bodyHtml = `
      <div class="payslip-compact" id="net-payslip-card">
        ${
          net.constantsMeta?.provisional && net.constantsMeta.provisionalWarning
            ? `<div class="insight-banner warning" style="margin-bottom:10px">
                <span class="icon">${ICONS.warning}</span>
                <div>
                  <strong>${escapeHtml(net.constantsMeta.provisionalWarning)}</strong>
                  <span>${escapeHtml(net.constantsMeta.note || '')}</span>
                </div>
              </div>`
            : ''
        }
        <div class="payslip-meta-row tabular">
          <div class="inline-meta">
            <span>ברוטו <strong>${formatCurrencyILS(net.grossTotal)}</strong></span>
            <span>ניכויים <strong>${formatCurrencyILS(net.totalDeductions)}</strong> (${net.effectiveDeductionPct}%)</span>
            <span>נטו <strong>${formatCurrencyILS(net.netSalary)}</strong></span>
          </div>
          <div class="inline-meta payslip-deduction-meta">
            ${grossParts.map((p) => `<span>${p}</span>`).join('')}
            ${isSecurity ? `<span>תשלום עד ה-${escapeHtml(s.salaryPayDay || 9)} לחודש</span>` : ''}
          </div>
        </div>

        <div class="bucket-list tabular">
          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">מס הכנסה (מדרגה ${Math.round(net.marginalTaxRate * 100)}%)</div>
              <div class="payslip-deduction-meta inline-meta">
                <span>${escapeHtml(s.creditPoints)} נק׳ זיכוי (${formatSignedILS(-net.creditPointsValue)})</span>
                ${net.pensionTaxCredit45a > 0 ? `<span>פנסיה 45א (${formatSignedILS(-net.pensionTaxCredit45a)})</span>` : ''}
              </div>
            </div>
            <strong style="color:${net.incomeTax > 0 ? 'var(--md-tier-rest)' : 'var(--md-primary)'}">
              ${net.incomeTax > 0 ? formatSignedILS(-net.incomeTax) : formatCurrencyILS(0)}
            </strong>
          </div>

          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">ביטוח לאומי ובריאות</div>
              <div class="payslip-deduction-meta inline-meta">
                <span>ביטוח לאומי ${formatCurrencyILS(net.nationalInsurance)}</span>
                <span>בריאות ${formatCurrencyILS(net.healthTax)}</span>
              </div>
            </div>
            <strong>${formatSignedILS(-net.btlTotal)}</strong>
          </div>

          ${
            s.enablePension
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">פנסיה (${escapeHtml(s.pensionEmployeePct)}%)</div>
                    <div class="payslip-deduction-meta">שכר קובע: ${formatCurrencyILS(net.pensionBase)}</div>
                  </div>
                  <strong>${net.pensionEmployee > 0 ? formatSignedILS(-net.pensionEmployee) : formatCurrencyILS(0)}</strong>
                </div>`
              : ''
          }

          ${
            s.enableKerenHishtalmut
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">קרן השתלמות (${escapeHtml(s.khEmployeePct)}% עובד)</div>
                    <div class="payslip-deduction-meta inline-meta">
                      <span>בסיס ${formatCurrencyILS(net.khBase)}</span>
                      <span>מעסיק ${formatSignedILS(net.employerKH)}</span>
                      ${net.khTaxableBenefit > 0 ? `<span>זקיפת שווי ${formatCurrencyILS(net.khTaxableBenefit)}</span>` : ''}
                    </div>
                  </div>
                  <strong>${formatSignedILS(-net.khEmployee)}</strong>
                </div>`
              : ''
          }
        </div>

        ${
          net.totalEmployerBenefits > 0
            ? `<div class="employer-strip tabular">
                <span class="inline-meta"><span>הפרשות מעסיק:</span>${employerParts.map((p) => `<span>${p}</span>`).join('')}</span>
                <span>${formatSignedILS(net.totalEmployerBenefits)}</span>
              </div>`
            : ''
        }
        ${
          net.constantsMeta
            ? `<p class="constants-provenance">נתונים מעודכנים ל־${escapeHtml(net.constantsMeta.verifiedOn)} לפי ${
                safeHttpsUrl(net.constantsMeta.sourceUrl)
                  ? `<a href="${safeHttpsUrl(net.constantsMeta.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(net.constantsMeta.sourceLabel)}</a>`
                  : escapeHtml(net.constantsMeta.sourceLabel)
              } (שנת מס ${net.taxYear})</p>`
            : ''
        }
      </div>
    `;
  } else if (tab === 'tiers') {
    const tierRows = [
      { label: 'שעות רגילות (100%)', bucket: b.regular100, color: 'var(--md-tier-100)' },
      { label: 'נוספות שעתיים ראשונות (125%)', bucket: b.ot125, color: 'var(--md-tier-125)' },
      { label: 'נוספות מהשעה ה-3 (150%)', bucket: b.ot150, color: 'var(--md-tier-150)' },
      {
        label: isSecurity && s.securityWeekend36h !== false ? 'שבת אבטחה 36ש׳ / חג (150%)' : 'מנוחה שבועית / חג (150%)',
        bucket: b.rest150,
        color: 'var(--md-tier-rest)',
      },
      { label: 'נוספות שבת/חג — 2 ראשונות (175%)', bucket: b.rest175, color: 'var(--md-tier-rest-ot)' },
      { label: 'נוספות שבת/חג — מהשעה ה-3 (200%)', bucket: b.rest200, color: 'var(--md-tier-rest-ot)' },
    ].filter((r) => r.bucket.minutes > 0);

    bodyHtml = `
      <div class="bucket-list tabular">
        ${tierRows.map((r) => renderBucketRow(r.label, r.bucket, r.color)).join('')}
      </div>
    `;
  } else {
    bodyHtml = `<div class="weekly-chart tabular">
      ${payroll.weeks
        .map((w) => {
          const maxScaleMin = Math.max(54 * 60, w.totalMinutes);
          const regPct = Math.min(100, (w.regularMinutes / maxScaleMin) * 100);
          const otPct = Math.min(100 - regPct, (w.totalOtMinutes / maxScaleMin) * 100);
          const capLeftPct = (ww.weeklyCapMin / maxScaleMin) * 100;
          return `
          <div class="week-row">
            <div class="week-row-head">
              <span class="inline-meta">
                <span>שבוע <bdi class="ltr-inline">${formatShortHebDate(w.weekKey)} – ${formatShortHebDate(w.weekEndYMD)}</bdi></span>
                ${isSecurity && Number(s.minWeeklyShifts ?? 5) > 0 ? `<span>${w.shiftCount}/${Number(s.minWeeklyShifts ?? 5)} משמ׳</span>` : ''}
              </span>
              <span class="inline-meta">
                <span>${formatMinutesToHM(w.totalMinutes)} ש׳${w.totalOtMinutes > 0 ? ` (${formatMinutesToHM(w.totalOtMinutes)} נוספות)` : ''}</span>
                <strong>${formatCurrencyILS(w.totalPay)}</strong>
              </span>
            </div>
            <div class="week-bar-track" role="img" aria-label="שבוע ${formatShortHebDate(w.weekKey)} עד ${formatShortHebDate(w.weekEndYMD)}: ${formatMinutesToHM(w.regularMinutes)} שעות רגילות, ${formatMinutesToHM(w.totalOtMinutes)} שעות נוספות, תקן ${ww.weeklyCapHours} שעות">
              <div class="week-bar-reg" style="width:${regPct.toFixed(1)}%"></div>
              ${otPct > 0 ? `<div class="week-bar-ot" style="width:${otPct.toFixed(1)}%"></div>` : ''}
              <div class="week-cap-line" style="inset-inline-start:${capLeftPct.toFixed(1)}%" title="תקן ${ww.weeklyCapHours} שעות שבועיות"></div>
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
  return `
    <div class="bucket-row">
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

  const activeBuckets = Object.values(shift.buckets).filter((b) => b.minutes > 0);
  const isAllRegular100 =
    activeBuckets.length === 1 && Math.round(activeBuckets[0].rateMultiplier * 100) === 100;

  const tierPills =
    et === 'miluim'
      ? ''
      : et === 'sick'
        ? Math.round((shift.sickPayRate ?? 0) * 100) !== 100
          ? `<span class="tier-chip tabular"><bdi class="ltr-inline">${formatMinutesToHM(shift.netMinutes)} × ${Math.round((shift.sickPayRate ?? 0) * 100)}%</bdi></span>`
          : ''
        : isAllRegular100
          ? ''
          : activeBuckets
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
           ? `<span class="shift-net-text">תגמול ביטוח לאומי (+1 יום מועדפת)</span>`
           : `<span class="shift-net-text tabular">${formatMinutesToHM(shift.netMinutes)} ש׳ משולמות</span>`
       }`
    : `<span class="shift-time-range tabular"><bdi class="ltr-inline">${escapeHtml(shift.startTime)} – ${escapeHtml(shift.endTime)}${shift.crossesMidnight ? ' (+1)' : ''}</bdi></span>
       <span class="shift-net-text tabular">${formatMinutesToHM(shift.netMinutes)} ש׳ נטו</span>
       ${shift.unpaidBreakMin > 0 ? `<span class="shift-net-text tabular">ניכוי ${shift.unpaidBreakMin} דק׳</span>` : ''}`;

  return `
    <article
      class="shift-card"
      data-shift-id="${escapeHtml(shift.id)}"
      data-action="edit-shift"
      data-id="${escapeHtml(shift.id)}"
      role="button"
      tabindex="0"
      aria-label="ערוך משמרת בתאריך ${escapeHtml(shift.date)}"
    >
      <div class="shift-date-badge ${badgeClass}">
        <span class="shift-date-day tabular">${shift.dateInfo.day}</span>
        <span class="shift-date-dow">יום ${HEBREW_DAYS_SHORT[shift.dateInfo.dayOfWeek]}</span>
      </div>

      <div class="shift-main">
        <div class="shift-top-line">
          ${titleLine}
          ${shift.note ? `<span class="shift-note"><bdi>${escapeHtml(shift.note)}</bdi></span>` : ''}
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
          <button type="button" class="icon-btn" data-action="delete-shift" data-id="${escapeHtml(shift.id)}" title="מחק משמרת" aria-label="מחק משמרת">
            <span class="icon">${ICONS.trash}</span>
          </button>
        </div>
        <span class="row-cue icon" aria-hidden="true">${ICONS.chevronLeft}</span>
      </div>
    </article>
  `;
}

function renderEmptyShiftsState(hasUnfilteredShifts) {
  return `
    <div class="empty-state">
      <div class="empty-icon">
        <span class="icon icon-lg">${ICONS.clock}</span>
      </div>
      <h3>${hasUnfilteredShifts ? 'אין משמרות שתואמות לסינון או לחיפוש' : `אין משמרות לחודש ${HEBREW_MONTHS[state.viewMonth - 1]} ${state.viewYear}`}</h3>
      <p class="empty-state-copy">
        ${
          hasUnfilteredShifts
            ? 'נקה את החיפוש או הסינון כדי להציג את כל המשמרות בחודש.'
            : 'הוסף משמרות כדי לחשב אוטומטית שעות נוספות, שבת, חגים ותלוש נטו חודשי.'
        }
      </p>
      <div class="chip-row" style="justify-content:center">
        ${
          hasUnfilteredShifts
            ? `<button type="button" class="m3-btn m3-btn-tonal" data-action="reset-shift-filters">הצג את כל המשמרות</button>`
            : `<button type="button" class="m3-btn m3-btn-filled" data-action="open-add-shift">
                 <span class="icon">${ICONS.add}</span>
                 <span>הוסף משמרת</span>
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

function renderTrashAccordion() {
  const trashShifts = Array.isArray(state.trashShifts) ? state.trashShifts : [];
  const trashTemplates = Array.isArray(state.trashTemplates) ? state.trashTemplates : [];
  const totalTrash = trashShifts.length + trashTemplates.length;
  const formatTrashDate = (iso) => {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    return `${Number(m[3])}.${Number(m[2])}.${m[1]}`;
  };

  return `
        <details class="m3-accordion" data-accordion-id="set-trash" ${isAccordionOpen('set-trash') ? 'open' : ''}>
          <summary>סל מחזור${totalTrash > 0 ? ` (${totalTrash})` : ''}</summary>
          <div class="m3-accordion-body">
            ${
              totalTrash === 0
                ? `<div class="trash-empty-state">סל המחזור ריק — משמרות ותבניות שנמחקו יופיעו כאן לשחזור.</div>`
                : `<div class="trash-list">
                    ${trashShifts
                      .map((sh) => {
                        const et = sh.entryType || 'work';
                        const label =
                          et === 'work'
                            ? `משמרת ${formatShortHebDate(sh.date)} (${sh.startTime}–${sh.endTime})`
                            : `${ENTRY_TYPE_MAP[et]?.shortLabel || et} ${formatShortHebDate(sh.date)}`;
                        const metaParts = [];
                        const delDate = formatTrashDate(sh.deletedAt);
                        if (delDate) metaParts.push(`נמחק ב-${delDate}`);
                        if (sh.conflictOf) metaParts.push('עותק התנגשות');
                        return `
                          <div class="trash-item" data-trash-shift-id="${escapeHtml(sh.id)}">
                            <div class="trash-item-info">
                              <div class="trash-item-title"><bdi>${escapeHtml(label)}</bdi></div>
                              ${metaParts.length > 0 ? `<div class="trash-item-meta">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
                            </div>
                            <div class="trash-item-actions">
                              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="restore-trash-shift" data-id="${escapeHtml(sh.id)}">שחזר</button>
                              <button type="button" class="m3-btn m3-btn-danger m3-btn-sm" data-action="purge-trash-shift" data-id="${escapeHtml(sh.id)}">מחק לצמיתות</button>
                            </div>
                          </div>`;
                      })
                      .join('')}
                    ${trashTemplates
                      .map((tpl) => {
                        const metaParts = [];
                        const delDate = formatTrashDate(tpl.deletedAt);
                        if (delDate) metaParts.push(`נמחק ב-${delDate}`);
                        if (tpl.conflictOf) metaParts.push('עותק התנגשות');
                        return `
                          <div class="trash-item" data-trash-template-id="${escapeHtml(tpl.id)}">
                            <div class="trash-item-info">
                              <div class="trash-item-title">תבנית: <bdi>${escapeHtml(tpl.name)}</bdi> (<bdi class="ltr-inline">${escapeHtml(tpl.startTime)}–${escapeHtml(tpl.endTime)}</bdi>)</div>
                              ${metaParts.length > 0 ? `<div class="trash-item-meta">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
                            </div>
                            <div class="trash-item-actions">
                              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="restore-trash-template" data-id="${escapeHtml(tpl.id)}">שחזר</button>
                              <button type="button" class="m3-btn m3-btn-danger m3-btn-sm" data-action="purge-trash-template" data-id="${escapeHtml(tpl.id)}">מחק לצמיתות</button>
                            </div>
                          </div>`;
                      })
                      .join('')}
                  </div>`
            }
          </div>
        </details>`;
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
          <h2>ענף תעסוקה וחוקי עבודה</h2>
        </div>

        <div class="field-group">
          <label class="field-label">מצב חישוב חוקי עבודה</label>
          <div class="m3-btn-group m3-btn-group-grid-2" role="group" aria-label="בחירת ענף תעסוקה">
            <button type="button" class="m3-btn-group-item ${isSecurity ? 'active' : ''}" data-action="set-sector" data-sector="security" id="btn-sector-security">
              ענף השמירה והאבטחה (צו הרחבה)
            </button>
            <button type="button" class="m3-btn-group-item ${!isSecurity ? 'active' : ''}" data-action="set-sector" data-sector="general" id="btn-sector-general">
              עובד כללי במשק
            </button>
          </div>
        </div>

        ${
          isSecurity
            ? `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="select-security-role" title="מינימום ${activeMinWage.periodLabel}: ${activeMinWage.hourly.toFixed(2)} ₪ לשעה${refYmd < '2027-01-01' && jan2027Min && jan2027Min.hourly > activeMinWage.hourly ? `, מ-01.01.2027 עולה ל-${jan2027Min.hourly.toFixed(2)} ₪` : ''}">דרגת הכשרה / תפקיד באבטחה</label>
              <select id="select-security-role" class="m3-select" data-setting-input="securityRole">
                ${SECURITY_ROLES.map((r) => {
                  const w = getSecurityMinimumWage(r.id, refYmd);
                  return `<option value="${r.id}" ${(s.securityRole || 'guard') === r.id ? 'selected' : ''}>${escapeHtml(r.name)} — ${w.hourly.toFixed(2)} ₪/ש׳</option>`;
                }).join('')}
              </select>
            </div>

            ${
              s.securityIncludeHavraa
                ? `<div class="field-group">
                    <label class="field-label" for="select-security-seniority" title="משולם יחסית לשעות הרגילות (עד 182 ש׳) ונכלל בבסיס הפנסיה וקה״ש">ותק בענף לדמי הבראה (${SECURITY_SECTOR_LAW_2026.HAVRAA_DAILY_RATE.toFixed(2)} ₪/יום)</label>
                    <select id="select-security-seniority" class="m3-select" data-setting-input="securitySeniorityYears">
                      ${SECURITY_SECTOR_LAW_2026.HAVRAA_SENIORITY_TIERS.map(
                        (tier) =>
                          `<option value="${tier.sampleYear}" ${activeTier.id === tier.id ? 'selected' : ''}>${escapeHtml(tier.label)}</option>`,
                      ).join('')}
                    </select>
                  </div>`
                : ''
            }
          </div>

          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-employment-start" title="פנסיה לאחר חודש וקה״ש לאחר חודשיים רטרואקטיבית מיום 1">תאריך תחילת עבודה</label>
              <input id="input-employment-start" class="m3-input tabular" type="date" value="${escapeHtml(s.employmentStartDate || '')}" data-setting-input="employmentStartDate" />
            </div>

            <div class="field-group">
              <label class="field-label" for="input-min-weekly-shifts" title="0 ללא יעד שבועי">יעד משמרות שבועי</label>
              <input id="input-min-weekly-shifts" class="m3-input tabular" dir="ltr" type="number" min="0" max="7" step="1" inputmode="numeric" enterkeyhint="done" value="${Number(s.minWeeklyShifts ?? 5)}" data-setting-input="minWeeklyShifts" />
            </div>
          </div>

          <div class="field-row-2" style="margin-top:4px">
            <div class="m3-switch-row" style="margin-bottom:0" title="סעיף 9 בצו 2022 — כבה רק עבור מאבטחי טיולים">
              <div class="field-label">חלון שבת קבוע 36 שעות (שישי 16:00 – ראשון 04:00)</div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.securityWeekend36h !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="securityWeekend36h" aria-label="חלון שבת 36 שעות באבטחה"></button>
            </div>

            <div class="m3-switch-row" style="margin-bottom:0" title="1/12 מהזכאות השנתית (עד ${formatCurrencyILS(fullMonthlyHavraa)} למשרה מלאה)">
              <div class="field-label">דמי הבראה חודשיים</div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.securityIncludeHavraa ? 'true' : 'false'}" data-action="toggle-setting" data-key="securityIncludeHavraa" aria-label="דמי הבראה חודשיים באבטחה"></button>
            </div>
          </div>

          ${
            needsContractSync
              ? `
            <div class="security-sync-strip">
              <span>ההגדרות השמורות שונות מתנאי הסכם העבודה החתום (קה"ש על יסוד והבראה, 7%/7.5%/8.33% פנסיה).</span>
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
          <h2>שכר בסיס ונסיעות</h2>
          <span class="card-header-meta tabular nowrap">${effRate.toFixed(2)} ₪/שעה</span>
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
            <input id="input-hourly-rate" class="m3-input tabular" dir="ltr" type="number" step="any" inputmode="decimal" enterkeyhint="done" min="0" max="100000" value="${escapeHtml(s.hourlyRate)}" data-setting-input="hourlyRate" />
          </div>`
            : `
          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="input-monthly-salary">שכר חודשי ברוטו (₪)</label>
              <input id="input-monthly-salary" class="m3-input tabular" dir="ltr" type="number" step="any" inputmode="decimal" enterkeyhint="next" min="0" max="10000000" value="${escapeHtml(s.monthlySalary)}" data-setting-input="monthlySalary" />
            </div>
            <div class="field-group">
              <label class="field-label" for="select-divisor">מכסת שעות חודשית</label>
              <select id="select-divisor" class="m3-select" data-setting-input="monthlyHoursDivisor">
                <option value="182" ${Number(s.monthlyHoursDivisor) === 182 ? 'selected' : ''}>182 שעות (42ש׳ בשבוע)</option>
                <option value="173.33" ${Math.abs(Number(s.monthlyHoursDivisor) - 173.33) < 0.1 ? 'selected' : ''}>173.33 שעות (40ש׳ בשבוע)</option>
                <option value="186" ${Number(s.monthlyHoursDivisor) === 186 ? 'selected' : ''}>186 שעות (תקן ישן)</option>
              </select>
            </div>
          </div>
          <div style="margin-bottom:14px">
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-min-wage-monthly">
              הגדר ${activeMinWage.label} (${formatNumberIL(activeMinWage.monthly)} ₪)
            </button>
          </div>`
        }

        ${
          belowMin
            ? `<div class="error-box" role="alert">שכר הבסיס (${effRate.toFixed(2)} ₪/ש׳) נמוך מ${escapeHtml(activeMinWage.label)} (${activeMinWage.hourly.toFixed(2)} ₪/ש׳).</div>`
            : ''
        }

        <div class="m3-switch-row" title="בהסעת חברה אין זכאות לדמי נסיעות; ניתן לשנות נקודתית בכל משמרת">
          <div class="field-label">הגעה בהסעות החברה כברירת מחדל</div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.useCompanyShuttle ? 'true' : 'false'}" data-action="toggle-setting" data-key="useCompanyShuttle" aria-label="הגעה בהסעות החברה"></button>
        </div>

        ${
          !s.useCompanyShuttle
            ? `<div class="field-row-2">
                <div class="field-group">
                  <label class="field-label" for="input-travel-daily" title="תקרה יומית: 22.60 ₪ ליום">דמי נסיעות ליום עבודה (₪)</label>
                  <input id="input-travel-daily" class="m3-input tabular" dir="ltr" type="number" step="any" inputmode="decimal" enterkeyhint="next" min="0" max="10000" value="${escapeHtml(s.travelDaily)}" data-setting-input="travelDaily" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="input-travel-cap" title="למשל מחיר חופשי חודשי (0 = ללא תקרה)">תקרת נסיעות חודשית (₪)</label>
                  <input id="input-travel-cap" class="m3-input tabular" dir="ltr" type="number" step="any" inputmode="decimal" enterkeyhint="done" min="0" max="100000" value="${escapeHtml(s.travelMonthlyCap)}" data-setting-input="travelMonthlyCap" />
                </div>
              </div>`
            : ''
        }

        <details class="m3-accordion" data-accordion-id="set-global-ot" ${isAccordionOpen('set-global-ot', Number(s.globalOvertimePay || 0) > 0) ? 'open' : ''}>
          <summary>גמול שעות נוספות גלובליות (אופציונלי)</summary>
          <div class="m3-accordion-body">
            <div class="field-group" style="margin-bottom:0">
              <label class="field-label" for="input-global-ot" title="מתווסף לברוטו ולפנסיה בחודשים עם שעות עבודה בפועל (0 = לפי שעות בפועל)">גמול שעות נוספות גלובלי חודשי (₪ ברוטו)</label>
              <input id="input-global-ot" class="m3-input tabular" dir="ltr" type="number" step="any" inputmode="decimal" enterkeyhint="done" min="0" max="1000000" value="${Number(s.globalOvertimePay || 0)}" data-setting-input="globalOvertimePay" />
            </div>
          </div>
        </details>
      </section>

      <!-- Card 2: Workweek, Rest Day & Auto Holidays -->
      <section class="surface-card">
        <div class="card-header">
          <h2>שבוע עבודה, שבת וחגים</h2>
        </div>

        <div class="field-group">
          <label class="field-label">מתכונת שבוע העבודה</label>
          <div class="m3-btn-group m3-btn-group-grid-2" role="group">
            <button type="button" class="m3-btn-group-item ${s.workweekType === '5_days_9h' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days_9h">5 ימים (9ש׳ ביום, 42ש׳)</button>
            <button type="button" class="m3-btn-group-item ${s.workweekType === '5_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days">5 ימים (8.6/7.6ש׳)</button>
            <button type="button" class="m3-btn-group-item ${s.workweekType === '5_days_40h' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="5_days_40h">ציבורי (40ש׳)</button>
            <button type="button" class="m3-btn-group-item ${s.workweekType === '6_days' ? 'active' : ''}" data-action="setting-set" data-key="workweekType" data-val="6_days">6 ימים (42ש׳)</button>
          </div>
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
            <label class="field-label" for="select-israel-city" title="שבת קרובה (${formatShortHebDate(preview.fridayYmd)}): כניסה ${preview.entryTime}, יציאה ${preview.exitTime}">עיר לזמני שבת וחגים</label>
            <select id="select-israel-city" class="m3-select" data-setting-input="city">
              ${ISRAEL_CITIES.map(
                (c) =>
                  `<option value="${c.id}" ${(s.city || 'tel_aviv') === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
              ).join('')}
            </select>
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
            <div class="${s.workweekType !== '6_days' ? 'field-row-2' : ''}">
              <div class="field-group">
                <label class="field-label">יום המנוחה השבועי</label>
                <div class="m3-btn-group m3-btn-group-grid-3" role="group">
                  <button type="button" class="m3-btn-group-item ${s.restDay === 'saturday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="saturday">שבת</button>
                  <button type="button" class="m3-btn-group-item ${s.restDay === 'friday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="friday">שישי</button>
                  <button type="button" class="m3-btn-group-item ${s.restDay === 'sunday' ? 'active' : ''}" data-action="setting-set" data-key="restDay" data-val="sunday">ראשון</button>
                </div>
              </div>
              ${
                s.workweekType !== '6_days'
                  ? `<div class="field-group">
                      <label class="field-label" for="select-holiday-eve-hours">תקן ערב חג</label>
                      <select id="select-holiday-eve-hours" class="m3-select" data-setting-input="holidayEveHours">
                        <option value="7" ${Number(s.holidayEveHours) !== 8 ? 'selected' : ''}>7 שעות (נפוץ)</option>
                        <option value="8" ${Number(s.holidayEveHours) === 8 ? 'selected' : ''}>8 שעות (תקרה)</option>
                      </select>
                    </div>`
                  : ''
              }
            </div>

            <div class="field-group">
              <label class="field-label">קביעת זמני שבת וחג</label>
              <div class="m3-btn-group m3-btn-group-grid-2" role="group">
                <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode !== 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="auto" id="btn-shabbat-auto">אוטומטי לפי עיר</button>
                <button type="button" class="m3-btn-group-item ${s.shabbatTimeMode === 'manual' ? 'active' : ''}" data-action="setting-set" data-key="shabbatTimeMode" data-val="manual" id="btn-shabbat-manual">שעה קבועה ידנית</button>
              </div>
            </div>

            <div class="m3-switch-row" style="margin-bottom:0" title="ראש השנה, כיפור, סוכות, פסח, עצמאות ושבועות">
              <div class="field-label">זיהוי אוטומטי של 9 ימי החג הממלכתיים</div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.autoDetectHolidays !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoDetectHolidays" aria-label="זיהוי אוטומטי של חגים"></button>
            </div>
          </div>
        </details>
      </section>

      <!-- Card 3: Net Salary, Tax Credit Points, Pension & Keren Hishtalmut -->
      ${(() => {
        const viewTaxConstants = getConstantsForMonth(getViewReferenceYmd());
        const cpMonthly = viewTaxConstants.creditPointMonthly;
        return `
      <section class="surface-card">
        <div class="card-header">
          <h2>מסים, פנסיה וקרן השתלמות</h2>
          <span class="card-header-meta tabular nowrap"><bdi class="ltr-inline">-${formatCurrencyILS(Number(s.creditPoints || 0) * cpMonthly)}</bdi>/ח׳</span>
        </div>

        <div class="field-group">
          <label class="field-label" for="input-credit-points" title="שווי נקודת זיכוי: ${cpMonthly} ₪ לחודש">נקודות זיכוי ממס הכנסה</label>
          <div class="chip-row" style="margin-bottom:6px">
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.25 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.25" data-type="number">גבר (2.25)</button>
            <button type="button" class="m3-chip ${Number(s.creditPoints) === 2.75 ? 'active' : ''}" data-action="setting-set" data-key="creditPoints" data-val="2.75" data-type="number">אישה (2.75)</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="2">+2 משוחרר/ת</button>
            <button type="button" class="m3-chip" data-action="add-credit-points" data-delta="1">+1 תואר</button>
          </div>
          <input id="input-credit-points" class="m3-input tabular" dir="ltr" type="number" step="any" inputmode="decimal" enterkeyhint="done" min="0" max="50" value="${escapeHtml(s.creditPoints)}" data-setting-input="creditPoints" />
        </div>

        <div class="m3-switch-row" title="כולל זיכוי מס 35% לפי סעיף 45א">
          <div class="field-label">${isSecurity ? 'פנסיה מוגדלת באבטחה (7% עובד, 7.5% מעסיק)' : 'הפרשת חובה לפנסיה (6% עובד, 6.5% מעסיק)'}</div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.enablePension ? 'true' : 'false'}" data-action="toggle-setting" data-key="enablePension" aria-label="הפעל הפרשת פנסיה"></button>
        </div>

        <div class="m3-switch-row" style="margin-bottom:4px" title="תקרה פטורה ממס: 15,712 ₪ לחודש">
          <div class="field-label">קרן השתלמות (2.5% עובד, 7.5% מעסיק)</div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.enableKerenHishtalmut ? 'true' : 'false'}" data-action="toggle-setting" data-key="enableKerenHishtalmut" aria-label="קרן השתלמות"></button>
        </div>

        ${
          s.enablePension || s.enableKerenHishtalmut
            ? `<details class="m3-accordion" data-accordion-id="set-pension-adv" ${isAccordionOpen('set-pension-adv') ? 'open' : ''}>
                <summary>אחוזי הפרשה ובסיס פנסיה וקה"ש</summary>
                <div class="m3-accordion-body">
                  ${
                    s.enablePension || (isSecurity && s.enableKerenHishtalmut)
                      ? `<div class="${s.enablePension && (!isSecurity || s.enableKerenHishtalmut) ? 'field-row-2' : ''}">
                           ${
                             s.enablePension
                               ? `<div class="field-group">
                                    <label class="field-label" for="input-pension-pct">אחוז עובד לפנסיה (%)</label>
                                    <input id="input-pension-pct" class="m3-input tabular" dir="ltr" type="number" step="any" inputmode="decimal" enterkeyhint="done" min="0" max="100" value="${escapeHtml(s.pensionEmployeePct)}" data-setting-input="pensionEmployeePct" />
                                  </div>`
                               : ''
                           }
                           ${
                             isSecurity
                               ? s.enableKerenHishtalmut
                                 ? `<div class="field-group">
                                      <label class="field-label" for="select-security-kh-base">בסיס קה"ש (אבטחה)</label>
                                      <select id="select-security-kh-base" class="m3-select" data-setting-input="securityKhBaseMode">
                                        <option value="actual_base" ${(s.securityKhBaseMode || 'actual_base') === 'actual_base' ? 'selected' : ''}>יסוד בפועל + הבראה (הסכם)</option>
                                        <option value="min_wage" ${s.securityKhBaseMode === 'min_wage' ? 'selected' : ''}>מינימום 35.40 ₪ + הבראה (צו 2022)</option>
                                      </select>
                                    </div>`
                                 : ''
                               : s.enablePension
                                 ? `<div class="field-group">
                                      <label class="field-label" for="select-pension-base">שכר קובע לפנסיה</label>
                                      <select id="select-pension-base" class="m3-select" data-setting-input="pensionBaseMode">
                                        <option value="regular_base" ${s.pensionBaseMode === 'regular_base' ? 'selected' : ''}>שעות רגילות בלבד (חוק)</option>
                                        <option value="all_work" ${s.pensionBaseMode === 'all_work' ? 'selected' : ''}>כלל שכר עבודה</option>
                                      </select>
                                    </div>`
                                 : ''
                           }
                         </div>`
                      : ''
                  }
                  ${
                    s.enableKerenHishtalmut
                      ? `<div class="m3-switch-row" style="margin-bottom:0" title="מעבר לתקרה תיזקף הטבת מס (זקיפת שווי)">
                           <div class="field-label">הגבל הפרשה לתקרה הפטורה (15,712 ₪)</div>
                           <button type="button" class="m3-switch" role="switch" aria-checked="${s.khCapToExempt ? 'true' : 'false'}" data-action="toggle-setting" data-key="khCapToExempt" aria-label="הגבלת קה״ש לתקרה הפטורה"></button>
                         </div>`
                      : ''
                  }
                </div>
              </details>`
            : ''
        }
        <div style="margin-top:12px">
          <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-tax-constants">
            <span class="icon" style="width:15px;height:15px">${ICONS.gavel}</span>
            <span>קבועי שכר לפי שנת מס והשוואת שנים</span>
          </button>
        </div>
      </section>`;
      })()}

      <!-- Card 4: Appearance, Templates, Backup & Cloud -->
      <section class="surface-card">
        <div class="card-header">
          <h2>עיצוב, גיבוי וסנכרון ענן</h2>
        </div>

        <div class="field-group">
          <label class="field-label">פלטת צבעים</label>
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
            <span class="icon">${state.firebaseReady && !state.user ? ICONS.google : ICONS.cloud}</span>
            <span>${state.firebaseSource === 'env' ? (state.user ? 'חשבון ענן' : 'התחבר עם Google') : 'הגדר סנכרון ענן'}</span>
          </button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="toggle-theme">
            <span class="icon">${s.colorScheme === 'dark' ? ICONS.sun : ICONS.moon}</span>
            <span>${s.colorScheme === 'dark' ? 'מצב בהיר' : 'מצב כהה'}</span>
          </button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-json-backup">
            <span class="icon">${ICONS.download}</span>
            <span>ייצוא קובץ גיבוי</span>
          </button>
          <label class="m3-btn m3-btn-outlined m3-btn-sm" style="cursor:pointer">
            <span class="icon">${ICONS.upload}</span>
            <span>שחזור מגיבוי</span>
            <input type="file" accept=".json,application/json" id="input-json-restore" class="sr-only" aria-label="ייבוא קובץ גיבוי JSON" />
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
                      <span class="m3-chip active"><bdi>${escapeHtml(tpl.name)}</bdi> <bdi class="ltr-inline">${escapeHtml(tpl.startTime)}–${escapeHtml(tpl.endTime)}</bdi></span>
                      <button type="button" class="template-chip-del" data-action="delete-custom-template" data-id="${escapeHtml(tpl.id)}" aria-label="מחק תבנית ${escapeHtml(tpl.name)}">×</button>
                    </span>`,
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }

        <details class="m3-accordion" data-accordion-id="set-breaks-adv" ${isAccordionOpen('set-breaks-adv') ? 'open' : ''}>
          <summary>הפסקות, תוספת לילה וחוק 8 שעות</summary>
          <div class="m3-accordion-body">
            <div class="field-row-2">
              <div class="field-group">
                <label class="field-label" for="input-default-break">הפסקה כברירת מחדל (דק׳)</label>
                <input id="input-default-break" class="m3-input tabular" dir="ltr" type="number" min="0" max="1440" step="1" inputmode="numeric" enterkeyhint="next" value="${escapeHtml(s.defaultBreakMinutes)}" data-setting-input="defaultBreakMinutes" />
              </div>
              <div class="field-group">
                <label class="field-label" for="input-night-bonus">תוספת הסכמית ללילה (%)</label>
                <input id="input-night-bonus" class="m3-input tabular" dir="ltr" type="number" min="0" max="200" step="any" inputmode="decimal" enterkeyhint="done" value="${escapeHtml(s.nightBonusPercent)}" data-setting-input="nightBonusPercent" />
              </div>
            </div>

            <div class="m3-switch-row" title="${isSecurity ? 'מומלץ באבטחה כשאין אפשרות לעזוב עמדה' : 'כאשר המעסיק משלם על ההפסקה'}">
              <div class="field-label">הפסקה בתשלום כברירת מחדל</div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.breakPaid ? 'true' : 'false'}" data-action="toggle-setting" data-key="breakPaid" aria-label="הפסקה בתשלום"></button>
            </div>

            <div class="m3-switch-row" title="פחות מ-8 שעות מנוחה בין משמרות מאוחד לשעות נוספות">
              <div class="field-label">חוק 8 שעות מנוחה בין משמרות</div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.enforce8hRestRule ? 'true' : 'false'}" data-action="toggle-setting" data-key="enforce8hRestRule" aria-label="חוק 8 שעות מנוחה"></button>
            </div>

            <div class="m3-switch-row" style="margin-bottom:${!isSecurity ? '8px' : '0'}" title="${isSecurity ? 'מומלץ כבוי באבטחה' : 'כשלא הוזנה הפסקה ידנית'}">
              <div class="field-label">ניכוי הפסקה אוטומטי (30 דק׳) מעל 6 שעות</div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.autoBreakOver6h ? 'true' : 'false'}" data-action="toggle-setting" data-key="autoBreakOver6h" aria-label="ניכוי הפסקה אוטומטי"></button>
            </div>

            ${
              !isSecurity
                ? `<div class="m3-switch-row" style="margin-bottom:0" title="עבודת כפיים: התראה מעל 6 ש׳; שאינה כפיים: מעל 9 ש׳ (5 ימים) או 8 ש׳ (6 ימים)">
                     <div class="field-label">עבודת כפיים</div>
                     <button type="button" class="m3-switch" role="switch" aria-checked="${s.isManualLabor ? 'true' : 'false'}" data-action="toggle-setting" data-key="isManualLabor" aria-label="עבודת כפיים"></button>
                   </div>`
                : ''
            }
          </div>
        </details>
        ${renderTrashAccordion()}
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
        <p id="confirm-modal-desc" class="modal-body-text">${escapeHtml(m.message)}</p>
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
          <span class="icon">${ICONS.today}</span>
          <span>זוהה חג שבתון בחוק: <strong>${escapeHtml(info.name)}</strong> — תעריף 150%/175%/200%${endText}</span>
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
          <span class="icon">${ICONS.today}</span>
          <span>זוהה ערב חג בחוק: <strong>${escapeHtml(info.name)}</strong> — תקן יום מקוצר (${eveHours}ש׳) ו-150% מכניסת החג (<bdi class="ltr-inline">${z.entryTime}</bdi>${locSuffix}).</span>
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
            <span>צו הרחבה אבטחה (36 שעות): תקן ערב מנוחה <strong>7 שעות</strong>, שעות החל מ-<strong><bdi class="ltr-inline">16:00</bdi></strong> מחושבות אוטומטית ב-<bdi class="ltr-inline">150%+</bdi> (ללא תלות בשקיעה).</span>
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
            <span>ערב ${restLabel}: תקן <strong>7 שעות</strong>, כניסת ${restLabel}${locSuffix} בתאריך זה: <strong><bdi class="ltr-inline">${z.entryTime}</bdi></strong> (<bdi class="ltr-inline">150%+</bdi>).</span>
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

  return `
    <div class="modal-backdrop ${rerenderClass}" data-action="close-modal-backdrop">
      <div class="modal-sheet ${rerenderClass}" role="dialog" aria-modal="true" aria-labelledby="shift-modal-title">
        <div class="modal-header">
          <h2 id="shift-modal-title">${isEdit ? 'עריכת משמרת' : 'הוספת משמרת'}</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור">
            <span class="icon">${ICONS.close}</span>
          </button>
        </div>

        <form id="shift-form" novalidate>
          ${
            state.modal?.restoredDraft
              ? `<div class="insight-banner info" style="margin-bottom:12px">
                   <span class="icon">${ICONS.info}</span>
                   <div style="flex:1">
                     <strong>שוחזרה טיוטת משמרת שלא נשמרה</strong>
                   </div>
                   <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="discard-shift-draft">נקה טיוטה</button>
                 </div>`
              : ''
          }
          ${state.modal?.error ? `<div class="error-box" role="alert">${escapeHtml(state.modal.error)}</div>` : ''}

          <!-- Entry Type Selector (Work vs Paid Leave) -->
          <div class="field-group">
            <span class="field-label">סוג יום</span>
            <div class="m3-btn-group m3-btn-group-grid-5" role="group" aria-label="בחירת סוג יום">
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
                  <span><bdi>${escapeHtml(tpl.name)}</bdi></span>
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
              <label class="field-label" for="shift-end" title="תומך במשמרת העוברת חצות">שעת סיום</label>
              <input id="shift-end" class="m3-input tabular" type="time" required value="${escapeHtml(shift.endTime)}" data-shift-field="endTime" />
            </div>
          </div>`
              : !isMiluim
                ? `
          <div class="field-group">
            <label class="field-label" for="shift-paid-hours">שעות משולמות ליום</label>
            <input id="shift-paid-hours" class="m3-input tabular" dir="ltr" type="number" min="0.5" max="24" step="any" inputmode="decimal" enterkeyhint="next" required value="${escapeHtml(shift.paidHours ?? getDefaultLeaveDayHours(norm))}" data-shift-field="paidHours" />
          </div>`
                : ''
          }

          <div class="field-group">
            <label class="field-label" for="shift-note">הערה (אופציונלי)</label>
            <input id="shift-note" class="m3-input" type="text" maxlength="1000" enterkeyhint="done" placeholder="${isSecurity ? 'למשל: עמדת שער ראשי, סיור, מטווח, החלפה...' : 'למשל: משמרת צהריים, כוננות, החלפה...'}" value="${escapeHtml(shift.note || '')}" data-shift-field="note" />
          </div>

          ${
            isWork
              ? `
          <details class="m3-accordion" style="margin-bottom:14px" ${hasShiftOverrides ? 'open' : ''}>
            <summary>אפשרויות נוספות (הפסקה, שכר שונה, הסעה, תעריף יום, תבנית ומועדפת)</summary>
            <div class="m3-accordion-body">
              <div class="field-row-2">
                <div class="field-group">
                  <label class="field-label" for="shift-break">הפסקה (דקות)</label>
                  <input id="shift-break" class="m3-input tabular" dir="ltr" type="number" min="0" max="240" step="1" inputmode="numeric" enterkeyhint="done" value="${Number(shift.breakMinutes || 0)}" data-shift-field="breakMinutes" />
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
                    <input id="shift-custom-rate" class="m3-input tabular" dir="ltr" type="number" min="1" max="100000" step="any" inputmode="decimal" enterkeyhint="done" required placeholder="הזן שכר שעתי בסיסי למשמרת (₪)" aria-label="שכר שעתי מותאם למשמרת" value="${escapeHtml(shift.customHourlyRate ?? '')}" data-shift-field="customHourlyRate" />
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
                <label class="field-label">תעריף יום</label>
                <div class="m3-btn-group m3-btn-group-grid-5" role="group" aria-label="תעריף יום המשמרת">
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
                  enterkeyhint="done"
                  placeholder="שמור משמרת זו כתבנית (שם תבנית)..."
                  aria-label="שם לתבנית משמרת אישית"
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
        <div style="font-size:0.8rem;font-weight:700;opacity:0.82">חישוב צפוי למשמרת</div>
        <div class="inline-meta tabular" style="font-size:0.86rem;font-weight:600">
          ${
            et === 'miluim'
              ? '<span>יום מילואים (מאריך את חלון המועדפת ביום אחד)</span>'
              : et !== 'work'
                ? `<span>${formatMinutesToHM(preview.netMinutes)} שעות משולמות</span><span>${preview.baseHourlyRate.toFixed(2)} ₪/ש׳</span>`
                : `<span>${formatMinutesToHM(preview.netMinutes)} שעות נטו</span><span>תקן ${(preview.activeThresholdMin / 60).toFixed(1)} ש׳</span><span>${preview.baseHourlyRate.toFixed(2)} ₪/ש׳</span>`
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
            <h2 id="auth-modal-title">חשבון מסונכרן לענן</h2>
            <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור"><span class="icon">${ICONS.close}</span></button>
          </div>

          <div style="display:flex;align-items:center;gap:14px;padding:16px;border-radius:20px;background:var(--md-surface-low);margin-bottom:16px">
            <span class="auth-avatar" style="width:48px;height:48px;font-size:1.2rem">
              ${safePhoto ? `<img src="${escapeHtml(safePhoto)}" alt="" referrerpolicy="no-referrer" />` : escapeHtml((u.displayName || u.email || 'U').charAt(0).toUpperCase())}
            </span>
            <div>
              <div style="font-weight:800;font-size:1.05rem"><bdi>${escapeHtml(u.displayName || 'משתמש מחובר')}</bdi></div>
              <div style="font-size:0.86rem;color:var(--md-on-surface-variant)"><bdi class="ltr-inline">${escapeHtml(u.email || '')}</bdi></div>
              <div class="auth-chip-status" style="margin-top:4px"><span class="status-dot ${getCloudSyncStatusDisplay().dotClass}"></span>${getCloudSyncStatusDisplay().text}</div>
            </div>
          </div>
          ${
            state.cacheFallbackNote
              ? `<div class="insight-banner warning" style="margin-bottom:12px" role="status">
                   <span class="icon">${ICONS.warning}</span>
                   <span>${escapeHtml(state.cacheFallbackNote)}</span>
                 </div>`
              : ''
          }

          <p class="modal-body-text">כל המשמרות והגדרות השכר שלך נשמרות אוטומטית בענן ומאובטחות לחשבונך בלבד.</p>

          <div class="modal-actions" style="justify-content:${source === 'env' ? 'flex-end' : 'space-between'}">
            ${source === 'env' ? '' : '<button type="button" class="m3-btn m3-btn-outlined" data-action="auth-switch-mode" data-mode="config">הגדרות חיבור ענן</button>'}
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
          <h2 id="auth-modal-title">${effectiveMode === 'config' ? 'הגדרת סנכרון ענן' : 'התחברות עם Google'}</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור"><span class="icon">${ICONS.close}</span></button>
        </div>

        ${
          source === 'env'
            ? ''
            : `
          <div class="m3-btn-group m3-btn-group-grid-2" style="width:100%;margin-bottom:16px">
            <button type="button" class="m3-btn-group-item ${effectiveMode === 'login' ? 'active' : ''}" data-action="auth-switch-mode" data-mode="login">התחברות</button>
            <button type="button" class="m3-btn-group-item ${effectiveMode === 'config' ? 'active' : ''}" data-action="auth-switch-mode" data-mode="config">הגדרת חיבור</button>
          </div>`
        }

        ${state.authError ? `<div class="error-box" role="alert">${escapeHtml(state.authError)}</div>` : ''}
        ${state.authMessage ? `<div class="success-box" role="status">${escapeHtml(state.authMessage)}</div>` : ''}

        ${
          effectiveMode === 'config'
            ? `
          <p class="modal-body-text">
            הדבק את פרטי החיבור לשירות הענן כדי להפעיל גיבוי וסנכרון בין מכשירים.
          </p>
          <form id="firebase-config-form">
            <div class="field-group">
              <label class="field-label" for="firebase-config-textarea">פרטי חיבור לשירות הענן</label>
              <textarea id="firebase-config-textarea" class="m3-textarea" dir="ltr" autocomplete="off" spellcheck="false" placeholder='{\n  "apiKey": "...",\n  "authDomain": "my-app.firebaseapp.com",\n  "projectId": "my-app",\n  "appId": "1:123:web:abc"\n}'>${escapeHtml(textareaValue)}</textarea>
            </div>
            <div class="modal-actions" style="justify-content:space-between">
              ${
                source === 'runtime'
                  ? `<button type="button" class="m3-btn m3-btn-danger m3-btn-sm" data-action="clear-firebase-config">${state.confirmClearConfig ? 'לחץ שוב לאישור ניתוק' : 'נתק סנכרון ענן'}</button>`
                  : `<span></span>`
              }
              <button type="submit" class="m3-btn m3-btn-filled">שמור וחבר לענן</button>
            </div>
          </form>
        `
            : !state.firebaseReady
              ? `
          <div class="insight-banner warning" style="margin-bottom:14px">
            <span class="icon">${ICONS.cloud}</span>
            <div>
              <strong>סנכרון הענן טרם הוגדר</strong>
              <span>כדי לסנכרן משמרות בין מכשירים, הגדר חיבור לענן בלשונית "הגדרת חיבור". בינתיים האפליקציה פועלת במלואה בשמירה מקומית.</span>
            </div>
          </div>
          <button type="button" class="m3-btn m3-btn-filled" style="width:100%" data-action="auth-switch-mode" data-mode="config">
            <span class="icon">${ICONS.cloud}</span>
            <span>הגדר סנכרון ענן</span>
          </button>
        `
              : `
          <p class="modal-body-text">
            התחבר באמצעות חשבון Google כדי לשמור ולסנכרן אוטומטית את המשמרות וההגדרות שלך מכל מכשיר.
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
  syncStateToUrl();

  const root = document.getElementById('app');
  const existingModalSheet = root.querySelector('.modal-sheet');
  const wasModalOpen = Boolean(existingModalSheet);
  const prevModalScrollTop = existingModalSheet ? existingModalSheet.scrollTop : 0;
  const prevBarWidths = snapshotProportionBarWidths(root);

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
          shifts: state.shifts,
          deltaMonthKey: state.deltaMonthKey,
          deltaYearA: state.deltaYearA,
          deltaYearB: state.deltaYearB,
          deltaManualGross: state.deltaManualGross,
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
    recordDiagnosticEvent('error', 'view_render', { message: err?.message || 'render_error', tab: state.tab });
    viewHtml = `
      <div class="lazy-loading-box" style="flex-direction:column;gap:12px">
        <span class="icon">${ICONS.warning}</span>
        <span>אירעה שגיאה בהצגת הלשונית. נסה שוב או חזור למסך משמרות.</span>
        <div class="chip-row" style="justify-content:center">
          <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="set-tab" data-tab="dashboard">חזרה למשמרות</button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-json-backup">ייצוא גיבוי (JSON)</button>
          <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="copy-diagnostics">העתק אבחון</button>
        </div>
      </div>
    `;
  }

  const showQuickAddFab = state.tab === 'dashboard' && !state.modal;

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
      showQuickAddFab
        ? `<button type="button" class="quick-add-fab no-print" data-action="open-add-shift" aria-label="הוספת משמרת חדשה" title="הוספת משמרת חדשה">
             <span class="icon icon-lg">${ICONS.add}</span>
           </button>`
        : ''
    }

    ${renderModal(wasModalOpen)}
  `;

  state.lastRenderedTab = state.tab;
  animateProportionBars(root, prevBarWidths);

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
  const liveHist = panel ? panel.querySelector('#audit-history-slot') : null;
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
  void liveHist;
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
      recordDiagnosticEvent('info', 'tab_switch', { tab: state.tab });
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

    case 'undo-delete-samples':
      await undoDeleteSampleShifts();
      break;

    case 'undo-audit-clear':
      if (state.lastClearedAudit?.monthKey && state.lastClearedAudit?.data) {
        const { monthKey, data } = state.lastClearedAudit;
        state.lastClearedAudit = null;
        state.payslipAudit[monthKey] = data;
        savePayslipAuditStore(state.payslipAudit);
        showToast('נתוני בדיקת התלוש שוחזרו');
        render();
      }
      break;

    case 'discard-shift-draft':
      clearShiftDraft();
      if (state.modal?.type === 'shift') {
        const sNorm = normalizeSettings(state.settings);
        const isSec = sNorm.employmentSector === 'security';
        state.modal.restoredDraft = false;
        state.modal.dirty = false;
        state.modal.shift = {
          ...state.modal.shift,
          entryType: 'work',
          startTime: isSec ? '07:00' : '08:00',
          endTime: isSec ? '16:00' : '17:06',
          breakMinutes: isSec ? Number(sNorm.defaultBreakMinutes || 0) : Number(sNorm.defaultBreakMinutes || 30),
          breakPaid: Boolean(sNorm.breakPaid),
          paidHours: getDefaultLeaveDayHours(sNorm),
          dayType: 'regular',
          useCustomRate: false,
          customHourlyRate: '',
          usedCompanyShuttle: null,
          preferredWorkEligible: true,
          note: '',
        };
        render();
      }
      break;

    case 'copy-diagnostics':
      await copyDiagnosticsToClipboard();
      break;

    case 'dismiss-error-boundary': {
      state.fatalError = null;
      const overlay = document.getElementById('sachar-error-boundary');
      if (overlay) overlay.remove();
      state.tab = 'dashboard';
      render();
      break;
    }

    case 'reload-app':
      window.location.reload();
      break;

    case 'dismiss-toast':
      clearTimeout(toastTimer);
      toastTimer = null;
      state.toast = null;
      renderToastOnly();
      break;

    case 'sw-apply-update':
      flushPendingSettingsWrite();
      commitPendingUndoDelete();
      if (pendingSwWorker) {
        pendingSwWorker.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
      break;

    case 'set-analytics-tab':
      state.analyticsTab = target.dataset.subtab || 'payslip';
      render();
      break;

    case 'set-law-subtab':
      state.lawSubTab = target.dataset.subtab || 'security';
      render();
      break;

    case 'open-tax-constants':
      flushPendingSettingsWrite();
      state.tab = 'law';
      state.lawSubTab = 'constants';
      ensureLazyTab('law');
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

    case 'step-annual-year': {
      const delta = Number(target.dataset.delta || 0);
      state.annualYear = Math.min(2050, Math.max(2020, state.annualYear + delta));
      render();
      break;
    }

    case 'show-more-shifts':
      state.visibleShiftsCount += SHIFT_LIST_PAGE_SIZE;
      render();
      break;

    case 'jump-to-month': {
      const yr = Number(target.dataset.year);
      const mo = Number(target.dataset.month);
      if (Number.isInteger(yr) && Number.isInteger(mo) && mo >= 1 && mo <= 12) {
        state.viewYear = yr;
        state.viewMonth = mo;
        state.visibleShiftsCount = SHIFT_LIST_PAGE_SIZE;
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
        state.lastClearedAudit = { monthKey: mk, data: { ...state.payslipAudit[mk] } };
        delete state.payslipAudit[mk];
        savePayslipAuditStore(state.payslipAudit);
        showToast('שדות ההשוואה נוקו', {
          duration: 6000,
          actionLabel: 'בטל',
          actionType: 'undo-audit-clear',
        });
        render();
      }
      break;
    }

    case 'audit-jump-month': {
      const yr = Number(target.dataset.year);
      const mo = Number(target.dataset.month);
      if (Number.isInteger(yr) && Number.isInteger(mo) && mo >= 1 && mo <= 12) {
        state.auditYear = yr;
        state.auditMonth = mo;
        state.annualSubTab = 'audit';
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
      state.visibleShiftsCount = SHIFT_LIST_PAGE_SIZE;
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
      state.visibleShiftsCount = SHIFT_LIST_PAGE_SIZE;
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
      state.visibleShiftsCount = SHIFT_LIST_PAGE_SIZE;
      render();
      break;

    case 'next-month':
      state.viewMonth += 1;
      if (state.viewMonth > 12) {
        state.viewMonth = 1;
        state.viewYear += 1;
        state.holidayGuideYear = state.viewYear;
      }
      state.visibleShiftsCount = SHIFT_LIST_PAGE_SIZE;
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
      state.visibleShiftsCount = SHIFT_LIST_PAGE_SIZE;
      render();
      break;

    case 'toggle-theme':
      await persistSettings({ colorScheme: state.settings.colorScheme === 'dark' ? 'light' : 'dark' });
      break;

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
        state.modal.dirty = true;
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
        state.modal.dirty = true;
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
          state.modal.dirty = true;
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

    case 'restore-last-template':
      if (state.lastDeletedTemplateId) {
        const id = state.lastDeletedTemplateId;
        state.lastDeletedTemplateId = null;
        await restoreTemplateFromTrash(id);
      }
      break;

    case 'restore-trash-shift':
      await restoreShiftFromTrash(target.dataset.id);
      break;

    case 'purge-trash-shift':
      confirmPurgeShiftFromTrash(target.dataset.id);
      break;

    case 'restore-trash-template':
      await restoreTemplateFromTrash(target.dataset.id);
      break;

    case 'purge-trash-template':
      confirmPurgeTemplateFromTrash(target.dataset.id);
      break;

    case 'shift-break-paid':
      if (state.modal?.type === 'shift') {
        state.modal.dirty = true;
        state.modal.showAdvanced = true;
        state.modal.shift.breakPaid = target.dataset.val === 'true';
        render();
      }
      break;

    case 'shift-day-type':
      if (state.modal?.type === 'shift') {
        state.modal.dirty = true;
        state.modal.showAdvanced = true;
        state.modal.shift.dayType = target.dataset.val;
        render();
      }
      break;

    case 'shift-preferred-eligible':
      if (state.modal?.type === 'shift') {
        state.modal.dirty = true;
        state.modal.showAdvanced = true;
        state.modal.shift.preferredWorkEligible = target.dataset.val !== 'false';
        render();
      }
      break;

    case 'shift-company-shuttle':
      if (state.modal?.type === 'shift') {
        state.modal.dirty = true;
        state.modal.showAdvanced = true;
        const v = target.dataset.val;
        state.modal.shift.usedCompanyShuttle = v === 'true' ? true : v === 'false' ? false : null;
        render();
      }
      break;

    case 'shift-rate-mode':
      if (state.modal?.type === 'shift') {
        const isCustom = target.dataset.val === 'custom';
        state.modal.dirty = true;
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
        state.modal.dirty = true;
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

    case 'export-106-csv':
      exportForm106CSV();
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
      state.confirmClearConfig = false;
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
        showToast('התחברת בהצלחה עם Google');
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
      if (!state.confirmClearConfig) {
        state.confirmClearConfig = true;
        render();
        break;
      }
      state.confirmClearConfig = false;
      try {
        await clearRuntimeConfig();
        state.authMessage = 'סנכרון הענן הוסר. האתר עבר למצב מקומי.';
        bindFirebaseAuth();
      } catch (err) {
        showToast(translateFirebaseError(err));
      }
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
    state.visibleShiftsCount = SHIFT_LIST_PAGE_SIZE;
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
    state.modal.dirty = true;
    state.modal.shift[shiftField] =
      shiftField === 'breakMinutes' || shiftField === 'paidHours'
        ? el.value === ''
          ? ''
          : Number(el.value)
        : el.value;
    if (shiftField === 'note') {
      if (!state.modal.shift.id) saveShiftDraft(state.modal.shift);
      return;
    }
    if (!state.modal.shift.id) saveShiftDraft(state.modal.shift);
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

  // Retroactive delta tool manual gross input (preserve focus + caret)
  if (el.dataset?.deltaControl === 'manualGross') {
    const cursorPos = el.selectionStart;
    state.deltaManualGross = el.value;
    render();
    const nextInp = document.getElementById('delta-manual-gross');
    if (nextInp) {
      nextInp.focus();
      if (typeof cursorPos === 'number') nextInp.setSelectionRange(cursorPos, cursorPos);
    }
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
    if (!state.modal.shift.id) saveShiftDraft(state.modal.shift);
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

  const deltaCtrl = el.dataset?.deltaControl;
  if (deltaCtrl === 'month') {
    state.deltaMonthKey = el.value;
    render();
    return;
  }
  if (deltaCtrl === 'yearA') {
    state.deltaYearA = Number(el.value) || 2025;
    render();
    return;
  }
  if (deltaCtrl === 'yearB') {
    state.deltaYearB = Number(el.value) || 2026;
    render();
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
      state.authMessage = 'סנכרון הענן הוגדר. כעת ניתן להתחבר עם Google.';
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

  // Keyboard activation for clickable cards & table rows (role="button")
  if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLElement) {
    const roleBtn = e.target.closest('[role="button"][data-action]');
    if (roleBtn && roleBtn === e.target) {
      e.preventDefault();
      roleBtn.click();
      return;
    }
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

function promptSwUpdate(worker) {
  if (!worker) return;
  pendingSwWorker = worker;
  recordDiagnosticEvent('info', 'sw_update_available', { tab: state.tab });
  showToast('גרסה חדשה זמינה', {
    duration: 0,
    actionLabel: 'רענן לעדכון',
    actionType: 'sw-apply-update',
    icon: ICONS.info,
    actionIcon: ICONS.refresh,
    dismissible: true,
  });
}

async function copyDiagnosticsToClipboard() {
  const report = buildDiagnosticsReport({
    appVersion: APP_VERSION_TAG,
    schemaVersion: SCHEMA_VERSION,
    lastError: state.fatalError,
    tab: state.tab,
    isOffline: state.isOffline,
  });
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(report);
      showToast('פרטי האבחון הועתקו (ללא נתוני שכר או משמרות)');
      return;
    }
  } catch {
    // Fallback below
  }
  const ta = document.createElement('textarea');
  ta.value = report;
  ta.setAttribute('readonly', 'true');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast('פרטי האבחון הועתקו (ללא נתוני שכר או משמרות)');
  } catch {
    showToast('לא ניתן להעתיק אוטומטית — נסה לייצא גיבוי JSON.');
  } finally {
    ta.remove();
  }
}

function showErrorBoundary(errInfo, kind = 'runtime_error') {
  state.fatalError = {
    kind,
    message: errInfo?.message || String(errInfo || 'Unknown error'),
    source: errInfo?.source || '',
    line: Number.isInteger(errInfo?.line) ? errInfo.line : null,
    col: Number.isInteger(errInfo?.col) ? errInfo.col : null,
    ts: new Date().toISOString(),
  };
  recordDiagnosticEvent('error', kind, {
    message: state.fatalError.message,
    source: state.fatalError.source,
    line: state.fatalError.line,
    col: state.fatalError.col,
    tab: state.tab,
  });

  if (typeof document === 'undefined' || !document.body) return;
  let overlay = document.getElementById('sachar-error-boundary');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'sachar-error-boundary';
    overlay.className = 'error-boundary-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'err-boundary-title');
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = `
    <div class="error-boundary-card">
      <div class="error-boundary-head">
        <span class="icon icon-lg">${ICONS.warning}</span>
        <h2 id="err-boundary-title">אירעה תקלה בלתי צפויה באפליקציה</h2>
      </div>
      <p class="modal-body-text">הנתונים השמורים שלך (משמרות והגדרות) לא נפגעו. ניתן לנסות לשחזר את התצוגה, לייצא גיבוי JSON או להעתיק פרטי אבחון טכניים (ללא מידע פיננסי).</p>
      <div class="chip-row" style="margin-top:12px">
        <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="dismiss-error-boundary">נסה לשחזר תצוגה</button>
        <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="export-json-backup">ייצוא גיבוי נתונים (JSON)</button>
        <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="copy-diagnostics">העתק פרטי אבחון</button>
        <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="reload-app">טען מחדש</button>
      </div>
    </div>
  `;
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    const msg = event?.message || event?.error?.message || '';
    // Ignore benign cross-origin / ResizeObserver noise
    if (!msg || /ResizeObserver loop/i.test(msg)) return;
    showErrorBoundary(
      {
        message: msg,
        source: event?.filename || '',
        line: event?.lineno ?? null,
        col: event?.colno ?? null,
      },
      'window_error',
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    const msg = reason?.message || String(reason || 'Unhandled promise rejection');
    // Log silently for network/offline rejections; escalate unexpected runtime crashes
    if (/Failed to fetch|NetworkError|auth\/network-request-failed|offline/i.test(msg)) {
      recordDiagnosticEvent('warn', 'unhandled_network_rejection', { message: msg, tab: state.tab });
      return;
    }
    recordDiagnosticEvent('error', 'unhandled_rejection', { message: msg, tab: state.tab });
  });
}

// Register Offline PWA Service Worker with explicit user-confirmed update prompt
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swRefreshing) return;
    swRefreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          promptSwUpdate(reg.waiting);
        }
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              promptSwUpdate(reg.waiting || installing);
            }
          });
        });
      })
      .catch(() => {
        // Service worker registration is optional in non-HTTPS/private contexts
      });
  });
}

// Boot
requestPersistentStorage();
readStateFromUrl();
applyThemeAttributes();
bindFirebaseAuth();
if (state.pendingShortcutAction === 'add-shift') {
  state.pendingShortcutAction = null;
  openShiftModal(null);
}
