import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDefaultProviderId = vi.fn();
const mockGetFallbackProviderIds = vi.fn();
const mockGetDefaultProvider = vi.fn();
const mockGetProvider = vi.fn();
const mockGetFallbackProviders = vi.fn();

vi.mock('@src/plugins/loader/registry.js', () => ({
    PluginRegistry: {
        getDefaultProviderId: (...args: unknown[]) => mockGetDefaultProviderId(...args),
        getFallbackProviderIds: (...args: unknown[]) => mockGetFallbackProviderIds(...args),
        getDefaultProvider: (...args: unknown[]) => mockGetDefaultProvider(...args),
        get: (...args: unknown[]) => mockGetProvider(...args),
        getProvider: (...args: unknown[]) => mockGetProvider(...args),
        getFallbackProviders: (...args: unknown[]) => mockGetFallbackProviders(...args),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    })),
    pluginLoaderLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import {
    resolveFallbackProviderId,
    sendWithFallback,
} from '@src/plugins/loader/router.js';

describe('Plugin Router Full Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetFallbackProviders.mockReturnValue([]);
    });

    it('resolveFallbackProviderId advances through fallbacks', () => {
        mockGetFallbackProviderIds.mockReturnValue([]);
        expect(resolveFallbackProviderId('email')).toBeUndefined();

        mockGetFallbackProviderIds.mockReturnValue(['f1', 'f2']);
        expect(resolveFallbackProviderId('email')).toBe('f1');
        expect(resolveFallbackProviderId('email', 'primary')).toBe('f1');
        expect(resolveFallbackProviderId('email', 'f1')).toBe('f2');
        expect(resolveFallbackProviderId('email', 'f2')).toBeUndefined();
    });

    it('sendWithFallback handles explicit provider success, retryable failure, non-retryable fallback, and missing default', async () => {
        const notif = {
            notification_id: 'n1',
            request_id: 'r1',
            client_id: 'c1',
            channel: 'email',
            provider: 'exp-1',
            recipient: {},
            content: {},
            webhook_url: 'https://cb',
            created_at: new Date(),
        } as never;

        mockGetProvider.mockReturnValueOnce({
            manifest: { name: 'exp-1' },
            send: vi.fn().mockResolvedValue({ success: true, messageId: 'm1' }),
        });
        const okRes = await sendWithFallback('email', notif);
        expect(okRes.success).toBe(true);
        expect(okRes.provider).toBe('exp-1');

        mockGetProvider.mockReturnValueOnce({
            manifest: { name: 'exp-1' },
            send: vi.fn().mockResolvedValue({ success: false, error: { code: 'TEMP', message: 'retry', retryable: true } }),
        });
        const retryRes = await sendWithFallback('email', notif);
        expect(retryRes.success).toBe(false);
        expect(retryRes.attempts).toHaveLength(1);

        mockGetProvider.mockReturnValueOnce({
            manifest: { name: 'exp-1' },
            send: vi.fn().mockResolvedValue({ success: false, error: { code: 'PERM', message: 'fail', retryable: false } }),
        });
        const nonRetryRes = await sendWithFallback('email', notif);
        expect(nonRetryRes.success).toBe(false);

        // No default provider
        mockGetDefaultProvider.mockReturnValueOnce(undefined);
        const noDef = await sendWithFallback('email', { ...notif, provider: undefined } as never);
        expect(noDef.success).toBe(false);
    });
});
