import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

const mockFindOne = vi.fn();
vi.mock('@src/database/models/api-key.models.js', () => ({
    default: {
        findOne: (...args: unknown[]) => mockFindOne(...args),
        updateOne: vi.fn().mockResolvedValue({}),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() })),
    apiLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() },
}));

import { auth_middleware } from '@src/api/middlewares/auth.middleware.js';
import { ApiKeyCache } from '@src/api/utils/api-key-cache.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('auth_middleware Extra Branches', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        ApiKeyCache.clear();
    });

    it('authenticates via x-api-key header and hits cache on second request', async () => {
        const rawKey = 'sns_live_xapikey_test';
        const hash = crypto.createHash('sha256').update(rawKey).digest('hex');

        mockFindOne.mockResolvedValueOnce({
            key_id: 'k-xapi',
            key_hash: hash,
            status: 'active',
            type: 'admin',
            expires_at: new Date(Date.now() + 60000).toISOString(),
            toObject: () => ({ key_id: 'k-xapi', type: 'admin' }),
        });

        const req1 = { headers: { 'x-api-key': rawKey } } as unknown as Request;
        const res1 = createRes();
        const next1 = vi.fn() as NextFunction;
        await auth_middleware(req1, res1, next1);
        expect(next1).toHaveBeenCalledOnce();

        // Second request hits ApiKeyCache without calling findOne
        const req2 = { headers: { 'x-api-key': rawKey } } as unknown as Request;
        const res2 = createRes();
        const next2 = vi.fn() as NextFunction;
        await auth_middleware(req2, res2, next2);
        expect(next2).toHaveBeenCalledOnce();
        expect(mockFindOne).toHaveBeenCalledTimes(1);
    });

    it('returns 500 when handleDynamicApiKey encounters DB error and 401 when cookie decoding fails', async () => {
        mockFindOne.mockRejectedValueOnce(new Error('db down'));
        const req1 = { headers: { authorization: 'Bearer sns_live_errkey' } } as unknown as Request;
        const res1 = createRes();
        await auth_middleware(req1, res1, vi.fn() as NextFunction);
        expect(res1.status).toHaveBeenCalledWith(500);

        const req2 = { headers: { cookie: 'simplens_session=%E0%A4%A' } } as unknown as Request;
        const res2 = createRes();
        await auth_middleware(req2, res2, vi.fn() as NextFunction);
        expect(res2.status).toHaveBeenCalledWith(401);
        expect(res2.json).toHaveBeenCalledWith({ message: 'Invalid API KEY' });
    });
});
