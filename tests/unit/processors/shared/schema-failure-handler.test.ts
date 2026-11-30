import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';

const mockSetFailed = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/processors/shared/idempotency.js', () => ({
    setFailed: (...args: unknown[]) => mockSetFailed(...args),
}));

const mockPublishStatus = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/processors/shared/status.producer.js', () => ({
    publishStatus: (...args: unknown[]) => mockPublishStatus(...args),
}));

const mockSendAlert = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/admin-alerts/admin-alert.service.js', () => ({
    AdminAlertService: {
        sendAlert: (...args: unknown[]) => mockSendAlert(...args),
    },
}));

vi.mock('@src/processors/unified/unified.logger.js', () => ({
    unifiedProcessorLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { handleSchemaValidationFailure } from '@src/processors/shared/schema-failure-handler.js';

describe('handleSchemaValidationFailure', () => {
    const schema = z.object({ email: z.string().email() });
    const parsed = schema.safeParse({ email: 'not-an-email' });
    const zodErr = !parsed.success ? parsed.error : (() => { throw new Error('expected failure'); })();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('marks failed in Redis, sends alert, and publishes status when request_id and client_id exist', async () => {
        await handleSchemaValidationFailure(
            'notif-1',
            'email',
            { request_id: 'req-1', client_id: 'client-1', retry_count: 2, webhook_url: 'https://cb.test' },
            zodErr,
            'default provider'
        );

        expect(mockSetFailed).toHaveBeenCalledWith('notif-1', 2);
        expect(mockSendAlert).toHaveBeenCalledOnce();
        expect(mockPublishStatus).toHaveBeenCalledWith(
            expect.objectContaining({
                notification_id: 'notif-1',
                request_id: 'req-1',
                client_id: 'client-1',
                channel: 'email',
                retry_count: 2,
            })
        );
    });

    it('skips publishing status when request_id or client_id is missing', async () => {
        await handleSchemaValidationFailure('notif-2', 'sms', {}, zodErr);

        expect(mockSetFailed).toHaveBeenCalledWith('notif-2', 0);
        expect(mockPublishStatus).not.toHaveBeenCalled();
    });

    it('catches errors without throwing', async () => {
        mockSetFailed.mockRejectedValueOnce(new Error('redis error'));
        await expect(
            handleSchemaValidationFailure('notif-3', 'email', { request_id: 'r', client_id: 'c' }, zodErr)
        ).resolves.toBeUndefined();
    });
});
