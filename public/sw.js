const CACHE_PREFIX = 'personal-space-offline-';
const FALLBACK_CACHE = `${CACHE_PREFIX}v10`;

async function precacheAll() {
  let cacheName = FALLBACK_CACHE;
  let files = ['./', './index.html', './manifest.json', './kiritopull.js', './icons/icon-192.png'];

  try {
    const res = await fetch('./precache-manifest.json', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data.version) cacheName = `${CACHE_PREFIX}${data.version}`;
      if (Array.isArray(data.files) && data.files.length) files = data.files;
    }
  } catch {
    // Fallback to minimal list
  }

  const cache = await caches.open(cacheName);
  // Add files individually so one missing asset never aborts offline caching
  await Promise.allSettled(
    files.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
    )
  );
  return cacheName;
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(precacheAll());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      // Keep only the newest personal-space-offline-* cache
      const ours = keys.filter((k) => k.startsWith(CACHE_PREFIX)).sort();
      const latest = ours[ours.length - 1];
      return Promise.all(
        keys.filter((k) => k !== latest).map((k) => caches.delete(k))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Cache Google Fonts so Thai typography stays crisp offline
  if (
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com'
  ) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req)
            .then((res) => {
              const copy = res.clone();
              caches.open(FALLBACK_CACHE).then((c) => c.put(req, copy));
              return res;
            })
            .catch(() => new Response('', { status: 200 }))
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Navigation requests: Network-first with offline index.html fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(FALLBACK_CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() =>
          caches.match('./index.html').then((r) => r || caches.match('./'))
        )
    );
    return;
  }

  // Static app assets: Cache-first (instant offline load) with background network update
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(FALLBACK_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
