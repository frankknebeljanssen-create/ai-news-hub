/* Service Worker: Offline-Zwischenspeicher fuer die App-Dateien und die Daten.
   Daten und Seiten: erst Netz (mit kurzer Wartezeit), sonst gespeicherte Kopie.
   recent.json: sofort aus dem Speicher, im Hintergrund frisch geholt.
   Versionierte Dateien (css/js mit ?v=N) und Symbole: aus dem Speicher, bei Bedarf nachgeladen.
   Der Name des Speichers steht nur hier; die App sucht ihn ueber caches.keys() (Praefix kinews-). */
const CACHE = 'kinews-v8';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'icons/icon-192.png?v=4', 'icons/icon.svg?v=4', 'icons/apple-touch-icon.png?v=4', 'js/vendor/fuse.min.js', 'content/glossar.json', 'content/modelle.json', 'data/recent.json'];
const NET_TIMEOUT = 8000;
const dayFile = (d) => `data/${d.slice(0, 4)}/${d.slice(5, 7)}/${d}.json`;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const fresh = (u) => new Request(u, { cache: 'reload' });
    // Pflicht: Kern-Dateien und css/js der aktuellen Version. Fehlt etwas, scheitert die Installation
    // und der bisherige Service Worker samt seinem Speicher bleibt unangetastet.
    try {
      const html = await (await fetch(fresh('index.html'))).text();
      const assets = [...html.matchAll(/(?:href|src)="((?:css|js)\/[^"]+)"/g)].map((m) => m[1]);
      await cache.addAll([...new Set([...CORE, ...assets])].map(fresh));
    } catch (e) {
      await caches.delete(CACHE); // keinen halbfertigen Speicher liegen lassen
      throw e;
    }
    // Kuer: neuester Tag und Monatsliste, damit das Briefing auch ohne Netz laeuft
    try {
      const idx = await (await cache.match('data/recent.json')).json();
      const d = Object.keys(idx.days || {}).sort().pop() || (idx.items && idx.items[0] && idx.items[0].date);
      await Promise.all([d && cache.add(fresh(dayFile(d))), cache.add(fresh('data/archive/months.json'))].filter(Boolean).map((p) => p.catch(() => {})));
    } catch (e) { /* wird beim ersten Besuch nachgeholt */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const old = (await caches.keys()).filter((k) => k !== CACHE && k.startsWith('kinews-'));
    // Offline gespeicherte Daten (Tage, Archiv-Monate, Glossar ...) aus alten Speichern uebernehmen, statt sie wegzuwerfen
    for (const k of old) {
      const prev = await caches.open(k);
      for (const req of await prev.keys()) {
        const path = new URL(req.url).pathname;
        if (/\/(css|js)\//.test(path) || await cache.match(req)) continue; // alte App-Dateien nicht mitnehmen
        const res = await prev.match(req);
        if (res) await cache.put(req, res);
      }
    }
    for (const k of old) await caches.delete(k);
    // css/js mit einer anderen ?v= als in der aktuellen index.html entfernen
    try {
      const html = await (await cache.match('index.html')).text();
      const keep = new Set([...html.matchAll(/(?:href|src)="((?:css|js)\/[^"]+)"/g)].map((m) => new URL(m[1], self.registration.scope).href));
      for (const req of await cache.keys()) {
        const u = new URL(req.url);
        if (/\/(css|js)\//.test(u.pathname) && u.search && !keep.has(u.href)) await cache.delete(req);
      }
    } catch (e) { /* ohne index.html nichts aufraeumen */ }
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const nav = request.mode === 'navigate';
  const stored = async () => (nav ? (await cache.match(request, { ignoreSearch: true })) || (await cache.match('index.html')) : cache.match(request));
  // immer beim Server nachfragen (GitHub Pages erlaubt sonst bis zu 10 Minuten alte Kopien im Browser-Cache)
  const live = fetch(new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' })).then((res) => {
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  });
  try {
    return await Promise.race([live, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), NET_TIMEOUT))]);
  } catch (e) {
    const hit = await stored();
    if (hit) return hit;
    return live; // keine Kopie vorhanden: auf das Netz warten
  }
}

/* recent.json (Startdaten): sofort aus dem Speicher, im Hintergrund frisch holen; ist es neuer, bekommen die offenen Fenster Bescheid.
   Das Nachladen haengt an event.waitUntil, damit der Service Worker nicht vorher beendet wird. */
async function staleWhileRevalidate(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const old = hit ? hit.clone() : null;   // Kopie VOR dem Ausliefern ziehen: die ausgelieferte Antwort ist danach verbraucht
  const live = fetch(new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' })).then(async (res) => {
    if (res && res.ok) {
      let changed = false;
      if (old) {
        try { const [a, b] = await Promise.all([old.json(), res.clone().json()]); changed = !!b.updated && a.updated !== b.updated; } catch (e) { changed = false; }
      }
      await cache.put(request, res.clone());
      if (changed) (await self.clients.matchAll()).forEach((c) => c.postMessage({ type: 'data-updated' }));
    }
    return res;
  });
  event.waitUntil(live.catch(() => {}));
  if (hit) return hit;
  return live;
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && res.ok) cache.put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // ?fresh=...: die App will ausdruecklich den Stand vom Server, ohne Zwischenspeicher
  if (url.searchParams.has('fresh')) return;
  const path = url.pathname;
  const dynamic = req.mode === 'navigate' || path.endsWith('.json') || path.endsWith('.webmanifest') || path.endsWith('/') || path.endsWith('index.html');
  if (path.endsWith('/data/recent.json')) { event.respondWith(staleWhileRevalidate(event)); return; }
  event.respondWith(dynamic ? networkFirst(req) : cacheFirst(req));
});
