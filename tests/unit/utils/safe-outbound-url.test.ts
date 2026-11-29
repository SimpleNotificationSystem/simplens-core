import { describe, it, expect, vi, beforeEach } from 'vitest';
import dns from 'node:dns';
import {
    isBlockedIpAddress,
    isBlockedHostname,
    validateOutboundWebhookUrlSync,
    assertSafeOutboundUrl,
} from '@src/utils/safe-outbound-url.js';

describe('safe-outbound-url', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    describe('isBlockedIpAddress', () => {
        it.each([
            '127.0.0.1',
            '127.255.255.254',
            '10.0.0.1',
            '10.255.255.255',
            '172.16.0.1',
            '172.31.255.254',
            '192.168.1.1',
            '169.254.169.254',
            '100.64.0.1',
            '0.0.0.0',
            '224.0.0.1',
            '255.255.255.255',
            '::1',
            '::',
            'fd00::1',
            'fd00:ec2::254',
            'fe80::1',
            'ff02::1',
            '::ffff:127.0.0.1',
            '::ffff:169.254.169.254',
            '::ffff:10.0.0.1',
            '::ffff:0:127.0.0.1',
            '2002::1',
            '2001::1',
            '64:ff9b:1::1',
            'fec0::1',
        ])('blocks non-public IP %s', (ip) => {
            expect(isBlockedIpAddress(ip)).toBe(true);
        });

        it.each([
            '8.8.8.8',
            '1.1.1.1',
            '93.184.216.34',
            '172.15.255.255',
            '172.32.0.1',
            '2606:4700:4700::1111',
            '2001:4860:4860::8888',
        ])('allows public IP %s', (ip) => {
            expect(isBlockedIpAddress(ip)).toBe(false);
        });
    });

    describe('isBlockedHostname', () => {
        it.each([
            'localhost',
            'LOCALHOST',
            'sub.localhost',
            'service.local',
            'metadata.google.internal',
            '127.0.0.1',
            '[::1]',
        ])('blocks %s', (host) => {
            expect(isBlockedHostname(host)).toBe(true);
        });

        it('allows public hostnames', () => {
            expect(isBlockedHostname('example.com')).toBe(false);
            expect(isBlockedHostname('hooks.slack.com')).toBe(false);
        });
    });

    describe('validateOutboundWebhookUrlSync', () => {
        it.each([
            'ftp://example.com/file',
            'file:///etc/passwd',
            'gopher://127.0.0.1:6379/_INFO',
            'javascript:alert(1)',
            'https://user:pass@example.com/hook',
            'https://example.com/hook#fragment',
            'http://127.0.0.1:3999/webhook',
            'http://localhost:3000/webhook',
            'http://169.254.169.254/latest/meta-data',
            'http://[::1]:8080/hook',
            'http://[fd00:ec2::254]/latest/meta-data',
            '',
            `https://example.com/${'a'.repeat(2050)}`,
        ])('rejects invalid or unsafe URL: %s', (url) => {
            expect(validateOutboundWebhookUrlSync(url).valid).toBe(false);
        });

        it('accepts valid public http/https URLs', () => {
            expect(validateOutboundWebhookUrlSync('https://example.com/webhook').valid).toBe(true);
            expect(validateOutboundWebhookUrlSync('http://api.example.com:8080/hook?a=1').valid).toBe(true);
        });
    });

    describe('assertSafeOutboundUrl', () => {
        it('resolves public hostname and returns pinned IP', async () => {
            vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce([
                { address: '93.184.216.34', family: 4 },
            ] as never);

            const result = await assertSafeOutboundUrl('https://example.com/hook');
            expect(result.resolvedIp).toBe('93.184.216.34');
            expect(result.family).toBe(4);
        });

        it('rejects when DNS resolves to any private/loopback IP (including mixed records)', async () => {
            vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce([
                { address: '93.184.216.34', family: 4 },
                { address: '127.0.0.1', family: 4 },
            ] as never);

            await expect(assertSafeOutboundUrl('https://rebind.example.com/hook')).rejects.toThrow(
                /blocked IP/i
            );
        });

        it('rejects when DNS returns empty records', async () => {
            vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce([] as never);

            await expect(assertSafeOutboundUrl('https://missing.example.com/hook')).rejects.toThrow(
                /could not be resolved/i
            );
        });
    });
});
