import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';

const mockAlertFind = vi.fn();
const mockAlertFindById = vi.fn();
vi.mock('@src/database/models/alert.models.js', () => ({
    default: {
        find: () => ({ sort: () => ({ limit: () => mockAlertFind() }) }),
        findById: (...args: unknown[]) => mockAlertFindById(...args),
    },
}));

const mockNotifFindById = vi.fn();
vi.mock('@src/database/models/notification.models.js', () => ({
    default: {
        findById: (...args: unknown[]) => mockNotifFindById(...args),
    },
}));

const mockOutboxCreate = vi.fn().mockResolvedValue({});
vi.mock('@src/database/models/outbox.models.js', () => ({
    default: {
        create: (...args: unknown[]) => mockOutboxCreate(...args),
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
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { bulkResolveAlerts, resolveAlert } from '@src/api/controllers/alerts.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Alerts Controller Bulk & Error Branches', () => {
    const validId = new mongoose.Types.ObjectId().toString();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('bulkResolveAlerts handles empty alerts, success with appendWarning, missing notif, transaction failure, and 500', async () => {
        mockAlertFind.mockResolvedValueOnce([]);
        const res1 = createRes();
        await bulkResolveAlerts({ body: {} } as Request, res1);
        expect(res1.json).toHaveBeenCalledWith(expect.objectContaining({ resolved: 0 }));

        const mockSession = {
            withTransaction: vi.fn(async (fn: () => Promise<void>) => await fn()),
            endSession: vi.fn().mockResolvedValue(undefined),
        };
        const startSessionSpy = vi.spyOn(mongoose, 'startSession').mockResolvedValue(mockSession as never);

        const alert1 = { _id: 'a1', notification_id: 'n1', resolved: false, save: vi.fn() };
        const alert2 = { _id: 'a2', notification_id: 'n2', resolved: false, save: vi.fn() };
        const alert3 = { _id: 'a3', notification_id: 'n3', resolved: false, save: vi.fn() };
        mockAlertFind.mockResolvedValueOnce([alert1, alert2, alert3]);

        mockNotifFindById
            .mockResolvedValueOnce({
                _id: 'n1',
                request_id: 'r1',
                client_id: 'c1',
                channel: 'email',
                recipient: {},
                content: { email: { message: 'Hello' } },
                webhook_url: 'https://cb',
                retry_count: 0,
                markModified: vi.fn(),
                save: vi.fn(),
            })
            .mockResolvedValueOnce(null)
            .mockRejectedValueOnce(new Error('tx err'));

        const res2 = createRes();
        await bulkResolveAlerts({ body: { appendWarning: true, limit: 10 } } as Request, res2);
        expect(res2.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, resolved: 1, failed: 2 }));

        // Outer 500
        mockAlertFind.mockImplementationOnce(() => { throw new Error('db fail'); });
        const res3 = createRes();
        await bulkResolveAlerts({ body: {} } as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);

        startSessionSpy.mockRestore();
    });

    it('resolveAlert handles outer 500 error', async () => {
        mockAlertFindById.mockRejectedValueOnce(new Error('db fail'));
        const res = createRes();
        await resolveAlert({ params: { id: validId }, body: {} } as unknown as Request, res);
        expect(res.status).toHaveBeenCalledWith(500);
    });
});
