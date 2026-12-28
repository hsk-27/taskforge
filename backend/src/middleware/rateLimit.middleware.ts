import { isIPv6 } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  maxEntries?: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;
const PRUNE_COOLDOWN_MS = 1_000;

const allStores = new Set<Map<string, Bucket>>();

export function resetAllRateLimiters(): void {
  for (const store of allStores) {
    store.clear();
  }
}

function normalizeClientIp(rawIp: string): string {
  const ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    return ip.slice(7);
  }
  if (!isIPv6(ip)) {
    return ip;
  }
  // Group IPv6 clients by /64 prefix so rotating interface IDs cannot bypass or evict buckets.
  const withoutZone = ip.split('%')[0] ?? ip;
  const [head = '', tail] = withoutZone.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const missing = Math.max(0, 8 - headParts.length - tailParts.length);
  const full =
    tail !== undefined
      ? [...headParts, ...Array<string>(missing).fill('0'), ...tailParts]
      : headParts;
  return `${full.slice(0, 4).map((h) => h.padStart(4, '0')).join(':')}::/64`;
}

/**
 * In-memory fixed-window rate limiter for authentication endpoints.
 * Note: State is per Node.js process; for multi-instance production deployments,
 * enforce distributed rate limiting at the reverse proxy/API gateway or a shared store.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const store = new Map<string, Bucket>();
  let lastPruneAt = 0;
  allStores.add(store);

  const pruneExpired = (now: number): void => {
    lastPruneAt = now;
    for (const [key, bucket] of store.entries()) {
      if (bucket.resetAt <= now) {
        store.delete(key);
      }
    }
  };

  const pruneInterval = setInterval(() => {
    pruneExpired(Date.now());
  }, Math.max(options.windowMs, 60_000));
  pruneInterval.unref();

  const evictOldestUnthrottled = (): boolean => {
    for (const [candidateKey, candidateBucket] of store.entries()) {
      if (candidateBucket.count <= options.max) {
        store.delete(candidateKey);
        return true;
      }
    }
    return false;
  };

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const rawIp = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const key = `${options.name}:${normalizeClientIp(rawIp)}`;

    let bucket = store.get(key);
    const isExpired = bucket !== undefined && bucket.resetAt <= now;
    if (!bucket || isExpired) {
      if (!bucket && store.size >= maxEntries) {
        if (now - lastPruneAt >= PRUNE_COOLDOWN_MS) {
          pruneExpired(now);
        }
        if (store.size >= maxEntries && !evictOldestUnthrottled()) {
          const retryAfterSeconds = Math.max(1, Math.ceil(options.windowMs / 1000));
          res.setHeader('RateLimit-Limit', String(options.max));
          res.setHeader('RateLimit-Remaining', '0');
          res.setHeader('RateLimit-Reset', String(retryAfterSeconds));
          res.setHeader('Retry-After', String(retryAfterSeconds));
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Too many requests; please try again later',
            { retryAfterSeconds }
          );
        }
      }
      if (isExpired) {
        // Delete before re-inserting so JS Map order moves the renewed bucket to the tail.
        store.delete(key);
      }
      bucket = { count: 0, resetAt: now + options.windowMs };
      store.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (bucket.count > options.max) {
      res.setHeader('Retry-After', String(resetSeconds));
      throw new AppError(
        429,
        'RATE_LIMITED',
        'Too many requests; please try again later',
        { retryAfterSeconds: resetSeconds }
      );
    }

    next();
  };
}
