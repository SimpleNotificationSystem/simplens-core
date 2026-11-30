/**
 * Unit Tests for ProviderManagerService
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ProviderManagerService } from '../../../src/plugins/services/provider-manager.service.js';
import Provider from '../../../src/database/models/provider.models.js';
import Plugin from '../../../src/database/models/plugin.models.js';
import ChannelRouting from '../../../src/database/models/channel-routing.models.js';
import * as keypairManager from '../../../src/plugins/crypto/keypair-manager.js';
import * as pluginFs from '../../../src/plugins/loader/plugin-fs.js';
import { PluginRegistry } from '../../../src/plugins/loader/registry.js';
import { PluginSyncService } from '../../../src/plugins/sync/plugin-sync.service.js';
import { ChannelRoutingService } from '../../../src/plugins/services/channel-routing.service.js';

describe('ProviderManagerService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    PluginRegistry.clear();
    vi.spyOn(PluginSyncService, 'publish').mockResolvedValue(undefined);
  });

  describe('createProvider', () => {
    it('should throw error if provider ID already exists', async () => {
      vi.spyOn(Provider, 'findOne').mockResolvedValue({ id: 'gmail-prod' } as any);

      await expect(
        ProviderManagerService.createProvider({
          id: 'gmail-prod',
          plugin_name: '@simplens/nodemailer-gmail',
          credentials: { EMAIL_USER: 'test@example.com' },
        })
      ).rejects.toThrow("Provider with ID 'gmail-prod' already exists.");
    });

    it('should throw error if plugin is not installed', async () => {
      vi.spyOn(Provider, 'findOne').mockResolvedValue(null);
      vi.spyOn(Plugin, 'findOne').mockResolvedValue(null);

      await expect(
        ProviderManagerService.createProvider({
          id: 'gmail-prod',
          plugin_name: '@simplens/nodemailer-gmail',
          credentials: { EMAIL_USER: 'test@example.com' },
        })
      ).rejects.toThrow("Plugin '@simplens/nodemailer-gmail' is not installed.");
    });

    it('should encrypt credentials, create provider in DB, and broadcast sync event', async () => {
      vi.spyOn(Provider, 'findOne').mockResolvedValue(null);
      vi.spyOn(Plugin, 'findOne').mockResolvedValue({
        name: '@simplens/mock',
        manifest: { channel: 'mock' },
      } as any);

      vi.spyOn(keypairManager, 'encryptCredentials').mockResolvedValue({
        encrypted_data: 'enc123',
        iv: 'iv123',
        auth_tag: 'tag123',
        encrypted_dek: 'dek123',
      });

      const mockCreated = {
        _id: '507f1f77bcf86cd799439011',
        id: 'mock-test',
        plugin_name: '@simplens/mock',
        channel: 'mock',
        enabled: true,
        credentials: { encrypted_data: 'enc123' },
        options: { priority: 5 },
        toObject: () => mockCreated,
      };

      vi.spyOn(Provider, 'create').mockResolvedValue(mockCreated as any);
      vi.spyOn(ChannelRouting, 'findOne').mockResolvedValue(null);
      const setRoutingSpy = vi.spyOn(ChannelRoutingService, 'setChannelRouting').mockResolvedValue({} as any);

      const result = await ProviderManagerService.createProvider({
        id: 'mock-test',
        plugin_name: '@simplens/mock',
        credentials: {},
        options: { priority: 5 },
      });

      expect(keypairManager.encryptCredentials).toHaveBeenCalled();
      expect(Provider.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'mock-test',
          plugin_name: '@simplens/mock',
          channel: 'mock',
          options: expect.objectContaining({ priority: 5 }),
        })
      );
      expect(setRoutingSpy).toHaveBeenCalledWith('mock', {
        default_provider_id: 'mock-test',
        fallback_provider_ids: [],
        partitions: 6,
      });
      expect(PluginSyncService.publish).toHaveBeenCalledWith('PROVIDER_UPSERTED', {
        provider_id: 'mock-test',
      });
      expect(result.credentials_configured).toBe(true);
    });

    it('should not overwrite ChannelRouting if one already exists for the channel', async () => {
      vi.spyOn(Provider, 'findOne').mockResolvedValue(null);
      vi.spyOn(Plugin, 'findOne').mockResolvedValue({
        name: '@simplens/mock',
        manifest: { channel: 'mock' },
      } as any);

      vi.spyOn(keypairManager, 'encryptCredentials').mockResolvedValue({
        encrypted_data: 'enc123',
        iv: 'iv123',
        auth_tag: 'tag123',
        encrypted_dek: 'dek123',
      });

      const mockCreated = {
        _id: '507f1f77bcf86cd799439011',
        id: 'mock-test-2',
        plugin_name: '@simplens/mock',
        channel: 'mock',
        enabled: true,
        credentials: { encrypted_data: 'enc123' },
        options: {},
        toObject: () => mockCreated,
      };

      vi.spyOn(Provider, 'create').mockResolvedValue(mockCreated as any);
      vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockResolvedValue(undefined);
      vi.spyOn(ChannelRouting, 'findOne').mockResolvedValue({
        channel: 'mock',
        default_provider_id: 'existing-provider',
      } as any);
      const setRoutingSpy = vi.spyOn(ChannelRoutingService, 'setChannelRouting');

      await ProviderManagerService.createProvider({
        id: 'mock-test-2',
        plugin_name: '@simplens/mock',
        credentials: {},
      });

      expect(setRoutingSpy).not.toHaveBeenCalled();
    });
  });

  describe('updateProvider', () => {
    it('should promote an active fallback provider to default in routing when default provider is disabled', async () => {
      const mockDoc = {
        _id: '507f1f77bcf86cd799439011',
        id: 'gmail-prod',
        plugin_name: '@simplens/mock',
        channel: 'email',
        enabled: true,
        save: vi.fn().mockResolvedValue(undefined),
        toObject: () => mockDoc,
      };

      vi.spyOn(Provider, 'findOne').mockResolvedValue(mockDoc as any);
      vi.spyOn(ChannelRouting, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([
          {
            _id: 'routing-1',
            channel: 'email',
            default_provider_id: 'gmail-prod',
            fallback_provider_ids: ['smtp-backup', 'secondary-backup'],
          },
        ]),
      } as any);

      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([
          { id: 'smtp-backup', channel: 'email', enabled: true },
        ]),
      } as any);

      const updateRoutingSpy = vi.spyOn(ChannelRouting, 'updateOne').mockResolvedValue({ acknowledged: true } as any);
      const setChannelConfigSpy = vi.spyOn(PluginRegistry, 'setChannelConfig');
      vi.spyOn(PluginRegistry, 'unregister').mockReturnValue(true);

      await ProviderManagerService.updateProvider('gmail-prod', { enabled: false });

      expect(mockDoc.enabled).toBe(false);
      expect(mockDoc.save).toHaveBeenCalled();
      expect(PluginRegistry.unregister).toHaveBeenCalledWith('gmail-prod');
      expect(updateRoutingSpy).toHaveBeenCalledWith(
        { _id: 'routing-1' },
        {
          $set: {
            default_provider_id: 'smtp-backup',
            fallback_provider_ids: ['secondary-backup'],
          },
        }
      );
      expect(setChannelConfigSpy).toHaveBeenCalledWith('email', {
        default: 'smtp-backup',
        fallback: ['secondary-backup'],
      });
      expect(PluginSyncService.publish).toHaveBeenCalledWith('CHANNEL_ROUTING_UPDATED', {
        channel: 'email',
      });
    });

    it('should update options.fileAttachment using plugin manifest baseline limits', async () => {
      const mockDoc: any = {
        _id: '507f1f77bcf86cd799439011',
        id: 'email-p1',
        plugin_name: 'test-email-plugin',
        channel: 'email',
        enabled: true,
        options: {
          fileAttachment: {
            enabled: false,
          },
        },
        save: vi.fn().mockResolvedValue(undefined),
        toObject: () => mockDoc,
      };

      vi.spyOn(Provider, 'findOne').mockResolvedValue(mockDoc as any);
      vi.spyOn(Plugin, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          name: 'test-email-plugin',
          manifest: {
            channel: 'email',
            fileAttachment: {
              enabled: true,
              maxFileSize: 10 * 1024 * 1024,
              maxCount: 5,
              allowedMimeTypes: ['application/pdf'],
            },
          },
        }),
      } as any);
      vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockResolvedValue(undefined);

      await ProviderManagerService.updateProvider('email-p1', {
        options: {
          fileAttachment: {
            enabled: true,
          },
        },
      });

      expect(mockDoc.options.fileAttachment.enabled).toBe(true);
      expect(mockDoc.options.fileAttachment.maxFileSize).toBe(10 * 1024 * 1024);
      expect(mockDoc.options.fileAttachment.maxCount).toBe(5);
    });
  });

  describe('deleteProvider', () => {
    it('should remove the provider from routing and promote the first fallback', async () => {
      vi.spyOn(Provider, 'findOne').mockResolvedValue({ id: 'gmail-prod' } as any);
      vi.spyOn(ChannelRouting, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([
          {
            channel: 'email',
            default_provider_id: 'gmail-prod',
            fallback_provider_ids: ['smtp-prod', 'backup-prod'],
          },
        ]),
      } as any);
      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([
          { id: 'smtp-prod', channel: 'email', enabled: true },
          { id: 'backup-prod', channel: 'email', enabled: true },
        ]),
      } as any);
      const updateSpy = vi.spyOn(ChannelRouting, 'updateOne').mockResolvedValue({ acknowledged: true } as any);
      const deleteRoutingSpy = vi.spyOn(ChannelRouting, 'deleteOne').mockResolvedValue({ deletedCount: 0 } as any);
      const setChannelConfigSpy = vi.spyOn(PluginRegistry, 'setChannelConfig');
      vi.spyOn(Provider, 'deleteOne').mockResolvedValue({ deletedCount: 1 } as any);
      vi.spyOn(PluginRegistry, 'unregister').mockReturnValue(true);

      await ProviderManagerService.deleteProvider('gmail-prod');

      expect(updateSpy).toHaveBeenCalledWith(
        { channel: 'email' },
        {
          default_provider_id: 'smtp-prod',
          fallback_provider_ids: ['backup-prod'],
        }
      );
      expect(setChannelConfigSpy).toHaveBeenCalledWith('email', {
        default: 'smtp-prod',
        fallback: ['backup-prod'],
      });
      expect(deleteRoutingSpy).not.toHaveBeenCalled();
      expect(PluginSyncService.publish).toHaveBeenCalledWith('CHANNEL_ROUTING_UPDATED', {
        channel: 'email',
      });
      expect(PluginSyncService.publish).toHaveBeenCalledWith('PROVIDER_DELETED', {
        provider_id: 'gmail-prod',
      });
    });

    it('should retain default provider and only update fallbacks when deleting a fallback provider', async () => {
      vi.spyOn(Provider, 'findOne').mockResolvedValue({ id: 'smtp-prod' } as any);
      vi.spyOn(ChannelRouting, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([
          {
            channel: 'email',
            default_provider_id: 'gmail-prod',
            fallback_provider_ids: ['smtp-prod', 'backup-prod'],
          },
        ]),
      } as any);
      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([
          { id: 'gmail-prod', channel: 'email', enabled: true },
          { id: 'backup-prod', channel: 'email', enabled: true },
        ]),
      } as any);
      const updateSpy = vi.spyOn(ChannelRouting, 'updateOne').mockResolvedValue({ acknowledged: true } as any);
      const deleteRoutingSpy = vi.spyOn(ChannelRouting, 'deleteOne').mockResolvedValue({ deletedCount: 0 } as any);
      const setChannelConfigSpy = vi.spyOn(PluginRegistry, 'setChannelConfig');
      vi.spyOn(Provider, 'deleteOne').mockResolvedValue({ deletedCount: 1 } as any);
      vi.spyOn(PluginRegistry, 'unregister').mockReturnValue(true);

      await ProviderManagerService.deleteProvider('smtp-prod');

      expect(updateSpy).toHaveBeenCalledWith(
        { channel: 'email' },
        {
          fallback_provider_ids: ['backup-prod'],
        }
      );
      expect(setChannelConfigSpy).toHaveBeenCalledWith('email', {
        default: 'gmail-prod',
        fallback: ['backup-prod'],
      });
      expect(deleteRoutingSpy).not.toHaveBeenCalled();
      expect(PluginSyncService.publish).toHaveBeenCalledWith('CHANNEL_ROUTING_UPDATED', {
        channel: 'email',
      });
      expect(PluginSyncService.publish).toHaveBeenCalledWith('PROVIDER_DELETED', {
        provider_id: 'smtp-prod',
      });
    });

    it('should delete the routing when the provider has no fallback replacement', async () => {
      vi.spyOn(Provider, 'findOne').mockResolvedValue({ id: 'mock-unused' } as any);
      vi.spyOn(ChannelRouting, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([
          {
            channel: 'mock',
            default_provider_id: 'mock-unused',
            fallback_provider_ids: [],
          },
        ]),
      } as any);
      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([]),
      } as any);
      const deleteRoutingSpy = vi.spyOn(ChannelRouting, 'deleteOne').mockResolvedValue({ deletedCount: 1 } as any);
      const deleteSpy = vi.spyOn(Provider, 'deleteOne').mockResolvedValue({ deletedCount: 1 } as any);
      const unregisterSpy = vi.spyOn(PluginRegistry, 'unregister').mockReturnValue(true);
      const setChannelConfigSpy = vi.spyOn(PluginRegistry, 'setChannelConfig');

      await ProviderManagerService.deleteProvider('mock-unused');

      expect(deleteRoutingSpy).toHaveBeenCalledWith({ channel: 'mock' });
      expect(setChannelConfigSpy).toHaveBeenCalledWith('mock', {
        default: '',
        fallback: [],
      });
      expect(deleteSpy).toHaveBeenCalledWith({ id: 'mock-unused' });
      expect(unregisterSpy).toHaveBeenCalledWith('mock-unused');
      expect(PluginSyncService.publish).toHaveBeenCalledWith('PROVIDER_DELETED', {
        provider_id: 'mock-unused',
      });
    });
  });

  describe('testProviderConnection', () => {
    it('should return success true when health check passes', async () => {
      const mockProviderInstance = {
        initialize: vi.fn().mockResolvedValue(undefined),
        healthCheck: vi.fn().mockResolvedValue(true),
      };

      vi.spyOn(pluginFs, 'importAndInstantiateProvider').mockResolvedValue(mockProviderInstance as any);

      const result = await ProviderManagerService.testProviderConnection({
        plugin_name: '@simplens/mock',
        credentials: {},
      });

      expect(result.success).toBe(true);
      expect(mockProviderInstance.initialize).toHaveBeenCalled();
      expect(mockProviderInstance.healthCheck).toHaveBeenCalled();
    });

    it('should decrypt stored credentials once and reuse them for blank-credential tests', async () => {
      const mockProviderInstance = {
        initialize: vi.fn().mockResolvedValue(undefined),
        healthCheck: vi.fn().mockResolvedValue(true),
      };
      const decryptSpy = vi.spyOn(keypairManager, 'decryptCredentials').mockResolvedValue({
        EMAIL_USER: 'stored-user',
        EMAIL_PASS: 'stored-pass',
      });

      vi.spyOn(Provider, 'findOne').mockResolvedValue({
        id: 'cached-provider-test',
        plugin_name: '@simplens/mock',
        options: { priority: 2 },
        credentials: { encrypted_data: 'encrypted' },
      } as any);
      vi.spyOn(pluginFs, 'importAndInstantiateProvider').mockResolvedValue(mockProviderInstance as any);

      await ProviderManagerService.testProviderConnection({ provider_id: 'cached-provider-test' });
      await ProviderManagerService.testProviderConnection({ provider_id: 'cached-provider-test' });

      expect(decryptSpy).toHaveBeenCalledTimes(1);
      expect(mockProviderInstance.initialize).toHaveBeenNthCalledWith(1, expect.objectContaining({
        credentials: { EMAIL_USER: 'stored-user', EMAIL_PASS: 'stored-pass' },
      }));
      expect(mockProviderInstance.initialize).toHaveBeenNthCalledWith(2, expect.objectContaining({
        credentials: { EMAIL_USER: 'stored-user', EMAIL_PASS: 'stored-pass' },
      }));
    });
  });

  describe('getEffectiveFileAttachmentConfig', () => {
    it('should return attachment config from MongoDB provider document', async () => {
      vi.spyOn(Provider, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          id: 'resend-db',
          channel: 'email',
          options: {
            fileAttachment: {
              enabled: true,
              maxFileSize: 30 * 1024 * 1024,
              maxCount: 20,
              allowedMimeTypes: ['application/pdf'],
            },
          },
        }),
      } as any);

      const config = await ProviderManagerService.getEffectiveFileAttachmentConfig('resend-db');
      expect(config?.maxFileSize).toBe(30 * 1024 * 1024);
      expect(config?.maxCount).toBe(20);
      expect(config?.allowedMimeTypes).toEqual(['application/pdf']);
    });

    it('should resolve provider via channel routing when providerId is omitted', async () => {
      vi.spyOn(ChannelRouting, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          channel: 'email',
          default_provider_id: 'default-smtp',
        }),
      } as any);

      vi.spyOn(Provider, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          id: 'default-smtp',
          channel: 'email',
          options: {
            ATTACHMENT_MAX_FILE_SIZE: '15MB',
            ATTACHMENT_MAX_COUNT: 5,
          },
        }),
      } as any);

      const config = await ProviderManagerService.getEffectiveFileAttachmentConfig(undefined, 'email');
      expect(config?.maxFileSize).toBe(15 * 1024 * 1024);
      expect(config?.maxCount).toBe(5);
    });

    it('should fall back to PluginRegistry when provider is not in MongoDB', async () => {
      vi.spyOn(Provider, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      } as any);

      const mockProvider = {
        manifest: { name: 'fallback-prov', channel: 'sms' },
        getRecipientSchema: () => ({ shape: {} }),
        getContentSchema: () => ({ shape: {} }),
        getFileAttachmentConfig: () => ({
          enabled: true,
          maxFileSize: 10 * 1024 * 1024,
          maxCount: 3,
        }),
      };
      PluginRegistry.register(mockProvider as any, 'fallback-prov');

      const config = await ProviderManagerService.getEffectiveFileAttachmentConfig('fallback-prov');
      expect(config?.maxFileSize).toBe(10 * 1024 * 1024);
      expect(config?.maxCount).toBe(3);
    });
  });

  describe('reconcileProviders', () => {
    const baseManifest = {
      name: '@simplens/gmail',
      version: '1.0.10',
      channel: 'email',
      displayName: 'Gmail',
      description: 'Gmail provider',
      requiredCredentials: ['EMAIL_USER', 'EMAIL_PASS'],
    };

    it('should auto-reload compatible providers and publish PROVIDER_UPSERTED', async () => {
      const providerDoc = {
        id: 'gmail-ok',
        plugin_name: '@simplens/gmail',
        channel: 'email',
        enabled: true,
        credentials: { encrypted_data: 'enc', iv: 'iv', auth_tag: 'tag', encrypted_dek: 'dek' },
        options: { priority: 1 },
      };
      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([providerDoc]),
      } as any);
      vi.spyOn(keypairManager, 'decryptCredentials').mockResolvedValue({
        EMAIL_USER: 'user@gmail.com',
        EMAIL_PASS: 'app-pass',
      });
      const updateOneSpy = vi.spyOn(Provider, 'updateOne').mockResolvedValue({ modifiedCount: 1 } as any);
      vi.spyOn(Provider, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue({ ...providerDoc, plugin_version: '1.0.10' }),
      } as any);
      const loadSpy = vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockResolvedValue(undefined);

      const result = await ProviderManagerService.reconcileProviders('@simplens/gmail', baseManifest, '1.0.10');

      expect(updateOneSpy).toHaveBeenCalledWith(
        { id: 'gmail-ok' },
        {
          $set: {
            plugin_version: '1.0.10',
            needs_reconfiguration: false,
            missing_credentials: [],
          },
        }
      );
      expect(loadSpy).toHaveBeenCalled();
      expect(PluginSyncService.publish).toHaveBeenCalledWith('PROVIDER_UPSERTED', { provider_id: 'gmail-ok' });
      expect(result).toEqual({
        reloaded_providers: ['gmail-ok'],
        failed_reload_providers: [],
        providers_needing_reconfiguration: [],
      });
    });

    it('should flag incompatible providers with missing_credentials and keep them enabled', async () => {
      const providerDoc = {
        id: 'gmail-missing',
        plugin_name: '@simplens/gmail',
        channel: 'email',
        enabled: true,
        credentials: { encrypted_data: 'enc2', iv: 'iv', auth_tag: 'tag', encrypted_dek: 'dek' },
      };
      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([providerDoc]),
      } as any);
      vi.spyOn(keypairManager, 'decryptCredentials').mockResolvedValue({
        EMAIL_USER: 'user@gmail.com',
        EMAIL_PASS: '   ', // blank/missing
      });
      const updateOneSpy = vi.spyOn(Provider, 'updateOne').mockResolvedValue({ modifiedCount: 1 } as any);
      const loadSpy = vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockResolvedValue(undefined);

      const result = await ProviderManagerService.reconcileProviders(
        '@simplens/gmail',
        { ...baseManifest, requiredCredentials: ['EMAIL_USER', 'EMAIL_PASS', 'OAUTH_TOKEN'] },
        '1.0.10'
      );

      expect(updateOneSpy).toHaveBeenCalledWith(
        { id: 'gmail-missing' },
        {
          $set: {
            needs_reconfiguration: true,
            missing_credentials: ['EMAIL_PASS', 'OAUTH_TOKEN'],
          },
        }
      );
      expect(loadSpy).not.toHaveBeenCalled();
      expect(PluginSyncService.publish).toHaveBeenCalledWith('PROVIDER_NEEDS_RECONFIG', {
        provider_id: 'gmail-missing',
        missing_credentials: ['EMAIL_PASS', 'OAUTH_TOKEN'],
      });
      expect(result).toEqual({
        reloaded_providers: [],
        failed_reload_providers: [],
        providers_needing_reconfiguration: [
          { id: 'gmail-missing', missing_credentials: ['EMAIL_PASS', 'OAUTH_TOKEN'] },
        ],
      });
    });

    it('should not include disabled compatible providers in reloaded_providers', async () => {
      const providerDoc = {
        id: 'gmail-disabled',
        plugin_name: '@simplens/gmail',
        channel: 'email',
        enabled: false,
        credentials: { encrypted_data: 'enc', iv: 'iv', auth_tag: 'tag', encrypted_dek: 'dek' },
      };
      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([providerDoc]),
      } as any);
      vi.spyOn(keypairManager, 'decryptCredentials').mockResolvedValue({
        EMAIL_USER: 'user@gmail.com',
        EMAIL_PASS: 'app-pass',
      });
      const updateOneSpy = vi.spyOn(Provider, 'updateOne').mockResolvedValue({ modifiedCount: 1 } as any);
      const loadSpy = vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockResolvedValue(undefined);

      const result = await ProviderManagerService.reconcileProviders('@simplens/gmail', baseManifest, '1.0.10');

      expect(updateOneSpy).toHaveBeenCalledWith(
        { id: 'gmail-disabled' },
        {
          $set: {
            plugin_version: '1.0.10',
            needs_reconfiguration: false,
            missing_credentials: [],
          },
        }
      );
      expect(loadSpy).not.toHaveBeenCalled();
      expect(PluginSyncService.publish).not.toHaveBeenCalled();
      expect(result).toEqual({
        reloaded_providers: [],
        failed_reload_providers: [],
        providers_needing_reconfiguration: [],
      });
    });

    it('should report enabled provider in failed_reload_providers when reload throws', async () => {
      const providerDoc = {
        id: 'gmail-fail-reload',
        plugin_name: '@simplens/gmail',
        channel: 'email',
        enabled: true,
        credentials: { encrypted_data: 'enc', iv: 'iv', auth_tag: 'tag', encrypted_dek: 'dek' },
      };
      vi.spyOn(Provider, 'find').mockReturnValue({
        lean: vi.fn().mockResolvedValue([providerDoc]),
      } as any);
      vi.spyOn(keypairManager, 'decryptCredentials').mockResolvedValue({
        EMAIL_USER: 'user@gmail.com',
        EMAIL_PASS: 'app-pass',
      });
      vi.spyOn(Provider, 'updateOne').mockResolvedValue({ modifiedCount: 1 } as any);
      vi.spyOn(Provider, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue({ ...providerDoc, plugin_version: '1.0.10' }),
      } as any);
      vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockRejectedValue(new Error('init failed'));

      const result = await ProviderManagerService.reconcileProviders('@simplens/gmail', baseManifest, '1.0.10');

      expect(PluginSyncService.publish).not.toHaveBeenCalled();
      expect(result).toEqual({
        reloaded_providers: [],
        failed_reload_providers: ['gmail-fail-reload'],
        providers_needing_reconfiguration: [],
      });
    });
  });

  describe('registerSyncHandlers', () => {
    it('should skip loading PROVIDER_UPSERTED when needs_reconfiguration is true', async () => {
      const handlers: Record<string, (msg: any) => Promise<void>> = {};
      vi.spyOn(PluginSyncService, 'on').mockImplementation((event: any, handler: any) => {
        handlers[event] = handler;
      });
      const loadSpy = vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockResolvedValue(undefined);
      vi.spyOn(Provider, 'findOne').mockResolvedValue({
        id: 'gmail-reconf-pending',
        enabled: true,
        needs_reconfiguration: true,
      } as any);

      ProviderManagerService.registerSyncHandlers();
      await handlers['PROVIDER_UPSERTED']({ payload: { provider_id: 'gmail-reconf-pending' } });

      expect(loadSpy).not.toHaveBeenCalled();
    });
  });

  describe('updateProvider reconfiguration clearing', () => {
    it('should clear needs_reconfiguration when updated credentials satisfy requiredCredentials', async () => {
      const providerDoc: any = {
        _id: '507f1f77bcf86cd799439011',
        id: 'gmail-reconf',
        plugin_name: '@simplens/gmail',
        channel: 'email',
        enabled: true,
        needs_reconfiguration: true,
        missing_credentials: ['OAUTH_TOKEN'],
        plugin_version: '1.0.9',
        credentials: { encrypted_data: 'old', iv: 'iv', auth_tag: 'tag', encrypted_dek: 'dek' },
        options: {},
        save: vi.fn().mockResolvedValue(undefined),
        toObject: () => providerDoc,
      };
      vi.spyOn(Provider, 'findOne').mockResolvedValue(providerDoc);
      vi.spyOn(Plugin, 'findOne').mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          name: '@simplens/gmail',
          version: '1.0.10',
          manifest: { requiredCredentials: ['EMAIL_USER', 'OAUTH_TOKEN'] },
        }),
      } as any);
      vi.spyOn(keypairManager, 'encryptCredentials').mockResolvedValue({
        encrypted_data: 'new',
        iv: 'iv',
        auth_tag: 'tag',
        encrypted_dek: 'dek',
      });
      vi.spyOn(keypairManager, 'decryptCredentials').mockResolvedValue({
        EMAIL_USER: 'u@gmail.com',
        OAUTH_TOKEN: 'tok-123',
      });
      vi.spyOn(ProviderManagerService, 'loadAndRegisterProvider').mockResolvedValue(undefined);

      const res = await ProviderManagerService.updateProvider('gmail-reconf', {
        credentials: { EMAIL_USER: 'u@gmail.com', OAUTH_TOKEN: 'tok-123' },
      });

      expect(providerDoc.needs_reconfiguration).toBe(false);
      expect(providerDoc.missing_credentials).toEqual([]);
      expect(providerDoc.plugin_version).toBe('1.0.10');
      expect(res.needs_reconfiguration).toBe(false);
    });
  });
});
