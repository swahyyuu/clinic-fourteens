import net from 'node:net';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '@clinic-fourteens/shared';
import { getEnv } from '../config/env.js';

export type HostKind = 'shop' | 'doctor' | 'ops' | 'unknown';

const RETIRED_OR_FORBIDDEN_PATHS = [
  '/admin',
  '/staff',
  '/cms',
  '/backoffice',
  '/store-dashboard',
  '/ops',
  '/api/admin',
];

const CUSTOMER_ONLY_AUTH_PATHS = [
  '/api/auth/register',
  '/api/auth/verify-email',
  '/api/auth/login/verify-pin',
  '/api/auth/forgot-pin',
  '/api/auth/reset-pin',
];

const PROBE_PATHS = new Set(['/healthz', '/readyz']);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function normalizeIp(rawIp: string | undefined): string {
  if (!rawIp) return '';
  const trimmed = rawIp.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

export function parseTrustedProxyCidrs(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function isIpInCidr(rawIp: string | undefined, cidr: string): boolean {
  const ip = normalizeIp(rawIp);
  if (!ip) return false;
  const [rawNet, prefixStr] = cidr.trim().split('/');
  const network = normalizeIp(rawNet);
  if (!network) return false;

  const ipVer = net.isIP(ip);
  const netVer = net.isIP(network);
  if (ipVer === 0 || ipVer !== netVer) return false;

  if (ipVer === 4) {
    const bits = prefixStr === undefined ? 32 : Number(prefixStr);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const ipInt = ipv4ToInt(ip);
    const netInt = ipv4ToInt(network);
    if (ipInt === null || netInt === null) return false;
    if (bits === 0) return true;
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return (ipInt & mask) === (netInt & mask);
  }

  // IPv6 exact match or /128 loopback support (plus minimal prefix support if needed)
  if (prefixStr === undefined || prefixStr === '128') {
    return ip.toLowerCase() === network.toLowerCase();
  }
  return ip.toLowerCase() === network.toLowerCase();
}

export function isTrustedProxyAddress(rawIp: string | undefined): boolean {
  const cidrs = parseTrustedProxyCidrs(getEnv().TRUSTED_PROXY_CIDRS);
  return cidrs.some((cidr) => isIpInCidr(rawIp, cidr));
}

export function buildTrustProxyFn(): (address: string, hop: number) => boolean {
  return (address: string) => isTrustedProxyAddress(address);
}

function stripPortAndLower(rawHost: string): string {
  const first = rawHost.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return '';
  if (first.startsWith('[')) {
    const end = first.indexOf(']');
    return end === -1 ? first : first.slice(0, end + 1);
  }
  const colonIdx = first.indexOf(':');
  return colonIdx === -1 ? first : first.slice(0, colonIdx);
}

export function getOriginForHost(kind: Exclude<HostKind, 'unknown'>): string {
  const env = getEnv();
  if (kind === 'doctor') return new URL(env.DOCTOR_ORIGIN).origin;
  if (kind === 'ops') return new URL(env.OPS_ORIGIN).origin;
  return new URL(env.SHOP_ORIGIN).origin;
}

export function getHostnameForHost(kind: Exclude<HostKind, 'unknown'>): string {
  return new URL(getOriginForHost(kind)).hostname.toLowerCase();
}

export function resolveRequestHostKind(req: FastifyRequest): HostKind {
  const env = getEnv();
  const socketIp = req.socket?.remoteAddress;
  const xfh = req.headers['x-forwarded-host'];

  // Trust X-Forwarded-Host ONLY from configured proxy CIDRs (e.g. Caddy's Docker hop)
  const effectiveRawHost =
    typeof xfh === 'string' && xfh.trim().length > 0 && isTrustedProxyAddress(socketIp)
      ? xfh
      : typeof req.headers.host === 'string'
        ? req.headers.host
        : '';

  const hostname = stripPortAndLower(effectiveRawHost);
  if (!hostname) return 'unknown';

  const shopHost = getHostnameForHost('shop');
  const doctorHost = getHostnameForHost('doctor');
  const opsHost = getHostnameForHost('ops');

  if (hostname === shopHost) return 'shop';
  if (hostname === doctorHost) return 'doctor';
  if (hostname === opsHost) return 'ops';

  // Local non-production direct loopback fallback for shop probes/dev tools
  if (env.NODE_ENV !== 'production' && (hostname === 'localhost' || hostname === '127.0.0.1')) {
    return 'shop';
  }

  return 'unknown';
}

export function isRoleAllowedOnHost(role: UserRole, host: HostKind): boolean {
  if (host === 'shop') return role === 'CUSTOMER' || role === 'DOCTOR';
  if (host === 'doctor') return role === 'DOCTOR';
  if (host === 'ops') {
    return role === 'BASIC_ADMIN' || role === 'ADMIN_MANAGER' || role === 'DEVELOPER';
  }
  return false;
}

export function isAllowedOriginForHost(originHeader: string, host: HostKind): boolean {
  if (host === 'unknown') return false;
  try {
    const env = getEnv();
    const expected = new URL(getOriginForHost(host));
    const incoming = new URL(originHeader);
    if (incoming.origin === expected.origin) return true;
    // Allow non-production localhost/127.0.0.1 shop loopback only when host is shop
    if (
      env.NODE_ENV !== 'production' &&
      host === 'shop' &&
      incoming.protocol === expected.protocol &&
      (incoming.hostname === 'localhost' || incoming.hostname === '127.0.0.1') &&
      (incoming.port === expected.port || incoming.port === '3000' || incoming.port === '')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function sendHostGuardNotFound(reply: FastifyReply) {
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('Cache-Control', 'no-store, private');
  reply.header('X-Content-Type-Options', 'nosniff');
  return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found' });
}

function startsWithSegment(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function createHostGuardHook() {
  return async function hostGuard(req: FastifyRequest, reply: FastifyReply) {
    const pathname = req.url.split('?')[0] ?? req.url;

    // Health and readiness probes bypass host restriction for Docker healthchecks
    if (PROBE_PATHS.has(pathname)) {
      return;
    }

    // Block retired admin/stealth prefixes on every host uniformly
    const hitsRetired =
      RETIRED_OR_FORBIDDEN_PATHS.some((p) => startsWithSegment(pathname, p)) ||
      pathname.startsWith('/cf-ops-') ||
      pathname.startsWith('/api/cf-ops-');
    if (hitsRetired) {
      return sendHostGuardNotFound(reply);
    }

    const hostKind = resolveRequestHostKind(req);
    if (hostKind === 'unknown') {
      return sendHostGuardNotFound(reply);
    }

    // Cross-host API isolation
    if (startsWithSegment(pathname, '/api/ops')) {
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('Cache-Control', 'no-store, private');
      if (hostKind !== 'ops') {
        return sendHostGuardNotFound(reply);
      }
    }

    if (startsWithSegment(pathname, '/api/doctor')) {
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('Cache-Control', 'no-store, private');
      if (hostKind !== 'doctor') {
        return sendHostGuardNotFound(reply);
      }
    }

    // Legacy storefront doctor workspace URLs return 404
    if (hostKind !== 'doctor' && startsWithSegment(pathname, '/doctor/workspace')) {
      return sendHostGuardNotFound(reply);
    }

    // Disable customer registration and 6-digit PIN endpoints on doctor.* and ops.*
    if (
      (hostKind === 'doctor' || hostKind === 'ops') &&
      CUSTOMER_ONLY_AUTH_PATHS.some((p) => startsWithSegment(pathname, p))
    ) {
      return sendHostGuardNotFound(reply);
    }
  };
}
