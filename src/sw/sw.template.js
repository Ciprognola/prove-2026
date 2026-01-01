// 0.5-T6 (D62, D152, ADR-011): the site's service worker. The build writes the
// site's version into the constant below (scripts/precarica-build.mjs), so this
// file's bytes change whenever the site does.
const VERSIONE = '__VERSIONE__';
const FILE = 'casa-file';
const PAGINE = `casa-pagine-${VERSIONE}`;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('casa-pagine-') && n !== PAGINE).map((n) => caches.delete(n)));
      try {
        const response = await fetch('/precarica.json', { cache: 'no-store' });
        if (response.ok) {
          const { tutti } = await response.json();
          const keep = new Set(tutti);
          const cache = await caches.open(FILE);
          for (const request of await cache.keys()) {
            if (!keep.has(new URL(request.url).pathname)) await cache.delete(request);
          }
        }
      } catch {
        // Offline or no manifest: keep everything until the next version.
      }
      await self.clients.claim();
    })(),
  );
});

// Videos and audios of the diary are never kept (0.9-T1, D242): they are large and only play online.
const isFile = (path) => (path.startsWith('/_astro/') || path.startsWith('/img/')) && !/\.(mp4|mp3)$/i.test(path);
const isPage = (request, path) => request.mode === 'navigate' || path.endsWith('.html') || !/\.[a-z0-9]+$/i.test(path);

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (path.startsWith('/api/') || path === '/precarica.json' || path === '/sw.js') return;
  if (isFile(path)) event.respondWith(fileFirst(request));
  else if (isPage(request, path)) event.respondWith(pageNetworkFirst(request));
});

async function fileFirst(request) {
  const cache = await caches.open(FILE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.status === 200 && response.type === 'basic') await cache.put(request, response.clone());
  return response;
}

// One copy per page (0.6-T8): the host answers /ingresso with a redirect to
// /ingresso/, and every page is static, so neither the closing slash nor the
// query (`?riprendi`, `?n=`) changes what is served.
function pageKey(address) {
  const { origin, pathname } = new URL(address);
  return origin + (pathname.replace(/\/+$/, '') || '/');
}

async function pageNetworkFirst(request) {
  const cache = await caches.open(PAGINE);
  const key = pageKey(request.url);
  try {
    const response = await fetch(request);
    // Not kept: a redirect to another page (its own address keeps it).
    if (response.status === 200 && response.type === 'basic' && (!response.redirected || pageKey(response.url) === key)) {
      const copy = response.clone();
      // A redirected response cannot answer a navigation later: a plain one with the same body can.
      await cache.put(key, response.redirected ? new Response(await copy.blob(), { status: 200, headers: copy.headers }) : copy);
    }
    return response;
  } catch (error) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw error;
  }
}
