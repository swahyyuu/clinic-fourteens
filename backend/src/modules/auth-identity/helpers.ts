import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole, WalletProvider } from '@clinic-fourteens/shared';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import { computeHmacSha256, verifyHmacSha256 } from '../../security/crypto.js';
import {
  buildSessionCookieOptions,
  CSRF_COOKIE_NAME,
  generateCsrfToken,
  getSessionCookieNameForHost,
  setCsrfCookie,
  verifyCsrfDoubleSubmit,
} from '../../security/csrf-cookie.js';
import {
  getOriginForHost,
  isAllowedOriginForHost,
  isRoleAllowedOnHost,
  resolveRequestHostKind,
  type HostKind,
} from '../../security/host-guard.js';
import { hashPassword } from '../../security/password.js';
import { getWibClock } from '../public-seo/helpers.js';

export const STAFF_ROLES: readonly UserRole[] = ['BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER'];
export const CUSTOMER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const STAFF_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCKOUT_MS = 30 * 60 * 1000; // 30 minutes

let cachedDummyHash: Promise<string> | null = null;
export function getDummyPasswordHash(): Promise<string> {
  if (!cachedDummyHash) {
    cachedDummyHash = hashPassword('Timing-Equalizer-Dummy-2026');
  }
  return cachedDummyHash;
}

export function isStaffRole(role: UserRole): boolean {
  return STAFF_ROLES.includes(role);
}

/**
 * Enable Secure flag on HTTPS production origins. Local HTTP Docker tests stay functional
 * while HTTPS production deployments strictly enforce Secure session and CSRF cookies.
 */
export function useSecureCookies(host: HostKind = 'shop'): boolean {
  const env = getEnv();
  if (env.NODE_ENV !== 'production') return false;
  const origin = host === 'unknown' ? env.SHOP_ORIGIN : getOriginForHost(host);
  return origin.startsWith('https://');
}

export function setNoStoreHeaders(reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store, private');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Content-Type-Options', 'nosniff');
}

export function sendUniformNotFound(reply: FastifyReply) {
  setNoStoreHeaders(reply);
  return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found' });
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashOtpCode(code: string, email: string, purpose: string): string {
  const env = getEnv();
  return computeHmacSha256(`${purpose}:${email.toLowerCase()}:${code}`, env.HMAC_PEPPER_KEY);
}

export function verifyOtpCodeDigest(
  code: string,
  email: string,
  purpose: string,
  expectedHex: string,
): boolean {
  const env = getEnv();
  return verifyHmacSha256(`${purpose}:${email.toLowerCase()}:${code}`, expectedHex, env.HMAC_PEPPER_KEY);
}

export function hashSessionToken(rawToken: string): string {
  const env = getEnv();
  return computeHmacSha256(`session:${rawToken}`, env.HMAC_PEPPER_KEY);
}

export function hashClientIp(ip: string | undefined): string {
  const env = getEnv();
  return computeHmacSha256(`ip:${ip ?? 'unknown'}`, env.HMAC_PEPPER_KEY);
}

export function maskIpAddress(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const clean = ip.replace(/^::ffff:/, '');
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 2).join(':')}::*`;
  }
  return 'unknown';
}

export function summarizeUserAgent(uaHeader: string | undefined): string {
  const ua = (uaHeader ?? '').slice(0, 300);
  if (!ua) return 'Unknown device';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/ClinicTestBrowser/i.test(ua)) browser = 'Test Client';

  let os = 'Web';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iOS/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return `${browser} on ${os}`;
}

export function ensureCsrfCookie(req: FastifyRequest, reply: FastifyReply): string {
  const existing = req.cookies?.[CSRF_COOKIE_NAME];
  if (typeof existing === 'string' && existing.length >= 20) {
    return existing;
  }
  const token = generateCsrfToken();
  const host = resolveRequestHostKind(req);
  setCsrfCookie(reply, token, useSecureCookies(host));
  return token;
}

export function verifyRequestOriginAndCsrf(req: FastifyRequest): boolean {
  const host = resolveRequestHostKind(req);
  if (host === 'unknown') return false;
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.length > 0) {
    if (!isAllowedOriginForHost(originHeader, host)) return false;
  }
  return verifyCsrfDoubleSubmit(req);
}

export interface UserDbRow {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  dob: string | Date | null;
  avatar_media_key: string | null;
  role: UserRole;
  status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  pin_hash: string | null;
  pin_failed_attempts: number;
  pin_locked_until: string | Date | null;
  email_verified_at: string | Date | null;
}

export function toAvatarUrl(avatarMediaKey: string | null): string | null {
  if (!avatarMediaKey) return null;
  const filename = avatarMediaKey.split('/').pop();
  if (!filename || !/^[0-9a-f-]+\.webp$/.test(filename)) return null;
  return `/api/account/avatar/${filename}`;
}

export function formatDob(dob: string | Date | null): string | null {
  if (!dob) return null;
  if (typeof dob === 'string') return dob.slice(0, 10);
  return dob.toISOString().slice(0, 10);
}

export function serializeSafeUser(row: UserDbRow) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    dob: formatDob(row.dob),
    role: row.role,
    avatarUrl: toAvatarUrl(row.avatar_media_key),
    hasPin: Boolean(row.pin_hash),
    pinLockedUntil: row.pin_locked_until ? new Date(row.pin_locked_until).toISOString() : null,
    doctorBadge: row.role === 'DOCTOR',
  };
}

export interface AuthenticatedContext {
  sessionId: string;
  userId: string;
  role: UserRole;
  user: UserDbRow;
}

export async function createSessionForUser(params: {
  userId: string;
  role: UserRole;
  req: FastifyRequest;
  reply: FastifyReply;
}): Promise<{ sessionId: string; csrfToken: string }> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const ttlMs = isStaffRole(params.role) ? STAFF_IDLE_TTL_MS : CUSTOMER_SESSION_TTL_MS;
  const expiresAt = new Date(Date.now() + ttlMs);
  const deviceLabel = summarizeUserAgent(params.req.headers['user-agent']);
  const maskedIp = maskIpAddress(params.req.ip);

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO user_sessions (user_id, token_hash, device_label, masked_ip, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [params.userId, tokenHash, deviceLabel, maskedIp, expiresAt.toISOString()],
  );

  const host = resolveRequestHostKind(params.req);
  const cookieName = getSessionCookieNameForHost(host);
  if (!cookieName || !isRoleAllowedOnHost(params.role, host)) {
    throw new Error('HOST_ROLE_MISMATCH: Role is not permitted on this host');
  }

  const secure = useSecureCookies(host);
  const baseCookie = buildSessionCookieOptions(secure);
  params.reply.setCookie(cookieName, rawToken, {
    ...baseCookie,
    maxAge: Math.floor(ttlMs / 1000),
  });

  const csrfToken = generateCsrfToken();
  setCsrfCookie(params.reply, csrfToken, secure);

  return { sessionId: inserted.rows[0]!.id, csrfToken };
}

export function clearAuthCookies(reply: FastifyReply, req?: FastifyRequest): void {
  const host = req ? resolveRequestHostKind(req) : 'shop';
  const secure = useSecureCookies(host);
  const cookieName = getSessionCookieNameForHost(host);
  if (cookieName) {
    reply.clearCookie(cookieName, { path: '/', httpOnly: true, secure, sameSite: 'lax' });
  }
  reply.clearCookie(CSRF_COOKIE_NAME, { path: '/', httpOnly: false, secure, sameSite: 'lax' });
}

export async function loadSessionContext(req: FastifyRequest): Promise<AuthenticatedContext | null> {
  const host = resolveRequestHostKind(req);
  const cookieName = getSessionCookieNameForHost(host);
  if (!cookieName) return null;

  const rawToken = req.cookies?.[cookieName];
  if (typeof rawToken !== 'string' || rawToken.length < 20) return null;

  const tokenHash = hashSessionToken(rawToken);
  const res = await pool.query<
    UserDbRow & { session_id: string; session_expires_at: string | Date; revoked_at: string | Date | null }
  >(
    `SELECT
       s.id AS session_id,
       s.expires_at AS session_expires_at,
       s.revoked_at,
       u.id, u.email, u.full_name, u.phone, u.dob, u.avatar_media_key,
       u.role, u.status, u.pin_hash, u.pin_failed_attempts, u.pin_locked_until,
       u.email_verified_at
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );

  const row = res.rows[0];
  if (!row || row.revoked_at !== null || row.status !== 'ACTIVE') return null;

  // Enforce strict role-to-subdomain parity even if a cookie is manually replayed
  if (!isRoleAllowedOnHost(row.role, host)) return null;

  const nowMs = Date.now();
  if (new Date(row.session_expires_at).getTime() <= nowMs) return null;

  // Slide last_active_at and enforce 30-min idle expiry for staff roles
  if (isStaffRole(row.role)) {
    const newExpires = new Date(nowMs + STAFF_IDLE_TTL_MS).toISOString();
    await pool.query(
      `UPDATE user_sessions SET last_active_at = now(), expires_at = $2 WHERE id = $1`,
      [row.session_id, newExpires],
    );
  } else {
    await pool.query(`UPDATE user_sessions SET last_active_at = now() WHERE id = $1`, [
      row.session_id,
    ]);
  }

  return {
    sessionId: row.session_id,
    userId: row.id,
    role: row.role,
    user: row,
  };
}

export function formatWibTimestamp(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return getWibClock(date).timestampLabel;
}

// Stateless HMAC-signed wallet verification challenge (no schema migration required)
export function signWalletChallengeToken(params: {
  userId: string;
  provider: WalletProvider;
  normalizedPhone: string;
  code: string;
  ttlMs?: number;
}): string {
  const env = getEnv();
  const exp = Date.now() + (params.ttlMs ?? OTP_TTL_MS);
  const codeHmac = computeHmacSha256(
    `wallet-otp:${params.userId}:${params.provider}:${params.normalizedPhone}:${params.code}`,
    env.HMAC_PEPPER_KEY,
  );
  const payload = Buffer.from(
    JSON.stringify({ u: params.userId, p: params.provider, ph: params.normalizedPhone, h: codeHmac, e: exp }),
    'utf8',
  ).toString('base64url');
  const sig = computeHmacSha256(`wallet-chal:${payload}`, env.HMAC_PEPPER_KEY);
  return `${payload}.${sig}`;
}

export function verifyWalletChallengeToken(params: {
  token: string;
  userId: string;
  provider: WalletProvider;
  normalizedPhone: string;
  code: string;
}): boolean {
  try {
    const parts = params.token.split('.');
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    if (!payload || !sig) return false;
    const env = getEnv();
    if (!verifyHmacSha256(`wallet-chal:${payload}`, sig, env.HMAC_PEPPER_KEY)) return false;

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: string;
      p?: string;
      ph?: string;
      h?: string;
      e?: number;
    };
    if (
      decoded.u !== params.userId ||
      decoded.p !== params.provider ||
      decoded.ph !== params.normalizedPhone ||
      typeof decoded.e !== 'number' ||
      decoded.e <= Date.now() ||
      typeof decoded.h !== 'string'
    ) {
      return false;
    }

    return verifyHmacSha256(
      `wallet-otp:${params.userId}:${params.provider}:${params.normalizedPhone}:${params.code}`,
      decoded.h,
      env.HMAC_PEPPER_KEY,
    );
  } catch {
    return false;
  }
}
