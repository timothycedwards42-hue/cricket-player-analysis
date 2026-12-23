const CACHE_PREFIX = 'cpa-field-';
const DEFAULT_CACHE = `${CACHE_PREFIX}shell-v1`;

function isBypassedUrl(urlObj) {
  const host = urlObj.hostname.toLowerCase();
  const path = urlObj.pathname.toLowerCase();
  if (host.includes('supabase.co') || host.includes('googleapis.com')) return true;
  if (
    path.includes('/rest/v1/')
    || path.includes('/auth/v1/')
    || path.includes('/storage/v1/')
    || path.includes('/realtime/v1/')
  ) {
    return true;
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const res = await fetch('./field/precache.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(`precache status ${res.status}`);
      const manifest = await res.json();
      const version = String(manifest?.version || 'v1').replace(/[^a-zA-Z0-9_-]/g, '');
      const urls = Array.isArray(manifest?.urls) ? manifest.urls : [];
      const cache = await caches.open(`${CACHE_PREFIX}${version}`);
      await Promise.all(urls.map(async (u) => {
        try {
          const itemRes = await fetch(u, { cache: 'reload' });
          if (itemRes.ok) await cache.put(u, itemRes);
        } catch {}
      }));
    } catch {
      // Resilient install even if precache manifest is unavailable momentarily.
      const cache = await caches.open(DEFAULT_CACHE);
      for (const fallbackUrl of ['./field/', './field/index.html', './field/manifest.webmanifest']) {
        try {
          const r = await fetch(fallbackUrl, { cache: 'reload' });
          if (r.ok) await cache.put(fallbackUrl, r);
        } catch {}
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    let keepName = DEFAULT_CACHE;
    try {
      const res = await fetch('./field/precache.json', { cache: 'no-store' });
      if (res.ok) {
        const manifest = await res.json();
        const version = String(manifest?.version || 'v1').replace(/[^a-zA-Z0-9_-]/g, '');
        keepName = `${CACHE_PREFIX}${version}`;
      }
    } catch {}
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith(CACHE_PREFIX) && k !== keepName)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function putInActiveCache(request, response) {
  if (!response || !response.ok || response.type !== 'basic') return;
  try {
    const keys = await caches.keys();
    const activeKey = keys.find((k) => k.startsWith(CACHE_PREFIX)) || DEFAULT_CACHE;
    const cache = await caches.open(activeKey);
    await cache.put(request, response.clone());
  } catch {}
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (isBypassedUrl(url)) return;

  const isFieldNav = req.mode === 'navigate' && url.pathname.includes('/field');
  if (isFieldNav) {
    event.respondWith((async () => {
      try {
        const netRes = await fetch(req);
        if (netRes && netRes.ok) {
          await putInActiveCache(req, netRes);
        }
        return netRes;
      } catch {
        const cachedExact = await caches.match(req, { ignoreSearch: true });
        if (cachedExact) return cachedExact;
        const cachedIndex = await caches.match('./field/index.html', { ignoreSearch: true });
        if (cachedIndex) return cachedIndex;
        const cachedDir = await caches.match('./field/', { ignoreSearch: true });
        if (cachedDir) return cachedDir;
        return new Response('Offline — Field Mode is not cached yet.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  const isStaticAsset = url.pathname.includes('/assets/') || url.pathname.includes('/field/');
  if (isStaticAsset) {
    event.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      try {
        const netRes = await fetch(req);
        if (netRes && netRes.ok) {
          await putInActiveCache(req, netRes);
        }
        return netRes;
      } catch {
        return new Response('', { status: 503, statusText: 'Offline' });
      }
    })());
  }
});
