/* Notifications du téléphone et de l'ordinateur (20/12), chargé par le service worker du jeu. */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    /* message illisible : texte par défaut */
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Pixpedia', {
      body: data.body || 'Un pack t’attend.',
      icon: 'icon-192.png',
      badge: 'favicon-32.png',
      lang: 'fr',
      // Une seule notification à la fois : la nouvelle remplace l'ancienne.
      tag: 'packs',
      data: { path: data.path || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Toujours une page du jeu, jamais une autre adresse.
  const target = new URL(event.notification.data?.path || '/', self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const open = list[0];
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      return open.navigate(url).catch(() => self.clients.openWindow(url));
    }),
  );
});
