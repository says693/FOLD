const CACHE_NAME = 'fold-shell-v1';
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.all(
          SHELL_URLS.map((url) => cache.add(url).catch(() => undefined)),
        );
      })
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
            .filter((name) => name !== CACHE_NAME)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) {
    return;
  }

  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match('/index.html');
        return cached || Response.error();
      }),
    );
    return;
  }

  const isShellAsset =
    url.pathname.startsWith('/assets/') ||
    /\.(?:js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|webp|ico)$/i.test(url.pathname);
  if (!isShellAsset) return;

  const cachePromise = caches.open(CACHE_NAME);
  const update = cachePromise
    .then((cache) =>
      fetch(request).then(async (response) => {
        if (response.ok && response.type === 'basic') {
          await cache.put(request, response.clone());
        }
        return response;
      }),
    )
    .catch(() => null);
  event.waitUntil(update.then(() => undefined));
  event.respondWith(
    cachePromise.then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) {
        void update;
        return cached;
      }
      return (await update) || Response.error();
    }),
  );
});
