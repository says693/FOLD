// BUILD_ID and PRECACHE_ASSETS are rewritten by the `fold-sw-manifest` plugin in vite.config.ts
// on every production build, so each deploy ships a byte-different worker that the browser
// installs, precaches every code-split chunk for offline use, and then drops the old cache.
const BUILD_ID = 'dev';
const PRECACHE_ASSETS = [];

const SHELL_CACHE = `fold-shell-${BUILD_ID}`;
// Hashed font files never change; keep them across deploys instead of re-downloading megabytes.
const FONT_CACHE = 'fold-fonts-v1';
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.all([
          // Bypass the HTTP cache for unhashed shell URLs so a newly installed worker
          // never pairs an older index.html with newer precached chunks.
          ...SHELL_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' }))),
          ...PRECACHE_ASSETS.map((url) => cache.add(url)),
        ]),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name !== SHELL_CACHE && name !== FONT_CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isFont(pathname) {
  return /\.(?:woff2?|ttf|otf)$/i.test(pathname);
}

// Only used for content-hashed (immutable) files, so a `Vary: Origin` header must not split
// the cache between module-script requests (which carry Origin) and plain fetches.
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    await cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(event, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(event.request);
  const update = fetch(event.request)
    .then(async (response) => {
      if (response.ok && response.type === 'basic') {
        await cache.put(event.request, response.clone());
      }
      return response;
    })
    .catch(() => null);
  if (cached) {
    event.waitUntil(update);
    return cached;
  }
  return (await update) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match('/index.html', { cacheName: SHELL_CACHE });
        return cached || Response.error();
      }),
    );
    return;
  }

  if (isFont(url.pathname)) {
    event.respondWith(cacheFirst(request, FONT_CACHE).catch(() => Response.error()));
    return;
  }

  // Vite emits content-hashed file names under /assets/: a cached copy is always correct.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request, SHELL_CACHE).catch(() => Response.error()));
    return;
  }

  if (/\.(?:js|mjs|css|svg|png|jpe?g|webp|ico|webmanifest)$/i.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event, SHELL_CACHE));
  }
});
