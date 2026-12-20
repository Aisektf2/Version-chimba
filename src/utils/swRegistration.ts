let registeredOnce = false;

export function registerServiceWorker(): void {
  if (registeredOnce || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  // Skip registration if running inside unbundled Vite dev mode (/@vite/client script present)
  const hasViteDevClient =
    typeof document !== 'undefined' &&
    Boolean(document.querySelector('script[src*="/@vite/client"]'));
  if (hasViteDevClient) {
    return;
  }

  registeredOnce = true;

  const doRegister = () => {
    // register() with updateViaCache: 'none' already checks /sw.js once per navigation;
    // do not call reg.update() immediately afterward to avoid a duplicate network hit.
    void navigator.serviceWorker
      .register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      })
      .catch(() => {
        // Ignore registration errors in restricted sandboxes/iframes
      });
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}
