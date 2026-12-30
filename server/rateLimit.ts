import type express from 'express';

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

export interface SlidingWindowRateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  maxTrackedIps?: number;
  now?: () => number;
}

export interface SlidingWindowRateLimiter {
  check: (key: string) => RateLimitResult;
  size: () => number;
  reset: () => void;
}

const DEFAULT_MAX_TRACKED_IPS = 10_000;

export function parseRateLimitEnv(
  raw: string | undefined,
  fallback: number,
  bounds: { min?: number; max?: number } = {}
): number {
  const min = bounds.min ?? 1;
  const max = bounds.max ?? 1000;
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function createSlidingWindowRateLimiter(
  opts: SlidingWindowRateLimiterOptions
): SlidingWindowRateLimiter {
  const maxRequests = Math.max(1, Math.floor(opts.maxRequests));
  const windowMs = Math.max(1000, Math.floor(opts.windowMs));
  const maxTrackedIps = Math.max(1, Math.floor(opts.maxTrackedIps ?? DEFAULT_MAX_TRACKED_IPS));
  const nowFn = opts.now ?? (() => Date.now());
  const hitsByKey = new Map<string, number[]>();
  let opsSinceSweep = 0;

  function pruneExpired(now: number) {
    for (const [key, timestamps] of hitsByKey.entries()) {
      while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
        timestamps.shift();
      }
      if (timestamps.length === 0) {
        hitsByKey.delete(key);
      }
    }
  }

  return {
    check(rawKey: string): RateLimitResult {
      const now = nowFn();
      const key = rawKey && rawKey.trim() ? rawKey.trim() : 'unknown';

      opsSinceSweep += 1;
      if (opsSinceSweep >= 256 || hitsByKey.size >= maxTrackedIps) {
        opsSinceSweep = 0;
        pruneExpired(now);
      }

      let timestamps = hitsByKey.get(key);
      if (timestamps) {
        while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
          timestamps.shift();
        }
        // Refresh insertion order for predictable eviction under memory pressure.
        hitsByKey.delete(key);
        hitsByKey.set(key, timestamps);
      } else {
        while (hitsByKey.size >= maxTrackedIps) {
          const oldestKey = hitsByKey.keys().next().value;
          if (oldestKey === undefined) break;
          hitsByKey.delete(oldestKey);
        }
        timestamps = [];
        hitsByKey.set(key, timestamps);
      }

      if (timestamps.length >= maxRequests) {
        const retryAfterMs = Math.max(1, timestamps[0] + windowMs - now);
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
          remaining: 0,
        };
      }

      timestamps.push(now);
      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: Math.max(0, maxRequests - timestamps.length),
      };
    },

    size(): number {
      return hitsByKey.size;
    },

    reset(): void {
      hitsByKey.clear();
      opsSinceSweep = 0;
    },
  };
}

export function getTrustedClientIp(req: Pick<express.Request, 'ip' | 'socket'>): string {
  // Relies strictly on Express req.ip (governed by app.set('trust proxy', 1)),
  // never on arbitrary user-supplied forwarding headers.
  const candidate = req.ip || req.socket?.remoteAddress;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : 'unknown';
}

export interface RateLimitMiddlewareOptions extends SlidingWindowRateLimiterOptions {
  message: string;
}

export function createRateLimitMiddleware(
  opts: RateLimitMiddlewareOptions
): express.RequestHandler & { limiter: SlidingWindowRateLimiter } {
  const limiter = createSlidingWindowRateLimiter(opts);

  const handler: express.RequestHandler = (req, res, next) => {
    const key = getTrustedClientIp(req);
    const result = limiter.check(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: opts.message,
      });
      return;
    }
    next();
  };

  return Object.assign(handler, { limiter });
}
