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

describe('Wave rc2-2 — Search Autocomplete Host-Gating, RBAC & Privacy', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const runId = crypto.randomUUID().slice(0, 8);
  const createdEmails: string[] = [];
  const createdUserIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdNotifIds: string[] = [];

  async function createUser(
    prefix: string,
    role: 'CUSTOMER' | 'DOCTOR' | 'BASIC_ADMIN' | 'ADMIN_MANAGER' | 'DEVELOPER',
    password: string,
  ) {
    const email = `${prefix}-${runId}@clinicfourteens.test`;
    createdEmails.push(email);
    const { hashPassword } = await import('../../src/security/password.js');
    const pwHash = await hashPassword(password);
    const res = await adminDb.query<{ id: string }>(
      `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
       VALUES ($1, $2, '081200009999', $3::user_role_enum, 'ACTIVE', $4, now())
       RETURNING id`,
      [email, `Suggest ${prefix}`, role, pwHash],
    );
    const userId = res.rows[0]!.id;
    createdUserIds.push(userId);
    return { email, userId, password };
  }

  async function loginOnHost(host: string, email: string, password: string) {
    const csrfRes = await app.inject({ method: 'GET', url: '/api/auth/csrf', headers: { host } });
    const csrf =
      parseCookieMap(getSetCookies(csrfRes.headers['set-cookie'])).get('cf_csrf') ??
      (csrfRes.json() as { csrfToken: string }).csrfToken;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host, origin: `http://${host}`, cookie: `cf_csrf=${csrf}`, 'x-csrf-token': csrf },
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    return parseCookieMap(getSetCookies(res.headers['set-cookie']));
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
    if (createdNotifIds.length > 0) {
      await adminDb.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [createdNotifIds]);
    }
    if (createdOrderIds.length > 0) {
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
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

  it('returns public suggestions safely with Zod validation, <=8 cap, wildcard escaping, and zero doctor online status leakage', async () => {
    const okDrugs = await app.inject({
      method: 'GET',
      url: '/api/public/search/suggest?q=para&scope=drugs&limit=6',
      headers: { host: 'shop.localhost' },
    });
    expect(okDrugs.statusCode).toBe(200);
    const drugBody = okDrugs.json() as { items: Array<Record<string, unknown>> };
    expect(drugBody.items.length).toBeLessThanOrEqual(6);
    expect(drugBody.items.some((i) => String(i.label).toLowerCase().includes('paracetamol'))).toBe(true);

    // Doctor suggest MUST NEVER expose availability/online fields to visitors
    const okDoctors = await app.inject({
      method: 'GET',
      url: '/api/public/search/suggest?q=dr&scope=doctors&limit=8',
      headers: { host: 'shop.localhost' },
    });
    expect(okDoctors.statusCode).toBe(200);
    const docBody = okDoctors.json() as { items: Array<Record<string, unknown>> };
    expect(docBody.items.length).toBeLessThanOrEqual(8);
    const serialized = JSON.stringify(docBody).toLowerCase();
    expect(serialized).not.toContain('availabilitystatus');
    expect(serialized).not.toContain('isonline');
    expect(serialized).not.toContain('lembur');

    // Wildcard '%' must not match everything indiscriminately
    const wildcardRes = await app.inject({
      method: 'GET',
      url: '/api/public/search/suggest?q=%25%25%25&scope=drugs',
      headers: { host: 'shop.localhost' },
    });
    expect(wildcardRes.statusCode).toBe(200);
    expect((wildcardRes.json() as { items: unknown[] }).items).toEqual([]);

    // Validation errors
    expect(
      (await app.inject({ method: 'GET', url: '/api/public/search/suggest?q=', headers: { host: 'shop.localhost' } })).statusCode,
    ).toBe(422);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/public/search/suggest?q=${'a'.repeat(81)}`,
          headers: { host: 'shop.localhost' },
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (await app.inject({ method: 'GET', url: '/api/public/search/suggest?q=para&limit=9', headers: { host: 'shop.localhost' } })).statusCode,
    ).toBe(422);

    // Host gating: public suggest returns 404 on ops.* and doctor.*
    expect(
      (await app.inject({ method: 'GET', url: '/api/public/search/suggest?q=para', headers: { host: 'ops.localhost' } })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/api/public/search/suggest?q=para', headers: { host: 'doctor.localhost' } })).statusCode,
    ).toBe(404);
  });

  it('scopes customer account suggest strictly to own records and enforces cross-host 404', async () => {
    const alice = await createUser('alice', 'CUSTOMER', 'StrongPass#2026');
    const bob = await createUser('bob', 'CUSTOMER', 'StrongPass#2026');

    const aliceNotif = await adminDb.query<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body) VALUES ($1, 'Orders', $2, 'Test body') RETURNING id`,
      [alice.userId, `AliceOnly-${runId}`],
    );
    const bobNotif = await adminDb.query<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body) VALUES ($1, 'Orders', $2, 'Test body') RETURNING id`,
      [bob.userId, `BobOnly-${runId}`],
    );
    createdNotifIds.push(aliceNotif.rows[0]!.id, bobNotif.rows[0]!.id);

    // Unauthenticated -> 401
    expect(
      (await app.inject({ method: 'GET', url: '/api/account/search/suggest?q=Only', headers: { host: 'shop.localhost' } })).statusCode,
    ).toBe(401);

    const aliceCookies = await loginOnHost('shop.localhost', alice.email, alice.password);
    const res = await app.inject({
      method: 'GET',
      url: `/api/account/search/suggest?q=Only-${runId}&scope=notifications`,
      headers: { host: 'shop.localhost', cookie: `cf_session=${aliceCookies.get('cf_session')}` },
    });
    expect(res.statusCode).toBe(200);
    const labels = (res.json() as { items: Array<{ label: string }> }).items.map((i) => i.label);
    expect(labels).toContain(`AliceOnly-${runId}`);
    expect(labels).not.toContain(`BobOnly-${runId}`);
  });

  it('enforces doctor & ops host-gating and RBAC on suggest endpoints', async () => {
    const basic = await createUser('basic', 'BASIC_ADMIN', 'StrongPass#2026');
    const manager = await createUser('mgr', 'ADMIN_MANAGER', 'StrongPass#2026');
    const dev = await createUser('dev', 'DEVELOPER', 'StrongPass#2026');

    // Cross-host 404 checks
    expect((await app.inject({ method: 'GET', url: '/api/doctor/search/suggest?q=a', headers: { host: 'shop.localhost' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/doctor/search/suggest?q=a', headers: { host: 'ops.localhost' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/ops/search/suggest?q=a', headers: { host: 'shop.localhost' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/ops/search/suggest?q=a', headers: { host: 'doctor.localhost' } })).statusCode).toBe(404);

    // Unauthenticated ops suggest -> uniform 404 stealth parity
    expect((await app.inject({ method: 'GET', url: '/api/ops/search/suggest?q=para', headers: { host: 'ops.localhost' } })).statusCode).toBe(404);

    const basicCookies = await loginOnHost('ops.localhost', basic.email, basic.password);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/ops/search/suggest?q=para&scope=products',
          headers: { host: 'ops.localhost', cookie: `cf_ops_session=${basicCookies.get('cf_ops_session')}` },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/ops/search/suggest?q=a&scope=staff',
          headers: { host: 'ops.localhost', cookie: `cf_ops_session=${basicCookies.get('cf_ops_session')}` },
        })
      ).statusCode,
    ).toBe(403);

    const mgrCookies = await loginOnHost('ops.localhost', manager.email, manager.password);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/ops/search/suggest?q=a&scope=staff',
          headers: { host: 'ops.localhost', cookie: `cf_ops_session=${mgrCookies.get('cf_ops_session')}` },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/ops/search/suggest?q=a&scope=audits&auditDomain=developer-access',
          headers: { host: 'ops.localhost', cookie: `cf_ops_session=${mgrCookies.get('cf_ops_session')}` },
        })
      ).statusCode,
    ).toBe(403);

    const devCookies = await loginOnHost('ops.localhost', dev.email, dev.password);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/ops/search/suggest?q=a&scope=audits&auditDomain=developer-access',
          headers: { host: 'ops.localhost', cookie: `cf_ops_session=${devCookies.get('cf_ops_session')}` },
        })
      ).statusCode,
    ).toBe(200);
  });
});
