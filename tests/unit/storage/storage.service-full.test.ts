import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFileFindOne = vi.fn();
const mockFileDeleteOne = vi.fn().mockResolvedValue({});
const mockFileCreate = vi.fn();
vi.mock('@src/database/models/file-attachment.models.js', () => ({
    default: {
        findOne: (...args: unknown[]) => mockFileFindOne(...args),
        deleteOne: (...args: unknown[]) => mockFileDeleteOne(...args),
        create: (...args: unknown[]) => mockFileCreate(...args),
    },
}));

const mockProviderFindById = vi.fn();
const mockProviderFindOne = vi.fn();
vi.mock('@src/database/models/storage-provider.models.js', () => ({
    default: {
        findById: (...args: unknown[]) => {
            const res = mockProviderFindById(...args);
            return Object.assign(Promise.resolve(res), { lean: () => Promise.resolve(res) });
        },
        findOne: (...args: unknown[]) => {
            const res = mockProviderFindOne(...args);
            return Object.assign(Promise.resolve(res), { lean: () => Promise.resolve(res) });
        },
    },
}));

const mockHasStorageProvider = vi.fn();
const mockGetStorageProvider = vi.fn();
vi.mock('@src/storage/storage-registry.js', () => ({
    registerStorageProvider: vi.fn(),
    hasStorageProvider: (...args: unknown[]) => mockHasStorageProvider(...args),
    getStorageProvider: (...args: unknown[]) => mockGetStorageProvider(...args),
}));

vi.mock('@src/admin-alerts/key-manager.js', () => ({
    getOrCreateEncryptionKey: vi.fn().mockResolvedValue(Buffer.alloc(32, 1)),
}));

vi.mock('@src/utils/encryption.utils.js', () => ({
    decrypt: vi.fn(() => JSON.stringify({ bucket: 'b1' })),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    })),
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import { StorageService } from '@src/storage/storage.service.js';

describe('StorageService Full Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('downloadFile throws when missing, no provider, or download fails, and returns data on success', async () => {
        mockFileFindOne.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
        await expect(StorageService.downloadFile('f1')).rejects.toThrow('File not found');

        mockFileFindOne.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue({ file_id: 'f1', storage_provider: 'minio' }),
        });
        mockProviderFindOne.mockReturnValueOnce(null);
        await expect(StorageService.downloadFile('f1')).rejects.toThrow('No storage provider available');

        const mockProv = { download: vi.fn().mockResolvedValue({ success: false, error: 'read err' }) };
        mockFileFindOne.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue({ file_id: 'f1', storage_provider: 'minio', storage_provider_id: 'sp1' }),
        });
        mockProviderFindById.mockReturnValueOnce({ _id: 'sp1', provider_type: 'minio', enabled: true, config: 'enc' });
        mockHasStorageProvider.mockReturnValue(true);
        mockGetStorageProvider.mockReturnValue(mockProv);
        await expect(StorageService.downloadFile('f1')).rejects.toThrow('read err');

        mockProv.download.mockResolvedValueOnce({ success: true, buffer: Buffer.from('ok') });
        mockFileFindOne.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue({ file_id: 'f1', storage_provider: 'minio', storage_provider_id: 'sp1' }),
        });
        mockProviderFindById.mockReturnValueOnce({ _id: 'sp1', provider_type: 'minio', enabled: true, config: 'enc' });
        const res = await StorageService.downloadFile('f1');
        expect(res.download.success).toBe(true);
    });

    it('deleteFile handles missing attachment, disabled provider, provider delete failure, missing registry type, and success', async () => {
        mockFileFindOne.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
        expect(await StorageService.deleteFile('f1')).toBe(false);

        // Provider disabled/missing
        mockFileFindOne.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue({ file_id: 'f1', storage_provider: 'minio', storage_provider_id: 'sp1' }),
        });
        mockProviderFindById.mockReturnValueOnce(null);
        mockProviderFindOne.mockReturnValueOnce(null);
        await expect(StorageService.deleteFile('f1')).rejects.toThrow('not configured or is disabled');

        // Provider delete fails
        const mockProv = { delete: vi.fn().mockResolvedValue({ success: false, error: 's3 err' }) };
        mockFileFindOne.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue({ file_id: 'f1', storage_provider: 'minio', storage_provider_id: 'sp1' }),
        });
        mockProviderFindById.mockReturnValueOnce({ _id: 'sp1', name: 'MinIO', provider_type: 'minio', enabled: true, config: 'enc' });
        mockHasStorageProvider.mockReturnValueOnce(true);
        mockGetStorageProvider.mockReturnValueOnce(mockProv);
        await expect(StorageService.deleteFile('f1')).rejects.toThrow('Failed to delete file');

        // Unknown provider type in registry still deletes DB record
        mockFileFindOne.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue({ file_id: 'f1', storage_provider: 'legacy' }),
        });
        mockHasStorageProvider.mockReturnValueOnce(false);
        expect(await StorageService.deleteFile('f1')).toBe(true);
        expect(mockFileDeleteOne).toHaveBeenCalledWith({ file_id: 'f1' });

        // Normal success
        mockProv.delete.mockResolvedValueOnce({ success: true });
        mockFileFindOne.mockReturnValueOnce({
            lean: vi.fn().mockResolvedValue({ file_id: 'f1', storage_provider: 'minio', storage_provider_id: 'sp1' }),
        });
        mockProviderFindById.mockReturnValueOnce({ _id: 'sp1', name: 'MinIO', provider_type: 'minio', enabled: true, config: 'enc' });
        mockHasStorageProvider.mockReturnValueOnce(true);
        mockGetStorageProvider.mockReturnValueOnce(mockProv);
        expect(await StorageService.deleteFile('f1')).toBe(true);
    });
});
