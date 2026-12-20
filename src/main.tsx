import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerServiceWorker } from './utils/swRegistration';

// Recover once with a cooldown guard if a stale tab requests an outdated bundle chunk after rebuild
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const key = 'caldas_preload_reload_ts';
    const lastTs = Number(window.sessionStorage.getItem(key) || '0');
    const now = Date.now();
    if (!Number.isFinite(lastTs) || now - lastTs > 30_000) {
      window.sessionStorage.setItem(key, String(now));
      window.location.reload();
    }
  } catch {
    // ignore storage errors
  }
});

// Register persistent local-cache Service Worker to avoid repeated HTTP requests and 429 limits
registerServiceWorker();

createRoot(document.getElementById('root')!).render(<App />);
