import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockExistsSync = vi.fn();
const mockReadFileSync = vi.fn();
vi.mock('fs', () => ({
    existsSync: (...args: unknown[]) => mockExistsSync(...args),
    readFileSync: (...args: unknown[]) => mockReadFileSync(...args),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
}));

vi.mock('@src/workers/utils/logger.js', () => ({
    createLogger: vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() })),
    pluginLoaderLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), debug: vi.fn() },
}));

import { extractPackageManifest } from '@src/plugins/loader/plugin-fs.js';

describe('plugin-fs extractPackageManifest', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('throws when package.json is missing for installed plugin', async () => {
        mockExistsSync.mockReturnValue(false);
        await expect(extractPackageManifest('missing-plugin')).rejects.toThrow('package.json not found');
    });
});
