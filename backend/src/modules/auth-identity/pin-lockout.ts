import crypto from 'node:crypto';
import type pg from 'pg';
import type { UserRole } from '@clinic-fourteens/shared';
import { getEnv } from '../../config/env.js';
import { computeHmacSha256, verifyHmacSha256 } from '../../security/crypto.js';

export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MINUTES_LADDER = [5, 15, 30, 60] as const;
export const PIN_CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export function maskEmailForAudit(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  return `${local[0]}***@${domain}`;
}

export function computeRetryAfterSeconds(lockedUntil: string | Date | null | undefined): number {
  if (!lockedUntil) return 0;
  const ms = new Date(lockedUntil).getTime() - Date.now();
  return ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 0;
}

export function formatLockoutDuration(minutes: number): string {
  return minutes >= 60 ? '60 minutes' : `${minutes} minutes`;
}

export interface LockoutUserState {
  id: string;
  email: string;
  role: UserRole;
  failed_login_attempts: number;
  lockout_level: number;
  locked_until: string | Date | null;
}

export async function recordFailedLoginAttempt(
  client: pg.PoolClient,
  user: LockoutUserState,
  source: 'PASSWORD' | 'PIN_CHALLENGE',
): Promise<{ locked: boolean; retryAfterSeconds: number; lockedUntil: string | null; lockoutMinutes: number }> {
  const nextAttempts = user.failed_login_attempts + 1;

  if (nextAttempts < LOCKOUT_THRESHOLD) {
    await client.query(
      `UPDATE users
       SET failed_login_attempts = $2,
           pin_failed_attempts = CASE WHEN $3 = 'PIN_CHALLENGE' THEN pin_failed_attempts + 1 ELSE pin_failed_attempts END,
           last_failed_login_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [user.id, nextAttempts, source],
    );
    return { locked: false, retryAfterSeconds: 0, lockedUntil: null, lockoutMinutes: 0 };
  }

  const ladderIdx = Math.min(user.lockout_level, LOCKOUT_MINUTES_LADDER.length - 1);
  const lockoutMinutes = LOCKOUT_MINUTES_LADDER[ladderIdx]!;
  const nextLevel = Math.min(user.lockout_level + 1, LOCKOUT_MINUTES_LADDER.length);
  const lockedUntilDate = new Date(Date.now() + lockoutMinutes * 60 * 1000);
  const lockedUntilIso = lockedUntilDate.toISOString();

  await client.query(
    `UPDATE users
     SET failed_login_attempts = 0,
         lockout_level = $2,
         locked_until = $3::timestamptz,
         pin_failed_attempts = CASE WHEN $4 = 'PIN_CHALLENGE' THEN 0 ELSE pin_failed_attempts END,
         pin_locked_until = CASE WHEN $4 = 'PIN_CHALLENGE' THEN $3::timestamptz ELSE pin_locked_until END,
         last_failed_login_at = now(),
         updated_at = now()
     WHERE id = $1`,
    [user.id, nextLevel, lockedUntilIso, source],
  );

  // Atomic audit_logs entry inside same transaction; zero raw passwords/PINs/tokens
  await client.query(
    `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
     VALUES ($1, $2, $1, $3, 'DENIED', $4::jsonb)`,
    [
      user.id,
      user.role,
      source === 'PIN_CHALLENGE' ? 'AUTH_PIN_LOCKOUT' : 'AUTH_LOGIN_LOCKOUT',
      JSON.stringify({
        maskedEmail: maskEmailForAudit(user.email),
        failedAttempts: LOCKOUT_THRESHOLD,
        lockoutLevel: nextLevel,
        lockoutMinutes,
        source,
      }),
    ],
  );

  return {
    locked: true,
    retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilDate.getTime() - Date.now()) / 1000)),
    lockedUntil: lockedUntilIso,
    lockoutMinutes,
  };
}

export async function resetLoginLockout(
  client: Pick<pg.PoolClient, 'query'>,
  userId: string,
): Promise<void> {
  await client.query(
    `UPDATE users
     SET failed_login_attempts = 0,
         lockout_level = 0,
         locked_until = NULL,
         last_failed_login_at = NULL,
         pin_failed_attempts = 0,
         pin_locked_until = NULL,
         updated_at = now()
     WHERE id = $1`,
    [userId],
  );
}

export async function createPinLoginChallenge(
  client: Pick<pg.PoolClient, 'query'>,
  userId: string,
): Promise<{ token: string; expiresInSeconds: number }> {
  const env = getEnv();
  const nonce = crypto.randomBytes(24).toString('base64url');
  const nonceHmac = computeHmacSha256(`pin-nonce:${userId}:${nonce}`, env.HMAC_PEPPER_KEY);
  const expMs = Date.now() + PIN_CHALLENGE_TTL_MS;
  const expiresAtIso = new Date(expMs).toISOString();

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO pin_login_challenges (user_id, nonce_hmac, expires_at)
     VALUES ($1, $2, $3::timestamptz)
     RETURNING id`,
    [userId, nonceHmac, expiresAtIso],
  );
  const challengeId = inserted.rows[0]!.id;
  const payload = Buffer.from(
    JSON.stringify({ cid: challengeId, u: userId, n: nonce, e: expMs }),
    'utf8',
  ).toString('base64url');
  const sig = computeHmacSha256(`pin-chal:${payload}`, env.HMAC_PEPPER_KEY);
  return {
    token: `${payload}.${sig}`,
    expiresInSeconds: Math.floor(PIN_CHALLENGE_TTL_MS / 1000),
  };
}

export function verifyPinChallengeTokenSignature(
  token: string,
): { challengeId: string; userId: string; nonceHmac: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    if (!payload || !sig) return null;
    const env = getEnv();
    if (!verifyHmacSha256(`pin-chal:${payload}`, sig, env.HMAC_PEPPER_KEY)) return null;

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      cid?: string;
      u?: string;
      n?: string;
      e?: number;
    };
    if (
      typeof decoded.cid !== 'string' ||
      typeof decoded.u !== 'string' ||
      typeof decoded.n !== 'string' ||
      typeof decoded.e !== 'number' ||
      decoded.e <= Date.now()
    ) {
      return null;
    }

    const nonceHmac = computeHmacSha256(`pin-nonce:${decoded.u}:${decoded.n}`, env.HMAC_PEPPER_KEY);
    return { challengeId: decoded.cid, userId: decoded.u, nonceHmac };
  } catch {
    return null;
  }
}
