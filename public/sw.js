// Offline support: cache the app shell, serve same-origin files cache-first and update in the background.
// API calls (Open Food Facts, Gemini, OpenAI, TheMealDB) always go to the network; the app keeps recipe data itself.
const CACHE = 'pantry-v29';
// Recipe photos (Pantry Picks) are kept across app updates so recipes look right offline. Oldest go first past the limit.
const IMG_CACHE = 'pantry-recipe-images';
const IMG_LIMIT = 150;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/apple-touch-icon.png'];

// The JS/CSS bundles have hashed names, so read them from index.html and cache them too.
// Without this the app opened offline as a blank page once the browser's HTTP cache expired.
async function precache() {
  const c = await caches.open(CACHE);
  await c.addAll(SHELL);
  const html = await (await c.match('./index.html')).text();
  const assets = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)].map(m => './' + m[1]);
  await c.addAll(assets);
}
self.addEventListener('install', e => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== IMG_CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'GET' && /(^|\.)themealdb\.com$/.test(url.hostname) && url.pathname.startsWith('/images/')) {
    e.respondWith(recipeImage(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Network first for the page so updates arrive; fall back to the cached shell offline.
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return r; });
    return hit || net;
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('./')));
});

async function recipeImage(req) {
  const c = await caches.open(IMG_CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') {
    await c.put(req, r.clone());
    const keys = await c.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - IMG_LIMIT))) await c.delete(k);
  }
  return r;
}
