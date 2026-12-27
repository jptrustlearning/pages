const CACHE_NAME = 'jptrust-member-v20';  // bumped 2026-07-08 — auto-reload stale clients on upgrade (unstick without manual cache clear)
const ASSETS = [
  './',
  './member-dashboard.html',
  './manifest.json',
  './pwa-icons/icon-192x192.png',
  './pwa-icons/icon-512x512.png',
  'https://fonts.googleapis.com/css2?family=Anuphan:wght@200;300;400;500;600;700&family=Cinzel:wght@400;500;600;700&family=DM+Serif+Display&display=swap'
];

// Install — cache core assets
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// Activate — clean old caches
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const oldCaches = keys.filter(k => k !== CACHE_NAME);
    await Promise.all(oldCaches.map(k => caches.delete(k)));
    await self.clients.claim();
    // Auto-reload open pages ONLY when upgrading from an older cache version, so
    // users on a stale app shell get fresh HTML (via cache:reload) without a manual
    // cache clear. This does NOT touch localStorage/sessionStorage, so the Supabase
    // login (jpt_logged_in / jpt_pin) and the unlocked-session flag (jpt_session_active)
    // survive the reload — no re-login and no PIN re-prompt. Skipped on first install.
    if (oldCaches.length > 0) {
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        try { client.navigate(client.url); } catch (e) {}
      }
    }
  })());
});

// Fetch — network first, fallback to cache
// Skip non-GET requests (Cache API only supports GET — POST/PUT/DELETE would throw)
// EXCEPT: news files are always fetched fresh (never cached), so new batches show immediately
self.addEventListener('fetch', event => {
  // Skip caching for non-GET (POST to Supabase, etc.)
  if (event.request.method !== 'GET') return;

  const url = event.request.url;
  // A430 — คลิปซีรีส์ดอทคอม: ให้เบราว์เซอร์โหลดเอง ไม่เก็บลงแคช (รวม 12 ตอน ~345 MB จะกินที่เครื่องสมาชิก)
  if (url.includes('/ebook/dotcom/video/')) return;
  // A444 — คลิปคู่มือแอป: เหตุผลเดียวกัน (8 คลิป ~230 MB)
  if (url.includes('/ebook/app-guide/video/')) return;
  // A446 — คลิปซีรีส์หัวจะปวด: เหตุผลเดียวกัน (4 คลิป ~115 MB)
  if (url.includes('/ebook/headache2027/video/')) return;
  // A454 — ซีรีส์สมาชิก (คลิปล็อก): ไม่เก็บคลิป และห้ามเก็บตั๋ว/กุญแจลงแคชเด็ดขาด
  if (url.includes('/ebook/momentum-members/video/') || url.includes('/members-video/')) return;
  const isNews = url.includes('/news/') || url.includes('news-index.json');
  if (isNews) {
    // Always go to network for news — no cache fallback
    event.respondWith(fetch(event.request, {cache: 'no-store'}));
    return;
  }
  // HTML / navigations: always fetch fresh from network (bypass the browser
  // HTTP cache) so a new deploy reaches users immediately — no stale app shell.
  let pathname = '/';
  try { pathname = new URL(url).pathname; } catch (e) {}
  const isHTML = event.request.mode === 'navigate' || pathname.endsWith('.html') || pathname === '/';
  event.respondWith(
    fetch(event.request, isHTML ? {cache: 'reload'} : undefined)
      .then(response => {
        const clone = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
