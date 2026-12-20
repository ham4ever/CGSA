// =====================================================================
// CGSA Service Worker — version-based cache management + safe updates.
//
// VERSION POLICY
//   Every deploy bumps APP_VERSION here AND the matching APP_VERSION in
//   js/update.js. CACHE_NAME derives from it, so each deploy gets a fresh
//   cache and obsolete CGSA caches are pruned on activate.
//
// UPDATE FLOW (driven by js/update.js)
//   A new worker installs and then WAITS. It never activates on its own:
//   the page decides when it is safe (no pending operations, no sync in
//   progress, no "Week afsluiten", local persistence healthy) and posts
//   {type:'SKIP_WAITING'} after the employee accepted the Dutch prompt.
// =====================================================================
const APP_VERSION = '2026.12.08-9'; // keep in sync with js/update.js
const CACHE_NAME = 'cgsa-workflow-v' + APP_VERSION;
// Only caches carrying this prefix are ever deleted — unrelated caches
// (other apps, browser internals) must never be touched.
const CACHE_PREFIX = 'cgsa-';
// Max wait for a navigation response before serving the cached app shell (ms).
const NAV_TIMEOUT_MS = 4000;
// Essential app shell: HTML, CSS and application JavaScript. The new service worker
// must NOT activate unless every one of these is cached — otherwise we could replace
// a working offline installation with a broken one.
const ESSENTIAL_ASSETS = [
  './',
  './index.html',
  './css/tokens.css',
  './css/app.css',
  './js/data.js',
  './js/core.js',
  './js/ronde.js',
  './js/sync.js',
  './js/station.js',
  './js/app.js',
  './js/update.js'
];
// Optional assets: failures are logged and installation still succeeds.
const OPTIONAL_ASSETS = [
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './js/vendor/xlsx.full.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Essential assets: if ANY fails, install fails and the previous working
    // SW + cache stay in place. A broken offline installation can never ship.
    await Promise.all(ESSENTIAL_ASSETS.map(asset => cache.add(asset)));
    // Optional assets: log failures individually, never block installation.
    await Promise.all(OPTIONAL_ASSETS.map(asset =>
      cache.add(asset).catch(err => console.warn('[sw] optional asset not cached:', asset, err))
    ));
  })());
  // NOTE: deliberately NO self.skipWaiting() here. The worker stays in the
  // "waiting" state until the client posts {type:'SKIP_WAITING'} after the
  // user accepted the update and all safety checks passed (js/update.js).
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys
        // Safe pruning: only obsolete CGSA caches, never unrelated ones.
        .filter(key => key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME)
        .map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    // Sent only by js/update.js once the user accepted AND the page is idle.
    self.skipWaiting();
    return;
  }
  if (data.type === 'GET_VERSION' && event.source) {
    event.source.postMessage({ type: 'VERSION', version: APP_VERSION });
  }
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Never cache: Firebase database, Firebase SDK (gstatic.com), or googleapis
  if (url.hostname.includes('firebaseio.com')
    || url.hostname.includes('googleapis.com')
    || url.hostname.includes('gstatic.com')) {
    return;
  }

  // Navigaties (de app shell): network-first met time-out.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cached = await caches.match('./index.html');
        try {
          const response = await Promise.race([
            fetch(event.request),
            new Promise((_, reject) => setTimeout(() => reject(new Error('navigation timeout')), NAV_TIMEOUT_MS))
          ]);
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put('./index.html', clone));
          }
          return response;
        } catch (err) {
          if (cached) return cached;
          throw err;
        }
      })()
    );
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isAppAsset = /\.(?:js|css|html|webmanifest|png|svg|json)$/i.test(url.pathname) || url.pathname.endsWith('/');

  if (isSameOrigin && isAppAsset) {
    // App-code (JS/CSS/HTML): NETWORK-FIRST met cache-fallback.
    // Dit is de fix voor het stale-station.js probleem: cache-first kon een
    // oudere JS serveren terwijl de rest nieuw was. Network-first garandeert
    // dat HTML/CSS/JS als één coherente versie geleverd wordt; offline blijft
    // werken via de cache-fallback.
    event.respondWith(
      fetch(event.request).then(response => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        throw new Error('offline and not cached: ' + event.request.url);
      })
    );
    return;
  }

  // Overige assets (vendor, icons): cache-first met network-revalidate.
  event.respondWith(
    caches.match(event.request).then(cached => {
      const network = fetch(event.request).then(response => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
