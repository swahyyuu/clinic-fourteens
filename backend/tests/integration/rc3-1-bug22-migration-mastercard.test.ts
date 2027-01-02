import dotenv from 'dotenv';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runStorageSeed } from '../../src/db/storage-seed.js';
import { ACTIVE_LIVE_CHAT_STATUSES } from '../../src/modules/live-chat/helpers.js';
import { convertLogoToTransparentWebp } from '../../src/security/media.js';
import { testInject } from './_test-host.js';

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

describe('Wave rc3-1 — Bug #22 5/5 Cap, Migration 0004 & Mastercard Seed', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let doctorId: string;
  let origAvail: string;
  let origShowOnline: boolean;
  let origBreakBlocked: boolean;

  let customerA: { userId: string; cookies: Map<string, string>; csrf: string };
  let customerB: { userId: string; cookies: Map<string, string>; csrf: string };

  const createdUserIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdCredSubIds: string[] = [];
  const createdSignedDocIds: string[] = [];
  const createdOrderIds: string[] = [];

  async function loginAs(email: string, password: string) {
    const csrfRes = await testInject(app, {
      method: 'GET',
      url: '/api/auth/csrf',
      headers: { host: 'shop.localhost' },
    });
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);
    const csrfToken = csrfCookies.get('cf_csrf') ?? '';
    const res = await testInject(app, {
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(csrfCookies),
        'x-csrf-token': csrfToken,
        'x-forwarded-for': `10.31.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`,
      },
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    const cookies = extractCookies(res.headers['set-cookie']);
    const csrf = cookies.get('cf_csrf') ?? csrfToken;
    const me = await testInject(app, {
      method: 'GET',
      url: '/api/auth/me',
      headers: { host: 'shop.localhost', cookie: cookieHeader(cookies) },
    });
    const userId = (me.json() as { user: { id: string } }).user.id;
    return { userId, cookies, csrf };
  }

  beforeAll(async () => {
    adminDb = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    const { hashPassword } = await import('../../src/security/password.js');
    const pw = 'Rc31Test!2027';
    const pwHash = await hashPassword(pw);

    const createCustomer = async (tag: string) => {
      const email = `rc31-${tag}-${crypto.randomUUID().slice(0, 8)}@example.test`;
      const ins = await adminDb.query<{ id: string }>(
        `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
         VALUES ($1, $2, $3, 'CUSTOMER', 'ACTIVE', $4, now())
         RETURNING id`,
        [email, `RC31 ${tag}`, `0813${String(Math.floor(10000000 + Math.random() * 89999999))}`, pwHash],
      );
      createdUserIds.push(ins.rows[0]!.id);
      return loginAs(email, pw);
    };

    [customerA, customerB] = await Promise.all([createCustomer('a'), createCustomer('b')]);

    // Pick a seeded doctor with 0 active chats (or clean existing test doctor)
    const docRes = await adminDb.query<{
      user_id: string;
      availability_status: string;
      show_online_indicator: boolean;
      break_blocked: boolean;
    }>(
      `SELECT dp.user_id, dp.availability_status, dp.show_online_indicator, dp.break_blocked
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE u.status = 'ACTIVE' AND u.role = 'DOCTOR'
       ORDER BY dp.str_number DESC
       LIMIT 1`,
    );
    const doc = docRes.rows[0]!;
    doctorId = doc.user_id;
    origAvail = doc.availability_status;
    origShowOnline = doc.show_online_indicator;
    origBreakBlocked = doc.break_blocked;

    await adminDb.query(
      `UPDATE doctor_profiles
       SET availability_status = 'ONLINE', show_online_indicator = true, break_blocked = false
       WHERE user_id = $1`,
      [doctorId],
    );
  });

  afterAll(async () => {
    if (createdSignedDocIds.length > 0) {
      await adminDb.query(`DELETE FROM signed_clinical_documents WHERE id = ANY($1::uuid[])`, [
        createdSignedDocIds,
      ]);
    }
    if (createdCredSubIds.length > 0) {
      await adminDb.query(`DELETE FROM doctor_credential_submissions WHERE id = ANY($1::uuid[])`, [
        createdCredSubIds,
      ]);
    }
    if (createdOrderIds.length > 0) {
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdSessionIds.length > 0) {
      await adminDb.query(
        `DELETE FROM payment_transactions WHERE target_type = 'LIVE_CHAT' AND target_id = ANY($1::uuid[])`,
        [createdSessionIds],
      );
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
    }
    await adminDb.query(
      `UPDATE doctor_profiles
       SET availability_status = $2::doc_avail_enum,
           show_online_indicator = $3,
           break_blocked = $4
       WHERE user_id = $1`,
      [doctorId, origAvail, origShowOnline, origBreakBlocked],
    );
    if (createdUserIds.length > 0) {
      await adminDb.query(`DELETE FROM idempotency_keys WHERE actor_id = ANY($1::text[])`, [
        createdUserIds,
      ]);
      await adminDb.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [
        createdUserIds,
      ]);
      await adminDb.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [
        createdUserIds,
      ]);
      await adminDb.query(`UPDATE users SET status = 'DEACTIVATED' WHERE id = ANY($1::uuid[])`, [
        createdUserIds,
      ]);
    }
    await app.close();
    await adminDb.end();
  });

  it('Bug #22: excludes non-active statuses from activeChatCount, keeps all seeded doctors <= 5, and enforces DB + concurrent 409 DOCTOR_BUSY_CAP_REACHED', async () => {
    expect(ACTIVE_LIVE_CHAT_STATUSES).toEqual(['WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP']);

    // 1. All seeded doctors start <= 5 active chats (and visitor receives null)
    const visitorDir = await testInject(app, {
      method: 'GET',
      url: '/api/public/doctors?pageSize=20',
      headers: { host: 'shop.localhost' },
    });
    expect(visitorDir.statusCode).toBe(200);
    const visitorDocs = (
      visitorDir.json() as { items: Array<{ id: string; activeChatCount: number | null }> }
    ).items;
    expect(visitorDocs.length).toBeGreaterThanOrEqual(5);
    for (const d of visitorDocs) {
      expect(d.activeChatCount).toBeNull();
    }

    const authedDir = await testInject(app, {
      method: 'GET',
      url: '/api/public/doctors?pageSize=20',
      headers: { host: 'shop.localhost', cookie: cookieHeader(customerA.cookies) },
    });
    expect(authedDir.statusCode).toBe(200);
    const authedDocs = (
      authedDir.json() as { items: Array<{ id: string; activeChatCount: number | null }> }
    ).items;
    for (const d of authedDocs) {
      if (d.activeChatCount !== null) {
        expect(d.activeChatCount).toBeLessThanOrEqual(5);
      }
    }

    // 2. Non-active statuses MUST NOT inflate activeChatCount
    const nonActiveStatuses = [
      'PENDING_PAYMENT',
      'EXPIRED_UNPAID',
      'CANCELLED_UNPAID',
      'PAYMENT_FAILED',
      'DOCTOR_CLOSE_PENDING',
      'PATIENT_CLOSE_PENDING',
      'CLOSED_DUAL',
      'CLOSED_AUTO_24H',
    ] as const;
    for (const st of nonActiveStatuses) {
      const ins = await adminDb.query<{ id: string }>(
        `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
         VALUES ($1, $2, 'GENERAL', 50000, $3::chat_status_enum) RETURNING id`,
        [customerA.userId, doctorId, st],
      );
      createdSessionIds.push(ins.rows[0]!.id);
    }

    const existingActiveRes = await adminDb.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM consultation_sessions
       WHERE doctor_id = $1 AND status = ANY($2::chat_status_enum[])`,
      [doctorId, [...ACTIVE_LIVE_CHAT_STATUSES]],
    );
    const baselineActive = existingActiveRes.rows[0]?.cnt ?? 0;

    const docBeforeCap = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${doctorId}`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(customerA.cookies) },
    });
    expect(docBeforeCap.statusCode).toBe(200);
    expect((docBeforeCap.json() as { activeChatCount: number }).activeChatCount).toBe(baselineActive);

    // 3. Bring doctor to exactly 4/5 active chats
    const toInsert = Math.max(0, 4 - baselineActive);
    for (let i = 0; i < toInsert; i++) {
      const st = ACTIVE_LIVE_CHAT_STATUSES[i % ACTIVE_LIVE_CHAT_STATUSES.length]!;
      const ins = await adminDb.query<{ id: string }>(
        `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
         VALUES ($1, $2, 'GENERAL', 50000, $3::chat_status_enum) RETURNING id`,
        [customerA.userId, doctorId, st],
      );
      createdSessionIds.push(ins.rows[0]!.id);
    }

    // 4. Concurrent initiation at 4/5 succeeds (PENDING_PAYMENT), then concurrent payment confirmation
    // settles exactly 1 (reaching 5/5) and rejects the 6th with 409 DOCTOR_BUSY_CAP_REACHED
    const [init1, init2] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: '/api/chats/initiate',
        headers: {
          host: 'shop.localhost',
          origin: 'http://shop.localhost',
          cookie: cookieHeader(customerA.cookies),
          'x-csrf-token': customerA.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId,
          consultationType: 'GENERAL_SPECIALIST',
          paymentMethod: 'QRIS',
        },
      }),
      testInject(app, {
        method: 'POST',
        url: '/api/chats/initiate',
        headers: {
          host: 'shop.localhost',
          origin: 'http://shop.localhost',
          cookie: cookieHeader(customerB.cookies),
          'x-csrf-token': customerB.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId,
          consultationType: 'GENERAL_SPECIALIST',
          paymentMethod: 'QRIS',
        },
      }),
    ]);
    expect(init1.statusCode).toBe(201);
    expect(init2.statusCode).toBe(201);
    const s1 = init1.json() as { session: { id: string }; payment: { id: string } };
    const s2 = init2.json() as { session: { id: string }; payment: { id: string } };
    createdSessionIds.push(s1.session.id, s2.session.id);

    const [pay1, pay2] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: `/api/payments/${s1.payment.id}/confirm`,
        headers: {
          host: 'shop.localhost',
          origin: 'http://shop.localhost',
          cookie: cookieHeader(customerA.cookies),
          'x-csrf-token': customerA.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
      }),
      testInject(app, {
        method: 'POST',
        url: `/api/payments/${s2.payment.id}/confirm`,
        headers: {
          host: 'shop.localhost',
          origin: 'http://shop.localhost',
          cookie: cookieHeader(customerB.cookies),
          'x-csrf-token': customerB.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
      }),
    ]);
    expect([pay1.statusCode, pay2.statusCode].sort()).toEqual([200, 409]);
    const loserPay = pay1.statusCode === 409 ? pay1 : pay2;
    expect((loserPay.json() as { error: string }).error).toBe('DOCTOR_BUSY_CAP_REACHED');

    // 5. Concurrent 6th POST /api/chats/initiate at 5/5 MUST return 409 DOCTOR_BUSY_CAP_REACHED
    const [blockedA, blockedB] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: '/api/chats/initiate',
        headers: {
          host: 'shop.localhost',
          origin: 'http://shop.localhost',
          cookie: cookieHeader(customerA.cookies),
          'x-csrf-token': customerA.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId,
          consultationType: 'GENERAL_SPECIALIST',
          paymentMethod: 'QRIS',
        },
      }),
      testInject(app, {
        method: 'POST',
        url: '/api/chats/initiate',
        headers: {
          host: 'shop.localhost',
          origin: 'http://shop.localhost',
          cookie: cookieHeader(customerB.cookies),
          'x-csrf-token': customerB.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId,
          consultationType: 'GENERAL_SPECIALIST',
          paymentMethod: 'QRIS',
        },
      }),
    ]);
    expect(blockedA.statusCode).toBe(409);
    expect(blockedB.statusCode).toBe(409);
    expect((blockedA.json() as { error: string }).error).toBe('DOCTOR_BUSY_CAP_REACHED');
    expect((blockedB.json() as { error: string }).error).toBe('DOCTOR_BUSY_CAP_REACHED');

    // 6. Direct SQL insert for a 6th active chat is ALSO blocked by PostgreSQL trigger
    await expect(
      adminDb.query(
        `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
         VALUES ($1, $2, 'GENERAL', 50000, 'ACTIVE')`,
        [customerA.userId, doctorId],
      ),
    ).rejects.toThrow(/5\/5/);

    // 7. Public directory never returns activeChatCount > 5
    const docAtCap = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${doctorId}`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(customerA.cookies) },
    });
    const capBody = docAtCap.json() as { activeChatCount: number; availabilityStatus: string };
    expect(capBody.activeChatCount).toBe(5);
    expect(capBody.availabilityStatus).toBe('BUSY');
  });

  it('Migration 0004: verifies orders.placed_by_role, doctor_credential_submissions, e_prescriptions signature columns, and signed_clinical_documents', async () => {
    // 1. orders.placed_by_role default + backfill + index
    const orderRef = `ORD-RC31-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const ordIns = await adminDb.query<{ id: string; placed_by_role: string }>(
      `INSERT INTO orders (order_ref, user_id, fulfillment_mode, otc_subtotal_idr, grand_total_idr)
       VALUES ($1, $2, 'REGULAR', 25000, 35000)
       RETURNING id, placed_by_role::text`,
      [orderRef, customerA.userId],
    );
    createdOrderIds.push(ordIns.rows[0]!.id);
    expect(ordIns.rows[0]!.placed_by_role).toBe('CUSTOMER');

    const mismatchRes = await adminDb.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM orders o
       JOIN users u ON u.id = o.user_id
       WHERE o.placed_by_role <> u.role`,
    );
    expect(mismatchRes.rows[0]!.cnt).toBe(0);

    // 2. doctor_credential_submissions insert & default status
    const subIns = await adminDb.query<{ id: string; status: string }>(
      `INSERT INTO doctor_credential_submissions (doctor_id, credential_type, object_key, license_number)
       VALUES ($1, 'STR', 'credentials/pending-str-test.pdf', 'STR-PENDING-001')
       RETURNING id, status::text`,
      [doctorId],
    );
    createdCredSubIds.push(subIns.rows[0]!.id);
    expect(subIns.rows[0]!.status).toBe('PENDING_VERIFICATION');

    // 3. e_prescriptions drag-and-drop signature columns exist
    const rxColsRes = await adminDb.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'e_prescriptions'
         AND column_name IN ('signed_pdf_object_key', 'signature_placement_json', 'signed_locked_at')`,
    );
    expect(rxColsRes.rows.map((r) => r.column_name).sort()).toEqual([
      'signature_placement_json',
      'signed_locked_at',
      'signed_pdf_object_key',
    ]);

    // 4. signed_clinical_documents insert + indexes
    const docIns = await adminDb.query<{ id: string; signed_locked_at: Date }>(
      `INSERT INTO signed_clinical_documents (
         doctor_id, patient_id, source_pdf_key, signed_pdf_key, signature_placement_json, title
       ) VALUES ($1, $2, 'clinical/src.pdf', 'clinical/signed.pdf', $3::jsonb, 'Medical Fitness Certificate')
       RETURNING id, signed_locked_at`,
      [
        doctorId,
        customerA.userId,
        JSON.stringify({ page: 1, x: 320, y: 120, width: 140 }),
      ],
    );
    createdSignedDocIds.push(docIns.rows[0]!.id);
    expect(docIns.rows[0]!.signed_locked_at).toBeTruthy();

    // 5. Verify indexes exist
    const idxRes = await adminDb.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE indexname IN (
         'idx_orders_placed_by_role_created',
         'idx_doctor_credential_submissions_doctor_status',
         'idx_doctor_credential_submissions_status_submitted',
         'idx_signed_clinical_documents_doctor_created',
         'idx_signed_clinical_documents_patient_created'
       )`,
    );
    expect(idxRes.rows.length).toBe(5);
  });

  it('Mastercard MinIO seed: produces transparent alpha brand-logo/mastercard.webp and is 100% idempotent on repeat run', async () => {
    const rawMastercard = await fs.readFile(
      path.resolve(process.cwd(), '../docs/assets/brand-logo/mastercard.png'),
    );
    const webpBuf = await convertLogoToTransparentWebp(rawMastercard, {
      maxInputBytes: 20 * 1024 * 1024,
      maxWidth: 512,
      quality: 92,
    });
    const meta = await sharp(webpBuf).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.hasAlpha).toBe(true);

    const { data, info } = await sharp(webpBuf)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // All 4 outer corners must be transparent (alpha === 0)
    expect(data[3]).toBe(0);
    expect(data[(info.width - 1) * 4 + 3]).toBe(0);
    expect(data[(info.height - 1) * info.width * 4 + 3]).toBe(0);
    expect(data[(info.height * info.width - 1) * 4 + 3]).toBe(0);

    const run1 = await runStorageSeed({ skipDb: true });
    const run2 = await runStorageSeed({ skipDb: true });
    const mc1 = run1.items.find((i) => i.objectKey === 'brand-logo/mastercard.webp');
    const mc2 = run2.items.find((i) => i.objectKey === 'brand-logo/mastercard.webp');
    expect(mc1).toBeDefined();
    expect(mc2).toBeDefined();
    expect(mc2?.status).toBe('skipped');
    expect(run2.uploadedCount).toBe(0);
  }, 45_000);
});
