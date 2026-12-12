/* global self, caches */
// Service worker de l'ancienne adresse (alex2-server.fr/pixpedia/), servi à la place de sw.js
// depuis le passage aux sous-domaines (12/12) : il vide les caches, se désinstalle et recharge
// les pages ouvertes, qui suivent alors la redirection vers beta.pixpedia.fr.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      await self.registration.unregister();
      const pages = await self.clients.matchAll({ type: 'window' });
      for (const page of pages) page.navigate(page.url);
    })(),
  );
});
