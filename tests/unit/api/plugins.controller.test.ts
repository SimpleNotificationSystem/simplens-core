import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import axios from 'axios';

const mockIsInitialized = vi.fn();
const mockGetPluginMetadata = vi.fn();
const mockListInstalledPlugins = vi.fn();
const mockInstallPlugin = vi.fn();
const mockChangePluginVersion = vi.fn();
const mockUninstallPlugin = vi.fn();
const mockGetAuthStatus = vi.fn();
const mockSaveNpmAuth = vi.fn();
const mockDeleteNpmAuth = vi.fn();

vi.mock('@src/plugins/index.js', () => ({
    PluginRegistry: {
        isInitialized: () => mockIsInitialized(),
        getPluginMetadata: () => mockGetPluginMetadata(),
    },
    PluginManagerService: {
        listInstalledPlugins: () => mockListInstalledPlugins(),
        installPlugin: (...args: unknown[]) => mockInstallPlugin(...args),
        changePluginVersion: (...args: unknown[]) => mockChangePluginVersion(...args),
        uninstallPlugin: (...args: unknown[]) => mockUninstallPlugin(...args),
    },
    NpmAuthService: {
        getAuthStatus: () => mockGetAuthStatus(),
        saveNpmAuth: (...args: unknown[]) => mockSaveNpmAuth(...args),
        deleteNpmAuth: (...args: unknown[]) => mockDeleteNpmAuth(...args),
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
    getPluginsMetadata,
    listInstalledPlugins,
    listPluginCatalog,
    installPlugin,
    changePluginVersion,
    uninstallPlugin,
    getNpmAuth,
    saveNpmAuth,
    deleteNpmAuth,
} from '@src/api/controllers/plugins.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Plugins Controller Unit Tests', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('getPluginsMetadata handles uninitialized, success, and error', async () => {
        mockIsInitialized.mockReturnValueOnce(false);
        const res1 = createRes();
        await getPluginsMetadata({} as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(503);

        mockIsInitialized.mockReturnValueOnce(true);
        mockGetPluginMetadata.mockReturnValueOnce({ channels: ['email'] });
        const res2 = createRes();
        await getPluginsMetadata({} as Request, res2);
        expect(res2.json).toHaveBeenCalledWith({ channels: ['email'] });

        mockIsInitialized.mockImplementationOnce(() => {
            throw new Error('err');
        });
        const res3 = createRes();
        await getPluginsMetadata({} as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('listInstalledPlugins handles success and error', async () => {
        mockListInstalledPlugins.mockResolvedValueOnce([{ name: 'p1' }]);
        const res1 = createRes();
        await listInstalledPlugins({} as Request, res1);
        expect(res1.json).toHaveBeenCalledWith({ plugins: [{ name: 'p1' }] });

        mockListInstalledPlugins.mockRejectedValueOnce(new Error('db fail'));
        const res2 = createRes();
        await listInstalledPlugins({} as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);
    });

    it('listPluginCatalog handles invalid category, success, non-array, and 502 error', async () => {
        const res1 = createRes();
        await listPluginCatalog({ params: { category: 'invalid' } } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        const getSpy = vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: [{ name: 'pkg' }] });
        const res2 = createRes();
        await listPluginCatalog({ params: { category: 'official' } } as unknown as Request, res2);
        expect(res2.json).toHaveBeenCalledWith([{ name: 'pkg' }]);

        getSpy.mockResolvedValueOnce({ data: 'not-array' });
        const res3 = createRes();
        await listPluginCatalog({ params: { category: 'community' } } as unknown as Request, res3);
        expect(res3.json).toHaveBeenCalledWith([]);

        getSpy.mockRejectedValueOnce(new Error('timeout'));
        const res4 = createRes();
        await listPluginCatalog({ params: { category: 'official' } } as unknown as Request, res4);
        expect(res4.status).toHaveBeenCalledWith(502);

        getSpy.mockRestore();
    });

    it('installPlugin covers validation, success, 400, and 500 errors', async () => {
        const res1 = createRes();
        await installPlugin({ body: { package: '' } } as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockInstallPlugin.mockResolvedValueOnce({ name: 'simplens-plugin-test' });
        const res2 = createRes();
        await installPlugin({ body: { package: 'simplens-plugin-test', version: '1.0.0' } } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(201);

        mockInstallPlugin.mockRejectedValueOnce(new Error('Package not found'));
        const res3 = createRes();
        await installPlugin({ body: { package: 'simplens-plugin-test' } } as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(400);

        mockInstallPlugin.mockRejectedValueOnce(new Error('Unexpected crash'));
        const res4 = createRes();
        await installPlugin({ body: { package: 'simplens-plugin-test' } } as Request, res4);
        expect(res4.status).toHaveBeenCalledWith(500);
    });

    it('changePluginVersion covers validation, success, and error', async () => {
        const res1 = createRes();
        await changePluginVersion({ body: {} } as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockChangePluginVersion.mockResolvedValueOnce({
            plugin: { name: 'simplens-plugin-test', version: '2.0.0' },
            reloaded_providers: ['prov-1'],
            providers_needing_reconfiguration: [],
        });
        const res2 = createRes();
        await changePluginVersion({ body: { package: 'simplens-plugin-test', version: '2.0.0' } } as Request, res2);
        expect(res2.json).toHaveBeenCalledWith(expect.objectContaining({
            message: expect.stringContaining('2.0.0'),
            reloaded_providers: ['prov-1'],
            providers_needing_reconfiguration: [],
        }));

        mockChangePluginVersion.mockRejectedValueOnce(new Error('fail'));
        const res3 = createRes();
        await changePluginVersion({ body: { package: 'simplens-plugin-test', version: '2.0.0' } } as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('uninstallPlugin covers query, scoped params, unscoped params, validation, 400 depend error, and 500', async () => {
        const res1 = createRes();
        await uninstallPlugin({ query: {}, body: {}, params: {} } as unknown as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockUninstallPlugin.mockResolvedValue(undefined);
        const res2 = createRes();
        await uninstallPlugin({ query: {}, body: {}, params: { scope: '@org', package: 'pkg' } } as unknown as Request, res2);
        expect(mockUninstallPlugin).toHaveBeenCalledWith('@org/pkg');
        expect(res2.json).toHaveBeenCalled();

        const res3 = createRes();
        await uninstallPlugin({ query: {}, body: {}, params: { package: 'my-pkg' } } as unknown as Request, res3);
        expect(mockUninstallPlugin).toHaveBeenCalledWith('my-pkg');

        mockUninstallPlugin.mockRejectedValueOnce(new Error('Providers depend on it'));
        const res4 = createRes();
        await uninstallPlugin({ query: { package: 'my-pkg' }, body: {}, params: {} } as unknown as Request, res4);
        expect(res4.status).toHaveBeenCalledWith(400);

        mockUninstallPlugin.mockRejectedValueOnce(new Error('fs error'));
        const res5 = createRes();
        await uninstallPlugin({ query: { package: 'my-pkg' }, body: {}, params: {} } as unknown as Request, res5);
        expect(res5.status).toHaveBeenCalledWith(500);
    });

    it('npm-auth endpoints cover 500 error branches', async () => {
        mockGetAuthStatus.mockRejectedValueOnce(new Error('err'));
        const res1 = createRes();
        await getNpmAuth({} as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(500);

        mockSaveNpmAuth.mockRejectedValueOnce(new Error('err'));
        const res2 = createRes();
        await saveNpmAuth({ body: { token: 'npm_123' } } as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);

        mockDeleteNpmAuth.mockRejectedValueOnce(new Error('err'));
        const res3 = createRes();
        await deleteNpmAuth({ query: {}, body: {} } as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(500);
    });
});
