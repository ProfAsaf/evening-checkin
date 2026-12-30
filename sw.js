/* Offline copy of the page. Newest version when online, cached copy otherwise.
   It only ever stores the page's own files, never recordings. */
const CACHE = 'checkin-v5', STORE = 'checkin-ears-1';       // STORE holds the speech model; ears.js fills it
const CORE = ['./', './index.html', './style.css', './app.js', './understand.js', './talk.js', './ears.js', './mic.js', './ears/run.js', './voice/questions.mp3', './voice/replies.json', './voice/replies.bin', './config.js', './manifest.webmanifest', './icons/icon-180.png', './icons/icon-192.png'];
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // other pages on the same github.io address share this storage, so only this page's old copies are removed
  for (const k of await caches.keys()) if (k !== CACHE && k !== STORE && k.startsWith('checkin-')) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  if (/\/ears\/.*\.(?:onnx|wasm|json)$/.test(e.request.url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([fetch(e.request.url, { cache: 'no-cache' }), new Promise((_, no) => setTimeout(no, 4000))]);
      if (res.ok) cache.put(e.request.url, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await cache.match('./index.html')) || Response.error();
    }
  })());
});
