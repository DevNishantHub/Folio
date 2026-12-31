/* Folio Service Worker — Static assets & offline shell ONLY.
 * Explicitly NEVER caches /api/ responses or PDF book streams.
 */
const CACHE_NAME = 'folio-static-v3';
const APP_SHELL = ['/', '/offline.html', '/manifest.webmanifest', '/icons/icon.svg', '/theme.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME && !k.startsWith('folio-offline')).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin API calls, backend /api/*, or PDF byte ranges.
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.endsWith('.pdf') ||
    request.headers.has('range')
  ) {
    return;
  }

  // Navigation requests: network-first, falling back to cached app shell or offline.html.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          // Keep the offline shell in step with the latest deploy.
          if (response.ok) (await caches.open(CACHE_NAME)).put('/', response.clone());
          return response;
        })
        .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match('/')) || (await cache.match('/offline.html'));
      })
    );
    return;
  }

  // Static JS/CSS/fonts/icons: cache-first with background refresh for hashed assets.
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/theme.js'
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});
