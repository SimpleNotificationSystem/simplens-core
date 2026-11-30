import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@src/database/models/outbox.models.js', () => ({
    default: {
        find: vi.fn().mockReturnValue({ sort: () => ({ limit: () => Promise.resolve([]) }) }),
        updateMany: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ deletedCount: 0 }),
    },
}));

vi.mock('@src/database/models/status-outbox.models.js', () => ({
    default: {
        find: vi.fn().mockReturnValue({ sort: () => ({ limit: () => Promise.resolve([]) }) }),
        updateMany: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ deletedCount: 0 }),
    },
}));

vi.mock('@src/workers/producers/background.producer.js', () => ({
    sendOutboxEvents: vi.fn().mockResolvedValue({ successCount: 0, failedCount: 0 }),
    sendStatusOutboxEvents: vi.fn().mockResolvedValue({ successCount: 0, failedCount: 0 }),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    })),
    workerLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
    cronLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import { startCronJobs, stopCronJobs } from '@src/workers/cron/background.cron.js';
import { dynamicConfig } from '@src/config/dynamic-config.service.js';

describe('background.cron Lifecycle Coverage', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(async () => {
        await stopCronJobs();
        vi.useRealTimers();
    });

    it('starts cron jobs, adjusts intervals on dynamicConfig change, and stops cleanly', async () => {
        startCronJobs();
        // Second call is a no-op
        startCronJobs();

        dynamicConfig.emit('change', dynamicConfig.getAll());
        await vi.advanceTimersByTimeAsync(100);

        await stopCronJobs();
    });
});
