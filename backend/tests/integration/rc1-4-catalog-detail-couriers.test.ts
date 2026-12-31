import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

import { testHostForEmail, testInject } from './_test-host.js';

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

describe('Wave rc1-4 catalog filters, drug detail articles/doctors, hidden product_specialties & couriers', () => {
  let app: FastifyInstance;
  let db: pg.Client;
  let adminPrefix: string;
  let customer: Awaited<ReturnType<typeof loginUser>>;
  let manager: Awaited<ReturnType<typeof loginUser>>;

  let categoryId = '';
  let classificationId = '';
  let dosageFormId = '';
  let manufacturerId = '';
  let specialtyIds: string[] = [];
  let paracetamolId = '';
  let addressId = '';
  let createdProductId = '';
  let createdOrderId = '';
  let createdPaymentId = '';

  beforeAll(async () => {
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();
    adminPrefix = '/api/ops';

    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    db = new Client({ connectionString: adminUrl });
    await db.connect();

    customer = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    manager = await loginUser(app, 'manager@clinicfourteens.local');

    const [catRes, clsRes, formRes, mfgRes, specRes, prodRes, addrRes] = await Promise.all([
      db.query<{ id: string }>(`SELECT id FROM medicine_categories WHERE is_active = true LIMIT 1`),
      db.query<{ id: string }>(`SELECT id FROM drug_classifications WHERE code = 'OBAT_BEBAS' LIMIT 1`),
      db.query<{ id: string }>(`SELECT id FROM dosage_forms WHERE is_active = true LIMIT 1`),
      db.query<{ id: string }>(`SELECT id FROM manufacturers WHERE is_active = true LIMIT 1`),
      db.query<{ id: string }>(`SELECT id FROM doctor_specializations WHERE is_active = true ORDER BY slug ASC LIMIT 2`),
      db.query<{ id: string }>(`SELECT id FROM products WHERE slug = 'paracetamol-500mg' LIMIT 1`),
      db.query<{ id: string }>(`SELECT id FROM user_addresses WHERE user_id = $1 AND postal_code ~ '^1[0-7][0-9]{3}$' LIMIT 1`, [customer.userId]),
    ]);

    categoryId = catRes.rows[0]!.id;
    classificationId = clsRes.rows[0]!.id;
    dosageFormId = formRes.rows[0]!.id;
    manufacturerId = mfgRes.rows[0]!.id;
    specialtyIds = specRes.rows.map((r) => r.id);
    paracetamolId = prodRes.rows[0]!.id;

    if (addrRes.rows[0]) {
      addressId = addrRes.rows[0].id;
    } else {
      const insAddr = await db.query<{ id: string }>(
        `INSERT INTO user_addresses (user_id, label, recipient_name, recipient_phone, province, city, district, postal_code, street_address, is_primary)
         VALUES ($1, 'RC1-4 Test Home', 'Budi Santoso', '081200000999', 'DKI Jakarta', 'Jakarta Selatan', 'Kebayoran Baru', '12190', 'Jl. Sudirman No. 14', false)
         RETURNING id`,
        [customer.userId],
      );
      addressId = insAddr.rows[0]!.id;
    }

    await db.query(`DELETE FROM carts WHERE user_id = $1`, [customer.userId]);
  });

  afterAll(async () => {
    if (createdPaymentId) {
      await db.query(`DELETE FROM payment_transactions WHERE id = $1`, [createdPaymentId]);
    }
    if (createdOrderId) {
      await db.query(
        `UPDATE product_batches pb
         SET reserved_quantity = GREATEST(0, pb.reserved_quantity - oi.quantity)
         FROM order_items oi
         WHERE oi.order_id = $1 AND oi.batch_id = pb.id`,
        [createdOrderId],
      );
      await db.query(`DELETE FROM orders_audit WHERE entity_id = $1`, [createdOrderId]);
      await db.query(`DELETE FROM order_items WHERE order_id = $1`, [createdOrderId]);
      await db.query(`DELETE FROM orders WHERE id = $1`, [createdOrderId]);
    }
    if (createdProductId) {
      await db.query(`DELETE FROM products_audit WHERE entity_id = $1`, [createdProductId]);
      await db.query(`DELETE FROM audit_logs WHERE entity_id = $1`, [createdProductId]);
      await db.query(`DELETE FROM product_specialties WHERE product_id = $1`, [createdProductId]);
      await db.query(`DELETE FROM products WHERE id = $1`, [createdProductId]);
    }
    await db.query(`DELETE FROM carts WHERE user_id = $1`, [customer.userId]);
    await db.query(`DELETE FROM user_addresses WHERE label = 'RC1-4 Test Home' AND user_id = $1`, [customer.userId]);
    await app.close();
    await db.end();
  });

  it('public catalog supports minPriceIdr/maxPriceIdr (422 on invalid), pagination metadata, and hides raw FEFO unit counts', async () => {
    const okRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/pharmacy/products?minPriceIdr=1000&maxPriceIdr=50000&inStock=true&page=1&pageSize=6',
    });
    expect(okRes.statusCode).toBe(200);
    const body = okRes.json() as {
      items: Array<Record<string, unknown>>;
      pagination: { page: number; pageSize: number; totalPages: number; totalItems: number };
      facets: { priceBounds: { minIdr: string; maxIdr: string } };
    };
    expect(body.pagination.page).toBe(1);
    expect(body.pagination.pageSize).toBe(6);
    expect(body.pagination.totalItems).toBeGreaterThanOrEqual(1);
    expect(body.pagination.totalPages).toBeGreaterThanOrEqual(1);
    expect(body.facets.priceBounds).toBeDefined();

    for (const item of body.items) {
      expect(typeof item.stockAvailable).toBe('boolean');
      expect(typeof item.inStock).toBe('boolean');
      expect(item.availableStock).toBeUndefined();
      expect(item.earliestLotCode).toBeUndefined();
      expect(item.earliestExpiryDate).toBeUndefined();
      expect(BigInt(item.priceIdr as string)).toBeGreaterThanOrEqual(1000n);
      expect(BigInt(item.priceIdr as string)).toBeLessThanOrEqual(50000n);
    }

    const badRange = await testInject(app, {
      method: 'GET',
      url: '/api/public/pharmacy/products?minPriceIdr=50000&maxPriceIdr=10000',
    });
    expect(badRange.statusCode).toBe(422);
  });

  it('public drug detail returns related FACT_CHECK/DISEASE_TOPIC articles and paginated doctors without leaking mapping config', async () => {
    const res = await testInject(app, {
      method: 'GET',
      url: '/api/public/pharmacy/paracetamol-500mg?doctorPage=1&doctorPageSize=2',
    });
    expect(res.statusCode).toBe(200);
    const detail = res.json() as {
      recommendedSpecId?: unknown;
      responsibleSpecialtyIds?: unknown;
      productSpecialties?: unknown;
      relatedArticles: Array<{
        slug: string;
        title: string;
        category: string;
        articleTag: string;
        authorName: string;
        publishedAt: string | null;
      }>;
      recommendedSpecialists: Array<{ doctorId: string; fullName: string }>;
      recommendedSpecialistsPagination: {
        page: number;
        pageSize: number;
        totalItems: number;
        totalPages: number;
      };
    };

    // Must not expose internal mapping config
    expect(detail.recommendedSpecId).toBeUndefined();
    expect(detail.responsibleSpecialtyIds).toBeUndefined();
    expect(detail.productSpecialties).toBeUndefined();

    // Related published articles matching demam-nyeri (FACT_CHECK / DISEASE_TOPIC prioritized)
    expect(Array.isArray(detail.relatedArticles)).toBe(true);
    expect(detail.relatedArticles.length).toBeGreaterThanOrEqual(1);
    expect(detail.relatedArticles.length).toBeLessThanOrEqual(6);
    expect(detail.relatedArticles[0]?.articleTag).toBe('FACT_CHECK');
    expect(detail.relatedArticles[0]?.slug).toBeTruthy();
    expect(detail.relatedArticles[0]?.authorName).toBeTruthy();

    // Paginated recommended doctors
    expect(detail.recommendedSpecialistsPagination.page).toBe(1);
    expect(detail.recommendedSpecialistsPagination.pageSize).toBe(2);
    expect(detail.recommendedSpecialistsPagination.totalItems).toBeGreaterThanOrEqual(1);

    const doctorsRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/pharmacy/paracetamol-500mg/doctors?page=1&pageSize=1',
    });
    expect(doctorsRes.statusCode).toBe(200);
    const doctorsBody = doctorsRes.json() as {
      items: Array<{ doctorId: string }>;
      pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
    };
    expect(doctorsBody.items).toHaveLength(1);
    expect(doctorsBody.pagination.pageSize).toBe(1);
  });

  it('admin product create/edit persists product_specialties atomically with audit_logs and enforces 422/RBAC/stealth 404', async () => {
    const slug = `rc1-4-test-drug-${crypto.randomBytes(3).toString('hex')}`;
    const bpomNie = `DBL26${String(Math.floor(10000000 + Math.random() * 89999999))}A1`;

    // Stealth wrong-prefix 404
    const stealthRes = await testInject(app, {
      method: 'POST',
      url: '/api/wrong-prefix-rc14/products',
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: { name: 'Blocked Stealth Product' },
    });
    expect(stealthRes.statusCode).toBe(404);

    // Customer forbidden
    const custRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products`,
      headers: { cookie: cookieHeader(customer.cookies), 'x-csrf-token': customer.csrf },
      payload: { name: 'Blocked Customer Product' },
    });
    expect([403, 404]).toContain(custRes.statusCode);

    // Unknown specialty ID rejected with 422
    const badSpecRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        name: 'RC1-4 Bad Spec Test',
        slug: `${slug}-bad`,
        priceIdr: 15000,
        categoryId,
        classificationId,
        dosageFormId,
        manufacturerId,
        bpomNie,
        bpomIssueDate: '2026-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-RC14-0001',
        responsibleSpecialtyIds: ['00000000-0000-4000-8000-000000009999'],
        status: 'DRAFT',
      },
    });
    expect(badSpecRes.statusCode).toBe(422);

    // Valid create persists product_specialties + audit_logs
    const createRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        name: 'RC1-4 Mapped Medicine',
        slug,
        priceIdr: 19000,
        categoryId,
        classificationId,
        dosageFormId,
        manufacturerId,
        bpomNie,
        bpomIssueDate: '2026-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-RC14-0002',
        responsibleSpecialtyIds: [specialtyIds[0]],
        status: 'DRAFT',
      },
    });
    expect(createRes.statusCode).toBe(201);
    createdProductId = createRes.json().product.id;

    const psRows1 = await db.query<{ specialty_id: string }>(
      `SELECT specialty_id FROM product_specialties WHERE product_id = $1`,
      [createdProductId],
    );
    expect(psRows1.rows.map((r) => r.specialty_id)).toEqual([specialtyIds[0]]);

    // Patch updates product_specialties atomically
    const patchRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/products/${createdProductId}`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: { responsibleSpecialtyIds: specialtyIds },
    });
    expect(patchRes.statusCode).toBe(200);

    const psRows2 = await db.query<{ specialty_id: string }>(
      `SELECT specialty_id FROM product_specialties WHERE product_id = $1 ORDER BY specialty_id`,
      [createdProductId],
    );
    expect(psRows2.rows.map((r) => r.specialty_id).sort()).toEqual([...specialtyIds].sort());

    const auditRes = await db.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE entity_id = $1`,
      [createdProductId],
    );
    expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);

    // Admin detail includes responsibleSpecialtyIds
    const getRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/products/${createdProductId}`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().product.responsibleSpecialtyIds.sort()).toEqual([...specialtyIds].sort());
  });

  it('checkout shipping-rates & orders accept GOSEND and GRAB_EXPRESS with valid DB fees and MinIO logos', async () => {
    const ratesRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/shipping-rates',
      headers: { cookie: cookieHeader(customer.cookies), 'x-csrf-token': customer.csrf },
      payload: { addressId },
    });
    expect(ratesRes.statusCode).toBe(200);
    const options = ratesRes.json().options as Array<{
      code: string;
      courierCode: string;
      providerSlot: string;
      logoObjectKey?: string;
      feeIdr: string;
      available: boolean;
    }>;
    const gosend = options.find((o) => o.code === 'GOSEND');
    const grab = options.find((o) => o.code === 'GRAB_EXPRESS');
    expect(gosend?.available).toBe(true);
    expect(gosend?.logoObjectKey).toBe('brand-logo/gosend.webp');
    expect(BigInt(gosend?.feeIdr ?? '0')).toBeGreaterThan(0n);
    expect(grab?.available).toBe(true);
    expect(grab?.logoObjectKey).toBe('brand-logo/grab-express.webp');
    expect(BigInt(grab?.feeIdr ?? '0')).toBeGreaterThan(0n);

    // Add 1 OTC item and create order via GOSEND with idempotency
    const addCartRes = await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(customer.cookies), 'x-csrf-token': customer.csrf },
      payload: { productId: paracetamolId, quantity: 1 },
    });
    expect(addCartRes.statusCode).toBe(200);

    const idemKey = crypto.randomUUID();
    const orderRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(customer.cookies),
        'x-csrf-token': customer.csrf,
        'idempotency-key': idemKey,
      },
      payload: {
        fulfillmentMode: 'GOSEND',
        addressId,
        paymentMethod: 'QRIS',
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const created = orderRes.json();
    createdOrderId = created.order.id;
    createdPaymentId = created.payment.id;
    expect(created.order.courierCode).toBe('GOSEND');
    expect(BigInt(created.order.shippingFeeIdr)).toBe(BigInt(gosend!.feeIdr));
  });
});
