import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SimpleNSProvider } from '@src/types/types.js';

const mockExistsSync = vi.fn();
const mockReadFileSync = vi.fn();
vi.mock('fs', () => ({
    existsSync: (...args: unknown[]) => mockExistsSync(...args),
    readFileSync: (...args: unknown[]) => mockReadFileSync(...args),
}));

const mockInstallNpmPackage = vi.fn();
const mockImportAndInstantiateProvider = vi.fn();
const mockResolveCredentials = vi.fn((c: Record<string, string>) => c || {});
const mockResolveOptionalConfig = vi.fn((c?: Record<string, string>) => c || {});
const mockFindConfigFile = vi.fn((p: string) => p);

vi.mock('@src/plugins/loader/plugin-fs.js', () => ({
    PLUGINS_NODE_MODULES: '/tmp/.plugins/node_modules',
    installNpmPackage: (...args: unknown[]) => mockInstallNpmPackage(...args),
    importAndInstantiateProvider: (...args: unknown[]) => mockImportAndInstantiateProvider(...args),
    resolveCredentials: (c: Record<string, string>) => mockResolveCredentials(c),
    resolveOptionalConfig: (c?: Record<string, string>) => mockResolveOptionalConfig(c),
    findConfigFile: (p: string) => mockFindConfigFile(p),
}));

const mockRegister = vi.fn();
const mockSetChannelConfig = vi.fn();
const mockSetInitialized = vi.fn();
const mockGetProviderIds = vi.fn().mockReturnValue(['p1']);
const mockGetChannels = vi.fn().mockReturnValue(['email']);

vi.mock('@src/plugins/loader/registry.js', () => ({
    PluginRegistry: {
        register: (...args: unknown[]) => mockRegister(...args),
        setChannelConfig: (...args: unknown[]) => mockSetChannelConfig(...args),
        setInitialized: (...args: unknown[]) => mockSetInitialized(...args),
        getProviderIds: () => mockGetProviderIds(),
        getChannels: () => mockGetChannels(),
    },
}));

const mockPluginFind = vi.fn();
vi.mock('@src/database/models/plugin.models.js', () => ({
    default: { find: (...args: unknown[]) => mockPluginFind(...args) },
}));

const mockProviderFind = vi.fn();
vi.mock('@src/database/models/provider.models.js', () => ({
    default: { find: (...args: unknown[]) => mockProviderFind(...args) },
}));

const mockRoutingFind = vi.fn();
vi.mock('@src/database/models/channel-routing.models.js', () => ({
    default: { find: (...args: unknown[]) => mockRoutingFind(...args) },
}));

const mockLoadAndRegisterProvider = vi.fn();
vi.mock('@src/plugins/services/provider-manager.service.js', () => ({
    ProviderManagerService: {
        loadAndRegisterProvider: (...args: unknown[]) => mockLoadAndRegisterProvider(...args),
    },
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    pluginLoaderLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import {
    loadProviders,
    loadProvidersFromEnv,
    getConfiguredChannels,
    registerProvider,
    loadProvidersFromDatabase,
} from '@src/plugins/loader/loader.js';

describe('Plugin Loader Full Coverage', () => {
    const mockProvider = {
        manifest: { name: 'p1', channel: 'email', version: '1.0.0', displayName: 'P1' },
        initialize: vi.fn().mockResolvedValue(undefined),
        healthCheck: vi.fn().mockResolvedValue(true),
    } as unknown as SimpleNSProvider;

    beforeEach(() => {
        vi.clearAllMocks();
        mockImportAndInstantiateProvider.mockResolvedValue(mockProvider);
    });

    it('loadProviders handles missing config file', async () => {
        mockExistsSync.mockReturnValue(false);
        await loadProviders('./missing.yaml');
        expect(mockSetInitialized).toHaveBeenCalledWith(true);
        expect(mockRegister).not.toHaveBeenCalled();
    });

    it('loadProviders loads yaml config, auto-installs missing packages, and initializes providers', async () => {
        mockExistsSync.mockImplementation((p: string) => p.endsWith('.yaml'));
        mockReadFileSync.mockReturnValue(
            `providers:\n  - id: p1\n    package: pkg-1\n    credentials:\n      KEY: val\n    options:\n      priority: 5\nchannels:\n  email:\n    default: p1\n`
        );

        await loadProviders('./simplens.config.yaml', { initialize: true });
        expect(mockInstallNpmPackage).toHaveBeenCalledWith('pkg-1');
        expect(mockProvider.initialize).toHaveBeenCalled();
        expect(mockRegister).toHaveBeenCalledWith(mockProvider, 'p1', 5, expect.any(Object));
        expect(mockSetChannelConfig).toHaveBeenCalledWith('email', { default: 'p1' });
        expect(mockSetInitialized).toHaveBeenCalledWith(true);
    });

    it('loadProviders supports json config and metadata-only mode', async () => {
        mockExistsSync.mockReturnValue(true);
        mockReadFileSync.mockReturnValue(
            JSON.stringify({
                providers: [{ id: 'p2', package: 'pkg-2', credentials: {} }],
            })
        );

        await loadProviders('./config.json', { initialize: false });
        expect(mockProvider.initialize).not.toHaveBeenCalled();
        expect(mockRegister).toHaveBeenCalled();
    });

    it('loadProviders throws on unsupported extension or provider load failure', async () => {
        mockExistsSync.mockReturnValue(true);
        mockReadFileSync.mockReturnValue('data');
        await expect(loadProviders('./config.txt')).rejects.toThrow('Unsupported config format');

        mockReadFileSync.mockReturnValue(JSON.stringify({ providers: [{ id: 'p3', package: 'bad', credentials: {} }] }));
        mockImportAndInstantiateProvider.mockRejectedValueOnce(new Error('import failed'));
        await expect(loadProviders('./config.json')).rejects.toThrow('import failed');
    });

    it('loadProvidersFromEnv delegates to loadProviders', async () => {
        mockExistsSync.mockReturnValue(false);
        await loadProvidersFromEnv();
        expect(mockSetInitialized).toHaveBeenCalledWith(true);
    });

    it('getConfiguredChannels returns channels or empty array on missing/error', () => {
        mockExistsSync.mockReturnValue(true);
        mockReadFileSync.mockReturnValue(JSON.stringify({ channels: { email: {}, sms: {} } }));
        expect(getConfiguredChannels('./c.json')).toEqual(['email', 'sms']);

        mockExistsSync.mockReturnValue(false);
        expect(getConfiguredChannels('./missing.json')).toEqual([]);

        mockExistsSync.mockReturnValue(true);
        mockReadFileSync.mockImplementationOnce(() => {
            throw new Error('read err');
        });
        expect(getConfiguredChannels('./err.json')).toEqual([]);
    });

    it('registerProvider initializes and registers provider', async () => {
        await registerProvider(mockProvider, 'direct-1', { A: '1' }, { priority: 2 });
        expect(mockProvider.initialize).toHaveBeenCalledWith({
            id: 'direct-1',
            credentials: { A: '1' },
            options: { priority: 2 },
        });
        expect(mockRegister).toHaveBeenCalledWith(mockProvider, 'direct-1', 2, { priority: 2 });
    });

    it('loadProvidersFromDatabase syncs plugins, loads providers, routes, and handles DB errors', async () => {
        mockPluginFind.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue([{ name: 'missing-pkg', version: '1.0.0' }]),
        });
        mockExistsSync.mockReturnValue(false);
        mockInstallNpmPackage.mockImplementationOnce(() => {
            throw new Error('npm err');
        });

        mockProviderFind.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]),
        });
        mockLoadAndRegisterProvider
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('load err'));

        mockRoutingFind.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue([{ channel: 'email', default_provider_id: 'p1', fallback_provider_ids: ['p2'] }]),
        });

        await loadProvidersFromDatabase({ initialize: true });
        expect(mockSetChannelConfig).toHaveBeenCalledWith('email', { default: 'p1', fallback: ['p2'] });
        expect(mockSetInitialized).toHaveBeenCalledWith(true);

        // Cover outer DB catch blocks
        mockPluginFind.mockImplementationOnce(() => { throw new Error('db1'); });
        mockProviderFind.mockImplementationOnce(() => { throw new Error('db2'); });
        mockRoutingFind.mockImplementationOnce(() => { throw new Error('db3'); });
        await loadProvidersFromDatabase();
    });

    it('loadProvidersFromDatabase skips providers that have needs_reconfiguration=true', async () => {
        mockPluginFind.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue([]),
        });
        mockProviderFind.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue([
                { id: 'p-ready', needs_reconfiguration: false },
                { id: 'p-blocked', needs_reconfiguration: true, missing_credentials: ['OAUTH_TOKEN'] },
            ]),
        });
        mockLoadAndRegisterProvider.mockResolvedValueOnce(undefined);
        mockRoutingFind.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue([]),
        });

        await loadProvidersFromDatabase({ initialize: true });

        expect(mockLoadAndRegisterProvider).toHaveBeenCalledTimes(1);
        expect(mockLoadAndRegisterProvider).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'p-ready' }),
            true
        );
    });
});
