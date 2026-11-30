import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';

const mockGetRedisClient = vi.fn();
vi.mock('@src/config/redis.config.js', () => ({
    getRedisClient: () => mockGetRedisClient(),
}));

const mockListChannelRoutings = vi.fn();
const mockGetChannelRouting = vi.fn();
const mockSetChannelRouting = vi.fn();
const mockDeleteChannelRouting = vi.fn();

vi.mock('@src/plugins/index.js', () => ({
    ChannelRoutingService: {
        listChannelRoutings: () => mockListChannelRoutings(),
        getChannelRouting: (...args: unknown[]) => mockGetChannelRouting(...args),
        setChannelRouting: (...args: unknown[]) => mockSetChannelRouting(...args),
        deleteChannelRouting: (...args: unknown[]) => mockDeleteChannelRouting(...args),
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

import {
    setAppShuttingDown,
    getHealth,
    getLiveness,
    getReadiness,
} from '@src/api/controllers/health.controller.js';
import {
    listChannelRoutings,
    getChannelRouting,
    setChannelRouting,
    deleteChannelRouting,
} from '@src/api/controllers/channel-routing.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Health & Channel Routing Controllers', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        setAppShuttingDown(false);
    });

    describe('health.controller', () => {
        it('returns 503 when shutting down or dependencies unhealthy, and 200 when healthy', async () => {
            setAppShuttingDown(true);
            const res1 = createRes();
            await getHealth({} as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(503);

            const res2 = createRes();
            await getLiveness({} as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(503);

            const res3 = createRes();
            await getReadiness({} as Request, res3);
            expect(res3.status).toHaveBeenCalledWith(503);

            setAppShuttingDown(false);
            mockGetRedisClient.mockImplementationOnce(() => {
                throw new Error('no redis');
            });
            const res4 = createRes();
            await getHealth({} as Request, res4);
            expect(res4.status).toHaveBeenCalledWith(503);

            // Healthy when mongoose readyState === 1 and redis status === 'ready'
            const origReadyState = mongoose.connection.readyState;
            Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
            mockGetRedisClient.mockReturnValue({ status: 'ready' });
            const res5 = createRes();
            await getReadiness({} as Request, res5);
            expect(res5.status).toHaveBeenCalledWith(200);

            const res6 = createRes();
            await getLiveness({} as Request, res6);
            expect(res6.status).toHaveBeenCalledWith(200);

            Object.defineProperty(mongoose.connection, 'readyState', { value: origReadyState, configurable: true });
        });
    });

    describe('channel-routing.controller', () => {
        it('listChannelRoutings covers 200 and 500', async () => {
            mockListChannelRoutings.mockResolvedValueOnce([{ channel: 'email' }]);
            const res1 = createRes();
            await listChannelRoutings({} as Request, res1);
            expect(res1.json).toHaveBeenCalledWith({ routings: [{ channel: 'email' }] });

            mockListChannelRoutings.mockRejectedValueOnce(new Error('db fail'));
            const res2 = createRes();
            await listChannelRoutings({} as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(500);
        });

        it('getChannelRouting covers 200, 404, and 500', async () => {
            mockGetChannelRouting.mockResolvedValueOnce({ channel: 'email' });
            const res1 = createRes();
            await getChannelRouting({ params: { channel: 'email' } } as unknown as Request, res1);
            expect(res1.json).toHaveBeenCalledWith({ routing: { channel: 'email' } });

            mockGetChannelRouting.mockResolvedValueOnce(null);
            const res2 = createRes();
            await getChannelRouting({ params: { channel: 'sms' } } as unknown as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(404);

            mockGetChannelRouting.mockRejectedValueOnce(new Error('err'));
            const res3 = createRes();
            await getChannelRouting({ params: { channel: 'sms' } } as unknown as Request, res3);
            expect(res3.status).toHaveBeenCalledWith(500);
        });

        it('setChannelRouting covers validation, 200, 400, and 500', async () => {
            const res1 = createRes();
            await setChannelRouting({ params: { channel: 'email' }, body: {} } as unknown as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(400);

            const res2 = createRes();
            await setChannelRouting({
                params: { channel: 'email' },
                body: { default_provider_id: 'p1', fallback_provider_ids: 'not-array' },
            } as unknown as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(400);

            const res3 = createRes();
            await setChannelRouting({
                params: { channel: 'email' },
                body: { default_provider_id: 'p1', partitions: 0 },
            } as unknown as Request, res3);
            expect(res3.status).toHaveBeenCalledWith(400);

            mockSetChannelRouting.mockResolvedValueOnce({ channel: 'email' });
            const res4 = createRes();
            await setChannelRouting({
                params: { channel: 'email' },
                body: { default_provider_id: 'p1', fallback_provider_ids: ['p2'], partitions: 6 },
            } as unknown as Request, res4);
            expect(res4.json).toHaveBeenCalled();

            mockSetChannelRouting.mockRejectedValueOnce(new Error('Provider not found'));
            const res5 = createRes();
            await setChannelRouting({
                params: { channel: 'email' },
                body: { default_provider_id: 'p1' },
            } as unknown as Request, res5);
            expect(res5.status).toHaveBeenCalledWith(400);

            mockSetChannelRouting.mockRejectedValueOnce(new Error('unexpected'));
            const res6 = createRes();
            await setChannelRouting({
                params: { channel: 'email' },
                body: { default_provider_id: 'p1' },
            } as unknown as Request, res6);
            expect(res6.status).toHaveBeenCalledWith(500);
        });

        it('deleteChannelRouting covers 200 and 500', async () => {
            mockDeleteChannelRouting.mockResolvedValueOnce(undefined);
            const res1 = createRes();
            await deleteChannelRouting({ params: { channel: 'email' } } as unknown as Request, res1);
            expect(res1.json).toHaveBeenCalled();

            mockDeleteChannelRouting.mockRejectedValueOnce(new Error('db fail'));
            const res2 = createRes();
            await deleteChannelRouting({ params: { channel: 'email' } } as unknown as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(500);
        });
    });
});
