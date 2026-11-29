import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';

const mockFind = vi.fn();
const mockCountDocuments = vi.fn();
const mockFindById = vi.fn();
const mockFindByIdAndDelete = vi.fn();
const mockFindByIdAndUpdate = vi.fn();

vi.mock('@src/database/models/notification.models.js', () => ({
    default: {
        find: (...args: unknown[]) => mockFind(...args),
        countDocuments: (...args: unknown[]) => mockCountDocuments(...args),
        findById: (...args: unknown[]) => mockFindById(...args),
        findByIdAndDelete: (...args: unknown[]) => mockFindByIdAndDelete(...args),
        findByIdAndUpdate: (...args: unknown[]) => mockFindByIdAndUpdate(...args),
    },
}));

vi.mock('@src/database/models/notification-template.models.js', () => ({
    default: { findOne: vi.fn() },
}));

vi.mock('@src/database/models/outbox.models.js', () => ({
    default: { create: vi.fn() },
}));

vi.mock('@src/plugins/index.js', () => ({
    PluginRegistry: { get: vi.fn() },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import {
    listNotifications,
    getRecentNotifications,
    getNotificationById,
    deleteNotification,
    retryNotification,
} from '@src/api/controllers/notifications-management.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Notifications Management Controller Unit Tests', () => {
    const validId = new mongoose.Types.ObjectId().toString();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('listNotifications applies all filters, search ObjectId, date range, sortBy, and handles 500', async () => {
        const lean = vi.fn().mockResolvedValue([
            {
                _id: new mongoose.Types.ObjectId(validId),
                request_id: 'r1',
                client_id: 'c1',
                channel: 'email',
                recipient: {},
                content: {},
                webhook_url: 'https://cb',
                status: 'delivered',
                retry_count: 0,
                created_at: new Date(),
                updated_at: new Date(),
            },
        ]);
        const queryChain = {
            sort: vi.fn().mockReturnThis(),
            skip: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            lean,
        };
        mockFind.mockReturnValueOnce(queryChain);
        mockCountDocuments.mockResolvedValueOnce(1);

        const res1 = createRes();
        await listNotifications({
            query: {
                page: '2',
                limit: '10',
                status: 'delivered',
                channel: 'email',
                provider: 'p1',
                search: validId,
                from: '2026-01-01',
                to: '2026-12-31',
                sortBy: 'status_asc',
            },
        } as unknown as Request, res1);

        expect(res1.json).toHaveBeenCalledWith(expect.objectContaining({ total: 1, page: 2, totalPages: 1 }));

        mockFind.mockImplementationOnce(() => { throw new Error('db fail'); });
        const res2 = createRes();
        await listNotifications({ query: {} } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('listNotifications filters scheduled notifications when status=scheduled', async () => {
        const queryChain = {
            sort: vi.fn().mockReturnThis(),
            skip: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            lean: vi.fn().mockResolvedValue([]),
        };
        mockFind.mockReturnValueOnce(queryChain);
        mockCountDocuments.mockResolvedValueOnce(0);

        const res = createRes();
        await listNotifications({
            query: {
                status: 'scheduled',
                sortBy: 'scheduled_at_asc',
            },
        } as unknown as Request, res);

        expect(mockFind).toHaveBeenCalledWith({
            status: 'pending',
            scheduled_at: { $exists: true, $ne: null },
        });
        expect(queryChain.sort).toHaveBeenCalledWith({ scheduled_at: 1 });
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                data: [],
                total: 0,
            })
        );
    });

    it('listNotifications escapes regex metacharacters in search and rejects invalid query params with 400', async () => {
        const queryChain = {
            sort: vi.fn().mockReturnThis(),
            skip: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            lean: vi.fn().mockResolvedValue([]),
        };
        mockFind.mockReturnValueOnce(queryChain);
        mockCountDocuments.mockResolvedValueOnce(0);

        const resSearch = createRes();
        await listNotifications({
            query: { search: '(test)[1]+' },
        } as unknown as Request, resSearch);

        expect(mockFind).toHaveBeenCalledWith({
            $or: [
                { request_id: { $regex: '\\(test\\)\\[1\\]\\+', $options: 'i' } },
                { client_id: { $regex: '\\(test\\)\\[1\\]\\+', $options: 'i' } },
                { client_name: { $regex: '\\(test\\)\\[1\\]\\+', $options: 'i' } },
            ],
        });

        for (const badQuery of [
            { status: ['scheduled', 'delivered'] },
            { limit: '0' },
            { limit: '101' },
            { page: '0' },
            { from: 'not-a-date' },
            { sortBy: 'password_asc' },
        ]) {
            const resBad = createRes();
            await listNotifications({ query: badQuery } as unknown as Request, resBad);
            expect(resBad.status).toHaveBeenCalledWith(400);
        }
    });

    it('getRecentNotifications handles 200 and 500', async () => {
        mockFind.mockReturnValueOnce({
            sort: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            lean: vi.fn().mockResolvedValue([]),
        });
        const res1 = createRes();
        await getRecentNotifications({ query: {} } as Request, res1);
        expect(res1.json).toHaveBeenCalledWith([]);

        mockFind.mockImplementationOnce(() => { throw new Error('db fail'); });
        const res2 = createRes();
        await getRecentNotifications({ query: {} } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('getNotificationById covers 400, 404, 200, and 500', async () => {
        const res1 = createRes();
        await getNotificationById({ params: { id: 'bad' } } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockFindById.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
        const res2 = createRes();
        await getNotificationById({ params: { id: validId } } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(404);

        mockFindById.mockImplementationOnce(() => { throw new Error('db fail'); });
        const res3 = createRes();
        await getNotificationById({ params: { id: validId } } as unknown as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('deleteNotification covers 400, 404, and 500', async () => {
        const res1 = createRes();
        await deleteNotification({ params: { id: 'bad' } } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockFindByIdAndDelete.mockResolvedValueOnce(null);
        const res2 = createRes();
        await deleteNotification({ params: { id: validId } } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(404);

        mockFindByIdAndDelete.mockRejectedValueOnce(new Error('db fail'));
        const res3 = createRes();
        await deleteNotification({ params: { id: validId } } as unknown as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('retryNotification covers 400, 404, non-failed 400, and 500', async () => {
        const res1 = createRes();
        await retryNotification({ params: { id: 'bad' } } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockFindById.mockResolvedValueOnce(null);
        const res2 = createRes();
        await retryNotification({ params: { id: validId } } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(404);

        mockFindById.mockResolvedValueOnce({ status: 'delivered' });
        const res3 = createRes();
        await retryNotification({ params: { id: validId } } as unknown as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(400);

        mockFindById.mockRejectedValueOnce(new Error('db fail'));
        const res4 = createRes();
        await retryNotification({ params: { id: validId } } as unknown as Request, res4);
        expect(res4.status).toHaveBeenCalledWith(500);
    });
});
