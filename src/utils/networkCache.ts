export interface RetryDelayOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterFactor?: number;
  retryAfterMs?: number | null;
  rng?: () => number;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  readonly length?: number;
  key?: (index: number) => string | null;
}

export interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
  staleUntilMs?: number;
}

export interface RetryEvent {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  status: number | null;
  reason: string;
}

export interface FetchJsonOptions {
  ttlMs?: number;
  staleTtlMs?: number;
  storageKey?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  forceRefresh?: boolean;
  useLimiter?: boolean;
  allowStaleOnError?: boolean;
  staleWhileRevalidate?: boolean;
  onRetry?: (event: RetryEvent) => void;
}

export interface FetchBlobOptions {
  ttlMs?: number;
  cacheApiName?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  useLimiter?: boolean;
  onRetry?: (event: RetryEvent) => void;
}

export interface PostJsonOptions {
  cacheKey?: string;
  ttlMs?: number;
  staleTtlMs?: number;
  storageKeyPrefix?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  forceRefresh?: boolean;
  useLimiter?: boolean;
  allowStaleOnError?: boolean;
  onRetry?: (event: RetryEvent) => void;
}

export interface CachedResult<T> {
  data: T;
  fromCache: boolean;
  cacheLayer: 'memory' | 'persistent' | 'stale-fallback' | 'network';
  attempts: number;
  stale?: boolean;
}

export interface ByteRange {
  start: number;
  end: number;
}

const DEFAULT_BASE_DELAY_MS = 450;
const DEFAULT_MAX_DELAY_MS = 20_000;
const DEFAULT_RETRY_AFTER_CAP_MS = 60_000;
const DEFAULT_STALE_GRACE_MS = 7 * 24 * 60 * 60_000;
const DEFAULT_COOLDOWN_STORAGE_KEY = 'caldas_rl_cooldown_v1';
const CACHE_KEY_PREFIXES = ['caldas_radio_catalog_', 'caldas_doc_analysis_', 'caldas_cache_'];
export const MEDIA_CACHE_NAME = 'caldas-media-v5';

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

export function isRateLimitStatusOrText(status: number | null | undefined, text?: string): boolean {
  if (status === 429) return true;
  if (!text) return false;
  return /429|rate\s*(limit|exceeded)|too\s*many\s*requests|resource_exhausted|quota\s*exceeded/i.test(
    text
  );
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs = Date.now(),
  maxCapMs = DEFAULT_RETRY_AFTER_CAP_MS
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(maxCapMs, Math.round(seconds * 1000));
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const delta = parsedDateMs - nowMs;
    if (delta <= 0) return 0;
    return Math.min(maxCapMs, Math.round(delta));
  }

  return null;
}

export function parseByteRange(rangeHeader: string | null | undefined, totalLength: number): ByteRange | null {
  if (!rangeHeader || !Number.isFinite(totalLength) || totalLength <= 0) return null;
  const match = /^\s*bytes=(\d*)-(\d*)\s*$/i.exec(rangeHeader);
  if (!match) return null;

  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart && !rawEnd) return null;

  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    const start = Math.max(0, totalLength - suffixLength);
    return { start, end: totalLength - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isFinite(start) || start < 0 || start >= totalLength) return null;

  if (!rawEnd) {
    return { start, end: totalLength - 1 };
  }

  const end = Number(rawEnd);
  if (!Number.isFinite(end) || end < start) return null;
  return { start, end: Math.min(totalLength - 1, end) };
}

export function computeBackoffDelayMs(attempt: number, options: RetryDelayOptions = {}): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS);
  const jitterFactor = Math.max(0, Math.min(0.5, options.jitterFactor ?? 0.25));
  const rng = options.rng ?? Math.random;

  const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, safeAttempt));
  const jitterSpan = expDelay * jitterFactor;
  const randomOffset = (Math.max(0, Math.min(1, rng())) * 2 - 1) * jitterSpan;
  const jittered = Math.max(50, Math.round(expDelay + randomOffset));

  const retryAfter =
    typeof options.retryAfterMs === 'number' && Number.isFinite(options.retryAfterMs)
      ? Math.max(0, options.retryAfterMs)
      : 0;

  return Math.min(maxDelayMs, Math.max(jittered, retryAfter));
}

export class TtlLruCache<T> {
  private entries = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly now: () => number;

  constructor(options: { maxEntries?: number; defaultTtlMs?: number; now?: () => number } = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 100);
    this.defaultTtlMs = Math.max(100, options.defaultTtlMs ?? 5 * 60_000);
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    this.pruneExpired();
    return this.entries.size;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAtMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh recency for LRU
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  getWithStale(key: string): { value: T; isStale: boolean } | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    const now = this.now();
    const hardLimit = entry.staleUntilMs ?? entry.expiresAtMs;
    if (now >= hardLimit) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { value: entry.value, isStale: now >= entry.expiresAtMs };
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  set(key: string, value: T, ttlMs?: number, staleTtlMs = 0): void {
    const effectiveTtl = Math.max(1, ttlMs ?? this.defaultTtlMs);
    const effectiveStale = Math.max(0, staleTtlMs);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      this.pruneExpired();
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) break;
        this.entries.delete(oldestKey);
      }
    }
    const now = this.now();
    this.entries.set(key, {
      value,
      expiresAtMs: now + effectiveTtl,
      staleUntilMs: now + effectiveTtl + effectiveStale,
    });
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  pruneExpired(): number {
    const now = this.now();
    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      const hardLimit = entry.staleUntilMs ?? entry.expiresAtMs;
      if (now >= hardLimit) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }
}

export class ConcurrencyLimiter {
  private readonly maxConcurrent: number;
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
  }

  get activeCount(): number {
    return this.active;
  }

  get queuedCount(): number {
    return this.queue.length;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

export interface RateLimitCoordinatorOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  storage?: StorageLike | null;
  storageKey?: string;
}

export class RateLimitCoordinator {
  private cooldownUntilMs = 0;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly storage: StorageLike | null;
  private readonly storageKey: string | null;

  constructor(options: RateLimitCoordinatorOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.storage = options.storage ?? null;
    this.storageKey = options.storageKey ?? null;
    this.hydrateFromStorage();
  }

  private hydrateFromStorage(): void {
    if (!this.storage || !this.storageKey) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = Number(raw);
      const now = this.now();
      if (!Number.isFinite(parsed) || parsed <= now) {
        this.storage.removeItem(this.storageKey);
        return;
      }
      // Clamp restored cooldown so a tampered/stale clock can never lock out requests indefinitely
      this.cooldownUntilMs = Math.min(parsed, now + DEFAULT_RETRY_AFTER_CAP_MS);
    } catch {
      // Ignore storage access errors
    }
  }

  private persistToStorage(): void {
    if (!this.storage || !this.storageKey) return;
    try {
      if (this.cooldownUntilMs > this.now()) {
        this.storage.setItem(this.storageKey, String(this.cooldownUntilMs));
      } else {
        this.storage.removeItem(this.storageKey);
      }
    } catch {
      // Ignore storage quota/restriction errors
    }
  }

  notifyRateLimit(delayMs: number): void {
    const safeDelay = Math.max(0, Math.min(DEFAULT_RETRY_AFTER_CAP_MS, Math.round(delayMs)));
    if (safeDelay <= 0) return;
    const target = this.now() + safeDelay;
    if (target > this.cooldownUntilMs) {
      this.cooldownUntilMs = target;
      this.persistToStorage();
    }
  }

  getRemainingCooldownMs(): number {
    this.hydrateFromStorage();
    const remaining = Math.max(0, this.cooldownUntilMs - this.now());
    if (remaining === 0 && this.cooldownUntilMs > 0) {
      this.cooldownUntilMs = 0;
      this.persistToStorage();
    }
    return remaining;
  }

  async waitIfCoolingDown(): Promise<void> {
    const waitMs = this.getRemainingCooldownMs();
    if (waitMs > 0) {
      await this.sleep(waitMs);
    }
  }

  reset(): void {
    this.cooldownUntilMs = 0;
    this.persistToStorage();
  }
}

export class HttpStatusError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  readonly bodyError?: string;

  constructor(message: string, status: number, retryAfterMs: number | null = null, bodyError?: string) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.bodyError = bodyError;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSafeLocalStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return null;
}

export function pruneExpiredPersistentEntries(storage: StorageLike | null, nowMs = Date.now()): number {
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return 0;
  }
  const keysToInspect: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && CACHE_KEY_PREFIXES.some((prefix) => k.startsWith(prefix))) {
      keysToInspect.push(k);
    }
  }

  let removed = 0;
  const survivors: Array<{ key: string; expiresAtMs: number }> = [];
  for (const key of keysToInspect) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as CacheEntry<unknown>;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.expiresAtMs !== 'number') {
        storage.removeItem(key);
        removed++;
        continue;
      }
      const hardLimit = typeof parsed.staleUntilMs === 'number' ? parsed.staleUntilMs : parsed.expiresAtMs;
      if (nowMs >= hardLimit) {
        storage.removeItem(key);
        removed++;
      } else {
        survivors.push({ key, expiresAtMs: parsed.expiresAtMs });
      }
    } catch {
      try {
        storage.removeItem(key);
        removed++;
      } catch {
        // ignore
      }
    }
  }

  // If nothing had expired hard limit yet, evict the oldest doc-analysis cache entry to free space
  if (removed === 0 && survivors.length > 0) {
    survivors.sort((a, b) => a.expiresAtMs - b.expiresAtMs);
    const victim = survivors.find((s) => s.key.startsWith('caldas_doc_analysis_')) ?? survivors[0];
    if (victim) {
      try {
        storage.removeItem(victim.key);
        removed++;
      } catch {
        // ignore
      }
    }
  }
  return removed;
}

function readPersistentEntry<T>(
  storage: StorageLike | null,
  key: string,
  nowMs: number,
  allowStale: boolean
): { value: T; isStale: boolean } | undefined {
  if (!storage || !key) return undefined;
  try {
    const raw = storage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.expiresAtMs !== 'number') {
      storage.removeItem(key);
      return undefined;
    }
    const hardLimit = typeof parsed.staleUntilMs === 'number' ? parsed.staleUntilMs : parsed.expiresAtMs;
    if (nowMs < parsed.expiresAtMs) {
      return { value: parsed.value, isStale: false };
    }
    if (allowStale && nowMs < hardLimit) {
      return { value: parsed.value, isStale: true };
    }
    if (nowMs >= hardLimit) {
      storage.removeItem(key);
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function writePersistentJson<T>(
  storage: StorageLike | null,
  key: string,
  value: T,
  ttlMs: number,
  staleTtlMs: number,
  nowMs: number
): void {
  if (!storage || !key) return;
  const entry: CacheEntry<T> = {
    value,
    expiresAtMs: nowMs + ttlMs,
    staleUntilMs: nowMs + ttlMs + Math.max(0, staleTtlMs),
  };
  const serialized = JSON.stringify(entry);
  try {
    storage.setItem(key, serialized);
  } catch {
    // Attempt automatic recovery from QuotaExceededError by pruning expired/oldest cache entries
    const pruned = pruneExpiredPersistentEntries(storage, nowMs);
    if (pruned > 0) {
      try {
        storage.setItem(key, serialized);
      } catch {
        // Still over quota or restricted mode; ignore safely
      }
    }
  }
}

async function readCacheApiBlob(cacheName: string, url: string): Promise<Blob | undefined> {
  try {
    if (typeof caches === 'undefined') return undefined;
    const cache = await caches.open(cacheName);
    const match = await cache.match(url);
    if (!match || !match.ok) return undefined;
    const blob = await match.blob();
    return blob.size > 0 ? blob : undefined;
  } catch {
    return undefined;
  }
}

async function writeCacheApiBlob(
  cacheName: string,
  url: string,
  response: Response
): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(cacheName);
    await cache.put(url, response);
  } catch {
    // Ignore CacheStorage quota or opaque errors
  }
}

export interface CachedHttpClientOptions {
  fetchImpl?: typeof fetch;
  storage?: StorageLike | null;
  limiter?: ConcurrencyLimiter;
  coordinator?: RateLimitCoordinator;
  cooldownStorageKey?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  rng?: () => number;
  enableCacheApi?: boolean;
}

export class CachedHttpClient {
  private readonly fetchImpl: typeof fetch | null;
  private readonly storage: StorageLike | null;
  private readonly limiter: ConcurrencyLimiter;
  private readonly coordinator: RateLimitCoordinator;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly rng: () => number;
  private readonly enableCacheApi: boolean;

  private readonly jsonCache: TtlLruCache<unknown>;
  private readonly blobCache: TtlLruCache<Blob>;
  private readonly inFlightJson = new Map<string, Promise<CachedResult<unknown>>>();
  private readonly inFlightBlobs = new Map<string, Promise<CachedResult<Blob>>>();

  constructor(options: CachedHttpClientOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.rng = options.rng ?? Math.random;
    this.fetchImpl =
      options.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.storage = options.storage !== undefined ? options.storage : getSafeLocalStorage();
    this.limiter = options.limiter ?? new ConcurrencyLimiter(2);
    this.coordinator =
      options.coordinator ??
      new RateLimitCoordinator({
        now: this.now,
        sleep: this.sleep,
        storage: this.storage,
        storageKey: options.cooldownStorageKey ?? DEFAULT_COOLDOWN_STORAGE_KEY,
      });
    this.enableCacheApi = options.enableCacheApi ?? true;

    this.jsonCache = new TtlLruCache<unknown>({
      maxEntries: 80,
      defaultTtlMs: 5 * 60_000,
      now: this.now,
    });
    this.blobCache = new TtlLruCache<Blob>({
      maxEntries: 64,
      defaultTtlMs: 30 * 60_000,
      now: this.now,
    });
  }

  getCoordinator(): RateLimitCoordinator {
    return this.coordinator;
  }

  clearMemoryCaches(): void {
    this.jsonCache.clear();
    this.blobCache.clear();
  }

  async getCachedBlobOnly(url: string, cacheApiName = MEDIA_CACHE_NAME): Promise<Blob | undefined> {
    const mem = this.blobCache.get(url);
    if (mem) return mem;
    if (this.enableCacheApi) {
      const disk = await readCacheApiBlob(cacheApiName, url);
      if (disk) {
        this.blobCache.set(url, disk, 30 * 60_000);
        return disk;
      }
    }
    return undefined;
  }

  async fetchJson<T>(url: string, options: FetchJsonOptions = {}): Promise<CachedResult<T>> {
    const ttlMs = options.ttlMs ?? 5 * 60_000;
    const staleTtlMs = options.staleTtlMs ?? DEFAULT_STALE_GRACE_MS;
    const allowStaleOnError = options.allowStaleOnError ?? true;
    const cacheKey = `GET:${url}`;
    const nowMs = this.now();

    let staleCandidate: T | undefined;

    if (!options.forceRefresh) {
      const memEntry = this.jsonCache.getWithStale(cacheKey) as { value: T; isStale: boolean } | undefined;
      if (memEntry) {
        if (!memEntry.isStale) {
          return { data: memEntry.value, fromCache: true, cacheLayer: 'memory', attempts: 0 };
        }
        staleCandidate = memEntry.value;
      }

      if (options.storageKey) {
        const persisted = readPersistentEntry<T>(
          this.storage,
          options.storageKey,
          nowMs,
          allowStaleOnError || Boolean(options.staleWhileRevalidate)
        );
        if (persisted) {
          if (!persisted.isStale) {
            this.jsonCache.set(cacheKey, persisted.value, ttlMs, staleTtlMs);
            return { data: persisted.value, fromCache: true, cacheLayer: 'persistent', attempts: 0 };
          }
          if (staleCandidate === undefined) {
            staleCandidate = persisted.value;
          }
        }
      }
    }

    // Stale-while-revalidate: serve immediately and refresh quietly in background (unless cooling down from 429)
    if (options.staleWhileRevalidate && staleCandidate !== undefined && !options.forceRefresh) {
      if (this.coordinator.getRemainingCooldownMs() <= 0) {
        void this.revalidateJsonInBackground<T>(url, cacheKey, ttlMs, staleTtlMs, options).catch(
          () => undefined
        );
      }
      return {
        data: staleCandidate,
        fromCache: true,
        cacheLayer: 'stale-fallback',
        attempts: 0,
        stale: true,
      };
    }

    try {
      return await this.revalidateJsonInBackground<T>(url, cacheKey, ttlMs, staleTtlMs, options);
    } catch (err) {
      if (allowStaleOnError && staleCandidate !== undefined) {
        return {
          data: staleCandidate,
          fromCache: true,
          cacheLayer: 'stale-fallback',
          attempts: 1,
          stale: true,
        };
      }
      throw err;
    }
  }

  private async revalidateJsonInBackground<T>(
    url: string,
    cacheKey: string,
    ttlMs: number,
    staleTtlMs: number,
    options: FetchJsonOptions
  ): Promise<CachedResult<T>> {
    const inflightKey = options.forceRefresh ? `${cacheKey}:force` : cacheKey;
    const existing = this.inFlightJson.get(inflightKey);
    if (existing) {
      return (await existing) as CachedResult<T>;
    }

    const runPromise = (async (): Promise<CachedResult<T>> => {
      const runFetch = async () =>
        this.executeWithRetry(
          async () => {
            if (!this.fetchImpl) {
              throw new Error('fetch no está disponible en este entorno.');
            }
            const res = await this.fetchImpl(url, { method: 'GET' });
            if (!res.ok) {
              const retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'), this.now());
              const text = await res.text().catch(() => '');
              throw new HttpStatusError(
                text || `Error HTTP ${res.status}`,
                res.status,
                retryAfterMs,
                text
              );
            }
            return (await res.json()) as T;
          },
          {
            maxRetries: options.maxRetries ?? 3,
            baseDelayMs: options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS,
            maxDelayMs: options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
            onRetry: options.onRetry,
          }
        );

      const { value, attempts } = options.useLimiter
        ? await this.limiter.run(runFetch)
        : await runFetch();

      this.jsonCache.set(cacheKey, value, ttlMs, staleTtlMs);
      if (options.storageKey) {
        writePersistentJson(this.storage, options.storageKey, value, ttlMs, staleTtlMs, this.now());
      }
      return { data: value, fromCache: false, cacheLayer: 'network', attempts };
    })();

    this.inFlightJson.set(inflightKey, runPromise as Promise<CachedResult<unknown>>);
    try {
      return await runPromise;
    } finally {
      this.inFlightJson.delete(inflightKey);
    }
  }

  async fetchBlob(url: string, options: FetchBlobOptions = {}): Promise<CachedResult<Blob>> {
    const ttlMs = options.ttlMs ?? 30 * 60_000;
    const cacheApiName = options.cacheApiName ?? MEDIA_CACHE_NAME;

    const mem = this.blobCache.get(url);
    if (mem) {
      return { data: mem, fromCache: true, cacheLayer: 'memory', attempts: 0 };
    }

    const existing = this.inFlightBlobs.get(url);
    if (existing) {
      return await existing;
    }

    const runPromise = (async (): Promise<CachedResult<Blob>> => {
      if (this.enableCacheApi) {
        const cachedBlob = await readCacheApiBlob(cacheApiName, url);
        if (cachedBlob) {
          this.blobCache.set(url, cachedBlob, ttlMs);
          return { data: cachedBlob, fromCache: true, cacheLayer: 'persistent', attempts: 0 };
        }
      }

      const execute = async () =>
        this.executeWithRetry(
          async () => {
            if (!this.fetchImpl) {
              throw new Error('fetch no está disponible en este entorno.');
            }
            const res = await this.fetchImpl(url, { method: 'GET' });
            if (!res.ok) {
              const retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'), this.now());
              const text = await res.text().catch(() => '');
              throw new HttpStatusError(
                text || `Error HTTP ${res.status}`,
                res.status,
                retryAfterMs,
                text
              );
            }
            const cloneForCache = this.enableCacheApi ? res.clone() : null;
            const blob = await res.blob();
            if (blob.size === 0) {
              throw new Error('Respuesta multimedia vacía.');
            }
            if (cloneForCache) {
              void writeCacheApiBlob(cacheApiName, url, cloneForCache);
            }
            return blob;
          },
          {
            maxRetries: options.maxRetries ?? 3,
            baseDelayMs: options.baseDelayMs ?? 600,
            maxDelayMs: options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
            onRetry: options.onRetry,
          }
        );

      const useLimiter = options.useLimiter ?? true;
      const { value, attempts } = useLimiter ? await this.limiter.run(execute) : await execute();
      this.blobCache.set(url, value, ttlMs);
      return { data: value, fromCache: false, cacheLayer: 'network', attempts };
    })();

    this.inFlightBlobs.set(url, runPromise);
    try {
      return await runPromise;
    } finally {
      this.inFlightBlobs.delete(url);
    }
  }

  async postJsonWithRetry<TReq, TRes>(
    url: string,
    body: TReq,
    options: PostJsonOptions = {}
  ): Promise<CachedResult<TRes>> {
    const ttlMs = options.ttlMs ?? 30 * 60_000;
    const staleTtlMs = options.staleTtlMs ?? DEFAULT_STALE_GRACE_MS;
    const allowStaleOnError = options.allowStaleOnError ?? true;
    const memKey = options.cacheKey ? `POST:${url}:${options.cacheKey}` : null;
    const storageKey =
      options.cacheKey && options.storageKeyPrefix
        ? `${options.storageKeyPrefix}:${options.cacheKey}`
        : null;

    let staleCandidate: TRes | undefined;

    if (memKey && !options.forceRefresh) {
      const memEntry = this.jsonCache.getWithStale(memKey) as { value: TRes; isStale: boolean } | undefined;
      if (memEntry) {
        if (!memEntry.isStale) {
          return { data: memEntry.value, fromCache: true, cacheLayer: 'memory', attempts: 0 };
        }
        staleCandidate = memEntry.value;
      }
      if (storageKey) {
        const persisted = readPersistentEntry<TRes>(this.storage, storageKey, this.now(), allowStaleOnError);
        if (persisted) {
          if (!persisted.isStale) {
            this.jsonCache.set(memKey, persisted.value, ttlMs, staleTtlMs);
            return { data: persisted.value, fromCache: true, cacheLayer: 'persistent', attempts: 0 };
          }
          if (staleCandidate === undefined) {
            staleCandidate = persisted.value;
          }
        }
      }
    }

    if (memKey) {
      const existing = this.inFlightJson.get(memKey);
      if (existing) {
        return (await existing) as CachedResult<TRes>;
      }
    }

    const runPromise = (async (): Promise<CachedResult<TRes>> => {
      const runPost = async () =>
        this.executeWithRetry(
          async () => {
            if (!this.fetchImpl) {
              throw new Error('fetch no está disponible en este entorno.');
            }
            const res = await this.fetchImpl(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            });
            let parsedBody: (Partial<TRes> & { error?: string }) | null = null;
            const rawText = await res.text().catch(() => '');
            if (rawText) {
              try {
                parsedBody = JSON.parse(rawText) as Partial<TRes> & { error?: string };
              } catch {
                parsedBody = null;
              }
            }
            if (!res.ok) {
              const retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'), this.now());
              const msg = parsedBody?.error || rawText || `Error HTTP ${res.status}`;
              throw new HttpStatusError(msg, res.status, retryAfterMs, msg);
            }
            return (parsedBody ?? {}) as TRes;
          },
          {
            maxRetries: options.maxRetries ?? 3,
            baseDelayMs: options.baseDelayMs ?? 900,
            maxDelayMs: options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
            onRetry: options.onRetry,
          }
        );

      const useLimiter = options.useLimiter ?? true;
      const { value, attempts } = useLimiter ? await this.limiter.run(runPost) : await runPost();

      if (memKey) {
        this.jsonCache.set(memKey, value, ttlMs, staleTtlMs);
      }
      if (storageKey) {
        writePersistentJson(this.storage, storageKey, value, ttlMs, staleTtlMs, this.now());
      }
      return { data: value, fromCache: false, cacheLayer: 'network', attempts };
    })();

    if (memKey) {
      this.inFlightJson.set(memKey, runPromise as Promise<CachedResult<unknown>>);
    }
    try {
      return await runPromise;
    } catch (err) {
      if (allowStaleOnError && staleCandidate !== undefined) {
        return {
          data: staleCandidate,
          fromCache: true,
          cacheLayer: 'stale-fallback',
          attempts: 1,
          stale: true,
        };
      }
      throw err;
    } finally {
      if (memKey) {
        this.inFlightJson.delete(memKey);
      }
    }
  }

  private async executeWithRetry<T>(
    fn: () => Promise<T>,
    opts: {
      maxRetries: number;
      baseDelayMs: number;
      maxDelayMs: number;
      onRetry?: (event: RetryEvent) => void;
    }
  ): Promise<{ value: T; attempts: number }> {
    const maxRetries = Math.max(0, Math.floor(opts.maxRetries));
    let attempt = 0;

    while (true) {
      await this.coordinator.waitIfCoolingDown();
      attempt++;
      try {
        const value = await fn();
        return { value, attempts: attempt };
      } catch (err) {
        const status = err instanceof HttpStatusError ? err.status : null;
        const message = err instanceof Error ? err.message : String(err);
        const retryAfterMs = err instanceof HttpStatusError ? err.retryAfterMs : null;
        const rateLimited = isRateLimitStatusOrText(status, message);
        const retryable =
          status !== null
            ? isRetryableStatus(status) || rateLimited
            : !(err instanceof SyntaxError);

        if (!retryable || attempt > maxRetries) {
          throw err;
        }

        const delayMs = computeBackoffDelayMs(attempt - 1, {
          baseDelayMs: rateLimited ? Math.max(opts.baseDelayMs, 1000) : opts.baseDelayMs,
          maxDelayMs: opts.maxDelayMs,
          retryAfterMs,
          rng: this.rng,
        });

        if (rateLimited) {
          this.coordinator.notifyRateLimit(delayMs);
        }

        opts.onRetry?.({
          attempt,
          maxRetries,
          delayMs,
          status,
          reason: rateLimited ? 'Rate Exceeded' : message,
        });

        await this.sleep(delayMs);
      }
    }
  }
}

export const httpClient = new CachedHttpClient();
