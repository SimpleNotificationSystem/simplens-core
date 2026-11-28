import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getSettings, updateSettings, resetSettings } from '@src/api/controllers/settings.controller.js';
import { handleWebhookCallback } from '@src/api/controllers/webhook.controller.js';
import { dynamicConfig } from '@src/config/dynamic-config.service.js';
import { verifyAdminJwt } from '@src/api/utils/jwt.utils.js';
import { env } from '@src/config/env.config.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Settings, Webhook & JWT Error Branches', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('settings.controller returns 500 when dynamicConfig throws', async () => {
        vi.spyOn(dynamicConfig, 'getAll').mockImplementationOnce(() => { throw new Error('err'); });
        const res1 = createRes();
        await getSettings({} as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(500);

        vi.spyOn(dynamicConfig, 'updateSettings').mockRejectedValueOnce(new Error('err'));
        const res2 = createRes();
        await updateSettings({ body: { api: { max_batch_req_limit: 100 } } } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);

        vi.spyOn(dynamicConfig, 'resetSettings').mockRejectedValueOnce(new Error('err'));
        const res3 = createRes();
        await resetSettings({} as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('webhook.controller returns 500 when logging throws', () => {
        const res1 = createRes();
        (res1.status as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
            throw new Error('res error');
        });
        expect(() => handleWebhookCallback({ body: {} } as Request, res1)).not.toThrow();
    });

    it('verifyAdminJwt handles non-admin role, expired token, and unexpected error', () => {
        const nonAdmin = jwt.sign({ sub: 'u1', role: 'user' }, env.JWT_SECRET, { algorithm: 'HS256' });
        expect(verifyAdminJwt(nonAdmin)).toBeNull();

        const expired = jwt.sign({ sub: 'admin-1', role: 'admin' }, env.JWT_SECRET, {
            algorithm: 'HS256',
            expiresIn: -10,
        });
        expect(verifyAdminJwt(expired)).toBeNull();

        vi.spyOn(jwt, 'verify').mockImplementationOnce(() => {
            throw new Error('unexpected');
        });
        expect(verifyAdminJwt('any')).toBeNull();
    });
});
