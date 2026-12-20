import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CachedHttpClient,
  ConcurrencyLimiter,
  MEDIA_CACHE_NAME,
  RateLimitCoordinator,
  TtlLruCache,
  computeBackoffDelayMs,
  isRateLimitStatusOrText,
  isRetryableStatus,
  parseByteRange,
  parseRetryAfterMs,
  type StorageLike,
} from './networkCache';
import {
  DiskTtlCache,
  computeSha256,
  extractErrorRetryDelayMs,
  isDistBundleStale,
  withServerRetry,
} from './serverRetryCache';

function createMemoryStorage(options: { failSetOnceAt?: number } = {}): StorageLike & {
  size: () => number;
} {
  const map = new Map<string, string>();
  let setCalls = 0;
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      setCalls++;
      if (options.failSetOnceAt && setCalls === options.failSetOnceAt) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
    get length() {
      return map.size;
    },
    key: (index) => Array.from(map.keys())[index] ?? null,
    size: () => map.size,
  };
}

test('parseRetryAfterMs parses numeric seconds, HTTP dates, and clamps bounds', () => {
  assert.equal(parseRetryAfterMs('4', 1000), 4000);
  assert.equal(parseRetryAfterMs('1.5', 1000), 1500);
  assert.equal(parseRetryAfterMs('120', 1000, 30_000), 30_000);
  assert.equal(parseRetryAfterMs(null, 1000), null);
  assert.equal(parseRetryAfterMs('invalid', 1000), null);

  const now = Date.UTC(2026, 11, 18, 12, 0, 0);
  const futureDate = new Date(now + 7000).toUTCString();
  assert.equal(parseRetryAfterMs(futureDate, now), 7000);
});

test('parseByteRange parses open, bounded, and suffix HTTP ranges safely', () => {
  assert.deepEqual(parseByteRange('bytes=0-99', 500), { start: 0, end: 99 });
  assert.deepEqual(parseByteRange('bytes=100-', 500), { start: 100, end: 499 });
  assert.deepEqual(parseByteRange('bytes=-50', 500), { start: 450, end: 499 });
  assert.deepEqual(parseByteRange('bytes=400-9999', 500), { start: 400, end: 499 });
  assert.equal(parseByteRange('bytes=600-700', 500), null);
  assert.equal(parseByteRange('bytes=200-100', 500), null);
  assert.equal(parseByteRange('invalid', 500), null);
});

test('computeBackoffDelayMs applies exponential growth, jitter, and respects Retry-After', () => {
  const d0 = computeBackoffDelayMs(0, { baseDelayMs: 500, jitterFactor: 0, rng: () => 0.5 });
  const d1 = computeBackoffDelayMs(1, { baseDelayMs: 500, jitterFactor: 0, rng: () => 0.5 });
  const d2 = computeBackoffDelayMs(2, { baseDelayMs: 500, jitterFactor: 0, rng: () => 0.5 });
  assert.equal(d0, 500);
  assert.equal(d1, 1000);
  assert.equal(d2, 2000);

  const honored = computeBackoffDelayMs(0, {
    baseDelayMs: 500,
    maxDelayMs: 15_000,
    retryAfterMs: 4200,
    jitterFactor: 0,
  });
  assert.equal(honored, 4200);
});

test('status and rate-limit detection handles 429, 503, and Rate Exceeded messages', () => {
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(503), true);
  assert.equal(isRetryableStatus(404), false);
  assert.equal(isRateLimitStatusOrText(429), true);
  assert.equal(isRateLimitStatusOrText(500, 'Rate Exceeded by gateway'), true);
  assert.equal(isRateLimitStatusOrText(500, 'RESOURCE_EXHAUSTED: quota'), true);
  assert.equal(isRateLimitStatusOrText(400, 'Invalid input'), false);
});

test('TtlLruCache enforces TTL expiration and LRU eviction order', () => {
  let now = 10_000;
  const cache = new TtlLruCache<string>({ maxEntries: 2, defaultTtlMs: 1000, now: () => now });

  cache.set('a', '1');
  cache.set('b', '2');
  // Touch 'a' so 'b' becomes LRU
  assert.equal(cache.get('a'), '1');
  cache.set('c', '3');
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), '1');
  assert.equal(cache.get('c'), '3');

  now += 1500;
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.size, 0);
});

test('ConcurrencyLimiter caps simultaneous active tasks', async () => {
  const limiter = new ConcurrencyLimiter(2);
  let active = 0;
  let maxActive = 0;

  const tasks = Array.from({ length: 6 }, (_, i) =>
    limiter.run(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return i;
    })
  );

  const results = await Promise.all(tasks);
  assert.deepEqual(results, [0, 1, 2, 3, 4, 5]);
  assert.equal(maxActive, 2);
});

test('CachedHttpClient coalesces concurrent requests, caches responses, and retries 429 with backoff', async () => {
  let now = 1000;
  const sleeps: number[] = [];
  const storage = createMemoryStorage();
  let callCount = 0;

  const fakeFetch: typeof fetch = async () => {
    callCount++;
    if (callCount <= 2) {
      return new Response('Rate Exceeded', {
        status: 429,
        headers: { 'Retry-After': '1' },
      });
    }
    return new Response(JSON.stringify({ ok: true, count: callCount }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const client = new CachedHttpClient({
    fetchImpl: fakeFetch,
    storage,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    rng: () => 0.5,
    enableCacheApi: false,
  });

  // Two concurrent callers share the exact same underlying retry sequence
  const [res1, res2] = await Promise.all([
    client.fetchJson<{ ok: boolean; count: number }>('/api/radio/stations', {
      storageKey: 'radio_test',
      ttlMs: 60_000,
      maxRetries: 3,
    }),
    client.fetchJson<{ ok: boolean; count: number }>('/api/radio/stations', {
      storageKey: 'radio_test',
      ttlMs: 60_000,
      maxRetries: 3,
    }),
  ]);

  assert.equal(callCount, 3);
  assert.equal(res1.data.ok, true);
  assert.equal(res2.data.count, 3);
  assert.equal(sleeps.length, 2);
  assert.ok(sleeps[0] >= 1000);

  // Subsequent call hits memory cache without calling fetch
  const res3 = await client.fetchJson<{ ok: boolean; count: number }>('/api/radio/stations', {
    storageKey: 'radio_test',
    ttlMs: 60_000,
  });
  assert.equal(res3.fromCache, true);
  assert.equal(res3.cacheLayer, 'memory');
  assert.equal(callCount, 3);

  // New client with empty memory reads from persistent localStorage cache
  const client2 = new CachedHttpClient({
    fetchImpl: fakeFetch,
    storage,
    now: () => now,
    enableCacheApi: false,
  });
  const res4 = await client2.fetchJson<{ ok: boolean; count: number }>('/api/radio/stations', {
    storageKey: 'radio_test',
    ttlMs: 60_000,
  });
  assert.equal(res4.fromCache, true);
  assert.equal(res4.cacheLayer, 'persistent');
  assert.equal(callCount, 3);
});

test('CachedHttpClient falls back to stale persistent cache on 429 and supports SWR', async () => {
  let now = 10_000;
  const storage = createMemoryStorage();
  let mode: 'ok' | '429' = 'ok';
  let fetches = 0;

  const fakeFetch: typeof fetch = async () => {
    fetches++;
    if (mode === '429') {
      return new Response('Rate Exceeded', { status: 429 });
    }
    return new Response(JSON.stringify({ v: fetches }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const client = new CachedHttpClient({
    fetchImpl: fakeFetch,
    storage,
    now: () => now,
    sleep: async () => undefined,
    rng: () => 0.5,
    enableCacheApi: false,
  });

  const initial = await client.fetchJson<{ v: number }>('/api/radio/stations', {
    storageKey: 'caldas_radio_catalog_test',
    ttlMs: 1000,
    staleTtlMs: 60_000,
    maxRetries: 1,
  });
  assert.equal(initial.data.v, 1);

  // Expire primary TTL but remain within stale grace window
  now += 5000;
  mode = '429';
  const fallback = await client.fetchJson<{ v: number }>('/api/radio/stations', {
    storageKey: 'caldas_radio_catalog_test',
    ttlMs: 1000,
    staleTtlMs: 60_000,
    maxRetries: 1,
    allowStaleOnError: true,
  });
  assert.equal(fallback.fromCache, true);
  assert.equal(fallback.stale, true);
  assert.equal(fallback.cacheLayer, 'stale-fallback');
  assert.equal(fallback.data.v, 1);

  // Reset cooldown & check stale-while-revalidate returns immediately
  client.getCoordinator().reset();
  mode = 'ok';
  const prevFetches = fetches;
  const swr = await client.fetchJson<{ v: number }>('/api/radio/stations', {
    storageKey: 'caldas_radio_catalog_test',
    ttlMs: 1000,
    staleTtlMs: 60_000,
    staleWhileRevalidate: true,
  });
  assert.equal(swr.fromCache, true);
  assert.equal(swr.data.v, 1);
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(fetches > prevFetches);
});

test('RateLimitCoordinator pauses new requests and persists cooldown across instances', async () => {
  let now = 5000;
  let sleptMs = 0;
  const storage = createMemoryStorage();
  const coord1 = new RateLimitCoordinator({
    now: () => now,
    storage,
    storageKey: 'caldas_rl_cooldown_test',
    sleep: async (ms) => {
      sleptMs += ms;
      now += ms;
    },
  });
  coord1.notifyRateLimit(1500);
  assert.equal(coord1.getRemainingCooldownMs(), 1500);

  // Simulate full browser reload with a brand new coordinator instance
  const coord2 = new RateLimitCoordinator({
    now: () => now,
    storage,
    storageKey: 'caldas_rl_cooldown_test',
    sleep: async (ms) => {
      sleptMs += ms;
      now += ms;
    },
  });
  assert.equal(coord2.getRemainingCooldownMs(), 1500);
  await coord2.waitIfCoolingDown();
  assert.equal(sleptMs, 1500);
  assert.equal(coord2.getRemainingCooldownMs(), 0);
});

test('CachedHttpClient recovers from localStorage QuotaExceededError by pruning expired entries', async () => {
  let now = 50_000;
  // Seed expired entry first, then throw QuotaExceededError on write #2
  const storage = createMemoryStorage({ failSetOnceAt: 2 });
  storage.setItem(
    'caldas_doc_analysis_expired',
    JSON.stringify({ value: { old: true }, expiresAtMs: 1000, staleUntilMs: 2000 })
  );

  const client = new CachedHttpClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ saved: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    storage,
    now: () => now,
    enableCacheApi: false,
  });

  await client.fetchJson<{ saved: boolean }>('/api/example', {
    storageKey: 'caldas_cache_new',
    ttlMs: 60_000,
  });
  assert.equal(storage.getItem('caldas_doc_analysis_expired'), null);
  assert.ok(storage.getItem('caldas_cache_new'));
});

test('withServerRetry retries transient 429 Gemini errors with shared coordinator cooldown', async () => {
  let now = 1000;
  let attempts = 0;
  const delays: number[] = [];
  const coordinator = new RateLimitCoordinator({
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  });

  const value = await withServerRetry(
    async () => {
      attempts++;
      if (attempts < 3) {
        const err = new Error('429 RESOURCE_EXHAUSTED: Rate Exceeded, retry in 1.2s');
        (err as Error & { status?: number }).status = 429;
        throw err;
      }
      return 'analyzed-ok';
    },
    {
      maxRetries: 3,
      baseDelayMs: 500,
      coordinator,
      now: () => now,
      sleep: async (ms) => {
        delays.push(ms);
        now += ms;
      },
      rng: () => 0.5,
    }
  );
  assert.equal(value, 'analyzed-ok');
  assert.equal(attempts, 3);
  assert.equal(delays.length, 2);
  assert.ok(delays[0] >= 1200);
  assert.equal(extractErrorRetryDelayMs(new Error('retry in 2s')), 2000);
  assert.equal(computeSha256('caldas').length, 64);
});

test('DiskTtlCache persists cached entries across instances and respects TTL', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caldas-disk-cache-'));
  try {
    let now = 100_000;
    const cacheFile = path.join(tmpDir, 'docs.json');
    const c1 = new DiskTtlCache<{ title: string }>({
      filePath: cacheFile,
      maxEntries: 2,
      defaultTtlMs: 10_000,
      now: () => now,
    });
    c1.set('k1', { title: 'Informe' });

    const c2 = new DiskTtlCache<{ title: string }>({
      filePath: cacheFile,
      maxEntries: 2,
      defaultTtlMs: 10_000,
      now: () => now,
    });
    assert.deepEqual(c2.get('k1'), { title: 'Informe' });

    now += 20_000;
    assert.equal(c2.get('k1'), undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isDistBundleStale ignores test files inside src', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caldas-stale-'));
  try {
    const srcDir = path.join(tmpDir, 'src');
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(distDir, { recursive: true });

    const appFile = path.join(srcDir, 'App.tsx');
    const distIndex = path.join(distDir, 'index.html');
    fs.writeFileSync(appFile, 'export const a = 1;');
    const older = new Date(Date.now() - 10_000);
    const newer = new Date(Date.now() - 5_000);
    fs.utimesSync(appFile, older, older);
    fs.utimesSync(srcDir, older, older);
    fs.writeFileSync(distIndex, '<html></html>');
    fs.utimesSync(distIndex, newer, newer);

    // Adding a newer test file should NOT mark dist stale
    const testFile = path.join(srcDir, 'App.test.ts');
    fs.writeFileSync(testFile, 'import test from "node:test";');
    fs.utimesSync(srcDir, older, older);
    assert.equal(isDistBundleStale(tmpDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CachedHttpClient skips SWR background revalidation while rate-limit cooldown is active', async () => {
  let now = 10_000;
  const storage = createMemoryStorage();
  let fetches = 0;

  const client = new CachedHttpClient({
    fetchImpl: async () => {
      fetches++;
      return new Response(JSON.stringify({ ok: true, n: fetches }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    storage,
    now: () => now,
    enableCacheApi: false,
  });

  await client.fetchJson<{ ok: boolean }>('/api/radio/stations', {
    storageKey: 'caldas_radio_catalog_swr_cd',
    ttlMs: 1000,
    staleTtlMs: 60_000,
  });
  assert.equal(fetches, 1);

  // Expire primary TTL and activate a 429 cooldown window
  now += 5000;
  client.getCoordinator().notifyRateLimit(15_000);

  const res = await client.fetchJson<{ ok: boolean; n: number }>('/api/radio/stations', {
    storageKey: 'caldas_radio_catalog_swr_cd',
    ttlMs: 1000,
    staleTtlMs: 60_000,
    staleWhileRevalidate: true,
  });
  assert.equal(res.fromCache, true);
  assert.equal(res.data.n, 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetches, 1);
});

test('public/sw.js stays synced with MEDIA_CACHE_NAME and never retries 429 or refetches on install', () => {
  const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
  const swCode = fs.readFileSync(swPath, 'utf-8');
  const match = swCode.match(/const\s+CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(match, 'CACHE_VERSION must be declared in public/sw.js');
  assert.equal(MEDIA_CACHE_NAME, `caldas-media-${match[1]}`);
  assert.ok(swCode.includes('if (response.status === 429)'), 'SW must short-circuit HTTP 429');
  assert.ok(!swCode.includes("response.status === 429 || response.status === 503"), 'SW must not retry HTTP 429');
  const installMatch = swCode.match(/addEventListener\('install'[\s\S]*?\}\);/);
  assert.ok(installMatch, 'SW install handler missing');
  assert.ok(!installMatch[0].includes('fetchWithBackoff'), 'SW install must not re-download assets');
});

