import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyPickupQrPayload } from '../../src/modules/prescriptions-kyc/helpers.js';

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

describe('Wave 1.6: M4 E-Prescriptions, Account-Bound KTP/Face KYC, Path B Pickup Slip QR & FEFO Restoration', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let sweepExpiredPrescriptions: (now?: Date) => Promise<number>;
  let validFaceDataUrl = '';

  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };
  let drAndi: { cookies: Map<string, string>; csrf: string; userId: string };
  let drMaya: { cookies: Map<string, string>; csrf: string; userId: string };
  let adminManager: { cookies: Map<string, string>; csrf: string; userId: string };

  let amoxicillinId = '';
  let paracetamolId = '';
  let budiConsultId = '';
  let sitiConsultId = '';
  let createdRxIds: string[] = [];
  const createdConsultIds: string[] = [];
  const boundUserIdsToReset: string[] = [];
  const createdBatchIds: string[] = [];
  const savedBatchReserved = new Map<string, number>();

  beforeAll(async () => {
    const faceBuf = await sharp({
      create: { width: 24, height: 24, channels: 3, background: { r: 212, g: 246, b: 255 } },
    })
      .jpeg()
      .toBuffer();
    validFaceDataUrl = `data:image/jpeg;base64,${faceBuf.toString('base64')}`;

    const [{ buildServer }, sweeps] = await Promise.all([
      import('../../src/server.js'),
      import('../../src/jobs/expiry-sweeps.js'),
    ]);
    sweepExpiredPrescriptions = sweeps.sweepExpiredPrescriptions;
    app = await buildServer();
    await app.ready();

    adminDb = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    budi = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    siti = await loginUser(app, 'siti.rahma@clinicfourteens.local');
    drAndi = await loginUser(app, 'dr.andi@clinicfourteens.local');
    drMaya = await loginUser(app, 'dr.maya@clinicfourteens.local');
    adminManager = await loginUser(app, 'manager@clinicfourteens.local');

    const prodRes = await adminDb.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM products WHERE slug IN ('amoxicillin-500mg', 'paracetamol-500mg')`,
    );
    amoxicillinId = prodRes.rows.find((r) => r.slug === 'amoxicillin-500mg')!.id;
    paracetamolId = prodRes.rows.find((r) => r.slug === 'paracetamol-500mg')!.id;

    // Record initial batch reserved quantities for clean restoration
    const batches = await adminDb.query<{ id: string; reserved_quantity: number }>(
      `SELECT id, reserved_quantity FROM product_batches WHERE product_id = ANY($1::uuid[])`,
      [[amoxicillinId, paracetamolId]],
    );
    for (const b of batches.rows) savedBatchReserved.set(b.id, b.reserved_quantity);

    // Ensure clean identity bindings for Budi and Siti during test
    await adminDb.query(`DELETE FROM kyc_verification_attempts WHERE user_id = ANY($1::uuid[])`, [
      [budi.userId, siti.userId],
    ]);
    await adminDb.query(`DELETE FROM user_identity_bindings WHERE user_id = ANY($1::uuid[])`, [
      [budi.userId, siti.userId],
    ]);
    boundUserIdsToReset.push(budi.userId, siti.userId);

    // Seed two eligible consultations owned by dr. Andi
    const c1 = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (
         patient_id, doctor_id, consultation_type, trigger_product_id, fee_idr, status, started_at, closed_at
       ) VALUES ($1, $2, 'OBAT_KERAS_DISCOUNTED', $3, 35000, 'CLOSED_DUAL', now() - INTERVAL '30 minutes', now() - INTERVAL '10 minutes')
       RETURNING id`,
      [budi.userId, drAndi.userId, amoxicillinId],
    );
    budiConsultId = c1.rows[0]!.id;
    createdConsultIds.push(budiConsultId);

    const c2 = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (
         patient_id, doctor_id, consultation_type, trigger_product_id, fee_idr, status, started_at
       ) VALUES ($1, $2, 'OBAT_KERAS_DISCOUNTED', $3, 35000, 'ACTIVE', now() - INTERVAL '5 minutes')
       RETURNING id`,
      [siti.userId, drAndi.userId, amoxicillinId],
    );
    sitiConsultId = c2.rows[0]!.id;
    createdConsultIds.push(sitiConsultId);
  });

  afterAll(async () => {
    // Also discover any Rx created on our consultations
    if (createdConsultIds.length > 0) {
      const rxRes = await adminDb.query<{ id: string }>(
        `SELECT id FROM e_prescriptions WHERE consultation_session_id = ANY($1::uuid[])`,
        [createdConsultIds],
      );
      createdRxIds = [...new Set([...createdRxIds, ...rxRes.rows.map((r) => r.id)])];
    }

    if (createdRxIds.length > 0) {
      await adminDb.query(`DELETE FROM cart_items WHERE prescription_id = ANY($1::uuid[])`, [createdRxIds]);
      await adminDb.query(`DELETE FROM kyc_verification_attempts WHERE prescription_id = ANY($1::uuid[])`, [createdRxIds]);
      await adminDb.query(`DELETE FROM e_prescriptions WHERE id = ANY($1::uuid[])`, [createdRxIds]);
    }
    if (createdConsultIds.length > 0) {
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [createdConsultIds]);
    }
    if (createdBatchIds.length > 0) {
      await adminDb.query(`DELETE FROM product_batches WHERE id = ANY($1::uuid[])`, [createdBatchIds]);
    }
    for (const [batchId, reserved] of savedBatchReserved.entries()) {
      await adminDb.query(`UPDATE product_batches SET reserved_quantity = $2 WHERE id = $1`, [
        batchId,
        reserved,
      ]);
    }
    if (boundUserIdsToReset.length > 0) {
      await adminDb.query(`DELETE FROM kyc_verification_attempts WHERE user_id = ANY($1::uuid[])`, [
        boundUserIdsToReset,
      ]);
      await adminDb.query(`DELETE FROM user_identity_bindings WHERE user_id = ANY($1::uuid[])`, [
        boundUserIdsToReset,
      ]);
      await adminDb.query(
        `DELETE FROM notifications WHERE user_id = ANY($1::uuid[]) AND target_url LIKE '/account/prescriptions/%'`,
        [boundUserIdsToReset],
      );
    }
    await adminDb.query(
      `DELETE FROM notifications WHERE user_id = $1 AND title LIKE '%KTP%'`,
      [adminManager.userId],
    );

    await adminDb.end();
    await app.close();
  });

  async function issueRx(
    actor: { cookies: Map<string, string>; csrf: string },
    consultationSessionId: string,
    items: Array<{ productId: string; prescribedQty: number; dosageInstructions: string }>,
    clinicalNotes = 'Complete antibiotic course with water after meals.',
  ) {
    return testInject(app, {
      method: 'POST',
      url: '/api/doctor/prescriptions',
      headers: {
        cookie: cookieHeader(actor.cookies),
        'x-csrf-token': actor.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        consultationSessionId,
        items,
        clinicalNotes,
      },
    });
  }

  it('enforces DOCTOR-only issuance, creates Ed25519-signed 7-day multi-item Rx, sets audit metadata & notifies patient', async () => {
    // Customer rejected on doctor host (401 auth failure) and cross-host endpoints return exact 404
    const custAttempt = await issueRx(budi, budiConsultId, [
      { productId: amoxicillinId, prescribedQty: 1, dosageInstructions: '3 times daily after meal' },
    ]);
    expect(custAttempt.statusCode).toBe(401);

    for (const crossHost of ['shop.localhost', 'ops.localhost'] as const) {
      const crossDocAttempt = await testInject(app, {
        method: 'POST',
        url: '/api/doctor/prescriptions',
        headers: {
          host: crossHost,
          origin: `http://${crossHost}`,
          cookie: cookieHeader(crossHost === 'shop.localhost' ? drAndi.cookies : adminManager.cookies),
          'x-csrf-token': crossHost === 'shop.localhost' ? drAndi.csrf : adminManager.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          consultationSessionId: budiConsultId,
          items: [{ productId: amoxicillinId, prescribedQty: 1, dosageInstructions: '3 times daily after meal' }],
          clinicalNotes: 'Cross-host guard check.',
        },
      });
      expect(crossDocAttempt.statusCode).toBe(404);
    }

    for (const crossHost of ['shop.localhost', 'doctor.localhost'] as const) {
      const crossOpsAttempt = await testInject(app, {
        method: 'GET',
        url: '/api/ops/overview',
        headers: {
          host: crossHost,
          cookie: cookieHeader(adminManager.cookies),
        },
      });
      expect(crossOpsAttempt.statusCode).toBe(404);
    }

    // Other doctor (dr. Maya) cannot issue on dr. Andi's consultation
    const otherDocAttempt = await issueRx(drMaya, budiConsultId, [
      { productId: amoxicillinId, prescribedQty: 1, dosageInstructions: '3 times daily after meal' },
    ]);
    expect(otherDocAttempt.statusCode).toBe(404);

    // Eligible consultations endpoint returns Budi's consultation for dr. Andi only
    const eligRes = await testInject(app, {
      method: 'GET',
      url: '/api/doctor/prescriptions/eligible-consultations',
      headers: { cookie: cookieHeader(drAndi.cookies) },
    });
    expect(eligRes.statusCode).toBe(200);
    const eligIds = (eligRes.json() as { items: Array<{ id: string }> }).items.map((i) => i.id);
    expect(eligIds).toContain(budiConsultId);

    // Valid multi-item Obat Keras + companion OTC Rx
    const issueRes = await issueRx(drAndi, budiConsultId, [
      { productId: amoxicillinId, prescribedQty: 1, dosageInstructions: 'Take 1 capsule 3x daily for 7 days' },
      { productId: paracetamolId, prescribedQty: 1, dosageInstructions: 'Take 1 tablet every 6h if fever' },
    ]);
    expect(issueRes.statusCode).toBe(201);
    const created = issueRes.json() as {
      id: string;
      pickupRefId: string;
      status: string;
      hasObatKeras: boolean;
      signatureVerified: boolean;
      expiresAt: string;
      issuedAt: string;
    };
    createdRxIds.push(created.id);
    expect(created.status).toBe('ISSUED_SIGNED');
    expect(created.hasObatKeras).toBe(true);
    expect(created.signatureVerified).toBe(true);
    expect(created.pickupRefId).toMatch(/^RX-[A-F0-9]{12}$/);

    // 7 calendar days expiry window
    const diffDays =
      (new Date(created.expiresAt).getTime() - new Date(created.issuedAt).getTime()) /
      (24 * 60 * 60 * 1000);
    expect(Math.round(diffDays)).toBe(7);

    // has_e_prescription flipped on consultation_sessions
    const consultCheck = await adminDb.query<{ has_e_prescription: boolean }>(
      `SELECT has_e_prescription FROM consultation_sessions WHERE id = $1`,
      [budiConsultId],
    );
    expect(consultCheck.rows[0]?.has_e_prescription).toBe(true);

    // live_chat_audit metadata recorded with zero message text/symptom URLs
    const auditCheck = await adminDb.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM live_chat_audit WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [created.id],
    );
    expect(auditCheck.rows[0]?.action).toBe('E_PRESCRIPTION_ISSUED');
    expect(auditCheck.rows[0]?.metadata?.has_e_prescription).toBe(true);

    // Patient notification delivered
    const notifCheck = await adminDb.query<{ target_url: string }>(
      `SELECT target_url FROM notifications WHERE user_id = $1 AND target_url = $2 LIMIT 1`,
      [budi.userId, `/account/prescriptions/${created.id}`],
    );
    expect(notifCheck.rows.length).toBe(1);
  });

  it('rejects missing/invalid/SVG face frame with 422 and never binds NIK', async () => {
    const rxId = createdRxIds[0]!;
    const svgDataUrl = `data:image/png;base64,${Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64')}`;

    const badRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/kyc`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: {
        nik: '3273010101900001',
        uupdpKtpConsent: true,
        faceImageDataUrl: svgDataUrl,
        cameraCaptured: true,
      },
    });
    expect(badRes.statusCode).toBe(422);

    const bindingCheck = await adminDb.query(
      `SELECT user_id FROM user_identity_bindings WHERE user_id = $1`,
      [budi.userId],
    );
    expect(bindingCheck.rows.length).toBe(0);

    const attemptCheck = await adminDb.query<{ outcome: string }>(
      `SELECT outcome FROM kyc_verification_attempts WHERE prescription_id = $1 ORDER BY attempted_at DESC LIMIT 1`,
      [rxId],
    );
    expect(attemptCheck.rows[0]?.outcome).toBe('LIVENESS_FAILED');
  });

  it('serializes concurrent first-time KTP bindings safely under SELECT ... FOR UPDATE', async () => {
    const rxId = createdRxIds[0]!;
    const nikA = '3273010101900011';
    const nikB = '3273010101900022';

    const [resA, resB] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: `/api/prescriptions/${rxId}/kyc`,
        headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
        payload: { nik: nikA, uupdpKtpConsent: true, faceImageDataUrl: validFaceDataUrl, cameraCaptured: true },
      }),
      testInject(app, {
        method: 'POST',
        url: `/api/prescriptions/${rxId}/kyc`,
        headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
        payload: { nik: nikB, uupdpKtpConsent: true, faceImageDataUrl: validFaceDataUrl, cameraCaptured: true },
      }),
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 403]);

    // Exactly 1 binding row persisted
    const bindings = await adminDb.query<{ nik_ciphertext: string; face_payload_ciphertext: string }>(
      `SELECT nik_ciphertext, face_payload_ciphertext FROM user_identity_bindings WHERE user_id = $1`,
      [budi.userId],
    );
    expect(bindings.rows.length).toBe(1);
    expect(bindings.rows[0]!.nik_ciphertext).not.toContain(nikA);
    expect(bindings.rows[0]!.nik_ciphertext).not.toContain(nikB);

    // Ensure rx is reset to ISSUED_SIGNED with KYC verified for the winning NIK check below
    const winnerNik = resA.statusCode === 200 ? nikA : nikB;
    const loserNik = resA.statusCode === 200 ? nikB : nikA;

    // Store winner/loser for next test using a second Rx on Budi's consultation
    const rx2Res = await issueRx(drAndi, budiConsultId, [
      { productId: amoxicillinId, prescribedQty: 1, dosageInstructions: 'Take 1 capsule 3x daily' },
    ]);
    expect(rx2Res.statusCode).toBe(201);
    const rx2Id = (rx2Res.json() as { id: string }).id;
    createdRxIds.push(rx2Id);

    // Repeat mismatch x2 -> sets KYC_BLOCKED, blocks Path A & Path B, leaks ZERO NIK digits, alerts ADMIN_MANAGER
    const mm1 = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rx2Id}/kyc`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { nik: loserNik, uupdpKtpConsent: true, faceImageDataUrl: validFaceDataUrl, cameraCaptured: true },
    });
    expect(mm1.statusCode).toBe(403);
    expect(mm1.body).not.toContain(winnerNik.slice(0, 6));
    expect(mm1.body).not.toContain(winnerNik.slice(-4));

    const mm2 = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rx2Id}/kyc`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { nik: loserNik, uupdpKtpConsent: true, faceImageDataUrl: validFaceDataUrl, cameraCaptured: true },
    });
    expect(mm2.statusCode).toBe(403);

    // ADMIN_MANAGER notified on repeated mismatch
    const alertRes = await adminDb.query<{ title: string }>(
      `SELECT title FROM notifications WHERE user_id = $1 AND title LIKE '%KTP%' LIMIT 1`,
      [adminManager.userId],
    );
    expect(alertRes.rows.length).toBe(1);

    // Path A & Path B both blocked while KYC_BLOCKED
    const blockedA = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rx2Id}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect([403, 409]).toContain(blockedA.statusCode);

    const blockedB = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rx2Id}/activate-pickup`,
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
    });
    expect([403, 409]).toContain(blockedB.statusCode);

    // Retry with the matching NIK succeeds and unlocks Path A add-to-cart seamlessly!
    const okRetry = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rx2Id}/kyc`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { nik: winnerNik, uupdpKtpConsent: true, faceImageDataUrl: validFaceDataUrl, cameraCaptured: true },
    });
    expect(okRetry.statusCode).toBe(200);

    const pathAUnlock = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rx2Id}/add-to-cart`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(pathAUnlock.statusCode).toBe(200);
    expect((pathAUnlock.json() as { added: boolean }).added).toBe(true);
  });

  it('rejects tampered Ed25519 canonical_snapshot on both Path A and Path B fail-closed', async () => {
    const issueRes = await issueRx(drAndi, sitiConsultId, [
      { productId: amoxicillinId, prescribedQty: 1, dosageInstructions: 'Take 1 capsule 3x daily' },
    ]);
    const rxId = (issueRes.json() as { id: string }).id;
    createdRxIds.push(rxId);

    // Complete KYC for Siti first
    const kycRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/kyc`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: {
        nik: '3174010101920099',
        uupdpKtpConsent: true,
        faceImageDataUrl: validFaceDataUrl,
        cameraCaptured: true,
      },
    });
    expect(kycRes.statusCode).toBe(200);

    // Tamper canonical_snapshot directly in DB
    await adminDb.query(
      `UPDATE e_prescriptions SET canonical_snapshot = jsonb_set(canonical_snapshot, '{clinicalNotes}', '"TAMPERED"'::jsonb) WHERE id = $1`,
      [rxId],
    );

    const pathARes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/add-to-cart`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(pathARes.statusCode).toBe(403);

    const pathBRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/activate-pickup`,
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
    });
    expect(pathBRes.statusCode).toBe(403);
  });

  it('activates Path B FEFO slip (zero NIK in QR), disables Path A permanently, and restores stock on void & 7d expiry', async () => {
    // Create an earlier-expiring batch for Amoxicillin with qty 1 so FEFO spans 2 lots when prescribing qty 2
    const earlierLot = await adminDb.query<{ id: string }>(
      `INSERT INTO product_batches (
         product_id, batch_lot_code, manufacture_date, expiry_date, quantity, reserved_quantity, alert_status
       ) VALUES ($1, $2, (current_date - INTERVAL '180 days')::date, (current_date + INTERVAL '20 days')::date, 1, 0, 'EXPIRING_90D')
       RETURNING id`,
      [amoxicillinId, `LOT-202612-${crypto.randomInt(1000, 9999)}`],
    );
    const earlierBatchId = earlierLot.rows[0]!.id;
    createdBatchIds.push(earlierBatchId);

    const beforeBatches = await adminDb.query<{ id: string; reserved_quantity: number }>(
      `SELECT id, reserved_quantity FROM product_batches WHERE product_id = $1 ORDER BY expiry_date ASC, id ASC`,
      [amoxicillinId],
    );
    const beforeTotalReserved = beforeBatches.rows.reduce((sum, b) => sum + b.reserved_quantity, 0);

    // Issue Rx for 2x Amoxicillin -> Path B should split reserve across earlierBatch (1) + seeded batch (1)
    const issueRes = await issueRx(drAndi, sitiConsultId, [
      { productId: amoxicillinId, prescribedQty: 2, dosageInstructions: 'Take 1 capsule 2x daily' },
    ]);
    const rxId = (issueRes.json() as { id: string }).id;
    const pickupRefId = (issueRes.json() as { pickupRefId: string }).pickupRefId;
    createdRxIds.push(rxId);

    // Pass KYC for Siti
    const kycRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/kyc`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: {
        nik: '3174010101920099',
        uupdpKtpConsent: true,
        faceImageDataUrl: validFaceDataUrl,
        cameraCaptured: true,
      },
    });
    expect(kycRes.statusCode).toBe(200);

    // Activate Path B pickup slip
    const slipAct = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/activate-pickup`,
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
    });
    expect(slipAct.statusCode).toBe(200);
    expect(slipAct.headers['cache-control']).toContain('no-store');
    const slipBody = slipAct.json() as { status: string; qrPayload: string; qrMatrix: number[][] };
    expect(slipBody.status).toBe('ACTIVE_PICKUP');
    expect(slipBody.qrPayload).not.toContain('3174010101920099');
    expect(slipBody.qrPayload).not.toContain('Siti');
    expect(verifyPickupQrPayload(slipBody.qrPayload, rxId, pickupRefId, process.env.HMAC_PEPPER_KEY!)).toBe(true);

    // Earlier batch must have been reserved first (FEFO)
    const afterActEarlier = await adminDb.query<{ reserved_quantity: number }>(
      `SELECT reserved_quantity FROM product_batches WHERE id = $1`,
      [earlierBatchId],
    );
    expect(afterActEarlier.rows[0]!.reserved_quantity).toBe(1);

    const afterActAll = await adminDb.query<{ reserved_quantity: number }>(
      `SELECT reserved_quantity FROM product_batches WHERE product_id = $1`,
      [amoxicillinId],
    );
    expect(afterActAll.rows.reduce((s, b) => s + b.reserved_quantity, 0)).toBe(beforeTotalReserved + 2);

    // Path A permanently disabled once ACTIVE_PICKUP
    const pathAAfterB = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${rxId}/add-to-cart`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(pathAAfterB.statusCode).toBe(409);

    // Another doctor cannot void dr. Andi's Rx (uniform 404)
    const badVoid = await testInject(app, {
      method: 'POST',
      url: `/api/doctor/prescriptions/${rxId}/void`,
      headers: { cookie: cookieHeader(drMaya.cookies), 'x-csrf-token': drMaya.csrf },
      payload: { voidReason: 'Wrong doctor attempting to void prescription.' },
    });
    expect(badVoid.statusCode).toBe(404);

    // Owner doctor voids ACTIVE_PICKUP slip -> restores EXACT reserved_quantity across BOTH batches
    const goodVoid = await testInject(app, {
      method: 'POST',
      url: `/api/doctor/prescriptions/${rxId}/void`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { voidReason: 'Patient reported updated allergy profile during follow-up.' },
    });
    expect(goodVoid.statusCode).toBe(200);
    expect((goodVoid.json() as { status: string }).status).toBe('VOIDED');

    const afterVoidAll = await adminDb.query<{ reserved_quantity: number }>(
      `SELECT reserved_quantity FROM product_batches WHERE product_id = $1`,
      [amoxicillinId],
    );
    expect(afterVoidAll.rows.reduce((s, b) => s + b.reserved_quantity, 0)).toBe(beforeTotalReserved);

    // Now test 7-day expiry sweep restoration on an ACTIVE_PICKUP slip
    const expIssue = await issueRx(drAndi, sitiConsultId, [
      { productId: amoxicillinId, prescribedQty: 2, dosageInstructions: 'Take 1 capsule 2x daily' },
    ]);
    const expRxId = (expIssue.json() as { id: string }).id;
    createdRxIds.push(expRxId);

    await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${expRxId}/kyc`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: {
        nik: '3174010101920099',
        uupdpKtpConsent: true,
        faceImageDataUrl: validFaceDataUrl,
        cameraCaptured: true,
      },
    });
    const expAct = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${expRxId}/activate-pickup`,
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
    });
    expect(expAct.statusCode).toBe(200);

    // Backdate expires_at past 7 days and run periodic sweep
    await adminDb.query(
      `UPDATE e_prescriptions SET expires_at = now() - INTERVAL '1 minute' WHERE id = $1`,
      [expRxId],
    );
    const swept = await sweepExpiredPrescriptions();
    expect(swept).toBeGreaterThanOrEqual(1);

    const expStatus = await adminDb.query<{ status: string }>(
      `SELECT status FROM e_prescriptions WHERE id = $1`,
      [expRxId],
    );
    expect(expStatus.rows[0]!.status).toBe('EXPIRED_7D');

    const afterSweepAll = await adminDb.query<{ reserved_quantity: number }>(
      `SELECT reserved_quantity FROM product_batches WHERE product_id = $1`,
      [amoxicillinId],
    );
    expect(afterSweepAll.rows.reduce((s, b) => s + b.reserved_quantity, 0)).toBe(beforeTotalReserved);

    // GET /api/account/prescriptions/:id/slip returns EXPIRED_7D terminal status cleanly with no-store
    const slipGet = await testInject(app, {
      method: 'GET',
      url: `/api/account/prescriptions/${expRxId}/slip`,
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    expect(slipGet.statusCode).toBe(200);
    expect(slipGet.headers['cache-control']).toContain('no-store');
    expect((slipGet.json() as { status: string }).status).toBe('EXPIRED_7D');
  });

  it('prevents voiding CONSUMED_ONLINE Rx (409) and enforces mutual exclusion on concurrent Path A + Path B race', async () => {
    // 1. CONSUMED_ONLINE cannot be voided
    const cIssue = await issueRx(drAndi, sitiConsultId, [
      { productId: amoxicillinId, prescribedQty: 1, dosageInstructions: 'Take 1 capsule 3x daily' },
    ]);
    const cRxId = (cIssue.json() as { id: string }).id;
    createdRxIds.push(cRxId);
    await adminDb.query(`UPDATE e_prescriptions SET status = 'CONSUMED_ONLINE' WHERE id = $1`, [cRxId]);

    const voidConsumed = await testInject(app, {
      method: 'POST',
      url: `/api/doctor/prescriptions/${cRxId}/void`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { voidReason: 'Attempting to void already consumed online prescription.' },
    });
    expect(voidConsumed.statusCode).toBe(409);

    // 2. Concurrent Path A checkout + Path B activate-pickup race -> strictly one wins, loser gets 409
    const raceIssue = await issueRx(drAndi, sitiConsultId, [
      { productId: amoxicillinId, prescribedQty: 1, dosageInstructions: 'Take 1 capsule 3x daily' },
    ]);
    const raceRxId = (raceIssue.json() as { id: string }).id;
    createdRxIds.push(raceRxId);

    const kycRace = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${raceRxId}/kyc`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: {
        nik: '3174010101920099',
        uupdpKtpConsent: true,
        faceImageDataUrl: validFaceDataUrl,
        cameraCaptured: true,
      },
    });
    expect(kycRace.statusCode).toBe(200);

    // Clear Siti's cart then add raceRxId via Path A
    await adminDb.query(
      `DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id = $1)`,
      [siti.userId],
    );
    const addRes = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${raceRxId}/add-to-cart`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(addRes.statusCode).toBe(200);

    // Race Path A checkout vs Path B activate-pickup concurrently
    const [pathACheckout, pathBActivate] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: '/api/checkout/orders',
        headers: {
          cookie: cookieHeader(siti.cookies),
          'x-csrf-token': siti.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          fulfillmentMode: 'CLINIC_SELF_PICKUP',
          paymentMethod: 'QRIS',
        },
      }),
      testInject(app, {
        method: 'POST',
        url: `/api/prescriptions/${raceRxId}/activate-pickup`,
        headers: {
          cookie: cookieHeader(siti.cookies),
          'x-csrf-token': siti.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
      }),
    ]);

    const raceCodes = [pathACheckout.statusCode, pathBActivate.statusCode].sort((a, b) => a - b);
    expect([200, 201]).toContain(raceCodes[0]);
    expect(raceCodes[1]).toBe(409);

    // Cleanup any order created if Path A won the race
    if (pathACheckout.statusCode === 201 || pathACheckout.statusCode === 200) {
      const ordId = (pathACheckout.json() as { order?: { id: string }; id?: string }).order?.id ??
        (pathACheckout.json() as { id?: string }).id;
      if (ordId) {
        await adminDb.query(`DELETE FROM payment_transactions WHERE target_id = $1`, [ordId]);
        await adminDb.query(`DELETE FROM orders WHERE id = $1`, [ordId]);
      }
    }
    // Restore any batch reservation if Path B won
    await adminDb.query(
      `UPDATE e_prescriptions SET status = 'VOIDED', void_reason = 'test cleanup' WHERE id = $1`,
      [raceRxId],
    );
    await adminDb.query(
      `UPDATE product_batches SET reserved_quantity = 0 WHERE product_id = $1`,
      [amoxicillinId],
    );
    await adminDb.query(
      `DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id = $1)`,
      [siti.userId],
    );
  });
});
