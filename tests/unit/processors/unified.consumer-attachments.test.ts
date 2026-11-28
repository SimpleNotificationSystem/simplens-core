import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';

let eachMessageFn: ((payload: unknown) => Promise<void>) | null = null;
const mockCommitOffsets = vi.fn().mockResolvedValue(undefined);

const mockConsumer = {
    events: {
        CRASH: 'consumer.crash',
        STOP: 'consumer.stop',
        DISCONNECT: 'consumer.disconnect',
        CONNECT: 'consumer.connect',
    },
    on: vi.fn(),
    connect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockResolvedValue(undefined),
    run: vi.fn(async ({ eachMessage }: { eachMessage: (p: unknown) => Promise<void> }) => {
        eachMessageFn = eachMessage;
    }),
    stop: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    commitOffsets: (...args: unknown[]) => mockCommitOffsets(...args),
};

vi.mock('@src/config/kafka.config.js', () => ({
    kafka: { consumer: vi.fn(() => mockConsumer) },
    ensureChannelTopic: vi.fn().mockResolvedValue(undefined),
}));

const mockTryAcquireProcessingLock = vi.fn();
const mockSetDelivered = vi.fn();
const mockSetFailed = vi.fn();
const mockSetRateLimited = vi.fn();
vi.mock('@src/processors/shared/idempotency.js', () => ({
    tryAcquireProcessingLock: (...args: unknown[]) => mockTryAcquireProcessingLock(...args),
    setDelivered: (...args: unknown[]) => mockSetDelivered(...args),
    setFailed: (...args: unknown[]) => mockSetFailed(...args),
    setRateLimited: (...args: unknown[]) => mockSetRateLimited(...args),
}));

const mockConsumeToken = vi.fn();
vi.mock('@src/processors/shared/rate-limiter.js', () => ({
    consumeToken: (...args: unknown[]) => mockConsumeToken(...args),
}));

const mockPublishStatus = vi.fn();
vi.mock('@src/processors/shared/status.producer.js', () => ({
    publishStatus: (...args: unknown[]) => mockPublishStatus(...args),
}));

const mockPublishDelayed = vi.fn();
vi.mock('@src/processors/shared/delayed.producer.js', () => ({
    publishDelayed: (...args: unknown[]) => mockPublishDelayed(...args),
    buildDelayedPayloadGeneric: vi.fn((p: unknown) => p),
}));

const mockStatusOutboxCreate = vi.fn();
vi.mock('@src/database/models/status-outbox.models.js', () => ({
    default: { create: (...args: unknown[]) => mockStatusOutboxCreate(...args) },
}));

const mockDownloadFile = vi.fn();
vi.mock('@src/storage/storage.service.js', () => ({
    StorageService: { downloadFile: (...args: unknown[]) => mockDownloadFile(...args) },
}));

const mockSendWithFallback = vi.fn();
const mockGetProvider = vi.fn();
vi.mock('@src/plugins/index.js', () => ({
    PluginRegistry: {
        getDefaultProviderId: vi.fn().mockReturnValue('p1'),
        getFallbackProviderIds: vi.fn().mockReturnValue([]),
        get: (...args: unknown[]) => mockGetProvider(...args),
        getDefaultProvider: (...args: unknown[]) => mockGetProvider(...args),
    },
    sendWithFallback: (...args: unknown[]) => mockSendWithFallback(...args),
    getProviderCascade: vi.fn().mockReturnValue(['p1']),
    resolveFallbackProviderId: vi.fn().mockReturnValue(undefined),
    validateNotificationForProvider: vi.fn(),
}));

vi.mock('@src/admin-alerts/admin-alert.service.js', () => ({
    AdminAlertService: { sendAlert: vi.fn() },
}));

vi.mock('@src/processors/unified/unified.logger.js', () => ({
    unifiedProcessorLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import { startUnifiedConsumer, stopAllConsumers } from '@src/processors/unified/unified.consumer.js';

describe('Unified Consumer Attachments & Ghost Delivery Coverage', () => {
    const validSchema = z.object({
        notification_id: z.string(),
        request_id: z.string(),
        client_id: z.string(),
        channel: z.string(),
        provider: z.string().optional(),
        recipient: z.record(z.string(), z.unknown()),
        content: z.record(z.string(), z.unknown()),
        webhook_url: z.string(),
        retry_count: z.number().default(0),
        created_at: z.coerce.date(),
    });

    beforeEach(async () => {
        vi.clearAllMocks();
        await stopAllConsumers();
        mockGetProvider.mockReturnValue({
            getNotificationSchema: () => validSchema,
            manifest: { name: 'p1', channel: 'email' },
        });
        mockTryAcquireProcessingLock.mockResolvedValue({ canProcess: true, isRetry: false });
        mockConsumeToken.mockResolvedValue({ allowed: true });
    });

    it('handles non-retryable and retryable attachment resolution failures, and ghost delivery fallback', async () => {
        await startUnifiedConsumer('email');

        const basePayload = {
            notification_id: '507f1f77bcf86cd799439011',
            request_id: 'r1',
            client_id: 'c1',
            channel: 'email',
            recipient: { email: 'a@b.com' },
            content: {
                message: 'hi',
                attachments: [{ id: 'f1', filename: 'a.txt' }],
            },
            webhook_url: 'https://cb',
            retry_count: 0,
            created_at: new Date().toISOString(),
        };

        // 1. Non-retryable attachment failure (ATTACHMENTS_DISABLED)
        mockGetProvider.mockReturnValueOnce({
            getNotificationSchema: () => validSchema,
            manifest: { name: 'p1', channel: 'email' },
        }).mockReturnValueOnce({
            getNotificationSchema: () => validSchema,
            getFileAttachmentConfig: () => ({ enabled: false }),
            manifest: { name: 'p1', channel: 'email' },
        });
        await eachMessageFn!({
            topic: 'email_notification',
            partition: 0,
            message: { offset: '1', value: Buffer.from(JSON.stringify(basePayload)) },
        });
        expect(mockSetFailed).toHaveBeenCalled();
        expect(mockPublishStatus).toHaveBeenCalled();

        // 2. Retryable attachment failure (storage timeout)
        mockDownloadFile.mockRejectedValueOnce(new Error('S3 timeout'));
        await eachMessageFn!({
            topic: 'email_notification',
            partition: 0,
            message: { offset: '2', value: Buffer.from(JSON.stringify(basePayload)) },
        });
        expect(mockPublishDelayed).toHaveBeenCalled();

        // 3. Successful delivery with Redis error + Kafka status error + status_outbox fallback
        mockDownloadFile.mockResolvedValueOnce({
            attachment: { file_id: 'f1', filename: 'a.txt', mime_type: 'text/plain', size: 2, storage_key: 'k1' },
            download: { buffer: Buffer.from('ok') },
            provider: { getUrl: vi.fn().mockResolvedValue('https://signed') },
        });
        mockSendWithFallback.mockResolvedValueOnce({ success: true, provider: 'p1', messageId: 'm1', attempts: [] });
        mockSetDelivered.mockRejectedValueOnce(new Error('redis down'));
        mockPublishStatus.mockRejectedValueOnce(new Error('kafka down'));
        mockStatusOutboxCreate.mockRejectedValueOnce(new Error('mongo down'));

        await eachMessageFn!({
            topic: 'email_notification',
            partition: 0,
            message: { offset: '3', value: Buffer.from(JSON.stringify(basePayload)) },
        });
        expect(mockCommitOffsets).toHaveBeenCalled();

        // 4. Rate-limit cascade failover: first provider rate-limited, second allowed
        const noAttachPayload = {
            ...basePayload,
            content: { message: 'hi' },
        };
        const { getProviderCascade } = await import('@src/plugins/index.js');
        vi.mocked(getProviderCascade).mockReturnValueOnce(['p1', 'p2']);
        mockConsumeToken
            .mockResolvedValueOnce({ allowed: false, retryAfterMs: 2000 })
            .mockResolvedValueOnce({ allowed: true });
        mockSendWithFallback.mockResolvedValueOnce({ success: true, provider: 'p2', messageId: 'm2', attempts: [] });

        await eachMessageFn!({
            topic: 'email_notification',
            partition: 0,
            message: { offset: '4', value: Buffer.from(JSON.stringify(noAttachPayload)) },
        });
        expect(mockSetDelivered).toHaveBeenCalled();

        // 5. All cascade providers rate-limited -> setRateLimited + publishDelayed
        vi.mocked(getProviderCascade).mockReturnValueOnce(['p1']);
        mockConsumeToken.mockResolvedValueOnce({ allowed: false, retryAfterMs: 1500 });
        await eachMessageFn!({
            topic: 'email_notification',
            partition: 0,
            message: { offset: '5', value: Buffer.from(JSON.stringify(noAttachPayload)) },
        });
        expect(mockSetRateLimited).toHaveBeenCalled();
        expect(mockPublishDelayed).toHaveBeenCalled();

        // 6. All cascade providers rate-limited and retry_count >= MAX_RETRY_COUNT -> setFailed + publishStatus
        vi.mocked(getProviderCascade).mockReturnValueOnce(['p1']);
        mockConsumeToken.mockResolvedValueOnce({ allowed: false, retryAfterMs: 1500 });
        await eachMessageFn!({
            topic: 'email_notification',
            partition: 0,
            message: { offset: '6', value: Buffer.from(JSON.stringify({ ...noAttachPayload, retry_count: 99 })) },
        });
        expect(mockSetFailed).toHaveBeenCalled();
        expect(mockPublishStatus).toHaveBeenCalled();

        // 7. Retryable provider failure under MAX_RETRY_COUNT -> setFailed + publishDelayed
        vi.mocked(getProviderCascade).mockReturnValueOnce(['p1']);
        mockConsumeToken.mockResolvedValueOnce({ allowed: true });
        mockSendWithFallback.mockResolvedValueOnce({
            success: false,
            provider: 'p1',
            error: { code: 'TEMP', message: 'try again', retryable: true },
            attempts: [],
        });
        await eachMessageFn!({
            topic: 'email_notification',
            partition: 0,
            message: { offset: '7', value: Buffer.from(JSON.stringify(noAttachPayload)) },
        });
        expect(mockPublishDelayed).toHaveBeenCalled();
    });
});
