import { describe, it, expect, vi, beforeEach } from 'vitest';
import dns from 'node:dns';
import axios from 'axios';
import { createPinnedLookup, safePostJson } from '@src/utils/safe-http-client.js';

vi.mock('axios', () => ({
    default: {
        post: vi.fn(),
    },
}));

describe('safe-http-client', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it('sends POST with maxRedirects: 0, proxy: false, maxContentLength, and pinned lookup agent', async () => {
        vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce([
            { address: '93.184.216.34', family: 4 },
        ] as never);
        vi.mocked(axios.post).mockResolvedValueOnce({
            status: 200,
            statusText: 'OK',
        } as never);

        const res = await safePostJson('https://example.com/webhook', { hello: 'world' }, { timeoutMs: 5000 });

        expect(res).toEqual({ ok: true, status: 200, statusText: 'OK' });
        expect(axios.post).toHaveBeenCalledWith(
            'https://example.com/webhook',
            { hello: 'world' },
            expect.objectContaining({
                timeout: 5000,
                signal: expect.any(AbortSignal),
                maxRedirects: 0,
                maxContentLength: 1024 * 1024,
                proxy: false,
                httpAgent: expect.any(Object),
                httpsAgent: expect.any(Object),
            })
        );
    });

    it('createPinnedLookup returns pinned IP for both all:true and single-address options', () => {
        const lookup = createPinnedLookup('93.184.216.34', 4);

        const allCb = vi.fn();
        lookup('example.com', { all: true }, allCb);
        expect(allCb).toHaveBeenCalledWith(null, [{ address: '93.184.216.34', family: 4 }]);

        const singleCb = vi.fn();
        lookup('example.com', { family: 4 }, singleCb);
        expect(singleCb).toHaveBeenCalledWith(null, '93.184.216.34', 4);
    });

    it('treats 3xx redirect responses as non-ok without following', async () => {
        vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce([
            { address: '93.184.216.34', family: 4 },
        ] as never);
        vi.mocked(axios.post).mockResolvedValueOnce({
            status: 302,
            statusText: 'Found',
        } as never);

        const res = await safePostJson('https://example.com/webhook', { ok: true });
        expect(res).toEqual({ ok: false, status: 302, statusText: 'Found' });
    });

    it('blocks private IP targets before calling axios.post', async () => {
        await expect(safePostJson('http://127.0.0.1:3999/webhook', {})).rejects.toThrow(/not allowed/i);
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('blocks DNS-resolved private IP targets before calling axios.post', async () => {
        vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce([
            { address: '169.254.169.254', family: 4 },
        ] as never);

        await expect(safePostJson('https://evil.example.com/webhook', {})).rejects.toThrow(/blocked IP/i);
        expect(axios.post).not.toHaveBeenCalled();
    });
});
