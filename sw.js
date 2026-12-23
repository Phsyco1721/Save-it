/* SAVE IT service worker.
 *
 * Offline strategy: every app file is stored in a cache named after CACHE_VERSION and served from
 * that cache first. Your savings data is NOT stored here (it lives in localStorage), so updating
 * or deleting this cache never touches your records.
 *
 * TO RELEASE AN UPDATE: change CACHE_VERSION below (for example 'save-it-v2'), upload the changed
 * files, and open the app twice while online. All paths are relative, so this works under any
 * GitHub Pages repository name.
 */
const CACHE_VERSION = 'save-it-v1';

const APP_FILES = [
  './',
  './index.html',
  './style.css',
  './core.js',
  './app.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache =>
      // cache: 'reload' skips the browser's HTTP cache so a new version is really fetched.
      Promise.all(APP_FILES.map(url =>
        fetch(new Request(url, { cache: 'reload' })).then(res => {
          if (!res.ok) throw new Error('Could not cache ' + url + ' (' + res.status + ')');
          return cache.put(url, res);
        })
      ))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // caches.match with cacheName only reads; unlike caches.open it never re-creates a deleted cache.
  event.respondWith(
    caches.match(req, { cacheName: CACHE_VERSION, ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      return fetch(req).catch(() => {
        // Offline and not cached: for page loads, fall back to the app itself.
        if (req.mode === 'navigate') return caches.match('./index.html', { cacheName: CACHE_VERSION });
        return Response.error();
      });
    })
  );
});
