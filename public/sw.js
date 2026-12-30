/* Sachar+ Offline-First PWA Service Worker (GitHub Pages subpath-safe) */
const CACHE_NAME = 'sachar-pwa-v5';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './theme-init.js',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

async function precacheBuildAssets(cache) {
  try {
    const res = await fetch('./asset-manifest.json', { cache: 'no-store' });
    if (!res || !res.ok) return;
    const assets = await res.json();
    if (!Array.isArray(assets)) return;
    const safeAssets = assets.filter(
      (p) => typeof p === 'string' && p.startsWith('./assets/'),
    );
    if (safeAssets.length > 0) {
      await cache.addAll(safeAssets);
    }
  } catch {
    // Non-fatal in dev mode (where asset-manifest.json does not exist)
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(APP_SHELL);
        await precacheBuildAssets(cache);
      })
      .catch(() => {}),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      ),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept or cache cross-origin APIs (Firestore, Firebase Auth, Gemini API, Google OAuth, Fonts API)
  if (url.origin !== self.location.origin) return;

  // Never cache Firebase Hosting reserved auth/API paths
  if (url.pathname.startsWith('/__/')) return;

  // Navigation requests: Network-first with cached shell fallback
  if (req.mode === 'navigate' || req.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./'))),
    );
    return;
  }

  // Vite hashed chunks & lazy tabs: Cache-first with runtime caching so visited tabs work offline
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => Response.error());
      }),
    );
    return;
  }

  // Same-origin static assets: Stale-while-revalidate with safe offline fallback
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached || Response.error());

      return cached || networkFetch;
    }),
  );
});
