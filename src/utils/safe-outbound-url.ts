import dns from 'node:dns';
import net from 'node:net';
import type {
    OutboundUrlSyncValidationResult,
    SafeOutboundUrlResult,
} from '@src/types/types.js';
import { env } from '@src/config/env.config.js';

const MAX_OUTBOUND_URL_LENGTH = 2048;

const BLOCKED_HOSTNAMES = new Set([
    'localhost',
    'localhost.localdomain',
    'ip6-localhost',
    'ip6-loopback',
    'metadata.google.internal',
    'metadata.goog',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
    '.localhost',
    '.local',
    '.internal',
];

function stripBrackets(hostname: string): string {
    if (hostname.startsWith('[') && hostname.endsWith(']')) {
        return hostname.slice(1, -1);
    }
    return hostname;
}

function parseIpv4ToInt(ip: string): number | null {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    let value = 0;
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return null;
        const octet = Number(part);
        if (octet < 0 || octet > 255) return null;
        value = (value << 8) | octet;
    }
    return value >>> 0;
}

function isBlockedIpv4(ip: string): boolean {
    const num = parseIpv4ToInt(ip);
    if (num === null) return true;

    const first = (num >>> 24) & 0xff;
    const second = (num >>> 16) & 0xff;
    const third = (num >>> 8) & 0xff;

    // 0.0.0.0/8 (unspecified / current network)
    if (first === 0) return true;
    // 10.0.0.0/8 (RFC1918)
    if (first === 10) return true;
    // 100.64.0.0/10 (CGNAT RFC6598)
    if (first === 100 && second >= 64 && second <= 127) return true;
    // 127.0.0.0/8 (loopback)
    if (first === 127) return true;
    // 169.254.0.0/16 (link-local & cloud metadata)
    if (first === 169 && second === 254) return true;
    // 172.16.0.0/12 (RFC1918)
    if (first === 172 && second >= 16 && second <= 31) return true;
    // 192.0.0.0/24 (IETF protocol assignments)
    if (first === 192 && second === 0 && third === 0) return true;
    // 192.0.2.0/24 (TEST-NET-1)
    if (first === 192 && second === 0 && third === 2) return true;
    // 192.168.0.0/16 (RFC1918)
    if (first === 192 && second === 168) return true;
    // 198.18.0.0/15 (benchmarking)
    if (first === 198 && (second === 18 || second === 19)) return true;
    // 198.51.100.0/24 (TEST-NET-2)
    if (first === 198 && second === 51 && third === 100) return true;
    // 203.0.113.0/24 (TEST-NET-3)
    if (first === 203 && second === 0 && third === 113) return true;
    // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved / broadcast)
    if (first >= 224) return true;

    return false;
}

function expandIpv6ToWords(ip: string): number[] | null {
    const zoneIndex = ip.indexOf('%');
    const clean = zoneIndex >= 0 ? ip.slice(0, zoneIndex) : ip;
    if (!clean) return null;

    // Handle trailing embedded IPv4 (e.g. ::ffff:127.0.0.1)
    let working = clean;
    const lastColon = clean.lastIndexOf(':');
    if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
        const ipv4Part = clean.slice(lastColon + 1);
        const ipv4Int = parseIpv4ToInt(ipv4Part);
        if (ipv4Int === null) return null;
        const hi = ((ipv4Int >>> 16) & 0xffff).toString(16);
        const lo = (ipv4Int & 0xffff).toString(16);
        working = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
    }

    const halves = working.split('::');
    if (halves.length > 2) return null;

    const leftParts = halves[0] ? halves[0].split(':') : [];
    const rightParts = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    const missing = 8 - (leftParts.length + rightParts.length);

    if (halves.length === 1 && missing !== 0) return null;
    if (halves.length === 2 && missing < 1) return null;

    const allParts = [
        ...leftParts,
        ...Array<string>(Math.max(0, missing)).fill('0'),
        ...rightParts,
    ];

    if (allParts.length !== 8) return null;

    const words: number[] = [];
    for (const part of allParts) {
        if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
        words.push(parseInt(part, 16));
    }
    return words;
}

function isBlockedIpv6(ip: string): boolean {
    const words = expandIpv6ToWords(ip);
    if (!words) return true;

    const isUnspecified = words.every((w) => w === 0);
    if (isUnspecified) return true;

    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true;

    // IPv4-mapped (::ffff:0:0/96), IPv4-compatible (::/96), or IPv4-translated (::ffff:0:0:0/96)
    const isIpv4Mapped =
        words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    const isIpv4Compatible = words.slice(0, 6).every((w) => w === 0);
    const isIpv4Translated =
        words.slice(0, 4).every((w) => w === 0) && words[4] === 0xffff && words[5] === 0;
    if (isIpv4Mapped || isIpv4Compatible || isIpv4Translated) {
        const ipv4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
        return isBlockedIpv4(ipv4);
    }

    // NAT64 well-known (64:ff9b::/96) & local-use (64:ff9b:1::/48)
    if (words[0] === 0x0064 && words[1] === 0xff9b) {
        if (words.slice(2, 6).every((w) => w === 0)) {
            const ipv4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
            return isBlockedIpv4(ipv4);
        }
        if (words[2] === 0x0001) return true;
    }

    // 6to4 (2002::/16) & Teredo (2001::/32) transition mechanisms
    if (words[0] === 0x2002) return true;
    if (words[0] === 0x2001 && words[1] === 0x0000) return true;

    // Discard-only (100::/64)
    if (words[0] === 0x0100 && words.slice(1, 4).every((w) => w === 0)) return true;

    // Documentation (2001:db8::/32)
    if (words[0] === 0x2001 && words[1] === 0x0db8) return true;

    // Unique local addresses (fc00::/7, includes fd00:ec2::254)
    if ((words[0] & 0xfe00) === 0xfc00) return true;

    // Link-local (fe80::/10) & deprecated site-local (fec0::/10)
    if ((words[0] & 0xffc0) === 0xfe80) return true;
    if ((words[0] & 0xffc0) === 0xfec0) return true;

    // Multicast (ff00::/8)
    if ((words[0] & 0xff00) === 0xff00) return true;

    return false;
}

/**
 * Returns true if the given IPv4 or IPv6 address is non-public (loopback, private,
 * link-local, metadata, multicast, CGNAT, documentation, or unspecified).
 */
export function isBlockedIpAddress(ip: string): boolean {
    const clean = stripBrackets(ip.trim());
    const version = net.isIP(clean);
    if (version === 4) return isBlockedIpv4(clean);
    if (version === 6) return isBlockedIpv6(clean);
    return true;
}

/**
 * Returns true if the hostname is a blocked local/metadata name or a blocked literal IP.
 */
export function isBlockedHostname(hostname: string): boolean {
    const normalized = stripBrackets(hostname.trim().toLowerCase()).replace(/\.+$/, '');
    if (!normalized) return true;

    if (BLOCKED_HOSTNAMES.has(normalized)) return true;
    if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => normalized.endsWith(suffix))) {
        return true;
    }

    if (net.isIP(normalized) !== 0) {
        return isBlockedIpAddress(normalized);
    }

    return false;
}

/**
 * Fast, synchronous validation for outbound webhook URLs.
 * Enforces http/https, rejects credentials/fragments, bounds length, and blocks
 * obvious local/private/metadata literal hosts without performing DNS I/O.
 */
export function validateOutboundWebhookUrlSync(rawUrl: string): OutboundUrlSyncValidationResult {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > MAX_OUTBOUND_URL_LENGTH) {
        return { valid: false, error: 'Webhook URL must be a non-empty string up to 2048 characters' };
    }

    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return { valid: false, error: 'Invalid webhook URL' };
    }

    if (env.NODE_ENV === "development") {
       return { valid: true, url: parsed };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, error: 'Webhook URL must use http or https protocol' };
    }

    if (parsed.username || parsed.password) {
        return { valid: false, error: 'Webhook URL must not contain embedded credentials' };
    }

    if (parsed.hash) {
        return { valid: false, error: 'Webhook URL must not contain a fragment' };
    }

    if (isBlockedHostname(parsed.hostname)) {
        return { valid: false, error: 'Webhook URL host is not allowed' };
    }

    return { valid: true, url: parsed };
}

/**
 * Full async SSRF guard for outbound webhook delivery.
 * Validates URL syntax, resolves DNS, rejects if any resolved address is non-public,
 * and returns the first validated IP for connection pinning.
 */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<SafeOutboundUrlResult> {
    const syncResult = validateOutboundWebhookUrlSync(rawUrl);
    if (!syncResult.valid) {
        throw new Error(syncResult.error);
    }

    const { url } = syncResult;
    const bareHost = stripBrackets(url.hostname);
    const literalFamily = net.isIP(bareHost);

    if (literalFamily === 4 || literalFamily === 6) {
        if (isBlockedIpAddress(bareHost)) {
            throw new Error('Webhook URL resolved to a blocked IP address');
        }
        return {
            url,
            hostname: bareHost,
            resolvedIp: bareHost,
            family: literalFamily,
        };
    }

    const records = await dns.promises.lookup(bareHost, { all: true, verbatim: true });
    if (!records || records.length === 0) {
        throw new Error('Webhook URL host could not be resolved');
    }

    for (const record of records) {
        if (isBlockedIpAddress(record.address)) {
            throw new Error(`Webhook URL host resolved to a blocked IP address (${record.address})`);
        }
    }

    const primary = records[0];
    return {
        url,
        hostname: bareHost,
        resolvedIp: primary.address,
        family: primary.family === 6 ? 6 : 4,
    };
}
