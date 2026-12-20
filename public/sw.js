const CACHE_PREFIX = 'personal-space-offline-';
const FALLBACK_CACHE = `${CACHE_PREFIX}v10`;
const RUNTIME_CACHE = 'personal-space-runtime-v10';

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
        keys
          .filter((k) => k !== latest && k !== RUNTIME_CACHE && k !== SHARE_CACHE)
          .map((k) => caches.delete(k))
      );
    })
  );
  self.clients.claim();
});

const SHARE_CACHE = 'personal-space-shared-files';

async function handleShareTarget(req) {
  const scopeUrl = (self.registration && self.registration.scope) || new URL('./', self.location.href).href;
  try {
    const formData = await req.formData();
    const files = formData
      .getAll('media')
      .filter((f) => f && typeof f === 'object' && typeof f.arrayBuffer === 'function' && f.size > 0);

    if (files.length > 0) {
      await caches.delete(SHARE_CACHE);
      const cache = await caches.open(SHARE_CACHE);
      const manifest = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const key = new URL(`/__krt_shared_file_${i}`, scopeUrl).href;
        const name = f.name || `shared_${i + 1}`;
        const type = f.type || 'application/octet-stream';
        manifest.push({ key, name, type, lastModified: f.lastModified || Date.now() });
        await cache.put(
          new Request(key),
          new Response(f, {
            headers: {
              'Content-Type': type,
            },
          })
        );
      }
      await cache.put(
        new Request(new URL('/__krt_shared_manifest.json', scopeUrl).href),
        new Response(JSON.stringify(manifest), {
          headers: { 'Content-Type': 'application/json' },
        })
      );
      return Response.redirect(new URL('?shared_files=1', scopeUrl).href, 303);
    }

    const qs = new URLSearchParams();
    const title = formData.get('share_title');
    const text = formData.get('share_text');
    const shareUrl = formData.get('share_url');
    if (typeof title === 'string' && title.trim()) qs.set('share_title', title.trim());
    if (typeof text === 'string' && text.trim()) qs.set('share_text', text.trim());
    if (typeof shareUrl === 'string' && shareUrl.trim()) qs.set('share_url', shareUrl.trim());
    const q = qs.toString();
    return Response.redirect(new URL(q ? `?${q}#downloader` : '#downloader', scopeUrl).href, 303);
  } catch {
    return Response.redirect(new URL('#downloader', scopeUrl).href, 303);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/share-target')) {
    event.respondWith(handleShareTarget(req));
    return;
  }

  if (req.method !== 'GET') return;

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
              caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy));
              return res;
            })
            .catch(() => new Response('', { status: 200 }))
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Navigation & manifest.json: Network-first with offline fallback
  if (req.mode === 'navigate' || url.pathname.endsWith('/manifest.json')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then((c) => c.put(req.mode === 'navigate' ? './index.html' : req, copy));
          }
          return res;
        })
        .catch(() =>
          req.mode === 'navigate'
            ? caches.match('./index.html').then((r) => r || caches.match('./'))
            : caches.match(req)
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
            caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
