/**
 * Core Types for SimpleNS
 * 
 * These types are channel-agnostic. Channel-specific types and schemas
 * are provided by plugins via @simplens/sdk.
 */

import { z } from 'zod';

// ============================================================================
// DYNAMIC CHANNEL SUPPORT
// ============================================================================

/**
 * Channel is a dynamic string. Channels are registered by plugins at runtime.
 */
export type Channel = string;

/**
 * Get Kafka topic name for a channel
 */
export const getTopicForChannel = (channel: Channel): string => {
    return `${channel}_notification`;
};

// ============================================================================
// CORE TOPICS
// ============================================================================

/**
 * Core Kafka topics used by SimpleNS
 */
export enum CORE_TOPICS {
    delayed_notification = "delayed_notification",
    notification_status = "notification_status"
}

// ============================================================================
// STATUS ENUMS
// ============================================================================

export enum NOTIFICATION_STATUS {
    delivered = "delivered",
    pending = "pending",
    processing = "processing",
    failed = "failed"
}

export enum NOTIFICATION_STATUS_SF {
    delivered = "delivered",
    failed = "failed"
}

export enum OUTBOX_STATUS {
    pending = "pending",
    processing = "processing",
    published = "published"
}

export enum ALERT_TYPE {
    ghost_delivery = "ghost_delivery",
    stuck_processing = "stuck_processing",
    orphaned_pending = "orphaned_pending"
}

export type RefillInterval = 'second' | 'minute' | 'hour' | 'day';

export interface DeliveryResult {
    success: boolean;
    messageId?: string;
    provider?: string;
    providerResponse?: unknown;
    error?: {
        code: string;
        message: string;
        retryable: boolean;
    };
    attempts?: ProviderAttempt[];
}

export interface ProviderConfig {
    id: string;
    credentials: Record<string, string>;
    options?: ProviderOptions;
}

export interface SimpleNSProvider<TNotification extends BaseNotification = BaseNotification> {
    readonly manifest: ProviderManifest;

    getNotificationSchema(): z.ZodSchema<TNotification>;
    getRecipientSchema(): z.ZodObject<Record<string, z.ZodTypeAny>>;
    getContentSchema(): z.ZodObject<Record<string, z.ZodTypeAny>>;
    getRateLimitConfig(): RateLimitConfig;
    getFileAttachmentConfig?(): FileAttachmentConfig | undefined;

    initialize(config: ProviderConfig): Promise<void>;
    healthCheck(): Promise<boolean>;
    send(notification: TNotification): Promise<DeliveryResult>;
    shutdown(): Promise<void>;
}

// ============================================================================
// SCHEMA IMPORTS
// ============================================================================

import {
    delayedNotificationTopicSchema,
    notificationStatusTopicSchema,
    notificationSchema,
    outboxSchema,
    alertSchema,
    statusOutboxSchema,
    baseNotificationRequestSchema,
    baseBatchNotificationRequestSchema,
    baseNotificationSchema,
    providerAttemptSchema,
    // Admin channel schemas
    adminChannelSchema,
    systemConfigSchema,
    encryptedConfigSchema,
    alertFiltersSchema,
    discordConfigSchema,
    telegramConfigSchema,
    ADMIN_CHANNEL_TYPE,
    ADMIN_ALERT_TYPE,
    notificationTemplateSchema,
    // Plugin & Provider schemas
    encryptedCredentialsSchema,
    providerManifestSchema,
    providerConfigOptionsSchema,
    providerConfigEntrySchema,
    pluginSchema,
    providerSchema,
    channelRoutingSchema,
    operationalSettingsSchema,
    partialOperationalSettingsSchema,
    adminSetupSchema,
    adminLoginSchema,
    npmRegistryConfigSchema,
    npmRegistryStatusSchema,
    npmAuthConfigSchema,
    npmAuthStatusSchema,
    installPluginPayloadSchema,
    changePluginVersionSchema,
    uninstallPluginSchema,
    npmPackageNameSchema,
    npmPackageVersionSchema,
    providerRateLimitConfigDetailsSchema,
    providerRateLimitRealtimeStatusSchema,
    providerRateLimitStatusSchema,
    providerRateLimitSummarySchema,
    providerRateLimitListResponseSchema,
    apiKeyUsageSchema,
    apiKeyStatusSchema,
    apiKeyTypeSchema,
    apiKeyDocSchema,
    createApiKeySchema,
    apiKeyResponseSchema,
    createApiKeyResponseSchema,
    fileAttachmentConfigSchema,
    fileAttachmentItemSchema,
    fileAttachmentArraySchema,
    storageProviderCreateSchema,
    storageProviderUpdateSchema,
    minioStorageConfigSchema,
    editFailedNotificationSchema,
} from "./schemas.js";

// ============================================================================
// TYPE EXPORTS
// ============================================================================

export type EditFailedNotificationRequest = z.infer<typeof editFailedNotificationSchema>;

export type delayed_notification_topic = z.infer<typeof delayedNotificationTopicSchema>;

export type notification_status_topic = z.infer<typeof notificationStatusTopicSchema>;

export type notification = z.infer<typeof notificationSchema>;

export type outbox = z.infer<typeof outboxSchema>;

export type notification_request = z.infer<typeof baseNotificationRequestSchema>;

export type batch_notification_request = z.infer<typeof baseBatchNotificationRequestSchema>;

export type alert = z.infer<typeof alertSchema>;

export type status_outbox = z.infer<typeof statusOutboxSchema>;

export type base_notification = z.infer<typeof baseNotificationSchema>;

export type ProviderAttempt = z.infer<typeof providerAttemptSchema>;

export type BaseNotification = Omit<base_notification, 'notification_id'> & {
    notification_id: string;
};
export type ProviderManifest = provider_manifest;
export type RateLimitConfig = {
    maxTokens: number;
    refillRate: number;
    refillInterval?: RefillInterval;
};

export interface RateLimitResult {
    allowed: boolean;
    remainingTokens: number;
    retryAfterMs?: number;
    queuePosition?: number;
}

export type HealthChecker = () => Promise<boolean>;

// ============================================================================
// ADMIN NOTIFICATION CHANNEL TYPES
// ============================================================================

export type admin_channel = z.infer<typeof adminChannelSchema>;
export type system_config = z.infer<typeof systemConfigSchema>;
export type encrypted_config = z.infer<typeof encryptedConfigSchema>;
export type alert_filters = z.infer<typeof alertFiltersSchema>;
export type discord_config = z.infer<typeof discordConfigSchema>;
export type telegram_config = z.infer<typeof telegramConfigSchema>;
export type AdminChannelType = (typeof ADMIN_CHANNEL_TYPE)[number];
export type AdminAlertType = (typeof ADMIN_ALERT_TYPE)[number];
export type notification_template = z.infer<typeof notificationTemplateSchema>;

// ============================================================================
// PLUGIN & PROVIDER MANAGEMENT TYPES
// ============================================================================

export type encrypted_credentials = z.infer<typeof encryptedCredentialsSchema>;
export type file_attachment_config = z.infer<typeof fileAttachmentConfigSchema>;
export type file_attachment_item = z.infer<typeof fileAttachmentItemSchema>;
export type file_attachment_array = z.infer<typeof fileAttachmentArraySchema>;
export type provider_manifest = z.infer<typeof providerManifestSchema>;
export type plugin_document = z.infer<typeof pluginSchema>;
export type provider_document = z.infer<typeof providerSchema>;
export type channel_routing_document = z.infer<typeof channelRoutingSchema>;
export type npm_registry_config = z.infer<typeof npmRegistryConfigSchema>;
export type npm_registry_status = z.infer<typeof npmRegistryStatusSchema>;
export type npm_auth_config = z.infer<typeof npmAuthConfigSchema>;
export type npm_auth_status = z.infer<typeof npmAuthStatusSchema>;
export type install_plugin_payload = z.infer<typeof installPluginPayloadSchema>;

export interface KafkaConsumerState {
    consumer: import('kafkajs').Consumer | null;
    isConsuming: boolean;
}

export interface OutboxCronState {
    pollIntervalId: NodeJS.Timeout | null;
    cleanupIntervalId: NodeJS.Timeout | null;
    statusPollIntervalId: NodeJS.Timeout | null;
    isPolling: boolean;
    isCleaningUp: boolean;
    isPollingStatus: boolean;
    shouldStop: boolean;
}

export interface RecoveryCronState {
    intervalId: NodeJS.Timeout | null;
    isRunning: boolean;
    shouldStop: boolean;
    healthChecker: HealthChecker | null;
    consecutiveFailures: number;
}

export interface ChannelResult {
    success: boolean;
    error?: string;
}

export interface AlertMetadata {
    alertType?: AdminAlertType;
    severity?: 'info' | 'warning' | 'critical';
    timestamp?: Date;
    notificationId?: string;
    channel?: string;
    errorMessage?: string;
}

export interface CredentialField {
    name: string;
    type: 'string' | 'url' | 'secret';
    label: string;
    placeholder?: string;
    description?: string;
    required: boolean;
    pattern?: string;
}

export interface AdminChannelProvider {
    readonly channelType: AdminChannelType;
    readonly displayName: string;
    send(message: string, metadata?: AlertMetadata): Promise<ChannelResult>;
    testConnection(): Promise<ChannelResult>;
    getCredentialSchema(): CredentialField[];
}

export interface AdminChannelMeta {
    channelType: AdminChannelType;
    displayName: string;
    credentialFields: CredentialField[];
}

export interface RegisteredProvider {
    provider: SimpleNSProvider;
    id: string;
    priority: number;
    options?: ProviderOptions;
}

export interface ChannelConfig {
    default: string;
    fallback?: string | string[];
}

export interface FileAttachmentConfig {
    enabled?: boolean;
    maxFileSize?: number;
    maxCount?: number;
    allowedMimeTypes?: string[];
}

export interface FileAttachmentItem {
    id: string;
    filename: string;
    mime_type: string;
    size: number;
    hash: string;
    url?: string;
    metadata?: Record<string, unknown>;
    buffer?: Buffer;
    stream?: NodeJS.ReadableStream | Buffer;
}

export type FieldType =
    | 'string'
    | 'email'
    | 'phone'
    | 'url'
    | 'text'
    | 'number'
    | 'boolean'
    | 'enum'
    | 'array'
    | 'object'
    | 'attachment'
    | 'date';

export interface FieldDefinition {
    name: string;
    type: FieldType;
    required: boolean;
    description?: string;
    defaultValue?: unknown;
    enumValues?: string[];
    itemType?: FieldType;
    itemFields?: FieldDefinition[];
    fields?: FieldDefinition[];
    attachmentConfig?: FileAttachmentConfig;
}

export interface ProviderMetadata {
    id: string;
    name: string;
    displayName: string;
    description?: string;
    priority: number;
    recipientFields: FieldDefinition[];
    contentFields: FieldDefinition[];
}

// ============================================================================
// STORAGE PROVIDER CONTRACT & TYPES
// ============================================================================

export interface StorageUploadInput {
    fileId: string;
    filename: string;
    mimeType: string;
    stream: NodeJS.ReadableStream;
    size?: number;
    buffer?: Buffer;
    hash?: string;
    metadata?: Record<string, unknown>;
}

export interface StorageUploadResult {
    success: boolean;
    fileId: string;
    storageKey?: string;
    url?: string;
    size?: number;
    hash?: string;
    error?: string;
}

export interface UploadFileInput {
    originalname: string;
    mimetype: string;
    stream?: NodeJS.ReadableStream;
    size?: number;
    buffer?: Buffer;
    hash?: string;
    metadata?: Record<string, unknown>;
}

export interface UploadLockDoc {
    lock_key: string;
    locked_by: string;
    expires_at: Date;
    created_at?: Date;
}

export interface StorageDownloadResult {
    success: boolean;
    stream?: NodeJS.ReadableStream | Buffer;
    buffer?: Buffer;
    contentType?: string;
    filename?: string;
    error?: string;
}

export interface StorageDeleteResult {
    success: boolean;
    error?: string;
}

export interface StorageResult {
    success: boolean;
    error?: string;
}

export interface StorageUrlOptions {
    expiresInSeconds?: number;
}

export interface StorageProvider {
    readonly providerType: string;
    readonly displayName: string;
    upload(file: StorageUploadInput): Promise<StorageUploadResult>;
    download(fileId: string, storageKey?: string): Promise<StorageDownloadResult>;
    delete(fileId: string, storageKey?: string): Promise<StorageDeleteResult>;
    getUrl?(fileId: string, options?: StorageUrlOptions, storageKey?: string): Promise<string>;
    exists(fileId: string, storageKey?: string): Promise<boolean>;
    testConnection(): Promise<StorageResult>;
    getCredentialSchema(): CredentialField[];
}

export interface StorageProviderMeta {
    providerType: string;
    displayName: string;
    credentialFields: CredentialField[];
}

export interface FileAttachmentDoc {
    file_id: string;
    filename: string;
    mime_type: string;
    size: number;
    hash: string;
    storage_provider?: string;
    storage_provider_id?: string;
    storage_key?: string;
    url?: string;
    metadata?: Record<string, unknown>;
    created_at?: Date;
    updated_at?: Date;
}

export interface StorageProviderDoc {
    _id?: string;
    name: string;
    provider_type: string;
    enabled: boolean;
    is_active: boolean;
    config: encrypted_config;
    created_at?: Date;
    updated_at?: Date;
}

export type StorageProviderCreatePayload = z.infer<typeof storageProviderCreateSchema>;
export type StorageProviderUpdatePayload = z.infer<typeof storageProviderUpdateSchema>;
export type minio_storage_config = z.infer<typeof minioStorageConfigSchema>;
export type MinioStorageConfig = minio_storage_config;

export interface ChannelMetadata {
    providers: ProviderMetadata[];
    default?: string;
    fallback?: string | string[];
}

export interface PluginMetadata {
    channels: Record<string, ChannelMetadata>;
}

export type ProviderRateLimitOptions = z.infer<typeof providerConfigOptionsSchema>['rateLimit'];
export type ProviderOptions = z.infer<typeof providerConfigOptionsSchema>;

export type ProviderConfigEntry = z.infer<typeof providerConfigEntrySchema>;

export type plugin_catalog_entry = {
    name: string;
    package: string;
    description: string;
    versions?: string[];
};
export type YamlProviderEntry = ProviderConfigEntry;

export interface YamlConfig {
    providers?: YamlProviderEntry[];
    channels?: Record<string, {
        default: string;
        fallback?: string | string[];
        partitions?: number;
    }>;
}

export type ProviderEntry = ProviderConfigEntry & {
    credentials: Record<string, string>;
};

export interface SimpleNSConfig {
    providers: ProviderEntry[];
    channels?: Record<string, {
        default: string;
        fallback?: string;
    }>;
}

export interface ProviderResponseDto {
    _id?: string;
    id: string;
    plugin_name: string;
    channel: string;
    enabled: boolean;
    options?: ProviderOptions;
    credentials_configured: boolean;
    decrypted_credentials?: Record<string, string>;
    plugin_version?: string;
    needs_reconfiguration?: boolean;
    missing_credentials?: string[];
    created_at?: Date;
    updated_at?: Date;
}

export type PluginSyncAction =
    | 'PLUGIN_INSTALLED'
    | 'PLUGIN_UNINSTALLED'
    | 'PLUGIN_VERSION_CHANGED'
    | 'PROVIDER_UPSERTED'
    | 'PROVIDER_DELETED'
    | 'CHANNEL_ROUTING_UPDATED'
    | 'SYSTEM_RELOAD'
    | 'NPM_AUTH_UPDATED'
    | 'PROVIDER_NEEDS_RECONFIG';

export interface PluginSyncPayload {
    plugin_name?: string;
    version?: string;
    provider_id?: string;
    channel?: string;
    [key: string]: unknown;
}

export interface PluginSyncMessage {
    event_id: string;
    source_instance_id: string;
    timestamp: string;
    action: PluginSyncAction;
    payload: PluginSyncPayload;
}

export type PluginSyncHandler = (message: PluginSyncMessage) => Promise<void>;

export interface DelayedEventWithRetries extends delayed_notification_topic {
    _pollerRetries?: number;
}

export interface IdempotencyRecord {
    status: 'processing' | 'delivered' | 'failed' | 'rate_limited';
    retry_count: number;
    updated_at: string;
}

export interface StatusProcessResult {
    dbUpdated: boolean;
    webhookUrl?: string;
    webhookPayload?: WebhookPayload;
    notificationId?: string;
}

export interface WebhookPayload {
    request_id: string;
    client_id: string;
    notification_id: string;
    status: string;
    channel: string;
    message: string;
    occurred_at: string;
}

export type ServiceContext =
    | 'api'
    | 'producer'
    | 'consumer'
    | 'cron'
    | 'worker'
    | 'delayedWorker'
    | 'unifiedProcessor'
    | 'redis'
    | 'recoveryService'
    | 'adminAlert'
    | 'pluginLoader'
    | 'pluginRegistry'
    | 'rateLimiter'
    | 'configSync';

export interface LogMeta {
    notificationId?: string;
    requestId?: string;
    clientId?: string;
    channel?: string;
    workerId?: string;
    topic?: string;
    partition?: number;
    [key: string]: unknown;
}

export interface Logger {
    info: (message: string, meta?: LogMeta) => void;
    warn: (message: string, meta?: LogMeta) => void;
    error: (message: string, meta?: LogMeta | unknown) => void;
    debug: (message: string, meta?: LogMeta) => void;
    success: (message: string, meta?: LogMeta) => void;
}

export interface SendResult {
    successCount: number;
    failedCount: number;
}

export interface ProcessingStats {
    processed: number;
    success: number;
    failed: number;
}

export interface ValidatedOutboxEntry {
    _id: import('mongoose').Types.ObjectId;
    notification_id: import('mongoose').Types.ObjectId | string;
    topic: string;
    payload: Record<string, unknown>;
    status: string;
}

// ============================================================================
// DYNAMIC OPERATIONAL SETTINGS & ADMIN AUTH TYPES
// ============================================================================

export type OperationalSettings = z.infer<typeof operationalSettingsSchema>;
export type PartialOperationalSettings = z.infer<typeof partialOperationalSettingsSchema>;
export type OperationalSettingsGroup = keyof OperationalSettings;

export type SystemConfigSyncAction = 'SETTINGS_SEEDED' | 'SETTINGS_UPDATED' | 'SETTINGS_RESET';

export interface SystemConfigSyncMessage {
    action: SystemConfigSyncAction;
    source_instance_id: string;
    timestamp: string;
    payload?: PartialOperationalSettings;
}

export interface AdminCredentialsDoc {
    username: string;
    password_hash: string;
    salt: string;
    created_at: string;
    updated_at?: string;
}

export type AdminSetupPayload = z.infer<typeof adminSetupSchema>;
export type AdminLoginPayload = z.infer<typeof adminLoginSchema>;

export interface AdminAuthStatus {
    isConfigured: boolean;
}

// ============================================================================
// KUBERNETES HEALTH PROBE TYPES
// ============================================================================

export interface HealthProbeCheck {
    name: string;
    check: () => Promise<boolean> | boolean;
}

export interface HealthProbeOptions {
    port?: number;
    serviceName: string;
    readinessChecks?: HealthProbeCheck[];
    livenessChecks?: HealthProbeCheck[];
}

export interface HealthProbeServer {
    start: () => Promise<void>;
    stop: () => Promise<void>;
}

export interface HealthCheckResultDetails {
    ok: boolean;
    results: Record<string, boolean>;
}

export interface ApiHealthResponse {
    service?: string;
    status: 'healthy' | 'unhealthy' | 'ready' | 'not_ready';
    timestamp: string;
    checks: Record<string, boolean>;
}

// ============================================================================
// PROCESSOR CONSUMER HEALTH TYPES
// ============================================================================

export interface ConsumerHealthState {
    channel: string;
    isRunning: boolean;
    hasCrashed: boolean;
    crashReason?: string;
    lastHeartbeat: number;
}

export interface ConsumerHealthDetails {
    running: boolean;
    crashed: boolean;
    error?: string;
    secondsSinceHeartbeat: number;
}

export interface ConsumerHealthCheckResult {
    healthy: boolean;
    details: Record<string, ConsumerHealthDetails>;
}

// ============================================================================
// PROVIDER RATE LIMIT STATUS TYPES
// ============================================================================

export type ProviderRateLimitConfigDetails = z.infer<typeof providerRateLimitConfigDetailsSchema>;
export type ProviderRateLimitRealtimeStatus = z.infer<typeof providerRateLimitRealtimeStatusSchema>;
export type ProviderRateLimitStatus = z.infer<typeof providerRateLimitStatusSchema>;
export type ProviderRateLimitSummary = z.infer<typeof providerRateLimitSummarySchema>;
export type ProviderRateLimitListResponse = z.infer<typeof providerRateLimitListResponseSchema>;

export interface ProviderBasicMeta {
    id: string;
    channel: string;
    plugin_name: string;
    display_name?: string;
    enabled: boolean;
}

export type npm_package_name = z.infer<typeof npmPackageNameSchema>;
export type npm_package_version = z.infer<typeof npmPackageVersionSchema>;
export type change_plugin_version_payload = z.infer<typeof changePluginVersionSchema>;
export type uninstall_plugin_payload = z.infer<typeof uninstallPluginSchema>;

export interface ProviderReconciliationEntry {
    id: string;
    missing_credentials: string[];
}

export interface VersionChangeResult {
    plugin: plugin_document;
    reloaded_providers: string[];
    failed_reload_providers: string[];
    providers_needing_reconfiguration: ProviderReconciliationEntry[];
}

// ============================================================================
// API KEY & ADMIN AUTH TYPES
// ============================================================================

export interface AdminJwtPayload {
    sub: string;
    username: string;
    role: 'admin';
    iat?: number;
    exp?: number;
}

export interface AccessControlOptions {
    type: ApiKeyType[];
    allowUnauthenticated?: boolean;
}

export type ApiKeyType = z.infer<typeof apiKeyTypeSchema>;
export type ApiKeyStatus = z.infer<typeof apiKeyStatusSchema>;
export type ApiKeyUsage = z.infer<typeof apiKeyUsageSchema>;
export type ApiKeyDoc = z.infer<typeof apiKeyDocSchema>;
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;
export type ApiKeyResponse = z.infer<typeof apiKeyResponseSchema>;
export type CreateApiKeyResponse = z.infer<typeof createApiKeyResponseSchema>;

export interface ApiKeyCacheEntry {
    keyDoc: ApiKeyDoc;
    cachedAt: number;
}

export interface PendingApiKeyUsage {
    total_requests: number;
    total_notifications: number;
    by_channel: Record<string, number>;
    last_used_at: Date;
}

// ============================================================================
// NPM AUTH TYPES
// ============================================================================

export interface StoredRegistryEntry {
  id: string;
  scope?: string;
  registry_url: string;
  encrypted_token: encrypted_config;
  updated_at: string;
}

export interface StoredNpmAuthConfig {
  registries?: StoredRegistryEntry[];
  // Legacy fields for backwards compatibility
  encrypted_token?: encrypted_config;
  registry_url?: string;
}

export interface DecryptedRegistryEntry {
  id: string;
  scope?: string;
  registry_url: string;
  token: string;
  updated_at: string;
}

export interface ValidationErrorDetail {
  path: string;
  message: string;
}

export interface UniformValidationErrorResponse {
  error: string;
  message: string;
  errors: ValidationErrorDetail[];
}

// ============================================================================
// OUTBOUND HTTP & SSRF PROTECTION TYPES
// ============================================================================

export type OutboundUrlSyncValidationResult =
  | { valid: true; url: URL }
  | { valid: false; error: string };

export interface SafeOutboundUrlResult {
  url: URL;
  hostname: string;
  resolvedIp: string;
  family: 4 | 6;
}

export interface SafeHttpPostOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
}

export interface SafeHttpResponse {
  ok: boolean;
  status: number;
  statusText: string;
}

// ============================================================================
// API RATE LIMITER TYPES
// ============================================================================

export interface RedisRateLimitStoreOptions {
  prefix: string;
  getWindowMs: () => number;
  logIntervalMs?: number;
}
