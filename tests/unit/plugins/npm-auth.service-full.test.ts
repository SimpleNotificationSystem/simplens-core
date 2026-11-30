import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFindOne = vi.fn();
const mockFindOneAndUpdate = vi.fn();
const mockDeleteOne = vi.fn().mockResolvedValue({});
vi.mock('@src/database/models/system-config.models.js', () => ({
    default: {
        findOne: (...args: unknown[]) => {
            const res = mockFindOne(...args);
            return Object.assign(Promise.resolve(res), { lean: () => Promise.resolve(res) });
        },
        findOneAndUpdate: (...args: unknown[]) => mockFindOneAndUpdate(...args),
        deleteOne: (...args: unknown[]) => mockDeleteOne(...args),
    },
}));

const mockWriteFileSync = vi.fn();
vi.mock('fs', () => ({
    writeFileSync: (...args: unknown[]) => mockWriteFileSync(...args),
    existsSync: vi.fn().mockReturnValue(true),
    mkdirSync: vi.fn(),
}));

const syncHandlers: Record<string, () => Promise<void>> = {};
const mockPublish = vi.fn().mockResolvedValue(undefined);
vi.mock('@src/plugins/sync/plugin-sync.service.js', () => ({
    PluginSyncService: {
        publish: (...args: unknown[]) => mockPublish(...args),
        on: vi.fn((action: string, cb: () => Promise<void>) => {
            syncHandlers[action] = cb;
        }),
    },
}));

vi.mock('@src/plugins/loader/plugin-fs.js', () => ({
    PLUGINS_DIR: '/tmp/.plugins',
    initPluginsDir: vi.fn(),
}));

vi.mock('@src/utils/encryption.utils.js', () => ({
    encrypt: vi.fn((s: string) => s),
    decrypt: vi.fn((s: string) => s),
}));

vi.mock('@src/admin-alerts/key-manager.js', () => ({
    getOrCreateEncryptionKey: vi.fn().mockResolvedValue(Buffer.alloc(32, 1)),
}));

vi.mock('@src/plugins/crypto/keypair-manager.js', () => ({
    encryptCredentials: vi.fn(async (obj: Record<string, string>) => ({ encrypted: JSON.stringify(obj) })),
    decryptCredentials: vi.fn(async (obj: { encrypted?: string }) => JSON.parse(obj.encrypted || '{"token":"tok"}')),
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
        debug: vi.fn(),
    },
}));

import { NpmAuthService } from '@src/plugins/services/npm-auth.service.js';

describe('NpmAuthService Full Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('saveNpmAuth, deleteNpmAuth, syncNpmrc, and registerSyncHandlers cover all registry/scope paths', async () => {
        mockFindOne.mockResolvedValue({
            value: {
                registries: [
                    {
                        id: 'scope:@org',
                        scope: '@org',
                        registry_url: 'https://npm.corp.internal/',
                        encrypted_token: JSON.stringify({ token: 'tok1' }),
                        updated_at: new Date().toISOString(),
                    },
                    {
                        id: 'global',
                        registry_url: 'https://custom.registry.org/',
                        encrypted_token: JSON.stringify({ token: 'tok2' }),
                        updated_at: new Date().toISOString(),
                    },
                ],
            },
        });

        const status = await NpmAuthService.saveNpmAuth('new-tok', 'https://npm.corp.internal/', '@org');
        expect(status.is_configured).toBe(true);
        expect(mockFindOneAndUpdate).toHaveBeenCalled();
        expect(mockWriteFileSync).toHaveBeenCalled();

        // syncNpmrc with temporaryOverride
        await NpmAuthService.syncNpmrc({
            scope: 'myscope',
            registryUrl: 'https://override.reg/',
            token: 'ov-tok',
        });
        expect(mockWriteFileSync).toHaveBeenCalledWith(
            expect.any(String),
            expect.stringContaining('@myscope:registry=https://override.reg/'),
            expect.any(Object)
        );

        // syncNpmrc writeFileSync error is caught
        mockWriteFileSync.mockImplementationOnce(() => {
            throw new Error('EACCES');
        });
        await expect(NpmAuthService.syncNpmrc()).resolves.toBeUndefined();

        // deleteNpmAuth specific and all
        await NpmAuthService.deleteNpmAuth('scope:@org');
        expect(mockFindOneAndUpdate).toHaveBeenCalled();

        await NpmAuthService.deleteNpmAuth('all');
        expect(mockDeleteOne).toHaveBeenCalled();

        // registerSyncHandlers
        NpmAuthService.registerSyncHandlers();
        await syncHandlers['NPM_AUTH_UPDATED']?.();
    });
});
