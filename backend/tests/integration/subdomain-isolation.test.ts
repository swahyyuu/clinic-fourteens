import crypto from 'node:crypto';
import dotenv from 'dotenv';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetEnvCacheForTests } from '../../src/config/env.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

if (!process.env.RX_SIGNING_PRIVATE_KEY_V1 || !process.env.RX_SIGNING_PUBLIC_KEY_V1) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.RX_SIGNING_PRIVATE_KEY_V1 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RX_SIGNING_PUBLIC_KEY_V1 = publicKey.export({ type: 'spki', format: 'pem' }).toString();
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  process.env.SESSION_SECRET = crypto.randomBytes(32).toString('base64');
}
if (!process.env.AEAD_MASTER_KEY_V1 || process.env.AEAD_MASTER_KEY_V1.length < 32) {
  process.env.AEAD_MASTER_KEY_V1 = crypto.randomBytes(32).toString('base64');
}
if (!process.env.HMAC_PEPPER_KEY || process.env.HMAC_PEPPER_KEY.length < 32) {
  process.env.HMAC_PEPPER_KEY = crypto.randomBytes(32).toString('base64');
}
process.env.SHOP_ORIGIN = 'http://shop.localhost';
process.env.DOCTOR_ORIGIN = 'http://doctor.localhost';
process.env.OPS_ORIGIN = 'http://ops.localhost';
process.env.TRUSTED_PROXY_CIDRS = '127.0.0.1/32,::1/128,172.16.0.0/12';

function getSetCookies(header: string | string[] | undefined): string[] {
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function parseCookieMap(list: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of list) {
    const first = raw.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0) map.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
  return map;
}

describe('Wave rc2-1 — 3-Subdomain Host Gating, Cookie Isolation & CORS/CSRF Matrix', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const runId = crypto.randomUUID().slice(0, 8);
  const createdEmails: string[] = [];
  const createdUserIds: string[] = [];

  async function createActiveUser(
    prefix: string,
    role: 'CUSTOMER' | 'DOCTOR' | 'ADMIN_MANAGER',
    password: string,
  ) {
    const email = `${prefix}-${runId}@clinicfourteens.test`;
    createdEmails.push(email);
    const { hashPassword } = await import('../../src/security/password.js');
    const pwHash = await hashPassword(password);
    const res = await adminDb.query<{ id: string }>(
      `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
       VALUES ($1, $2, '081200008888', $3::user_role_enum, 'ACTIVE', $4, now())
       RETURNING id`,
      [email, `Subdomain ${prefix}`, role, pwHash],
    );
    const userId = res.rows[0]!.id;
    createdUserIds.push(userId);
    return { email, userId, password };
  }

  async function getCsrf(host: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/csrf',
      headers: { host },
    });
    const cookies = parseCookieMap(getSetCookies(res.headers['set-cookie']));
    return {
      csrf: cookies.get('cf_csrf') ?? (res.json() as { csrfToken: string }).csrfToken,
      cookies,
    };
  }

  async function loginOnHost(host: string, email: string, password: string, origin?: string, remoteAddress = '127.0.0.1') {
    const { csrf } = await getCsrf(host);
    const headers: Record<string, string> = {
      host,
      cookie: `cf_csrf=${csrf}`,
      'x-csrf-token': csrf,
    };
    if (origin) headers.origin = origin;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress,
      headers,
      payload: { email, password },
    });
    const setCookies = getSetCookies(res.headers['set-cookie']);
    return { res, setCookies, cookieMap: parseCookieMap(setCookies), csrf };
  }

  beforeAll(async () => {
    resetEnvCacheForTests();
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
      await adminDb.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
    }
    if (createdEmails.length > 0) {
      await adminDb.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [createdEmails]);
    }
    await app.close();
    await adminDb.end();
  });

  it('enforces uniform 404 host gating and blocks spoofed X-Forwarded-Host headers', async () => {
    const blockedShopUrls = [
      '/api/ops/overview',
      '/api/ops/session',
      '/api/doctor/availability',
      '/api/doctor/chats',
      '/admin',
      '/store-dashboard',
      '/ops',
      '/doctor/workspace',
      '/api/cf-ops-legacy-probe/session',
      '/cf-ops-legacy-probe/overview',
    ];
    for (const url of blockedShopUrls) {
      const res = await app.inject({ method: 'GET', url, headers: { host: 'shop.localhost' } });
      expect(res.statusCode, `shop.localhost ${url}`).toBe(404);
      expect(res.json()).toEqual({ error: 'NOT_FOUND', message: 'Resource not found' });
    }

    // doctor.* blocks /api/ops/*, signup, and customer PIN routes
    for (const [method, url] of [
      ['GET', '/api/ops/overview'],
      ['POST', '/api/auth/register'],
      ['POST', '/api/auth/login/verify-pin'],
      ['POST', '/api/auth/forgot-pin'],
      ['POST', '/api/auth/reset-pin'],
    ] as const) {
      const res = await app.inject({ method, url, headers: { host: 'doctor.localhost' } });
      expect(res.statusCode, `doctor.localhost ${method} ${url}`).toBe(404);
    }

    // ops.* blocks /api/doctor/*, signup, and customer PIN routes
    for (const [method, url] of [
      ['GET', '/api/doctor/availability'],
      ['GET', '/api/doctor/chats'],
      ['POST', '/api/auth/register'],
      ['POST', '/api/auth/login/verify-pin'],
      ['POST', '/api/auth/forgot-pin'],
      ['POST', '/api/auth/reset-pin'],
    ] as const) {
      const res = await app.inject({ method, url, headers: { host: 'ops.localhost' } });
      expect(res.statusCode, `ops.localhost ${method} ${url}`).toBe(404);
    }

    // Unknown host returns 404
    const unknownRes = await app.inject({
      method: 'GET',
      url: '/api/public/doctors',
      headers: { host: 'evil.example.com' },
    });
    expect(unknownRes.statusCode).toBe(404);

    // Untrusted caller spoofing X-Forwarded-Host: ops.localhost must be ignored
    const spoofedRes = await app.inject({
      method: 'GET',
      url: '/api/ops/session',
      remoteAddress: '203.0.113.10',
      headers: {
        host: 'shop.localhost',
        'x-forwarded-host': 'ops.localhost',
      },
    });
    expect(spoofedRes.statusCode).toBe(404);

    // Trusted proxy (Caddy Docker hop) forwarding ops.localhost resolves ops host
    const { csrf } = await getCsrf('ops.localhost');
    const trustedRes = await app.inject({
      method: 'GET',
      url: '/api/ops/session',
      remoteAddress: '172.18.0.5',
      headers: {
        host: 'backend:4000',
        'x-forwarded-host': 'ops.localhost',
        cookie: `cf_csrf=${csrf}`,
      },
    });
    // Still 404 unauthenticated (stealth parity), NOT broken routing — verify with logged-in admin below.
    expect(trustedRes.statusCode).toBe(404);
  });

  it('issues strictly host-only HttpOnly SameSite=Lax cookies and blocks cross-host cookie/role reuse', async () => {
    const customer = await createActiveUser('sub-cust', 'CUSTOMER', 'StrongPass#2026');
    const doctor = await createActiveUser('sub-doc', 'DOCTOR', 'StrongPass#2026');
    const admin = await createActiveUser('sub-adm', 'ADMIN_MANAGER', 'StrongPass#2026');

    const custLogin = await loginOnHost('shop.localhost', customer.email, customer.password, 'http://shop.localhost');
    expect(custLogin.res.statusCode).toBe(200);
    const custCookieLine = custLogin.setCookies.find((c) => c.startsWith('cf_session=')) ?? '';
    expect(custCookieLine).toContain('HttpOnly');
    expect(custCookieLine).toMatch(/SameSite=Lax/i);
    expect(custCookieLine).not.toMatch(/Domain=/i);

    const docLogin = await loginOnHost('doctor.localhost', doctor.email, doctor.password, 'http://doctor.localhost');
    expect(docLogin.res.statusCode).toBe(200);
    const docCookieLine = docLogin.setCookies.find((c) => c.startsWith('cf_doctor_session=')) ?? '';
    expect(docCookieLine).toContain('HttpOnly');
    expect(docCookieLine).toMatch(/SameSite=Lax/i);
    expect(docCookieLine).not.toMatch(/Domain=/i);

    const admLogin = await loginOnHost('ops.localhost', admin.email, admin.password, 'http://ops.localhost');
    expect(admLogin.res.statusCode).toBe(200);
    const admCookieLine = admLogin.setCookies.find((c) => c.startsWith('cf_ops_session=')) ?? '';
    expect(admCookieLine).toContain('HttpOnly');
    expect(admCookieLine).toMatch(/SameSite=Lax/i);
    expect(admCookieLine).not.toMatch(/Domain=/i);

    const custToken = custLogin.cookieMap.get('cf_session')!;
    const docToken = docLogin.cookieMap.get('cf_doctor_session')!;
    const admToken = admLogin.cookieMap.get('cf_ops_session')!;

    // Trusted proxy X-Forwarded-Host: ops.localhost with valid cf_ops_session succeeds
    const opsViaProxy = await app.inject({
      method: 'GET',
      url: '/api/ops/session',
      remoteAddress: '172.18.0.5',
      headers: {
        host: 'backend:4000',
        'x-forwarded-host': 'ops.localhost',
        cookie: `cf_ops_session=${admToken}`,
      },
    });
    expect(opsViaProxy.statusCode).toBe(200);

    // Cross-host cookie replay rejected
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/ops/session',
          headers: { host: 'ops.localhost', cookie: `cf_session=${custToken}` },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/doctor/availability',
          headers: { host: 'doctor.localhost', cookie: `cf_ops_session=${admToken}` },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { host: 'shop.localhost', cookie: `cf_doctor_session=${docToken}` },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { host: 'shop.localhost', cookie: `cf_ops_session=${admToken}` },
        })
      ).statusCode,
    ).toBe(401);

    // Wrong-role login blocked with uniform 401 (Wave rc3-4 [ITEM-23]: DOCTOR may sign in on shop.localhost for host-only cf_session)
    expect((await loginOnHost('ops.localhost', customer.email, customer.password)).res.statusCode).toBe(401);
    expect((await loginOnHost('doctor.localhost', customer.email, customer.password)).res.statusCode).toBe(401);
    const docOnShop = await loginOnHost('shop.localhost', doctor.email, doctor.password, 'http://shop.localhost');
    expect(docOnShop.res.statusCode).toBe(200);
    const docOnShopCookie = docOnShop.setCookies.find((c) => c.startsWith('cf_session=')) ?? '';
    expect(docOnShopCookie).toContain('HttpOnly');
    expect(docOnShopCookie).toMatch(/SameSite=Lax/i);
    expect(docOnShopCookie).not.toMatch(/Domain=/i);
    expect((await loginOnHost('ops.localhost', doctor.email, doctor.password)).res.statusCode).toBe(401);
    expect((await loginOnHost('shop.localhost', admin.email, admin.password)).res.statusCode).toBe(401);
    expect((await loginOnHost('doctor.localhost', admin.email, admin.password)).res.statusCode).toBe(401);
  });

  it('rejects evil and wrong-subdomain CORS/CSRF Origin headers', async () => {
    const evilOrigin = await loginOnHost(
      'shop.localhost',
      'nobody@clinicfourteens.test',
      'WrongPass#1',
      'https://evil.example',
    );
    expect(evilOrigin.res.statusCode).toBe(403);

    const wrongSubOrigin = await loginOnHost(
      'ops.localhost',
      'nobody@clinicfourteens.test',
      'WrongPass#1',
      'http://shop.localhost',
    );
    expect(wrongSubOrigin.res.statusCode).toBe(403);

    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/ops/session',
      headers: {
        host: 'ops.localhost',
        origin: 'http://shop.localhost',
        'access-control-request-method': 'GET',
      },
    });
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('keeps progressive login lockout active on doctor.localhost and ops.localhost', async () => {
    const doctor = await createActiveUser('sub-lock-doc', 'DOCTOR', 'StrongPass#2026');
    const admin = await createActiveUser('sub-lock-adm', 'ADMIN_MANAGER', 'StrongPass#2026');

    for (let i = 0; i < 4; i++) {
      const attempt = await loginOnHost('doctor.localhost', doctor.email, 'WrongPass#1', 'http://doctor.localhost', '10.9.0.1');
      expect(attempt.res.statusCode).toBe(401);
    }
    const docLocked = await loginOnHost('doctor.localhost', doctor.email, 'WrongPass#1', 'http://doctor.localhost', '10.9.0.1');
    expect(docLocked.res.statusCode).toBe(429);
    expect(Number(docLocked.res.headers['retry-after'])).toBeGreaterThan(0);

    for (let i = 0; i < 4; i++) {
      const attempt = await loginOnHost('ops.localhost', admin.email, 'WrongPass#1', 'http://ops.localhost', '10.9.0.2');
      expect(attempt.res.statusCode).toBe(401);
    }
    const opsLocked = await loginOnHost('ops.localhost', admin.email, 'WrongPass#1', 'http://ops.localhost', '10.9.0.2');
    expect(opsLocked.res.statusCode).toBe(429);
    expect(Number(opsLocked.res.headers['retry-after'])).toBeGreaterThan(0);

    const audits = await adminDb.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM audit_logs
       WHERE actor_id = ANY($1::uuid[]) AND action = 'AUTH_LOGIN_LOCKOUT'`,
      [[doctor.userId, admin.userId]],
    );
    expect(Number(audits.rows[0]?.cnt ?? 0)).toBe(2);
  });
});
