import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
    baseNotificationRequestSchema,
    editFailedNotificationSchema,
    minioStorageConfigSchema,
} from '@src/types/schemas.js';
import { testConnection } from '@src/api/controllers/admin-channel.controller.js';
import { testStorageConnection } from '@src/api/controllers/storage.controller.js';

const mockChannelTestConnection = vi.fn().mockResolvedValue({ success: true });
vi.mock('@src/admin-alerts/channel-registry.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@src/admin-alerts/channel-registry.js')>();
    return {
        ...actual,
        getAdminChannelMetadata: vi.fn(() => []),
        hasChannelProvider: vi.fn((type: string) => type === 'discord' || type === 'telegram'),
        getChannelProvider: vi.fn(() => ({
            getCredentialSchema: () => [
                { name: 'webhook_url', label: 'Discord Webhook URL', required: true },
            ],
            testConnection: mockChannelTestConnection,
        })),
    };
});

const mockStorageTestConnection = vi.fn().mockResolvedValue({ success: true });
vi.mock('@src/storage/storage-registry.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@src/storage/storage-registry.js')>();
    return {
        ...actual,
        hasStorageProvider: vi.fn((type: string) => type === 'minio'),
        getStorageProvider: vi.fn(() => ({
            testConnection: mockStorageTestConnection,
            getCredentialSchema: () => [],
        })),
        getStorageProviderMetadata: vi.fn(() => []),
    };
});

vi.mock('@src/workers/utils/logger.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@src/workers/utils/logger.js')>();
    return {
        ...actual,
        apiLogger: {
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
            success: vi.fn(),
            debug: vi.fn(),
        },
    };
});

describe('SSRF Protection (SNS-02 & SNS-03)', () => {
    const app = express();
    app.use(express.json());
    app.post('/api/admin-channels/test', testConnection);
    app.post('/api/storage/test', testStorageConnection);

    beforeEach(() => {
        vi.clearAllMocks();
        mockChannelTestConnection.mockResolvedValue({ success: true });
        mockStorageTestConnection.mockResolvedValue({ success: true });
    });

    describe('SNS-02: Notification webhook_url validation', () => {
        const basePayload = {
            request_id: '550e8400-e29b-41d4-a716-446655440000',
            client_id: '550e8400-e29b-41d4-a716-446655440001',
            channel: ['mock'],
            recipient: { user_id: 'u1' },
            content: { mock: { message: 'hello' } },
        };

        it.each([
            'http://127.0.0.1:3999/webhook-callback',
            'http://localhost:3000/hook',
            'http://169.254.169.254/latest/meta-data',
            'http://10.0.0.1/internal',
            'http://[::1]:8080/hook',
            'ftp://127.0.0.1/x',
            'file:///C:/Windows/win.ini',
            'gopher://127.0.0.1:6379/_INFO',
            'https://user:pass@example.com/hook',
            'https://example.com/hook#frag',
        ])('rejects unsafe webhook_url %s at notification ingest', (webhook_url) => {
            const parsed = baseNotificationRequestSchema.safeParse({
                ...basePayload,
                webhook_url,
            });
            expect(parsed.success).toBe(false);

            const editParsed = editFailedNotificationSchema.safeParse({ webhook_url });
            expect(editParsed.success).toBe(false);
        });

        it('accepts public https webhook_url', () => {
            const parsed = baseNotificationRequestSchema.safeParse({
                ...basePayload,
                webhook_url: 'https://hooks.example.com/notify',
            });
            expect(parsed.success).toBe(true);
        });
    });

    describe('SNS-03: Admin channel & storage test endpoints', () => {
        it('rejects arbitrary internal webhook_url in POST /api/admin-channels/test', async () => {
            const res = await request(app)
                .post('/api/admin-channels/test')
                .send({
                    channel_type: 'discord',
                    config: { webhook_url: 'http://127.0.0.1:3999/discord-alert' },
                });

            expect(res.status).toBe(400);
            expect(res.body.success).toBe(false);
            expect(mockChannelTestConnection).not.toHaveBeenCalled();
        });

        it('allows valid Discord webhook URL in POST /api/admin-channels/test', async () => {
            const res = await request(app)
                .post('/api/admin-channels/test')
                .send({
                    channel_type: 'discord',
                    config: { webhook_url: 'https://discord.com/api/webhooks/123456/abcdef' },
                });

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(mockChannelTestConnection).toHaveBeenCalledTimes(1);
        });

        it('allows internal/private storage endpoints in POST /api/storage/test when valid', async () => {
            const res = await request(app)
                .post('/api/storage/test')
                .send({
                    provider_type: 'minio',
                    config: {
                        endPoint: '127.0.0.1',
                        port: '9000',
                        useSSL: 'false',
                        accessKey: 'minioadmin',
                        secretKey: 'minioadmin',
                        bucket: 'simplens-attachments',
                    },
                });

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(mockStorageTestConnection).toHaveBeenCalledTimes(1);
        });

        it('rejects invalid storage config in POST /api/storage/test before calling provider', async () => {
            const res = await request(app)
                .post('/api/storage/test')
                .send({
                    provider_type: 'minio',
                    config: {
                        endPoint: '127.0.0.1',
                        port: '99999',
                        accessKey: 'x',
                        secretKey: 'y',
                        bucket: 'b',
                    },
                });

            expect(res.status).toBe(400);
            expect(res.body.success).toBe(false);
            expect(mockStorageTestConnection).not.toHaveBeenCalled();
        });

        it('minioStorageConfigSchema allows internal hosts & custom protocols without http/https restriction', () => {
            expect(
                minioStorageConfigSchema.safeParse({
                    endPoint: 'minio.internal',
                    port: '9000',
                    useSSL: 'false',
                    accessKey: 'key',
                    secretKey: 'secret',
                    bucket: 'bucket',
                }).success
            ).toBe(true);

            expect(
                minioStorageConfigSchema.safeParse({
                    endPoint: 'user:pass@minio',
                    accessKey: 'key',
                    secretKey: 'secret',
                    bucket: 'bucket',
                }).success
            ).toBe(false);
        });
    });
});
