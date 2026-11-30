/**
 * Provider Manager Service
 * 
 * Handles CRUD operations for provider instances, envelope encryption of credentials,
 * live connection testing, registry loading, and Redis synchronization.
 */

import Provider from '@src/database/models/provider.models.js';
import Plugin from '@src/database/models/plugin.models.js';
import ChannelRouting from '@src/database/models/channel-routing.models.js';
import { ChannelRoutingService } from '@src/plugins/services/channel-routing.service.js';
import {
  encryptCredentials,
  decryptCredentials,
} from '@src/plugins/crypto/keypair-manager.js';
import { importAndInstantiateProvider } from '@src/plugins/loader/plugin-fs.js';
import { PluginRegistry } from '@src/plugins/loader/registry.js';
import { PluginSyncService } from '@src/plugins/sync/plugin-sync.service.js';
import type {
  provider_document,
  ProviderConfig,
  ProviderOptions,
  ProviderResponseDto,
  SimpleNSProvider,
  encrypted_credentials,
  FileAttachmentConfig,
  VersionChangeResult,
  ProviderManifest,
} from '@src/types/types.js';
import { resolveFileAttachmentConfig } from '@src/types/schemas.js';
import { pluginLoaderLogger as logger } from '@src/workers/utils/logger.js';
import { resetRateLimiter } from '@src/processors/shared/rate-limiter.js';

export type { ProviderResponseDto } from '@src/types/types.js';

export class ProviderManagerService {
  private static readonly credentialCacheTtlMs = 5 * 60 * 1000;
  private static readonly credentialCache = new Map<
    string,
    { credentials: Record<string, string>; expiresAt: number }
  >();

  private static getCachedCredentials(id: string): Record<string, string> | undefined {
    const cached = ProviderManagerService.credentialCache.get(id);
    if (!cached || cached.expiresAt <= Date.now()) {
      ProviderManagerService.credentialCache.delete(id);
      return undefined;
    }
    return cached.credentials;
  }

  private static cacheCredentials(id: string, credentials: Record<string, string>): void {
    ProviderManagerService.credentialCache.set(id, {
      credentials,
      expiresAt: Date.now() + ProviderManagerService.credentialCacheTtlMs,
    });
  }

  private static invalidateCredentialCache(id: string): void {
    ProviderManagerService.credentialCache.delete(id);
  }

  public static clearCachedCredentials(providerIds: string[]): void {
    for (const providerId of providerIds) {
      ProviderManagerService.invalidateCredentialCache(providerId);
    }
  }

  /**
   * Create a new provider instance with envelope-encrypted credentials
   */
  public static async createProvider(data: {
    id: string;
    plugin_name: string;
    credentials: Record<string, string>;
    options?: ProviderOptions;
    enabled?: boolean;
  }): Promise<ProviderResponseDto> {
    logger.info(`Creating provider '${data.id}' using plugin '${data.plugin_name}'...`);

    const existing = await Provider.findOne({ id: data.id });
    if (existing) {
      throw new Error(`Provider with ID '${data.id}' already exists.`);
    }

    const plugin = await Plugin.findOne({ name: data.plugin_name });
    if (!plugin) {
      throw new Error(`Plugin '${data.plugin_name}' is not installed.`);
    }

    const encryptedCredentials = await encryptCredentials(data.credentials);

    // Resolve baseline file attachment configuration from plugin/providerInstance and merge with options
    let initialFaConfig: FileAttachmentConfig | undefined;
    try {
      const providerInstance = await importAndInstantiateProvider(data.plugin_name);
      initialFaConfig = providerInstance.getFileAttachmentConfig?.();
    } catch {
      // Fall back to manifest if instantiation fails
      initialFaConfig = plugin.manifest.fileAttachment;
    }
    if (!initialFaConfig) {
      initialFaConfig = plugin.manifest.fileAttachment;
    }

    const resolvedFa = resolveFileAttachmentConfig(initialFaConfig, data.options as Record<string, unknown> | undefined);
    const finalOptions: ProviderOptions = {
      ...(data.options || {}),
      ...(resolvedFa ? { fileAttachment: resolvedFa } : {}),
    };

    const providerDoc = await Provider.create({
      id: data.id,
      plugin_name: data.plugin_name,
      channel: plugin.manifest.channel,
      enabled: data.enabled !== false,
      credentials: encryptedCredentials,
      options: finalOptions,
      plugin_version: plugin.version,
    });

    // If enabled, load into current process registry
    if (providerDoc.enabled) {
      try {
        await ProviderManagerService.loadAndRegisterProvider(providerDoc.toObject() as provider_document);
      } catch (err) {
        logger.warn(`Provider '${data.id}' registered in DB, but failed local initialization:`, {
          error: err instanceof Error ? err.message : String(err),
        });
      }

      // Automatically create ChannelRouting if none exists for this channel yet
      try {
        const existingRouting = await ChannelRouting.findOne({ channel: providerDoc.channel });
        if (!existingRouting) {
          logger.info(`No channel routing found for '${providerDoc.channel}'. Automatically creating default routing with provider '${data.id}'...`);
          await ChannelRoutingService.setChannelRouting(providerDoc.channel, {
            default_provider_id: data.id,
            fallback_provider_ids: [],
            partitions: 6,
          });
        }
      } catch (routingErr) {
        logger.warn(`Failed to auto-create channel routing for '${providerDoc.channel}':`, {
          error: routingErr instanceof Error ? routingErr.message : String(routingErr),
        });
      }
    }

    await PluginSyncService.publish('PROVIDER_UPSERTED', {
      provider_id: data.id,
    });

    logger.success(`Provider '${data.id}' created successfully.`);

    return {
      _id: providerDoc._id.toString(),
      id: providerDoc.id,
      plugin_name: providerDoc.plugin_name,
      channel: providerDoc.channel,
      enabled: providerDoc.enabled,
      options: providerDoc.options as ProviderOptions | undefined,
      credentials_configured: true,
      plugin_version: providerDoc.plugin_version as string | undefined,
      needs_reconfiguration: (providerDoc.needs_reconfiguration as boolean | undefined) ?? false,
      missing_credentials: (providerDoc.missing_credentials as string[] | undefined) ?? [],
      created_at: providerDoc.created_at,
      updated_at: providerDoc.updated_at,
    };
  }

  /**
   * Update an existing provider instance
   */
  public static async updateProvider(
    id: string,
    updates: {
      credentials?: Record<string, string>;
      options?: ProviderOptions;
      enabled?: boolean;
    }
  ): Promise<ProviderResponseDto> {
    logger.info(`Updating provider '${id}'...`);

    const providerDoc = await Provider.findOne({ id });
    if (!providerDoc) {
      throw new Error(`Provider '${id}' not found.`);
    }

    if (updates.enabled !== undefined) {
      providerDoc.enabled = updates.enabled;
    }
    if (updates.options !== undefined) {
      let baselineFa: FileAttachmentConfig | undefined;
      try {
        const plugin = await Plugin.findOne({ name: providerDoc.plugin_name }).lean();
        baselineFa = plugin?.manifest?.fileAttachment;
      } catch {
        // Fallback to existing options if DB query fails
      }
      if (!baselineFa) {
        baselineFa = (providerDoc.options as { fileAttachment?: FileAttachmentConfig } | undefined)?.fileAttachment;
      }
      const updatedFa = resolveFileAttachmentConfig(baselineFa, updates.options as Record<string, unknown> | undefined);
      providerDoc.options = {
        ...updates.options,
        ...(updatedFa ? { fileAttachment: updatedFa } : {}),
      };
    }
    if (updates.credentials && Object.keys(updates.credentials).length > 0) {
      providerDoc.credentials = await encryptCredentials(updates.credentials);
      ProviderManagerService.invalidateCredentialCache(id);

      // If new credentials were provided, check whether the provider is now fully configured
      if ((providerDoc.needs_reconfiguration as boolean | undefined)) {
        try {
          const plugin = await Plugin.findOne({ name: providerDoc.plugin_name }).lean();
          if (plugin) {
            const decryptedNew = await decryptCredentials(providerDoc.credentials);
            const stillMissing = (plugin.manifest.requiredCredentials || []).filter(
              (k: string) => !decryptedNew[k] || decryptedNew[k].trim() === ''
            );
            if (stillMissing.length === 0) {
              providerDoc.needs_reconfiguration = false;
              providerDoc.missing_credentials = [];
              providerDoc.plugin_version = plugin.version;
              logger.info(`Provider '${id}' reconfiguration satisfied — clearing flag.`);
            }
          }
        } catch (checkErr) {
          logger.warn(`Failed to re-check reconfiguration status for provider '${id}':`, {
            error: checkErr instanceof Error ? checkErr.message : String(checkErr),
          });
        }
      }
    }

    await providerDoc.save();

    if (providerDoc.enabled) {
      try {
        await ProviderManagerService.loadAndRegisterProvider(providerDoc.toObject() as provider_document);
      } catch (err) {
        logger.warn(`Provider '${id}' updated in DB, but failed local reload:`, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      PluginRegistry.unregister(id);

      // If disabling a provider that was currently default in ChannelRouting, promote an active fallback
      try {
        const routings = await ChannelRouting.find({ default_provider_id: id }).lean();
        for (const routing of routings) {
          const enabledProviders = await Provider.find({
            channel: routing.channel,
            enabled: true,
            id: { $ne: id },
          }).lean();
          const enabledProviderIds = new Set(enabledProviders.map((p) => p.id));

          const remainingFallbacks = (routing.fallback_provider_ids || []).filter(
            (pid: string) => pid !== id
          );
          const nextDefault = remainingFallbacks.find((pid: string) => enabledProviderIds.has(pid))
            || enabledProviders[0]?.id;

          if (nextDefault) {
            const newFallbacks = remainingFallbacks.filter((pid: string) => pid !== nextDefault);
            await ChannelRouting.updateOne(
              { _id: routing._id },
              {
                $set: {
                  default_provider_id: nextDefault,
                  fallback_provider_ids: newFallbacks,
                },
              }
            );
            PluginRegistry.setChannelConfig(routing.channel, {
              default: nextDefault,
              fallback: newFallbacks,
            });
            await PluginSyncService.publish('CHANNEL_ROUTING_UPDATED', { channel: routing.channel });
            logger.info(`Promoted fallback provider '${nextDefault}' as default for channel '${routing.channel}' upon disabling '${id}'.`);
          }
        }
      } catch (routingErr) {
        logger.warn(`Failed to promote fallback routing when disabling provider '${id}':`, {
          error: routingErr instanceof Error ? routingErr.message : String(routingErr),
        });
      }
    }

    await PluginSyncService.publish('PROVIDER_UPSERTED', {
      provider_id: id,
    });

    logger.success(`Provider '${id}' updated successfully.`);

    return {
      _id: providerDoc._id.toString(),
      id: providerDoc.id,
      plugin_name: providerDoc.plugin_name,
      channel: providerDoc.channel,
      enabled: providerDoc.enabled,
      options: providerDoc.options as Record<string, unknown> | undefined,
      credentials_configured: true,
      plugin_version: providerDoc.plugin_version as string | undefined,
      needs_reconfiguration: (providerDoc.needs_reconfiguration as boolean | undefined) ?? false,
      missing_credentials: (providerDoc.missing_credentials as string[] | undefined) ?? [],
      created_at: providerDoc.created_at,
      updated_at: providerDoc.updated_at,
    };
  }

  /**
   * Delete a provider instance and remove it from channel routing.
   */
  public static async deleteProvider(id: string): Promise<void> {
    logger.info(`Deleting provider '${id}'...`);

    const providerDoc = await Provider.findOne({ id });
    if (!providerDoc) {
      throw new Error(`Provider '${id}' not found.`);
    }

    const routings = await ChannelRouting.find({
      $or: [{ default_provider_id: id }, { fallback_provider_ids: id }],
    }).lean();

    for (const routing of routings) {
      const remainingFallbacks = (routing.fallback_provider_ids || []).filter(
        (providerId: string) => providerId !== id
      );

      let updatedDefault = routing.default_provider_id;
      let updatedFallbacks = remainingFallbacks;

      if (routing.default_provider_id === id) {
        const enabledProviders = await Provider.find({
          channel: routing.channel,
          enabled: true,
          id: { $ne: id },
        }).lean();
        const enabledProviderIds = new Set(enabledProviders.map((p) => p.id));

        const nextDefault = remainingFallbacks.find((pid: string) => enabledProviderIds.has(pid))
          || remainingFallbacks[0]
          || enabledProviders[0]?.id;

        if (nextDefault) {
          const fallbacks = remainingFallbacks.filter((pid: string) => pid !== nextDefault);
          updatedDefault = nextDefault;
          updatedFallbacks = fallbacks;
          await ChannelRouting.updateOne(
            { channel: routing.channel },
            {
              default_provider_id: nextDefault,
              fallback_provider_ids: fallbacks,
            }
          );
        } else {
          updatedDefault = '';
          updatedFallbacks = [];
          await ChannelRouting.deleteOne({ channel: routing.channel });
        }
      } else {
        await ChannelRouting.updateOne(
          { channel: routing.channel },
          { fallback_provider_ids: remainingFallbacks }
        );
      }

      PluginRegistry.setChannelConfig(routing.channel, {
        default: updatedDefault,
        fallback: updatedFallbacks,
      });
      await PluginSyncService.publish('CHANNEL_ROUTING_UPDATED', {
        channel: routing.channel,
      });
    }

    await Provider.deleteOne({ id });
    ProviderManagerService.invalidateCredentialCache(id);
    PluginRegistry.unregister(id);
    await resetRateLimiter(id).catch((err) => {
      logger.warn(`Failed to clean up rate limiter keys for deleted provider '${id}':`, err);
    });

    await PluginSyncService.publish('PROVIDER_DELETED', {
      provider_id: id,
    });

    logger.success(`Provider '${id}' deleted successfully.`);
  }

  /**
   * List all providers without exposing ciphertext credentials
   */
  public static async listProviders(): Promise<ProviderResponseDto[]> {
    const providers = await Provider.find().sort({ channel: 1, 'options.priority': -1 }).lean();

    return providers.map((p) => ({
      _id: p._id.toString(),
      id: p.id,
      plugin_name: p.plugin_name,
      channel: p.channel,
      enabled: p.enabled,
      options: p.options as ProviderOptions | undefined,
      credentials_configured: !!p.credentials?.encrypted_data,
      plugin_version: p.plugin_version as string | undefined,
      needs_reconfiguration: (p.needs_reconfiguration as boolean | undefined) ?? false,
      missing_credentials: (p.missing_credentials as string[] | undefined) ?? [],
      created_at: p.created_at,
      updated_at: p.updated_at,
    }));
  }

  /**
   * Get single provider by ID
   */
  public static async getProvider(
    id: string,
    includeDecrypted = false
  ): Promise<(ProviderResponseDto & { decrypted_credentials?: Record<string, string> }) | null> {
    const providerDoc = await Provider.findOne({ id }).lean();
    if (!providerDoc) return null;

    let decrypted: Record<string, string> | undefined;
    if (includeDecrypted && providerDoc.credentials) {
      decrypted = await decryptCredentials(providerDoc.credentials);
    }

    return {
      _id: providerDoc._id.toString(),
      id: providerDoc.id,
      plugin_name: providerDoc.plugin_name,
      channel: providerDoc.channel,
      enabled: providerDoc.enabled,
      options: providerDoc.options as ProviderOptions | undefined,
      credentials_configured: !!providerDoc.credentials?.encrypted_data,
      decrypted_credentials: decrypted,
      plugin_version: providerDoc.plugin_version as string | undefined,
      needs_reconfiguration: (providerDoc.needs_reconfiguration as boolean | undefined) ?? false,
      missing_credentials: (providerDoc.missing_credentials as string[] | undefined) ?? [],
      created_at: providerDoc.created_at,
      updated_at: providerDoc.updated_at,
    };
  }

  /**
   * Get effective file attachment configuration for a provider or channel.
   * Primary lookup: MongoDB (Provider collection).
   * Secondary fallback: provider.getFileAttachmentConfig() / PluginRegistry / manifest.
   */
  public static async getEffectiveFileAttachmentConfig(
    providerId?: string,
    channel?: string
  ): Promise<FileAttachmentConfig | undefined> {
    try {
      let targetProviderId = providerId;

      // If providerId not given but channel is given, find default provider from ChannelRouting
      if (!targetProviderId && channel) {
        const routing = await ChannelRouting.findOne({ channel }).lean();
        if (routing?.default_provider_id) {
          targetProviderId = routing.default_provider_id;
        } else {
          // If no routing, try finding first enabled provider for that channel
          const firstProvider = await Provider.findOne({ channel, enabled: true }).lean();
          if (firstProvider) {
            targetProviderId = firstProvider.id;
          }
        }
      }

      if (targetProviderId) {
        const providerDoc = await Provider.findOne({ id: targetProviderId }).lean();
        if (providerDoc && providerDoc.options) {
          let fallbackConfig: FileAttachmentConfig | undefined;
          try {
            if (PluginRegistry.has(targetProviderId)) {
              fallbackConfig = PluginRegistry.get(targetProviderId)?.getFileAttachmentConfig?.();
            }
          } catch {
            // Ignore if PluginRegistry is not yet initialized
          }

          const resolved = resolveFileAttachmentConfig(
            fallbackConfig,
            providerDoc.options as Record<string, unknown>
          );
          if (resolved) {
            return resolved;
          }
        }
      }
    } catch (err) {
      logger.warn(`Failed to fetch file attachment config from MongoDB for provider '${providerId}' / channel '${channel}':`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // Secondary fallback: PluginRegistry / provider.getFileAttachmentConfig()
    try {
      if (providerId && PluginRegistry.has(providerId)) {
        return PluginRegistry.get(providerId)?.getFileAttachmentConfig?.();
      }
      if (channel && PluginRegistry.hasChannel(channel)) {
        return PluginRegistry.getDefaultProvider(channel)?.getFileAttachmentConfig?.();
      }
    } catch {
      // Ignore if registry is uninitialized
    }

    return undefined;
  }

  /**
   * Helper to retrieve cached credentials or decrypt and cache them
   */
  private static async getOrDecryptCredentials(
    id: string,
    encryptedCredentials?: Record<string, unknown> | null
  ): Promise<Record<string, string>> {
    let credentials = ProviderManagerService.getCachedCredentials(id);
    if (!credentials && encryptedCredentials) {
      credentials = await decryptCredentials(encryptedCredentials as unknown as encrypted_credentials);
      ProviderManagerService.cacheCredentials(id, credentials);
    }
    return credentials || {};
  }

  /**
   * Helper to instantiate and optionally initialize a provider instance
   */
  private static async createAndInitProvider(
    id: string,
    pluginName: string,
    credentials: Record<string, string>,
    options: ProviderOptions,
    initialize = true
  ): Promise<{ providerInstance: SimpleNSProvider; healthy: boolean }> {
    const providerInstance = await importAndInstantiateProvider(pluginName);
    let healthy = true;

    const config: ProviderConfig = {
      id,
      credentials,
      options,
    };

    if (initialize) {
      await providerInstance.initialize(config);
      healthy = await providerInstance.healthCheck();
    } else {
      // In API server / metadata-only mode, initialize provider schema & config
      // without performing a live network healthCheck.
      try {
        await providerInstance.initialize(config);
      } catch (initErr) {
        logger.warn(`Provider '${id}' initialized without health check encountered an error:`, {
          error: initErr instanceof Error ? initErr.message : String(initErr),
        });
      }
    }

    return { providerInstance, healthy };
  }

  /**
   * Test live provider connection / credentials
   */
  public static async testProviderConnection(data: {
    provider_id?: string;
    plugin_name?: string;
    credentials?: Record<string, string>;
    options?: ProviderOptions;
  }): Promise<{ success: boolean; message: string }> {
    let pluginName = data.plugin_name;
    let credentials = data.credentials;
    let options: ProviderOptions = data.options || {};

    if (data.provider_id) {
      const existing = await Provider.findOne({ id: data.provider_id });
      if (!existing) {
        throw new Error(`Provider '${data.provider_id}' not found.`);
      }
      pluginName = existing.plugin_name;
      options = { ...(existing.options as ProviderOptions), ...options };
      if (!credentials || Object.keys(credentials).length === 0) {
        credentials = await ProviderManagerService.getOrDecryptCredentials(data.provider_id, existing.credentials);
      }
    }

    if (!pluginName) {
      throw new Error('plugin_name or provider_id is required.');
    }
    if (!credentials) {
      throw new Error('Provider credentials are required.');
    }

    try {
      const { healthy } = await ProviderManagerService.createAndInitProvider(
        data.provider_id || 'test-connection',
        pluginName,
        credentials,
        options,
        true
      );

      if (healthy) {
        return { success: true, message: 'Provider connection and health check succeeded.' };
      } else {
        return { success: false, message: 'Provider health check failed.' };
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, message: `Connection test error: ${message}` };
    }
  }

  /**
   * Load, decrypt credentials, instantiate and register provider into PluginRegistry
   */
  public static async loadAndRegisterProvider(
    providerDoc: provider_document,
    initialize = true
  ): Promise<void> {
    const credentials = await ProviderManagerService.getOrDecryptCredentials(providerDoc.id, providerDoc.credentials);
    const { providerInstance, healthy } = await ProviderManagerService.createAndInitProvider(
      providerDoc.id,
      providerDoc.plugin_name,
      credentials,
      (providerDoc.options as ProviderOptions) || {},
      initialize
    );

    if (initialize && !healthy) {
      logger.warn(`Provider '${providerDoc.id}' failed health check on initial load.`);
    }

    PluginRegistry.registerOrReplace(
      providerInstance,
      providerDoc.id,
      providerDoc.options?.priority ?? 0,
      providerDoc.options as ProviderOptions | undefined
    );
    logger.success(`Registered provider '${providerDoc.id}' in PluginRegistry.`);
  }

  /**
   * Reconcile all providers of a plugin after a version change.
   * Compatible providers (all requiredCredentials present) are auto-reloaded into PluginRegistry.
   * Incompatible providers (missing new required credentials) are flagged with needs_reconfiguration=true
   * but kept running in memory with the old in-process module.
   */
  public static async reconcileProviders(
    packageName: string,
    newManifest: ProviderManifest,
    newVersion: string
  ): Promise<Pick<VersionChangeResult, 'reloaded_providers' | 'failed_reload_providers' | 'providers_needing_reconfiguration'>> {
    const reloaded_providers: string[] = [];
    const failed_reload_providers: string[] = [];
    const providers_needing_reconfiguration: Array<{ id: string; missing_credentials: string[] }> = [];

    const providerDocs = await Provider.find({ plugin_name: packageName }).lean();
    if (providerDocs.length === 0) {
      return { reloaded_providers, failed_reload_providers, providers_needing_reconfiguration };
    }

    logger.info(`Reconciling ${providerDocs.length} provider(s) for plugin '${packageName}' → v${newVersion}...`);

    for (const doc of providerDocs) {
      try {
        const credentials = await ProviderManagerService.getOrDecryptCredentials(doc.id, doc.credentials as unknown as encrypted_credentials);
        const missingKeys = (newManifest.requiredCredentials || []).filter(
          (k) => !credentials[k] || credentials[k].trim() === ''
        );

        if (missingKeys.length === 0) {
          // Compatible — update version flag and hot-swap in PluginRegistry
          await Provider.updateOne(
            { id: doc.id },
            {
              $set: {
                plugin_version: newVersion,
                needs_reconfiguration: false,
                missing_credentials: [],
              },
            }
          );

          if (doc.enabled) {
            try {
              const freshDoc = await Provider.findOne({ id: doc.id }).lean();
              if (!freshDoc) {
                logger.warn(`Provider '${doc.id}' DB updated but could not be re-fetched for reload.`);
                failed_reload_providers.push(doc.id);
              } else {
                ProviderManagerService.invalidateCredentialCache(doc.id);
                await ProviderManagerService.loadAndRegisterProvider(freshDoc as unknown as provider_document);
                await PluginSyncService.publish('PROVIDER_UPSERTED', { provider_id: doc.id });
                reloaded_providers.push(doc.id);
                logger.success(`Provider '${doc.id}' auto-reconciled and reloaded to plugin v${newVersion}.`);
              }
            } catch (reloadErr) {
              failed_reload_providers.push(doc.id);
              logger.warn(`Provider '${doc.id}' DB updated but reload failed — may still use old in-memory instance:`, {
                error: reloadErr instanceof Error ? reloadErr.message : String(reloadErr),
              });
            }
          } else {
            logger.info(`Provider '${doc.id}' is disabled; DB metadata updated to plugin v${newVersion} without loading.`);
          }
        } else {
          // Incompatible — flag without disabling; keeps serving with old in-memory instance
          await Provider.updateOne(
            { id: doc.id },
            {
              $set: {
                needs_reconfiguration: true,
                missing_credentials: missingKeys,
              },
            }
          );

          await PluginSyncService.publish('PROVIDER_NEEDS_RECONFIG', {
            provider_id: doc.id,
            missing_credentials: missingKeys,
          });

          providers_needing_reconfiguration.push({ id: doc.id, missing_credentials: missingKeys });
          logger.warn(
            `Provider '${doc.id}' needs reconfiguration after plugin upgrade — missing: ${missingKeys.join(', ')}`
          );
        }
      } catch (err) {
        logger.error(`Failed to reconcile provider '${doc.id}' during plugin version change:`, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return { reloaded_providers, failed_reload_providers, providers_needing_reconfiguration };
  }

  /**
   * Register remote synchronization handlers with Redis Pub/Sub
   */
  public static registerSyncHandlers(): void {
    PluginSyncService.on('PROVIDER_UPSERTED', async (msg) => {
      const { provider_id } = msg.payload;
      if (!provider_id) return;

      logger.info(`Sync: Handling remote PROVIDER_UPSERTED for '${provider_id}'...`);
      ProviderManagerService.invalidateCredentialCache(provider_id);
      const providerDoc = await Provider.findOne({ id: provider_id });

      if (providerDoc && providerDoc.enabled) {
        if (providerDoc.needs_reconfiguration) {
          logger.warn(`Sync: Skipping reload for '${provider_id}' because it still requires reconfiguration.`);
          return;
        }
        try {
          await ProviderManagerService.loadAndRegisterProvider(providerDoc.toObject() as provider_document);
        } catch (err) {
          logger.error(`Failed to reload synced provider '${provider_id}':`, err);
        }
      } else {
        PluginRegistry.unregister(provider_id);
      }
    });

    PluginSyncService.on('PROVIDER_DELETED', async (msg) => {
      const { provider_id } = msg.payload;
      if (!provider_id) return;

      logger.info(`Sync: Handling remote PROVIDER_DELETED for '${provider_id}'...`);
      ProviderManagerService.invalidateCredentialCache(provider_id);
      PluginRegistry.unregister(provider_id);
    });
  }
}
