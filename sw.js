/* A copy of the page on the phone. Raise the number in CACHE with every change, or phones keep the old version.
   It only ever stores the page's own files, never recordings. */
const CACHE = 'checkin-v10', STORE = 'checkin-ears-1';       // STORE holds the speech model; ears.js fills it
const CORE = ['./', './index.html', './style.css', './app.js', './understand.js', './talk.js', './history.js', './ears.js', './mic.js', './ears/run.js', './voice/questions.mp3', './voice/replies.json', './voice/replies.bin', './config.js', './manifest.webmanifest', './icons/icon-180.png', './icons/icon-192.png'];
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })));
  // published halfway? Then keep the version that works, and try again next time
  if (!(await (await cache.match('./app.js')).text()).includes(`APP_VERSION = ${CACHE.slice(9)};`)) { await caches.delete(CACHE); throw new Error('versions differ'); }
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
  // the saved copy first, so the page opens at once, also with a poor connection; a new version comes with a new sw.js
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await cache.match('./index.html')) || fetch(e.request);
  })());
});
