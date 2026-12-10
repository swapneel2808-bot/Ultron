// Keeps a copy of Ultron so he opens offline. The brain is cached separately by WebLLM.
const CACHE = 'ultron-app-v12';
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.add(new Request('./', { cache: 'reload' })))); self.skipWaiting() });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ultron-app-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())) });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // model downloads go straight to the network
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(ca => ca.put(e.request, c))) } return r })
    .catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await caches.match('./')) || Response.error()));
});
