import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { MongoServerError } from 'mongodb';
import { z } from 'zod';

const mockInsertOne = vi.fn();
const mockFindOne = vi.fn();
const mockUpdateOne = vi.fn();
const mockDeleteOne = vi.fn();
const mockFind = vi.fn();
const mockCountDocuments = vi.fn();

vi.mock('@src/database/models/notification-template.models.js', () => ({
    default: {
        insertOne: (...args: unknown[]) => mockInsertOne(...args),
        findOne: (...args: unknown[]) => mockFindOne(...args),
        updateOne: (...args: unknown[]) => mockUpdateOne(...args),
        deleteOne: (...args: unknown[]) => mockDeleteOne(...args),
        find: (...args: unknown[]) => mockFind(...args),
        countDocuments: (...args: unknown[]) => mockCountDocuments(...args),
    },
}));

const mockGetPluginMetadata = vi.fn();
const mockGet = vi.fn();
vi.mock('@src/plugins/index.js', () => ({
    PluginRegistry: {
        getPluginMetadata: () => mockGetPluginMetadata(),
        get: (...args: unknown[]) => mockGet(...args),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() })),
    apiLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() },
}));

import {
    createTemplate,
    updateTemplate,
    deleteTemplate,
    getTemplateById,
    getTemplates,
} from '@src/api/controllers/notification_templates.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Notification Templates Controller Error & Edge Branches', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetPluginMetadata.mockReturnValue({
            channels: {
                email: { providers: [{ id: 'e-1', name: 'email-pkg' }] },
            },
        });
        mockGet.mockReturnValue({
            getContentSchema: () => z.object({ message: z.string() }),
        });
    });

    it('createTemplate handles E11000 duplicate key and 500 errors', async () => {
        const dupErr = new MongoServerError({ message: 'dup', code: 11000 });
        mockInsertOne.mockRejectedValueOnce(dupErr);
        const res1 = createRes();
        await createTemplate({
            body: {
                template_id: 'tpl-1',
                name: 'T1',
                package: 'email-pkg',
                content: { message: 'hello' },
            },
        } as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockInsertOne.mockRejectedValueOnce(new Error('db crash'));
        const res2 = createRes();
        await createTemplate({
            body: {
                name: 'T2',
                package: 'email-pkg',
                content: { message: 'hello' },
            },
        } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('updateTemplate handles missing template_id, E11000, and 500 errors', async () => {
        const res1 = createRes();
        await updateTemplate({ params: {}, body: {} } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockFindOne.mockResolvedValueOnce({ template_id: 'tpl-1' });
        mockUpdateOne.mockRejectedValueOnce(new MongoServerError({ message: 'dup', code: 11000 }));
        const res2 = createRes();
        await updateTemplate({
            params: { template_id: 'tpl-1' },
            body: { name: 'T1', package: 'email-pkg', content: { message: 'hi' } },
        } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(400);

        mockFindOne.mockRejectedValueOnce(new Error('db crash'));
        const res3 = createRes();
        await updateTemplate({
            params: { template_id: 'tpl-1' },
            body: { name: 'T1', package: 'email-pkg', content: { message: 'hi' } },
        } as unknown as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('deleteTemplate, getTemplateById, and getTemplates handle 400 and 500 errors', async () => {
        const resD1 = createRes();
        await deleteTemplate({ params: {} } as unknown as Request, resD1);
        expect(resD1.status).toHaveBeenCalledWith(400);

        mockDeleteOne.mockRejectedValueOnce(new Error('db err'));
        const resD2 = createRes();
        await deleteTemplate({ params: { template_id: 'tpl-1' } } as unknown as Request, resD2);
        expect(resD2.status).toHaveBeenCalledWith(500);

        const resG1 = createRes();
        await getTemplateById({ params: {} } as unknown as Request, resG1);
        expect(resG1.status).toHaveBeenCalledWith(400);

        mockFindOne.mockRejectedValueOnce(new Error('db err'));
        const resG2 = createRes();
        await getTemplateById({ params: { template_id: 'tpl-1' } } as unknown as Request, resG2);
        expect(resG2.status).toHaveBeenCalledWith(500);

        mockFind.mockImplementationOnce(() => { throw new Error('db err'); });
        const resL = createRes();
        await getTemplates({ query: {} } as Request, resL);
        expect(resL.status).toHaveBeenCalledWith(500);
    });
});
