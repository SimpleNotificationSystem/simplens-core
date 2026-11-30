import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockPluginFind = vi.fn();
const mockPluginFindOne = vi.fn();
const mockPluginFindOneAndUpdate = vi.fn();
const mockPluginDeleteOne = vi.fn();

vi.mock('@src/database/models/plugin.models.js', () => ({
    default: {
        find: () => ({ sort: () => ({ lean: () => mockPluginFind() }) }),
        findOne: (...args: unknown[]) => {
            const res = mockPluginFindOne(...args);
            return Object.assign(Promise.resolve(res), { lean: () => Promise.resolve(res) });
        },
        findOneAndUpdate: (...args: unknown[]) => mockPluginFindOneAndUpdate(...args),
        deleteOne: (...args: unknown[]) => mockPluginDeleteOne(...args),
    },
}));

const mockProviderFind = vi.fn();
const mockProviderDeleteMany = vi.fn().mockResolvedValue({});
vi.mock('@src/database/models/provider.models.js', () => ({
    default: {
        find: () => ({ select: () => ({ lean: () => mockProviderFind() }) }),
        deleteMany: (...args: unknown[]) => mockProviderDeleteMany(...args),
    },
}));

const mockRoutingFind = vi.fn();
const mockRoutingDeleteMany = vi.fn().mockResolvedValue({});
vi.mock('@src/database/models/channel-routing.models.js', () => ({
    default: {
        find: () => ({ select: () => ({ lean: () => mockRoutingFind() }) }),
        deleteMany: (...args: unknown[]) => mockRoutingDeleteMany(...args),
    },
}));

const mockSetChannelConfig = vi.fn();
const mockUnregister = vi.fn();
vi.mock('@src/plugins/loader/registry.js', () => ({
    PluginRegistry: {
        setChannelConfig: (...args: unknown[]) => mockSetChannelConfig(...args),
        unregister: (...args: unknown[]) => mockUnregister(...args),
    },
}));

const mockInstallNpmPackage = vi.fn();
const mockUninstallNpmPackage = vi.fn();
const mockExtractPackageManifest = vi.fn();
vi.mock('@src/plugins/loader/plugin-fs.js', () => ({
    installNpmPackage: (...args: unknown[]) => mockInstallNpmPackage(...args),
    uninstallNpmPackage: (...args: unknown[]) => mockUninstallNpmPackage(...args),
    extractPackageManifest: (...args: unknown[]) => mockExtractPackageManifest(...args),
}));

const syncHandlers: Record<string, (msg: { payload: { plugin_name?: string; version?: string } }) => Promise<void>> = {};
const mockPublish = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/plugins/sync/plugin-sync.service.js', () => ({
    PluginSyncService: {
        runWithLock: vi.fn(async (fn: () => Promise<unknown>) => await fn()),
        publish: (...args: unknown[]) => mockPublish(...args),
        on: vi.fn((action: string, cb: (msg: { payload: { plugin_name?: string; version?: string } }) => Promise<void>) => {
            syncHandlers[action] = cb;
        }),
    },
}));

const mockClearCachedCredentials = vi.fn();
const mockReconcileProviders = vi.fn().mockResolvedValue({
    reloaded_providers: [],
    providers_needing_reconfiguration: [],
});
vi.mock('@src/plugins/services/provider-manager.service.js', () => ({
    ProviderManagerService: {
        clearCachedCredentials: (...args: unknown[]) => mockClearCachedCredentials(...args),
        reconcileProviders: (...args: unknown[]) => mockReconcileProviders(...args),
    },
}));

const mockSaveNpmAuth = vi.fn().mockResolvedValue({});
const mockSyncNpmrc = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/plugins/services/npm-auth.service.js', () => ({
    NpmAuthService: {
        saveNpmAuth: (...args: unknown[]) => mockSaveNpmAuth(...args),
        syncNpmrc: (...args: unknown[]) => mockSyncNpmrc(...args),
    },
    extractScope: vi.fn((pkg: string) => (pkg.startsWith('@') ? pkg.split('/')[0] : undefined)),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    pluginLoaderLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { PluginManagerService } from '@src/plugins/services/plugin-manager.service.js';

describe('PluginManagerService Full Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('installPlugin handles auth with save_token=true and save_token=false', async () => {
        mockExtractPackageManifest.mockResolvedValue({
            manifest: { name: '@org/plug', channel: 'email' },
            version: '1.0.0',
        });
        mockPluginFindOneAndUpdate.mockResolvedValue({
            toObject: () => ({ name: '@org/plug', version: '1.0.0' }),
        });

        await PluginManagerService.installPlugin('@org/plug', '1.0.0', { token: 'tok', save_token: true });
        expect(mockSaveNpmAuth).toHaveBeenCalled();

        await PluginManagerService.installPlugin('@org/plug', '1.0.0', { token: 'tok', save_token: false });
        expect(mockSyncNpmrc).toHaveBeenCalled();
    });

    it('changePluginVersion throws when missing and updates when present', async () => {
        mockPluginFindOne.mockReturnValueOnce(null);
        await expect(PluginManagerService.changePluginVersion('missing', '2.0.0')).rejects.toThrow('not installed');

        mockPluginFindOne.mockReturnValueOnce({ name: 'pkg' });
        mockExtractPackageManifest.mockResolvedValueOnce({
            manifest: { name: 'pkg', channel: 'email' },
            version: '2.0.0',
        });
        mockPluginFindOneAndUpdate.mockResolvedValueOnce({
            toObject: () => ({ name: 'pkg', version: '2.0.0' }),
        });

        const updated = await PluginManagerService.changePluginVersion('pkg', '2.0.0');
        expect(updated.plugin.version).toBe('2.0.0');
        expect(updated.reloaded_providers).toEqual([]);
        expect(updated.providers_needing_reconfiguration).toEqual([]);
        expect(mockPublish).toHaveBeenCalledWith('PLUGIN_VERSION_CHANGED', { plugin_name: 'pkg', version: '2.0.0' });
    });

    it('uninstallPlugin removes dependent routings, providers, and plugin', async () => {
        mockPluginFindOne.mockReturnValueOnce(null);
        await expect(PluginManagerService.uninstallPlugin('missing')).rejects.toThrow('not found');

        mockPluginFindOne.mockReturnValueOnce({ name: 'pkg' });
        mockProviderFind.mockResolvedValueOnce([{ id: 'prov-1' }]);
        mockRoutingFind.mockResolvedValueOnce([{ channel: 'email' }]);

        await PluginManagerService.uninstallPlugin('pkg');

        expect(mockUninstallNpmPackage).toHaveBeenCalledWith('pkg');
        expect(mockRoutingDeleteMany).toHaveBeenCalledWith({ channel: { $in: ['email'] } });
        expect(mockProviderDeleteMany).toHaveBeenCalledWith({ plugin_name: 'pkg' });
        expect(mockClearCachedCredentials).toHaveBeenCalledWith(['prov-1']);
        expect(mockUnregister).toHaveBeenCalledWith('prov-1');
        expect(mockPluginDeleteOne).toHaveBeenCalledWith({ name: 'pkg' });
    });

    it('uninstallPlugin handles error during uninstall', async () => {
        mockPluginFindOne.mockReturnValueOnce({ name: 'pkg' });
        mockUninstallNpmPackage.mockImplementationOnce(() => {
            throw new Error('rm failed');
        });
        await expect(PluginManagerService.uninstallPlugin('pkg')).rejects.toThrow('rm failed');
    });

    it('listInstalledPlugins and getPlugin query DB', async () => {
        mockPluginFind.mockResolvedValueOnce([{ name: 'p1' }]);
        expect(await PluginManagerService.listInstalledPlugins()).toEqual([{ name: 'p1' }]);

        mockPluginFindOne.mockReturnValueOnce({ name: 'p1' });
        expect(await PluginManagerService.getPlugin('p1')).toEqual({ name: 'p1' });
    });

    it('registerSyncHandlers handles install, version change, and uninstall events', async () => {
        PluginManagerService.registerSyncHandlers();

        await syncHandlers['PLUGIN_INSTALLED']({ payload: {} });
        await syncHandlers['PLUGIN_INSTALLED']({ payload: { plugin_name: 'p1', version: '1.0.0' } });
        expect(mockInstallNpmPackage).toHaveBeenCalledWith('p1', '1.0.0');

        mockInstallNpmPackage.mockImplementationOnce(() => {
            throw new Error('sync err');
        });
        await syncHandlers['PLUGIN_VERSION_CHANGED']({ payload: { plugin_name: 'p1', version: '2.0.0' } });

        await syncHandlers['PLUGIN_UNINSTALLED']({ payload: {} });
        await syncHandlers['PLUGIN_UNINSTALLED']({ payload: { plugin_name: 'p1' } });
        expect(mockUninstallNpmPackage).toHaveBeenCalledWith('p1');

        mockUninstallNpmPackage.mockImplementationOnce(() => {
            throw new Error('uninst err');
        });
        await syncHandlers['PLUGIN_UNINSTALLED']({ payload: { plugin_name: 'p1' } });
    });
});
