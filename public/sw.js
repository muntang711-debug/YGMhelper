// Only keeps a small "you're offline" page. Meals, timetables and pages always come from the network,
// so an installed app never shows an old meal as if it were today's.
const CACHE = 'ygmhelper-offline-1';
const OFFLINE = '/offline';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(OFFLINE, {cache: 'reload'});
    // Copied into a fresh Response so a redirect (/offline.html → /offline) cannot mark it as redirected.
    await (await caches.open(CACHE)).put(OFFLINE, new Response(await response.blob(), {headers: response.headers}));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(async () => (await caches.match(OFFLINE)) || Response.error()));
});
