/*! Cross-Origin Isolation Service Worker for static hosts (e.g. GitHub Pages) */
if (typeof window === 'undefined') {
  self.addEventListener('install', () => {
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
  });

  self.addEventListener('message', (event) => {
    if (event.data?.type === 'deregister') {
      self.registration
        .unregister()
        .then(() => self.clients.matchAll())
        .then((clients) => {
          for (const client of clients) {
            client.navigate(client.url);
          }
        });
    }
  });

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') {
      return;
    }

    event.respondWith(
      fetch(req).then((response) => {
        if (response.status === 0) {
          return response;
        }
        const headers = new Headers(response.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');

        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }),
    );
  });
} else {
  const COOP_RELOAD_KEY = 'ppsspp_coi_reloaded';

  window.__ppssppCoiReady = (async () => {
    if (window.crossOriginIsolated) {
      try {
        sessionStorage.removeItem(COOP_RELOAD_KEY);
      } catch {}
      return true;
    }

    if (!window.isSecureContext || !('serviceWorker' in navigator)) {
      return false;
    }

    try {
      const swUrl = new URL('./coi-serviceworker.js', window.location.href).href;
      await navigator.serviceWorker.register(swUrl);
      await navigator.serviceWorker.ready;

      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => {
          const timeout = setTimeout(resolve, 4000);
          navigator.serviceWorker.addEventListener(
            'controllerchange',
            () => {
              clearTimeout(timeout);
              resolve();
            },
            { once: true },
          );
        });
      }

      if (!window.crossOriginIsolated && !sessionStorage.getItem(COOP_RELOAD_KEY)) {
        sessionStorage.setItem(COOP_RELOAD_KEY, '1');
        window.location.reload();
        return new Promise(() => {});
      }
    } catch (err) {
      console.warn('[COI] Service worker registration failed:', err);
    }

    return Boolean(window.crossOriginIsolated);
  })();
}
