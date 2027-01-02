// Pages: network first, cache when offline. lib/: cache first (change CACHE when a library changes).
// Only touches its own cache and its own folder.
const CACHE = 'teleprompter-v2';
const SHELL = ['./', 'manifest.json', 'icon-192.png', 'icon-512.png', 'lib/mediabunny.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('teleprompter-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), own = u.origin === location.origin;
  if (e.request.method !== 'GET' || !(own || /^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))) return;
  const saved = () => caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: own }));
  const net = () => fetch(e.request).then(r => {
    if (r.status === 200) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(x => x.put(e.request, c))); }
    return r;
  });
  e.respondWith(own && u.pathname.includes('/lib/')
    ? saved().then(r => r || net())
    : net().catch(async () => (await saved()) || Response.error()));
});
