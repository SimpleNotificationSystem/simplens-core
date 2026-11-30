import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockPublish = vi.fn().mockResolvedValue(1);
const mockConnect = vi.fn().mockResolvedValue(undefined);
const mockSubscribe = vi.fn().mockResolvedValue(1);
const mockUnsubscribe = vi.fn().mockResolvedValue(1);
const mockQuit = vi.fn().mockResolvedValue('OK');

const eventListeners: Record<string, Array<(...args: unknown[]) => void>> = {};

const mockSubClient = {
    status: 'wait',
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        eventListeners[event] = eventListeners[event] || [];
        eventListeners[event].push(cb);
    }),
    connect: () => mockConnect(),
    subscribe: (...args: unknown[]) => mockSubscribe(...args),
    unsubscribe: (...args: unknown[]) => mockUnsubscribe(...args),
    quit: () => mockQuit(),
};

const mockRedisClient = {
    publish: (...args: unknown[]) => mockPublish(...args),
    duplicate: vi.fn(() => mockSubClient),
};

const mockConnectRedis = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/config/redis.config.js', () => ({
    getRedisClient: () => mockRedisClient,
    connectRedis: () => mockConnectRedis(),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    pluginLoaderLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import { PluginSyncService, PLUGIN_SYNC_CHANNEL } from '@src/plugins/sync/plugin-sync.service.js';

describe('PluginSyncService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        for (const key of Object.keys(eventListeners)) {
            delete eventListeners[key];
        }
    });

    afterEach(async () => {
        vi.useRealTimers();
        await PluginSyncService.stopSubscriber();
    });

    it('runWithLock serializes concurrent tasks', async () => {
        const order: number[] = [];
        const p1 = PluginSyncService.runWithLock(async () => {
            await new Promise((r) => setTimeout(r, 20));
            order.push(1);
            return 'a';
        });
        const p2 = PluginSyncService.runWithLock(async () => {
            order.push(2);
            return 'b';
        });

        expect(await Promise.all([p1, p2])).toEqual(['a', 'b']);
        expect(order).toEqual([1, 2]);
    });

    it('publish sends JSON message to Redis and handles errors', async () => {
        await PluginSyncService.publish('plugin:installed', { package: 'test-pkg' });
        expect(mockPublish).toHaveBeenCalledWith(
            PLUGIN_SYNC_CHANNEL,
            expect.stringContaining('"action":"plugin:installed"')
        );

        mockPublish.mockRejectedValueOnce(new Error('redis down'));
        await expect(PluginSyncService.publish('plugin:uninstalled')).resolves.toBeUndefined();
    });

    it('startSubscriber subscribes, dispatches handlers, skips self, and stops cleanly', async () => {
        const specificHandler = vi.fn();
        const failingHandler = vi.fn().mockRejectedValue(new Error('handler err'));
        const wildcardHandler = vi.fn();

        PluginSyncService.on('provider:created', specificHandler);
        PluginSyncService.on('provider:created', failingHandler);
        PluginSyncService.on('*', wildcardHandler);

        await PluginSyncService.startSubscriber();
        expect(mockConnectRedis).toHaveBeenCalledOnce();
        expect(mockConnect).toHaveBeenCalledOnce();
        expect(mockSubscribe).toHaveBeenCalledWith(PLUGIN_SYNC_CHANNEL);

        // Calling again when already subscribed is a no-op
        await PluginSyncService.startSubscriber();
        expect(mockConnect).toHaveBeenCalledTimes(1);

        const messageHandler = eventListeners['message']?.[0];
        expect(messageHandler).toBeDefined();

        // Ignore other channels
        await messageHandler('other-channel', '{}');
        expect(specificHandler).not.toHaveBeenCalled();

        // Ignore invalid JSON
        await messageHandler(PLUGIN_SYNC_CHANNEL, 'not-json');

        // Dispatch valid remote message
        const msg = {
            event_id: 'e1',
            source_instance_id: 'remote-instance',
            timestamp: new Date().toISOString(),
            action: 'provider:created',
            payload: { provider_id: 'p1' },
        };
        await messageHandler(PLUGIN_SYNC_CHANNEL, JSON.stringify(msg));
        expect(specificHandler).toHaveBeenCalledWith(msg);
        expect(wildcardHandler).toHaveBeenCalledWith(msg);

        // Error and close events
        vi.useFakeTimers();
        eventListeners['error']?.[0](new Error('socket err'));
        eventListeners['close']?.[0]();

        await PluginSyncService.stopSubscriber();
        expect(mockUnsubscribe).toHaveBeenCalledWith(PLUGIN_SYNC_CHANNEL);
        expect(mockQuit).toHaveBeenCalledOnce();
    });

    it('handles startSubscriber and stopSubscriber errors gracefully', async () => {
        vi.useFakeTimers();
        mockConnectRedis.mockRejectedValueOnce(new Error('conn failed'));
        await PluginSyncService.startSubscriber();

        // Also cover stopSubscriber error branch
        mockConnectRedis.mockResolvedValueOnce(undefined);
        await PluginSyncService.startSubscriber();
        mockUnsubscribe.mockRejectedValueOnce(new Error('unsub failed'));
        await PluginSyncService.stopSubscriber();
    });
});
