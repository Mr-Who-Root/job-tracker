/*
 * Job Tracker — service worker.
 * Network first, so an online visit always gets the latest files; the cached copy
 * is used when the network is down or slow. That is what makes the app work offline.
 *
 * Every request re-checks with the server ('no-cache'), because the host lets browsers
 * reuse files for ten minutes — long enough to pair a new page with an old stylesheet.
 */
const CACHE = 'job-tracker-v2';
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
  'js/sheet.js',
  'js/app.js',
  'js/pwa.js',
  'vendor/jspdf.umd.min.js',
  'vendor/jspdf.plugin.autotable.min.js',
  'assets/favicon.svg',
  'assets/letterhead/header.jpg',
  'assets/letterhead/footer.jpg',
  'assets/letterhead/watermark.jpg',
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
  const fromNetwork = fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response.status === 200 && response.type === 'basic') cache.put(request, response.clone());
    return response;
  });

  // Pages name their styles and scripts with a version (styles.css?v=5). The exact file is
  // always safe to reuse; any other version of it is only a last resort when offline.
  const exactCopy = () => cache.match(request);
  const anyCopy = async () => {
    const cached = (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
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
    // Slow connection: show the saved copy of this exact file if there is one, otherwise keep waiting.
    return (await exactCopy()) || (await fromNetwork);
  } catch (err) {
    const cached = await anyCopy();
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
