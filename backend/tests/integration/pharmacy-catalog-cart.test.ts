import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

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

async function loginSeededCustomer(app: FastifyInstance, email: string) {
  const cookies = new Map<string, string>();
  const csrfRes = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
  mergeCookies(cookies, csrfRes.headers['set-cookie']);
  const csrf = cookies.get('cf_csrf') ?? '';

  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { cookie: cookieHeader(cookies), 'x-csrf-token': csrf },
    payload: { email, password: 'ClinicFourteens#2026' },
  });
  expect(loginRes.statusCode).toBe(200);
  mergeCookies(cookies, loginRes.headers['set-cookie']);
  const activeCsrf = cookies.get('cf_csrf') ?? '';
  return { cookies, csrf: activeCsrf, userId: (loginRes.json() as { user: { id: string } }).user.id };
}

describe('M3 Pharmacy Catalog, Product Detail, Wishlist, Cart & OTC Coupon integration', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;

  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };

  let paracetamolId = '';
  let vitaminCId = '';
  let amoxicillinId = '';
  let expiredBatchProductId = '';
  const tempLotCode = 'LOT-202501-9901';
  const tempCouponCode = 'W13TESTFIXED';
  const tempDoctorId = '00000000-0000-4000-8000-000000000000';
  let tempSecondCouponId = '';

  beforeAll(async () => {
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    adminDb = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    budi = await loginSeededCustomer(app, 'budi.santoso@clinicfourteens.local');
    siti = await loginSeededCustomer(app, 'siti.rahma@clinicfourteens.local');

    const prods = await adminDb.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM products WHERE slug IN ('paracetamol-500mg', 'vitamin-c-500mg', 'amoxicillin-500mg', 'ibuprofen-200mg')`,
    );
    const bySlug = new Map(prods.rows.map((r) => [r.slug, r.id]));
    paracetamolId = bySlug.get('paracetamol-500mg')!;
    vitaminCId = bySlug.get('vitamin-c-500mg')!;
    amoxicillinId = bySlug.get('amoxicillin-500mg')!;
    expiredBatchProductId = bySlug.get('ibuprofen-200mg')!;

    // Clean any leftover cart/wishlist for seeded users before tests
    await adminDb.query(`DELETE FROM wishlists WHERE user_id IN ($1, $2)`, [budi.userId, siti.userId]);
    await adminDb.query(`DELETE FROM carts WHERE user_id IN ($1, $2)`, [budi.userId, siti.userId]);

    // Insert an expired batch (expiry_date >= manufacture_date + 6 months, and < today WIB)
    await adminDb.query(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, alert_status)
       VALUES ($1, $2, '2024-01-01', '2025-01-01', 500, 'EXPIRED')
       ON CONFLICT (product_id, batch_lot_code) DO NOTHING`,
      [expiredBatchProductId, tempLotCode],
    );

    // Insert a second active coupon to test max-1-coupon enforcement
    const cRes = await adminDb.query<{ id: string }>(
      `INSERT INTO coupons (code, scope, discount_type, discount_value, min_otc_spend_idr, max_uses, per_user_limit, starts_at, ends_at, is_active)
       VALUES ($1, 'OTC_ONLY', 'FIXED_IDR', 5000, 10000, 100, 1, now() - INTERVAL '1 hour', now() + INTERVAL '1 day', true)
       ON CONFLICT (code) DO UPDATE SET is_active = true
       RETURNING id`,
      [tempCouponCode],
    );
    tempSecondCouponId = cRes.rows[0]!.id;
  });

  afterAll(async () => {
    await adminDb.query(`DELETE FROM wishlists WHERE user_id IN ($1, $2)`, [budi.userId, siti.userId]);
    await adminDb.query(`DELETE FROM carts WHERE user_id IN ($1, $2)`, [budi.userId, siti.userId]);
    await adminDb.query(`DELETE FROM product_batches WHERE product_id = $1 AND batch_lot_code = $2`, [
      expiredBatchProductId,
      tempLotCode,
    ]);
    if (tempSecondCouponId) {
      await adminDb.query(`DELETE FROM coupons WHERE id = $1`, [tempSecondCouponId]);
    }
    await adminDb.end();
    await app.close();
  });

  it('lists published catalog with filters, search by symptom/BPOM NIE, sort, and pagination <= 24 cap', async () => {
    // Reject pageSize > 24
    const badPage = await app.inject({ method: 'GET', url: '/api/public/pharmacy?pageSize=25' });
    expect(badPage.statusCode).toBe(422);

    // Filter by category + OBAT_BEBAS
    const filtered = await app.inject({
      method: 'GET',
      url: '/api/public/pharmacy?category=demam-nyeri&classification=OBAT_BEBAS&inStock=true',
    });
    expect(filtered.statusCode).toBe(200);
    const body = filtered.json() as {
      items: Array<{ slug: string; classification: { code: string }; inStock: boolean; stockAvailable: boolean; availableStock?: number; priceIdr: string; bpomNie: string }>;
      facets: { categories: unknown[]; classifications: unknown[]; dosageForms: unknown[] };
      pagination: { page: number; pageSize: number; total: number; totalItems: number; totalPages: number };
    };
    expect(body.items.length).toBeGreaterThanOrEqual(1);
    expect(body.items.every((i) => i.classification.code === 'OBAT_BEBAS' && i.inStock === true && i.stockAvailable === true)).toBe(true);
    expect(body.items.every((i) => i.availableStock === undefined)).toBe(true);
    expect(body.facets.categories.length).toBeGreaterThan(0);
    expect(body.facets.classifications.length).toBe(3);
    expect(body.facets.dosageForms.length).toBeGreaterThan(0);
    expect(BANNED_COPY_RE.test(filtered.body)).toBe(false);

    // Search by BPOM NIE
    const byNie = await app.inject({ method: 'GET', url: '/api/public/pharmacy?q=DBL2514000110A1' });
    expect(byNie.statusCode).toBe(200);
    expect((byNie.json() as { items: Array<{ slug: string }> }).items.map((i) => i.slug)).toContain('paracetamol-500mg');

    // Search by symptom/category text
    const bySymptom = await app.inject({ method: 'GET', url: '/api/public/pharmacy?q=batuk' });
    expect(bySymptom.statusCode).toBe(200);
    expect((bySymptom.json() as { items: Array<{ slug: string }> }).items.length).toBeGreaterThanOrEqual(1);

    // Sort price_asc
    const sorted = await app.inject({ method: 'GET', url: '/api/public/pharmacy?sort=price_asc&pageSize=24' });
    expect(sorted.statusCode).toBe(200);
    const prices = (sorted.json() as { items: Array<{ priceIdr: string }> }).items.map((i) => BigInt(i.priceIdr));
    for (let i = 1; i < prices.length; i++) {
      expect(prices[i]!).toBeGreaterThanOrEqual(prices[i - 1]!);
    }

    // Expired batch (500 units) MUST NOT be counted on Ibuprofen; public catalog card hides raw count
    const ibuCard = (sorted.json() as { items: Array<{ slug: string; availableStock?: number; stockAvailable: boolean }> }).items.find(
      (i) => i.slug === 'ibuprofen-200mg',
    );
    expect(ibuCard).toBeDefined();
    expect(ibuCard!.stockAvailable).toBe(true);
    expect(ibuCard!.availableStock).toBeUndefined();

    const expectedIbuStockRes = await adminDb.query<{ available: string }>(
      `SELECT COALESCE(SUM(b.quantity - b.reserved_quantity), 0)::text AS available
       FROM product_batches b
       JOIN products p ON p.id = b.product_id
       WHERE p.slug = 'ibuprofen-200mg'
         AND b.expiry_date > (now() AT TIME ZONE 'Asia/Jakarta')::date
         AND (b.quantity - b.reserved_quantity) > 0`,
    );
    const expectedIbuStock = Number(expectedIbuStockRes.rows[0]?.available ?? 0);
    const ibuDetailRes = await app.inject({ method: 'GET', url: '/api/public/pharmacy/ibuprofen-200mg' });
    expect(ibuDetailRes.statusCode).toBe(200);
    expect((ibuDetailRes.json() as { availableStock: number }).availableStock).toBe(expectedIbuStock);
  });

  it('returns full provenance, 7 clinical fields, earliest unexpired batch, and discounted specialists on OBAT_KERAS', async () => {
    const unknown = await app.inject({ method: 'GET', url: '/api/public/pharmacy/does-not-exist-xyz' });
    expect(unknown.statusCode).toBe(404);

    // Obat Bebas Terbatas detail (Ibuprofen) excludes expired batch
    const terbatasRes = await app.inject({ method: 'GET', url: '/api/public/pharmacy/ibuprofen-200mg' });
    expect(terbatasRes.statusCode).toBe(200);
    const terbatas = terbatasRes.json() as Record<string, unknown> & {
      earliestExpiryLabel?: string;
      earliestExpiryDate?: string | null;
      earliestBatch: { batchLotCode?: string; expiryDate: string; expiryLabel?: string } | null;
      manufacturer: { companyName: string; city: string; country: string };
      bpomNie: string;
      isObatTerbatas: boolean;
      isObatKeras: boolean;
    };
    expect(terbatas.bpomNie).toHaveLength(15);
    expect(terbatas.cpobCertRef).toBeTruthy();
    expect(terbatas.manufacturer.country).toBe('Indonesia');
    expect(terbatas.isObatTerbatas).toBe(true);
    expect(terbatas.isObatKeras).toBe(false);
    expect(terbatas.earliestBatch?.batchLotCode).toBeUndefined();
    expect(terbatas.earliestExpiryLabel).toMatch(/^Expiry: [A-Z][a-z]{2} \d{4}$/);
    expect(terbatasRes.body).not.toContain(tempLotCode);
    for (const field of [
      'activeIngredients',
      'indications',
      'targetSymptoms',
      'dosageAdministration',
      'contraindications',
      'sideEffects',
      'storageConditions',
    ]) {
      expect(typeof terbatas[field]).toBe('string');
      expect((terbatas[field] as string).length).toBeGreaterThan(0);
    }

    // Obat Keras detail (Amoxicillin) returns matching discounted specialists
    const kerasRes = await app.inject({ method: 'GET', url: '/api/public/pharmacy/amoxicillin-500mg' });
    expect(kerasRes.statusCode).toBe(200);
    const keras = kerasRes.json() as {
      isObatKeras: boolean;
      recommendedSpecialists: Array<{
        doctorId: string;
        fullName: string;
        generalChatFeeIdr: string;
        obatKerasChatFeeIdr: string;
        availabilityStatus: string;
      }>;
    };
    expect(keras.isObatKeras).toBe(true);
    expect(keras.recommendedSpecialists.length).toBeGreaterThanOrEqual(1);
    const doc = keras.recommendedSpecialists[0]!;
    expect(BigInt(doc.obatKerasChatFeeIdr)).toBeLessThanOrEqual(BigInt(doc.generalChatFeeIdr));
    expect(doc.availabilityStatus).toBeNull();
    expect(doc.doctorId).not.toBe(tempDoctorId);
  });

  it('enforces CSRF, fails closed on OBAT_KERAS cart additions, and rejects BOPLA extra fields', async () => {
    // Missing CSRF must fail with 403
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies) },
      payload: { productId: paracetamolId, quantity: 1 },
    });
    expect(noCsrf.statusCode).toBe(403);

    // Direct OBAT_KERAS add fails closed (403)
    const kerasAdd = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: amoxicillinId, quantity: 1 },
    });
    expect(kerasAdd.statusCode).toBe(403);
    expect((kerasAdd.json() as { error: string }).error).toBe('OBAT_KERAS_REQUIRES_RX');

    // Tampered price/prescriptionId rejected by strict Zod BOPLA DTO (422)
    const tamperedAdd = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: {
        productId: amoxicillinId,
        quantity: 1,
        priceIdr: 1,
        prescriptionId: '11111111-1111-4111-8111-111111111111',
      },
    });
    expect(tamperedAdd.statusCode).toBe(422);

    // Cart must remain empty
    const cartCheck = await app.inject({
      method: 'GET',
      url: '/api/cart',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(cartCheck.headers['cache-control']).toBe('no-store, private');
    expect((cartCheck.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it('caps OTC cart quantities against live unexpired FEFO stock and blocks cross-user mutations', async () => {
    // Paracetamol has 25 unexpired units in seed
    const overStock = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: paracetamolId, quantity: 30 },
    });
    expect(overStock.statusCode).toBe(422);
    expect((overStock.json() as { message: string }).message).toContain('25');

    // Add 3 Paracetamol (Rp 12.000 x 3 = Rp 36.000)
    const added = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: paracetamolId, quantity: 3 },
    });
    expect(added.statusCode).toBe(200);
    const budiItem = (added.json() as { items: Array<{ itemId: string; lineTotalIdr: string }> }).items[0]!;
    expect(budiItem.lineTotalIdr).toBe('36000');

    // Cross-user PATCH & DELETE return uniform 404
    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/cart/items/${budiItem.itemId}`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: { quantity: 1 },
    });
    expect(crossPatch.statusCode).toBe(404);

    const crossDel = await app.inject({
      method: 'DELETE',
      url: `/api/cart/items/${budiItem.itemId}`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(crossDel.statusCode).toBe(404);

    // Update qty beyond stock fails with exact available count
    const patchOver = await app.inject({
      method: 'PATCH',
      url: `/api/cart/items/${budiItem.itemId}`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { quantity: 26 },
    });
    expect(patchOver.statusCode).toBe(422);
    expect((patchOver.json() as { message: string }).message).toContain('25');
  });

  it('manages wishlist with canMoveToCart strictly true for in-stock OTC and 404 on cross-user delete', async () => {
    const addOtc = await app.inject({
      method: 'POST',
      url: '/api/account/wishlist',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: vitaminCId },
    });
    expect(addOtc.statusCode).toBe(201);

    // Idempotent duplicate insert
    const addDup = await app.inject({
      method: 'POST',
      url: '/api/account/wishlist',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: vitaminCId },
    });
    expect(addDup.statusCode).toBe(201);

    const addRx = await app.inject({
      method: 'POST',
      url: '/api/account/wishlist',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: amoxicillinId },
    });
    expect(addRx.statusCode).toBe(201);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/account/wishlist',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.headers['cache-control']).toBe('no-store, private');
    const items = (listRes.json() as { items: Array<{ productId: string; canMoveToCart: boolean; isObatKeras: boolean }> }).items;
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.productId === vitaminCId)?.canMoveToCart).toBe(true);
    expect(items.find((i) => i.productId === amoxicillinId)?.canMoveToCart).toBe(false);

    // Cross-user delete returns 404
    const crossDel = await app.inject({
      method: 'DELETE',
      url: `/api/account/wishlist/${vitaminCId}`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(crossDel.statusCode).toBe(404);

    // Owner delete succeeds
    const ownerDel = await app.inject({
      method: 'DELETE',
      url: `/api/account/wishlist/${amoxicillinId}`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(ownerDel.statusCode).toBe(200);
  });

  it('enforces OTC-only single coupon rules, min spend, and rejects pure OBAT_KERAS carts', async () => {
    // Budi currently has 3x Paracetamol (Rp 36.000 < min Rp 50.000)
    const belowMin = await app.inject({
      method: 'POST',
      url: '/api/cart/coupon',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { code: 'sehatotc10' },
    });
    expect(belowMin.statusCode).toBe(422);

    // Add 2x Vitamin C (Rp 25.000 x 2 = Rp 50.000 -> total OTC Rp 86.000)
    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: vitaminCId, quantity: 2 },
    });

    const applied = await app.inject({
      method: 'POST',
      url: '/api/cart/coupon',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { code: 'sehatotc10' },
    });
    expect(applied.statusCode).toBe(200);
    const appliedBody = applied.json() as {
      otcSubtotalIdr: string;
      couponDiscountIdr: string;
      grandSubtotalIdr: string;
      appliedCoupon: { code: string } | null;
    };
    expect(appliedBody.otcSubtotalIdr).toBe('86000');
    expect(appliedBody.couponDiscountIdr).toBe('8600');
    expect(appliedBody.grandSubtotalIdr).toBe('77400');
    expect(appliedBody.appliedCoupon?.code).toBe('SEHATOTC10');

    // Second coupon blocked (max 1 per cart)
    const secondCoupon = await app.inject({
      method: 'POST',
      url: '/api/cart/coupon',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { code: tempCouponCode },
    });
    expect(secondCoupon.statusCode).toBe(409);

    // Remove coupon
    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/cart/coupon',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(removed.statusCode).toBe(200);
    expect((removed.json() as { appliedCoupon: null; couponDiscountIdr: string }).appliedCoupon).toBeNull();
    expect((removed.json() as { couponDiscountIdr: string }).couponDiscountIdr).toBe('0');

    // Pure OBAT_KERAS cart (simulated directly in DB to verify FR-21 guard) rejects coupon with 422
    const sitiCartRes = await adminDb.query<{ id: string }>(
      `INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO UPDATE SET updated_at = now() RETURNING id`,
      [siti.userId],
    );
    const sitiCartId = sitiCartRes.rows[0]!.id;
    await adminDb.query(
      `INSERT INTO cart_items (cart_id, product_id, quantity, is_rx_locked) VALUES ($1, $2, 1, true)`,
      [sitiCartId, amoxicillinId],
    );
    const rxOnlyCoupon = await app.inject({
      method: 'POST',
      url: '/api/cart/coupon',
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: { code: 'SEHATOTC10' },
    });
    expect(rxOnlyCoupon.statusCode).toBe(422);
    expect((rxOnlyCoupon.json() as { message: string }).message).toMatch(/OTC/i);
  });

  it('includes published product routes in sitemap-data while excluding admin prefix', async () => {
    const sitemapRes = await app.inject({ method: 'GET', url: '/api/public/sitemap-data' });
    expect(sitemapRes.statusCode).toBe(200);
    const body = sitemapRes.json() as { products: Array<{ slug: string }> };
    expect(body.products.some((p) => p.slug === 'paracetamol-500mg')).toBe(true);
    expect(sitemapRes.body).not.toContain('/api/ops');
    expect(sitemapRes.body).not.toContain('/doctor/workspace');
  });
});
