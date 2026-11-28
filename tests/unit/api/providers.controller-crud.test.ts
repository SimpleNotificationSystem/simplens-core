import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const mockListProviders = vi.fn();
const mockGetProvider = vi.fn();
const mockCreateProvider = vi.fn();
const mockUpdateProvider = vi.fn();
const mockDeleteProvider = vi.fn();
const mockTestProviderConnection = vi.fn();

vi.mock('@src/plugins/index.js', () => ({
    ProviderManagerService: {
        listProviders: () => mockListProviders(),
        getProvider: (...args: unknown[]) => mockGetProvider(...args),
        createProvider: (...args: unknown[]) => mockCreateProvider(...args),
        updateProvider: (...args: unknown[]) => mockUpdateProvider(...args),
        deleteProvider: (...args: unknown[]) => mockDeleteProvider(...args),
        testProviderConnection: (...args: unknown[]) => mockTestProviderConnection(...args),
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
    listProviders,
    getProvider,
    createProvider,
    updateProvider,
    deleteProvider,
    testProvider,
} from '@src/api/controllers/providers.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Providers Controller CRUD & Test Unit Tests', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('listProviders returns list and handles 500', async () => {
        mockListProviders.mockResolvedValueOnce([{ id: 'p1' }]);
        const res1 = createRes();
        await listProviders({} as Request, res1);
        expect(res1.json).toHaveBeenCalledWith({ providers: [{ id: 'p1' }] });

        mockListProviders.mockRejectedValueOnce(new Error('db fail'));
        const res2 = createRes();
        await listProviders({} as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('getProvider covers 200, 404, and 500', async () => {
        mockGetProvider.mockResolvedValueOnce({ id: 'p1' });
        const res1 = createRes();
        await getProvider({ params: { id: 'p1' }, query: { include_decrypted: 'true' } } as unknown as Request, res1);
        expect(mockGetProvider).toHaveBeenCalledWith('p1', true);
        expect(res1.json).toHaveBeenCalledWith({ provider: { id: 'p1' } });

        mockGetProvider.mockResolvedValueOnce(null);
        const res2 = createRes();
        await getProvider({ params: { id: 'missing' }, query: {} } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(404);

        mockGetProvider.mockRejectedValueOnce(new Error('err'));
        const res3 = createRes();
        await getProvider({ params: { id: 'p1' }, query: {} } as unknown as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('createProvider covers validation, 201, 409, 404, and 500', async () => {
        const res1 = createRes();
        await createProvider({ body: {} } as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        const res2 = createRes();
        await createProvider({ body: { id: 'p1' } } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(400);

        const res3 = createRes();
        await createProvider({ body: { id: 'p1', plugin_name: 'plug' } } as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(400);

        mockCreateProvider.mockResolvedValueOnce({ id: 'p1' });
        const res4 = createRes();
        await createProvider({ body: { id: ' p1 ', plugin_name: ' plug ', credentials: { a: '1' } } } as Request, res4);
        expect(res4.status).toHaveBeenCalledWith(201);

        mockCreateProvider.mockRejectedValueOnce(new Error('Provider already exists'));
        const res5 = createRes();
        await createProvider({ body: { id: 'p1', plugin_name: 'plug', credentials: {} } } as Request, res5);
        expect(res5.status).toHaveBeenCalledWith(409);

        mockCreateProvider.mockRejectedValueOnce(new Error('Plugin not installed'));
        const res6 = createRes();
        await createProvider({ body: { id: 'p1', plugin_name: 'plug', credentials: {} } } as Request, res6);
        expect(res6.status).toHaveBeenCalledWith(404);

        mockCreateProvider.mockRejectedValueOnce(new Error('unknown'));
        const res7 = createRes();
        await createProvider({ body: { id: 'p1', plugin_name: 'plug', credentials: {} } } as Request, res7);
        expect(res7.status).toHaveBeenCalledWith(500);
    });

    it('updateProvider covers 200, 404, and 500', async () => {
        mockUpdateProvider.mockResolvedValueOnce({ id: 'p1' });
        const res1 = createRes();
        await updateProvider({ params: { id: 'p1' }, body: { enabled: true } } as unknown as Request, res1);
        expect(res1.json).toHaveBeenCalledWith(expect.objectContaining({ provider: { id: 'p1' } }));

        mockUpdateProvider.mockRejectedValueOnce(new Error('Provider not found'));
        const res2 = createRes();
        await updateProvider({ params: { id: 'p1' }, body: {} } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(404);

        mockUpdateProvider.mockRejectedValueOnce(new Error('db err'));
        const res3 = createRes();
        await updateProvider({ params: { id: 'p1' }, body: {} } as unknown as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('deleteProvider covers 200, 400, 404, and 500', async () => {
        mockDeleteProvider.mockResolvedValueOnce(undefined);
        const res1 = createRes();
        await deleteProvider({ params: { id: 'p1' } } as unknown as Request, res1);
        expect(res1.json).toHaveBeenCalled();

        mockDeleteProvider.mockRejectedValueOnce(new Error('Provider configured in channel'));
        const res2 = createRes();
        await deleteProvider({ params: { id: 'p1' } } as unknown as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(400);

        mockDeleteProvider.mockRejectedValueOnce(new Error('Provider not found'));
        const res3 = createRes();
        await deleteProvider({ params: { id: 'p1' } } as unknown as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(404);

        mockDeleteProvider.mockRejectedValueOnce(new Error('err'));
        const res4 = createRes();
        await deleteProvider({ params: { id: 'p1' } } as unknown as Request, res4);
        expect(res4.status).toHaveBeenCalledWith(500);
    });

    it('testProvider covers 200, 400, and 500', async () => {
        mockTestProviderConnection.mockResolvedValueOnce({ success: true });
        const res1 = createRes();
        await testProvider({ body: { provider_id: 'p1' } } as Request, res1);
        expect(res1.json).toHaveBeenCalledWith({ success: true });

        mockTestProviderConnection.mockResolvedValueOnce({ success: false, message: 'bad creds' });
        const res2 = createRes();
        await testProvider({ body: { provider_id: 'p1' } } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(400);

        mockTestProviderConnection.mockRejectedValueOnce(new Error('crash'));
        const res3 = createRes();
        await testProvider({ body: { provider_id: 'p1' } } as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });
});
