import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockExistsSync = vi.fn();
const mockReadFileSync = vi.fn();
const mockMkdirSync = vi.fn();
const mockWriteFileSync = vi.fn();
const mockSpawnSync = vi.fn();

vi.mock('fs', () => ({
    existsSync: (...args: unknown[]) => mockExistsSync(...args),
    readFileSync: (...args: unknown[]) => mockReadFileSync(...args),
    mkdirSync: (...args: unknown[]) => mockMkdirSync(...args),
    writeFileSync: (...args: unknown[]) => mockWriteFileSync(...args),
}));

vi.mock('child_process', () => ({
    spawnSync: (...args: unknown[]) => mockSpawnSync(...args),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    pluginLoaderLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        debug: vi.fn(),
    },
}));

import {
    resolveCredentials,
    resolveOptionalConfig,
    findConfigFile,
    initPluginsDir,
    resolvePackageEntry,
    instantiateFromModule,
    validateSimpleNSProvider,
    installNpmPackage,
    uninstallNpmPackage,
} from '@src/plugins/loader/plugin-fs.js';

describe('plugin-fs Full Coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        delete process.env.TEST_SECRET_VAR;
        delete process.env.TEST_OPT_VAR;
        delete process.env.SIMPLENS_CONFIG_PATH;
    });

    it('resolveCredentials & resolveOptionalConfig resolve env vars and literals', () => {
        process.env.TEST_SECRET_VAR = 'sec123';
        process.env.TEST_OPT_VAR = 'opt123';

        expect(resolveCredentials({ A: '${TEST_SECRET_VAR}', B: '${MISSING_VAR}', C: 'lit' })).toEqual({
            A: 'sec123',
            B: '',
            C: 'lit',
        });

        expect(resolveOptionalConfig(undefined)).toEqual({});
        expect(resolveOptionalConfig({ A: '${TEST_OPT_VAR}', B: '${MISSING_OPT}', C: 'lit' })).toEqual({
            A: 'opt123',
            C: 'lit',
        });
    });

    it('findConfigFile checks env path and candidate paths', () => {
        process.env.SIMPLENS_CONFIG_PATH = '/custom/simplens.config.yaml';
        mockExistsSync.mockImplementation((p: string) => p === '/custom/simplens.config.yaml');
        expect(findConfigFile()).toBe('/custom/simplens.config.yaml');

        delete process.env.SIMPLENS_CONFIG_PATH;
        mockExistsSync.mockReturnValue(false);
        expect(findConfigFile('./sub/config.yaml')).toBeNull();
    });

    it('initPluginsDir creates directory and package.json when missing', () => {
        mockExistsSync.mockReturnValue(false);
        initPluginsDir();
        expect(mockMkdirSync).toHaveBeenCalled();
        expect(mockWriteFileSync).toHaveBeenCalled();
    });

    it('resolvePackageEntry handles missing package.json, string exports, object exports, and main', () => {
        mockExistsSync.mockReturnValueOnce(false);
        expect(resolvePackageEntry('/pkg')).toContain('index.js');

        mockExistsSync.mockReturnValue(true);
        mockReadFileSync.mockReturnValueOnce(JSON.stringify({ exports: './dist/esm.js' }));
        expect(resolvePackageEntry('/pkg')).toContain('esm.js');

        mockReadFileSync.mockReturnValueOnce(JSON.stringify({ exports: { '.': { import: './dist/imp.js' } } }));
        expect(resolvePackageEntry('/pkg')).toContain('imp.js');

        mockReadFileSync.mockReturnValueOnce(JSON.stringify({ main: './lib/main.js' }));
        expect(resolvePackageEntry('/pkg')).toContain('main.js');
    });

    it('instantiateFromModule handles class default, factory default, object default, createProvider, and error', () => {
        class TestProv {}
        expect(instantiateFromModule({ default: TestProv }, 'p1')).toBeInstanceOf(TestProv);
        expect(instantiateFromModule({ default: { ok: true } }, 'p2')).toEqual({ ok: true });
        expect(instantiateFromModule({ createProvider: () => ({ ok: 2 }) }, 'p3')).toEqual({ ok: 2 });
        expect(() => instantiateFromModule({}, 'p4')).toThrow('does not export a provider');
    });

    it('validateSimpleNSProvider rejects missing methods and invalid manifests', () => {
        expect(() => validateSimpleNSProvider({} as never, 'bad')).toThrow("missing 'manifest' definition");
        expect(() =>
            validateSimpleNSProvider(
                {
                    manifest: {
                        name: 'bad',
                        version: '1.0.0',
                        channel: 'email',
                        displayName: 'Bad',
                        description: 'Bad',
                        requiredCredentials: [],
                    },
                } as never,
                'bad'
            )
        ).toThrow('Missing required provider methods');

        const withMethods = {
            initialize: vi.fn(),
            send: vi.fn(),
            healthCheck: vi.fn(),
            shutdown: vi.fn(),
            getRecipientSchema: vi.fn(),
            getContentSchema: vi.fn(),
            getCredentialSchema: vi.fn(),
            manifest: { name: '' },
        };
        expect(() => validateSimpleNSProvider(withMethods as never, 'bad')).toThrow('invalid plugin manifest');
    });

    it('installNpmPackage and uninstallNpmPackage validate inputs and handle npm spawn results', () => {
        expect(() => installNpmPackage('invalid package!')).toThrow('Invalid npm package name');
        expect(() => installNpmPackage('valid-pkg', 'bad;version')).toThrow('Invalid npm package version');

        mockExistsSync.mockReturnValue(true);
        mockSpawnSync.mockReturnValueOnce({ status: 0, stdout: '', stderr: '' });
        expect(() => installNpmPackage('valid-pkg', '1.0.0')).not.toThrow();

        mockSpawnSync.mockReturnValueOnce({ status: 1, stdout: '', stderr: 'E401 Unauthorized' });
        expect(() => installNpmPackage('valid-pkg')).toThrow('npm authentication failed');

        mockSpawnSync.mockReturnValueOnce({ status: 1, stdout: '', stderr: 'E404 Not Found' });
        expect(() => installNpmPackage('valid-pkg')).toThrow('was not found');

        mockSpawnSync.mockReturnValueOnce({ status: 1, stdout: '', stderr: 'generic error' });
        expect(() => installNpmPackage('valid-pkg')).toThrow('Failed to install package');

        expect(() => uninstallNpmPackage('bad pkg!')).toThrow('Invalid npm package name');
        mockSpawnSync.mockReturnValueOnce({ status: 0, stdout: '', stderr: '' });
        expect(() => uninstallNpmPackage('valid-pkg')).not.toThrow();

        mockSpawnSync.mockReturnValueOnce({ status: 1, stdout: '', stderr: 'rm err' });
        expect(() => uninstallNpmPackage('valid-pkg')).toThrow('Failed to uninstall package');
    });
});
