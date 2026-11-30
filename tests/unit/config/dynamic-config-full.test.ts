import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockConfigFindOne = vi.fn();
const mockConfigCreate = vi.fn();
const mockConfigFindOneAndUpdate = vi.fn();

vi.mock('@src/database/models/system-config.models.js', () => ({
    default: {
        findOne: (...args: unknown[]) => mockConfigFindOne(...args),
        create: (...args: unknown[]) => mockConfigCreate(...args),
        findOneAndUpdate: (...args: unknown[]) => mockConfigFindOneAndUpdate(...args),
    },
}));

const mockPublish = vi.fn().mockResolvedValue(1);
const mockSubscribe = vi.fn().mockResolvedValue(1);
const mockUnsubscribe = vi.fn().mockResolvedValue(1);
const mockQuit = vi.fn().mockResolvedValue('OK');
const mockConnect = vi.fn().mockResolvedValue(undefined);
let messageCb: ((ch: string, msg: string) => Promise<void>) | null = null;

const mockSubClient = {
    status: 'wait',
    connect: () => mockConnect(),
    subscribe: (...args: unknown[]) => mockSubscribe(...args),
    unsubscribe: (...args: unknown[]) => mockUnsubscribe(...args),
    quit: () => mockQuit(),
    on: vi.fn((ev: string, cb: (ch: string, msg: string) => Promise<void>) => {
        if (ev === 'message') messageCb = cb;
    }),
};

const mockRedis = {
    publish: (...args: unknown[]) => mockPublish(...args),
    duplicate: vi.fn(() => mockSubClient),
};

vi.mock('@src/config/redis.config.js', () => ({
    getRedisClient: () => mockRedis,
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    configSyncLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
    setLogLevel: vi.fn(),
}));

import { dynamicConfig, CONFIG_SYNC_CHANNEL, SYSTEM_DEFAULT_OPERATIONAL_SETTINGS } from '@src/config/dynamic-config.service.js';

describe('DynamicConfigService Full Coverage', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        messageCb = null;
        await dynamicConfig.close();
    });

    afterEach(async () => {
        await dynamicConfig.close();
    });

    it('initialize seeds defaults when isApiServer=true and doc missing', async () => {
        mockConfigFindOne.mockResolvedValueOnce(null);
        mockConfigCreate.mockResolvedValueOnce({});

        await dynamicConfig.initialize(true);
        expect(mockConfigCreate).toHaveBeenCalledOnce();
        expect(mockPublish).toHaveBeenCalledWith(CONFIG_SYNC_CHANNEL, expect.stringContaining('SETTINGS_SEEDED'));

        // Calling initialize again is a no-op
        await dynamicConfig.initialize(true);
        expect(mockConfigFindOne).toHaveBeenCalledTimes(1);
    });

    it('initialize handles existing valid doc, invalid doc, non-apiServer missing doc, and DB errors', async () => {
        mockConfigFindOne.mockResolvedValueOnce({ value: SYSTEM_DEFAULT_OPERATIONAL_SETTINGS });
        await dynamicConfig.initialize(false);
        expect(dynamicConfig.getAll()).toEqual(SYSTEM_DEFAULT_OPERATIONAL_SETTINGS);
        await dynamicConfig.close();

        mockConfigFindOne.mockResolvedValueOnce({ value: { api: { max_batch_req_limit: -5 } } });
        await dynamicConfig.initialize(false);
        expect(dynamicConfig.get('api')).toEqual(SYSTEM_DEFAULT_OPERATIONAL_SETTINGS.api);
        await dynamicConfig.close();

        mockConfigFindOne.mockResolvedValueOnce(null);
        await dynamicConfig.initialize(false);
        expect(mockConfigCreate).not.toHaveBeenCalled();
        await dynamicConfig.close();

        mockConfigFindOne.mockRejectedValueOnce(new Error('db fail'));
        await dynamicConfig.initialize(false);
        expect(dynamicConfig.getAll()).toEqual(SYSTEM_DEFAULT_OPERATIONAL_SETTINGS);
    });

    it('handles Redis pub/sub messages, loadFromDatabase errors, and publishSync errors', async () => {
        mockConfigFindOne.mockResolvedValueOnce(null);
        await dynamicConfig.initialize(false);
        expect(messageCb).toBeTruthy();

        // Ignore other channels
        await messageCb!('other', '{}');
        // Ignore invalid JSON
        await messageCb!(CONFIG_SYNC_CHANNEL, 'bad-json');

        // Valid remote sync message reloads from DB
        mockConfigFindOne.mockResolvedValueOnce({ value: SYSTEM_DEFAULT_OPERATIONAL_SETTINGS });
        await messageCb!(
            CONFIG_SYNC_CHANNEL,
            JSON.stringify({ action: 'SETTINGS_UPDATED', source_instance_id: 'other-inst', timestamp: '' })
        );
        expect(mockConfigFindOne).toHaveBeenCalledTimes(2);

        // loadFromDatabase error branch
        mockConfigFindOne.mockRejectedValueOnce(new Error('reload err'));
        await dynamicConfig.loadFromDatabase();

        // publishSync error branch
        mockPublish.mockRejectedValueOnce(new Error('redis down'));
        mockConfigFindOneAndUpdate.mockResolvedValueOnce({});
        await dynamicConfig.updateSettings({ api: { max_batch_req_limit: 500 } });

        // close handles unsubscribe error
        mockUnsubscribe.mockRejectedValueOnce(new Error('unsub err'));
        await dynamicConfig.close();
    });

    it('handles subscribeToUpdates failure gracefully', async () => {
        mockRedis.duplicate.mockImplementationOnce(() => {
            throw new Error('dup fail');
        });
        mockConfigFindOne.mockResolvedValueOnce(null);
        await expect(dynamicConfig.initialize(false)).resolves.toBeUndefined();
    });
});
