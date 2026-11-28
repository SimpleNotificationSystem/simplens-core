import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ApiKeyDoc } from '@src/types/types.js';

const mockUpdateOne = vi.fn().mockResolvedValue({});

vi.mock('@src/database/models/api-key.models.js', () => ({
    default: {
        updateOne: (...args: unknown[]) => mockUpdateOne(...args),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { ApiKeyCache, ApiKeyUsageAggregator } from '@src/api/utils/api-key-cache.js';

describe('ApiKeyCache & ApiKeyUsageAggregator', () => {
    const sampleDoc = {
        key_id: 'key-1',
        name: 'Test Key',
        type: 'notification',
        status: 'active',
    } as ApiKeyDoc;

    beforeEach(() => {
        vi.clearAllMocks();
        ApiKeyCache.clear();
        ApiKeyCache.setTtlMs(60000);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    describe('ApiKeyCache', () => {
        it('stores, retrieves, and expires entries based on TTL', () => {
            vi.useFakeTimers();
            vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));

            expect(ApiKeyCache.get('hash-1')).toBeNull();
            ApiKeyCache.set('hash-1', sampleDoc);
            expect(ApiKeyCache.get('hash-1')).toEqual(sampleDoc);

            ApiKeyCache.setTtlMs(1000);
            vi.advanceTimersByTime(1500);
            expect(ApiKeyCache.get('hash-1')).toBeNull();
        });

        it('invalidates by tokenHash or by key_id', () => {
            ApiKeyCache.set('hash-1', sampleDoc);
            ApiKeyCache.invalidate('hash-1');
            expect(ApiKeyCache.get('hash-1')).toBeNull();

            ApiKeyCache.set('hash-2', sampleDoc);
            ApiKeyCache.invalidate('key-1');
            expect(ApiKeyCache.get('hash-2')).toBeNull();

            // Invalidating non-existent key does nothing
            ApiKeyCache.invalidate('missing');
        });
    });

    describe('ApiKeyUsageAggregator', () => {
        it('updates immediately in test environment and logs warning on error', async () => {
            ApiKeyUsageAggregator.recordRequest('');
            ApiKeyUsageAggregator.recordRequest('key-1');
            expect(mockUpdateOne).toHaveBeenCalledTimes(1);

            ApiKeyUsageAggregator.recordNotifications('', { email: 1 }, 1);
            ApiKeyUsageAggregator.recordNotifications('key-1', { email: 2 }, 0);
            mockUpdateOne.mockRejectedValueOnce(new Error('db write err'));
            ApiKeyUsageAggregator.recordNotifications('key-1', { email: 2 }, 2);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockUpdateOne).toHaveBeenCalledTimes(2);
        });

        it('buffers and flushes usage in non-test environment', async () => {
            vi.useFakeTimers();
            const isTestSpy = vi
                .spyOn(ApiKeyUsageAggregator as unknown as { isTestEnvironment: () => boolean }, 'isTestEnvironment')
                .mockReturnValue(false);

            ApiKeyUsageAggregator.recordRequest('key-buf-1');
            ApiKeyUsageAggregator.recordNotifications('key-buf-1', { email: 3 }, 3);
            expect(mockUpdateOne).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1100);
            expect(mockUpdateOne).toHaveBeenCalledWith(
                { key_id: 'key-buf-1' },
                expect.objectContaining({
                    $inc: {
                        'usage.total_requests': 1,
                        'usage.total_notifications': 3,
                        'usage.by_channel.email': 3,
                    },
                })
            );

            // Early flush when hitting threshold (200 requests)
            for (let i = 0; i < 200; i++) {
                ApiKeyUsageAggregator.recordRequest('key-buf-2');
            }
            await Promise.resolve();
            expect(mockUpdateOne).toHaveBeenCalledWith(
                { key_id: 'key-buf-2' },
                expect.objectContaining({
                    $inc: { 'usage.total_requests': 200 },
                })
            );

            // Flush handles updateOne rejection gracefully
            mockUpdateOne.mockRejectedValueOnce(new Error('flush fail'));
            ApiKeyUsageAggregator.recordNotifications('key-buf-3', { sms: 1 }, 1);
            await ApiKeyUsageAggregator.flush();

            // Empty flush is a no-op
            await ApiKeyUsageAggregator.flush();

            isTestSpy.mockRestore();
        });
    });
});
