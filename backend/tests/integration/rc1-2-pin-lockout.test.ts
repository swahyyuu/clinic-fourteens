import crypto from 'node:crypto';
import dotenv from 'dotenv';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

const MAILPIT_API_URL = (process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8125').replace(/\/+$/, '');

if (!process.env.RX_SIGNING_PRIVATE_KEY_V1 || !process.env.RX_SIGNING_PUBLIC_KEY_V1) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.RX_SIGNING_PRIVATE_KEY_V1 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RX_SIGNING_PUBLIC_KEY_V1 = publicKey.export({ type: 'spki', format: 'pem' }).toString();
}
process.env.SHOP_ORIGIN = 'http://shop.localhost';
process.env.DOCTOR_ORIGIN = 'http://doctor.localhost';
process.env.OPS_ORIGIN = 'http://ops.localhost';
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  process.env.SESSION_SECRET = crypto.randomBytes(32).toString('base64');
}
if (!process.env.AEAD_MASTER_KEY_V1 || process.env.AEAD_MASTER_KEY_V1.length < 32) {
  process.env.AEAD_MASTER_KEY_V1 = crypto.randomBytes(32).toString('base64');
}
if (!process.env.HMAC_PEPPER_KEY || process.env.HMAC_PEPPER_KEY.length < 32) {
  process.env.HMAC_PEPPER_KEY = crypto.randomBytes(32).toString('base64');
}
process.env.EMAIL_ADAPTER = 'mailpit';
process.env.SMTP_HOST = process.env.TEST_SMTP_HOST ?? '127.0.0.1';
process.env.SMTP_PORT = process.env.TEST_SMTP_PORT ?? '1125';

function extractCookies(setCookieHeader: string | string[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!setCookieHeader) return map;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of list) {
    const first = raw.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0) map.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
  return map;
}

function cookieHeader(map: Map<string, string>): string {
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function mergeCookies(target: Map<string, string>, incoming: string | string[] | undefined): void {
  for (const [k, v] of extractCookies(incoming)) {
    if (!v) target.delete(k);
    else target.set(k, v);
  }
}

async function fetchLatestOtpFromMailpit(recipient: string, minTimeMs: number): Promise<string> {
  for (let attempt = 0; attempt < 15; attempt++) {
    const searchRes = await fetch(
      `${MAILPIT_API_URL}/api/v1/search?query=${encodeURIComponent(`to:${recipient}`)}`,
    );
    if (searchRes.ok) {
      const data = (await searchRes.json()) as {
        messages?: Array<{ ID: string; Created: string }>;
      };
      const sorted = (data.messages ?? [])
        .filter((m) => new Date(m.Created).getTime() >= minTimeMs - 2000)
        .sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime());
      if (sorted[0]) {
        const msgRes = await fetch(`${MAILPIT_API_URL}/api/v1/message/${sorted[0].ID}`);
        if (msgRes.ok) {
          const msg = (await msgRes.json()) as { Text?: string; Snippet?: string };
          const match = (msg.Text ?? msg.Snippet ?? '').match(/\b([0-9]{6})\b/);
          if (match?.[1]) return match[1];
        }
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for OTP email to ${recipient}`);
}

describe('Wave rc1-2 — 2-step customer PIN challenge & progressive login lockout', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const runId = crypto.randomUUID().slice(0, 8);
  const createdEmails: string[] = [];
  const createdUserIds: string[] = [];

  async function initCsrf(host = 'shop.localhost') {
    const res = await app.inject({ method: 'GET', url: '/api/auth/csrf', headers: { host } });
    const cookies = extractCookies(res.headers['set-cookie']);
    const csrfToken = cookies.get('cf_csrf') ?? (res.json() as { csrfToken: string }).csrfToken;
    return { cookies, csrfToken };
  }

  async function createActiveUser(prefix: string, role: 'CUSTOMER' | 'DOCTOR' | 'ADMIN_MANAGER', password: string) {
    const email = `${prefix}-${runId}@clinicfourteens.test`;
    createdEmails.push(email);
    const { hashPassword } = await import('../../src/security/password.js');
    const pwHash = await hashPassword(password);
    const res = await adminDb.query<{ id: string }>(
      `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
       VALUES ($1, $2, '081200009999', $3::user_role_enum, 'ACTIVE', $4, now())
       RETURNING id`,
      [email, `Test ${prefix}`, role, pwHash],
    );
    const userId = res.rows[0]!.id;
    createdUserIds.push(userId);
    return { email, userId, password };
  }

  async function loginWithIp(email: string, password: string, ip: string, host = 'shop.localhost') {
    const { cookies, csrfToken } = await initCsrf(host);
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: ip,
      headers: { host, cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: { email, password },
    });
    mergeCookies(cookies, res.headers['set-cookie']);
    return { res, cookies, csrfToken: cookies.get('cf_csrf') ?? csrfToken };
  }

  beforeAll(async () => {
    const adminUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!adminUrl) throw new Error('DATABASE_ADMIN_URL or DATABASE_URL must be set');
    adminDb = new Client({ connectionString: adminUrl });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await adminDb.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
    }
    if (createdEmails.length > 0) {
      await adminDb.query(`DELETE FROM email_outbox WHERE to_email = ANY($1::text[])`, [createdEmails]);
      await adminDb.query(`DELETE FROM email_otps WHERE email = ANY($1::text[])`, [createdEmails]);
      await adminDb.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [createdEmails]);
    }
    await app.close();
    await adminDb.end();
  });

  it('enforces 2-step PIN challenge for PIN-enabled customers (zero session cookie before PIN, single-use, expiry, OTP recovery) and exempts Doctor/Admin', async () => {
    const customer = await createActiveUser('pin2step', 'CUSTOMER', 'StrongPass#2026');
    const doctor = await createActiveUser('doc-nopin', 'DOCTOR', 'StrongPass#2026');
    const admin = await createActiveUser('adm-nopin', 'ADMIN_MANAGER', 'StrongPass#2026');

    // PIN-disabled customer gets session directly
    const direct = await loginWithIp(customer.email, customer.password, '10.1.0.1');
    expect(direct.res.statusCode).toBe(200);
    expect(direct.cookies.get('cf_session')).toBeTruthy();
    expect(direct.res.json().requiresPin).toBeFalsy();

    // Enable 6-digit PIN
    const pinRes = await app.inject({
      method: 'POST',
      url: '/api/account/pin',
      headers: { cookie: cookieHeader(direct.cookies), 'x-csrf-token': direct.csrfToken },
      payload: { currentPassword: customer.password, pin: '482910' },
    });
    expect(pinRes.statusCode).toBe(200);

    // Doctor/Admin bypass customer PIN even if a pin_hash exists
    const { hashPin } = await import('../../src/security/password.js');
    const dummyPinHash = await hashPin('123456');
    await adminDb.query(`UPDATE users SET pin_hash = $2 WHERE id = ANY($1::uuid[])`, [
      [doctor.userId, admin.userId],
      dummyPinHash,
    ]);
    const docLogin = await loginWithIp(doctor.email, doctor.password, '10.1.0.2', 'doctor.localhost');
    expect(docLogin.res.statusCode).toBe(200);
    expect(docLogin.cookies.get('cf_doctor_session')).toBeTruthy();
    expect(docLogin.res.json().requiresPin).toBeFalsy();

    const admLogin = await loginWithIp(admin.email, admin.password, '10.1.0.3', 'ops.localhost');
    expect(admLogin.res.statusCode).toBe(200);
    expect(admLogin.cookies.get('cf_ops_session')).toBeTruthy();
    expect(admLogin.res.json().requiresPin).toBeFalsy();

    // Passwordless standalone /api/auth/login-pin route must no longer exist
    const csrfOnly = await initCsrf();
    const removedRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login-pin',
      headers: { cookie: cookieHeader(csrfOnly.cookies), 'x-csrf-token': csrfOnly.csrfToken },
      payload: { email: customer.email, pin: '482910' },
    });
    expect(removedRes.statusCode).toBe(404);

    // PIN-enabled customer password step returns pinChallengeToken and ZERO cf_session cookie
    const step1 = await loginWithIp(customer.email, customer.password, '10.1.0.4');
    expect(step1.res.statusCode).toBe(200);
    const step1Body = step1.res.json() as { requiresPin?: boolean; pinChallengeToken?: string; expiresInSeconds?: number };
    expect(step1Body.requiresPin).toBe(true);
    expect(step1Body.pinChallengeToken).toBeTruthy();
    expect(step1Body.expiresInSeconds).toBe(300);
    expect(step1.cookies.get('cf_session')).toBeFalsy();

    // /api/auth/me must fail 401 before PIN step
    const meBeforePin = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieHeader(step1.cookies) },
    });
    expect(meBeforePin.statusCode).toBe(401);

    // Expired challenge token fails 401
    await adminDb.query(
      `UPDATE pin_login_challenges SET expires_at = now() - INTERVAL '1 minute' WHERE user_id = $1`,
      [customer.userId],
    );
    const expiredRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login/verify-pin',
      remoteAddress: '10.1.0.5',
      headers: { cookie: cookieHeader(step1.cookies), 'x-csrf-token': step1.csrfToken },
      payload: { pinChallengeToken: step1Body.pinChallengeToken, pin: '482910' },
    });
    expect(expiredRes.statusCode).toBe(401);

    // Issue fresh challenge, test valid PIN -> session issued, replay -> 401
    const step1Fresh = await loginWithIp(customer.email, customer.password, '10.1.0.6');
    const freshToken = (step1Fresh.res.json() as { pinChallengeToken: string }).pinChallengeToken;
    const verifyOk = await app.inject({
      method: 'POST',
      url: '/api/auth/login/verify-pin',
      remoteAddress: '10.1.0.7',
      headers: { cookie: cookieHeader(step1Fresh.cookies), 'x-csrf-token': step1Fresh.csrfToken },
      payload: { pinChallengeToken: freshToken, pin: '482910' },
    });
    expect(verifyOk.statusCode).toBe(200);
    const verifiedCookies = extractCookies(verifyOk.headers['set-cookie']);
    expect(verifiedCookies.get('cf_session')).toBeTruthy();

    // Replay same challenge token -> 401
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login/verify-pin',
      remoteAddress: '10.1.0.8',
      headers: { cookie: cookieHeader(step1Fresh.cookies), 'x-csrf-token': step1Fresh.csrfToken },
      payload: { pinChallengeToken: freshToken, pin: '482910' },
    });
    expect(replayRes.statusCode).toBe(401);

    // Wrong PIN attempts increment progressive lockout -> 429 + Retry-After
    const step1Wrong = await loginWithIp(customer.email, customer.password, '10.1.0.9');
    const wrongChal = (step1Wrong.res.json() as { pinChallengeToken: string }).pinChallengeToken;
    let lastStatus = 0;
    let lastRetryAfter = '';
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/auth/login/verify-pin',
        remoteAddress: `10.1.1.${i + 1}`,
        headers: { cookie: cookieHeader(step1Wrong.cookies), 'x-csrf-token': step1Wrong.csrfToken },
        payload: { pinChallengeToken: wrongChal, pin: '000000' },
      });
      lastStatus = r.statusCode;
      lastRetryAfter = String(r.headers['retry-after'] ?? '');
    }
    expect(lastStatus).toBe(429);
    expect(Number(lastRetryAfter)).toBeGreaterThan(200);

    // Forgot PIN -> Reset via Email OTP unlocks account and sets new PIN
    const sentAt = Date.now();
    const fpCsrf = await initCsrf();
    const forgotPinRes = await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-pin',
      headers: { cookie: cookieHeader(fpCsrf.cookies), 'x-csrf-token': fpCsrf.csrfToken },
      payload: { email: customer.email },
    });
    expect(forgotPinRes.statusCode).toBe(200);
    const otp = await fetchLatestOtpFromMailpit(customer.email, sentAt);
    const resetPinRes = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-pin',
      headers: { cookie: cookieHeader(fpCsrf.cookies), 'x-csrf-token': fpCsrf.csrfToken },
      payload: { email: customer.email, code: otp, newPin: '739154' },
    });
    expect(resetPinRes.statusCode).toBe(200);

    // Unlocked immediately; old PIN fails, new PIN succeeds
    const afterReset = await loginWithIp(customer.email, customer.password, '10.1.2.1');
    expect(afterReset.res.statusCode).toBe(200);
    const newChal = (afterReset.res.json() as { pinChallengeToken: string }).pinChallengeToken;
    const oldPinTry = await app.inject({
      method: 'POST',
      url: '/api/auth/login/verify-pin',
      remoteAddress: '10.1.2.2',
      headers: { cookie: cookieHeader(afterReset.cookies), 'x-csrf-token': afterReset.csrfToken },
      payload: { pinChallengeToken: newChal, pin: '482910' },
    });
    expect(oldPinTry.statusCode).toBe(401);
    const newPinTry = await app.inject({
      method: 'POST',
      url: '/api/auth/login/verify-pin',
      remoteAddress: '10.1.2.3',
      headers: { cookie: cookieHeader(afterReset.cookies), 'x-csrf-token': afterReset.csrfToken },
      payload: { pinChallengeToken: newChal, pin: '739154' },
    });
    expect(newPinTry.statusCode).toBe(200);
  });

  it('applies progressive lockout ladder (5m -> 15m -> 30m -> 60m) with audit_logs across Customer, Doctor, and Admin, and keeps wrong admin prefix 404', async () => {
    const cust = await createActiveUser('lock-cust', 'CUSTOMER', 'LockPass#2026');
    const doc = await createActiveUser('lock-doc', 'DOCTOR', 'LockPass#2026');
    const adm = await createActiveUser('lock-adm', 'ADMIN_MANAGER', 'LockPass#2026');

    const expectedMinutes = [5, 15, 30, 60];
    let ipCounter = 10;

    for (let level = 0; level < expectedMinutes.length; level++) {
      let lastRes;
      for (let attempt = 0; attempt < 5; attempt++) {
        ipCounter += 1;
        lastRes = (await loginWithIp(cust.email, 'WrongPass#999', `10.2.0.${ipCounter}`)).res;
      }
      expect(lastRes!.statusCode).toBe(429);
      const retryAfter = Number(lastRes!.headers['retry-after']);
      const targetSec = expectedMinutes[level]! * 60;
      expect(retryAfter).toBeGreaterThan(targetSec - 15);
      expect(retryAfter).toBeLessThanOrEqual(targetSec);

      // Even the RIGHT password is rejected while locked
      ipCounter += 1;
      const rightWhileLocked = (await loginWithIp(cust.email, cust.password, `10.2.0.${ipCounter}`)).res;
      expect(rightWhileLocked.statusCode).toBe(429);

      // Expire timeout in DB to advance to the next failure batch
      await adminDb.query(
        `UPDATE users SET locked_until = now() - INTERVAL '1 second' WHERE id = $1`,
        [cust.userId],
      );
    }

    // Successful login after expiry resets lockout state to 0
    ipCounter += 1;
    const recovered = (await loginWithIp(cust.email, cust.password, `10.2.0.${ipCounter}`)).res;
    expect(recovered.statusCode).toBe(200);
    const resetRow = await adminDb.query<{ failed_login_attempts: number; lockout_level: number; locked_until: Date | null }>(
      `SELECT failed_login_attempts, lockout_level, locked_until FROM users WHERE id = $1`,
      [cust.userId],
    );
    expect(resetRow.rows[0]?.failed_login_attempts).toBe(0);
    expect(resetRow.rows[0]?.lockout_level).toBe(0);
    expect(resetRow.rows[0]?.locked_until).toBeNull();

    // Doctor and Admin also trigger 429 lockout and write audit_logs
    for (const target of [doc, adm]) {
      let lastRes;
      for (let i = 0; i < 5; i++) {
        ipCounter += 1;
        lastRes = (await loginWithIp(target.email, 'WrongPass#999', `10.2.1.${ipCounter}`)).res;
      }
      expect(lastRes!.statusCode).toBe(429);
      expect(Number(lastRes!.headers['retry-after'])).toBeGreaterThan(280);
    }

    // Verify audit_logs entries exist without leaking raw passwords or tokens
    const auditRes = await adminDb.query<{ actor_id: string; actor_role: string; action: string; status: string; metadata: Record<string, unknown> }>(
      `SELECT actor_id, actor_role, action, status, metadata
       FROM audit_logs
       WHERE actor_id = ANY($1::uuid[]) AND action = 'AUTH_LOGIN_LOCKOUT'`,
      [[cust.userId, doc.userId, adm.userId]],
    );
    expect(auditRes.rows.length).toBeGreaterThanOrEqual(6);
    const serialized = JSON.stringify(auditRes.rows);
    expect(serialized).not.toContain('LockPass#2026');
    expect(serialized).not.toContain('WrongPass#999');

    // Wrong admin prefix keeps uniform 404 parity
    const wrongPrefix = await app.inject({ method: 'GET', url: '/api/wrong-admin-prefix-999/session' });
    expect(wrongPrefix.statusCode).toBe(404);
    expect(wrongPrefix.json()).toEqual({ error: 'NOT_FOUND', message: 'Resource not found' });
  });
});
