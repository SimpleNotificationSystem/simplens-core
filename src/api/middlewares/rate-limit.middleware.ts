import rateLimit, {
  ipKeyGenerator,
  type ClientRateLimitInfo,
  type IncrementResponse,
  type Store,
} from 'express-rate-limit';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { getRedisClient } from '@src/config/redis.config.js';
import { env } from '@src/config/env.config.js';
import { apiLogger as logger } from '@src/workers/utils/logger.js';
import type { RedisRateLimitStoreOptions } from '@src/types/types.js';

export const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_FAIL_OPEN_LOG_INTERVAL_MS = 30_000;

const INCREMENT_LUA_SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { hits, ttl }
`;

/**
 * Atomic, single-round-trip Redis store for express-rate-limit.
 * Fails open with throttled warning logs if Redis is unavailable.
 */
export class RedisRateLimitStore implements Store {
  public readonly prefix: string;
  public readonly localKeys = false;
  private readonly getWindowMs: () => number;
  private readonly logIntervalMs: number;
  private lastWarnAt = 0;

  constructor(options: RedisRateLimitStoreOptions) {
    this.prefix = options.prefix;
    this.getWindowMs = options.getWindowMs;
    this.logIntervalMs = options.logIntervalMs ?? DEFAULT_FAIL_OPEN_LOG_INTERVAL_MS;
  }

  private logFailOpen(operation: string, err: unknown): void {
    const now = Date.now();
    if (now - this.lastWarnAt < this.logIntervalMs) {
      return;
    }
    this.lastWarnAt = now;
    const message = err instanceof Error ? err.message : String(err);
    logger.warn(`[RateLimit] Redis ${operation} failed (failing open): ${message}`);
  }

  private getSafeWindowMs(): number {
    return Math.max(1000, this.getWindowMs());
  }

  public async increment(key: string): Promise<IncrementResponse> {
    const windowMs = this.getSafeWindowMs();
    const fullKey = `${this.prefix}${key}`;

    try {
      const client = getRedisClient();
      const result = (await client.eval(
        INCREMENT_LUA_SCRIPT,
        1,
        fullKey,
        String(windowMs)
      )) as [number | string, number | string];

      const totalHits = Math.max(1, Number(result?.[0]) || 1);
      const rawTtl = Number(result?.[1]);
      const ttlMs = rawTtl > 0 ? rawTtl : windowMs;

      return {
        totalHits,
        resetTime: new Date(Date.now() + ttlMs),
      };
    } catch (err) {
      this.logFailOpen('increment', err);
      return {
        totalHits: 1,
        resetTime: new Date(Date.now() + windowMs),
      };
    }
  }

  public async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const fullKey = `${this.prefix}${key}`;
    try {
      const client = getRedisClient();
      const raw = await client.get(fullKey);
      if (raw === null) {
        return undefined;
      }
      const ttl = await client.pttl(fullKey);
      return {
        totalHits: Math.max(0, Number(raw) || 0),
        resetTime: ttl > 0 ? new Date(Date.now() + ttl) : undefined,
      };
    } catch (err) {
      this.logFailOpen('get', err);
      return undefined;
    }
  }

  public async decrement(key: string): Promise<void> {
    const fullKey = `${this.prefix}${key}`;
    try {
      const client = getRedisClient();
      await client.decr(fullKey);
    } catch (err) {
      this.logFailOpen('decrement', err);
    }
  }

  public async resetKey(key: string): Promise<void> {
    const fullKey = `${this.prefix}${key}`;
    try {
      const client = getRedisClient();
      await client.del(fullKey);
    } catch (err) {
      this.logFailOpen('resetKey', err);
    }
  }
}

/**
 * Extracts a normalized client IP key (IPv6 masked to /64 via ipKeyGenerator).
 */
export function getClientIpKey(req: Request): string {
  const ip = req.ip || req.socket?.remoteAddress;
  if (!ip) {
    return 'unknown';
  }
  return ipKeyGenerator(ip);
}

function rateLimitExceededHandler(_req: Request, res: Response): void {
  res.status(429).json({
    error: 'TooManyRequests',
    message: 'Rate limit exceeded. Please try again later.',
  });
}

function createGeneralRateLimiter(windowMs: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit: () => env.RATE_LIMIT_MAX,
    skip: () => !env.RATE_LIMIT_ENABLED,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: getClientIpKey,
    store: new RedisRateLimitStore({
      prefix: 'rl:api:',
      getWindowMs: () => env.RATE_LIMIT_WINDOW_MS,
    }),
    handler: rateLimitExceededHandler,
  });
}

let cachedGeneralWindowMs = env.RATE_LIMIT_WINDOW_MS;
let cachedGeneralRateLimiter = createGeneralRateLimiter(cachedGeneralWindowMs);

export const generalRateLimiter: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const currentWindowMs = env.RATE_LIMIT_WINDOW_MS;
  if (currentWindowMs !== cachedGeneralWindowMs) {
    cachedGeneralWindowMs = currentWindowMs;
    cachedGeneralRateLimiter = createGeneralRateLimiter(currentWindowMs);
  }
  void cachedGeneralRateLimiter(req, res, next);
};

export const authRateLimiter = rateLimit({
  windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
  limit: () => env.RATE_LIMIT_AUTH_MAX,
  skip: () => !env.RATE_LIMIT_ENABLED,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: getClientIpKey,
  store: new RedisRateLimitStore({
    prefix: 'rl:auth:',
    getWindowMs: () => AUTH_RATE_LIMIT_WINDOW_MS,
  }),
  handler: rateLimitExceededHandler,
});
