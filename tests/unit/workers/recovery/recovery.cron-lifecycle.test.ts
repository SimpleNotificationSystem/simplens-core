import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@src/database/models/notification.models.js', () => ({
    default: {
        find: vi.fn().mockReturnValue({ limit: () => ({ lean: () => Promise.resolve([]) }) }),
        updateMany: vi.fn().mockResolvedValue({ modifiedCount: 0 }),
    },
}));

vi.mock('@src/database/models/outbox.models.js', () => ({
    default: {
        find: vi.fn().mockReturnValue({ limit: () => ({ lean: () => Promise.resolve([]) }) }),
    },
}));

vi.mock('@src/database/models/alert.models.js', () => ({
    default: {
        find: vi.fn().mockReturnValue({ limit: () => ({ lean: () => Promise.resolve([]) }) }),
        deleteMany: vi.fn().mockResolvedValue({ deletedCount: 0 }),
    },
}));

vi.mock('@src/database/models/status-outbox.models.js', () => ({
    default: {
        find: vi.fn().mockReturnValue({ limit: () => ({ lean: () => Promise.resolve([]) }) }),
        deleteMany: vi.fn().mockResolvedValue({ deletedCount: 0 }),
    },
}));

vi.mock('@src/database/models/file-attachment.models.js', () => ({
    default: {
        find: vi.fn().mockReturnValue({ limit: () => ({ lean: () => Promise.resolve([]) }) }),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() })),
    recoveryLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() },
    cronLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() },
}));

import {
    startRecoveryCron,
    stopRecoveryCron,
    isRecoveryCronRunning,
    setHealthChecker,
} from '@src/workers/recovery/recovery.cron.js';
import { dynamicConfig } from '@src/config/dynamic-config.service.js';

describe('recovery.cron Lifecycle Coverage', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(async () => {
        await stopRecoveryCron();
        vi.useRealTimers();
    });

    it('handles healthChecker unhealthy state, start/stop lifecycle, and dynamicConfig changes', async () => {
        setHealthChecker(async () => ({ healthy: false, mongo: false, redis: false }));
        startRecoveryCron();
        await vi.advanceTimersByTimeAsync(50);
        await stopRecoveryCron();

        setHealthChecker(async () => ({ healthy: true, mongo: true, redis: true }));

        startRecoveryCron();
        expect(isRecoveryCronRunning()).toBe(true);
        // Second call is a no-op
        startRecoveryCron();

        dynamicConfig.emit('change', dynamicConfig.getAll());
        await vi.advanceTimersByTimeAsync(50);

        await stopRecoveryCron();
        expect(isRecoveryCronRunning()).toBe(false);
    });
});
