// s153: Canvas-port spike, step 6 (last). Offline service worker: the whole game (7 files)
// caches at install, the first frame is served from cache, and updates refresh behind the
// page (stale-while-revalidate; the next load picks them up). No backend, no accounts; the
// only network this game ever needs is its own files.
const VER = 'mainspring-6';
const FILES = ['index.html', 'gear_train.js', 'mechanic.js', 'pend.js', 'ratchet.js', 'climb_sim.js', 'bot.js', 'hours.js', 'sfx.js', 'night.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(VER).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || !r.url.startsWith(self.location.origin)) return;
  e.respondWith((async () => {
    const c = await caches.open(VER), hit = await c.match(r, { ignoreSearch: true });
    const net = fetch(r, { cache: 'no-cache' }).then(res => { if (res && res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || c.match('index.html');
  })());
});
