/*
 * Job Tracker — service worker.
 * Network first, so an online visit always gets the latest files; the cached copy
 * is used when the network is down or slow. That is what makes the app work offline.
 */
const CACHE = 'job-tracker-v1';
const NETWORK_TIMEOUT_MS = 4000;

// Everything needed to open and use the app with no connection.
const CORE = [
  './',
  'index.html',
  'help.html',
  'manifest.webmanifest',
  'css/styles.css',
  'js/theme.js',
  'js/pdf.js',
  'js/app.js',
  'js/pwa.js',
  'vendor/jspdf.umd.min.js',
  'vendor/jspdf.plugin.autotable.min.js',
  'assets/favicon.svg',
  'assets/fonts/outfit-latin-wght-normal.woff2',
  'assets/fonts/outfit-latin-ext-wght-normal.woff2',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const fromNetwork = fetch(request).then((response) => {
    if (response.status === 200 && response.type === 'basic') cache.put(request, response.clone());
    return response;
  });

  const fromCache = async () => {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    // An unknown page while offline still opens the app.
    return request.mode === 'navigate' ? cache.match('index.html') : undefined;
  };

  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), NETWORK_TIMEOUT_MS);
  });

  try {
    const first = await Promise.race([fromNetwork, timedOut]);
    if (first !== 'timeout') return first;
    // Slow connection: show the saved copy now if there is one, otherwise keep waiting.
    return (await fromCache()) || (await fromNetwork);
  } catch (err) {
    const cached = await fromCache();
    if (cached) return cached;
    throw err;
  } finally {
    clearTimeout(timer);
    fromNetwork.catch(() => {}); // already handled above; avoids an unhandled rejection after a timeout
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});
