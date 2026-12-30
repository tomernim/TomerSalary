/**
 * Firebase Auth + Cloud Firestore real-time persistence service,
 * with lazy SDK loading (code-split chunks), Firestore IndexedDB persistent cache,
 * seamless Local/Demo mode fallback, and runtime Firebase config support.
 */
import { DEFAULT_SETTINGS } from './israeliLaborLaw.js';
import { SCHEMA_VERSION, normalizeIsoTimestamp, stampRecord } from './schema.js';

const RUNTIME_CONFIG_KEY = 'sachar_firebase_runtime_config_v1';
const LOCAL_SETTINGS_KEY = 'sachar_local_settings_v1';
const LOCAL_SHIFTS_KEY = 'sachar_local_shifts_v1';
const LOCAL_TEMPLATES_KEY = 'sachar_local_templates_v1';
const DEVICE_ID_KEY = 'sachar_device_id_v1';

let cachedDeviceId = null;
let firestoreCacheMode = 'persistent'; // 'persistent' | 'memory'
let firestoreCacheFallbackNote = '';

/**
 * Stable per-device identifier stored in localStorage (in-memory fallback if storage blocked).
 */
export function getDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.trim()) {
      cachedDeviceId = existing.trim().slice(0, 64);
      return cachedDeviceId;
    }
    const created = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`.slice(0, 64);
    localStorage.setItem(DEVICE_ID_KEY, created);
    cachedDeviceId = created;
    return cachedDeviceId;
  } catch {
    cachedDeviceId = `dev-mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`.slice(0, 64);
    return cachedDeviceId;
  }
}

export function getFirestoreCacheStatus() {
  return {
    mode: firestoreCacheMode,
    fallbackNote: firestoreCacheFallbackNote,
  };
}

let appInstance = null;
let authInstance = null;
let dbInstance = null;
let activeConfigSource = 'none'; // 'env' | 'runtime' | 'none'

let authSdkPromise = null;
let firestoreSdkPromise = null;
let initAuthInFlight = null;
let initFirestoreInFlight = null;

function loadFirebaseAuthSdk() {
  if (!authSdkPromise) {
    authSdkPromise = Promise.all([import('firebase/app'), import('firebase/auth')])
      .then(([appMod, authMod]) => ({ appMod, authMod }))
      .catch((err) => {
        authSdkPromise = null; // Allow retry after reconnecting online
        throw err;
      });
  }
  return authSdkPromise;
}

function loadFirestoreSdk() {
  if (!firestoreSdkPromise) {
    firestoreSdkPromise = import('firebase/firestore').catch((err) => {
      firestoreSdkPromise = null; // Allow retry after reconnecting online
      throw err;
    });
  }
  return firestoreSdkPromise;
}

/**
 * Load Firebase config from Vite .env variables if present.
 */
function readEnvConfig() {
  const env = import.meta.env || {};
  const cfg = {
    apiKey: env.VITE_FIREBASE_API_KEY || '',
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || '',
    projectId: env.VITE_FIREBASE_PROJECT_ID || '',
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || '',
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
    appId: env.VITE_FIREBASE_APP_ID || '',
  };
  if (cfg.apiKey && cfg.projectId && cfg.appId && !cfg.apiKey.includes('your_api_key')) {
    return cfg;
  }
  return null;
}

/**
 * Load user-provided runtime Firebase config from localStorage.
 */
export function readRuntimeConfig() {
  try {
    const raw = localStorage.getItem(RUNTIME_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.apiKey && parsed.projectId && parsed.appId) {
      return parsed;
    }
  } catch {
    // ignore corrupted storage
  }
  return null;
}

/**
 * Save runtime Firebase config and initialize Firebase immediately.
 */
export async function saveRuntimeConfig(configObj) {
  const projectId = String(configObj.projectId || '').trim();
  const cleaned = {
    apiKey: String(configObj.apiKey || '').trim(),
    authDomain: String(configObj.authDomain || (projectId ? `${projectId}.firebaseapp.com` : '')).trim(),
    projectId,
    storageBucket: String(configObj.storageBucket || '').trim(),
    messagingSenderId: String(configObj.messagingSenderId || '').trim(),
    appId: String(configObj.appId || '').trim(),
  };

  if (!cleaned.apiKey || !cleaned.projectId || !cleaned.appId) {
    throw new Error('חסרים שדות חובה: apiKey, projectId ו-appId');
  }

  try {
    localStorage.setItem(RUNTIME_CONFIG_KEY, JSON.stringify(cleaned));
  } catch {
    throw new Error('אין אפשרות לשמור באחסון הדפדפן (מצב פרטי או אחסון מלא).');
  }
  await resetAndInitFirebase();
  return cleaned;
}

export async function clearRuntimeConfig() {
  try {
    localStorage.removeItem(RUNTIME_CONFIG_KEY);
  } catch {
    // ignore restricted storage
  }
  await resetAndInitFirebase();
}

export function getActiveFirebaseConfig() {
  const envCfg = readEnvConfig();
  if (envCfg) return { config: envCfg, source: 'env' };
  const runtime = readRuntimeConfig();
  if (runtime) return { config: runtime, source: 'runtime' };
  return { config: null, source: 'none' };
}

export async function resetAndInitFirebase() {
  initAuthInFlight = null;
  initFirestoreInFlight = null;
  if (dbInstance) {
    try {
      const fsMod = await loadFirestoreSdk();
      await fsMod.terminate(dbInstance);
    } catch {
      // ignore if already terminated
    }
    dbInstance = null;
  }
  if (appInstance) {
    try {
      const { appMod } = await loadFirebaseAuthSdk();
      await appMod.deleteApp(appInstance);
    } catch {
      // ignore if already deleted
    }
    appInstance = null;
    authInstance = null;
  }
  return ensureFirebaseAuth();
}

async function ensureFirebaseAuth() {
  if (appInstance && authInstance) {
    const { authMod } = await loadFirebaseAuthSdk();
    return { ready: true, source: activeConfigSource, app: appInstance, auth: authInstance, authMod };
  }

  const { config, source } = getActiveFirebaseConfig();
  if (!config) {
    activeConfigSource = 'none';
    return { ready: false, source: 'none', app: null, auth: null, authMod: null };
  }

  if (initAuthInFlight) return initAuthInFlight;

  initAuthInFlight = (async () => {
    try {
      const { appMod, authMod } = await loadFirebaseAuthSdk();
      const existing = appMod.getApps().find((a) => a.name === 'sachar-expressive');
      appInstance = existing || appMod.initializeApp(config, 'sachar-expressive');
      authInstance = authMod.getAuth(appInstance);
      activeConfigSource = source;
      return { ready: true, source, app: appInstance, auth: authInstance, authMod };
    } catch (err) {
      console.error('Firebase init error:', err);
      activeConfigSource = 'none';
      return { ready: false, source: 'none', error: err, app: null, auth: null, authMod: null };
    } finally {
      initAuthInFlight = null;
    }
  })();

  return initAuthInFlight;
}

async function ensureFirestore() {
  if (dbInstance) {
    const fsMod = await loadFirestoreSdk();
    return { ready: true, db: dbInstance, fsMod };
  }
  if (initFirestoreInFlight) return initFirestoreInFlight;

  initFirestoreInFlight = (async () => {
    try {
      const base = await ensureFirebaseAuth();
      if (!base.ready || !base.app) {
        return { ready: false, db: null, fsMod: null, error: base.error };
      }

      const fsMod = await loadFirestoreSdk();
      if (!dbInstance) {
        try {
          dbInstance = fsMod.initializeFirestore(base.app, {
            localCache: fsMod.persistentLocalCache({
              tabManager: fsMod.persistentMultipleTabManager(),
            }),
          });
          firestoreCacheMode = 'persistent';
          firestoreCacheFallbackNote = '';
        } catch (persistErr) {
          console.warn('Persistent Firestore cache unavailable, falling back to memory cache:', persistErr);
          try {
            dbInstance = fsMod.initializeFirestore(base.app, {
              localCache: fsMod.memoryLocalCache(),
            });
          } catch {
            dbInstance = fsMod.getFirestore(base.app);
          }
          firestoreCacheMode = 'memory';
          firestoreCacheFallbackNote =
            'מטמון קבוע בדפדפן אינו זמין — פועל במטמון זיכרון זמני (הנתונים מסונכרנים בענן אך לא יישמרו לא מקוון לאחר סגירה)';
        }
      }

      return { ready: true, db: dbInstance, fsMod };
    } finally {
      initFirestoreInFlight = null;
    }
  })();

  return initFirestoreInFlight;
}

export function initFirebaseIfConfigured() {
  const { config, source } = getActiveFirebaseConfig();
  return { ready: Boolean(config), source };
}

export function isFirebaseReady() {
  return Boolean(getActiveFirebaseConfig().config);
}

/**
 * Translate Firebase Auth & Firestore error codes into clear Hebrew messages.
 */
export function translateFirebaseError(err) {
  const code = err?.code || '';
  const map = {
    'auth/invalid-credential': 'אימייל או סיסמה שגויים. בדוק ונסה שוב.',
    'auth/user-not-found': 'לא נמצא משתמש עם כתובת אימייל זו.',
    'auth/wrong-password': 'סיסמה שגויה. נסה שוב או אפס סיסמה.',
    'auth/email-already-in-use': 'כתובת האימייל כבר רשומה במערכת. נסה להתחבר.',
    'auth/weak-password': 'הסיסמה חלשה מדי — יש לבחור לפחות 6 תווים.',
    'auth/invalid-email': 'כתובת אימייל לא תקינה.',
    'auth/popup-closed-by-user': 'חלון ההתחברות נסגר לפני השלמת התהליך.',
    'auth/popup-blocked': 'הדפדפן חסם את חלון ההתחברות הקופץ. אפשר חלונות קופצים ונסה שוב.',
    'auth/unauthorized-domain': 'הדומיין הנוכחי אינו מאושר להתחברות בענן.',
    'auth/operation-not-allowed': 'התחברות עם Google אינה מופעלת בהגדרות הסנכרון.',
    'auth/network-request-failed': 'שגיאת רשת — בדוק חיבור לאינטרנט ונסה שוב.',
    'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'מפתח הגישה של שירות הענן אינו תקין.',
    'permission-denied': 'אין הרשאת גישה לסנכרון הענן (חשבון לא מורשה או ערך שדה שחורג מהכללים).',
    'unavailable': 'שירות הענן אינו זמין זמנית — השינויים יסונכרנו עם חזרת החיבור.',
    'resource-exhausted': 'חריגה ממכסת הסנכרון היומית — נסה שוב מאוחר יותר.',
  };
  return map[code] || err?.message || 'אירעה שגיאה בחיבור לסנכרון הענן.';
}

export function subscribeAuth(callback, onError = null) {
  let active = true;
  let innerUnsub = null;

  const authPromise = ensureFirebaseAuth();
  // Prefetch Firestore SDK chunk in parallel so signed-in users avoid a sequential Auth -> Firestore waterfall
  if (getActiveFirebaseConfig().config) {
    loadFirestoreSdk().catch(() => {});
  }

  authPromise
    .then(({ ready, auth, authMod, error }) => {
      if (!active) return;
      if (!ready || !auth || !authMod) {
        if (error && onError) onError(error);
        callback(null);
        return;
      }
      innerUnsub = authMod.onAuthStateChanged(auth, (user) => {
        if (active) callback(user);
      });
    })
    .catch((err) => {
      if (!active) return;
      if (onError) onError(err);
      callback(null);
    });

  return () => {
    active = false;
    if (innerUnsub) innerUnsub();
  };
}

export async function loginWithGoogle() {
  const { ready, auth, authMod } = await ensureFirebaseAuth();
  if (!ready || !auth || !authMod) throw new Error('סנכרון הענן אינו מוגדר עדיין.');
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await authMod.signInWithPopup(auth, provider);
  return cred.user;
}

export async function logoutFirebase() {
  const { ready, auth, authMod } = await ensureFirebaseAuth();
  if (ready && auth && authMod) {
    await authMod.signOut(auth);
  }
}

function normalizeBoundaryDoc(raw, id = null) {
  const src = raw && typeof raw === 'object' ? { ...raw } : {};
  if (id !== null) src.id = id;
  if ('updatedAt' in src) {
    const iso = normalizeIsoTimestamp(src.updatedAt, null);
    if (iso) src.updatedAt = iso;
    else delete src.updatedAt;
  }
  if ('deletedAt' in src) {
    src.deletedAt = src.deletedAt ? normalizeIsoTimestamp(src.deletedAt, null) : null;
  }
  return src;
}

/**
 * Subscribe to real-time user settings, shifts, and custom templates from Firestore.
 * Normalizes legacy Firestore Timestamps to ISO-8601 strings at the read boundary
 * and preserves Stage 2 sync metadata (`schemaVersion`, `rev`, `updatedAt`, `deviceId`, `deletedAt`, `conflictOf`).
 */
export function subscribeCloudData(
  uid,
  { onSettings, onShifts, onTemplates = null, onError, onCacheStatus = null },
) {
  if (!uid) return () => {};
  let active = true;
  let unsubSettings = null;
  let unsubShifts = null;
  let unsubTemplates = null;

  ensureFirestore()
    .then(({ ready, db, fsMod, error }) => {
      if (!active) return;
      if (!ready || !db || !fsMod) {
        if (onError) onError(error || new Error('חיבור לסנכרון הענן נכשל (בדוק חיבור לרשת)'));
        return;
      }

      if (typeof onCacheStatus === 'function') {
        onCacheStatus(getFirestoreCacheStatus());
      }

      const settingsRef = fsMod.doc(db, 'users', uid, 'meta', 'settings');
      const shiftsRef = fsMod.collection(db, 'users', uid, 'shifts');
      const templatesRef = fsMod.collection(db, 'users', uid, 'templates');

      unsubSettings = fsMod.onSnapshot(
        settingsRef,
        { includeMetadataChanges: true },
        (snap) => {
          if (!active) return;
          const meta = {
            hasPendingWrites: Boolean(snap.metadata?.hasPendingWrites),
            fromCache: Boolean(snap.metadata?.fromCache),
          };
          if (snap.exists()) {
            const cleanData = normalizeBoundaryDoc(snap.data());
            onSettings({ ...DEFAULT_SETTINGS, ...cleanData }, meta);
          } else {
            onSettings(null, meta);
          }
        },
        (err) => active && onError && onError(err),
      );

      unsubShifts = fsMod.onSnapshot(
        shiftsRef,
        { includeMetadataChanges: true },
        (snap) => {
          if (!active) return;
          const meta = {
            hasPendingWrites: Boolean(snap.metadata?.hasPendingWrites),
            fromCache: Boolean(snap.metadata?.fromCache),
          };
          const list = [];
          snap.forEach((docSnap) => {
            list.push(normalizeBoundaryDoc(docSnap.data(), docSnap.id));
          });
          onShifts(list, meta);
        },
        (err) => active && onError && onError(err),
      );

      if (typeof onTemplates === 'function') {
        unsubTemplates = fsMod.onSnapshot(
          templatesRef,
          { includeMetadataChanges: true },
          (snap) => {
            if (!active) return;
            const meta = {
              hasPendingWrites: Boolean(snap.metadata?.hasPendingWrites),
              fromCache: Boolean(snap.metadata?.fromCache),
            };
            const list = [];
            snap.forEach((docSnap) => {
              list.push(normalizeBoundaryDoc(docSnap.data(), docSnap.id));
            });
            onTemplates(list, meta);
          },
          (err) => active && onError && onError(err),
        );
      }
    })
    .catch((err) => {
      if (active && onError) onError(err);
    });

  return () => {
    active = false;
    if (unsubSettings) unsubSettings();
    if (unsubShifts) unsubShifts();
    if (unsubTemplates) unsubTemplates();
  };
}

function stripIdForDoc(record) {
  const { id: _id, ...payload } = record || {};
  return payload;
}

export async function saveCloudSettings(
  uid,
  settings,
  { prevRev = 0, incrementRev = true, now } = {},
) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) throw new Error('סנכרון הענן אינו זמין לשמירת הגדרות');
  const deviceId = getDeviceId();
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const baseRev = Number.isInteger(prevRev) && prevRev >= 0 ? prevRev : 0;
  const nextRev = incrementRev ? baseRev + 1 : Math.max(1, baseRev);
  const { updatedAt: _omit, schemaVersion: _sv, rev: _rv, deviceId: _dv, ...cleanPatch } = settings || {};
  const meta = {
    schemaVersion: SCHEMA_VERSION,
    rev: nextRev,
    updatedAt: isoNow,
    deviceId,
  };
  const ref = fsMod.doc(db, 'users', uid, 'meta', 'settings');
  await fsMod.setDoc(ref, { ...cleanPatch, ...meta }, { merge: true });
  return meta;
}

export async function upsertCloudShift(uid, shift, { incrementRev = true, now } = {}) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) throw new Error('סנכרון הענן אינו זמין לשמירת משמרת');
  const stamped = stampRecord(shift, {
    deviceId: getDeviceId(),
    now,
    incrementRev,
    maxConflictOfLen: 128,
  });
  const ref = fsMod.doc(db, 'users', uid, 'shifts', stamped.id);
  await fsMod.setDoc(ref, stripIdForDoc(stamped));
  return stamped;
}

/**
 * Soft-delete a shift in Firestore (sets `deletedAt`, bumps `rev`, updates `updatedAt` & `deviceId`).
 * Use `purgeCloudShift` for permanent hard deletion from trash.
 */
export async function deleteCloudShift(uid, shiftOrId, { prevRev, now } = {}) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) throw new Error('סנכרון הענן אינו זמין למחיקת משמרת');
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const deviceId = getDeviceId();
  if (shiftOrId && typeof shiftOrId === 'object' && shiftOrId.id) {
    const base = Number.isInteger(prevRev) ? { ...shiftOrId, rev: prevRev } : shiftOrId;
    const stamped = stampRecord(base, {
      deviceId,
      now: isoNow,
      incrementRev: true,
      deletedAt: isoNow,
      maxConflictOfLen: 128,
    });
    await fsMod.setDoc(fsMod.doc(db, 'users', uid, 'shifts', stamped.id), stripIdForDoc(stamped), {
      merge: true,
    });
    return stamped;
  }
  const shiftId = String(shiftOrId || '');
  if (!shiftId) throw new Error('מזהה משמרת חסר למחיקה');
  const nextRev = Number.isInteger(prevRev) && prevRev >= 0 ? prevRev + 1 : 1;
  const patch = {
    schemaVersion: SCHEMA_VERSION,
    rev: nextRev,
    updatedAt: isoNow,
    deviceId,
    deletedAt: isoNow,
  };
  await fsMod.setDoc(fsMod.doc(db, 'users', uid, 'shifts', shiftId), patch, { merge: true });
  return { id: shiftId, ...patch };
}

/**
 * Permanently delete a shift document from Firestore (trash purge only).
 */
export async function purgeCloudShift(uid, shiftId) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) throw new Error('סנכרון הענן אינו זמין למחיקת משמרת לצמיתות');
  await fsMod.deleteDoc(fsMod.doc(db, 'users', uid, 'shifts', String(shiftId)));
}

export async function upsertCloudTemplate(uid, template, { incrementRev = true, now } = {}) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) throw new Error('סנכרון הענן אינו זמין לשמירת תבנית');
  const stamped = stampRecord(template, {
    deviceId: getDeviceId(),
    now,
    incrementRev,
    maxConflictOfLen: 64,
  });
  const ref = fsMod.doc(db, 'users', uid, 'templates', stamped.id);
  await fsMod.setDoc(ref, stripIdForDoc(stamped));
  return stamped;
}

/**
 * Soft-delete a custom template in Firestore.
 * Use `purgeCloudTemplate` for permanent hard deletion from trash.
 */
export async function deleteCloudTemplate(uid, templateOrId, { prevRev, now } = {}) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) throw new Error('סנכרון הענן אינו זמין למחיקת תבנית');
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const deviceId = getDeviceId();
  if (templateOrId && typeof templateOrId === 'object' && templateOrId.id) {
    const base = Number.isInteger(prevRev) ? { ...templateOrId, rev: prevRev } : templateOrId;
    const stamped = stampRecord(base, {
      deviceId,
      now: isoNow,
      incrementRev: true,
      deletedAt: isoNow,
      maxConflictOfLen: 64,
    });
    await fsMod.setDoc(fsMod.doc(db, 'users', uid, 'templates', stamped.id), stripIdForDoc(stamped), {
      merge: true,
    });
    return stamped;
  }
  const templateId = String(templateOrId || '');
  if (!templateId) throw new Error('מזהה תבנית חסר למחיקה');
  const nextRev = Number.isInteger(prevRev) && prevRev >= 0 ? prevRev + 1 : 1;
  const patch = {
    schemaVersion: SCHEMA_VERSION,
    rev: nextRev,
    updatedAt: isoNow,
    deviceId,
    deletedAt: isoNow,
  };
  await fsMod.setDoc(fsMod.doc(db, 'users', uid, 'templates', templateId), patch, { merge: true });
  return { id: templateId, ...patch };
}

/**
 * Permanently delete a template document from Firestore (trash purge only).
 */
export async function purgeCloudTemplate(uid, templateId) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) throw new Error('סנכרון הענן אינו זמין למחיקת תבנית לצמיתות');
  await fsMod.deleteDoc(fsMod.doc(db, 'users', uid, 'templates', String(templateId)));
}

const FIRESTORE_BATCH_CHUNK = 450;

export async function batchUpsertCloudTemplates(uid, templates, { incrementRev = true, now } = {}) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid || !templates?.length) return [];
  const deviceId = getDeviceId();
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const stampedList = templates.map((tpl) =>
    stampRecord(tpl, { deviceId, now: isoNow, incrementRev, maxConflictOfLen: 64 }),
  );
  for (let i = 0; i < stampedList.length; i += FIRESTORE_BATCH_CHUNK) {
    const chunk = stampedList.slice(i, i + FIRESTORE_BATCH_CHUNK);
    const batch = fsMod.writeBatch(db);
    for (const tpl of chunk) {
      batch.set(fsMod.doc(db, 'users', uid, 'templates', tpl.id), stripIdForDoc(tpl));
    }
    await batch.commit();
  }
  return stampedList;
}

export async function batchUpsertCloudShifts(uid, shifts, { incrementRev = true, now } = {}) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid || !shifts?.length) return [];
  const deviceId = getDeviceId();
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const stampedList = shifts.map((shift) =>
    stampRecord(shift, { deviceId, now: isoNow, incrementRev, maxConflictOfLen: 128 }),
  );
  for (let i = 0; i < stampedList.length; i += FIRESTORE_BATCH_CHUNK) {
    const chunk = stampedList.slice(i, i + FIRESTORE_BATCH_CHUNK);
    const batch = fsMod.writeBatch(db);
    for (const shift of chunk) {
      batch.set(fsMod.doc(db, 'users', uid, 'shifts', shift.id), stripIdForDoc(shift));
    }
    await batch.commit();
  }
  return stampedList;
}

/**
 * Soft-delete a batch of shifts (keeps legacy name with Stage 2 soft-delete semantics).
 * Accepts shift objects (preferred, preserves full doc + rev+1) or shift ID strings.
 */
export async function batchDeleteCloudShifts(uid, shiftsOrIds, { now } = {}) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid || !shiftsOrIds?.length) return [];
  const deviceId = getDeviceId();
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const results = [];
  for (let i = 0; i < shiftsOrIds.length; i += FIRESTORE_BATCH_CHUNK) {
    const chunk = shiftsOrIds.slice(i, i + FIRESTORE_BATCH_CHUNK);
    const batch = fsMod.writeBatch(db);
    for (const item of chunk) {
      if (item && typeof item === 'object' && item.id) {
        const stamped = stampRecord(item, {
          deviceId,
          now: isoNow,
          incrementRev: true,
          deletedAt: isoNow,
          maxConflictOfLen: 128,
        });
        batch.set(fsMod.doc(db, 'users', uid, 'shifts', stamped.id), stripIdForDoc(stamped), {
          merge: true,
        });
        results.push(stamped);
      } else if (item) {
        const id = String(item);
        const patch = {
          schemaVersion: SCHEMA_VERSION,
          rev: 1,
          updatedAt: isoNow,
          deviceId,
          deletedAt: isoNow,
        };
        batch.set(fsMod.doc(db, 'users', uid, 'shifts', id), patch, { merge: true });
        results.push({ id, ...patch });
      }
    }
    await batch.commit();
  }
  return results;
}

/**
 * Local storage helpers for offline / non-authenticated mode only.
 * Never uploaded automatically to Firebase Cloud.
 */
export const localStore = {
  loadSettings() {
    try {
      const raw = localStorage.getItem(LOCAL_SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  },
  hasSavedLocalData() {
    try {
      const rawShifts = localStorage.getItem(LOCAL_SHIFTS_KEY);
      const parsed = rawShifts ? JSON.parse(rawShifts) : [];
      return Array.isArray(parsed) && parsed.some((sh) => sh && !sh.deletedAt);
    } catch {
      return false;
    }
  },
  saveSettings(settings) {
    try {
      localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(settings));
      return true;
    } catch {
      return false;
    }
  },
  loadShifts() {
    try {
      const raw = localStorage.getItem(LOCAL_SHIFTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },
  saveShifts(shifts) {
    try {
      localStorage.setItem(LOCAL_SHIFTS_KEY, JSON.stringify(shifts));
      return true;
    } catch {
      return false;
    }
  },
  loadTemplates() {
    try {
      const raw = localStorage.getItem(LOCAL_TEMPLATES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },
  saveTemplates(templates) {
    try {
      localStorage.setItem(LOCAL_TEMPLATES_KEY, JSON.stringify(templates));
      return true;
    } catch {
      return false;
    }
  },
  clearLocalShifts() {
    try {
      localStorage.removeItem(LOCAL_SHIFTS_KEY);
      return true;
    } catch {
      return false;
    }
  },
};
