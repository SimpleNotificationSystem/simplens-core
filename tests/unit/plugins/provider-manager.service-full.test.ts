import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockProviderFindOne = vi.fn();
vi.mock('@src/database/models/provider.models.js', () => ({
    default: {
        findOne: (...args: unknown[]) => mockProviderFindOne(...args),
    },
}));

vi.mock('@src/database/models/plugin.models.js', () => ({
    default: { findOne: vi.fn() },
}));

vi.mock('@src/database/models/channel-routing.models.js', () => ({
    default: { find: vi.fn() },
}));

const mockRegisterOrReplace = vi.fn();
const mockUnregister = vi.fn();
const mockHasProvider = vi.fn();
const mockGetProvider = vi.fn();
const mockHasChannel = vi.fn();
const mockGetDefaultProvider = vi.fn();
vi.mock('@src/plugins/loader/registry.js', () => ({
    PluginRegistry: {
        registerOrReplace: (...args: unknown[]) => mockRegisterOrReplace(...args),
        unregister: (...args: unknown[]) => mockUnregister(...args),
        hasProvider: (...args: unknown[]) => mockHasProvider(...args),
        getProvider: (...args: unknown[]) => mockGetProvider(...args),
        hasChannel: (...args: unknown[]) => mockHasChannel(...args),
        getDefaultProvider: (...args: unknown[]) => mockGetDefaultProvider(...args),
    },
}));

const mockImportAndInstantiateProvider = vi.fn();
vi.mock('@src/plugins/loader/plugin-fs.js', () => ({
    PLUGINS_DIR: '/tmp/.plugins',
    importAndInstantiateProvider: (...args: unknown[]) => mockImportAndInstantiateProvider(...args),
}));

vi.mock('@src/plugins/crypto/keypair-manager.js', () => ({
    encryptCredentials: vi.fn(),
    decryptCredentials: vi.fn().mockResolvedValue({ API_KEY: 'dec' }),
}));

const syncHandlers: Record<string, (msg: { payload: { provider_id?: string } }) => Promise<void>> = {};
vi.mock('@src/plugins/sync/plugin-sync.service.js', () => ({
    PluginSyncService: {
        publish: vi.fn().mockResolvedValue(undefined),
        on: vi.fn((action: string, cb: (msg: { payload: { provider_id?: string } }) => Promise<void>) => {
            syncHandlers[action] = cb;
        }),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    })),
    pluginLoaderLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { ProviderManagerService } from '@src/plugins/services/provider-manager.service.js';

describe('ProviderManagerService Full Coverage', () => {
    const mockInst = {
        initialize: vi.fn().mockResolvedValue(undefined),
        healthCheck: vi.fn().mockResolvedValue(true),
        getFileAttachmentConfig: vi.fn().mockReturnValue({ enabled: true, maxFileSize: 1024 }),
    };

    beforeEach(() => {
        vi.clearAllMocks();
        ProviderManagerService.clearCachedCredentials(['p1', 'p2']);
        mockImportAndInstantiateProvider.mockResolvedValue(mockInst);
    });

    it('testProviderConnection handles provider_id, missing provider, missing args, health failure, and exceptions', async () => {
        mockProviderFindOne.mockResolvedValueOnce(null);
        await expect(ProviderManagerService.testProviderConnection({ provider_id: 'missing' })).rejects.toThrow('not found');

        await expect(ProviderManagerService.testProviderConnection({})).rejects.toThrow('plugin_name or provider_id is required');
        await expect(ProviderManagerService.testProviderConnection({ plugin_name: 'plug' })).rejects.toThrow('credentials are required');

        mockProviderFindOne.mockResolvedValueOnce({
            id: 'p1',
            plugin_name: 'plug',
            options: {},
            credentials: { cipher: 'x' },
        });
        expect(await ProviderManagerService.testProviderConnection({ provider_id: 'p1' })).toEqual({
            success: true,
            message: 'Provider connection and health check succeeded.',
        });

        mockInst.healthCheck.mockResolvedValueOnce(false);
        expect(await ProviderManagerService.testProviderConnection({ plugin_name: 'plug', credentials: { k: 'v' } })).toEqual({
            success: false,
            message: 'Provider health check failed.',
        });

        mockImportAndInstantiateProvider.mockRejectedValueOnce(new Error('bad module'));
        expect(await ProviderManagerService.testProviderConnection({ plugin_name: 'plug', credentials: { k: 'v' } })).toEqual({
            success: false,
            message: 'Connection test error: bad module',
        });
    });

    it('loadAndRegisterProvider supports initialize=true and initialize=false with init warning', async () => {
        mockInst.healthCheck.mockResolvedValueOnce(false);
        await ProviderManagerService.loadAndRegisterProvider(
            { id: 'p1', plugin_name: 'plug', credentials: { c: '1' }, options: { priority: 2 } } as never,
            true
        );
        expect(mockRegisterOrReplace).toHaveBeenCalledWith(mockInst, 'p1', 2, { priority: 2 });

        mockInst.initialize.mockRejectedValueOnce(new Error('init warn'));
        await ProviderManagerService.loadAndRegisterProvider(
            { id: 'p2', plugin_name: 'plug', credentials: { c: '1' } } as never,
            false
        );
        expect(mockRegisterOrReplace).toHaveBeenCalledWith(mockInst, 'p2', 0, undefined);
    });

    it('registerSyncHandlers handles PROVIDER_UPSERTED and PROVIDER_DELETED', async () => {
        ProviderManagerService.registerSyncHandlers();

        await syncHandlers['PROVIDER_UPSERTED']({ payload: {} });

        mockProviderFindOne.mockResolvedValueOnce({
            enabled: true,
            toObject: () => ({ id: 'p1', plugin_name: 'plug', credentials: {} }),
        });
        await syncHandlers['PROVIDER_UPSERTED']({ payload: { provider_id: 'p1' } });
        expect(mockRegisterOrReplace).toHaveBeenCalled();

        mockProviderFindOne.mockResolvedValueOnce({
            enabled: true,
            toObject: () => ({ id: 'p1', plugin_name: 'plug', credentials: {} }),
        });
        mockImportAndInstantiateProvider.mockRejectedValueOnce(new Error('reload fail'));
        await syncHandlers['PROVIDER_UPSERTED']({ payload: { provider_id: 'p1' } });

        mockProviderFindOne.mockResolvedValueOnce(null);
        await syncHandlers['PROVIDER_UPSERTED']({ payload: { provider_id: 'p1' } });
        expect(mockUnregister).toHaveBeenCalledWith('p1');

        await syncHandlers['PROVIDER_DELETED']({ payload: {} });
        await syncHandlers['PROVIDER_DELETED']({ payload: { provider_id: 'p1' } });
        expect(mockUnregister).toHaveBeenCalledWith('p1');
    });
});
