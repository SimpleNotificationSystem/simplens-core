import type { CorsOptionsDelegate, CorsRequest } from 'cors';

/**
 * Normalizes a list of allowed origin strings for exact matching.
 */
function normalizeAllowlist(allowedOrigins: string[]): Set<string> {
    const normalized = new Set<string>();
    for (const origin of allowedOrigins) {
        const trimmed = origin.trim().replace(/\/+$/, '');
        if (trimmed.length > 0 && trimmed !== '*') {
            normalized.add(trimmed);
        }
    }
    return normalized;
}

/**
 * Creates a CORS options delegate that denies cross-origin browser requests by default
 * and only emits CORS headers (including credentials) for explicitly allowlisted origins.
 */
export function createCorsDelegate(
    getAllowedOrigins: () => string[]
): CorsOptionsDelegate<CorsRequest> {
    return (req, callback) => {
        const requestOrigin = req.headers.origin;
        if (!requestOrigin) {
            callback(null, { origin: false, credentials: false });
            return;
        }

        const allowlist = normalizeAllowlist(getAllowedOrigins());
        const normalizedOrigin = requestOrigin.trim().replace(/\/+$/, '');

        if (allowlist.has(normalizedOrigin)) {
            callback(null, { origin: true, credentials: true });
            return;
        }

        callback(null, { origin: false, credentials: false });
    };
}
