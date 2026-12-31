import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DemoSafePaymentAdapter } from '../../src/adapters/payment-gateway.adapter.js';
import { signPrescriptionEd25519 } from '../../src/security/crypto.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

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

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function buildMultipartForm(fields: Record<string, string>, files: Array<{ name: string; filename: string; contentType: string; data: Buffer }>) {
  const boundary = `----cf-boundary-${crypto.randomBytes(8).toString('hex')}`;
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        'utf8',
      ),
    );
  }
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(f.data);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

describe('Wave 1.4: Path A E-Prescription, FEFO checkout, webhooks, unpaid cancel & verified reviews', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const paymentAdapter = new DemoSafePaymentAdapter();

  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };
  let drAndi: { cookies: Map<string, string>; csrf: string; userId: string };
  let managerId = '';

  let paracetamolId = '';
  let vitaminCId = '';
  let amoxicillinId = '';
  let fefoProductId = '';
  let fefoEarlyBatchId = '';
  let fefoLateBatchId = '';
  let couponId = '';
  let testCouponCode = '';
  const createdOrderIds: string[] = [];
  const createdRxIds: string[] = [];
  const createdConsultIds: string[] = [];
  const createdReviewIds: string[] = [];
  const createdProductIds: string[] = [];
  let savedSeededBatches: Array<{ id: string; quantity: number; reserved_quantity: number }> = [];

  async function seedPrescription(opts: {
    patientId: string;
    status?: string;
    expired?: boolean;
    tamperSig?: boolean;
    kycVerified?: boolean;
    qty?: number;
  }): Promise<string> {
    const consultRes = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
       VALUES ($1, $2, 'OBAT_KERAS_DISCOUNTED', 35000, 'CLOSED_DUAL')
       RETURNING id`,
      [opts.patientId, drAndi.userId],
    );
    const consultId = consultRes.rows[0]!.id;
    createdConsultIds.push(consultId);

    const snapshot = {
      patientId: opts.patientId,
      doctor: {
        id: drAndi.userId,
        fullName: 'dr. Andi Wijaya',
        specialty: 'Dokter Umum',
        strNumber: '3111100123456701',
        sipNumber: 'SIP/C14/DU/2026/001',
      },
      items: [{ productId: amoxicillinId, prescribedQty: opts.qty ?? 1 }],
    };
    const signed = signPrescriptionEd25519(snapshot, process.env.RX_SIGNING_PRIVATE_KEY_V1!, 'rx-v1');
    const sig = opts.tamperSig ? Buffer.from('invalid-sig').toString('base64') : signed.signatureBase64;
    const issuedAt = opts.expired ? new Date(Date.now() - 8 * 86400_000) : new Date();
    const expiresAt = opts.expired
      ? new Date(Date.now() - 1 * 86400_000)
      : new Date(Date.now() + 7 * 86400_000);

    const rxRes = await adminDb.query<{ id: string }>(
      `INSERT INTO e_prescriptions (
         pickup_ref_id, consultation_session_id, doctor_id, patient_id,
         has_obat_keras, clinical_notes, canonical_snapshot, signature_ed25519,
         signing_key_id, status, issued_at, expires_at, kyc_verified_at
       ) VALUES ($1,$2,$3,$4,true,'Take after meals.',$5::jsonb,$6,'rx-v1',$7::rx_status_enum,$8::timestamptz,$9::timestamptz,$10::timestamptz)
       RETURNING id`,
      [
        `RX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        consultId,
        drAndi.userId,
        opts.patientId,
        JSON.stringify(snapshot),
        sig,
        opts.status ?? 'ISSUED_SIGNED',
        issuedAt.toISOString(),
        expiresAt.toISOString(),
        opts.kycVerified ? new Date().toISOString() : null,
      ],
    );
    const rxId = rxRes.rows[0]!.id;
    createdRxIds.push(rxId);

    await adminDb.query(
      `INSERT INTO e_prescription_items (prescription_id, product_id, prescribed_qty, dosage_instructions)
       VALUES ($1, $2, $3, '3x1 capsule after meals')`,
      [rxId, amoxicillinId, opts.qty ?? 1],
    );
    return rxId;
  }

  beforeAll(async () => {
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    adminDb = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    budi = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    siti = await loginUser(app, 'siti.rahma@clinicfourteens.local');
    drAndi = await loginUser(app, 'dr.andi@clinicfourteens.local');

    const mgrRes = await adminDb.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'manager@clinicfourteens.local'`,
    );
    managerId = mgrRes.rows[0]!.id;

    const prods = await adminDb.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM products WHERE slug IN ('paracetamol-500mg', 'vitamin-c-500mg', 'amoxicillin-500mg')`,
    );
    const bySlug = new Map(prods.rows.map((r) => [r.slug, r.id]));
    paracetamolId = bySlug.get('paracetamol-500mg')!;
    vitaminCId = bySlug.get('vitamin-c-500mg')!;
    amoxicillinId = bySlug.get('amoxicillin-500mg')!;

    const batchSnap = await adminDb.query<{ id: string; quantity: number; reserved_quantity: number }>(
      `SELECT id, quantity, reserved_quantity FROM product_batches WHERE product_id IN ($1, $2, $3)`,
      [paracetamolId, vitaminCId, amoxicillinId],
    );
    savedSeededBatches = batchSnap.rows;

    await adminDb.query(`DELETE FROM carts WHERE user_id IN ($1, $2, $3)`, [
      budi.userId,
      siti.userId,
      drAndi.userId,
    ]);

    // Dedicated FEFO test product with TWO valid batches (early batch qty 2, late batch qty 1)
    const refRows = await adminDb.query<{
      cat_id: string;
      cls_id: string;
      form_id: string;
      mfg_id: string;
    }>(
      `SELECT
         (SELECT id FROM medicine_categories WHERE slug = 'demam-nyeri' LIMIT 1) AS cat_id,
         (SELECT id FROM drug_classifications WHERE code = 'OBAT_BEBAS' LIMIT 1) AS cls_id,
         (SELECT id FROM dosage_forms WHERE bpom_code = '10' LIMIT 1) AS form_id,
         (SELECT id FROM manufacturers LIMIT 1) AS mfg_id`,
    );
    const r = refRows.rows[0]!;
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const fefoNie = `DBL2599${String(Math.floor(1000 + Math.random() * 8999))}10A1`;
    const fefoProdRes = await adminDb.query<{ id: string }>(
      `INSERT INTO products (
         slug, name, price_idr, category_id, classification_id, dosage_form_id, manufacturer_id,
         bpom_nie, bpom_issue_date, bpom_valid_until, cpob_cert_ref,
         active_ingredients, indications, target_symptoms, dosage_administration,
         contraindications, side_effects, storage_conditions, status
       ) VALUES ($1,$2,20000,$3,$4,$5,$6,$7,$8,$9,'CPOB-ID-2025-9901',
         'Active Test','Indications','Symptoms','Dosage','None','None','Dry place','PUBLISHED')
       RETURNING id`,
      [
        `fefo-test-${suffix.toLowerCase()}`,
        `FEFO Test Med ${suffix}`,
        r.cat_id,
        r.cls_id,
        r.form_id,
        r.mfg_id,
        fefoNie,
        addDaysIso(-200),
        addDaysIso(900),
      ],
    );
    fefoProductId = fefoProdRes.rows[0]!.id;
    createdProductIds.push(fefoProductId);

    const earlyBatch = await adminDb.query<{ id: string }>(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, alert_status)
       VALUES ($1, 'LOT-202601-9001', $2, $3, 2, 'EXPIRING_90D') RETURNING id`,
      [fefoProductId, addDaysIso(-210), addDaysIso(30)],
    );
    fefoEarlyBatchId = earlyBatch.rows[0]!.id;

    const lateBatch = await adminDb.query<{ id: string }>(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, alert_status)
       VALUES ($1, 'LOT-202602-9002', $2, $3, 1, 'OK') RETURNING id`,
      [fefoProductId, addDaysIso(-60), addDaysIso(400)],
    );
    fefoLateBatchId = lateBatch.rows[0]!.id;

    testCouponCode = `W14OTC${suffix}`;
    const cRes = await adminDb.query<{ id: string }>(
      `INSERT INTO coupons (code, scope, discount_type, discount_value, max_discount_idr, min_otc_spend_idr, max_uses, per_user_limit, starts_at, ends_at, is_active)
       VALUES ($1, 'OTC_ONLY', 'PERCENTAGE', 10, 50000, 20000, 100, 5, now() - INTERVAL '1 hour', now() + INTERVAL '2 days', true)
       RETURNING id`,
      [testCouponCode],
    );
    couponId = cRes.rows[0]!.id;
  });

  afterAll(async () => {
    // Cleanup non-audit records (audit tables are INSERT-only for clinic_app and kept intact)
    await adminDb.query(`DELETE FROM carts WHERE user_id IN ($1, $2, $3)`, [
      budi.userId,
      siti.userId,
      drAndi.userId,
    ]);
    if (createdReviewIds.length > 0) {
      await adminDb.query(`DELETE FROM product_reviews WHERE id = ANY($1::uuid[])`, [createdReviewIds]);
    }
    if (createdOrderIds.length > 0) {
      await adminDb.query(`DELETE FROM payment_reconciliation_alerts WHERE target_id = ANY($1::uuid[])`, [createdOrderIds]);
      await adminDb.query(`DELETE FROM payment_transactions WHERE target_id = ANY($1::uuid[])`, [createdOrderIds]);
      await adminDb.query(`DELETE FROM coupon_redemptions WHERE order_id = ANY($1::uuid[])`, [createdOrderIds]);
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdRxIds.length > 0) {
      await adminDb.query(`DELETE FROM e_prescriptions WHERE id = ANY($1::uuid[])`, [createdRxIds]);
    }
    if (createdConsultIds.length > 0) {
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [createdConsultIds]);
    }
    if (couponId) {
      await adminDb.query(`DELETE FROM coupons WHERE id = $1`, [couponId]);
    }
    if (createdProductIds.length > 0) {
      await adminDb.query(`DELETE FROM product_batches WHERE product_id = ANY($1::uuid[])`, [createdProductIds]);
      await adminDb.query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [createdProductIds]);
    }
    for (const b of savedSeededBatches) {
      await adminDb.query(
        `UPDATE product_batches SET quantity = $2, reserved_quantity = $3 WHERE id = $1`,
        [b.id, b.quantity, b.reserved_quantity],
      );
    }
    await adminDb.query(
      `UPDATE products p
       SET avg_rating = COALESCE((SELECT ROUND(AVG(rating)::numeric, 2) FROM product_reviews pr WHERE pr.product_id = p.id), 0),
           review_count = (SELECT COUNT(*)::int FROM product_reviews pr WHERE pr.product_id = p.id)
       WHERE p.id IN ($1, $2)`,
      [paracetamolId, vitaminCId],
    );
    await adminDb.end();
    await app.close();
  });

  it('prevents concurrent overselling and reserves earliest valid FEFO batch first', async () => {
    // fefoProduct has 2 units in early batch + 1 unit in late batch = 3 total
    // Budi requests 2 units, Siti requests 2 units simultaneously -> exactly ONE succeeds (201), one fails (409)
    await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: fefoProductId, quantity: 2 },
    });
    await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: { productId: fefoProductId, quantity: 2 },
    });

    const [resA, resB] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: '/api/checkout/orders',
        headers: {
          cookie: cookieHeader(budi.cookies),
          'x-csrf-token': budi.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
      }),
      testInject(app, {
        method: 'POST',
        url: '/api/checkout/orders',
        headers: {
          cookie: cookieHeader(siti.cookies),
          'x-csrf-token': siti.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
      }),
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort();
    expect(statuses).toEqual([201, 409]);

    const winnerRes = resA.statusCode === 201 ? resA : resB;
    const winnerBody = winnerRes.json() as { order: { id: string } };
    createdOrderIds.push(winnerBody.order.id);

    // Earliest expiring batch must have been allocated first (reserved_quantity = 2, late batch = 0)
    const allocRes = await adminDb.query<{ batch_id: string; quantity: number }>(
      `SELECT batch_id, quantity FROM order_items WHERE order_id = $1`,
      [winnerBody.order.id],
    );
    expect(allocRes.rows).toHaveLength(1);
    expect(allocRes.rows[0]!.batch_id).toBe(fefoEarlyBatchId);
    expect(allocRes.rows[0]!.quantity).toBe(2);

    const lateCheck = await adminDb.query<{ reserved_quantity: number }>(
      `SELECT reserved_quantity FROM product_batches WHERE id = $1`,
      [fefoLateBatchId],
    );
    expect(lateCheck.rows[0]!.reserved_quantity).toBe(0);

    // Clear loser's cart
    const loser = resA.statusCode === 201 ? siti : budi;
    await testInject(app, {
      method: 'DELETE',
      url: '/api/cart',
      headers: { cookie: cookieHeader(loser.cookies), 'x-csrf-token': loser.csrf },
    });

    // Cancel winner's unpaid order to release FEFO stock cleanly
    const winner = resA.statusCode === 201 ? budi : siti;
    const cancelRes = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${winnerBody.order.id}/cancel-unpaid`,
      headers: { cookie: cookieHeader(winner.cookies), 'x-csrf-token': winner.csrf },
    });
    expect(cancelRes.statusCode).toBe(200);
    const earlyAfter = await adminDb.query<{ reserved_quantity: number }>(
      `SELECT reserved_quantity FROM product_batches WHERE id = $1`,
      [fefoEarlyBatchId],
    );
    expect(earlyAfter.rows[0]!.reserved_quantity).toBe(0);
  });

  it('enforces Idempotency-Key replay safety and rejects mutated payload reuse with 409', async () => {
    await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: paracetamolId, quantity: 1 },
    });

    const key = crypto.randomUUID();
    const first = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': key,
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json() as { order: { id: string; orderRef: string } };
    createdOrderIds.push(firstBody.order.id);

    // Exact replay returns identical order without double-reserving
    const replay = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': key,
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    expect(replay.statusCode).toBe(201);
    expect((replay.json() as { order: { id: string } }).order.id).toBe(firstBody.order.id);

    // Mutated body with same key -> 409 Conflict
    const mutated = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': key,
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'BCA_VA' },
    });
    expect(mutated.statusCode).toBe(409);

    // Cross-user GET returns uniform 404
    const crossGet = await testInject(app, {
      method: 'GET',
      url: `/api/account/orders/${firstBody.order.id}`,
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    expect(crossGet.statusCode).toBe(404);
  });

  it('enforces Path A E-Prescription guards, locks qty, applies OTC-only coupon, settles PAID & blocks post-paid cancel', async () => {
    const expiredRx = await seedPrescription({ patientId: budi.userId, expired: true, kycVerified: true });
    const tamperedRx = await seedPrescription({ patientId: budi.userId, tamperSig: true, kycVerified: true });
    const pickupRx = await seedPrescription({ patientId: budi.userId, status: 'ACTIVE_PICKUP', kycVerified: true });
    const noKycRx = await seedPrescription({ patientId: budi.userId, kycVerified: false });
    const validRx = await seedPrescription({ patientId: budi.userId, kycVerified: true, qty: 1 });

    // Non-owned probe -> uniform 404
    const crossRx = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${validRx}/add-to-cart`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(crossRx.statusCode).toBe(404);

    // Expired -> 422
    const expRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${expiredRx}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(expRes.statusCode).toBe(422);

    // Tampered Ed25519 signature -> 403
    const tampRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${tamperedRx}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(tampRes.statusCode).toBe(403);

    // ACTIVE_PICKUP -> 409
    const pickRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${pickupRx}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(pickRes.statusCode).toBe(409);

    // Missing kyc_verified_at on Obat Keras -> 403 KYC_REQUIRED
    const kycRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${noKycRx}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(kycRes.statusCode).toBe(403);
    expect((kycRes.json() as { error: string }).error).toBe('KYC_REQUIRED');

    // Valid KYC-verified Rx adds locked item to cart
    const addRxRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${validRx}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(addRxRes.statusCode).toBe(200);

    // Add companion OTC item (4x Vitamin C = Rp 100.000) alongside Amoxicillin (Rp 28.000)
    await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { productId: vitaminCId, quantity: 4 },
    });

    const cartRes = await testInject(app, {
      method: 'GET',
      url: '/api/cart',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    const cartItems = (cartRes.json() as { items: Array<{ itemId: string; isRxLocked: boolean }> }).items;
    const rxCartLine = cartItems.find((i) => i.isRxLocked)!;

    // PATCH raising quantity on locked Rx item MUST fail (422)
    const raiseRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/cart/items/${rxCartLine.itemId}`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { quantity: 2 },
    });
    expect(raiseRes.statusCode).toBe(422);

    // Apply 10% OTC coupon -> discounts Rp 10.000 (10% of Rp 100.000 OTC only, NOT Rp 12.800)
    const couponRes = await testInject(app, {
      method: 'POST',
      url: '/api/cart/coupon',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { code: testCouponCode },
    });
    expect(couponRes.statusCode).toBe(200);
    expect((couponRes.json() as { couponDiscountIdr: string }).couponDiscountIdr).toBe('10000');

    // Create order & confirm payment
    const orderRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    expect(orderRes.statusCode).toBe(201);
    const created = orderRes.json() as {
      order: { id: string; couponDiscountIdr: string; grandTotalIdr: string };
      payment: { id: string };
    };
    createdOrderIds.push(created.order.id);
    expect(created.order.couponDiscountIdr).toBe('10000');
    expect(created.order.grandTotalIdr).toBe('118000'); // 100k - 10k + 28k + 0

    // Settle payment
    const confirmRes = await testInject(app, {
      method: 'POST',
      url: `/api/payments/${created.payment.id}/confirm`,
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
    });
    expect(confirmRes.statusCode).toBe(200);
    expect((confirmRes.json() as { orderStatus: string }).orderStatus).toBe('PAID_PROCESSING');

    // Verify Rx transitioned permanently to CONSUMED_ONLINE
    const rxAfter = await adminDb.query<{ status: string }>(
      `SELECT status FROM e_prescriptions WHERE id = $1`,
      [validRx],
    );
    expect(rxAfter.rows[0]!.status).toBe('CONSUMED_ONLINE');

    // Verify audits committed with status = SUCCESS
    const ordAudit = await adminDb.query<{ status: string }>(
      `SELECT status FROM orders_audit WHERE entity_id = $1 AND action = 'ORDER_PAID_CONFIRMED'`,
      [created.order.id],
    );
    expect(ordAudit.rows[0]?.status).toBe('SUCCESS');

    const cpnAudit = await adminDb.query<{ status: string }>(
      `SELECT status FROM coupons_audit WHERE entity_id = $1 AND action = 'COUPON_REDEEMED'`,
      [couponId],
    );
    expect(cpnAudit.rows[0]?.status).toBe('SUCCESS');

    // Post-paid cancel MUST fail with 409
    const postPaidCancel = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${created.order.id}/cancel-unpaid`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(postPaidCancel.statusCode).toBe(409);

    // Wave 1.4 regression: unpaid order CANCEL explicitly reverts a still-valid <7d Path A Rx to ISSUED_SIGNED
    const cancelRxId = await seedPrescription({ patientId: budi.userId, kycVerified: true, qty: 1 });
    const addCancelRx = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${cancelRxId}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(addCancelRx.statusCode).toBe(200);
    const cancelOrdRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    expect(cancelOrdRes.statusCode).toBe(201);
    const cancelOrd = cancelOrdRes.json() as { order: { id: string } };
    createdOrderIds.push(cancelOrd.order.id);
    const cancelUnpaidRes = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${cancelOrd.order.id}/cancel-unpaid`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(cancelUnpaidRes.statusCode).toBe(200);
    const rxRevertedOnCancel = await adminDb.query<{ status: string }>(
      `SELECT status FROM e_prescriptions WHERE id = $1`,
      [cancelRxId],
    );
    expect(rxRevertedOnCancel.rows[0]!.status).toBe('ISSUED_SIGNED');
  });

  it('verifies HMAC webhooks, deduplicates replays, rejects bad/stale sigs & raises late-callback alert', async () => {
    // 1. Create an order for webhook settlement + replay dedup
    await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: { productId: paracetamolId, quantity: 1 },
    });
    const ord1Res = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'BCA_VA' },
    });
    const ord1 = ord1Res.json() as { order: { id: string }; payment: { id: string } };
    createdOrderIds.push(ord1.order.id);

    const ts = String(Math.floor(Date.now() / 1000));
    const eventId = `evt_${crypto.randomBytes(6).toString('hex')}`;
    const rawBody = JSON.stringify({ eventId, paymentId: ord1.payment.id, status: 'PAID' });

    // Invalid signature -> 401
    const badSig = await testInject(app, {
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-cf-timestamp': ts,
        'x-cf-signature': 'a'.repeat(64),
      },
      payload: rawBody,
    });
    expect(badSig.statusCode).toBe(401);

    // Stale > 5 min timestamp -> 401
    const staleTs = String(Math.floor(Date.now() / 1000) - 360);
    const staleSig = paymentAdapter.signWebhook(rawBody, staleTs);
    const staleRes = await testInject(app, {
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-cf-timestamp': staleTs,
        'x-cf-signature': staleSig,
      },
      payload: rawBody,
    });
    expect(staleRes.statusCode).toBe(401);

    // Valid webhook settles order
    const goodSig = paymentAdapter.signWebhook(rawBody, ts);
    const settled = await testInject(app, {
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-cf-timestamp': ts,
        'x-cf-signature': goodSig,
      },
      payload: rawBody,
    });
    expect(settled.statusCode).toBe(200);
    expect((settled.json() as { outcome: string }).outcome).toBe('SETTLED');

    // Replay duplicate eventId -> 200 deduplicated no-op
    const replay = await testInject(app, {
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-cf-timestamp': ts,
        'x-cf-signature': goodSig,
      },
      payload: rawBody,
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { deduplicated: boolean }).deduplicated).toBe(true);

    // 2. Late webhook after lazy 24h PAYMENT_EXPIRED logs PAYMENT_RECONCILIATION_ALERT + CONFLICT audit + notifies ADMIN_MANAGER
    const rxId = await seedPrescription({ patientId: siti.userId, kycVerified: true });
    await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/add-to-cart`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    const lateOrdRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    const lateOrd = lateOrdRes.json() as { order: { id: string }; payment: { id: string } };
    createdOrderIds.push(lateOrd.order.id);

    // Backdate payment_expires_at in DB to trigger lazy 24h expiry
    await adminDb.query(
      `UPDATE orders SET payment_expires_at = now() - INTERVAL '1 hour' WHERE id = $1`,
      [lateOrd.order.id],
    );
    const expiredRead = await testInject(app, {
      method: 'GET',
      url: `/api/account/orders/${lateOrd.order.id}`,
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    expect((expiredRead.json() as { status: string }).status).toBe('PAYMENT_EXPIRED');

    // Linked still-valid (< 7d) Rx reverted back to ISSUED_SIGNED
    const rxReverted = await adminDb.query<{ status: string }>(
      `SELECT status FROM e_prescriptions WHERE id = $1`,
      [rxId],
    );
    expect(rxReverted.rows[0]!.status).toBe('ISSUED_SIGNED');

    // Send verified late callback
    const lateEvent = `evt_late_${crypto.randomBytes(6).toString('hex')}`;
    const lateBody = JSON.stringify({ eventId: lateEvent, paymentId: lateOrd.payment.id, status: 'PAID' });
    const lateTs = String(Math.floor(Date.now() / 1000));
    const lateSig = paymentAdapter.signWebhook(lateBody, lateTs);
    const lateWh = await testInject(app, {
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-cf-timestamp': lateTs,
        'x-cf-signature': lateSig,
      },
      payload: lateBody,
    });
    expect(lateWh.statusCode).toBe(200);
    expect((lateWh.json() as { outcome: string }).outcome).toBe('RECONCILIATION_ALERT');

    const alertRes = await adminDb.query<{ status: string }>(
      `SELECT status FROM payment_reconciliation_alerts WHERE target_id = $1`,
      [lateOrd.order.id],
    );
    expect(alertRes.rows).toHaveLength(1);
    expect(alertRes.rows[0]!.status).toBe('OPEN');

    const conflictAudit = await adminDb.query<{ status: string }>(
      `SELECT status FROM orders_audit WHERE entity_id = $1 AND status = 'CONFLICT'`,
      [lateOrd.order.id],
    );
    expect(conflictAudit.rows.length).toBeGreaterThanOrEqual(1);

    const mgrAlert = await adminDb.query<{ id: string }>(
      `SELECT id FROM notifications WHERE user_id = $1 AND category = 'RECONCILIATION' LIMIT 1`,
      [managerId],
    );
    expect(mgrAlert.rows.length).toBeGreaterThanOrEqual(1);
  });

  it('enforces COMPLETED-only verified reviews, converts PNG to .webp, blocks renamed SVG & duplicates, and exposes Doctor badge', async () => {
    // Doctor places personal OTC order
    await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { productId: paracetamolId, quantity: 1 },
    });
    const docOrdRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        cookie: cookieHeader(drAndi.cookies),
        'x-csrf-token': drAndi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { fulfillmentMode: 'CLINIC_SELF_PICKUP', paymentMethod: 'QRIS' },
    });
    const docOrd = docOrdRes.json() as { order: { id: string }; payment: { id: string } };
    createdOrderIds.push(docOrd.order.id);

    await testInject(app, {
      method: 'POST',
      url: `/api/payments/${docOrd.payment.id}/confirm`,
      headers: {
        cookie: cookieHeader(drAndi.cookies),
        'x-csrf-token': drAndi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
    });

    const itemRes = await adminDb.query<{ id: string }>(
      `SELECT id FROM order_items WHERE order_id = $1 LIMIT 1`,
      [docOrd.order.id],
    );
    const orderItemId = itemRes.rows[0]!.id;

    // Review before COMPLETED -> 409
    const earlyRev = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${docOrd.order.id}/items/${orderItemId}/review`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { rating: 5, comment: 'Great packaging and quick delivery service.' },
    });
    expect(earlyRev.statusCode).toBe(409);

    // Move order to DELIVERED then call confirm-received -> COMPLETED
    await adminDb.query(`UPDATE orders SET status = 'DELIVERED' WHERE id = $1`, [docOrd.order.id]);
    const recvRes = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${docOrd.order.id}/confirm-received`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
    });
    expect(recvRes.statusCode).toBe(200);
    expect((recvRes.json() as { status: string }).status).toBe('COMPLETED');

    // Renamed SVG must fail with 422
    const svgForm = buildMultipartForm(
      { rating: '5', comment: 'Attempting upload with disguised vector file.' },
      [
        {
          name: 'photos',
          filename: 'photo.png',
          contentType: 'image/png',
          data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        },
      ],
    );
    const svgRes = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${docOrd.order.id}/items/${orderItemId}/review`,
      headers: {
        cookie: cookieHeader(drAndi.cookies),
        'x-csrf-token': drAndi.csrf,
        'content-type': svgForm.contentType,
      },
      payload: svgForm.payload,
    });
    expect(svgRes.statusCode).toBe(422);

    // Valid PNG photo converts cleanly to .webp
    const validPng = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 198, g: 231, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const goodForm = buildMultipartForm(
      { rating: '5', comment: 'Verified genuine product with clean unexpired batch seal.' },
      [{ name: 'photos', filename: 'seal.png', contentType: 'image/png', data: validPng }],
    );
    const okRev = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${docOrd.order.id}/items/${orderItemId}/review`,
      headers: {
        cookie: cookieHeader(drAndi.cookies),
        'x-csrf-token': drAndi.csrf,
        'content-type': goodForm.contentType,
      },
      payload: goodForm.payload,
    });
    expect(okRev.statusCode).toBe(201);
    const revBody = okRev.json() as { id: string; photoUrls: string[] };
    createdReviewIds.push(revBody.id);
    expect(revBody.photoUrls).toHaveLength(1);
    expect(revBody.photoUrls[0]).toMatch(/^\/api\/public\/reviews\/media\/[0-9a-f-]+\.webp$/);

    // Pending moderation media returns 404 to public visitors and 200 (no-store + nosniff) to owner
    const publicPendingRes = await testInject(app, { method: 'GET', url: revBody.photoUrls[0]! });
    expect(publicPendingRes.statusCode).toBe(404);

    const ownerPendingRes = await testInject(app, {
      method: 'GET',
      url: revBody.photoUrls[0]!,
      headers: { cookie: cookieHeader(drAndi.cookies) },
    });
    expect(ownerPendingRes.statusCode).toBe(200);
    expect(ownerPendingRes.headers['content-type']).toBe('image/webp');
    expect(ownerPendingRes.headers['x-content-type-options']).toBe('nosniff');
    expect(ownerPendingRes.headers['content-security-policy']).toBe("default-src 'none'");
    expect(ownerPendingRes.headers['cache-control']).toBe('no-store, private');

    // Duplicate review on same order_item_id -> 409
    const dupRev = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${docOrd.order.id}/items/${orderItemId}/review`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { rating: 4, comment: 'Duplicate review attempt should fail cleanly.' },
    });
    expect(dupRev.statusCode).toBe(409);

    // Product detail includes verified review with Doctor badge & zero email/PII
    const detailRes = await testInject(app, { method: 'GET', url: '/api/public/pharmacy/paracetamol-500mg' });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json() as {
      reviewCount: number;
      reviews: Array<{ isDoctorBadge: boolean; isVerifiedPurchase: boolean; reviewerName: string }>;
    };
    expect(detail.reviewCount).toBeGreaterThanOrEqual(1);
    const doctorReview = detail.reviews.find((r) => r.reviewerName.includes('Andi'));
    expect(doctorReview?.isDoctorBadge).toBe(true);
    expect(doctorReview?.isVerifiedPurchase).toBe(true);
    expect(detailRes.body).not.toContain('dr.andi@clinicfourteens.local');
  });
});
