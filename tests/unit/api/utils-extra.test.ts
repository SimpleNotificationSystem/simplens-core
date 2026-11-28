import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z, ZodError } from 'zod';
import { pruneEmptyValues, formatZodErrorResponse, validateContentSchema, ProviderNotFoundError, InvalidContentSchemaError } from '@src/api/utils/utils.js';
import { PluginRegistry } from '@src/plugins/index.js';

describe('API Utils Extra Coverage', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('pruneEmptyValues handles null, primitives, Dates, nested arrays/objects', () => {
        const d = new Date('2026-01-01T00:00:00Z');
        expect(pruneEmptyValues(null)).toBeUndefined();
        expect(pruneEmptyValues('   ')).toBeUndefined();
        expect(pruneEmptyValues(0)).toBe(0);
        expect(pruneEmptyValues(false)).toBe(false);
        expect(pruneEmptyValues(d)).toBe(d);
        expect(pruneEmptyValues(['', 'ok'])).toEqual(['ok']);
        expect(pruneEmptyValues(['', '  '])).toBeUndefined();
        expect(pruneEmptyValues({ a: '', b: { c: [] } })).toBeUndefined();
    });

    it('formatZodErrorResponse handles empty issues with and without customPrefix', () => {
        const emptyErr = new ZodError([]);
        expect(formatZodErrorResponse(emptyErr).message).toBe('Validation failed');
        expect(formatZodErrorResponse(emptyErr, 'Custom').message).toBe('Custom');
    });

    it('validateContentSchema throws ProviderNotFoundError and InvalidContentSchemaError when attachments disabled', () => {
        vi.spyOn(PluginRegistry, 'getDefaultProvider').mockReturnValueOnce(undefined);
        expect(() => validateContentSchema('email', { message: 'hi' })).toThrow(ProviderNotFoundError);

        vi.spyOn(PluginRegistry, 'get').mockReturnValueOnce({
            manifest: { name: 'p1', displayName: 'P1', fileAttachment: { enabled: false } },
            getContentSchema: () => z.object({ message: z.string() }),
        } as never);
        vi.spyOn(PluginRegistry, 'getRegistered').mockReturnValueOnce(undefined);

        expect(() =>
            validateContentSchema('email', { message: 'hi', attachments: [{ id: 'f1' }] }, 'p1')
        ).toThrow(InvalidContentSchemaError);
    });
});
