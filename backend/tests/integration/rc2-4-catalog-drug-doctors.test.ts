import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testHostForEmail, testInject } from './_test-host.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

if (!process.env.RX_SIGNING_PRIVATE_KEY_V1 || !process.env.RX_SIGNING_PUBLIC_KEY_V1) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.RX_SIGNING_PRIVATE_KEY_V1 = privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString();
  process.env.RX_SIGNING_PUBLIC_KEY_V1 = publicKey
    .export({ type: 'spki', format: 'pem' })
    .toString();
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

async function loginUser(app: FastifyInstance, email: string) {
  const host = testHostForEmail(email);
  const cookies = new Map<string, string>();
  const csrfRes = await testInject(app, { method: 'GET', url: '/api/auth/csrf', headers: { host } });
  mergeCookies(cookies, csrfRes.headers['set-cookie']);
  const csrf = cookies.get('cf_csrf') ?? '';

  const loginRes = await testInject(app, {
    method: 'POST',
    url: '/api/auth/login',
    headers: { host, origin: `http://${host}`, cookie: cookieHeader(cookies), 'x-csrf-token': csrf },
    payload: { email, password: 'ClinicFourteens#2026' },
  });
  expect(loginRes.statusCode).toBe(200);
  mergeCookies(cookies, loginRes.headers['set-cookie']);
  return {
    cookies,
    csrf: cookies.get('cf_csrf') ?? '',
    userId: (loginRes.json() as { user: { id: string } }).user.id,
  };
}

describe('Wave rc2-4 catalog expiry privacy, multi-specialty doctors & verified review gate', () => {
  let app: FastifyInstance;
  let db: pg.Client;
  let customer: Awaited<ReturnType<typeof loginUser>>;
  let manager: Awaited<ReturnType<typeof loginUser>>;
  let paracetamolId = '';
  let specialties: Array<{ id: string; slug: string }> = [];

  beforeAll(async () => {
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    db = new Client({ connectionString: adminUrl });
    await db.connect();

    customer = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    manager = await loginUser(app, 'manager@clinicfourteens.local');

    const [prodRes, specRes] = await Promise.all([
      db.query<{ id: string }>(`SELECT id FROM products WHERE slug = 'paracetamol-500mg' LIMIT 1`),
      db.query<{ id: string; slug: string }>(
        `SELECT DISTINCT ds.id, ds.slug
         FROM doctor_specializations ds
         JOIN doctor_profiles dp ON dp.specialization_id = ds.id
         JOIN users u ON u.id = dp.user_id
         WHERE u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         ORDER BY ds.slug ASC
         LIMIT 2`,
      ),
    ]);
    paracetamolId = prodRes.rows[0]!.id;
    specialties = specRes.rows;
  });

  afterAll(async () => {
    await app.close();
    await db.end();
  });

  it('public pharmacy detail exposes friendly expiry label and omits internal lot/batch codes while ops.* retains lot codes', async () => {
    const pubRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/pharmacy/paracetamol-500mg',
      headers: { host: 'shop.localhost' },
    });
    expect(pubRes.statusCode).toBe(200);
    const pubRaw = pubRes.body;
    const pubJson = pubRes.json() as {
      earliestExpiryLabel?: string;
      earliestExpiryDate?: string | null;
      earliestBatch?: {
        batchLotCode?: string;
        expiryDate?: string;
        expiryLabel?: string;
      } | null;
    };

    expect(pubJson.earliestExpiryLabel).toMatch(/^(Expiry: [A-Z][a-z]{2} \d{4}|Expiry unavailable)$/);
    expect(pubJson.earliestBatch?.batchLotCode).toBeUndefined();
    expect(pubRaw).not.toMatch(/LOT-[0-9]{6}-[0-9]{4}/);

    const opsRes = await testInject(app, {
      method: 'GET',
      url: `/api/ops/products/${paracetamolId}`,
      headers: {
        host: 'ops.localhost',
        cookie: cookieHeader(manager.cookies),
      },
    });
    expect(opsRes.statusCode).toBe(200);
    const opsJson = opsRes.json() as { product: { batches: Array<{ batchLotCode: string }> } };
    expect(opsJson.product.batches.length).toBeGreaterThanOrEqual(1);
    expect(opsJson.product.batches[0]!.batchLotCode).toMatch(/^LOT-[0-9]{6}-[0-9]{4}$/);
  });

  it('public doctors API accepts multi-value specialty slugs and specialtyIds while keeping visitor online privacy intact', async () => {
    expect(specialties.length).toBeGreaterThanOrEqual(2);
    const slugs = specialties.map((s) => s.slug);
    const ids = specialties.map((s) => s.id);

    const slugRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors?specialty=${encodeURIComponent(slugs.join(','))}&onlineNow=true`,
      headers: { host: 'shop.localhost' },
    });
    expect(slugRes.statusCode).toBe(200);
    const slugBody = slugRes.json() as {
      viewerAuthenticated: boolean;
      items: Array<{
        specialization: { slug: string };
        onlineBadgeVisible: boolean;
        availabilityStatus: string | null;
        activeChatCount: number | null;
      }>;
    };
    expect(slugBody.viewerAuthenticated).toBe(false);
    expect(slugBody.items.length).toBeGreaterThanOrEqual(2);
    const returnedSlugs = new Set(slugBody.items.map((d) => d.specialization.slug));
    for (const s of slugs) expect(returnedSlugs.has(s)).toBe(true);
    for (const doc of slugBody.items) {
      expect(slugs).toContain(doc.specialization.slug);
      expect(doc.onlineBadgeVisible).toBe(false);
      expect(doc.availabilityStatus).toBeNull();
      expect(doc.activeChatCount).toBeNull();
    }

    const uuidRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors?specialtyIds=${encodeURIComponent(ids[0]!)}`,
      headers: { host: 'shop.localhost' },
    });
    expect(uuidRes.statusCode).toBe(200);
    const uuidBody = uuidRes.json() as { items: Array<{ specialization: { slug: string } }> };
    expect(uuidBody.items.length).toBeGreaterThanOrEqual(1);
    for (const doc of uuidBody.items) {
      expect(doc.specialization.slug).toBe(slugs[0]);
    }

    const invalidUuidRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/doctors?specialtyIds=not-a-uuid',
      headers: { host: 'shop.localhost' },
    });
    expect(invalidUuidRes.statusCode).toBe(422);
  });

  it('keeps server verified-purchase review submission gate intact for non-purchasers', async () => {
    const fakeOrderId = crypto.randomUUID();
    const fakeItemId = crypto.randomUUID();
    const res = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${fakeOrderId}/items/${fakeItemId}/review`,
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(customer.cookies),
        'x-csrf-token': customer.csrf,
      },
      payload: {
        rating: 5,
        comment: 'Attempting review without owning a completed order.',
      },
    });
    expect(res.statusCode).toBe(404);
  });
});
