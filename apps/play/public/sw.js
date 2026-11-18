// Service worker for web push: shows the notification the API sends and opens
// the game app at its path when tapped. Payload: { title, body, path, tag }.
/* eslint-env serviceworker */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'System Design Arena', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'System Design Arena', {
      body: data.body || '',
      tag: data.tag || undefined,
      icon: '/play/favicon.svg',
      data: { path: data.path || '/' },
    }),
  );
});

// Same rule as webPathOf in @arena/core: only paths inside the game app.
function target(path) {
  const p = typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') ? path : '/';
  return p === '/' ? '/play/' : '/play' + p;
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(target(event.notification.data && event.notification.data.path), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (w.url.startsWith(self.location.origin + '/play') && 'focus' in w) {
          w.navigate(url);
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
