const STATIC_CACHE = 'krikbuzz-static-v1';
const SCORE_CACHE = 'krikbuzz-scorecards-v1';
const APP_SHELL = ['/', '/index.html', '/krikbuzz-icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('krikbuzz-') && ![STATIC_CACHE, SCORE_CACHE].includes(key))
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(JSON.stringify({
      error: 'offline_no_saved_score',
      message: 'You are offline and this scorecard has not been saved on this device yet.',
    }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'X-Krikbuzz-Offline': 'true' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname === '/api/cricket/matches' || url.pathname === '/api/matches' || /^\/api\/matches\/[^/]+\/balls$/.test(url.pathname)) {
    event.respondWith(networkFirst(request, SCORE_CACHE));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(STATIC_CACHE);
        await cache.put('/index.html', response.clone());
        return response;
      } catch {
        return (await caches.match('/index.html')) || new Response('Krikbuzz Live is unavailable offline.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return new Response('', { status: 503, statusText: 'Offline' });
      }
    })());
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'Krikbuzz Live', body: event.data ? event.data.text() : 'A wicket has fallen!' };
  }
  event.waitUntil(self.registration.showNotification(payload.title || 'Krikbuzz Live', {
    body: payload.body || 'A wicket has fallen!',
    icon: '/krikbuzz-icon.svg',
    badge: '/krikbuzz-icon.svg',
    tag: payload.tag || 'krikbuzz-wicket',
    data: { url: payload.url || '/', matchId: payload.matchId, seq: payload.seq },
    vibrate: [200, 100, 200],
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        await client.focus();
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(destination);
  })());
});
