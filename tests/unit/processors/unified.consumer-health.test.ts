import { describe, it, expect, vi, beforeEach } from 'vitest';

const eventHandlers: Record<string, (...args: unknown[]) => void> = {};
let eachMessageFn: ((payload: unknown) => Promise<void>) | null = null;
const mockConnect = vi.fn().mockResolvedValue(undefined);
const mockSubscribe = vi.fn().mockResolvedValue(undefined);
const mockStop = vi.fn().mockResolvedValue(undefined);
const mockDisconnect = vi.fn().mockResolvedValue(undefined);
const mockCommitOffsets = vi.fn().mockResolvedValue(undefined);

const mockConsumer = {
    events: {
        CRASH: 'consumer.crash',
        STOP: 'consumer.stop',
        DISCONNECT: 'consumer.disconnect',
        CONNECT: 'consumer.connect',
    },
    on: vi.fn((ev: string, cb: (...args: unknown[]) => void) => {
        eventHandlers[ev] = cb;
    }),
    connect: () => mockConnect(),
    subscribe: (...args: unknown[]) => mockSubscribe(...args),
    run: vi.fn(async ({ eachMessage }: { eachMessage: (p: unknown) => Promise<void> }) => {
        eachMessageFn = eachMessage;
    }),
    stop: () => mockStop(),
    disconnect: () => mockDisconnect(),
    commitOffsets: (...args: unknown[]) => mockCommitOffsets(...args),
};

vi.mock('@src/config/kafka.config.js', () => ({
    kafka: {
        consumer: vi.fn(() => mockConsumer),
    },
    ensureChannelTopic: vi.fn().mockResolvedValue(undefined),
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
    },
}));

import {
    startUnifiedConsumer,
    stopUnifiedConsumer,
    stopAllConsumers,
    getActiveConsumerChannels,
    areUnifiedConsumersHealthy,
} from '@src/processors/unified/unified.consumer.js';

describe('Unified Consumer Lifecycle & Health Coverage', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        await stopAllConsumers();
    });

    it('starts consumer, handles lifecycle events, health checks, and stops cleanly', async () => {
        expect(areUnifiedConsumersHealthy()).toEqual({ healthy: true, details: {} });

        await startUnifiedConsumer('email');
        expect(getActiveConsumerChannels()).toContain('email');
        expect(areUnifiedConsumersHealthy(['email']).healthy).toBe(true);
        expect(areUnifiedConsumersHealthy(['sms']).healthy).toBe(false);
        expect(areUnifiedConsumersHealthy(['email'], -1).details.email.error).toContain('Heartbeat stalled');

        // Calling start again when already running is a no-op
        await startUnifiedConsumer('email');
        expect(mockConnect).toHaveBeenCalledTimes(1);

        // Trigger CRASH event
        eventHandlers['consumer.crash']?.({ payload: { error: new Error('broker crash'), restart: false } });
        expect(areUnifiedConsumersHealthy(['email']).details.email.crashed).toBe(true);

        // Trigger CONNECT event restores running
        eventHandlers['consumer.connect']?.();
        // Trigger STOP and DISCONNECT
        eventHandlers['consumer.stop']?.();
        expect(areUnifiedConsumersHealthy(['email']).details.email.running).toBe(false);
        eventHandlers['consumer.disconnect']?.();

        // Test eachMessage with null message (hits catch or returns false)
        await eachMessageFn?.({
            topic: 'email_notification',
            partition: 0,
            message: { value: null, offset: '5' },
        });

        await stopAllConsumers();
        expect(getActiveConsumerChannels()).toEqual([]);

        // Stopping non-existent consumer is a no-op
        await stopUnifiedConsumer('missing');
    });

    it('handles error during stopUnifiedConsumer', async () => {
        await startUnifiedConsumer('sms');
        mockStop.mockRejectedValueOnce(new Error('stop err'));
        await stopUnifiedConsumer('sms');
    });
});
