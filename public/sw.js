/* Service Worker for Caldas: Zona Sur
 * Eliminates repeated HTTP requests and prevents 429 Rate Exceeded retry storms:
 * - No eager duplicate downloads during install (assets cache passively or from browser disk cache)
 * - Shared 429 circuit breaker: never retries 429; immediately serves cached fallback during cooldown
 * - Immutable Vite bundle assets (/assets/*) — Cache-First (force-cache on miss)
 * - Radio covers & audio tracks (/Radio/*) — Cache-First with HTTP 206 Range slicing
 * - Radio station catalog (/api/radio/stations) — Cache-First (24h fresh TTL) with SWR
 * - App shell navigation (index.html) — Conditional Network-First (ETag 304) with instant 429/offline fallback
 */

const CACHE_VERSION = 'v5';
const SHELL_CACHE = `caldas-shell-${CACHE_VERSION}`;
const ASSET_CACHE = `caldas-assets-${CACHE_VERSION}`;
const API_CACHE = `caldas-api-${CACHE_VERSION}`;
const MEDIA_CACHE = `caldas-media-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([SHELL_CACHE, ASSET_CACHE, API_CACHE, MEDIA_CACHE]);
const MAX_MEDIA_ENTRIES = 28;
const API_FRESH_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_RATE_LIMIT_COOLDOWN_MS = 15000;
const MAX_RATE_LIMIT_COOLDOWN_MS = 60000;

let rateLimitedUntilMs = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfter(headerVal) {
  if (!headerVal) return 0;
  const trimmed = String(headerVal).trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.max(0, Math.round(Number(trimmed) * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.max(0, dateMs - Date.now()));
  }
  return 0;
}

function isCoolingDown() {
  return Date.now() < rateLimitedUntilMs;
}

function tripRateLimitBreaker(retryAfterHeader) {
  const retryMs = parseRetryAfter(retryAfterHeader);
  const cooldownMs = Math.min(
    MAX_RATE_LIMIT_COOLDOWN_MS,
    Math.max(MIN_RATE_LIMIT_COOLDOWN_MS, retryMs)
  );
  const target = Date.now() + cooldownMs;
  if (target > rateLimitedUntilMs) {
    rateLimitedUntilMs = target;
  }
}

function isCacheableBasicOk(response) {
  return Boolean(response && response.ok && !response.redirected && response.type === 'basic');
}

async function stripRedirectFlag(response) {
  if (!response || !response.redirected) return response;
  const body = await response.clone().arrayBuffer();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
}

function isCachedResponseFresh(cachedResponse, maxAgeMs) {
  if (!cachedResponse) return false;
  const dateHeader = cachedResponse.headers.get('date');
  if (!dateHeader) return false;
  const parsedMs = Date.parse(dateHeader);
  if (!Number.isFinite(parsedMs)) return false;
  return Date.now() - parsedMs < maxAgeMs;
}

async function fetchWithBackoff(request, maxRetries = 1, baseDelayMs = 900, timeoutMs = 10000) {
  // Never fire retries while rate-limit cooldown is active
  const effectiveMaxRetries = isCoolingDown() ? 0 : maxRetries;
  let attempt = 0;
  while (true) {
    attempt++;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(request.clone ? request.clone() : request, {
        signal: controller ? controller.signal : undefined,
      });
      if (timer) clearTimeout(timer);

      // Never retry HTTP 429 — retrying immediately makes AI Studio Rate Exceeded worse
      if (response.status === 429) {
        tripRateLimitBreaker(response.headers.get('Retry-After'));
        return response;
      }

      const retryable = response.status === 503 || response.status === 502;
      if (!retryable || attempt > effectiveMaxRetries || isCoolingDown()) {
        return response;
      }
      const retryAfterMs = parseRetryAfter(response.headers.get('Retry-After'));
      const expDelay = Math.min(8000, baseDelayMs * Math.pow(2, attempt - 1));
      const jitter = Math.round(expDelay * (Math.random() * 0.4 - 0.2));
      await sleep(Math.max(400, retryAfterMs || expDelay + jitter));
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (attempt > effectiveMaxRetries || isCoolingDown()) throw err;
      const expDelay = Math.min(6000, baseDelayMs * Math.pow(2, attempt - 1));
      await sleep(expDelay);
    }
  }
}

function parseByteRange(rangeHeader, totalLength) {
  if (!rangeHeader || !Number.isFinite(totalLength) || totalLength <= 0) return null;
  const match = /^\s*bytes=(\d*)-(\d*)\s*$/i.exec(rangeHeader);
  if (!match) return null;
  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart && !rawEnd) return null;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, totalLength - suffix), end: totalLength - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isFinite(start) || start < 0 || start >= totalLength) return null;
  if (!rawEnd) return { start, end: totalLength - 1 };
  const end = Number(rawEnd);
  if (!Number.isFinite(end) || end < start) return null;
  return { start, end: Math.min(totalLength - 1, end) };
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const toDelete = keys.length - maxEntries;
    for (let i = 0; i < toDelete; i++) {
      await cache.delete(keys[i]);
    }
  } catch {
    // ignore quota errors
  }
}

async function serveRangeFromCachedResponse(cachedResponse, rangeHeader) {
  const buffer = await cachedResponse.arrayBuffer();
  const range = parseByteRange(rangeHeader, buffer.byteLength);
  if (!range) {
    return new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': cachedResponse.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Length': String(buffer.byteLength),
        'Accept-Ranges': 'bytes',
      },
    });
  }
  const slice = buffer.slice(range.start, range.end + 1);
  return new Response(slice, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': cachedResponse.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Length': String(slice.byteLength),
      'Content-Range': `bytes ${range.start}-${range.end}/${buffer.byteLength}`,
      'Accept-Ranges': 'bytes',
    },
  });
}

self.addEventListener('install', (event) => {
  // Do NOT eagerly re-fetch /, JS, or CSS during install — that duplicates every cold-load
  // download and triggers Rate Exceeded on rate-limited proxies. Assets cache passively on use.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => {
          if (key.startsWith('caldas-') && !ACTIVE_CACHES.has(key)) {
            return caches.delete(key);
          }
          return Promise.resolve();
        })
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  const { pathname, searchParams } = url;

  // Never intercept auth/session redirects, health checks, SW script, downloads, or document analysis APIs
  if (
    pathname === '/api/health' ||
    pathname === '/sw.js' ||
    pathname === '/descargar' ||
    pathname.startsWith('/api/download/') ||
    pathname.startsWith('/api/documents/') ||
    searchParams.has('__aistudio_auth_token') ||
    searchParams.has('__session_index') ||
    searchParams.has('__aistudio_preview')
  ) {
    return;
  }

  // 1) App shell navigations: pass through redirects natively, revalidate with ETag (304),
  //    and immediately serve cached shell during 429 cooldown or network failure.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cachedShell = await cache.match('/');

        if (isCoolingDown() && cachedShell) {
          return stripRedirectFlag(cachedShell);
        }

        try {
          const response = await fetchWithBackoff(
            new Request(url.href, {
              credentials: 'same-origin',
              redirect: 'manual',
              cache: 'no-cache',
            }),
            0,
            700,
            5000
          );
          if (response && response.type === 'opaqueredirect') {
            return response;
          }
          if (response && response.redirected) {
            return stripRedirectFlag(response);
          }
          if (isCacheableBasicOk(response)) {
            await cache.put('/', response.clone());
            return response;
          }
          if (response && (response.status === 429 || response.status >= 500) && cachedShell) {
            return stripRedirectFlag(cachedShell);
          }
          return response;
        } catch {
          if (cachedShell) return stripRedirectFlag(cachedShell);
          return new Response(
            '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reconectando...</title></head><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0f14;color:#e2e8f0;font-family:system-ui,sans-serif;text-align:center;padding:24px;"><div><h1 style="font-size:20px;margin:0 0 8px;">Conexión interrumpida</h1><p style="margin:0 0 16px;color:#94a3b8;">Pulsa reintentar para volver a cargar el juego.</p><button onclick="location.reload()" style="background:#10b981;color:#052e16;border:0;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer;">Reintentar</button></div></body></html>',
            {
              status: 503,
              headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
            }
          );
        }
      })()
    );
    return;
  }

  // 2) Hashed Vite assets (/assets/*): Cache-First; use HTTP disk cache ('force-cache') on miss
  if (pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        const assetReq = new Request(url.href, {
          credentials: 'same-origin',
          cache: 'force-cache',
        });
        const response = await fetchWithBackoff(assetReq, 1, 900, 15000);
        if (isCacheableBasicOk(response)) {
          void cache.put(request, response.clone());
        }
        return response;
      })()
    );
    return;
  }

  // 3) Radio catalog API: Cache-First while fresh (24h); only SWR when stale & not cooling down
  if (pathname === '/api/radio/stations') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(API_CACHE);
        const cached = await cache.match(request);
        if (cached) {
          if (!isCoolingDown() && !isCachedResponseFresh(cached, API_FRESH_TTL_MS)) {
            const bgUpdate = fetchWithBackoff(request, 0, 900, 8000)
              .then(async (response) => {
                if (isCacheableBasicOk(response)) {
                  await cache.put(request, response.clone());
                }
              })
              .catch(() => undefined);
            event.waitUntil(bgUpdate);
          }
          return cached;
        }
        if (isCoolingDown()) {
          return new Response(JSON.stringify({ error: 'Catálogo temporalmente en espera.' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        try {
          const net = await fetchWithBackoff(request, 0, 900, 8000);
          if (isCacheableBasicOk(net)) {
            await cache.put(request, net.clone());
          }
          return net;
        } catch {
          return new Response(JSON.stringify({ error: 'Catálogo temporalmente no disponible.' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      })()
    );
    return;
  }

  // 4) Radio media (/Radio/*): Cache-First with local HTTP 206 Range slicing
  if (pathname.startsWith('/Radio/')) {
    const cleanKey = new Request(url.href, { method: 'GET' });
    const rangeHeader = request.headers.get('range');
    event.respondWith(
      (async () => {
        const cache = await caches.open(MEDIA_CACHE);
        const cached = await cache.match(cleanKey);
        if (cached) {
          if (rangeHeader) {
            return serveRangeFromCachedResponse(cached, rangeHeader);
          }
          return cached;
        }

        if (isCoolingDown()) {
          return new Response('', { status: 429 });
        }

        // If uncached Range request comes from <audio>, fetch full asset once so future seeks/replays are 100% local
        if (rangeHeader) {
          const fullRes = await fetchWithBackoff(cleanKey, 0, 1000, 20000);
          if (isCacheableBasicOk(fullRes) && fullRes.status === 200) {
            await cache.put(cleanKey, fullRes.clone());
            void trimCache(MEDIA_CACHE, MAX_MEDIA_ENTRIES);
            return serveRangeFromCachedResponse(fullRes, rangeHeader);
          }
          return fullRes;
        }

        const response = await fetchWithBackoff(cleanKey, 0, 900, 15000);
        if (isCacheableBasicOk(response) && response.status === 200) {
          await cache.put(cleanKey, response.clone());
          void trimCache(MEDIA_CACHE, MAX_MEDIA_ENTRIES);
        }
        return response;
      })()
    );
  }
});
