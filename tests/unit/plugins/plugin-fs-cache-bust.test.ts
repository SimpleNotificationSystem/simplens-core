import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

vi.mock('@src/workers/utils/logger.js', () => ({
  pluginLoaderLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    debug: vi.fn(),
  },
}));

describe('plugin-fs ESM cache busting', () => {
  let tempDir: string;
  let origCwd: string;

  beforeEach(() => {
    origCwd = process.cwd();
    tempDir = mkdtempSync(join(tmpdir(), 'simplens-plugin-cache-'));
    process.chdir(tempDir);
    vi.resetModules();
  });

  afterEach(() => {
    process.chdir(origCwd);
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('reloads updated manifest when a plugin version changes at the same path', async () => {
    const pkgName = '@simplens/test-cache-plugin';
    const pkgDir = join(tempDir, '.plugins', 'node_modules', pkgName);
    mkdirSync(pkgDir, { recursive: true });

    const writePluginVersion = (version: string, includeFileAttachment: boolean) => {
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify({
          name: pkgName,
          version,
          type: 'module',
          main: 'index.js',
        })
      );

      const fileAttachmentLine = includeFileAttachment
        ? 'fileAttachment: { enabled: true, maxFileSize: 1048576, maxCount: 5 },'
        : '';

      writeFileSync(
        join(pkgDir, 'index.js'),
        `export default class TestProvider {
          manifest = {
            name: '${pkgName}',
            version: '${version}',
            channel: 'email',
            displayName: 'Test Provider',
            description: 'Test',
            requiredCredentials: ['HOST'],
            ${fileAttachmentLine}
          };
          async send() { return { success: true }; }
          async initialize() {}
          async healthCheck() { return true; }
          async shutdown() {}
          getNotificationSchema() { return {}; }
          getRecipientSchema() { return {}; }
          getContentSchema() { return {}; }
          getRateLimitConfig() { return {}; }
        }`
      );
    };

    const { extractPackageManifest } = await import('@src/plugins/loader/plugin-fs.js');

    writePluginVersion('1.0.10', true);
    const first = await extractPackageManifest(pkgName);
    expect(first.version).toBe('1.0.10');
    expect(first.manifest.version).toBe('1.0.10');
    expect(first.manifest.fileAttachment).toEqual({
      enabled: true,
      maxFileSize: 1048576,
      maxCount: 5,
    });

    writePluginVersion('1.0.1', false);
    const second = await extractPackageManifest(pkgName);
    expect(second.version).toBe('1.0.1');
    expect(second.manifest.version).toBe('1.0.1');
    expect(second.manifest.fileAttachment).toBeUndefined();
  });
});
