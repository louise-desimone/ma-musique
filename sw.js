// Garde l'appli elle-même hors ligne. Les morceaux sont dans IndexedDB, pas ici.
const CACHE = 'ma-musique-app';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'tags.js', 'manifest.webmanifest', 'dessin-192.png', 'dessin-432.png', 'vide-1024.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
// Efface aussi du téléphone les anciens fichiers de l'appli (jamais les musiques).
self.addEventListener('activate', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), garder = new Set(FILES.map(f => new URL(f, location).href));
  for (const r of await c.keys()) if (!garder.has(r.url)) await c.delete(r);
  await self.clients.claim();
})()));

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
