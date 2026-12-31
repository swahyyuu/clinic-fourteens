import dotenv from 'dotenv';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptAead } from '../../src/security/crypto.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

const MAILPIT_API_URL = (process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8125').replace(/\/+$/, '');
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

// Configure env before building Fastify server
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
    if (eq > 0) {
      map.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
    }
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
          const text = msg.Text ?? msg.Snippet ?? '';
          const match = text.match(/\b([0-9]{6})\b/);
          if (match?.[1]) return match[1];
        }
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for OTP email to ${recipient} in Mailpit`);
}

function buildMultipartUpload(params: {
  boundary: string;
  fieldName: string;
  filename: string;
  contentType: string;
  data: Buffer;
}): Buffer {
  const { boundary, fieldName, filename, contentType, data } = params;
  const header = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
    'utf8',
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return Buffer.concat([header, data, footer]);
}

describe('auth-identity API integration', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let testMediaDir: string;
  const runId = crypto.randomUUID().slice(0, 8);
  const createdEmails: string[] = [];

  async function initCsrf(host = 'shop.localhost') {
    const res = await app.inject({ method: 'GET', url: '/api/auth/csrf', headers: { host } });
    expect(res.statusCode).toBe(200);
    const cookies = extractCookies(res.headers['set-cookie']);
    const token = cookies.get('cf_csrf') ?? (res.json() as { csrfToken: string }).csrfToken;
    expect(token).toBeTruthy();
    return { cookies, csrfToken: token };
  }

  async function loginAs(
    email: string,
    password: string,
    userAgent = 'ClinicTestBrowser/1.0',
    remoteAddress?: string,
    host = 'shop.localhost',
  ) {
    const { cookies, csrfToken } = await initCsrf(host);
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress,
      headers: {
        host,
        cookie: cookieHeader(cookies),
        'x-csrf-token': csrfToken,
        'user-agent': userAgent,
      },
      payload: { email, password },
    });
    mergeCookies(cookies, res.headers['set-cookie']);
    const activeCsrf = cookies.get('cf_csrf') ?? csrfToken;
    return { res, cookies, csrfToken: activeCsrf };
  }

  async function registerAndVerifyCustomer(prefix: string) {
    const email = `${prefix}-${runId}@clinicfourteens.test`;
    createdEmails.push(email);
    const { cookies, csrfToken } = await initCsrf();
    const sentAt = Date.now();
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: {
        fullName: 'Integration Patient',
        email,
        phone: '+6281234567890',
        password: 'StrongPassword#2026',
        consentAccepted: true,
        adultOrGuardianConfirmed: true,
      },
    });
    expect(regRes.statusCode).toBe(201);
    expect(BANNED_COPY_RE.test(regRes.body)).toBe(false);

    const code = await fetchLatestOtpFromMailpit(email, sentAt);
    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-email',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: { email, code },
    });
    expect(verifyRes.statusCode).toBe(200);
    mergeCookies(cookies, verifyRes.headers['set-cookie']);
    const activeCsrf = cookies.get('cf_csrf') ?? csrfToken;
    return { email, cookies, csrfToken: activeCsrf, userId: verifyRes.json().user.id as string };
  }

  beforeAll(async () => {
    testMediaDir = path.resolve(process.cwd(), `../tmp/test-media-auth-${runId}`);
    await fs.mkdir(testMediaDir, { recursive: true });
    process.env.MEDIA_LOCAL_DIR = testMediaDir;

    const adminUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!adminUrl) throw new Error('DATABASE_ADMIN_URL or DATABASE_URL must be set');
    adminDb = new Client({ connectionString: adminUrl });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();
  });

  afterAll(async () => {
    if (createdEmails.length > 0) {
      await adminDb.query(
        `DELETE FROM audit_logs WHERE actor_id IN (SELECT id FROM users WHERE email = ANY($1::text[]))`,
        [createdEmails],
      );
      await adminDb.query(`DELETE FROM email_outbox WHERE to_email = ANY($1::text[])`, [createdEmails]);
      await adminDb.query(`DELETE FROM email_otps WHERE email = ANY($1::text[])`, [createdEmails]);
      await adminDb.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [createdEmails]);
    }
    await app.close();
    await adminDb.end();
    await fs.rm(testMediaDir, { recursive: true, force: true });
  });

  it('registers with UU PDP consent, delivers Mailpit OTP, enforces 60s resend cooldown, and invalidates OTP after 5 failures', async () => {
    const email = `otp-lock-${runId}@clinicfourteens.test`;
    createdEmails.push(email);
    const { cookies, csrfToken } = await initCsrf();
    const sentAt = Date.now();

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: {
        fullName: 'OTP Test Patient',
        email,
        phone: '081234567891',
        password: 'ValidPassword#2026',
        consentAccepted: true,
        adultOrGuardianConfirmed: true,
      },
    });
    expect(regRes.statusCode).toBe(201);

    const consentRow = await adminDb.query<{ consent_type: string; policy_version: string }>(
      `SELECT uc.consent_type, uc.policy_version
       FROM user_consents uc
       JOIN users u ON u.id = uc.user_id
       WHERE u.email = $1`,
      [email],
    );
    expect(consentRow.rows.length).toBeGreaterThanOrEqual(1);
    expect(consentRow.rows[0]?.consent_type).toBe('REGISTER_PRIVACY');

    // Password stored as Argon2id hash
    const userRow = await adminDb.query<{ password_hash: string; status: string }>(
      `SELECT password_hash, status FROM users WHERE email = $1`,
      [email],
    );
    expect(userRow.rows[0]?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(userRow.rows[0]?.status).toBe('PENDING_VERIFICATION');

    // Real Mailpit email OTP delivered and queued in email_outbox as SENT
    const realCode = await fetchLatestOtpFromMailpit(email, sentAt);
    expect(realCode).toMatch(/^[0-9]{6}$/);
    const outboxRow = await adminDb.query<{ status: string }>(
      `SELECT status FROM email_outbox WHERE to_email = $1 ORDER BY created_at DESC LIMIT 1`,
      [email],
    );
    expect(outboxRow.rows[0]?.status).toBe('SENT');

    // Resend within 60s returns uniform 200 without creating a new OTP
    const resendRes = await app.inject({
      method: 'POST',
      url: '/api/auth/resend-otp',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: { email, purpose: 'REGISTER_VERIFY' },
    });
    expect(resendRes.statusCode).toBe(200);
    const otpCount = await adminDb.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM email_otps WHERE email = $1`,
      [email],
    );
    expect(Number(otpCount.rows[0]?.count)).toBe(1);

    // 5 consecutive invalid OTP attempts invalidate the OTP immediately
    const wrongCode = realCode === '000000' ? '999999' : '000000';
    for (let i = 0; i < 5; i++) {
      const failRes = await app.inject({
        method: 'POST',
        url: '/api/auth/verify-email',
        headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
        payload: { email, code: wrongCode },
      });
      expect(failRes.statusCode).toBe(422);
    }

    // Even the previously valid code must now fail because OTP was invalidated on attempt 5
    const afterInvalidated = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-email',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: { email, code: realCode },
    });
    expect(afterInvalidated.statusCode).toBe(422);
  });

  it('returns uniform login error preventing enumeration and rejects missing/invalid CSRF token', async () => {
    const { cookies, csrfToken } = await initCsrf();

    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'budi.santoso@clinicfourteens.local', password: 'WrongPassword123' },
    });
    expect(noCsrf.statusCode).toBe(403);

    const badCsrf = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': 'forged-token' },
      payload: { email: 'budi.santoso@clinicfourteens.local', password: 'WrongPassword123' },
    });
    expect(badCsrf.statusCode).toBe(403);

    const unknownUser = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: { email: 'nobody@clinicfourteens.test', password: 'WrongPassword123' },
    });
    const wrongPassword = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrfToken },
      payload: { email: 'budi.santoso@clinicfourteens.local', password: 'WrongPassword123' },
    });

    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.json().message).toBe('Invalid email or password');
    expect(wrongPassword.json().message).toBe('Invalid email or password');
  });

  it('enables optional Argon2id PIN, uses 2-step challenge on login, and locks out after 5 failed PIN attempts', async () => {
    const user = await registerAndVerifyCustomer('pin-user');

    // Enable PIN (requires current password)
    const enableRes = await app.inject({
      method: 'POST',
      url: '/api/account/pin',
      headers: { cookie: cookieHeader(user.cookies), 'x-csrf-token': user.csrfToken },
      payload: { currentPassword: 'StrongPassword#2026', pin: '482910' },
    });
    expect(enableRes.statusCode).toBe(200);

    const dbPin = await adminDb.query<{ pin_hash: string }>(
      `SELECT pin_hash FROM users WHERE id = $1`,
      [user.userId],
    );
    expect(dbPin.rows[0]?.pin_hash?.startsWith('$argon2id$')).toBe(true);

    // Step 1: password returns challenge token with zero cf_session cookie
    const step1 = await loginAs(user.email, 'StrongPassword#2026', 'ClinicTestBrowser/1.0', '10.9.0.1');
    expect(step1.res.statusCode).toBe(200);
    expect(step1.res.json().requiresPin).toBe(true);
    expect(step1.cookies.get('cf_session')).toBeFalsy();
    const chalToken = step1.res.json().pinChallengeToken as string;

    // Step 2: valid PIN issues session cookie
    const okPin = await app.inject({
      method: 'POST',
      url: '/api/auth/login/verify-pin',
      remoteAddress: '10.9.0.1',
      headers: { cookie: cookieHeader(step1.cookies), 'x-csrf-token': step1.csrfToken },
      payload: { pinChallengeToken: chalToken, pin: '482910' },
    });
    expect(okPin.statusCode).toBe(200);

    // 5 consecutive wrong PIN attempts trigger progressive 429 lockout
    const step1Fail = await loginAs(user.email, 'StrongPassword#2026', 'ClinicTestBrowser/1.0', '10.9.0.2');
    const failChal = step1Fail.res.json().pinChallengeToken as string;
    for (let i = 0; i < 5; i++) {
      const badPin = await app.inject({
        method: 'POST',
        url: '/api/auth/login/verify-pin',
        remoteAddress: '10.9.0.2',
        headers: { cookie: cookieHeader(step1Fail.cookies), 'x-csrf-token': step1Fail.csrfToken },
        payload: { pinChallengeToken: failChal, pin: '111111' },
      });
      expect([401, 429]).toContain(badPin.statusCode);
    }

    // Subsequent password login is also locked out (429 + Retry-After)
    const lockedRes = await loginAs(user.email, 'StrongPassword#2026', 'ClinicTestBrowser/1.0', '10.9.0.3');
    expect(lockedRes.res.statusCode).toBe(429);
    expect(Number(lockedRes.res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('resets password via email OTP and revokes all other tracked device sessions immediately', async () => {
    const user = await registerAndVerifyCustomer('reset-user');
    const secondDevice = await loginAs(user.email, 'StrongPassword#2026', 'Mozilla/5.0 Chrome/131');
    expect(secondDevice.res.statusCode).toBe(200);

    // Both devices listed
    const devList = await app.inject({
      method: 'GET',
      url: '/api/account/devices',
      headers: { cookie: cookieHeader(user.cookies) },
    });
    expect(devList.statusCode).toBe(200);
    const devices = devList.json().items as Array<{ id: string; isCurrentDevice: boolean }>;
    expect(devices.length).toBeGreaterThanOrEqual(2);
    expect(devices.filter((d) => d.isCurrentDevice)).toHaveLength(1);

    // Revoke single device -> immediate 401 on second device
    const otherDevice = devices.find((d) => !d.isCurrentDevice)!;
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/account/devices/${otherDevice.id}`,
      headers: { cookie: cookieHeader(user.cookies), 'x-csrf-token': user.csrfToken },
    });
    expect(revokeRes.statusCode).toBe(200);
    const secondAfterRevoke = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieHeader(secondDevice.cookies) },
    });
    expect(secondAfterRevoke.statusCode).toBe(401);

    // Open a fresh third device, then reset password from first device
    const thirdDevice = await loginAs(user.email, 'StrongPassword#2026', 'Mozilla/5.0 Safari/18');
    const sentAt = Date.now();
    const forgotRes = await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      headers: { cookie: cookieHeader(user.cookies), 'x-csrf-token': user.csrfToken },
      payload: { email: user.email },
    });
    expect(forgotRes.statusCode).toBe(200);

    const resetCode = await fetchLatestOtpFromMailpit(user.email, sentAt);
    const resetRes = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { cookie: cookieHeader(user.cookies), 'x-csrf-token': user.csrfToken },
      payload: { email: user.email, code: resetCode, newPassword: 'NewStrongPassword#2027' },
    });
    expect(resetRes.statusCode).toBe(200);

    // Old device session must return 401
    const thirdAfterReset = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieHeader(thirdDevice.cookies) },
    });
    expect(thirdAfterReset.statusCode).toBe(401);

    // Old password fails; new password succeeds
    const oldPw = await loginAs(user.email, 'StrongPassword#2026');
    expect(oldPw.res.statusCode).toBe(401);
    const newPw = await loginAs(user.email, 'NewStrongPassword#2027');
    expect(newPw.res.statusCode).toBe(200);
  });

  it('rejects BOPLA tampering, converts valid PNG avatar to WebP, and rejects SVG with 422', async () => {
    const user = await registerAndVerifyCustomer('profile-user');

    const boplaRes = await app.inject({
      method: 'PATCH',
      url: '/api/account/profile',
      headers: { cookie: cookieHeader(user.cookies), 'x-csrf-token': user.csrfToken },
      payload: { fullName: 'Tamper Try', role: 'ADMIN_MANAGER', kyc_status: 'PASSED', doctor_badge: true },
    });
    expect(boplaRes.statusCode).toBe(422);

    const validPatch = await app.inject({
      method: 'PATCH',
      url: '/api/account/profile',
      headers: { cookie: cookieHeader(user.cookies), 'x-csrf-token': user.csrfToken },
      payload: { fullName: 'Updated Patient Name', phone: '+6281398765432', dob: '1995-04-12' },
    });
    expect(validPatch.statusCode).toBe(200);
    expect(validPatch.json().profile.fullName).toBe('Updated Patient Name');
    expect(validPatch.json().profile.role).toBe('CUSTOMER');
    expect(validPatch.body).not.toContain('passwordHash');
    expect(validPatch.body).not.toContain('pinHash');

    // Renamed SVG rejected with 422
    const svgBoundary = '----cfsvgboundary';
    const svgPayload = buildMultipartUpload({
      boundary: svgBoundary,
      fieldName: 'avatar',
      filename: 'avatar.png',
      contentType: 'image/png',
      data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    });
    const svgRes = await app.inject({
      method: 'POST',
      url: '/api/account/avatar',
      headers: {
        cookie: cookieHeader(user.cookies),
        'x-csrf-token': user.csrfToken,
        'content-type': `multipart/form-data; boundary=${svgBoundary}`,
      },
      payload: svgPayload,
    });
    expect(svgRes.statusCode).toBe(422);

    // Valid PNG converted to WebP and streamed with no-store
    const validPng = await sharp({
      create: { width: 24, height: 24, channels: 4, background: { r: 198, g: 231, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const pngBoundary = '----cfpngboundary';
    const pngPayload = buildMultipartUpload({
      boundary: pngBoundary,
      fieldName: 'avatar',
      filename: 'avatar.png',
      contentType: 'image/png',
      data: validPng,
    });
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/account/avatar',
      headers: {
        cookie: cookieHeader(user.cookies),
        'x-csrf-token': user.csrfToken,
        'content-type': `multipart/form-data; boundary=${pngBoundary}`,
      },
      payload: pngPayload,
    });
    expect(uploadRes.statusCode).toBe(200);
    const avatarUrl = uploadRes.json().avatarUrl as string;
    expect(avatarUrl).toMatch(/^\/api\/account\/avatar\/[0-9a-f-]+\.webp$/);

    const streamRes = await app.inject({
      method: 'GET',
      url: avatarUrl,
      headers: { cookie: cookieHeader(user.cookies) },
    });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.headers['content-type']).toBe('image/webp');
    expect(streamRes.headers['cache-control']).toBe('no-store, private');
    expect(streamRes.headers['x-content-type-options']).toBe('nosniff');
    expect(streamRes.rawPayload.subarray(8, 12).toString('ascii')).toBe('WEBP');
  });

  it('enforces Indonesia address bounds, atomic single-primary toggle, auto-promotion, and cross-user 404', async () => {
    const alice = await registerAndVerifyCustomer('addr-alice');
    const bob = await registerAndVerifyCustomer('addr-bob');

    // Out-of-bounds coordinates rejected
    const badCoords = await app.inject({
      method: 'POST',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(alice.cookies), 'x-csrf-token': alice.csrfToken },
      payload: {
        label: 'Tokyo',
        recipientName: 'Alice',
        recipientPhone: '081234567890',
        province: 'DKI Jakarta',
        city: 'Jakarta Selatan',
        district: 'Kebayoran Baru',
        postalCode: '12110',
        streetAddress: 'Jl. Sudirman Kav 12 Jakarta Selatan',
        latitude: 35.6762,
        longitude: 139.6503,
        courierNotes: 'Blue gate',
        isPrimary: true,
      },
    });
    expect(badCoords.statusCode).toBe(422);

    // First address becomes primary automatically
    const addr1Res = await app.inject({
      method: 'POST',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(alice.cookies), 'x-csrf-token': alice.csrfToken },
      payload: {
        label: 'Home',
        recipientName: 'Alice',
        recipientPhone: '081234567890',
        province: 'DKI Jakarta',
        city: 'Jakarta Selatan',
        district: 'Kebayoran Baru',
        postalCode: '12110',
        streetAddress: 'Jl. Senopati No. 14 Jakarta Selatan',
        latitude: -6.2297,
        longitude: 106.8095,
        courierNotes: 'White fence near pharmacy',
        isPrimary: true,
      },
    });
    expect(addr1Res.statusCode).toBe(201);
    const addr1Id = addr1Res.json().address.id as string;

    // Second address promoted to primary atomically demotes first
    const addr2Res = await app.inject({
      method: 'POST',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(alice.cookies), 'x-csrf-token': alice.csrfToken },
      payload: {
        label: 'Office',
        recipientName: 'Alice Work',
        recipientPhone: '081234567890',
        province: 'DKI Jakarta',
        city: 'Jakarta Pusat',
        district: 'Menteng',
        postalCode: '10310',
        streetAddress: 'Jl. Thamrin No. 28 Jakarta Pusat',
        latitude: -6.1944,
        longitude: 106.8229,
        courierNotes: 'Lobby reception',
        isPrimary: true,
      },
    });
    expect(addr2Res.statusCode).toBe(201);
    const addr2Id = addr2Res.json().address.id as string;

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(alice.cookies) },
    });
    const primaries = (listRes.json().items as Array<{ id: string; isPrimary: boolean }>).filter(
      (a) => a.isPrimary,
    );
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.id).toBe(addr2Id);

    // Cross-user access returns uniform 404
    const bobPatch = await app.inject({
      method: 'PATCH',
      url: `/api/account/addresses/${addr2Id}`,
      headers: { cookie: cookieHeader(bob.cookies), 'x-csrf-token': bob.csrfToken },
      payload: { label: 'Hijacked' },
    });
    expect(bobPatch.statusCode).toBe(404);

    // Deleting primary auto-promotes remaining address
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/account/addresses/${addr2Id}`,
      headers: { cookie: cookieHeader(alice.cookies), 'x-csrf-token': alice.csrfToken },
    });
    expect(delRes.statusCode).toBe(200);
    const listAfterDel = await app.inject({
      method: 'GET',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(alice.cookies) },
    });
    const remaining = listAfterDel.json().items as Array<{ id: string; isPrimary: boolean }>;
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.id).toBe(addr1Id);
    expect(remaining[0]?.isPrimary).toBe(true);
  });

  it('links e-wallet with AES-256-GCM AEAD ciphertext in DB, masks phone, enforces 404 cross-user, and unlinks cleanly', async () => {
    const alice = await registerAndVerifyCustomer('wallet-alice');
    const bob = await registerAndVerifyCustomer('wallet-bob');
    const sentAt = Date.now();

    const challengeRes = await app.inject({
      method: 'POST',
      url: '/api/account/wallets/challenge',
      headers: { cookie: cookieHeader(alice.cookies), 'x-csrf-token': alice.csrfToken },
      payload: { provider: 'OVO', phone: '+6281234567890' },
    });
    expect(challengeRes.statusCode).toBe(200);
    expect(BANNED_COPY_RE.test(challengeRes.body)).toBe(false);
    const challengeToken = challengeRes.json().challengeToken as string;

    const otpCode = await fetchLatestOtpFromMailpit(alice.email, sentAt);
    const linkRes = await app.inject({
      method: 'POST',
      url: '/api/account/wallets',
      headers: { cookie: cookieHeader(alice.cookies), 'x-csrf-token': alice.csrfToken },
      payload: {
        provider: 'OVO',
        phone: '+6281234567890',
        verificationCode: otpCode,
        challengeToken,
      },
    });
    expect(linkRes.statusCode).toBe(201);
    const wallet = linkRes.json().wallet as { id: string; provider: string; maskedPhone: string };
    expect(wallet.provider).toBe('OVO');
    expect(wallet.maskedPhone).toBe('0812****890');
    expect(linkRes.body).not.toContain('cfw_ovo_');
    expect(BANNED_COPY_RE.test(linkRes.body)).toBe(false);

    // Verify encrypted AEAD token in DB decrypts properly
    const dbWallet = await adminDb.query<{ token_ciphertext: string; key_version: string }>(
      `SELECT token_ciphertext, key_version FROM linked_ewallets WHERE id = $1`,
      [wallet.id],
    );
    expect(dbWallet.rows[0]?.token_ciphertext).toMatch(/^v1\./);
    const decrypted = decryptAead(
      dbWallet.rows[0]!.token_ciphertext,
      process.env.AEAD_MASTER_KEY_V1!,
      `wallet:${alice.userId}:OVO`,
    );
    expect(decrypted.startsWith('cfw_ovo_')).toBe(true);

    // Cross-user delete returns uniform 404
    const bobDel = await app.inject({
      method: 'DELETE',
      url: `/api/account/wallets/${wallet.id}`,
      headers: { cookie: cookieHeader(bob.cookies), 'x-csrf-token': bob.csrfToken },
    });
    expect(bobDel.statusCode).toBe(404);

    // Owner unlink deletes record immediately
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/account/wallets/${wallet.id}`,
      headers: { cookie: cookieHeader(alice.cookies), 'x-csrf-token': alice.csrfToken },
    });
    expect(delRes.statusCode).toBe(200);
    const afterCount = await adminDb.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM linked_ewallets WHERE id = $1`,
      [wallet.id],
    );
    expect(Number(afterCount.rows[0]?.count)).toBe(0);
  });

  it('enforces Doctor badge on /api/auth/me and stealth 404 on admin API prefix for guests/customers', async () => {
    const doctorLogin = await loginAs(
      'dr.andi@clinicfourteens.local',
      'ClinicFourteens#2026',
      'ClinicTestBrowser/1.0',
      undefined,
      'doctor.localhost',
    );
    expect(doctorLogin.res.statusCode).toBe(200);
    expect(doctorLogin.res.json().user.role).toBe('DOCTOR');
    expect(doctorLogin.res.json().user.doctorBadge).toBe(true);

    const customerLogin = await loginAs('budi.santoso@clinicfourteens.local', 'ClinicFourteens#2026');
    expect(customerLogin.res.statusCode).toBe(200);
    expect(customerLogin.res.json().user.doctorBadge).toBe(false);

    // Unauthenticated and CUSTOMER probes to /api/ops/session -> uniform 404
    const guestProbe = await app.inject({
      method: 'GET',
      url: '/api/ops/session',
      headers: { host: 'ops.localhost' },
    });
    expect(guestProbe.statusCode).toBe(404);
    expect(guestProbe.headers['referrer-policy']).toBe('no-referrer');

    const custProbe = await app.inject({
      method: 'GET',
      url: '/api/ops/session',
      headers: { host: 'ops.localhost', cookie: cookieHeader(customerLogin.cookies) },
    });
    expect(custProbe.statusCode).toBe(404);

    // Staff roles get their real verified role & host-only HttpOnly SameSite=Lax cf_ops_session cookie
    const staffExpectations = [
      ['admin@clinicfourteens.local', 'BASIC_ADMIN'],
      ['manager@clinicfourteens.local', 'ADMIN_MANAGER'],
      ['dev@clinicfourteens.local', 'DEVELOPER'],
    ] as const;
    for (const [email, expectedRole] of staffExpectations) {
      const staff = await loginAs(
        email,
        'ClinicFourteens#2026',
        'ClinicTestBrowser/1.0',
        undefined,
        'ops.localhost',
      );
      expect(staff.res.statusCode).toBe(200);
      const setCookies = staff.res.headers['set-cookie'];
      const joined = Array.isArray(setCookies) ? setCookies.join('; ') : String(setCookies ?? '');
      expect(joined).toContain('cf_ops_session=');
      expect(joined).toContain('SameSite=Lax');
      expect(joined).toContain('HttpOnly');
      expect(joined).not.toMatch(/Domain=/i);

      const sessionRes = await app.inject({
        method: 'GET',
        url: '/api/ops/session',
        headers: { host: 'ops.localhost', cookie: cookieHeader(staff.cookies) },
      });
      expect(sessionRes.statusCode).toBe(200);
      expect(sessionRes.json().role).toBe(expectedRole);
    }
  });
});
