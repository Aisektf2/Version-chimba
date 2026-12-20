import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  RateLimitCoordinator,
  TtlLruCache,
  computeBackoffDelayMs,
  isRateLimitStatusOrText,
  isRetryableStatus,
  parseRetryAfterMs,
} from './networkCache.ts';

export function computeSha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function extractErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as Record<string, unknown>;
  if (typeof anyErr.status === 'number') return anyErr.status;
  if (typeof anyErr.code === 'number') return anyErr.code;
  if (typeof anyErr.statusCode === 'number') return anyErr.statusCode;
  if (anyErr.cause && typeof anyErr.cause === 'object') {
    return extractErrorStatus(anyErr.cause);
  }
  return null;
}

export function extractErrorRetryDelayMs(err: unknown, nowMs = Date.now()): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as Record<string, unknown>;
  const headers = anyErr.headers as { get?: (k: string) => string | null } | Record<string, unknown> | undefined;
  if (headers) {
    const raw =
      typeof (headers as { get?: (k: string) => string | null }).get === 'function'
        ? (headers as { get: (k: string) => string | null }).get('retry-after')
        : (headers as Record<string, unknown>)['retry-after'];
    if (typeof raw === 'string') {
      const parsed = parseRetryAfterMs(raw, nowMs);
      if (parsed !== null) return parsed;
    }
  }
  const message = err instanceof Error ? err.message : String(err);
  const match = message.match(/retry(?:\s+in|\s+after)?\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds)?/i);
  if (match) {
    const val = Number(match[1]);
    if (Number.isFinite(val) && val > 0) {
      const unit = (match[2] ?? 's').toLowerCase();
      return unit === 'ms' ? Math.round(val) : Math.round(val * 1000);
    }
  }
  return null;
}

export interface ServerRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  coordinator?: RateLimitCoordinator;
  sleep?: (ms: number) => Promise<void>;
  rng?: () => number;
  now?: () => number;
  onRetry?: (info: { attempt: number; delayMs: number; status: number | null; message: string }) => void;
}

export const defaultServerRateLimitCoordinator = new RateLimitCoordinator();

export async function withServerRetry<T>(
  fn: () => Promise<T>,
  options: ServerRetryOptions = {}
): Promise<T> {
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 3));
  const baseDelayMs = Math.max(100, options.baseDelayMs ?? 1000);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 20_000);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = options.now ?? (() => Date.now());
  const coordinator = options.coordinator ?? null;

  let attempt = 0;
  while (true) {
    if (coordinator) {
      await coordinator.waitIfCoolingDown();
    }
    attempt++;
    try {
      return await fn();
    } catch (err) {
      const status = extractErrorStatus(err);
      const message = err instanceof Error ? err.message : String(err);
      const rateLimited = isRateLimitStatusOrText(status, message);
      const retryable =
        rateLimited ||
        (status !== null && isRetryableStatus(status)) ||
        /ECONNRESET|ETIMEDOUT|fetch failed/i.test(message);

      if (!retryable || attempt > maxRetries) {
        throw err;
      }

      const retryAfterMs = extractErrorRetryDelayMs(err, now());
      const delayMs = computeBackoffDelayMs(attempt - 1, {
        baseDelayMs: rateLimited ? Math.max(baseDelayMs, 1200) : baseDelayMs,
        maxDelayMs,
        retryAfterMs,
        rng: options.rng,
      });
      if (rateLimited && coordinator) {
        coordinator.notifyRateLimit(delayMs);
      }
      options.onRetry?.({ attempt, delayMs, status, message });
      await sleep(delayMs);
    }
  }
}

interface DiskCacheRecord<T> {
  value: T;
  expiresAtMs: number;
}

export class DiskTtlCache<T> {
  private readonly filePath: string;
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly now: () => number;
  private readonly mem: TtlLruCache<T>;
  private readonly records = new Map<string, DiskCacheRecord<T>>();
  private loaded = false;

  constructor(options: {
    filePath: string;
    maxEntries?: number;
    defaultTtlMs?: number;
    now?: () => number;
  }) {
    this.filePath = options.filePath;
    this.maxEntries = Math.max(1, options.maxEntries ?? 60);
    this.defaultTtlMs = Math.max(1000, options.defaultTtlMs ?? 7 * 24 * 60 * 60_000);
    this.now = options.now ?? (() => Date.now());
    this.mem = new TtlLruCache<T>({
      maxEntries: this.maxEntries,
      defaultTtlMs: this.defaultTtlMs,
      now: this.now,
    });
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, DiskCacheRecord<T>>;
      if (!parsed || typeof parsed !== 'object') return;
      const now = this.now();
      for (const [key, rec] of Object.entries(parsed)) {
        if (!rec || typeof rec !== 'object' || typeof rec.expiresAtMs !== 'number') continue;
        if (rec.expiresAtMs > now) {
          this.records.set(key, rec);
          this.mem.set(key, rec.value, rec.expiresAtMs - now);
        }
      }
    } catch {
      // Corrupt or unreadable cache file: start clean
    }
  }

  private flushToDisk(): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const now = this.now();
      const obj: Record<string, DiskCacheRecord<T>> = {};
      for (const [key, rec] of this.records.entries()) {
        if (rec.expiresAtMs > now) {
          obj[key] = rec;
        } else {
          this.records.delete(key);
        }
      }
      const tmpPath = `${this.filePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify(obj), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore read-only filesystem or transient disk errors
    }
  }

  get(key: string): T | undefined {
    this.ensureLoaded();
    const cached = this.mem.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const rec = this.records.get(key);
    if (!rec) return undefined;
    if (this.now() >= rec.expiresAtMs) {
      this.records.delete(key);
      return undefined;
    }
    this.mem.set(key, rec.value, rec.expiresAtMs - this.now());
    return rec.value;
  }

  set(key: string, value: T, ttlMs?: number): void {
    this.ensureLoaded();
    const effectiveTtl = Math.max(1000, ttlMs ?? this.defaultTtlMs);
    const expiresAtMs = this.now() + effectiveTtl;
    this.records.delete(key);
    this.records.set(key, { value, expiresAtMs });
    while (this.records.size > this.maxEntries) {
      const oldestKey = this.records.keys().next().value;
      if (oldestKey === undefined) break;
      this.records.delete(oldestKey);
    }
    this.mem.set(key, value, effectiveTtl);
    this.flushToDisk();
  }
}

export function getLatestMtimeMs(targetPath: string, ignoreTests = false): number {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) {
    return stat.mtimeMs;
  }
  let latest = stat.mtimeMs;
  const entries = fs.readdirSync(targetPath, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name.startsWith('.') ||
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === 'local-release'
    ) {
      continue;
    }
    if (ignoreTests && /\.(test|spec)\.[cm]?[jt]sx?$/i.test(entry.name)) {
      continue;
    }
    const full = path.join(targetPath, entry.name);
    const childMtime = getLatestMtimeMs(full, ignoreTests);
    if (childMtime > latest) {
      latest = childMtime;
    }
  }
  return latest;
}

export function isDistBundleStale(rootDir: string): boolean {
  const distIndex = path.join(rootDir, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    return true;
  }
  const distMtime = fs.statSync(distIndex).mtimeMs;
  const watched = [
    path.join(rootDir, 'src'),
    path.join(rootDir, 'index.html'),
    path.join(rootDir, 'vite.config.ts'),
    path.join(rootDir, 'package.json'),
  ];
  for (const item of watched) {
    if (getLatestMtimeMs(item, true) > distMtime) {
      return true;
    }
  }
  return false;
}
