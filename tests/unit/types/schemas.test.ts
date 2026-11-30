import { describe, it, expect } from 'vitest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import {
    validateBaseNotification,
    validateDelayedNotificationTopic,
    validateNotificationStatusTopic,
    validateNotification,
    validateOutbox,
    validateNotificationRequest,
    validateBatchNotificationRequest,
    validateNotificationTemplate,
    validateNotificationTemplateRequestSchema,
    validateNotificationTemplateUpdateRequestSchema,
    validateEditFailedNotificationRequest,
    safeValidateBaseNotification,
    safeValidateDelayedNotificationTopic,
    safeValidateNotificationStatusTopic,
    safeValidateNotification,
    safeValidateOutbox,
    safeValidateNotificationRequest,
    safeValidateBatchNotificationRequest,
    safeValidateNotificationTemplate,
    safeValidateNotificationTemplateRequestSchema,
    safeValidateNotificationTemplateUpdateRequestSchema,
    safeValidateEditFailedNotificationRequest,
    minioStorageConfigSchema,
    operationalSettingsSchema,
} from '@src/types/schemas.js';

describe('Core Schemas & Validator Helpers', () => {
    const oid = new mongoose.Types.ObjectId().toString();
    const uuid1 = crypto.randomUUID();
    const uuid2 = crypto.randomUUID();

    const baseNotif = {
        notification_id: oid,
        request_id: uuid1,
        client_id: uuid2,
        channel: 'email',
        recipient: { email: 'a@b.com' },
        content: { message: 'hello' },
        webhook_url: 'https://example.com/hook',
        retry_count: 0,
        created_at: new Date(),
    };

    it('covers validate* and safeValidate* helpers', () => {
        expect(validateBaseNotification(baseNotif).channel).toBe('email');
        expect(safeValidateBaseNotification(baseNotif).success).toBe(true);

        const delayed = {
            notification_id: oid,
            request_id: uuid1,
            client_id: uuid2,
            channel: 'email',
            target_topic: 'email_notification',
            payload: baseNotif,
            scheduled_at: new Date(),
            created_at: new Date(),
        };
        expect(validateDelayedNotificationTopic(delayed).target_topic).toBe('email_notification');
        expect(safeValidateDelayedNotificationTopic(delayed).success).toBe(true);

        const statusMsg = {
            notification_id: oid,
            request_id: uuid1,
            client_id: uuid2,
            channel: 'email',
            status: 'delivered',
            message: 'ok',
            retry_count: 0,
            webhook_url: 'https://example.com/hook',
            created_at: new Date(),
        };
        expect(validateNotificationStatusTopic(statusMsg).status).toBe('delivered');
        expect(safeValidateNotificationStatusTopic(statusMsg).success).toBe(true);

        const fullNotif = {
            request_id: uuid1,
            client_id: uuid2,
            channel: 'email',
            recipient: { email: 'a@b.com' },
            content: { message: 'hello' },
            webhook_url: 'https://example.com/hook',
            status: 'pending',
            retry_count: 0,
            created_at: new Date(),
            updated_at: new Date(),
        };
        expect(validateNotification(fullNotif).status).toBe('pending');
        expect(safeValidateNotification(fullNotif).success).toBe(true);

        const outbox = {
            notification_id: oid,
            topic: 'email_notification',
            payload: baseNotif,
            status: 'pending',
        };
        expect(validateOutbox(outbox).topic).toBe('email_notification');
        expect(safeValidateOutbox(outbox).success).toBe(true);

        const req = {
            request_id: uuid1,
            client_id: uuid2,
            channel: ['email'],
            recipient: { email: 'a@b.com' },
            content: { email: { message: 'hi' } },
            webhook_url: 'https://example.com/hook',
        };
        expect(validateNotificationRequest(req).channel).toEqual(['email']);
        expect(safeValidateNotificationRequest(req).success).toBe(true);

        const batchReq = {
            client_id: uuid2,
            channel: ['email'],
            recipients: [{ request_id: uuid1, user_id: 'u1', email: 'a@b.com' }],
            content: { email: { message: 'hi' } },
            webhook_url: 'https://example.com/hook',
        };
        expect(validateBatchNotificationRequest(batchReq).recipients).toHaveLength(1);
        expect(safeValidateBatchNotificationRequest(batchReq).success).toBe(true);

        const tpl = {
            _id: oid,
            template_id: 'tpl-1',
            name: 'Welcome',
            package: 'pkg',
            content: { message: 'hi' },
        };
        expect(validateNotificationTemplate(tpl).template_id).toBe('tpl-1');
        expect(safeValidateNotificationTemplate(tpl).success).toBe(true);
        expect(validateNotificationTemplateRequestSchema(tpl).name).toBe('Welcome');
        expect(safeValidateNotificationTemplateRequestSchema(tpl).success).toBe(true);

        const tplUpdate = { name: 'Welcome2', package: 'pkg', content: { message: 'hi' } };
        expect(validateNotificationTemplateUpdateRequestSchema(tplUpdate).name).toBe('Welcome2');
        expect(safeValidateNotificationTemplateUpdateRequestSchema(tplUpdate).success).toBe(true);

        const editFailed = { recipient: { email: 'b@c.com' }, content: { message: 'updated' } };
        expect(validateEditFailedNotificationRequest(editFailed).recipient).toEqual({ email: 'b@c.com' });
        expect(safeValidateEditFailedNotificationRequest(editFailed).success).toBe(true);
    });

    it('covers minioStorageConfigSchema and operationalSettingsSchema transforms', () => {
        const minio1 = minioStorageConfigSchema.parse({
            endPoint: 'localhost',
            port: 9000,
            useSSL: true,
            accessKey: 'ak',
            secretKey: 'sk',
            bucket: 'b',
        });
        expect(minio1.port).toBe(9000);
        expect(minio1.useSSL).toBe(true);

        const minio2 = minioStorageConfigSchema.parse({
            endPoint: 'localhost',
            port: 'bad',
            useSSL: 'false',
            accessKey: 'ak',
            secretKey: 'sk',
            bucket: 'b',
        });
        expect(minio2.port).toBeUndefined();
        expect(minio2.useSSL).toBe(false);

        const settings = operationalSettingsSchema.parse({
            api: {},
            worker: {},
            retry: {},
            delayed: {},
            recovery: { cleanup_delivered_attachments_retention_ms: 0 },
            logging: {},
        });
        expect(settings.recovery.cleanup_delivered_attachments_retention_ms).toBeNull();
    });
});
