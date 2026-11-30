import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSetex = vi.fn().mockResolvedValue('OK');
const mockGet = vi.fn();
const mockSet = vi.fn();
vi.mock('@src/config/redis.config.js', () => ({
    getRedisClient: () => ({
        setex: (...args: unknown[]) => mockSetex(...args),
        get: (...args: unknown[]) => mockGet(...args),
        set: (...args: unknown[]) => mockSet(...args),
    }),
}));

import { setRateLimited, setFailed, setDelivered } from '@src/processors/shared/idempotency.js';

describe('idempotency.ts Extra Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('setRateLimited, setFailed, and setDelivered write expected status to Redis', async () => {
        await setRateLimited('n1', 2);
        expect(mockSetex).toHaveBeenCalledWith(
            'idempotency:n1',
            expect.any(Number),
            expect.stringContaining('"status":"rate_limited"')
        );

        await setFailed('n2', 1);
        expect(mockSetex).toHaveBeenCalledWith(
            'idempotency:n2',
            expect.any(Number),
            expect.stringContaining('"status":"failed"')
        );

        await setDelivered('n3', 0);
        expect(mockSetex).toHaveBeenCalledWith(
            'idempotency:n3',
            expect.any(Number),
            expect.stringContaining('"status":"delivered"')
        );
    });
});
