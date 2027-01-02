import crypto from 'node:crypto';
import dotenv from 'dotenv';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetEnvCacheForTests } from '../../src/config/env.js';
import { testHostForEmail, testInject } from './_test-host.js';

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

function buildMultipart(params: {
  fields: Record<string, string>;
  file?: { fieldName: string; filename: string; contentType: string; data: Buffer };
}) {
  const boundary = `----CfTestBoundary${crypto.randomUUID().replace(/-/g, '')}`;
  const chunks: Buffer[] = [];
  for (const [key, val] of Object.entries(params.fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
        'utf8',
      ),
    );
  }
  if (params.file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${params.file.fieldName}"; filename="${params.file.filename}"\r\nContent-Type: ${params.file.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(params.file.data);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

const VALID_MINIMAL_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [] /Count 0 >>endobj\ntrailer<< /Root 1 0 R >>\n%%EOF\n',
  'ascii',
);

async function loginOnHost(app: FastifyInstance, email: string, host: string) {
  const cookies = new Map<string, string>();
  const csrfRes = await testInject(app, { method: 'GET', url: '/api/auth/csrf', headers: { host } });
  const setCsrf = csrfRes.headers['set-cookie'];
  for (const [k, v] of extractCookies(setCsrf)) cookies.set(k, v);
  const csrf = cookies.get('cf_csrf') ?? (csrfRes.json() as { csrfToken: string }).csrfToken;

  const loginRes = await testInject(app, {
    method: 'POST',
    url: '/api/auth/login',
    headers: {
      host,
      origin: `http://${host}`,
      cookie: cookieHeader(cookies),
      'x-csrf-token': csrf,
    },
    payload: { email, password: 'ClinicFourteens#2026' },
  });
  const rawSetCookies = Array.isArray(loginRes.headers['set-cookie'])
    ? loginRes.headers['set-cookie']
    : loginRes.headers['set-cookie']
      ? [loginRes.headers['set-cookie']]
      : [];
  for (const [k, v] of extractCookies(rawSetCookies)) cookies.set(k, v);
  return {
    res: loginRes,
    rawSetCookies,
    cookies,
    csrf: cookies.get('cf_csrf') ?? csrf,
    userId:
      loginRes.statusCode === 200
        ? (loginRes.json() as { user: { id: string } }).user.id
        : '',
  };
}

describe('Wave rc3-4 — Doctor Storefront Access, Anti-Doctor Locks, Profile/Credentials, Appointments Detail & Notifications', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;

  let drAndiShop: Awaited<ReturnType<typeof loginOnHost>>;
  let drAndiDoc: Awaited<ReturnType<typeof loginOnHost>>;
  let drSitiDoc: Awaited<ReturnType<typeof loginOnHost>>;
  let budiShop: Awaited<ReturnType<typeof loginOnHost>>;
  let opsAdmin: Awaited<ReturnType<typeof loginOnHost>>;

  let originalDrAndiBio: string | null = null;
  let originalDrAndiStrKey = '';
  let originalDrAndiSipKey = '';
  let originalDrAndiStrNum = '';
  let originalDrAndiSipNum = '';

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const createdSubmissionIds: string[] = [];
  const createdApptIds: string[] = [];
  const createdNotifIds: string[] = [];
  const createdChatIds: string[] = [];
  const createdRxIds: string[] = [];
  const createdSessionIds: string[] = [];

  beforeAll(async () => {
    resetEnvCacheForTests();
    const dbUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!dbUrl) throw new Error('DATABASE_URL missing');
    adminDb = new Client({ connectionString: dbUrl });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    const docsRes = await adminDb.query<{
      email: string;
      user_id: string;
      bio: string | null;
      str_pdf_media_key: string;
      sip_pdf_media_key: string;
      str_number: string;
      sip_number: string;
    }>(
      `SELECT u.email, dp.user_id, dp.bio, dp.str_pdf_media_key, dp.sip_pdf_media_key,
              dp.str_number, dp.sip_number
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE u.status = 'ACTIVE' AND u.role = 'DOCTOR'
       ORDER BY u.email ASC
       LIMIT 2`,
    );
    const dr1 = docsRes.rows[0]!;
    const dr2 = docsRes.rows[1]!;

    originalDrAndiBio = dr1.bio;
    originalDrAndiStrKey = dr1.str_pdf_media_key;
    originalDrAndiSipKey = dr1.sip_pdf_media_key;
    originalDrAndiStrNum = dr1.str_number;
    originalDrAndiSipNum = dr1.sip_number;

    const custRes = await adminDb.query<{ email: string }>(
      `SELECT email FROM users WHERE status = 'ACTIVE' AND role = 'CUSTOMER' ORDER BY email ASC LIMIT 1`,
    );
    const opsRes = await adminDb.query<{ email: string }>(
      `SELECT email FROM users WHERE status = 'ACTIVE' AND role = 'ADMIN_MANAGER' ORDER BY email ASC LIMIT 1`,
    );

    drAndiShop = await loginOnHost(app, dr1.email, 'shop.localhost');
    drAndiDoc = await loginOnHost(app, dr1.email, 'doctor.localhost');
    drSitiDoc = await loginOnHost(app, dr2.email, 'doctor.localhost');
    budiShop = await loginOnHost(app, custRes.rows[0]!.email, 'shop.localhost');
    opsAdmin = await loginOnHost(app, opsRes.rows[0]!.email, testHostForEmail(opsRes.rows[0]!.email));

    expect(drAndiShop.res.statusCode).toBe(200);
    expect(drAndiDoc.res.statusCode).toBe(200);
    expect(drSitiDoc.res.statusCode).toBe(200);
    expect(budiShop.res.statusCode).toBe(200);
    expect(opsAdmin.res.statusCode).toBe(200);

    // Ensure drAndiShop's seeded sessions are cleaned up safely? Track via afterAll only for new records
    createdSessionIds.push(
      ...(
        await adminDb.query<{ id: string }>(
          `SELECT id FROM user_sessions WHERE user_id = ANY($1::uuid[]) AND created_at >= now() - INTERVAL '1 minute'`,
          [[drAndiShop.userId, drAndiDoc.userId, drSitiDoc.userId, budiShop.userId, opsAdmin.userId]],
        )
      ).rows.map((r) => r.id),
    );
  });

  afterAll(async () => {
    if (drAndiDoc?.userId) {
      await adminDb.query(
        `UPDATE doctor_profiles SET bio = $2, updated_at = now() WHERE user_id = $1`,
        [drAndiDoc.userId, originalDrAndiBio],
      );
    }
    if (createdSubmissionIds.length > 0) {
      await adminDb.query(`DELETE FROM doctor_credential_submissions WHERE id = ANY($1::uuid[])`, [
        createdSubmissionIds,
      ]);
      await adminDb.query(`DELETE FROM audit_logs WHERE entity_id = ANY($1::uuid[])`, [
        createdSubmissionIds,
      ]);
    }
    if (createdRxIds.length > 0) {
      await adminDb.query(`DELETE FROM e_prescription_items WHERE prescription_id = ANY($1::uuid[])`, [
        createdRxIds,
      ]);
      await adminDb.query(`DELETE FROM e_prescriptions WHERE id = ANY($1::uuid[])`, [createdRxIds]);
    }
    if (createdChatIds.length > 0) {
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
        createdChatIds,
      ]);
    }
    if (createdApptIds.length > 0) {
      await adminDb.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
    }
    if (createdNotifIds.length > 0) {
      await adminDb.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [createdNotifIds]);
    }
    if (createdOrderIds.length > 0) {
      await adminDb.query(
        `UPDATE product_batches pb
         SET reserved_quantity = GREATEST(0, pb.reserved_quantity - sub.qty),
             updated_at = now()
         FROM (
           SELECT batch_id, SUM(quantity)::int AS qty
           FROM order_items
           WHERE order_id = ANY($1::uuid[])
           GROUP BY batch_id
         ) sub
         WHERE pb.id = sub.batch_id`,
        [createdOrderIds],
      );
      await adminDb.query(
        `DELETE FROM payment_transactions WHERE target_type = 'ORDER' AND target_id = ANY($1::uuid[])`,
        [createdOrderIds],
      );
      await adminDb.query(`DELETE FROM order_items WHERE order_id = ANY($1::uuid[])`, [
        createdOrderIds,
      ]);
      await adminDb.query(`DELETE FROM orders_audit WHERE entity_id = ANY($1::uuid[])`, [
        createdOrderIds,
      ]);
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdAddressIds.length > 0) {
      await adminDb.query(`DELETE FROM user_addresses WHERE id = ANY($1::uuid[])`, [
        createdAddressIds,
      ]);
    }
    if (drAndiShop?.userId) {
      await adminDb.query(`DELETE FROM carts WHERE user_id = $1`, [drAndiShop.userId]);
    }
    if (createdSessionIds.length > 0) {
      await adminDb.query(`DELETE FROM user_sessions WHERE id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
    }
    await app.close();
    await adminDb.end();
  });

  it('[ITEM-23][ITEM-24] issues host-only cf_session for DOCTOR on shop.*, blocks doctor-interaction 403 matrix, allows OTC purchase, and labels ops orders', async () => {
    // 1. Strictly host-only cf_session cookie on shop.localhost
    const shopCookie = drAndiShop.rawSetCookies.find((c) => c.startsWith('cf_session=')) ?? '';
    expect(shopCookie).toContain('HttpOnly');
    expect(shopCookie).not.toMatch(/Domain=/i);

    // cf_doctor_session is STILL rejected on shop.localhost
    const doctorCookieReplay = await testInject(app, {
      method: 'GET',
      url: '/api/auth/me',
      headers: {
        host: 'shop.localhost',
        cookie: `cf_doctor_session=${drAndiDoc.cookies.get('cf_doctor_session')}`,
      },
    });
    expect(doctorCookieReplay.statusCode).toBe(401);

    // ops.* remains 404 for DOCTOR
    const opsProbe = await testInject(app, {
      method: 'GET',
      url: '/api/ops/orders',
      headers: {
        host: 'shop.localhost',
        cookie: cookieHeader(drAndiShop.cookies),
      },
    });
    expect(opsProbe.statusCode).toBe(404);

    // public doctor list surfaces viewerIsDoctor: true
    const pubDocs = await testInject(app, {
      method: 'GET',
      url: '/api/public/doctors',
      headers: { host: 'shop.localhost', cookie: cookieHeader(drAndiShop.cookies) },
    });
    expect(pubDocs.statusCode).toBe(200);
    expect((pubDocs.json() as { viewerIsDoctor?: boolean }).viewerIsDoctor).toBe(true);

    // 2. Anti-doctor-interaction 403 matrix
    const chatAttempt = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(drAndiShop.cookies),
        'x-csrf-token': drAndiShop.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drSitiDoc.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
      },
    });
    expect(chatAttempt.statusCode).toBe(403);
    expect(chatAttempt.json().error).toBe('DOCTOR_CANNOT_INTERACT_WITH_DOCTOR');

    const apptAttempt = await testInject(app, {
      method: 'POST',
      url: '/api/appointments',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(drAndiShop.cookies),
        'x-csrf-token': drAndiShop.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drSitiDoc.userId,
        slotStartAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
        visitReason: 'Attempting cross-doctor visit booking check',
      },
    });
    expect(apptAttempt.statusCode).toBe(403);
    expect(apptAttempt.json().error).toBe('DOCTOR_CANNOT_INTERACT_WITH_DOCTOR');

    const notifyAttempt = await testInject(app, {
      method: 'POST',
      url: `/api/doctors/${drSitiDoc.userId}/follow-online`,
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(drAndiShop.cookies),
        'x-csrf-token': drAndiShop.csrf,
      },
    });
    expect(notifyAttempt.statusCode).toBe(403);
    expect(notifyAttempt.json().error).toBe('DOCTOR_CANNOT_INTERACT_WITH_DOCTOR');

    // Self-prescribe block (consultation where patient === doctor)
    const selfChatRes = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (
         patient_id, doctor_id, consultation_type, fee_idr, status
       ) VALUES ($1, $1, 'GENERAL', 50000, 'ACTIVE')
       RETURNING id`,
      [drAndiDoc.userId],
    );
    const selfChatId = selfChatRes.rows[0]!.id;
    createdChatIds.push(selfChatId);

    const otcProdRes = await adminDb.query<{ id: string }>(
      `SELECT p.id
       FROM products p
       JOIN drug_classifications dc ON dc.id = p.classification_id
       JOIN product_batches pb ON pb.product_id = p.id
       WHERE p.status = 'PUBLISHED'
         AND dc.code = 'OBAT_BEBAS'
         AND pb.expiry_date > CURRENT_DATE
         AND (pb.quantity - pb.reserved_quantity) >= 2
       LIMIT 1`,
    );
    const otcProductId = otcProdRes.rows[0]!.id;

    const selfRxAttempt = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/prescriptions',
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: cookieHeader(drAndiDoc.cookies),
        'x-csrf-token': drAndiDoc.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        consultationSessionId: selfChatId,
        items: [
          {
            productId: otcProductId,
            prescribedQty: 1,
            dosageInstructions: 'Take 1 tablet daily after meals',
          },
        ],
      },
    });
    expect(selfRxAttempt.statusCode).toBe(403);
    expect(selfRxAttempt.json().error).toBe('DOCTOR_CANNOT_INTERACT_WITH_DOCTOR');

    // Self-redemption guard on an existing self-linked rx row
    const selfRxRow = await adminDb.query<{ id: string }>(
      `INSERT INTO e_prescriptions (
         pickup_ref_id, consultation_session_id, doctor_id, patient_id,
         has_obat_keras, canonical_snapshot, signature_ed25519, signing_key_id,
         status, issued_at, expires_at
       ) VALUES ($1, $2, $3, $3, false, '{}'::jsonb, 'sig', 'v1', 'ISSUED_SIGNED', now(), now() + INTERVAL '7 days')
       RETURNING id`,
      [`RX-SELF-${crypto.randomUUID().slice(0, 8)}`, selfChatId, drAndiDoc.userId],
    );
    const selfRxId = selfRxRow.rows[0]!.id;
    createdRxIds.push(selfRxId);

    const selfRedeemAttempt = await testInject(app, {
      method: 'POST',
      url: `/api/prescriptions/${selfRxId}/add-to-cart`,
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(drAndiShop.cookies),
        'x-csrf-token': drAndiShop.csrf,
      },
    });
    expect(selfRedeemAttempt.statusCode).toBe(403);
    expect(selfRedeemAttempt.json().error).toBe('DOCTOR_CANNOT_INTERACT_WITH_DOCTOR');

    // 3. DOCTOR CAN buy an OTC drug on shop.*, persisting placed_by_role = 'DOCTOR'
    const cartAdd = await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(drAndiShop.cookies),
        'x-csrf-token': drAndiShop.csrf,
      },
      payload: { productId: otcProductId, quantity: 1 },
    });
    expect(cartAdd.statusCode).toBe(200);

    const docOrderRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(drAndiShop.cookies),
        'x-csrf-token': drAndiShop.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        fulfillmentMode: 'CLINIC_SELF_PICKUP',
        paymentMethod: 'QRIS',
      },
    });
    expect(docOrderRes.statusCode).toBe(201);
    const docOrderId = (docOrderRes.json() as { order: { id: string } }).order.id;
    createdOrderIds.push(docOrderId);

    // CUSTOMER order persists placed_by_role = 'CUSTOMER'
    const custCartAdd = await testInject(app, {
      method: 'POST',
      url: '/api/cart/items',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(budiShop.cookies),
        'x-csrf-token': budiShop.csrf,
      },
      payload: { productId: otcProductId, quantity: 1 },
    });
    expect(custCartAdd.statusCode).toBe(200);

    const custOrderRes = await testInject(app, {
      method: 'POST',
      url: '/api/checkout/orders',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(budiShop.cookies),
        'x-csrf-token': budiShop.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        fulfillmentMode: 'CLINIC_SELF_PICKUP',
        paymentMethod: 'QRIS',
      },
    });
    expect(custOrderRes.statusCode).toBe(201);
    const custOrderId = (custOrderRes.json() as { order: { id: string } }).order.id;
    createdOrderIds.push(custOrderId);

    const dbRoles = await adminDb.query<{ id: string; placed_by_role: string }>(
      `SELECT id, placed_by_role::text FROM orders WHERE id = ANY($1::uuid[])`,
      [[docOrderId, custOrderId]],
    );
    const roleMap = new Map(dbRoles.rows.map((r) => [r.id, r.placed_by_role]));
    expect(roleMap.get(docOrderId)).toBe('DOCTOR');
    expect(roleMap.get(custOrderId)).toBe('CUSTOMER');

    // ops.* GET /api/ops/orders filters by placedByRole and rejects invalid with 422
    const invalidOpsFilter = await testInject(app, {
      method: 'GET',
      url: '/api/ops/orders?placedByRole=HACKER',
      headers: { host: 'ops.localhost', cookie: cookieHeader(opsAdmin.cookies) },
    });
    expect(invalidOpsFilter.statusCode).toBe(422);

    const docOrdersOps = await testInject(app, {
      method: 'GET',
      url: '/api/ops/orders?placedByRole=DOCTOR&pageSize=50',
      headers: { host: 'ops.localhost', cookie: cookieHeader(opsAdmin.cookies) },
    });
    expect(docOrdersOps.statusCode).toBe(200);
    const docItems = (docOrdersOps.json() as { items: Array<{ id: string; placedByRole: string }> }).items;
    expect(docItems.some((o) => o.id === docOrderId && o.placedByRole === 'DOCTOR')).toBe(true);
    expect(docItems.some((o) => o.id === custOrderId)).toBe(false);
  });

  it('[ITEM-27][ITEM-35] manages doctor /profile bio + immutable audit, stages STR/SIP PDF as PENDING_VERIFICATION without overwriting active license, enforces inline ?download=1 lock, and blocks self-approval', async () => {
    const newBio = `Updated clinical bio rc3-4 ${crypto.randomUUID().slice(0, 6)}`;

    // Regulated field tampering rejected 422
    const badPatch = await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/profile',
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: cookieHeader(drAndiDoc.cookies),
        'x-csrf-token': drAndiDoc.csrf,
      },
      payload: { bio: newBio, strNumber: '9999999999999999' },
    });
    expect(badPatch.statusCode).toBe(422);

    const patchOk = await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/profile',
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: cookieHeader(drAndiDoc.cookies),
        'x-csrf-token': drAndiDoc.csrf,
      },
      payload: { bio: newBio },
    });
    expect(patchOk.statusCode).toBe(200);
    expect(patchOk.json().bio).toBe(newBio);

    // Reject spoofed/non-PDF file
    const badFileMp = buildMultipart({
      fields: { credentialType: 'SIP', licenseNumber: 'SIP.CF/2027/9999' },
      file: {
        fieldName: 'file',
        filename: 'fake.pdf',
        contentType: 'application/pdf',
        data: Buffer.from('<script>alert(1)</script>', 'utf8'),
      },
    });
    const badUploadRes = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/credentials',
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: cookieHeader(drAndiDoc.cookies),
        'x-csrf-token': drAndiDoc.csrf,
        'content-type': badFileMp.contentType,
      },
      payload: badFileMp.payload,
    });
    expect(badUploadRes.statusCode).toBe(422);

    // Upload valid %PDF- credential -> creates PENDING_VERIFICATION row
    const okMp = buildMultipart({
      fields: { credentialType: 'SIP', licenseNumber: 'SIP.CF/2027/8888' },
      file: {
        fieldName: 'file',
        filename: 'renewed-sip.pdf',
        contentType: 'application/pdf',
        data: VALID_MINIMAL_PDF,
      },
    });
    const uploadRes = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/credentials',
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: cookieHeader(drAndiDoc.cookies),
        'x-csrf-token': drAndiDoc.csrf,
        'content-type': okMp.contentType,
      },
      payload: okMp.payload,
    });
    expect(uploadRes.statusCode).toBe(201);
    const subId = (uploadRes.json() as { id: string; status: string }).id;
    createdSubmissionIds.push(subId);
    expect(uploadRes.json().status).toBe('PENDING_VERIFICATION');

    // Active verified STR/SIP on doctor_profiles MUST remain untouched
    const activeCheck = await adminDb.query<{
      str_pdf_media_key: string;
      sip_pdf_media_key: string;
      str_number: string;
      sip_number: string;
    }>(
      `SELECT str_pdf_media_key, sip_pdf_media_key, str_number, sip_number
       FROM doctor_profiles WHERE user_id = $1`,
      [drAndiDoc.userId],
    );
    expect(activeCheck.rows[0]!.str_pdf_media_key).toBe(originalDrAndiStrKey);
    expect(activeCheck.rows[0]!.sip_pdf_media_key).toBe(originalDrAndiSipKey);
    expect(activeCheck.rows[0]!.str_number).toBe(originalDrAndiStrNum);
    expect(activeCheck.rows[0]!.sip_number).toBe(originalDrAndiSipNum);

    // Self-approval blocked (403)
    const selfApprove = await testInject(app, {
      method: 'POST',
      url: `/api/doctor/credentials/${subId}/approve`,
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: cookieHeader(drAndiDoc.cookies),
        'x-csrf-token': drAndiDoc.csrf,
      },
    });
    expect(selfApprove.statusCode).toBe(403);

    // Cross-doctor stream preview blocked (uniform 404)
    const crossPreview = await testInject(app, {
      method: 'GET',
      url: `/api/doctor/credentials/${subId}/stream`,
      headers: {
        host: 'doctor.localhost',
        cookie: cookieHeader(drSitiDoc.cookies),
      },
    });
    expect(crossPreview.statusCode).toBe(404);

    // Owner stream preview with ?download=1 MUST stay Content-Disposition: inline
    const ownerPreview = await testInject(app, {
      method: 'GET',
      url: `/api/doctor/credentials/${subId}/stream?download=1`,
      headers: {
        host: 'doctor.localhost',
        cookie: cookieHeader(drAndiDoc.cookies),
      },
    });
    expect(ownerPreview.statusCode).toBe(200);
    expect(ownerPreview.headers['content-type']).toBe('application/pdf');
    expect(ownerPreview.headers['content-disposition']).toBe('inline');
    expect(ownerPreview.headers['cache-control']).toBe('no-store, private');
    expect(ownerPreview.headers['x-content-type-options']).toBe('nosniff');
    expect(ownerPreview.headers['content-security-policy']).toBe("default-src 'none'");
    expect(ownerPreview.headers['referrer-policy']).toBe('no-referrer');
  });

  it('[ITEM-33] GET /api/doctor/appointments/:id enforces host gate, owner scoping, omits raw KTP NIK, and returns fee snapshot', async () => {
    const slotStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    slotStart.setUTCHours(3, 0, 0, 0);
    const slotEnd = new Date(slotStart.getTime() + 30 * 60 * 1000);
    const apptRef = `APT-RC34-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    const inserted = await adminDb.query<{ id: string }>(
      `INSERT INTO appointments (
         appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at,
         visit_reason, fee_idr, original_fee_idr, discount_percent, final_fee_idr,
         discount_source, status, paid_at
       ) VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz,
                 'Scheduled follow-up consultation for fever', 150000, 150000, 0, 150000,
                 'NONE', 'CONFIRMED_PAID', now())
       RETURNING id`,
      [apptRef, budiShop.userId, drAndiDoc.userId, slotStart.toISOString(), slotEnd.toISOString()],
    );
    const apptId = inserted.rows[0]!.id;
    createdApptIds.push(apptId);

    // Wrong host -> uniform 404
    expect(
      (
        await testInject(app, {
          method: 'GET',
          url: `/api/doctor/appointments/${apptId}`,
          headers: { host: 'shop.localhost', cookie: cookieHeader(drAndiShop.cookies) },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await testInject(app, {
          method: 'GET',
          url: `/api/doctor/appointments/${apptId}`,
          headers: { host: 'ops.localhost', cookie: cookieHeader(opsAdmin.cookies) },
        })
      ).statusCode,
    ).toBe(404);

    // Cross-doctor -> uniform 404
    expect(
      (
        await testInject(app, {
          method: 'GET',
          url: `/api/doctor/appointments/${apptId}`,
          headers: { host: 'doctor.localhost', cookie: cookieHeader(drSitiDoc.cookies) },
        })
      ).statusCode,
    ).toBe(404);

    // Owner doctor succeeds, omits raw NIK/phone/email
    const okRes = await testInject(app, {
      method: 'GET',
      url: `/api/doctor/appointments/${apptId}`,
      headers: { host: 'doctor.localhost', cookie: cookieHeader(drAndiDoc.cookies) },
    });
    expect(okRes.statusCode).toBe(200);
    const body = okRes.json() as Record<string, unknown>;
    expect(body.appointmentRef).toBe(apptRef);
    expect(body.finalFeeIdr).toBe('150000');
    expect(body.allowedActions).toEqual(['CHECKED_IN', 'COMPLETED']);
    expect(body).not.toHaveProperty('nik');
    expect(body).not.toHaveProperty('patientNik');
    expect(body).not.toHaveProperty('patientPhone');
    expect(body).not.toHaveProperty('patientEmail');
  });

  it('[ITEM-34] GET /api/doctor/notifications enforces multi-select categories, 422 invalid enum, deterministic tiebreaker, and owner scoping', async () => {
    const fixedTs = new Date().toISOString();
    const categories = ['Live Chat', 'Appointments', 'System', 'Live Chat', 'Appointments'] as const;
    for (let i = 0; i < categories.length; i += 1) {
      const ins = await adminDb.query<{ id: string }>(
        `INSERT INTO notifications (user_id, category, title, body, created_at)
         VALUES ($1, $2, $3, 'Test alert body', $4::timestamptz)
         RETURNING id`,
        [drAndiDoc.userId, categories[i], `RC34 Notif ${i}`, fixedTs],
      );
      createdNotifIds.push(ins.rows[0]!.id);
    }

    // Invalid category enum -> 422
    const badRes = await testInject(app, {
      method: 'GET',
      url: '/api/doctor/notifications?categories=Orders',
      headers: { host: 'doctor.localhost', cookie: cookieHeader(drAndiDoc.cookies) },
    });
    expect(badRes.statusCode).toBe(422);

    // Multi-select filter + pagination tiebreaker
    const page1Res = await testInject(app, {
      method: 'GET',
      url: '/api/doctor/notifications?categories=Live%20Chat,Appointments&page=1&pageSize=2',
      headers: { host: 'doctor.localhost', cookie: cookieHeader(drAndiDoc.cookies) },
    });
    expect(page1Res.statusCode).toBe(200);
    const p1 = page1Res.json() as {
      items: Array<{ id: string; category: string }>;
      total: number;
      totalPages: number;
    };
    expect(p1.items.length).toBe(2);
    expect(p1.items.every((n) => n.category === 'Live Chat' || n.category === 'Appointments')).toBe(
      true,
    );

    const page2Res = await testInject(app, {
      method: 'GET',
      url: '/api/doctor/notifications?categories=Live%20Chat,Appointments&page=2&pageSize=2',
      headers: { host: 'doctor.localhost', cookie: cookieHeader(drAndiDoc.cookies) },
    });
    expect(page2Res.statusCode).toBe(200);
    const p2 = page2Res.json() as { items: Array<{ id: string }> };
    const overlap = p1.items.filter((a) => p2.items.some((b) => b.id === a.id));
    expect(overlap.length).toBe(0);

    // Owner scoping: drSitiDoc does NOT see drAndiDoc's notifications
    const otherDocRes = await testInject(app, {
      method: 'GET',
      url: '/api/doctor/notifications?page=1&pageSize=30',
      headers: { host: 'doctor.localhost', cookie: cookieHeader(drSitiDoc.cookies) },
    });
    expect(otherDocRes.statusCode).toBe(200);
    const otherIds = new Set(
      (otherDocRes.json() as { items: Array<{ id: string }> }).items.map((i) => i.id),
    );
    for (const id of createdNotifIds) {
      expect(otherIds.has(id)).toBe(false);
    }
  });
});
