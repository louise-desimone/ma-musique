// Garde l'appli elle-même hors ligne. Les morceaux sont dans IndexedDB, pas ici.
const CACHE = 'ma-musique-app';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'tags.js', 'manifest.webmanifest', 'photo-192.png', 'photo-432.png', 'demarrage-1024.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// Réponse immédiate depuis le cache, mise à jour en arrière-plan pour la prochaine ouverture.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!hit) return fresh;
    e.waitUntil(fresh.catch(() => {}));
    return hit;
  }));
});
