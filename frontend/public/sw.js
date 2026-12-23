self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'Krikbuzz Live', body: event.data ? event.data.text() : 'A wicket has fallen!' };
  }
  event.waitUntil(self.registration.showNotification(payload.title || 'Krikbuzz Live', {
    body: payload.body || 'A wicket has fallen!',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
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
