import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const mockFind = vi.fn();
const mockCreate = vi.fn();
const mockFindOne = vi.fn();
const mockFindOneAndUpdate = vi.fn();
const mockDeleteOne = vi.fn();

vi.mock('@src/database/models/api-key.models.js', () => ({
    default: {
        find: () => ({ sort: () => mockFind() }),
        create: (...args: unknown[]) => mockCreate(...args),
        findOne: (...args: unknown[]) => mockFindOne(...args),
        findOneAndUpdate: (...args: unknown[]) => mockFindOneAndUpdate(...args),
        deleteOne: (...args: unknown[]) => mockDeleteOne(...args),
    },
}));

const mockAggregate = vi.fn();
vi.mock('@src/database/models/notification.models.js', () => ({
    default: {
        aggregate: (...args: unknown[]) => mockAggregate(...args),
    },
}));

const mockInvalidate = vi.fn();
vi.mock('@src/api/utils/api-key-cache.js', () => ({
    ApiKeyCache: {
        invalidate: (...args: unknown[]) => mockInvalidate(...args),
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
    listApiKeys,
    createApiKey,
    getApiKeyUsage,
    revokeApiKey,
    deleteApiKey,
} from '@src/api/controllers/api-key.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('API Key Controller Unit Tests', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('listApiKeys formats Map by_channel and handles 500', async () => {
        mockFind.mockResolvedValueOnce([
            {
                toObject: () => ({
                    key_id: 'k1',
                    name: 'N',
                    key_prefix: 'sns_live_',
                    status: 'active',
                    usage: {
                        total_requests: 5,
                        total_notifications: 2,
                        by_channel: new Map([['email', 2]]),
                    },
                }),
            },
        ]);
        const res1 = createRes();
        await listApiKeys({} as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(200);

        mockFind.mockRejectedValueOnce(new Error('db fail'));
        const res2 = createRes();
        await listApiKeys({} as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('createApiKey covers validation error and 500 error', async () => {
        const res1 = createRes();
        await createApiKey({ body: { name: '' } } as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockCreate.mockRejectedValueOnce(new Error('db fail'));
        const res2 = createRes();
        await createApiKey({ body: { name: 'Valid Key' } } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('getApiKeyUsage covers 404 and 500', async () => {
        mockFindOne.mockResolvedValueOnce(null);
        const res1 = createRes();
        await getApiKeyUsage({ params: { id: 'missing' } } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(404);

        mockFindOne.mockRejectedValueOnce(new Error('db fail'));
        const res2 = createRes();
        await getApiKeyUsage({ params: { id: 'k1' } } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('revokeApiKey covers 404 and 500', async () => {
        mockFindOneAndUpdate.mockResolvedValueOnce(null);
        const res1 = createRes();
        await revokeApiKey({ params: { id: 'missing' } } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(404);

        mockFindOneAndUpdate.mockRejectedValueOnce(new Error('db fail'));
        const res2 = createRes();
        await revokeApiKey({ params: { id: 'k1' } } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('deleteApiKey covers 404 and 500', async () => {
        mockDeleteOne.mockResolvedValueOnce({ deletedCount: 0 });
        const res1 = createRes();
        await deleteApiKey({ params: { id: 'missing' } } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(404);

        mockDeleteOne.mockRejectedValueOnce(new Error('db fail'));
        const res2 = createRes();
        await deleteApiKey({ params: { id: 'k1' } } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });
});
