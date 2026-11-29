import { describe, it, expect } from 'vitest';
import express from 'express';
import cors from 'cors';
import request from 'supertest';
import { createCorsDelegate } from '@src/api/utils/cors.utils.js';
import { parseCorsAllowedOrigins } from '@src/config/env.config.js';

function createTestApp(allowedOrigins: string[]) {
    const app = express();
    app.use(cors(createCorsDelegate(() => allowedOrigins)));
    app.get('/api/test', (_req, res) => {
        res.json({ ok: true });
    });
    return app;
}

describe('CORS configuration (SNS-04)', () => {
    describe('parseCorsAllowedOrigins', () => {
        it('returns empty array for undefined or empty string', () => {
            expect(parseCorsAllowedOrigins(undefined)).toEqual([]);
            expect(parseCorsAllowedOrigins('')).toEqual([]);
            expect(parseCorsAllowedOrigins('   ')).toEqual([]);
        });

        it('trims whitespace, strips trailing slashes, and drops wildcards', () => {
            expect(
                parseCorsAllowedOrigins(' http://localhost:3002/ , *, https://app.example.com/// , ')
            ).toEqual(['http://localhost:3002', 'https://app.example.com']);
        });
    });

    describe('default-deny when allowlist is empty', () => {
        const app = createTestApp([]);

        it('does not emit CORS headers for cross-origin GET requests', async () => {
            const res = await request(app)
                .get('/api/test')
                .set('Origin', 'https://evil.example');

            expect(res.status).toBe(200);
            expect(res.headers['access-control-allow-origin']).toBeUndefined();
            expect(res.headers['access-control-allow-credentials']).toBeUndefined();
        });

        it('does not emit CORS headers for cross-origin OPTIONS preflight', async () => {
            const res = await request(app)
                .options('/api/test')
                .set('Origin', 'https://evil.example')
                .set('Access-Control-Request-Method', 'DELETE');

            expect(res.headers['access-control-allow-origin']).toBeUndefined();
            expect(res.headers['access-control-allow-credentials']).toBeUndefined();
        });

        it('allows non-browser requests with no Origin header', async () => {
            const res = await request(app).get('/api/test');

            expect(res.status).toBe(200);
            expect(res.body).toEqual({ ok: true });
            expect(res.headers['access-control-allow-origin']).toBeUndefined();
        });
    });

    describe('explicit allowlist', () => {
        const app = createTestApp(['http://localhost:3002', 'https://admin.example.com/']);

        it('emits CORS and credentials headers for allowlisted Origin on GET and OPTIONS', async () => {
            const getRes = await request(app)
                .get('/api/test')
                .set('Origin', 'http://localhost:3002');

            expect(getRes.status).toBe(200);
            expect(getRes.headers['access-control-allow-origin']).toBe('http://localhost:3002');
            expect(getRes.headers['access-control-allow-credentials']).toBe('true');

            const preflightRes = await request(app)
                .options('/api/test')
                .set('Origin', 'https://admin.example.com')
                .set('Access-Control-Request-Method', 'POST');

            expect(preflightRes.status).toBe(204);
            expect(preflightRes.headers['access-control-allow-origin']).toBe('https://admin.example.com');
            expect(preflightRes.headers['access-control-allow-credentials']).toBe('true');
        });

        it('does not emit CORS headers for non-allowlisted Origin', async () => {
            const res = await request(app)
                .get('/api/test')
                .set('Origin', 'https://evil.example');

            expect(res.status).toBe(200);
            expect(res.headers['access-control-allow-origin']).toBeUndefined();
            expect(res.headers['access-control-allow-credentials']).toBeUndefined();
        });
    });
});
