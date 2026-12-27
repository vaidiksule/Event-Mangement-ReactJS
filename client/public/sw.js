// Minimal service worker: lets the app install to the home screen and open its shell offline.
// Financial data is never cached here - /api requests always go to the server.
const CACHE = 'sule-khaata-shell-v3';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg', '/icon-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  e.respondWith(url.pathname.startsWith('/assets/') ? keptFirst(e.request) : freshFirst(e.request));
});

const keep = (key, res) => {
  if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
  return res;
};

/** Built files have their contents' hash in the name, so a kept copy is always right: no network needed. */
async function keptFirst(request) {
  return (await caches.match(request)) || keep(request, await fetch(request));
}

/** Pages and icons: the newest version, but do not leave anyone waiting on a slow connection. */
async function freshFirst(request) {
  const key = request.mode === 'navigate' ? '/' : request; // every page is the same shell
  const fresh = fetch(request).then((res) => keep(key, res));
  const kept = await caches.match(key);
  if (!kept) return fresh;
  return Promise.race([fresh.catch(() => kept), new Promise((ok) => setTimeout(ok, 1500, kept))]);
}
