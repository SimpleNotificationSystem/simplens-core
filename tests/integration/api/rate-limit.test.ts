import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import settings_router from '@src/api/routes/settings.routes.js';
import { auth_middleware } from '@src/api/middlewares/auth.middleware.js';
import { generateAdminJwt } from '@src/api/utils/jwt.utils.js';

const { redisCounters, mockSettings } = vi.hoisted(() => ({
  redisCounters: new Map<string, { hits: number; expiresAt: number }>(),
  mockSettings: {
    rate_limit_enabled: true,
    rate_limit_window_ms: 60000,
    rate_limit_max: 3,
    rate_limit_auth_max: 2,
  },
}));

vi.mock('@src/config/redis.config.js', () => ({
  getRedisClient: vi.fn(() => ({
    eval: vi.fn(async (_script: string, _numKeys: number, key: string, windowMsRaw: string) => {
      const now = Date.now();
      const windowMs = Number(windowMsRaw);
      const existing = redisCounters.get(key);
      if (!existing || existing.expiresAt <= now) {
        const entry = { hits: 1, expiresAt: now + windowMs };
        redisCounters.set(key, entry);
        return [1, windowMs];
      }
      existing.hits += 1;
      return [existing.hits, Math.max(1, existing.expiresAt - now)];
    }),
    get: vi.fn(async (key: string) => {
      const existing = redisCounters.get(key);
      if (!existing || existing.expiresAt <= Date.now()) return null;
      return String(existing.hits);
    }),
    pttl: vi.fn(async (key: string) => {
      const existing = redisCounters.get(key);
      if (!existing) return -2;
      return Math.max(0, existing.expiresAt - Date.now());
    }),
    decr: vi.fn(async () => 0),
    del: vi.fn(async (key: string) => {
      redisCounters.delete(key);
      return 1;
    }),
    publish: vi.fn().mockResolvedValue(1),
    duplicate: vi.fn(() => ({
      status: 'ready',
      connect: vi.fn().mockResolvedValue(undefined),
      subscribe: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
      quit: vi.fn().mockResolvedValue('OK'),
      on: vi.fn(),
    })),
  })),
}));

vi.mock('@src/database/models/system-config.models.js', () => ({
  default: {
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn().mockResolvedValue({}),
    create: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('@src/config/env.config.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@src/config/env.config.js')>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get(target, prop, receiver) {
        if (prop === 'RATE_LIMIT_ENABLED') return mockSettings.rate_limit_enabled;
        if (prop === 'RATE_LIMIT_WINDOW_MS') return mockSettings.rate_limit_window_ms;
        if (prop === 'RATE_LIMIT_MAX') return mockSettings.rate_limit_max;
        if (prop === 'RATE_LIMIT_AUTH_MAX') return mockSettings.rate_limit_auth_max;
        return Reflect.get(target, prop, receiver);
      },
    }),
  };
});

import {
  generalRateLimiter,
  authRateLimiter,
} from '@src/api/middlewares/rate-limit.middleware.js';
import { parseTrustProxy } from '@src/config/env.config.js';

describe('API Rate Limiter Integration', () => {
  let app: express.Application;
  const adminToken = generateAdminJwt({ id: 'admin-1', username: 'admin' });

  beforeEach(() => {
    redisCounters.clear();
    mockSettings.rate_limit_enabled = true;
    mockSettings.rate_limit_window_ms = 60000;
    mockSettings.rate_limit_max = 3;
    mockSettings.rate_limit_auth_max = 2;

    app = express();
    app.set('trust proxy', 1);
    app.use('/api', generalRateLimiter);
    app.use(express.json());
    app.get('/api/health', (_req, res) => res.json({ status: 'healthy' }));
    app.post('/api/notification', (_req, res) => res.status(202).json({ accepted: true }));
    app.post('/api/auth/login', authRateLimiter, (_req, res) => res.json({ ok: true }));
    app.use('/api/settings', auth_middleware, settings_router);
  });

  it('enforces generalRateLimiter across all /api routes including /api/health', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.1');
      expect(res.status).toBe(200);
      expect(res.headers['ratelimit-policy']).toBeDefined();
    }

    const blocked = await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.1');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: 'TooManyRequests',
      message: 'Rate limit exceeded. Please try again later.',
    });
  });

  it('does not allow rotating fake x-api-key or Bearer headers to bypass IP rate limit', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post('/api/notification')
        .set('X-Forwarded-For', '198.51.100.2')
        .set('x-api-key', `fake-random-key-${i}`)
        .set('Authorization', `Bearer fake-token-${i}`);
      expect(res.status).toBe(202);
    }

    const blocked = await request(app)
      .post('/api/notification')
      .set('X-Forwarded-For', '198.51.100.2')
      .set('x-api-key', 'brand-new-fake-key-999');
    expect(blocked.status).toBe(429);
  });

  it('isolates client buckets by X-Forwarded-For when trust proxy is set to 1 hop', async () => {
    for (let i = 0; i < 3; i++) {
      await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.10');
    }
    const blockedA = await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.10');
    const allowedB = await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.11');

    expect(blockedA.status).toBe(429);
    expect(allowedB.status).toBe(200);
  });

  it('enforces stricter authRateLimiter independently with separate rl:auth: prefix', async () => {
    mockSettings.rate_limit_max = 10;
    mockSettings.rate_limit_auth_max = 2;

    expect((await request(app).post('/api/auth/login').set('X-Forwarded-For', '198.51.100.20')).status).toBe(200);
    expect((await request(app).post('/api/auth/login').set('X-Forwarded-For', '198.51.100.20')).status).toBe(200);

    const authBlocked = await request(app).post('/api/auth/login').set('X-Forwarded-For', '198.51.100.20');
    expect(authBlocked.status).toBe(429);

    // General API bucket for the same IP still has remaining quota
    const generalAllowed = await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.20');
    expect(generalAllowed.status).toBe(200);
  });

  it('skips rate limiting when rate_limit_enabled is false', async () => {
    mockSettings.rate_limit_enabled = false;
    mockSettings.rate_limit_max = 1;

    for (let i = 0; i < 5; i++) {
      const res = await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.30');
      expect(res.status).toBe(200);
    }
  });

  it('updates and validates rate_limit_* fields via PUT /api/settings', async () => {
    mockSettings.rate_limit_max = 50;

    const validRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Forwarded-For', '198.51.100.40')
      .send({
        api: {
          rate_limit_enabled: true,
          rate_limit_window_ms: 30000,
          rate_limit_max: 500,
          rate_limit_auth_max: 15,
        },
      });

    expect(validRes.status).toBe(200);
    expect(validRes.body.settings.api).toMatchObject({
      rate_limit_enabled: true,
      rate_limit_window_ms: 30000,
      rate_limit_max: 500,
      rate_limit_auth_max: 15,
    });

    const invalidRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Forwarded-For', '198.51.100.40')
      .send({
        api: {
          rate_limit_max: 1, // below min 10 guardrail
        },
      });

    expect(invalidRes.status).toBe(400);
  });

  it('rejects permissive TRUST_PROXY=true and works cleanly with parsed hop count or preset', async () => {
    expect(() => parseTrustProxy('true')).toThrow(/TRUST_PROXY=true/);

    const hopApp = express();
    hopApp.set('trust proxy', parseTrustProxy('1'));
    hopApp.use('/api', generalRateLimiter);
    hopApp.get('/api/health', (_req, res) => res.json({ status: 'healthy' }));

    const res = await request(hopApp).get('/api/health').set('X-Forwarded-For', '198.51.100.99');
    expect(res.status).toBe(200);
  });
});
