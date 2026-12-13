// Daily reminder only: the server sends an empty push and this shows the note; tapping it opens the game.
// No fetch handler, so the game loads from the network as usual.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => e.waitUntil(self.registration.showNotification('Black Sheep', { body: "Tonight's prompts are up.", icon: '/icons/favicon-192.png', tag: 'daily' })));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => new URL(x.url).origin === location.origin);
    return c ? c.focus() : self.clients.openWindow('/?ref=push');
  }));
});
