import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockBucketExists = vi.fn();
const mockMakeBucket = vi.fn();
const mockPutObject = vi.fn();
const mockGetObject = vi.fn();
const mockStatObject = vi.fn();
const mockRemoveObject = vi.fn();
const mockPresignedGetObject = vi.fn();

vi.mock('minio', () => ({
    Client: vi.fn(function () {
        return {
            bucketExists: (...args: unknown[]) => mockBucketExists(...args),
            makeBucket: (...args: unknown[]) => mockMakeBucket(...args),
            putObject: (...args: unknown[]) => mockPutObject(...args),
            getObject: (...args: unknown[]) => mockGetObject(...args),
            statObject: (...args: unknown[]) => mockStatObject(...args),
            removeObject: (...args: unknown[]) => mockRemoveObject(...args),
            presignedGetObject: (...args: unknown[]) => mockPresignedGetObject(...args),
        };
    }),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
    },
}));

import { MinioStorageProvider } from '@src/storage/providers/minio.storage.js';

describe('MinioStorageProvider Full Coverage', () => {
    const validConfig = {
        endPoint: 'localhost',
        port: '9000',
        useSSL: 'false',
        accessKey: 'minio',
        secretKey: 'minio123',
        bucket: 'test-bucket',
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('handles unconfigured provider gracefully', async () => {
        const prov = new MinioStorageProvider({});
        expect(await prov.download('f1')).toEqual({ success: false, error: 'MinIO client not configured' });
        expect(await prov.delete('f1')).toEqual({ success: false, error: 'MinIO client not configured' });
        expect(await prov.exists('f1')).toBe(false);
        await expect(prov.getUrl('f1')).rejects.toThrow('MinIO client not configured');
        expect(await prov.testConnection()).toEqual({
            success: false,
            error: 'MinIO configuration is invalid or incomplete',
        });
    });

    it('download, delete, exists, getUrl, and testConnection work and handle errors', async () => {
        const prov = new MinioStorageProvider(validConfig);

        mockGetObject.mockResolvedValueOnce('stream-obj');
        mockStatObject.mockResolvedValueOnce({
            metaData: {
                'content-type': 'application/pdf',
                'x-amz-meta-filename': encodeURIComponent('doc.pdf'),
            },
        });
        const dl = await prov.download('f1');
        expect(dl).toEqual({
            success: true,
            stream: 'stream-obj',
            contentType: 'application/pdf',
            filename: 'doc.pdf',
        });

        mockGetObject.mockRejectedValueOnce(new Error('not found'));
        expect(await prov.download('f1')).toEqual({ success: false, error: 'not found' });

        mockRemoveObject.mockResolvedValueOnce(undefined);
        expect(await prov.delete('f1')).toEqual({ success: true });
        mockRemoveObject.mockRejectedValueOnce(new Error('del err'));
        expect(await prov.delete('f1')).toEqual({ success: false, error: 'del err' });

        mockStatObject.mockResolvedValueOnce({});
        expect(await prov.exists('f1')).toBe(true);
        mockStatObject.mockRejectedValueOnce(new Error('nope'));
        expect(await prov.exists('f1')).toBe(false);

        mockPresignedGetObject.mockResolvedValueOnce('https://minio/presigned');
        expect(await prov.getUrl('f1', { expiresInSeconds: 60 })).toBe('https://minio/presigned');

        mockBucketExists.mockResolvedValueOnce(false);
        mockMakeBucket.mockResolvedValueOnce(undefined);
        expect(await prov.testConnection()).toEqual({ success: true });

        mockBucketExists.mockRejectedValueOnce(new Error('conn refused'));
        expect(await prov.testConnection()).toEqual({ success: false, error: 'conn refused' });
    });
});
