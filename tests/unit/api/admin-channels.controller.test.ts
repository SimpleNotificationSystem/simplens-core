import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';

const mockGetAdminChannelMetadata = vi.fn();
const mockGetChannelProvider = vi.fn();
const mockHasChannelProvider = vi.fn();

vi.mock('@src/admin-alerts/channel-registry.js', () => ({
    getAdminChannelMetadata: () => mockGetAdminChannelMetadata(),
    getChannelProvider: (...args: unknown[]) => mockGetChannelProvider(...args),
    hasChannelProvider: (...args: unknown[]) => mockHasChannelProvider(...args),
}));

const mockFind = vi.fn();
const mockCreate = vi.fn();
const mockFindById = vi.fn();
const mockFindByIdAndUpdate = vi.fn();
const mockFindByIdAndDelete = vi.fn();

vi.mock('@src/database/models/admin-channel.models.js', () => ({
    default: {
        find: (...args: unknown[]) => mockFind(...args),
        create: (...args: unknown[]) => mockCreate(...args),
        findById: (...args: unknown[]) => mockFindById(...args),
        findByIdAndUpdate: (...args: unknown[]) => mockFindByIdAndUpdate(...args),
        findByIdAndDelete: (...args: unknown[]) => mockFindByIdAndDelete(...args),
    },
}));

const mockGetOrCreateEncryptionKey = vi.fn().mockResolvedValue(Buffer.alloc(32, 1));
vi.mock('@src/admin-alerts/key-manager.js', () => ({
    getOrCreateEncryptionKey: () => mockGetOrCreateEncryptionKey(),
}));

vi.mock('@src/utils/encryption.utils.js', () => ({
    encrypt: vi.fn((val: string) => `enc:${val}`),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import {
    getProviders,
    testConnection,
    validateConfig,
} from '@src/api/controllers/admin-channel.controller.js';
import {
    listAdminChannels,
    createAdminChannel,
    getAdminChannelById,
    updateAdminChannel,
    deleteAdminChannel,
} from '@src/api/controllers/admin-channels-crud.controller.js';

function createRes(): Response {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    } as unknown as Response;
}

describe('Admin Channel Controllers', () => {
    const validId = new mongoose.Types.ObjectId().toString();

    beforeEach(() => {
        vi.clearAllMocks();
        mockHasChannelProvider.mockReturnValue(true);
        mockGetChannelProvider.mockReturnValue({
            getCredentialSchema: () => [
                {
                    name: 'webhook_url',
                    label: 'Webhook URL',
                    required: true,
                    pattern: '^https://',
                },
            ],
            testConnection: vi.fn().mockResolvedValue({ success: true }),
        });
    });

    describe('admin-channel.controller', () => {
        it('getProviders returns metadata', () => {
            mockGetAdminChannelMetadata.mockReturnValue([{ type: 'discord' }]);
            const res = createRes();
            getProviders({} as Request, res);
            expect(res.json).toHaveBeenCalledWith({ providers: [{ type: 'discord' }] });
        });

        it('getProviders handles error with 500', () => {
            mockGetAdminChannelMetadata.mockImplementation(() => {
                throw new Error('boom');
            });
            const res = createRes();
            getProviders({} as Request, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });

        it('testConnection validates missing fields and unsupported type', async () => {
            const res1 = createRes();
            await testConnection({ body: {} } as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(400);

            mockHasChannelProvider.mockReturnValue(false);
            const res2 = createRes();
            await testConnection({ body: { channel_type: 'unknown', config: {} } } as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(400);
        });

        it('testConnection handles success, failure, and thrown error', async () => {
            const validDiscordUrl = 'https://discord.com/api/webhooks/123456789/abcdef';
            const res1 = createRes();
            await testConnection({ body: { channel_type: 'discord', config: { webhook_url: validDiscordUrl } } } as Request, res1);
            expect(res1.json).toHaveBeenCalledWith({ success: true, message: 'Test message sent successfully!' });

            mockGetChannelProvider.mockClear();
            const resBlocked = createRes();
            await testConnection({ body: { channel_type: 'discord', config: { webhook_url: 'http://127.0.0.1:3999/hook' } } } as Request, resBlocked);
            expect(resBlocked.status).toHaveBeenCalledWith(400);
            expect(mockGetChannelProvider).not.toHaveBeenCalled();

            mockGetChannelProvider.mockReturnValueOnce({
                testConnection: vi.fn().mockResolvedValue({ success: false, error: 'Bad webhook' }),
            });
            const res2 = createRes();
            await testConnection({ body: { channel_type: 'discord', config: { webhook_url: validDiscordUrl } } } as Request, res2);
            expect(res2.json).toHaveBeenCalledWith({ success: false, error: 'Bad webhook' });

            mockGetChannelProvider.mockImplementationOnce(() => {
                throw new Error('network error');
            });
            const res3 = createRes();
            await testConnection({ body: { channel_type: 'discord', config: { webhook_url: validDiscordUrl } } } as Request, res3);
            expect(res3.status).toHaveBeenCalledWith(500);
        });

        it('validateConfig covers missing fields, unsupported type, valid, invalid, non-string, and error', () => {
            const validDiscordUrl = 'https://discord.com/api/webhooks/123456789/abcdef';
            const res1 = createRes();
            validateConfig({ body: {} } as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(400);

            mockHasChannelProvider.mockReturnValueOnce(false);
            const res2 = createRes();
            validateConfig({ body: { channel_type: 'bad', config: {} } } as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(400);

            const res3 = createRes();
            validateConfig({ body: { channel_type: 'discord', config: { webhook_url: '' } } } as Request, res3);
            expect(res3.status).toHaveBeenCalledWith(400);
            expect(res3.json).toHaveBeenCalledWith(expect.objectContaining({ valid: false }));

            const res4 = createRes();
            validateConfig({ body: { channel_type: 'discord', config: { webhook_url: 'http://bad' } } } as Request, res4);
            expect(res4.status).toHaveBeenCalledWith(400);
            expect(res4.json).toHaveBeenCalledWith(expect.objectContaining({ valid: false }));

            const resNonStr = createRes();
            validateConfig({ body: { channel_type: 'discord', config: { webhook_url: 123 } } } as Request, resNonStr);
            expect(resNonStr.status).toHaveBeenCalledWith(400);
            expect(resNonStr.json).toHaveBeenCalledWith(expect.objectContaining({ valid: false }));

            const res5 = createRes();
            validateConfig({ body: { channel_type: 'discord', config: { webhook_url: validDiscordUrl } } } as Request, res5);
            expect(res5.json).toHaveBeenCalledWith({ valid: true });

            mockGetChannelProvider.mockImplementationOnce(() => {
                throw new Error('crash');
            });
            const res6 = createRes();
            validateConfig({ body: { channel_type: 'discord', config: { webhook_url: validDiscordUrl } } } as Request, res6);
            expect(res6.status).toHaveBeenCalledWith(500);
        });
    });

    describe('admin-channels-crud.controller', () => {
        it('listAdminChannels returns channels and handles 500', async () => {
            const lean = vi.fn().mockResolvedValue([{ name: 'c1' }]);
            const sort = vi.fn().mockReturnValue({ lean });
            const select = vi.fn().mockReturnValue({ sort });
            mockFind.mockReturnValueOnce({ select });

            const res1 = createRes();
            await listAdminChannels({} as Request, res1);
            expect(res1.json).toHaveBeenCalledWith({ channels: [{ name: 'c1' }] });

            mockFind.mockImplementationOnce(() => {
                throw new Error('db fail');
            });
            const res2 = createRes();
            await listAdminChannels({} as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(500);
        });

        it('createAdminChannel covers validation, creation, and 500', async () => {
            const res1 = createRes();
            await createAdminChannel({ body: {} } as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(400);

            mockHasChannelProvider.mockReturnValueOnce(false);
            const res2 = createRes();
            await createAdminChannel({ body: { channel_type: 'x', name: 'n', config: {} } } as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(400);

            const res3 = createRes();
            await createAdminChannel({ body: { channel_type: 'discord', name: 'n', config: { webhook_url: 123 } } } as Request, res3);
            expect(res3.status).toHaveBeenCalledWith(400);

            const res4 = createRes();
            await createAdminChannel({ body: { channel_type: 'discord', name: 'n', config: { webhook_url: '   ' } } } as Request, res4);
            expect(res4.status).toHaveBeenCalledWith(400);

            const res5 = createRes();
            await createAdminChannel({ body: { channel_type: 'discord', name: 'n', config: { webhook_url: 'http://bad' } } } as Request, res5);
            expect(res5.status).toHaveBeenCalledWith(400);

            mockCreate.mockResolvedValueOnce({
                toObject: () => ({ _id: validId, name: 'n', config: 'secret' }),
            });
            const res6 = createRes();
            await createAdminChannel({ body: { channel_type: 'discord', name: 'n', config: { webhook_url: 'https://ok' } } } as Request, res6);
            expect(res6.status).toHaveBeenCalledWith(201);
            expect(res6.json).toHaveBeenCalledWith({
                success: true,
                channel: { _id: validId, name: 'n' },
            });

            mockCreate.mockRejectedValueOnce(new Error('db fail'));
            const res7 = createRes();
            await createAdminChannel({ body: { channel_type: 'discord', name: 'n', config: { webhook_url: 'https://ok' } } } as Request, res7);
            expect(res7.status).toHaveBeenCalledWith(500);
        });

        it('getAdminChannelById covers invalid id, 404, 200, and 500', async () => {
            const res1 = createRes();
            await getAdminChannelById({ params: { id: 'bad' } } as unknown as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(400);

            const lean404 = vi.fn().mockResolvedValue(null);
            mockFindById.mockReturnValueOnce({ select: () => ({ lean: lean404 }) });
            const res2 = createRes();
            await getAdminChannelById({ params: { id: validId } } as unknown as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(404);

            const lean200 = vi.fn().mockResolvedValue({ _id: validId, name: 'c1' });
            mockFindById.mockReturnValueOnce({ select: () => ({ lean: lean200 }) });
            const res3 = createRes();
            await getAdminChannelById({ params: { id: validId } } as unknown as Request, res3);
            expect(res3.json).toHaveBeenCalledWith({ channel: { _id: validId, name: 'c1' } });

            mockFindById.mockImplementationOnce(() => {
                throw new Error('err');
            });
            const res4 = createRes();
            await getAdminChannelById({ params: { id: validId } } as unknown as Request, res4);
            expect(res4.status).toHaveBeenCalledWith(500);
        });

        it('updateAdminChannel covers invalid id, config validation, 404, 200, and 500', async () => {
            const res1 = createRes();
            await updateAdminChannel({ params: { id: 'bad' }, body: {} } as unknown as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(400);

            mockFindById.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
            const res2 = createRes();
            await updateAdminChannel({ params: { id: validId }, body: { config: {} } } as unknown as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(404);

            mockFindById.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue({ channel_type: 'discord' }) });
            const res3 = createRes();
            await updateAdminChannel({ params: { id: validId }, body: { config: { webhook_url: 123 } } } as unknown as Request, res3);
            expect(res3.status).toHaveBeenCalledWith(400);

            mockFindById.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue({ channel_type: 'discord' }) });
            const res4 = createRes();
            await updateAdminChannel({ params: { id: validId }, body: { config: { webhook_url: '' } } } as unknown as Request, res4);
            expect(res4.status).toHaveBeenCalledWith(400);

            mockFindById.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue({ channel_type: 'discord' }) });
            const res5 = createRes();
            await updateAdminChannel({ params: { id: validId }, body: { config: { webhook_url: 'http://bad' } } } as unknown as Request, res5);
            expect(res5.status).toHaveBeenCalledWith(400);

            mockFindById.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue({ channel_type: 'discord' }) });
            mockFindByIdAndUpdate.mockReturnValueOnce({ select: () => ({ lean: vi.fn().mockResolvedValue(null) }) });
            const res6 = createRes();
            await updateAdminChannel({ params: { id: validId }, body: { name: 'n2', enabled: false, alert_filters: {}, config: { webhook_url: 'https://ok' } } } as unknown as Request, res6);
            expect(res6.status).toHaveBeenCalledWith(404);

            mockFindByIdAndUpdate.mockReturnValueOnce({ select: () => ({ lean: vi.fn().mockResolvedValue({ _id: validId, name: 'n2' }) }) });
            const res7 = createRes();
            await updateAdminChannel({ params: { id: validId }, body: { name: 'n2' } } as unknown as Request, res7);
            expect(res7.json).toHaveBeenCalledWith({ success: true, channel: { _id: validId, name: 'n2' } });

            mockFindByIdAndUpdate.mockImplementationOnce(() => {
                throw new Error('err');
            });
            const res8 = createRes();
            await updateAdminChannel({ params: { id: validId }, body: { name: 'n2' } } as unknown as Request, res8);
            expect(res8.status).toHaveBeenCalledWith(500);
        });

        it('deleteAdminChannel covers invalid id, 404, 200, and 500', async () => {
            const res1 = createRes();
            await deleteAdminChannel({ params: { id: 'bad' } } as unknown as Request, res1);
            expect(res1.status).toHaveBeenCalledWith(400);

            mockFindByIdAndDelete.mockResolvedValueOnce(null);
            const res2 = createRes();
            await deleteAdminChannel({ params: { id: validId } } as unknown as Request, res2);
            expect(res2.status).toHaveBeenCalledWith(404);

            mockFindByIdAndDelete.mockResolvedValueOnce({ _id: validId });
            const res3 = createRes();
            await deleteAdminChannel({ params: { id: validId } } as unknown as Request, res3);
            expect(res3.json).toHaveBeenCalledWith({ success: true, message: 'Channel deleted' });

            mockFindByIdAndDelete.mockRejectedValueOnce(new Error('err'));
            const res4 = createRes();
            await deleteAdminChannel({ params: { id: validId } } as unknown as Request, res4);
            expect(res4.status).toHaveBeenCalledWith(500);
        });
    });
});
