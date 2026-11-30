import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFind = vi.fn();
vi.mock('@src/database/models/admin-channel.models.js', () => ({
    default: {
        find: (...args: unknown[]) => mockFind(...args),
    },
}));

const mockConfigFindOne = vi.fn();
const mockConfigCreate = vi.fn();
vi.mock('@src/database/models/system-config.models.js', () => ({
    default: {
        findOne: (...args: unknown[]) => mockConfigFindOne(...args),
        create: (...args: unknown[]) => mockConfigCreate(...args),
    },
}));

const mockGetChannelProvider = vi.fn();
vi.mock('@src/admin-alerts/channel-registry.js', () => ({
    getChannelProvider: (...args: unknown[]) => mockGetChannelProvider(...args),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    adminAlertLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import { getOrCreateEncryptionKey, clearKeyCache } from '@src/admin-alerts/key-manager.js';
import { encrypt } from '@src/utils/encryption.utils.js';
import { AdminAlertService } from '@src/admin-alerts/admin-alert.service.js';

describe('Key Manager & AdminAlertService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearKeyCache();
    });

    describe('getOrCreateEncryptionKey', () => {
        it('returns cached key on subsequent calls and creates key in DB if missing', async () => {
            mockConfigFindOne.mockResolvedValueOnce(null);
            mockConfigCreate.mockImplementationOnce(async (doc: { value: string }) => doc);

            const key1 = await getOrCreateEncryptionKey();
            expect(key1).toBeInstanceOf(Buffer);
            expect(key1.length).toBe(32);
            expect(mockConfigCreate).toHaveBeenCalledOnce();

            const key2 = await getOrCreateEncryptionKey();
            expect(key2).toBe(key1);
            expect(mockConfigFindOne).toHaveBeenCalledTimes(1);
        });

        it('loads existing key from MongoDB when present', async () => {
            const hexKey = Buffer.alloc(32, 7).toString('hex');
            mockConfigFindOne.mockResolvedValueOnce({ key: 'admin_alert_encryption_key', value: hexKey });

            const key = await getOrCreateEncryptionKey();
            expect(key.toString('hex')).toBe(hexKey);
            expect(mockConfigCreate).not.toHaveBeenCalled();
        });
    });

    describe('AdminAlertService.sendAlert', () => {
        it('no-ops when no channels are configured', async () => {
            mockFind.mockResolvedValueOnce([]);
            await AdminAlertService.sendAlert('service_health', 'down');
            expect(mockFind).toHaveBeenCalledOnce();
        });

        it('decrypts config, sends alert, handles provider failure and throttling', async () => {
            const hexKey = Buffer.alloc(32, 9).toString('hex');
            mockConfigFindOne.mockResolvedValue({ value: hexKey });
            const keyBuf = Buffer.from(hexKey, 'hex');
            const encCfg = encrypt(JSON.stringify({ webhook_url: 'https://discord.com/api/webhooks/1/2' }), keyBuf);

            const mockSendOk = vi.fn().mockResolvedValue({ success: true });
            const mockSendFail = vi.fn().mockResolvedValue({ success: false, error: 'rate limited' });

            mockFind.mockResolvedValueOnce([
                { name: 'ch1', channel_type: 'discord', config: encCfg },
                { name: 'ch2', channel_type: 'discord', config: encCfg },
                { name: 'ch3', channel_type: 'discord', config: 'corrupted-ciphertext' },
            ]);

            mockGetChannelProvider
                .mockReturnValueOnce({ send: mockSendOk })
                .mockReturnValueOnce({ send: mockSendFail });

            await AdminAlertService.sendAlert('failed_notification', 'Job failed', { severity: 'critical' });

            expect(mockSendOk).toHaveBeenCalledOnce();
            expect(mockSendFail).toHaveBeenCalledOnce();

            // Second call within throttle window is skipped
            await AdminAlertService.sendAlert('failed_notification', 'Job failed again');
            expect(mockFind).toHaveBeenCalledTimes(1);
        });

        it('catches outer errors without throwing', async () => {
            mockFind.mockRejectedValueOnce(new Error('mongo down'));
            await expect(AdminAlertService.sendAlert('ghost_delivery', 'msg')).resolves.toBeUndefined();
        });
    });
});
