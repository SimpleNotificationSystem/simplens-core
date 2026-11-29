import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const mockAggregate = vi.fn();
vi.mock('@src/database/models/notification.models.js', () => ({
    default: {
        aggregate: (...args: unknown[]) => mockAggregate(...args),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { getDashboardStats, getDashboardTrends } from '@src/api/controllers/dashboard.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Dashboard Controller Full Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('getDashboardStats handles empty aggregation, populated aggregation, and 500 error', async () => {
        mockAggregate.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
        const res1 = createRes();
        await getDashboardStats({} as Request, res1);
        expect(res1.json).toHaveBeenCalledWith({
            total: 0,
            pending: 0,
            scheduled: 0,
            processing: 0,
            delivered: 0,
            failed: 0,
            byChannel: {},
        });

        mockAggregate
            .mockResolvedValueOnce([{ total: 10, pending: 3, scheduled: 2, processing: 2, delivered: 4, failed: 1 }])
            .mockResolvedValueOnce([{ _id: 'email', count: 7 }, { _id: null, count: 3 }]);
        const res2 = createRes();
        await getDashboardStats({} as Request, res2);
        expect(res2.json).toHaveBeenCalledWith({
            total: 10,
            pending: 3,
            scheduled: 2,
            processing: 2,
            delivered: 4,
            failed: 1,
            byChannel: { email: 7 },
        });

        mockAggregate.mockRejectedValueOnce(new Error('db fail'));
        const res3 = createRes();
        await getDashboardStats({} as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('getDashboardTrends handles 24h, 7d, 30d periods and 500 error', async () => {
        for (const period of ['24h', '7d', '30d']) {
            mockAggregate.mockResolvedValueOnce([
                { _id: { time: 1700000000000, status: 'delivered' }, count: 5 },
            ]);
            const res = createRes();
            await getDashboardTrends({ query: { period } } as unknown as Request, res);
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    period,
                    data: [{ time: 1700000000000, status: 'delivered', count: 5 }],
                })
            );
        }

        mockAggregate.mockRejectedValueOnce(new Error('agg fail'));
        const resErr = createRes();
        await getDashboardTrends({ query: {} } as Request, resErr);
        expect(resErr.status).toHaveBeenCalledWith(500);
    });
});
