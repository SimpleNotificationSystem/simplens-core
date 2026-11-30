import { describe, it, expect, afterEach } from 'vitest';
import http from 'http';
import { runHealthChecks, createHealthProbeServer } from '@src/utils/k8s-health-probe.js';

function httpGet(port: number, path: string): Promise<{ status: number; body: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${path}`, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                resolve({ status: res.statusCode || 0, body: JSON.parse(data) });
            });
        }).on('error', reject);
    });
}

describe('k8s-health-probe', () => {
    afterEach(() => {
        delete process.env.ENABLE_HEALTH_PROBE;
    });

    it('runHealthChecks evaluates passing, failing, and throwing checks', async () => {
        const res = await runHealthChecks([
            { name: 'ok', check: () => true },
            { name: 'fail', check: () => false },
            { name: 'throw', check: () => { throw new Error('boom'); } },
        ]);

        expect(res.ok).toBe(false);
        expect(res.results).toEqual({ ok: true, fail: false, throw: false });
    });

    it('createHealthProbeServer serves /healthz, /readyz, 404, handles ENABLE_HEALTH_PROBE=false and EADDRINUSE', async () => {
        process.env.ENABLE_HEALTH_PROBE = 'false';
        const disabled = createHealthProbeServer({ serviceName: 'disabled', port: 19901 });
        await disabled.start();
        await disabled.stop();
        delete process.env.ENABLE_HEALTH_PROBE;

        let ready = true;
        const probe = createHealthProbeServer({
            serviceName: 'test-svc',
            port: 19902,
            livenessChecks: [{ name: 'proc', check: () => true }],
            readinessChecks: [{ name: 'db', check: () => ready }],
        });

        await probe.start();

        const live = await httpGet(19902, '/healthz');
        expect(live.status).toBe(200);
        expect(live.body.status).toBe('healthy');

        const r1 = await httpGet(19902, '/readyz');
        expect(r1.status).toBe(200);
        expect(r1.body.status).toBe('ready');

        ready = false;
        const r2 = await httpGet(19902, '/readyz');
        expect(r2.status).toBe(503);
        expect(r2.body.status).toBe('not_ready');

        const notFound = await httpGet(19902, '/unknown');
        expect(notFound.status).toBe(404);

        // Starting another server on same port hits EADDRINUSE and resolves cleanly
        const duplicate = createHealthProbeServer({ serviceName: 'dup', port: 19902 });
        await expect(duplicate.start()).resolves.toBeUndefined();

        await probe.stop();
    });
});
