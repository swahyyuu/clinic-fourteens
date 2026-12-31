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

function getSetCookies(header: string | string[] | undefined): string[] {
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function parseCookieHeader(list: string[]): string {
  const map = new Map<string, string>();
  for (const raw of list) {
    const first = raw.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0) map.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function mergeCookies(existing: string, incoming: string[]): string {
  const map = new Map<string, string>();
  for (const part of existing.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq > 0) map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
  }
  for (const raw of incoming) {
    const first = raw.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0) map.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function randomBpomNie(prefix: 'DBL' | 'DTL' | 'DKL'): string {
  const d = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0');
  return `${prefix}25${d(3)}${d(3)}${d(2)}A1`;
}

describe('Wave rc2-3 — Obat Bebas Terbatas Weekly Quota, FOR UPDATE Race Lock & E-Rx Anti-Bypass', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const runId = crypto.randomUUID().slice(0, 8);
  const createdUserIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdRxIds: string[] = [];
  const createdConsultIds: string[] = [];

  let managerCookie = '';
  let managerCsrf = '';
  let doctorCookie = '';
  let doctorCsrf = '';
  let doctorUserId = '';
  let terbatasClassId = '';
  let bebasClassId = '';
  let kerasClassId = '';
  let catId = '';
  let formId = '';
  let mfgId = '';
  let specId = '';
  let testTerbatasProdId = '';
  let testTerbatasSlug = '';
  let testBebasProdId = '';

  async function createSessionForHost(host: string, email: string, password: string) {
    const origin = `http://${host}`;
    const csrfRes = await app.inject({ method: 'GET', url: '/api/auth/csrf', headers: { host } });
    const csrfCookies = getSetCookies(csrfRes.headers['set-cookie']);
    const csrf = (csrfRes.json() as { csrfToken: string }).csrfToken;
    const cookie0 = parseCookieHeader(csrfCookies);
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host, origin, cookie: cookie0, 'x-csrf-token': csrf },
      payload: { email, password },
    });
    expect(loginRes.statusCode, `login on ${host} for ${email}`).toBe(200);
    const mergedCookie = mergeCookies(cookie0, getSetCookies(loginRes.headers['set-cookie']));
    const rotatedCsrfMatch = mergedCookie.match(/(?:^|;\s*)cf_csrf=([^;]+)/);
    const rotatedCsrf =
      rotatedCsrfMatch?.[1] ?? (loginRes.json() as { csrfToken?: string }).csrfToken ?? csrf;
    return {
      cookie: mergedCookie,
      csrf: rotatedCsrf,
    };
  }

  async function createTestCustomer(suffix: string) {
    const { hashPassword } = await import('../../src/security/password.js');
    const email = `rc23-${suffix}-${runId}@clinicfourteens.test`;
    const password = 'StrongPass#2026';
    const pwHash = await hashPassword(password);
    const res = await adminDb.query<{ id: string }>(
      `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
       VALUES ($1, $2, '081200009999', 'CUSTOMER', 'ACTIVE', $3, now())
       RETURNING id`,
      [email, `RC23 Customer ${suffix}`, pwHash],
    );
    const userId = res.rows[0]!.id;
    createdUserIds.push(userId);
    const session = await createSessionForHost('shop.localhost', email, password);
    return { userId, email, ...session };
  }

  beforeAll(async () => {
    resetEnvCacheForTests();
    const adminUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!adminUrl) throw new Error('DATABASE_ADMIN_URL or DATABASE_URL is required');
    adminDb = new Client({ connectionString: adminUrl });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    // Load master data IDs
    const classes = await adminDb.query<{ id: string; code: string }>('SELECT id, code FROM drug_classifications');
    terbatasClassId = classes.rows.find((r) => r.code === 'OBAT_BEBAS_TERBATAS')!.id;
    bebasClassId = classes.rows.find((r) => r.code === 'OBAT_BEBAS')!.id;
    kerasClassId = classes.rows.find((r) => r.code === 'OBAT_KERAS')!.id;
    catId = (await adminDb.query<{ id: string }>('SELECT id FROM medicine_categories LIMIT 1')).rows[0]!.id;
    formId = (await adminDb.query<{ id: string }>('SELECT id FROM dosage_forms LIMIT 1')).rows[0]!.id;
    mfgId = (await adminDb.query<{ id: string }>('SELECT id FROM manufacturers LIMIT 1')).rows[0]!.id;
    specId = (await adminDb.query<{ id: string }>('SELECT id FROM doctor_specializations LIMIT 1')).rows[0]!.id;

    // Seed login for ops manager & doctor
    const mgrSess = await createSessionForHost('ops.localhost', 'manager@clinicfourteens.local', 'ClinicFourteens#2026');
    managerCookie = mgrSess.cookie;
    managerCsrf = mgrSess.csrf;

    const docSess = await createSessionForHost('doctor.localhost', 'dr.andi@clinicfourteens.local', 'ClinicFourteens#2026');
    doctorCookie = docSess.cookie;
    doctorCsrf = docSess.csrf;
    doctorUserId = (
      await adminDb.query<{ id: string }>(`SELECT id FROM users WHERE email = 'dr.andi@clinicfourteens.local'`)
    ).rows[0]!.id;

    // Create dedicated test OBAT_BEBAS_TERBATAS product with weeklyMaxQtyPerAccount = 2
    testTerbatasSlug = `rc23-terbatas-${runId}`;
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/ops/products',
      headers: {
        host: 'ops.localhost',
        origin: 'http://ops.localhost',
        cookie: managerCookie,
        'x-csrf-token': managerCsrf,
      },
      payload: {
        name: `RC23 Terbatas ${runId}`,
        slug: testTerbatasSlug,
        priceIdr: 20000,
        categoryId: catId,
        classificationId: terbatasClassId,
        dosageFormId: formId,
        manufacturerId: mfgId,
        bpomNie: randomBpomNie('DTL'),
        bpomIssueDate: '2026-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-RC23-0001',
        activeIngredients: 'Test ingredient 100 mg',
        indications: 'Test indications',
        targetSymptoms: 'Test symptoms',
        dosageAdministration: 'Test dosage',
        contraindications: 'Test contraindications',
        sideEffects: 'Test side effects',
        storageConditions: 'Store below 30C',
        status: 'PUBLISHED',
        weeklyMaxQtyPerAccount: '2',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json() as { product: { id: string; weeklyMaxQtyPerAccount: number } };
    expect(createdBody.product.weeklyMaxQtyPerAccount).toBe(2);
    testTerbatasProdId = createdBody.product.id;
    createdProductIds.push(testTerbatasProdId);

    // Add healthy unexpired batch
    const batchRes = await adminDb.query<{ id: string }>(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, alert_status)
       VALUES ($1, 'LOT-202606-9001', '2026-01-01', '2028-12-31', 50, 'OK')
       RETURNING id`,
      [testTerbatasProdId],
    );
    expect(batchRes.rows[0]?.id).toBeTruthy();

    testBebasProdId = (
      await adminDb.query<{ id: string }>(
        `SELECT p.id FROM products p JOIN drug_classifications dc ON dc.id = p.classification_id
         WHERE dc.code = 'OBAT_BEBAS' AND p.status = 'PUBLISHED' LIMIT 1`,
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    if (createdRxIds.length > 0) {
      await adminDb.query(`DELETE FROM e_prescription_items WHERE prescription_id = ANY($1::uuid[])`, [createdRxIds]);
      await adminDb.query(`DELETE FROM e_prescriptions WHERE id = ANY($1::uuid[])`, [createdRxIds]);
    }
    if (createdOrderIds.length > 0) {
      await adminDb.query(`DELETE FROM payment_transactions WHERE target_type = 'ORDER' AND target_id = ANY($1::uuid[])`, [createdOrderIds]);
      await adminDb.query(`DELETE FROM order_items WHERE order_id = ANY($1::uuid[])`, [createdOrderIds]);
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdConsultIds.length > 0) {
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [createdConsultIds]);
    }
    if (createdUserIds.length > 0) {
      await adminDb.query(`DELETE FROM orders_audit WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM products_audit WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM live_chat_audit WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM carts WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM idempotency_keys WHERE actor_id = ANY($1::text[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM orders WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
    if (createdProductIds.length > 0) {
      await adminDb.query(`DELETE FROM cart_items WHERE product_id = ANY($1::uuid[])`, [createdProductIds]);
      await adminDb.query(`DELETE FROM order_items WHERE product_id = ANY($1::uuid[])`, [createdProductIds]);
      await adminDb.query(`DELETE FROM product_specialties WHERE product_id = ANY($1::uuid[])`, [createdProductIds]);
      await adminDb.query(`DELETE FROM product_batches WHERE product_id = ANY($1::uuid[])`, [createdProductIds]);
      await adminDb.query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [createdProductIds]);
    }
    await app.close();
    await adminDb.end();
  });

  it('enforces ops.* host gating & rejects non-null weeklyMaxQtyPerAccount on OBAT_BEBAS and OBAT_KERAS', async () => {
    // shop.localhost and doctor.localhost must return uniform 404
    for (const host of ['shop.localhost', 'doctor.localhost']) {
      const res = await app.inject({ method: 'GET', url: '/api/ops/products', headers: { host } });
      expect(res.statusCode).toBe(404);
    }

    // Reject non-null quota on OBAT_BEBAS and OBAT_KERAS
    for (const [clsId, prefix] of [
      [bebasClassId, 'DBL'],
      [kerasClassId, 'DKL'],
    ] as const) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/ops/products',
        headers: {
          host: 'ops.localhost',
          origin: 'http://ops.localhost',
          cookie: managerCookie,
          'x-csrf-token': managerCsrf,
        },
        payload: {
          name: `Bad Quota ${prefix} ${runId}`,
          priceIdr: 15000,
          categoryId: catId,
          classificationId: clsId,
          dosageFormId: formId,
          manufacturerId: mfgId,
          bpomNie: randomBpomNie(prefix),
          bpomIssueDate: '2026-01-01',
          bpomValidUntil: '2030-01-01',
          cpobCertRef: 'CPOB-BAD-01',
          status: 'DRAFT',
          weeklyMaxQtyPerAccount: '3',
        },
      });
      expect(res.statusCode).toBe(422);
    }

    // Check audit record persisted for our created product
    const auditRes = await adminDb.query<{ action: string; after_state: { weeklyMaxQtyPerAccount?: number } }>(
      `SELECT action, after_state FROM products_audit WHERE entity_id = $1 AND action = 'PRODUCT_CREATED' LIMIT 1`,
      [testTerbatasProdId],
    );
    expect(auditRes.rows[0]?.after_state?.weeklyMaxQtyPerAccount).toBe(2);

    // Public visitor sees weeklyQuotaLimit only (never weeklyQuotaUsed/Remaining)
    const publicRes = await app.inject({
      method: 'GET',
      url: `/api/public/pharmacy/${testTerbatasSlug}`,
      headers: { host: 'shop.localhost' },
    });
    expect(publicRes.statusCode).toBe(200);
    const pubJson = publicRes.json() as Record<string, unknown>;
    expect(pubJson.weeklyQuotaLimit).toBe(2);
    expect(pubJson.weeklyQuotaUsed).toBeUndefined();
    expect(pubJson.weeklyQuotaRemaining).toBeUndefined();

    // Suppress unused variable warnings
    expect(specId).toBeTruthy();
    expect(testBebasProdId).toBeTruthy();
  });

  it('allows 2 separate orders of qty 1 when cap is 2, blocks 3rd unit, releases cancelled/expired & >7d orders', async () => {
    const cust = await createTestCustomer('quota-orders');

    // Order #1: qty 1
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
          payload: { productId: testTerbatasProdId, quantity: 1 },
        })
      ).statusCode,
    ).toBe(200);

    const o1 = await app.inject({
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cust.cookie,
        'x-csrf-token': cust.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    expect(o1.statusCode).toBe(201);
    const o1Id = (o1.json() as { order: { id: string } }).order.id;
    createdOrderIds.push(o1Id);

    // Order #2: qty 1 in a SEPARATE order (proves NO order-count limit!)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
          payload: { productId: testTerbatasProdId, quantity: 1 },
        })
      ).statusCode,
    ).toBe(200);

    const o2 = await app.inject({
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cust.cookie,
        'x-csrf-token': cust.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    expect(o2.statusCode).toBe(201);
    const o2Id = (o2.json() as { order: { id: string } }).order.id;
    createdOrderIds.push(o2Id);

    // Authenticated product detail shows 2 used, 0 remaining, no-store
    const authDetail = await app.inject({
      method: 'GET',
      url: `/api/public/pharmacy/${testTerbatasSlug}`,
      headers: { host: 'shop.localhost', cookie: cust.cookie },
    });
    expect(authDetail.statusCode).toBe(200);
    expect(authDetail.headers['cache-control']).toContain('no-store');
    const detailJson = authDetail.json() as {
      weeklyQuotaLimit: number;
      weeklyQuotaUsed: number;
      weeklyQuotaRemaining: number;
      weeklyQuotaNextAvailableAt: string;
    };
    expect(detailJson.weeklyQuotaLimit).toBe(2);
    expect(detailJson.weeklyQuotaUsed).toBe(2);
    expect(detailJson.weeklyQuotaRemaining).toBe(0);
    expect(detailJson.weeklyQuotaNextAvailableAt).toBeTruthy();

    // 3rd unit in 7 days MUST be blocked with WEEKLY_QUOTA_EXCEEDED
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
      payload: { productId: testTerbatasProdId, quantity: 1 },
    });
    expect(blocked.statusCode).toBe(409);
    const blockedJson = blocked.json() as { code: string; limit: number; used: number; remaining: number; nextAvailableAt: string };
    expect(blockedJson.code).toBe('WEEKLY_QUOTA_EXCEEDED');
    expect(blockedJson.limit).toBe(2);
    expect(blockedJson.used).toBe(2);
    expect(blockedJson.remaining).toBe(0);
    expect(blockedJson.nextAvailableAt).toBeTruthy();

    // Cancelling unpaid order #2 releases 1 unit immediately
    await adminDb.query(`UPDATE orders SET status = 'CANCELLED_UNPAID' WHERE id = $1`, [o2Id]);
    const retryAfterCancel = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
      payload: { productId: testTerbatasProdId, quantity: 1 },
    });
    expect(retryAfterCancel.statusCode).toBe(200);

    // Aging order #1 past 7 days releases its unit too (now 0 used)
    await adminDb.query(`UPDATE orders SET status = 'COMPLETED', created_at = now() - INTERVAL '8 days' WHERE id = $1`, [o1Id]);
    const detailAfterAge = await app.inject({
      method: 'GET',
      url: `/api/public/pharmacy/${testTerbatasSlug}`,
      headers: { host: 'shop.localhost', cookie: cust.cookie },
    });
    expect((detailAfterAge.json() as { weeklyQuotaUsed: number; weeklyQuotaRemaining: number }).weeklyQuotaUsed).toBe(0);
    expect((detailAfterAge.json() as { weeklyQuotaRemaining: number }).weeklyQuotaRemaining).toBe(2);
  });

  it('prevents concurrent checkout race via FOR UPDATE lock and preserves paid orders when quota is lowered', async () => {
    const cust = await createTestCustomer('race-lock');

    // Add qty 2 directly to two separate checkout requests? Use a single cart item or direct checkout race:
    // Create 1 existing PAID order of qty 1 first, then race 2 checkouts? Actually a user has 1 cart;
    // simulate concurrent cart add of qty 2 + qty 2 simultaneously!
    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
        payload: { productId: testTerbatasProdId, quantity: 2 },
      }),
      app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
        payload: { productId: testTerbatasProdId, quantity: 2 },
      }),
    ]);
    const statuses = [r1.statusCode, r2.statusCode].sort();
    expect(statuses).toEqual([200, 409]);

    // Checkout the allowed qty 2 and mark PAID_PROCESSING
    const checkoutRes = await app.inject({
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cust.cookie,
        'x-csrf-token': cust.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const paidOrderId = (checkoutRes.json() as { order: { id: string } }).order.id;
    createdOrderIds.push(paidOrderId);
    await adminDb.query(`UPDATE orders SET status = 'PAID_PROCESSING', paid_at = now() WHERE id = $1`, [paidOrderId]);

    // Paid Finality: Admin lowers quota from 2 -> 1
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/ops/products/${testTerbatasProdId}`,
      headers: {
        host: 'ops.localhost',
        origin: 'http://ops.localhost',
        cookie: managerCookie,
        'x-csrf-token': managerCsrf,
      },
      payload: { weeklyMaxQtyPerAccount: '1' },
    });
    expect(patchRes.statusCode).toBe(200);

    // Existing PAID order MUST remain untouched!
    const paidCheck = await adminDb.query<{ status: string }>(`SELECT status FROM orders WHERE id = $1`, [paidOrderId]);
    expect(paidCheck.rows[0]?.status).toBe('PAID_PROCESSING');

    // Future addition blocked (2 used >= new cap 1)
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
      payload: { productId: testTerbatasProdId, quantity: 1 },
    });
    expect(blocked.statusCode).toBe(409);
    expect((blocked.json() as { code: string; limit: number; used: number }).code).toBe('WEEKLY_QUOTA_EXCEEDED');
    expect((blocked.json() as { limit: number }).limit).toBe(1);
    expect((blocked.json() as { used: number }).used).toBe(2);

    // Restore quota to 2 for any later assertions
    await app.inject({
      method: 'PATCH',
      url: `/api/ops/products/${testTerbatasProdId}`,
      headers: {
        host: 'ops.localhost',
        origin: 'http://ops.localhost',
        cookie: managerCookie,
        'x-csrf-token': managerCsrf,
      },
      payload: { weeklyMaxQtyPerAccount: '2' },
    });
  });

  it('blocks E-Prescription attachment/issuance on OBAT_BEBAS_TERBATAS with 422 E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS', async () => {
    const cust = await createTestCustomer('erx-block');

    // 1. Cart add with prescriptionId -> 422
    const cartAddRx = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
      payload: { productId: testTerbatasProdId, quantity: 1, prescriptionId: crypto.randomUUID() },
    });
    expect(cartAddRx.statusCode).toBe(422);
    expect((cartAddRx.json() as { code: string }).code).toBe('E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS');

    // 2. Legit add -> cart patch with prescriptionId -> 422
    const legitAdd = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
      payload: { productId: testTerbatasProdId, quantity: 1 },
    });
    expect(legitAdd.statusCode).toBe(200);
    const itemId = (legitAdd.json() as { items: Array<{ itemId: string }> }).items[0]!.itemId;

    const cartPatchRx = await app.inject({
      method: 'PATCH',
      url: `/api/cart/items/${itemId}`,
      headers: { host: 'shop.localhost', origin: 'http://shop.localhost', cookie: cust.cookie, 'x-csrf-token': cust.csrf },
      payload: { quantity: 1, prescriptionId: crypto.randomUUID() },
    });
    expect(cartPatchRx.statusCode).toBe(422);
    expect((cartPatchRx.json() as { code: string }).code).toBe('E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS');

    // 3. Checkout with prescriptionId -> 422
    const checkoutRx = await app.inject({
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cust.cookie,
        'x-csrf-token': cust.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        fulfillmentMode: 'CLINIC_SELF_PICKUP',
        paymentMethod: 'QRIS',
        prescriptionId: crypto.randomUUID(),
      },
    });
    expect(checkoutRx.statusCode).toBe(422);
    expect((checkoutRx.json() as { code: string }).code).toBe('E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS');

    // 4. Doctor E-Prescription issuance with OBAT_BEBAS_TERBATAS -> 422
    const consultRes = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status, started_at)
       VALUES ($1, $2, 'GENERAL', 50000, 'CLOSED_DUAL', now())
       RETURNING id`,
      [cust.userId, doctorUserId],
    );
    const consultId = consultRes.rows[0]!.id;
    createdConsultIds.push(consultId);

    const docRxRes = await app.inject({
      method: 'POST',
      url: '/api/doctor/prescriptions',
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: doctorCookie,
        'x-csrf-token': doctorCsrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        consultationSessionId: consultId,
        items: [
          {
            productId: testTerbatasProdId,
            prescribedQty: 1,
            dosageInstructions: 'Take once daily after food.',
          },
        ],
      },
    });
    expect(docRxRes.statusCode).toBe(422);
    expect((docRxRes.json() as { code: string }).code).toBe('E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS');

    // 5. Path A unlock (POST /api/prescriptions/:id/add-to-cart) for a legacy/forged Rx containing OBAT_BEBAS_TERBATAS -> 422
    const { signPrescriptionEd25519 } = await import('../../src/security/crypto.js');
    const rxId = crypto.randomUUID();
    const pickupRef = `RX-TST-${runId}`;
    const snapshot = {
      prescription_id: rxId,
      pickup_ref_id: pickupRef,
      consultation_session_id: consultId,
      patient_user_id: cust.userId,
      doctor_user_id: doctorUserId,
      items: [{ productId: testTerbatasProdId, prescribedQty: 1 }],
    };
    const signed = signPrescriptionEd25519(snapshot, process.env.RX_SIGNING_PRIVATE_KEY_V1!, 'rx-v1');
    await adminDb.query(
      `INSERT INTO e_prescriptions (
         id, pickup_ref_id, consultation_session_id, doctor_id, patient_id,
         has_obat_keras, canonical_snapshot, signature_ed25519, signing_key_id,
         status, issued_at, expires_at
       ) VALUES ($1,$2,$3,$4,$5,false,$6::jsonb,$7,$8,'ISSUED_SIGNED',now(),now() + INTERVAL '7 days')`,
      [rxId, pickupRef, consultId, doctorUserId, cust.userId, JSON.stringify(snapshot), signed.signatureBase64, signed.keyId],
    );
    createdRxIds.push(rxId);
    await adminDb.query(
      `INSERT INTO e_prescription_items (prescription_id, product_id, prescribed_qty, dosage_instructions)
       VALUES ($1,$2,1,'Take once daily')`,
      [rxId, testTerbatasProdId],
    );

    const pathARes = await app.inject({
      method: 'POST',
      url: `/api/prescriptions/${rxId}/add-to-cart`,
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cust.cookie,
        'x-csrf-token': cust.csrf,
      },
    });
    expect(pathARes.statusCode).toBe(422);
    expect((pathARes.json() as { code: string }).code).toBe('E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS');
  });
});
