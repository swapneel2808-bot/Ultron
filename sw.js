// Caches the app itself so Ultron opens offline. The brain (model) is cached separately by WebLLM.
const CACHE = 'ultron-app-v4';
const FILES = ['./', 'index.html', 'app.js', 'web.js', 'stocks.js', 'tools.js', 'pdf.min.mjs', 'pdf.worker.min.mjs', 'web-llm.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting() });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ultron-app-') && k !== CACHE).map(k => caches.delete(k))))); self.clients.claim() });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // model downloads go straight to the network
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(e.request, c)); return r }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
