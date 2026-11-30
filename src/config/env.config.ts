import dotenv from 'dotenv';
import { randomUUID } from 'crypto';
import { dynamicConfig } from './dynamic-config.service.js';

dotenv.config();

// Unique worker/processor ID for this instance (used for distributed locking)
const WORKER_ID = process.env.WORKER_ID || `worker-${randomUUID().slice(0, 8)}`;

export const INSECURE_JWT_SECRET_FALLBACK = "simplens-default-jwt-secret-key-change-in-production";

/**
 * Parses a comma-separated list of allowed CORS origins.
 * Wildcards ('*') are excluded because credentialed CORS must never use a wildcard.
 */
export function parseCorsAllowedOrigins(raw?: string): string[] {
    if (!raw) return [];
    return raw
        .split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter((origin) => origin.length > 0 && origin !== '*');
}

/**
 * Validates that JWT_SECRET is explicitly configured and cryptographically strong.
 * Throws a fatal error if missing, set to insecure default, or too short.
 */
export function validateJwtSecret(customSecret?: string): string {
    const secret = (customSecret !== undefined ? customSecret : process.env.JWT_SECRET)?.trim();

    if (!secret) {
        throw new Error(
            "FATAL: JWT_SECRET environment variable is missing. SimpleNS requires an explicitly configured JWT secret to secure admin tokens."
        );
    }

    if (secret === INSECURE_JWT_SECRET_FALLBACK) {
        throw new Error(
            "FATAL: JWT_SECRET is set to the default insecure placeholder. You must configure a unique, secure secret."
        );
    }

    if (secret.length < 32) {
        throw new Error(
            `FATAL: JWT_SECRET is too short (${secret.length} characters). It must be at least 32 characters long for cryptographic security.`
        );
    }

    return secret;
}

/**
 * Parses TRUST_PROXY environment variable for Express `app.set('trust proxy', ...)`.
 * Numeric strings (e.g. '1') are converted to numbers so Express interprets them
 * as hop counts rather than IP/subnet names.
 * Rejects 'true' because permissive trust proxy allows X-Forwarded-For spoofing
 * and triggers express-rate-limit's ERR_ERL_PERMISSIVE_TRUST_PROXY error.
 */
export function parseTrustProxy(raw?: string): boolean | number | string {
    const trimmed = raw?.trim();
    if (!trimmed || trimmed.toLowerCase() === 'false') return false;
    if (trimmed.toLowerCase() === 'true') {
        throw new Error(
            "FATAL: TRUST_PROXY=true is permissive and unsupported. Configure an explicit hop count (e.g. 1) or trusted proxy CIDR/preset (e.g. loopback)."
        );
    }
    if (/^\d+$/.test(trimmed)) return parseInt(trimmed, 10);
    return trimmed;
}

export const env = {
    // ========================================================================
    // 1. BOOTSTRAP ENVIRONMENT VARIABLES (from .env / process.env)
    // ========================================================================

    // Node Environment
    NODE_ENV: <string>process.env.NODE_ENV || 'development',

    // Database
    MONGO_URI: <string>process.env.MONGO_URI || "mongodb://127.0.0.1:27017/notification_service",

    // Redis
    REDIS_URL: <string>process.env.REDIS_URL || "redis://localhost:6379",

    // API Server
    PORT: <number>parseInt(process.env.PORT || "3000"),
    get JWT_SECRET(): string {
        return validateJwtSecret();
    },
    DELAYED_PARTITION: <number>parseInt(process.env.DELAYED_PARTITION || "1"),
    NOTIFICATION_STATUS_PARTITION: <number>parseInt(process.env.NOTIFICATION_STATUS_PARTITION || "1"),

    // Kafka
    BROKERS: <string[]>(process.env.BROKERS?.trim().split(',') || ["localhost:9092"]),

    // Distributed Worker Identity
    WORKER_ID,

    // Logging - Grafana Loki
    LOKI_URL: <string>process.env.LOKI_URL || "",

    // Admin Alerts (optional - auto-generated if not provided)
    ADMIN_ALERT_ENCRYPTION_KEY: <string>process.env.ADMIN_ALERT_ENCRYPTION_KEY || "",

    // Application Base Path
    BASE_PATH: <string>process.env.BASE_PATH || "",

    // CORS Allowed Origins (comma-separated; empty blocks all cross-origin browser requests)
    get CORS_ALLOWED_ORIGINS(): string[] {
        return parseCorsAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS);
    },

    // Reverse Proxy Trust Setting (false, hop count integer, or trusted subnet/CIDR/preset)
    get TRUST_PROXY(): boolean | number | string {
        return parseTrustProxy(process.env.TRUST_PROXY);
    },

    // ========================================================================
    // 2. DYNAMIC OPERATIONAL VARIABLES (Delegated to DynamicConfigService)
    // These reflect live in-memory MongoDB configuration with zero-restart updates.
    // ========================================================================

    // API
    get MAX_BATCH_REQ_LIMIT(): number {
        return dynamicConfig?.get?.('api')?.max_batch_req_limit ?? 1000;
    },
    get RATE_LIMIT_ENABLED(): boolean {
        return dynamicConfig?.get?.('api')?.rate_limit_enabled ?? true;
    },
    get RATE_LIMIT_WINDOW_MS(): number {
        return dynamicConfig?.get?.('api')?.rate_limit_window_ms ?? 60000;
    },
    get RATE_LIMIT_MAX(): number {
        return dynamicConfig?.get?.('api')?.rate_limit_max ?? 300;
    },
    get RATE_LIMIT_AUTH_MAX(): number {
        return dynamicConfig?.get?.('api')?.rate_limit_auth_max ?? 10;
    },

    // Background Worker
    get OUTBOX_POLL_INTERVAL_MS(): number {
        return dynamicConfig?.get?.('worker')?.outbox_poll_interval_ms ?? 5000;
    },
    get OUTBOX_CLEANUP_INTERVAL_MS(): number {
        return dynamicConfig?.get?.('worker')?.outbox_cleanup_interval_ms ?? 60000;
    },
    get OUTBOX_BATCH_SIZE(): number {
        return dynamicConfig?.get?.('worker')?.outbox_batch_size ?? 100;
    },
    get OUTBOX_RETENTION_MS(): number {
        return dynamicConfig?.get?.('worker')?.outbox_retention_ms ?? 300000;
    },
    get OUTBOX_CLAIM_TIMEOUT_MS(): number {
        return dynamicConfig?.get?.('worker')?.outbox_claim_timeout_ms ?? 30000;
    },

    // Idempotency & Retry
    get IDEMPOTENCY_TTL_SECONDS(): number {
        return dynamicConfig?.get?.('retry')?.idempotency_ttl_seconds ?? 86400;
    },
    get MAX_RETRY_COUNT(): number {
        return dynamicConfig?.get?.('retry')?.max_retry_count ?? 5;
    },
    get PROCESSING_TTL_SECONDS(): number {
        return dynamicConfig?.get?.('retry')?.processing_ttl_seconds ?? 120;
    },
    get RATE_LIMIT_RETRY_DELAY_MS(): number {
        return dynamicConfig?.get?.('retry')?.rate_limit_retry_delay_ms ?? 5000;
    },

    // Delayed Worker
    get MAX_POLLER_RETRIES(): number {
        return dynamicConfig?.get?.('delayed')?.max_poller_retries ?? 3;
    },
    get DELAYED_POLL_INTERVAL_MS(): number {
        return dynamicConfig?.get?.('delayed')?.delayed_poll_interval_ms ?? 1000;
    },
    get DELAYED_BATCH_SIZE(): number {
        return dynamicConfig?.get?.('delayed')?.delayed_batch_size ?? 10;
    },

    // Recovery Service
    get RECOVERY_POLL_INTERVAL_MS(): number {
        return dynamicConfig?.get?.('recovery')?.recovery_poll_interval_ms ?? 60000;
    },
    get PROCESSING_STUCK_THRESHOLD_MS(): number {
        return dynamicConfig?.get?.('recovery')?.processing_stuck_threshold_ms ?? 300000;
    },
    get PENDING_STUCK_THRESHOLD_MS(): number {
        return dynamicConfig?.get?.('recovery')?.pending_stuck_threshold_ms ?? 300000;
    },
    get RECOVERY_BATCH_SIZE(): number {
        return dynamicConfig?.get?.('recovery')?.recovery_batch_size ?? 50;
    },
    get RECOVERY_CLAIM_TIMEOUT_MS(): number {
        return dynamicConfig?.get?.('recovery')?.recovery_claim_timeout_ms ?? 60000;
    },
    get CLEANUP_RESOLVED_ALERTS_RETENTION_MS(): number {
        return dynamicConfig?.get?.('recovery')?.cleanup_resolved_alerts_retention_ms ?? 86400000;
    },
    get CLEANUP_PROCESSED_STATUS_OUTBOX_RETENTION_MS(): number {
        return dynamicConfig?.get?.('recovery')?.cleanup_processed_status_outbox_retention_ms ?? 86400000;
    },

    // Logging
    get LOG_LEVEL(): string {
        return dynamicConfig?.get?.('logging')?.log_level ?? (process.env.LOG_LEVEL || 'info');
    },
    get LOG_TO_FILE(): boolean {
        return dynamicConfig?.get?.('logging')?.log_to_file ?? (process.env.LOG_TO_FILE === 'true');
    },

    // File Attachments & Upload Limits
    get CLEANUP_DELIVERED_ATTACHMENTS_RETENTION_MS(): number | null {
        const val = dynamicConfig?.get?.('recovery')?.cleanup_delivered_attachments_retention_ms;
        if (val === null || val === undefined || val === 0 || Number.isNaN(val)) {
            return null;
        }
        return val;
    },

    get SIMPLENS_MAX_FILE_SIZE(): number {
        return dynamicConfig?.get?.('attachment')?.max_file_size ?? 100 * 1024 * 1024;
    },
    get SIMPLENS_MAX_FILE_COUNT(): number {
        return dynamicConfig?.get?.('attachment')?.max_file_count ?? 10;
    },
};
