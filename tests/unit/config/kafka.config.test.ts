import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockConnect = vi.fn().mockResolvedValue(undefined);
const mockDisconnect = vi.fn().mockResolvedValue(undefined);
const mockListTopics = vi.fn();
const mockFetchTopicMetadata = vi.fn();
const mockCreatePartitions = vi.fn().mockResolvedValue(undefined);
const mockCreateTopics = vi.fn().mockResolvedValue(true);

vi.mock('kafkajs', () => ({
    Kafka: vi.fn(function () {
        return {
            admin: () => ({
                connect: () => mockConnect(),
                disconnect: () => mockDisconnect(),
                listTopics: () => mockListTopics(),
                fetchTopicMetadata: (...args: unknown[]) => mockFetchTopicMetadata(...args),
                createPartitions: (...args: unknown[]) => mockCreatePartitions(...args),
                createTopics: (...args: unknown[]) => mockCreateTopics(...args),
            }),
        };
    }),
}));

const mockGetConfiguredChannels = vi.fn();
vi.mock('@src/plugins/index.js', () => ({
    getConfiguredChannels: () => mockGetConfiguredChannels(),
}));

const mockRoutingFind = vi.fn();
vi.mock('@src/database/models/channel-routing.models.js', () => ({
    default: { find: (...args: unknown[]) => mockRoutingFind(...args) },
}));

vi.mock('@src/admin-alerts/admin-alert.service.js', () => ({
    AdminAlertService: { sendAlert: vi.fn() },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    producerLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import {
    buildKafkaTopics,
    buildKafkaTopicsFromDatabase,
    createTopics,
    ensureChannelTopic,
    expandTopicPartitions,
} from '@src/config/kafka.config.js';

describe('kafka.config', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('buildKafkaTopics includes core and configured channels', () => {
        mockGetConfiguredChannels.mockReturnValueOnce([]);
        const coreOnly = buildKafkaTopics();
        expect(coreOnly.length).toBe(2);

        mockGetConfiguredChannels.mockReturnValueOnce(['email']);
        const withEmail = buildKafkaTopics();
        expect(withEmail.some((t) => t.topic.includes('email'))).toBe(true);
    });

    it('buildKafkaTopicsFromDatabase loads from DB and falls back on empty or error', async () => {
        mockRoutingFind.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue([{ channel: 'sms', partitions: 4 }]),
        });
        const dbTopics = await buildKafkaTopicsFromDatabase();
        expect(dbTopics.some((t) => t.topic.includes('sms') && t.numPartitions === 4)).toBe(true);

        mockRoutingFind.mockImplementationOnce(() => {
            throw new Error('db err');
        });
        mockGetConfiguredChannels.mockReturnValueOnce([]);
        const fallback = await buildKafkaTopicsFromDatabase();
        expect(fallback.length).toBe(2);
    });

    it('createTopics handles new topics, partition expansion, partition decrease notice, and errors', async () => {
        mockListTopics.mockResolvedValueOnce(['existing-a', 'existing-b']);
        mockFetchTopicMetadata.mockResolvedValueOnce({
            topics: [
                { name: 'existing-a', partitions: [{ id: 0 }] },
                { name: 'existing-b', partitions: [{ id: 0 }, { id: 1 }, { id: 2 }] },
            ],
        });

        await createTopics([
            { topic: 'existing-a', numPartitions: 3, replicationFactor: 1 },
            { topic: 'existing-b', numPartitions: 1, replicationFactor: 1 },
            { topic: 'new-topic', numPartitions: 2, replicationFactor: 1 },
        ]);

        expect(mockCreatePartitions).toHaveBeenCalledWith({
            topicPartitions: [{ topic: 'existing-a', count: 3 }],
        });
        expect(mockCreateTopics).toHaveBeenCalledWith(
            expect.objectContaining({
                topics: [{ topic: 'new-topic', numPartitions: 2, replicationFactor: 1 }],
            })
        );
        expect(mockDisconnect).toHaveBeenCalled();

        // All topics already exist
        mockListTopics.mockResolvedValueOnce(['t1']);
        mockFetchTopicMetadata.mockResolvedValueOnce({
            topics: [{ name: 't1', partitions: [{ id: 0 }] }],
        });
        await createTopics([{ topic: 't1', numPartitions: 1, replicationFactor: 1 }]);

        // Error path
        mockListTopics.mockRejectedValueOnce(new Error('kafka down'));
        await expect(createTopics([{ topic: 't1', numPartitions: 1, replicationFactor: 1 }])).rejects.toThrow('kafka down');
    });

    it('ensureChannelTopic and expandTopicPartitions handle create, expand, equal, and decrease', async () => {
        mockListTopics.mockResolvedValueOnce([]);
        await ensureChannelTopic('email', 6);
        expect(mockCreateTopics).toHaveBeenCalled();

        // Topic missing -> create
        mockFetchTopicMetadata.mockResolvedValueOnce({ topics: [] });
        expect(await expandTopicPartitions('push', 4)).toEqual({ previous: 0, current: 4 });

        // Topic exists with fewer partitions -> expand
        mockFetchTopicMetadata.mockResolvedValueOnce({
            topics: [{ name: 'push_notification', partitions: [{ id: 0 }] }],
        });
        expect(await expandTopicPartitions('push', 3)).toEqual({ previous: 1, current: 3 });

        // Topic exists with equal partitions -> unchanged
        mockFetchTopicMetadata.mockResolvedValueOnce({
            topics: [{ name: 'push_notification', partitions: [{ id: 0 }, { id: 1 }] }],
        });
        expect(await expandTopicPartitions('push', 2)).toEqual({ previous: 2, current: 2 });

        // Topic exists with more partitions -> throws
        mockFetchTopicMetadata.mockResolvedValueOnce({
            topics: [{ name: 'push_notification', partitions: [{ id: 0 }, { id: 1 }, { id: 2 }] }],
        });
        await expect(expandTopicPartitions('push', 1)).rejects.toThrow('cannot be decreased');
    });
});
