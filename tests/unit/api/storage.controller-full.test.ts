import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { EventEmitter } from 'events';

const mockResolveEffectiveLimits = vi.fn();
const mockGetFileMetadata = vi.fn();
const mockDownloadFile = vi.fn();
const mockGetActiveProvider = vi.fn();

vi.mock('@src/storage/storage.service.js', () => ({
    StorageService: {
        resolveEffectiveLimits: (...args: unknown[]) => mockResolveEffectiveLimits(...args),
        getFileMetadata: (...args: unknown[]) => mockGetFileMetadata(...args),
        downloadFile: (...args: unknown[]) => mockDownloadFile(...args),
        getActiveProvider: () => mockGetActiveProvider(),
    },
}));

vi.mock('@src/storage/streaming-storage-engine.js', () => ({
    createStreamingStorageEngine: vi.fn(() => ({
        _handleFile: vi.fn(),
        _removeFile: vi.fn(),
    })),
}));

const mockGetStorageProvider = vi.fn();
const mockHasStorageProvider = vi.fn();
const mockGetStorageProviderMetadata = vi.fn();
vi.mock('@src/storage/storage-registry.js', () => ({
    getStorageProvider: (...args: unknown[]) => mockGetStorageProvider(...args),
    hasStorageProvider: (...args: unknown[]) => mockHasStorageProvider(...args),
    getStorageProviderMetadata: () => mockGetStorageProviderMetadata(),
}));

const mockStorageFind = vi.fn();
const mockStorageCreate = vi.fn();
const mockStorageFindById = vi.fn();
const mockStorageUpdateMany = vi.fn().mockResolvedValue({});
const mockStorageFindByIdAndDelete = vi.fn();

vi.mock('@src/database/models/storage-provider.models.js', () => ({
    default: {
        find: () => ({ select: () => ({ sort: () => ({ lean: () => mockStorageFind() }) }) }),
        create: (...args: unknown[]) => mockStorageCreate(...args),
        findById: (...args: unknown[]) => mockStorageFindById(...args),
        updateMany: (...args: unknown[]) => mockStorageUpdateMany(...args),
        findByIdAndDelete: (...args: unknown[]) => mockStorageFindByIdAndDelete(...args),
    },
}));

vi.mock('@src/admin-alerts/key-manager.js', () => ({
    getOrCreateEncryptionKey: vi.fn().mockResolvedValue(Buffer.alloc(32, 1)),
}));

vi.mock('@src/utils/encryption.utils.js', () => ({
    encrypt: vi.fn((s: string) => `enc:${s}`),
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
    fileUploadMiddleware,
    uploadFiles,
    getFileMetadata,
    downloadFile,
    getActiveStorageProviderStatus,
    getAvailableStorageProviders,
    testStorageConnection,
    listStorageProviders,
    createStorageProvider,
    updateStorageProvider,
    activateStorageProvider,
    deleteStorageProvider,
} from '@src/api/controllers/storage.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
        send: vi.fn(),
    } as unknown as Response;
}

describe('Storage Controller Full Coverage', () => {
    const validId = new mongoose.Types.ObjectId().toString();

    beforeEach(() => {
        vi.clearAllMocks();
        mockHasStorageProvider.mockReturnValue(true);
        mockGetStorageProvider.mockReturnValue({
            getCredentialSchema: () => [{ name: 'bucket', label: 'Bucket', required: true }],
            testConnection: vi.fn().mockResolvedValue({ success: true }),
        });
    });

    it('fileUploadMiddleware handles disabled attachments, content-length 0, and resolve errors', async () => {
        mockResolveEffectiveLimits.mockResolvedValueOnce({ enabled: false, maxFileSize: 100, maxCount: 1 });
        const req1 = Object.assign(new EventEmitter(), { query: { channel: 'email' }, headers: {} }) as unknown as Request;
        const res1 = createRes();
        await fileUploadMiddleware(req1, res1, vi.fn() as NextFunction);
        expect(res1.status).toHaveBeenCalledWith(400);

        mockResolveEffectiveLimits.mockResolvedValueOnce({ enabled: true, maxFileSize: 100, maxCount: 1 });
        const req2 = Object.assign(new EventEmitter(), { query: {}, headers: { 'content-length': '0' } }) as unknown as Request;
        const res2 = createRes();
        await fileUploadMiddleware(req2, res2, vi.fn() as NextFunction);
        expect(res2.status).toHaveBeenCalledWith(400);

        mockResolveEffectiveLimits.mockRejectedValueOnce(new Error('boom'));
        const req3 = Object.assign(new EventEmitter(), { query: {}, headers: {} }) as unknown as Request;
        const res3 = createRes();
        await fileUploadMiddleware(req3, res3, vi.fn() as NextFunction);
        expect(res3.status).toHaveBeenCalledWith(500);
    });

    it('uploadFiles, getFileMetadata, and downloadFile cover success, buffer, stream, 404, and error branches', async () => {
        const resU = createRes();
        await uploadFiles({ files: [{ originalname: 'a.txt', mimetype: 'text/plain', size: 10 }] } as unknown as Request, resU);
        expect(resU.status).toHaveBeenCalledWith(200);

        mockGetFileMetadata.mockRejectedValueOnce(new Error('db fail'));
        const resM = createRes();
        await getFileMetadata({ params: { id: 'f1' } } as unknown as Request, resM);
        expect(resM.status).toHaveBeenCalledWith(500);

        mockDownloadFile.mockResolvedValueOnce({
            attachment: { mime_type: 'text/plain', filename: 'a.txt' },
            download: { buffer: Buffer.from('hi') },
        });
        const resD1 = createRes();
        await downloadFile({ params: { id: 'f1' } } as unknown as Request, resD1);
        expect(resD1.send).toHaveBeenCalled();

        const mockStream = { pipe: vi.fn() };
        mockDownloadFile.mockResolvedValueOnce({
            attachment: { mime_type: 'text/plain', filename: 'a.txt' },
            download: { stream: mockStream },
        });
        const resD2 = createRes();
        await downloadFile({ params: { id: 'f1' } } as unknown as Request, resD2);
        expect(mockStream.pipe).toHaveBeenCalledWith(resD2);

        mockDownloadFile.mockResolvedValueOnce({
            attachment: { mime_type: 'text/plain', filename: 'a.txt' },
            download: {},
        });
        const resD3 = createRes();
        await downloadFile({ params: { id: 'f1' } } as unknown as Request, resD3);
        expect(resD3.status).toHaveBeenCalledWith(500);

        mockDownloadFile.mockRejectedValueOnce(new Error('not found'));
        const resD4 = createRes();
        await downloadFile({ params: { id: 'f1' } } as unknown as Request, resD4);
        expect(resD4.status).toHaveBeenCalledWith(404);
    });

    it('getActiveStorageProviderStatus, getAvailableStorageProviders, testStorageConnection, listStorageProviders cover 200/400/500', async () => {
        mockGetActiveProvider.mockRejectedValueOnce(new Error('err'));
        const res1 = createRes();
        await getActiveStorageProviderStatus({} as Request, res1);
        expect(res1.status).toHaveBeenCalledWith(500);

        mockGetStorageProviderMetadata.mockImplementationOnce(() => { throw new Error('err'); });
        const res2 = createRes();
        getAvailableStorageProviders({} as Request, res2);
        expect(res2.status).toHaveBeenCalledWith(500);

        const res3 = createRes();
        await testStorageConnection({ body: {} } as Request, res3);
        expect(res3.status).toHaveBeenCalledWith(400);

        const validMinioConfig = {
            endPoint: '127.0.0.1',
            port: '9000',
            useSSL: 'false',
            accessKey: 'minioadmin',
            secretKey: 'minioadmin',
            bucket: 'simplens-attachments',
        };

        const resBadConfig = createRes();
        await testStorageConnection({ body: { provider_type: 'minio', config: {} } } as Request, resBadConfig);
        expect(resBadConfig.status).toHaveBeenCalledWith(400);

        mockGetStorageProvider.mockReturnValueOnce({
            testConnection: vi.fn().mockResolvedValue({ success: false, error: 'conn refused' }),
        });
        const res4 = createRes();
        await testStorageConnection({ body: { provider_type: 'minio', config: validMinioConfig } } as Request, res4);
        expect(res4.status).toHaveBeenCalledWith(400);

        mockGetStorageProvider.mockImplementationOnce(() => { throw new Error('crash'); });
        const res5 = createRes();
        await testStorageConnection({ body: { provider_type: 'minio', config: validMinioConfig } } as Request, res5);
        expect(res5.status).toHaveBeenCalledWith(500);

        mockStorageFind.mockResolvedValueOnce([{ name: 's1' }]);
        const res6 = createRes();
        await listStorageProviders({} as Request, res6);
        expect(res6.json).toHaveBeenCalledWith({ providers: [{ name: 's1' }] });

        mockStorageFind.mockRejectedValueOnce(new Error('err'));
        const res7 = createRes();
        await listStorageProviders({} as Request, res7);
        expect(res7.status).toHaveBeenCalledWith(500);
    });

    it('createStorageProvider, updateStorageProvider, activateStorageProvider, deleteStorageProvider cover all branches', async () => {
        mockHasStorageProvider.mockReturnValueOnce(false);
        const resC1 = createRes();
        await createStorageProvider({ body: { name: 'n', provider_type: 'minio', config: {} } } as Request, resC1);
        expect(resC1.status).toHaveBeenCalledWith(400);

        const resC2 = createRes();
        await createStorageProvider({ body: { name: 'n', provider_type: 'minio', config: { bucket: '' } } } as Request, resC2);
        expect(resC2.status).toHaveBeenCalledWith(400);

        mockStorageCreate.mockRejectedValueOnce(new Error('db fail'));
        const resC3 = createRes();
        await createStorageProvider({ body: { name: 'n', provider_type: 'minio', config: { bucket: 'b' } } } as Request, resC3);
        expect(resC3.status).toHaveBeenCalledWith(500);

        // updateStorageProvider
        const resU1 = createRes();
        await updateStorageProvider({ params: { id: 'bad' }, body: {} } as unknown as Request, resU1);
        expect(resU1.status).toHaveBeenCalledWith(400);

        const resU2 = createRes();
        await updateStorageProvider({ params: { id: validId }, body: { enabled: 'bad' } } as unknown as Request, resU2);
        expect(resU2.status).toHaveBeenCalledWith(400);

        mockStorageFindById.mockResolvedValueOnce(null);
        const resU3 = createRes();
        await updateStorageProvider({ params: { id: validId }, body: { name: 'x' } } as unknown as Request, resU3);
        expect(resU3.status).toHaveBeenCalledWith(404);

        const mockDoc = {
            _id: validId,
            name: 'old',
            provider_type: 'minio',
            enabled: true,
            is_active: false,
            config: '',
            updated_at: new Date(),
            save: vi.fn().mockResolvedValue(undefined),
        };
        mockStorageFindById.mockResolvedValueOnce(mockDoc);
        const resU4 = createRes();
        await updateStorageProvider({
            params: { id: validId },
            body: { name: 'new', enabled: false, is_active: true, config: { bucket: 'b' } },
        } as unknown as Request, resU4);
        expect(resU4.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

        mockStorageFindById.mockResolvedValueOnce(mockDoc);
        const resU5 = createRes();
        await updateStorageProvider({
            params: { id: validId },
            body: { config: { bucket: '' } },
        } as unknown as Request, resU5);
        expect(resU5.status).toHaveBeenCalledWith(400);

        // activateStorageProvider
        const resA1 = createRes();
        await activateStorageProvider({ params: { id: 'bad' } } as unknown as Request, resA1);
        expect(resA1.status).toHaveBeenCalledWith(400);

        mockStorageFindById.mockResolvedValueOnce(null);
        const resA2 = createRes();
        await activateStorageProvider({ params: { id: validId } } as unknown as Request, resA2);
        expect(resA2.status).toHaveBeenCalledWith(404);

        // deleteStorageProvider
        const resDel1 = createRes();
        await deleteStorageProvider({ params: { id: 'bad' } } as unknown as Request, resDel1);
        expect(resDel1.status).toHaveBeenCalledWith(400);

        mockStorageFindByIdAndDelete.mockResolvedValueOnce(null);
        const resDel2 = createRes();
        await deleteStorageProvider({ params: { id: validId } } as unknown as Request, resDel2);
        expect(resDel2.status).toHaveBeenCalledWith(404);

        mockStorageFindByIdAndDelete.mockResolvedValueOnce({ _id: validId });
        const resDel3 = createRes();
        await deleteStorageProvider({ params: { id: validId } } as unknown as Request, resDel3);
        expect(resDel3.json).toHaveBeenCalledWith({ success: true, message: 'Storage provider deleted successfully' });
    });
});
