import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRoutingFind = vi.fn();
const mockRoutingFindOne = vi.fn();
const mockRoutingFindOneAndUpdate = vi.fn();
const mockRoutingDeleteOne = vi.fn();

vi.mock('@src/database/models/channel-routing.models.js', () => ({
    default: {
        find: () => ({ sort: () => ({ lean: () => mockRoutingFind() }) }),
        findOne: (...args: unknown[]) => {
            const res = mockRoutingFindOne(...args);
            return Object.assign(Promise.resolve(res), { lean: () => Promise.resolve(res) });
        },
        findOneAndUpdate: (...args: unknown[]) => mockRoutingFindOneAndUpdate(...args),
        deleteOne: (...args: unknown[]) => mockRoutingDeleteOne(...args),
    },
}));

const mockProviderFindOne = vi.fn();
vi.mock('@src/database/models/provider.models.js', () => ({
    default: {
        findOne: (...args: unknown[]) => mockProviderFindOne(...args),
    },
}));

const mockSetChannelConfig = vi.fn();
vi.mock('@src/plugins/loader/registry.js', () => ({
    PluginRegistry: {
        setChannelConfig: (...args: unknown[]) => mockSetChannelConfig(...args),
    },
}));

const syncHandlers: Record<string, (msg: { payload: { channel?: string } }) => Promise<void>> = {};
const mockPublish = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/plugins/sync/plugin-sync.service.js', () => ({
    PluginSyncService: {
        publish: (...args: unknown[]) => mockPublish(...args),
        on: vi.fn((action: string, cb: (msg: { payload: { channel?: string } }) => Promise<void>) => {
            syncHandlers[action] = cb;
        }),
    },
}));

const mockExpandTopicPartitions = vi.fn().mockResolvedValue({ previous: 6, current: 12 });
const mockEnsureChannelTopic = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/config/kafka.config.js', () => ({
    expandTopicPartitions: (...args: unknown[]) => mockExpandTopicPartitions(...args),
    ensureChannelTopic: (...args: unknown[]) => mockEnsureChannelTopic(...args),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    pluginLoaderLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { ChannelRoutingService } from '@src/plugins/services/channel-routing.service.js';

describe('ChannelRoutingService Full Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('listChannelRoutings and getChannelRouting delegate to DB', async () => {
        mockRoutingFind.mockResolvedValueOnce([{ channel: 'email' }]);
        expect(await ChannelRoutingService.listChannelRoutings()).toEqual([{ channel: 'email' }]);

        mockRoutingFindOne.mockReturnValueOnce({ channel: 'email' });
        expect(await ChannelRoutingService.getChannelRouting('email')).toEqual({ channel: 'email' });
    });

    it('setChannelRouting validates providers and partition rules', async () => {
        mockProviderFindOne.mockResolvedValueOnce(null);
        await expect(
            ChannelRoutingService.setChannelRouting('email', { default_provider_id: 'missing' })
        ).rejects.toThrow("Default provider 'missing' not found");

        mockProviderFindOne.mockResolvedValueOnce({ id: 'p1', channel: 'sms' });
        await expect(
            ChannelRoutingService.setChannelRouting('email', { default_provider_id: 'p1' })
        ).rejects.toThrow("configured for channel 'sms'");

        mockProviderFindOne
            .mockResolvedValueOnce({ id: 'p1', channel: 'email' })
            .mockResolvedValueOnce(null);
        await expect(
            ChannelRoutingService.setChannelRouting('email', { default_provider_id: 'p1', fallback_provider_ids: ['f1'] })
        ).rejects.toThrow("Fallback provider 'f1' not found");

        mockProviderFindOne
            .mockResolvedValueOnce({ id: 'p1', channel: 'email' })
            .mockResolvedValueOnce({ id: 'f1', channel: 'sms' });
        await expect(
            ChannelRoutingService.setChannelRouting('email', { default_provider_id: 'p1', fallback_provider_ids: ['f1'] })
        ).rejects.toThrow("Fallback provider 'f1' is configured for channel 'sms'");

        mockProviderFindOne
            .mockResolvedValueOnce({ id: 'p1', channel: 'email' });
        mockRoutingFindOne.mockReturnValueOnce({ channel: 'email', partitions: 6 });
        await expect(
            ChannelRoutingService.setChannelRouting('email', { default_provider_id: 'p1', partitions: 3 })
        ).rejects.toThrow('Cannot decrease partitions');
    });

    it('setChannelRouting expands partitions, ensures topic, handles kafka error, and saves', async () => {
        mockProviderFindOne.mockResolvedValue({ id: 'p1', channel: 'email' });
        mockRoutingFindOne.mockReturnValueOnce({ channel: 'email', partitions: 6 });
        mockExpandTopicPartitions.mockRejectedValueOnce(new Error('kafka err'));
        await expect(
            ChannelRoutingService.setChannelRouting('email', { default_provider_id: 'p1', partitions: 12 })
        ).rejects.toThrow('Failed to expand Kafka partitions');

        mockRoutingFindOne.mockReturnValueOnce({ channel: 'email', partitions: 6 });
        mockRoutingFindOneAndUpdate.mockResolvedValueOnce({
            toObject: () => ({ channel: 'email', default_provider_id: 'p1', partitions: 12 }),
        });
        const res = await ChannelRoutingService.setChannelRouting('email', {
            default_provider_id: 'p1',
            fallback_provider_ids: ['p1'],
            partitions: 12,
        });
        expect(res.partitions).toBe(12);
        expect(mockExpandTopicPartitions).toHaveBeenCalledWith('email', 12);
        expect(mockSetChannelConfig).toHaveBeenCalledWith('email', { default: 'p1', fallback: ['p1'] });
        expect(mockPublish).toHaveBeenCalledWith('CHANNEL_ROUTING_UPDATED', { channel: 'email' });

        // Ensure topic path when partitions unchanged
        mockRoutingFindOne.mockReturnValueOnce(null);
        mockRoutingFindOneAndUpdate.mockResolvedValueOnce({
            toObject: () => ({ channel: 'email', default_provider_id: 'p1', partitions: 6 }),
        });
        await ChannelRoutingService.setChannelRouting('email', { default_provider_id: 'p1' });
        expect(mockEnsureChannelTopic).toHaveBeenCalledWith('email', 6);
    });

    it('deleteChannelRouting and registerSyncHandlers update registry', async () => {
        await ChannelRoutingService.deleteChannelRouting('email');
        expect(mockRoutingDeleteOne).toHaveBeenCalledWith({ channel: 'email' });
        expect(mockSetChannelConfig).toHaveBeenCalledWith('email', { default: '', fallback: [] });

        ChannelRoutingService.registerSyncHandlers();
        const handler = syncHandlers['CHANNEL_ROUTING_UPDATED'];
        expect(handler).toBeDefined();

        await handler({ payload: {} });
        mockRoutingFindOne.mockReturnValueOnce({ default_provider_id: 'p1', fallback_provider_ids: ['p2'] });
        await handler({ payload: { channel: 'email' } });
        expect(mockSetChannelConfig).toHaveBeenCalledWith('email', { default: 'p1', fallback: ['p2'] });

        mockRoutingFindOne.mockReturnValueOnce(null);
        await handler({ payload: { channel: 'email' } });
        expect(mockSetChannelConfig).toHaveBeenCalledWith('email', { default: '', fallback: [] });
    });
});
