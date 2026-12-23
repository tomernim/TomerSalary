/**
 * Firebase Auth + Cloud Firestore real-time persistence service,
 * with lazy SDK loading (code-split chunks), Firestore IndexedDB persistent cache,
 * seamless Local/Demo mode fallback, and runtime Firebase config support.
 */
import { DEFAULT_SETTINGS } from './israeliLaborLaw.js';

const RUNTIME_CONFIG_KEY = 'sachar_firebase_runtime_config_v1';
const LOCAL_SETTINGS_KEY = 'sachar_local_settings_v1';
const LOCAL_SHIFTS_KEY = 'sachar_local_shifts_v1';

let appInstance = null;
let authInstance = null;
let dbInstance = null;
let activeConfigSource = 'none'; // 'env' | 'runtime' | 'none'

let authSdkPromise = null;
let firestoreSdkPromise = null;

function loadFirebaseAuthSdk() {
  if (!authSdkPromise) {
    authSdkPromise = Promise.all([import('firebase/app'), import('firebase/auth')]).then(
      ([appMod, authMod]) => ({ appMod, authMod }),
    );
  }
  return authSdkPromise;
}

function loadFirestoreSdk() {
  if (!firestoreSdkPromise) {
    firestoreSdkPromise = import('firebase/firestore');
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
  const cleaned = {
    apiKey: String(configObj.apiKey || '').trim(),
    authDomain: String(configObj.authDomain || `${configObj.projectId}.firebaseapp.com`).trim(),
    projectId: String(configObj.projectId || '').trim(),
    storageBucket: String(configObj.storageBucket || '').trim(),
    messagingSenderId: String(configObj.messagingSenderId || '').trim(),
    appId: String(configObj.appId || '').trim(),
  };

  if (!cleaned.apiKey || !cleaned.projectId || !cleaned.appId) {
    throw new Error('חסרים שדות חובה: apiKey, projectId ו-appId');
  }

  localStorage.setItem(RUNTIME_CONFIG_KEY, JSON.stringify(cleaned));
  await resetAndInitFirebase();
  return cleaned;
}

export async function clearRuntimeConfig() {
  localStorage.removeItem(RUNTIME_CONFIG_KEY);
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
  if (appInstance) {
    try {
      const { appMod } = await loadFirebaseAuthSdk();
      await appMod.deleteApp(appInstance);
    } catch {
      // ignore if already deleted
    }
    appInstance = null;
    authInstance = null;
    dbInstance = null;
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
  }
}

async function ensureFirestore() {
  const base = await ensureFirebaseAuth();
  if (!base.ready || !base.app) {
    return { ready: false, db: null, fsMod: null };
  }

  const fsMod = await loadFirestoreSdk();
  if (!dbInstance) {
    try {
      dbInstance = fsMod.initializeFirestore(base.app, {
        localCache: fsMod.persistentLocalCache({
          tabManager: fsMod.persistentMultipleTabManager(),
        }),
      });
    } catch {
      // Fallback if Firestore was already initialized or IndexedDB is restricted
      dbInstance = fsMod.getFirestore(base.app);
    }
  }

  return { ready: true, db: dbInstance, fsMod };
}

export function initFirebaseIfConfigured() {
  const { config, source } = getActiveFirebaseConfig();
  return { ready: Boolean(config), source };
}

export function isFirebaseReady() {
  return Boolean(getActiveFirebaseConfig().config);
}

/**
 * Translate Firebase Auth error codes into clear Hebrew messages.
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
    'auth/unauthorized-domain': 'הדומיין הנוכחי אינו מאושר ב-Firebase Auth. הוסף אותו תחת Authorized Domains ב-Firebase Console.',
    'auth/operation-not-allowed': 'שיטת התחברות זו אינה מופעלת בפרויקט ה-Firebase שלך (Authentication → Sign-in method).',
    'auth/network-request-failed': 'שגיאת רשת — בדוק חיבור לאינטרנט ונסה שוב.',
    'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'מפתח ה-API של Firebase אינו תקין.',
    'permission-denied': 'אין הרשאת גישה ל-Firestore. ודא שהטמעת את קובץ firestore.rules בפרויקט.',
  };
  return map[code] || err?.message || 'אירעה שגיאה בחיבור ל-Firebase.';
}

export function subscribeAuth(callback) {
  let active = true;
  let innerUnsub = null;

  const authPromise = ensureFirebaseAuth();
  // Prefetch Firestore SDK chunk in parallel so signed-in users avoid a sequential Auth -> Firestore waterfall
  if (getActiveFirebaseConfig().config) {
    loadFirestoreSdk().catch(() => {});
  }

  authPromise.then(({ ready, auth, authMod }) => {
    if (!active) return;
    if (!ready || !auth || !authMod) {
      callback(null);
      return;
    }
    innerUnsub = authMod.onAuthStateChanged(auth, (user) => {
      if (active) callback(user);
    });
  });

  return () => {
    active = false;
    if (innerUnsub) innerUnsub();
  };
}

export async function loginWithGoogle() {
  const { ready, auth, authMod } = await ensureFirebaseAuth();
  if (!ready || !auth || !authMod) throw new Error('Firebase אינו מוגדר עדיין.');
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

/**
 * Subscribe to real-time user settings and shifts from Firestore (lazy-loaded SDK + IndexedDB cache).
 */
export function subscribeCloudData(uid, { onSettings, onShifts, onError }) {
  if (!uid) return () => {};
  let active = true;
  let unsubSettings = null;
  let unsubShifts = null;

  ensureFirestore().then(({ ready, db, fsMod }) => {
    if (!active || !ready || !db || !fsMod) return;

    const settingsRef = fsMod.doc(db, 'users', uid, 'meta', 'settings');
    const shiftsRef = fsMod.collection(db, 'users', uid, 'shifts');

    unsubSettings = fsMod.onSnapshot(
      settingsRef,
      (snap) => {
        if (!active) return;
        if (snap.exists()) {
          onSettings({ ...DEFAULT_SETTINGS, ...snap.data() });
        } else {
          onSettings(null);
        }
      },
      (err) => active && onError && onError(err),
    );

    unsubShifts = fsMod.onSnapshot(
      shiftsRef,
      (snap) => {
        if (!active) return;
        const list = [];
        snap.forEach((docSnap) => {
          list.push({ id: docSnap.id, ...docSnap.data() });
        });
        onShifts(list);
      },
      (err) => active && onError && onError(err),
    );
  });

  return () => {
    active = false;
    if (unsubSettings) unsubSettings();
    if (unsubShifts) unsubShifts();
  };
}

export async function saveCloudSettings(uid, settings) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) return;
  const ref = fsMod.doc(db, 'users', uid, 'meta', 'settings');
  await fsMod.setDoc(ref, { ...settings, updatedAt: fsMod.serverTimestamp() }, { merge: true });
}

export async function upsertCloudShift(uid, shift) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) return;
  const ref = fsMod.doc(db, 'users', uid, 'shifts', shift.id);
  const { id, ...payload } = shift;
  await fsMod.setDoc(ref, { ...payload, updatedAt: fsMod.serverTimestamp() }, { merge: true });
}

export async function deleteCloudShift(uid, shiftId) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid) return;
  await fsMod.deleteDoc(fsMod.doc(db, 'users', uid, 'shifts', shiftId));
}

export async function batchUpsertCloudShifts(uid, shifts) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid || !shifts?.length) return;
  const batch = fsMod.writeBatch(db);
  for (const shift of shifts) {
    const { id, ...payload } = shift;
    batch.set(
      fsMod.doc(db, 'users', uid, 'shifts', id),
      {
        ...payload,
        updatedAt: fsMod.serverTimestamp(),
      },
      { merge: true },
    );
  }
  await batch.commit();
}

export async function batchDeleteCloudShifts(uid, shiftIds) {
  const { ready, db, fsMod } = await ensureFirestore();
  if (!ready || !db || !fsMod || !uid || !shiftIds?.length) return;
  const batch = fsMod.writeBatch(db);
  for (const id of shiftIds) {
    batch.delete(fsMod.doc(db, 'users', uid, 'shifts', id));
  }
  await batch.commit();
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
  saveSettings(settings) {
    try {
      localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore quota errors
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
    } catch {
      // ignore quota errors
    }
  },
};
