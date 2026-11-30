import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreate = vi.fn();
const mockFindOne = vi.fn();
const mockFindOneAndUpdate = vi.fn();
const mockDeleteOne = vi.fn();

vi.mock('@src/database/models/upload-lock.models.js', () => ({
    default: {
        create: (...args: unknown[]) => mockCreate(...args),
        findOne: (...args: unknown[]) => mockFindOne(...args),
        findOneAndUpdate: (...args: unknown[]) => mockFindOneAndUpdate(...args),
        deleteOne: (...args: unknown[]) => mockDeleteOne(...args),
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

import { UploadLockService } from '@src/storage/upload-lock.service.js';

describe('UploadLockService Extra Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('handles unexpected errors on acquireLock and releaseLock', async () => {
        mockCreate.mockRejectedValueOnce(new Error('unexpected db err'));
        expect(await UploadLockService.acquireLock('k1', 'holder1')).toBe(false);

        mockDeleteOne.mockRejectedValueOnce(new Error('release err'));
        await expect(UploadLockService.releaseLock('k1', 'holder1')).resolves.toBeUndefined();
    });

    it('acquireWithWait retries until timeout and returns false', async () => {
        mockCreate.mockRejectedValue({ code: 11000 });
        mockFindOne.mockResolvedValue({ expires_at: new Date(Date.now() + 60000) });

        const acquired = await UploadLockService.acquireWithWait('k2', 'holder2', 25, 10);
        expect(acquired).toBe(false);
    });
});
