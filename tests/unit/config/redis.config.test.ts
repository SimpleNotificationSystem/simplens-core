import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockPing = vi.fn();
const mockConnect = vi.fn().mockResolvedValue(undefined);
const mockQuit = vi.fn().mockResolvedValue('OK');
const listeners: Record<string, (...args: unknown[]) => void> = {};
let capturedRetryStrategy: ((times: number) => number | null) | null = null;
let mockStatus = 'wait';

vi.mock('ioredis', () => {
    const MockRedis = vi.fn(function (_url: string, opts: { retryStrategy: (times: number) => number | null }) {
        capturedRetryStrategy = opts.retryStrategy;
        return {
            get status() { return mockStatus; },
            on: vi.fn((ev: string, cb: (...args: unknown[]) => void) => {
                listeners[ev] = cb;
            }),
            connect: () => mockConnect(),
            quit: () => mockQuit(),
            ping: () => mockPing(),
        };
    });
    return { default: { default: MockRedis } };
});

vi.mock('@src/admin-alerts/admin-alert.service.js', () => ({
    AdminAlertService: { sendAlert: vi.fn() },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    redisLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { getRedisClient, connectRedis, disconnectRedis, isRedisHealthy } from '@src/config/redis.config.js';

describe('redis.config', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        mockStatus = 'wait';
        await disconnectRedis();
    });

    it('creates client, triggers events and retryStrategy, connects, checks health, and disconnects', async () => {
        const client = getRedisClient();
        expect(client).toBeDefined();

        // Events
        listeners['connect']?.();
        listeners['error']?.(new Error('conn err'));
        listeners['close']?.();

        // retryStrategy <= 3 and > 3
        expect(capturedRetryStrategy!(1)).toBe(200);
        expect(capturedRetryStrategy!(4)).toBeNull();

        // connectRedis when wait
        await connectRedis();
        expect(mockConnect).toHaveBeenCalledTimes(1);

        // connectRedis when ready
        mockStatus = 'ready';
        await connectRedis();
        expect(mockConnect).toHaveBeenCalledTimes(1);

        // isRedisHealthy true & false
        mockPing.mockResolvedValueOnce('PONG');
        expect(await isRedisHealthy()).toBe(true);

        mockPing.mockRejectedValueOnce(new Error('down'));
        expect(await isRedisHealthy()).toBe(false);

        await disconnectRedis();
        expect(mockQuit).toHaveBeenCalledOnce();
    });
});
