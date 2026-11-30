import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { accessControl } from '@src/api/middlewares/access_control.middleware.js';
import type { ApiKeyDoc, AdminJwtPayload } from '@src/types/types.js';

function createMockRequest(overrides: Partial<Request> = {}): Partial<Request> {
    return {
        headers: {},
        ...overrides,
    };
}

function createMockResponse(): Partial<Response> {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    };
}

const mockAdminUser: AdminJwtPayload = {
    sub: 'admin-1',
    username: 'admin',
    role: 'admin',
};

const mockNotificationKey = {
    key_id: 'key-notif-1',
    type: 'notification',
    status: 'active',
} as ApiKeyDoc;

const mockAdminKey = {
    key_id: 'key-admin-1',
    type: 'admin',
    status: 'active',
} as ApiKeyDoc;

describe('accessControl middleware', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('should allow Admin JWT (req.user) for any type configuration including empty array', () => {
        const policies: Array<Array<'admin' | 'notification'>> = [
            ['admin'],
            ['admin', 'notification'],
            [],
        ];

        for (const type of policies) {
            const middleware = accessControl({ type });
            const req = createMockRequest({ user: mockAdminUser }) as Request;
            const res = createMockResponse() as Response;
            const next = vi.fn() as NextFunction;

            middleware(req, res, next);

            expect(next).toHaveBeenCalledOnce();
            expect(res.status).not.toHaveBeenCalled();
        }
    });

    it('should allow admin API key when type includes admin', () => {
        const middleware = accessControl({ type: ['admin'] });
        const req = createMockRequest({ apiKey: mockAdminKey }) as Request;
        const res = createMockResponse() as Response;
        const next = vi.fn() as NextFunction;

        middleware(req, res, next);

        expect(next).toHaveBeenCalledOnce();
        expect(res.status).not.toHaveBeenCalled();
    });

    it('should allow both admin and notification API keys when type is [admin, notification]', () => {
        const middleware = accessControl({ type: ['admin', 'notification'] });

        for (const apiKey of [mockAdminKey, mockNotificationKey]) {
            const req = createMockRequest({ apiKey }) as Request;
            const res = createMockResponse() as Response;
            const next = vi.fn() as NextFunction;

            middleware(req, res, next);

            expect(next).toHaveBeenCalledOnce();
            expect(res.status).not.toHaveBeenCalled();
        }
    });

    it('should reject notification API key with 403 when type is [admin]', () => {
        const middleware = accessControl({ type: ['admin'] });
        const req = createMockRequest({ apiKey: mockNotificationKey }) as Request;
        const res = createMockResponse() as Response;
        const next = vi.fn() as NextFunction;

        middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({
            error: "Forbidden: API key of type 'notification' does not have permission. Requires: admin.",
        });
        expect(next).not.toHaveBeenCalled();
    });

    it('should reject all API keys with 403 when type is empty []', () => {
        const middleware = accessControl({ type: [] });

        for (const apiKey of [mockAdminKey, mockNotificationKey]) {
            const req = createMockRequest({ apiKey }) as Request;
            const res = createMockResponse() as Response;
            const next = vi.fn() as NextFunction;

            middleware(req, res, next);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({
                error: 'Forbidden: API keys cannot access this route.',
            });
            expect(next).not.toHaveBeenCalled();
        }
    });

    it('should return 401 when neither req.user nor req.apiKey is set and allowUnauthenticated is false', () => {
        const middleware = accessControl({ type: ['admin'] });
        const req = createMockRequest() as Request;
        const res = createMockResponse() as Response;
        const next = vi.fn() as NextFunction;

        middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.json).toHaveBeenCalledWith({ message: 'Unauthorized' });
        expect(next).not.toHaveBeenCalled();
    });

    describe('allowUnauthenticated with type: [] (e.g., auth routes)', () => {
        const middleware = accessControl({ type: [], allowUnauthenticated: true });

        it('should allow unauthenticated requests without API key headers', () => {
            const req = createMockRequest() as Request;
            const res = createMockResponse() as Response;
            const next = vi.fn() as NextFunction;

            middleware(req, res, next);

            expect(next).toHaveBeenCalledOnce();
            expect(res.status).not.toHaveBeenCalled();
        });

        it('should reject requests carrying Bearer sns_ API key in Authorization header with 403', () => {
            const req = createMockRequest({
                headers: { authorization: 'Bearer sns_live_secret123' },
            }) as Request;
            const res = createMockResponse() as Response;
            const next = vi.fn() as NextFunction;

            middleware(req, res, next);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({
                error: 'Forbidden: API keys cannot access this route.',
            });
            expect(next).not.toHaveBeenCalled();
        });

        it('should reject requests carrying x-api-key sns_ header with 403', () => {
            const req = createMockRequest({
                headers: { 'x-api-key': 'sns_live_secret123' },
            }) as Request;
            const res = createMockResponse() as Response;
            const next = vi.fn() as NextFunction;

            middleware(req, res, next);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({
                error: 'Forbidden: API keys cannot access this route.',
            });
            expect(next).not.toHaveBeenCalled();
        });
    });
});
