import { describe, it, expect, vi, afterEach } from 'vitest';
import { validateJwtSecret, INSECURE_JWT_SECRET_FALLBACK, env } from '@src/config/env.config.js';
import { dynamicConfig } from '@src/config/dynamic-config.service.js';

describe('env.config', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('validateJwtSecret rejects missing, insecure fallback, and short secrets, and accepts valid secrets', () => {
        expect(() => validateJwtSecret('')).toThrow('missing');
        expect(() => validateJwtSecret(INSECURE_JWT_SECRET_FALLBACK)).toThrow('insecure placeholder');
        expect(() => validateJwtSecret('short-secret')).toThrow('too short');
        expect(validateJwtSecret('a'.repeat(32))).toBe('a'.repeat(32));
    });

    it('delegates operational getters to dynamicConfig and falls back when undefined', () => {
        const getSpy = vi.spyOn(dynamicConfig, 'get').mockImplementation(() => undefined as never);

        expect(env.MAX_BATCH_REQ_LIMIT).toBe(1000);
        expect(env.OUTBOX_POLL_INTERVAL_MS).toBe(5000);
        expect(env.OUTBOX_CLEANUP_INTERVAL_MS).toBe(60000);
        expect(env.OUTBOX_BATCH_SIZE).toBe(100);
        expect(env.OUTBOX_RETENTION_MS).toBe(300000);
        expect(env.OUTBOX_CLAIM_TIMEOUT_MS).toBe(30000);
        expect(env.IDEMPOTENCY_TTL_SECONDS).toBe(86400);
        expect(env.MAX_RETRY_COUNT).toBe(5);
        expect(env.PROCESSING_TTL_SECONDS).toBe(120);
        expect(env.RATE_LIMIT_RETRY_DELAY_MS).toBe(5000);
        expect(env.MAX_POLLER_RETRIES).toBe(3);
        expect(env.DELAYED_POLL_INTERVAL_MS).toBe(1000);
        expect(env.DELAYED_BATCH_SIZE).toBe(10);
        expect(env.RECOVERY_POLL_INTERVAL_MS).toBe(60000);
        expect(env.PROCESSING_STUCK_THRESHOLD_MS).toBe(300000);
        expect(env.PENDING_STUCK_THRESHOLD_MS).toBe(300000);
        expect(env.RECOVERY_BATCH_SIZE).toBe(50);
        expect(env.RECOVERY_CLAIM_TIMEOUT_MS).toBe(60000);
        expect(env.CLEANUP_RESOLVED_ALERTS_RETENTION_MS).toBe(86400000);
        expect(env.CLEANUP_PROCESSED_STATUS_OUTBOX_RETENTION_MS).toBe(86400000);
        expect(env.CLEANUP_DELIVERED_ATTACHMENTS_RETENTION_MS).toBeNull();
        expect(env.LOG_LEVEL).toBeDefined();
        expect(typeof env.LOG_TO_FILE).toBe('boolean');
        expect(env.SIMPLENS_MAX_FILE_SIZE).toBe(100 * 1024 * 1024);
        expect(env.SIMPLENS_MAX_FILE_COUNT).toBe(10);

        getSpy.mockImplementation((group) => {
            if (group === 'recovery') {
                return { cleanup_delivered_attachments_retention_ms: 12345 } as never;
            }
            return undefined as never;
        });
        expect(env.CLEANUP_DELIVERED_ATTACHMENTS_RETENTION_MS).toBe(12345);
    });
});
