/**
 * Firebase Auth + Cloud Firestore real-time persistence service,
 * with seamless Local/Demo mode fallback and runtime Firebase config support.
 */
import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  collection,
  setDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { DEFAULT_SETTINGS } from './israeliLaborLaw.js';

const RUNTIME_CONFIG_KEY = 'sachar_firebase_runtime_config_v1';
const LOCAL_SETTINGS_KEY = 'sachar_local_settings_v1';
const LOCAL_SHIFTS_KEY = 'sachar_local_shifts_v1';

let appInstance = null;
let authInstance = null;
let dbInstance = null;
let activeConfigSource = 'none'; // 'env' | 'runtime' | 'none'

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
  const runtime = readRuntimeConfig();
  if (runtime) return { config: runtime, source: 'runtime' };
  const envCfg = readEnvConfig();
  if (envCfg) return { config: envCfg, source: 'env' };
  return { config: null, source: 'none' };
}

export async function resetAndInitFirebase() {
  if (appInstance) {
    try {
      await deleteApp(appInstance);
    } catch {
      // ignore if already deleted
    }
    appInstance = null;
    authInstance = null;
    dbInstance = null;
  }
  return initFirebaseIfConfigured();
}

export function initFirebaseIfConfigured() {
  if (appInstance && authInstance && dbInstance) {
    return { ready: true, source: activeConfigSource, auth: authInstance, db: dbInstance };
  }

  const { config, source } = getActiveFirebaseConfig();
  if (!config) {
    activeConfigSource = 'none';
    return { ready: false, source: 'none', auth: null, db: null };
  }

  try {
    const existing = getApps().find((a) => a.name === 'sachar-expressive');
    appInstance = existing || initializeApp(config, 'sachar-expressive');
    authInstance = getAuth(appInstance);
    dbInstance = getFirestore(appInstance);
    activeConfigSource = source;
    return { ready: true, source, auth: authInstance, db: dbInstance };
  } catch (err) {
    console.error('Firebase init error:', err);
    activeConfigSource = 'none';
    return { ready: false, source: 'none', error: err, auth: null, db: null };
  }
}

export function isFirebaseReady() {
  return Boolean(initFirebaseIfConfigured().ready);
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
  const { ready, auth } = initFirebaseIfConfigured();
  if (!ready || !auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export async function loginWithGoogle() {
  const { ready, auth } = initFirebaseIfConfigured();
  if (!ready || !auth) throw new Error('Firebase אינו מוגדר עדיין.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function loginWithEmail(email, password) {
  const { ready, auth } = initFirebaseIfConfigured();
  if (!ready || !auth) throw new Error('Firebase אינו מוגדר עדיין.');
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function registerWithEmail(email, password, displayName) {
  const { ready, auth } = initFirebaseIfConfigured();
  if (!ready || !auth) throw new Error('Firebase אינו מוגדר עדיין.');
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (displayName && displayName.trim()) {
    await updateProfile(cred.user, { displayName: displayName.trim() });
  }
  return cred.user;
}

export async function resetPassword(email) {
  const { ready, auth } = initFirebaseIfConfigured();
  if (!ready || !auth) throw new Error('Firebase אינו מוגדר עדיין.');
  await sendPasswordResetEmail(auth, email.trim());
}

export async function logoutFirebase() {
  const { ready, auth } = initFirebaseIfConfigured();
  if (ready && auth) {
    await signOut(auth);
  }
}

/**
 * Subscribe to real-time user settings and shifts from Firestore.
 */
export function subscribeCloudData(uid, { onSettings, onShifts, onError }) {
  const { ready, db } = initFirebaseIfConfigured();
  if (!ready || !db || !uid) return () => {};

  const settingsRef = doc(db, 'users', uid, 'meta', 'settings');
  const shiftsRef = collection(db, 'users', uid, 'shifts');

  const unsubSettings = onSnapshot(
    settingsRef,
    (snap) => {
      if (snap.exists()) {
        onSettings({ ...DEFAULT_SETTINGS, ...snap.data() });
      } else {
        onSettings(null);
      }
    },
    (err) => onError && onError(err),
  );

  const unsubShifts = onSnapshot(
    shiftsRef,
    (snap) => {
      const list = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      onShifts(list);
    },
    (err) => onError && onError(err),
  );

  return () => {
    unsubSettings();
    unsubShifts();
  };
}

export async function saveCloudSettings(uid, settings) {
  const { ready, db } = initFirebaseIfConfigured();
  if (!ready || !db || !uid) return;
  const ref = doc(db, 'users', uid, 'meta', 'settings');
  await setDoc(ref, { ...settings, updatedAt: serverTimestamp() }, { merge: true });
}

export async function upsertCloudShift(uid, shift) {
  const { ready, db } = initFirebaseIfConfigured();
  if (!ready || !db || !uid) return;
  const ref = doc(db, 'users', uid, 'shifts', shift.id);
  const { id, ...payload } = shift;
  await setDoc(ref, { ...payload, updatedAt: serverTimestamp() }, { merge: true });
}

export async function deleteCloudShift(uid, shiftId) {
  const { ready, db } = initFirebaseIfConfigured();
  if (!ready || !db || !uid) return;
  await deleteDoc(doc(db, 'users', uid, 'shifts', shiftId));
}

export async function migrateLocalDataToCloud(uid, settings, shifts) {
  const { ready, db } = initFirebaseIfConfigured();
  if (!ready || !db || !uid) return;
  const batch = writeBatch(db);
  batch.set(doc(db, 'users', uid, 'meta', 'settings'), {
    ...settings,
    updatedAt: serverTimestamp(),
  }, { merge: true });

  for (const shift of shifts) {
    const { id, ...payload } = shift;
    batch.set(doc(db, 'users', uid, 'shifts', id), {
      ...payload,
      updatedAt: serverTimestamp(),
    }, { merge: true });
  }
  await batch.commit();
}

/**
 * Local storage helpers for instant Demo / Offline mode.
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
      if (!raw) return null; // null signals first-time visit so sample shifts can seed
      return JSON.parse(raw);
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
