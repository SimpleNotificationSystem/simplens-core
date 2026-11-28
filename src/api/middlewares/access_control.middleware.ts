/**
 * Access Control Middleware
 *
 * Enforces role/API-key-type permissions on routes after auth_middleware
 * (or standalone with allowUnauthenticated for public routes that must reject API keys).
 */

import type { Request, Response, NextFunction } from 'express';
import type { AccessControlOptions } from '@src/types/types.js';

function extractApiKeyToken(req: Request): string | undefined {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        if (token.startsWith('sns_')) {
            return token;
        }
    }

    const xApiKeyHeader = req.headers['x-api-key'];
    if (typeof xApiKeyHeader === 'string' && xApiKeyHeader.trim().startsWith('sns_')) {
        return xApiKeyHeader.trim();
    }

    return undefined;
}

/**
 * Middleware factory that restricts route access by API key type.
 *
 * - Authenticated Admin JWT sessions (`req.user`) are always allowed.
 * - Authenticated API keys (`req.apiKey`) are allowed only if `req.apiKey.type`
 *   is included in `options.type`. Passing `type: []` blocks all API keys.
 * - When `options.allowUnauthenticated` is true, unauthenticated requests pass
 *   through unless an `sns_` API key is present in the request headers and
 *   `options.type` is empty.
 */
export const accessControl = (options: AccessControlOptions) => {
    const { type: allowedTypes, allowUnauthenticated = false } = options;

    return (req: Request, res: Response, next: NextFunction): void => {
        if (req.user) {
            next();
            return;
        }

        if (req.apiKey) {
            if (allowedTypes.length === 0) {
                res.status(403).json({
                    error: 'Forbidden: API keys cannot access this route.',
                });
                return;
            }

            const keyType = req.apiKey.type || 'notification';
            if (!allowedTypes.includes(keyType)) {
                res.status(403).json({
                    error: `Forbidden: API key of type '${keyType}' does not have permission. Requires: ${allowedTypes.join(', ')}.`,
                });
                return;
            }

            next();
            return;
        }

        if (allowUnauthenticated) {
            if (allowedTypes.length === 0 && extractApiKeyToken(req)) {
                res.status(403).json({
                    error: 'Forbidden: API keys cannot access this route.',
                });
                return;
            }
            next();
            return;
        }

        res.status(401).json({ message: 'Unauthorized' });
    };
};
