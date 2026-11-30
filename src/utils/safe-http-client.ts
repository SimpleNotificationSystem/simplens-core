import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import axios from 'axios';
import type { SafeHttpPostOptions, SafeHttpResponse } from '@src/types/types.js';
import { assertSafeOutboundUrl } from './safe-outbound-url.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MB

export function createPinnedLookup(resolvedIp: string, family: 4 | 6): net.LookupFunction {
    return (_hostname, options, callback) => {
        if (typeof options === 'object' && options !== null && options.all) {
            callback(null, [{ address: resolvedIp, family }]);
            return;
        }
        callback(null, resolvedIp, family);
    };
}

/**
 * Performs an SSRF-safe HTTP POST using axios with:
 * - DNS resolution + private/loopback/metadata IP blocking
 * - Socket lookup pinned to the validated IP (prevents DNS rebinding)
 * - Redirects disabled (maxRedirects: 0) and env proxy bypassed (proxy: false)
 */
export async function safePostJson(
    rawUrl: string,
    body: unknown,
    options: SafeHttpPostOptions = {}
): Promise<SafeHttpResponse> {
    const safeTarget = await assertSafeOutboundUrl(rawUrl);
    const lookup = createPinnedLookup(safeTarget.resolvedIp, safeTarget.family);
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const httpAgent = new http.Agent({ lookup });
    const httpsAgent = new https.Agent({ lookup });

    try {
        const response = await axios.post(safeTarget.url.toString(), body, {
            timeout: timeoutMs,
            signal: AbortSignal.timeout(timeoutMs),
            maxRedirects: 0,
            maxContentLength: MAX_RESPONSE_BYTES,
            proxy: false,
            headers: {
                'Content-Type': 'application/json',
                ...options.headers,
            },
            httpAgent,
            httpsAgent,
            validateStatus: () => true,
        });

        return {
            ok: response.status >= 200 && response.status < 300,
            status: response.status,
            statusText: response.statusText || '',
        };
    } finally {
        httpAgent.destroy();
        httpsAgent.destroy();
    }
}
