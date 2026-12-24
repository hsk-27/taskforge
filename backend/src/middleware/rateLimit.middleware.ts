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
}

const allStores = new Set<Map<string, Bucket>>();

export function resetAllRateLimiters(): void {
  for (const store of allStores) {
    store.clear();
  }
}

/**
 * In-memory fixed-window rate limiter for authentication endpoints.
 * Note: State is per Node.js process; for multi-instance production deployments,
 * enforce distributed rate limiting at the reverse proxy/API gateway or a shared store.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const store = new Map<string, Bucket>();
  allStores.add(store);

  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of store.entries()) {
      if (bucket.resetAt <= now) {
        store.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  pruneInterval.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientIp = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const key = `${options.name}:${clientIp}`;

    let bucket = store.get(key);
    if (!bucket || bucket.resetAt <= now) {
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
