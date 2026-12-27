import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '@clinic-fourteens/shared';

export const SESSION_COOKIE_NAME = 'cf_session';
export const CSRF_COOKIE_NAME = 'cf_csrf';

export function buildSessionCookieOptions(role: UserRole, isProduction: boolean) {
  const isStaff = role === 'BASIC_ADMIN' || role === 'ADMIN_MANAGER' || role === 'DEVELOPER';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isStaff ? ('strict' as const) : ('lax' as const),
    path: '/',
  };
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function setCsrfCookie(reply: FastifyReply, token: string, isProduction: boolean): void {
  reply.setCookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    secure: isProduction,
    sameSite: 'strict',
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
