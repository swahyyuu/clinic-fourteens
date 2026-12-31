import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HostKind } from './host-guard.js';

export const SESSION_COOKIE_NAME = 'cf_session';
export const DOCTOR_SESSION_COOKIE_NAME = 'cf_doctor_session';
export const OPS_SESSION_COOKIE_NAME = 'cf_ops_session';
export const CSRF_COOKIE_NAME = 'cf_csrf';

export function getSessionCookieNameForHost(host: HostKind): string | null {
  if (host === 'shop') return SESSION_COOKIE_NAME;
  if (host === 'doctor') return DOCTOR_SESSION_COOKIE_NAME;
  if (host === 'ops') return OPS_SESSION_COOKIE_NAME;
  return null;
}

/**
 * Strictly host-only cookies: NO Domain attribute is ever emitted.
 */
export function buildSessionCookieOptions(isProductionHttps: boolean) {
  return {
    httpOnly: true,
    secure: isProductionHttps,
    sameSite: 'lax' as const,
    path: '/',
  };
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function setCsrfCookie(
  reply: FastifyReply,
  token: string,
  isProductionHttps: boolean,
): void {
  reply.setCookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    secure: isProductionHttps,
    sameSite: 'lax',
    path: '/',
  });
}

export function verifyCsrfDoubleSubmit(req: FastifyRequest): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers['x-csrf-token'];
  if (typeof cookieToken !== 'string' || typeof headerToken !== 'string') return false;

  const a = Buffer.from(cookieToken, 'utf8');
  const b = Buffer.from(headerToken, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
