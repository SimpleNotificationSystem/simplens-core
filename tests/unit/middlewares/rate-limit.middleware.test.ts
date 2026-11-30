import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request } from 'express';

const {
  mockEval,
  mockGet,
  mockPttl,
  mockDecr,
  mockDel,
  mockWarn,
} = vi.hoisted(() => ({
  mockEval: vi.fn(),
  mockGet: vi.fn(),
  mockPttl: vi.fn(),
  mockDecr: vi.fn(),
  mockDel: vi.fn(),
  mockWarn: vi.fn(),
}));

vi.mock('@src/config/redis.config.js', () => ({
  getRedisClient: vi.fn(() => ({
    eval: mockEval,
    get: mockGet,
    pttl: mockPttl,
    decr: mockDecr,
    del: mockDel,
  })),
}));

vi.mock('@src/workers/utils/logger.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@src/workers/utils/logger.js')>();
  return {
    ...actual,
    apiLogger: {
      info: vi.fn(),
      warn: mockWarn,
      error: vi.fn(),
      success: vi.fn(),
      debug: vi.fn(),
    },
  };
});

import { parseTrustProxy } from '@src/config/env.config.js';
import {
  RedisRateLimitStore,
  getClientIpKey,
} from '@src/api/middlewares/rate-limit.middleware.js';

describe('parseTrustProxy', () => {
  it('returns false for undefined, empty, or "false"', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('  ')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('FALSE')).toBe(false);
  });

  it('rejects "true" because permissive trust proxy is insecure', () => {
    expect(() => parseTrustProxy('true')).toThrow(/TRUST_PROXY=true/);
    expect(() => parseTrustProxy(' TRUE ')).toThrow(/TRUST_PROXY=true/);
  });

  it('parses integer hop counts as numbers (not strings)', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(typeof parseTrustProxy('1')).toBe('number');
    expect(parseTrustProxy(' 2 ')).toBe(2);
    expect(parseTrustProxy('0')).toBe(0);
  });

  it('preserves named presets and CIDR strings', () => {
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('10.0.0.0/8')).toBe('10.0.0.0/8');
  });
});

describe('getClientIpKey', () => {
  it('returns IPv4 addresses unchanged', () => {
    const req = { ip: '203.0.113.10' } as unknown as Request;
    expect(getClientIpKey(req)).toBe('203.0.113.10');
  });

  it('normalizes IPv6 addresses in the same subnet to the same key', () => {
    const req1 = { ip: '2001:db8:abcd:0012::1' } as unknown as Request;
    const req2 = { ip: '2001:db8:abcd:0012:ffff:ffff:ffff:ffff' } as unknown as Request;
    const reqDifferentSubnet = { ip: '2001:db8:abce:0012::1' } as unknown as Request;

    expect(getClientIpKey(req1)).toBe(getClientIpKey(req2));
    expect(getClientIpKey(req1)).not.toBe(getClientIpKey(reqDifferentSubnet));
  });

  it('falls back to socket.remoteAddress or "unknown"', () => {
    const reqSocket = { socket: { remoteAddress: '198.51.100.5' } } as unknown as Request;
    const reqEmpty = {} as unknown as Request;

    expect(getClientIpKey(reqSocket)).toBe('198.51.100.5');
    expect(getClientIpKey(reqEmpty)).toBe('unknown');
  });
});

describe('RedisRateLimitStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('increments atomically via Lua script with prefix and windowMs', async () => {
    mockEval.mockResolvedValueOnce([3, 45000]);
    const store = new RedisRateLimitStore({
      prefix: 'rl:api:',
      getWindowMs: () => 60000,
    });

    const result = await store.increment('203.0.113.10');

    expect(mockEval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('INCR', KEYS[1])"),
      1,
      'rl:api:203.0.113.10',
      '60000'
    );
    expect(result.totalHits).toBe(3);
    expect(result.resetTime?.getTime()).toBe(Date.now() + 45000);
  });

  it('reads current count and TTL via get()', async () => {
    mockGet.mockResolvedValueOnce('7');
    mockPttl.mockResolvedValueOnce(12000);
    const store = new RedisRateLimitStore({
      prefix: 'rl:auth:',
      getWindowMs: () => 900000,
    });

    const info = await store.get('198.51.100.2');

    expect(mockGet).toHaveBeenCalledWith('rl:auth:198.51.100.2');
    expect(mockPttl).toHaveBeenCalledWith('rl:auth:198.51.100.2');
    expect(info?.totalHits).toBe(7);
    expect(info?.resetTime?.getTime()).toBe(Date.now() + 12000);
  });

  it('returns undefined from get() when key does not exist', async () => {
    mockGet.mockResolvedValueOnce(null);
    const store = new RedisRateLimitStore({
      prefix: 'rl:api:',
      getWindowMs: () => 60000,
    });

    expect(await store.get('missing')).toBeUndefined();
    expect(mockPttl).not.toHaveBeenCalled();
  });

  it('supports decrement() and resetKey()', async () => {
    mockDecr.mockResolvedValueOnce(1);
    mockDel.mockResolvedValueOnce(1);
    const store = new RedisRateLimitStore({
      prefix: 'rl:api:',
      getWindowMs: () => 60000,
    });

    await store.decrement('client-1');
    await store.resetKey('client-1');

    expect(mockDecr).toHaveBeenCalledWith('rl:api:client-1');
    expect(mockDel).toHaveBeenCalledWith('rl:api:client-1');
  });

  it('fails open on Redis errors and throttles warning logs', async () => {
    mockEval.mockRejectedValue(new Error('Connection refused'));
    const store = new RedisRateLimitStore({
      prefix: 'rl:api:',
      getWindowMs: () => 60000,
      logIntervalMs: 30000,
    });

    const res1 = await store.increment('203.0.113.10');
    const res2 = await store.increment('203.0.113.10');

    expect(res1.totalHits).toBe(1);
    expect(res2.totalHits).toBe(1);
    expect(mockWarn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(31000);
    await store.increment('203.0.113.10');
    expect(mockWarn).toHaveBeenCalledTimes(2);
  });
});
