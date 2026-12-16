// shows the notifications the server sends when someone uploads a new look, and opens /admin when one is clicked
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let m = {}; try { m = e.data ? e.data.json() : {}; } catch {}
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.forEach(c => c.postMessage({ cm: 'pushed' }))));
  e.waitUntil(self.registration.showNotification(m.title || 'Critical Mischief', {
    // the look's picture: the small one beside the words (all a Mac shows), and the large one below them elsewhere
    body: m.body || '', tag: m.tag, icon: m.image || '/apple-touch-icon.png', ...(m.image ? { image: m.image } : {}), badge: '/favicon.ico', data: { url: m.url || '/admin' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/admin', self.location.origin).href;
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find(c => new URL(c.url).pathname === '/admin');
    if (open) { await open.focus(); open.postMessage({ cm: 'reload' }); } else await self.clients.openWindow(url);
  })());
});
