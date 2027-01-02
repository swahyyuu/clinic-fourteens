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
    headers: {
      host,
      origin: `http://${host}`,
      cookie: cookieHeader(cookies),
      'x-csrf-token': csrf,
    },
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

describe('Wave rc3-3: Wishlist Media URLs, Customer Pagination (5 Endpoints) & Prescriptions Multi-Select Filters', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };
  let drAndi: { cookies: Map<string, string>; csrf: string; userId: string };
  let adminManager: { cookies: Map<string, string>; csrf: string; userId: string };

  const createdNotifIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdApptIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdChatIds: string[] = [];
  const createdRxIds: string[] = [];
  let wishlistedProductId: string | null = null;
  let hadExistingWishlistRow = false;

  beforeAll(async () => {
    const dbUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!dbUrl) throw new Error('DATABASE_URL missing');
    adminDb = new Client({ connectionString: dbUrl });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    budi = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    siti = await loginUser(app, 'siti.rahma@clinicfourteens.local');
    drAndi = await loginUser(app, 'dr.andi@clinicfourteens.local');
    adminManager = await loginUser(app, 'manager@clinicfourteens.local');

    // Seed identical-timestamp notifications for Budi (deterministic id DESC tiebreaker)
    const tiedTs = '2026-12-20T05:00:00.000Z';
    for (let i = 0; i < 4; i++) {
      const nRes = await adminDb.query<{ id: string }>(
        `INSERT INTO notifications (user_id, category, title, body, created_at)
         VALUES ($1, 'Orders', $2, $3, $4::timestamptz)
         RETURNING id`,
        [budi.userId, `RC33 Tied Notif ${i}`, `Body ${i}`, tiedTs],
      );
      createdNotifIds.push(nRes.rows[0]!.id);
    }

    // Seed identical-timestamp tickets for Budi
    for (let i = 0; i < 4; i++) {
      const ref = `TKT-RC33-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const tRes = await adminDb.query<{ id: string }>(
        `INSERT INTO support_tickets (ticket_ref, user_id, category, priority, status, subject, created_at, updated_at)
         VALUES ($1, $2, 'ORDER_DELIVERY', 'NORMAL', 'OPEN', $3, $4::timestamptz, $4::timestamptz)
         RETURNING id`,
        [ref, budi.userId, `RC33 Pagination Ticket ${i}`, tiedTs],
      );
      createdTicketIds.push(tRes.rows[0]!.id);
    }

    // Seed identical-timestamp appointments for Budi (distinct future slots so uq_appointments_active_slot passes)
    for (let i = 0; i < 4; i++) {
      const ref = `APT-RC33-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const slotStart = new Date(Date.UTC(2028, 4, 10 + i, 2, 0, 0));
      const slotEnd = new Date(slotStart.getTime() + 30 * 60 * 1000);
      const aRes = await adminDb.query<{ id: string }>(
        `INSERT INTO appointments (
           appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at,
           visit_reason, fee_idr, status, created_at, updated_at
         ) VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, 'RC33 pagination test visit', 150000, 'COMPLETED', $6::timestamptz, $6::timestamptz)
         RETURNING id`,
        [ref, budi.userId, drAndi.userId, slotStart.toISOString(), slotEnd.toISOString(), tiedTs],
      );
      createdApptIds.push(aRes.rows[0]!.id);
    }

    // Seed identical-timestamp orders for Budi
    for (let i = 0; i < 3; i++) {
      const ref = `ORD-RC33-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const oRes = await adminDb.query<{ id: string }>(
        `INSERT INTO orders (order_ref, user_id, fulfillment_mode, otc_subtotal_idr, grand_total_idr, status, created_at, updated_at)
         VALUES ($1, $2, 'CLINIC_SELF_PICKUP', 15000, 15000, 'COMPLETED', $3::timestamptz, $3::timestamptz)
         RETURNING id`,
        [ref, budi.userId, tiedTs],
      );
      createdOrderIds.push(oRes.rows[0]!.id);
    }

    // Seed consultation + prescriptions across statuses, paths, and WIB dates for Budi + 1 for Siti (cross-user isolation)
    const prodRes = await adminDb.query<{ id: string }>(
      `SELECT id FROM products WHERE status = 'PUBLISHED' ORDER BY id ASC LIMIT 1`,
    );
    const productId = prodRes.rows[0]!.id;

    const cBudi = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status, started_at, closed_at)
       VALUES ($1, $2, 'GENERAL', 35000, 'CLOSED_DUAL', now() - INTERVAL '2 days', now() - INTERVAL '1 day')
       RETURNING id`,
      [budi.userId, drAndi.userId],
    );
    createdChatIds.push(cBudi.rows[0]!.id);

    const cSiti = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status, started_at, closed_at)
       VALUES ($1, $2, 'GENERAL', 35000, 'CLOSED_DUAL', now() - INTERVAL '2 days', now() - INTERVAL '1 day')
       RETURNING id`,
      [siti.userId, drAndi.userId],
    );
    createdChatIds.push(cSiti.rows[0]!.id);

    const rxSpecs = [
      // Path A Online, 2026-11-10 WIB (2026-11-10 10:00 WIB = 03:00Z)
      {
        patientId: budi.userId,
        chatId: cBudi.rows[0]!.id,
        status: 'CONSUMED_ONLINE',
        issuedAt: '2026-11-10T03:00:00.000Z',
        expiresAt: '2028-11-17T03:00:00.000Z',
      },
      // Path B Pickup, 2026-11-15 WIB (2026-11-15 23:30 WIB = 16:30Z)
      {
        patientId: budi.userId,
        chatId: cBudi.rows[0]!.id,
        status: 'ACTIVE_PICKUP',
        issuedAt: '2026-11-15T16:30:00.000Z',
        expiresAt: '2028-11-22T16:30:00.000Z',
      },
      // Unassigned ISSUED_SIGNED, 2026-11-20 WIB (tied timestamp #1)
      {
        patientId: budi.userId,
        chatId: cBudi.rows[0]!.id,
        status: 'ISSUED_SIGNED',
        issuedAt: '2026-11-20T05:00:00.000Z',
        expiresAt: '2028-11-27T05:00:00.000Z',
      },
      // Unassigned VOIDED, 2026-11-20 WIB (tied timestamp #2)
      {
        patientId: budi.userId,
        chatId: cBudi.rows[0]!.id,
        status: 'VOIDED',
        issuedAt: '2026-11-20T05:00:00.000Z',
        expiresAt: '2028-11-27T05:00:00.000Z',
      },
      // Siti's prescription (must NEVER leak to Budi)
      {
        patientId: siti.userId,
        chatId: cSiti.rows[0]!.id,
        status: 'ISSUED_SIGNED',
        issuedAt: '2026-11-15T16:30:00.000Z',
        expiresAt: '2028-11-22T16:30:00.000Z',
      },
    ];

    for (const spec of rxSpecs) {
      const ref = `RX-RC33-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const rxRes = await adminDb.query<{ id: string }>(
        `INSERT INTO e_prescriptions (
           pickup_ref_id, consultation_session_id, doctor_id, patient_id,
           has_obat_keras, canonical_snapshot, signature_ed25519, signing_key_id,
           status, issued_at, expires_at
         ) VALUES ($1, $2, $3, $4, false, '{}'::jsonb, 'sig-placeholder', 'rx-v1', $5::rx_status_enum, $6::timestamptz, $7::timestamptz)
         RETURNING id`,
        [ref, spec.chatId, drAndi.userId, spec.patientId, spec.status, spec.issuedAt, spec.expiresAt],
      );
      const rxId = rxRes.rows[0]!.id;
      createdRxIds.push(rxId);
      await adminDb.query(
        `INSERT INTO e_prescription_items (prescription_id, product_id, prescribed_qty, dosage_instructions)
         VALUES ($1, $2, 1, '1x1 daily')`,
        [rxId, productId],
      );
    }

    // Pick a published product with a medicine-image/ key for wishlist media verification
    const mediaProdRes = await adminDb.query<{ id: string }>(
      `SELECT id FROM products
       WHERE status = 'PUBLISHED' AND jsonb_array_length(image_media_keys) > 0
       ORDER BY id ASC LIMIT 1`,
    );
    wishlistedProductId = mediaProdRes.rows[0]?.id ?? productId;
    const existingWl = await adminDb.query<{ product_id: string }>(
      `SELECT product_id FROM wishlists WHERE user_id = $1 AND product_id = $2`,
      [budi.userId, wishlistedProductId],
    );
    hadExistingWishlistRow = existingWl.rows.length > 0;
    if (!hadExistingWishlistRow) {
      await adminDb.query(`INSERT INTO wishlists (user_id, product_id) VALUES ($1, $2)`, [
        budi.userId,
        wishlistedProductId,
      ]);
    }
  });

  afterAll(async () => {
    if (wishlistedProductId && !hadExistingWishlistRow) {
      await adminDb.query(`DELETE FROM wishlists WHERE user_id = $1 AND product_id = $2`, [
        budi.userId,
        wishlistedProductId,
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
    if (createdOrderIds.length > 0) {
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdApptIds.length > 0) {
      await adminDb.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
    }
    if (createdTicketIds.length > 0) {
      await adminDb.query(`DELETE FROM support_tickets WHERE id = ANY($1::uuid[])`, [
        createdTicketIds,
      ]);
    }
    if (createdNotifIds.length > 0) {
      await adminDb.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [createdNotifIds]);
    }
    await app.close();
    await adminDb.end();
  });

  it('[ITEM-10] GET /api/account/wishlist returns /media/ .webp imageUrls with zero docs/ or localhost:9000 URLs', async () => {
    const res = await testInject(app, {
      method: 'GET',
      url: '/api/account/wishlist',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      items: Array<{ productId: string; imageUrls?: string[] }>;
    };
    const match = body.items.find((i) => i.productId === wishlistedProductId);
    expect(match).toBeDefined();
    expect(Array.isArray(match?.imageUrls)).toBe(true);
    expect((match?.imageUrls ?? []).length).toBeGreaterThan(0);
    for (const url of match?.imageUrls ?? []) {
      expect(url.startsWith('/media/') || url.startsWith('/api/public/media/')).toBe(true);
      expect(url).toContain('.webp');
      expect(url).not.toContain('docs/');
      expect(url).not.toContain('localhost:9000');
    }
  });

  it('[ITEM-12] All 5 customer listing endpoints return pagination metadata, reject invalid page/pageSize with 422, and enforce deterministic id DESC tiebreaker', async () => {
    const endpoints = [
      '/api/notifications',
      '/api/tickets',
      '/api/account/prescriptions',
      '/api/account/appointments',
      '/api/account/orders',
    ];

    for (const base of endpoints) {
      // Invalid bounds -> 422
      for (const badQs of ['?page=0', '?page=-1', '?page=abc', '?pageSize=0', '?pageSize=999']) {
        const badRes = await testInject(app, {
          method: 'GET',
          url: `${base}${badQs}`,
          headers: { cookie: cookieHeader(budi.cookies) },
        });
        expect(badRes.statusCode, `${base}${badQs} should be 422`).toBe(422);
      }

      // Page 1 & Page 2 with pageSize=2 must have disjoint IDs and consistent total/totalPages
      const p1Res = await testInject(app, {
        method: 'GET',
        url: `${base}?page=1&pageSize=2`,
        headers: { cookie: cookieHeader(budi.cookies) },
      });
      expect(p1Res.statusCode, `${base} page 1`).toBe(200);
      const p1 = p1Res.json() as {
        items: Array<{ id: string }>;
        pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      };
      expect(p1.pagination).toBeDefined();
      expect(p1.pagination?.page).toBe(1);
      expect(p1.pagination?.pageSize).toBe(2);
      expect(p1.pagination?.total).toBeGreaterThanOrEqual(3);
      expect(p1.pagination?.totalPages).toBe(Math.max(1, Math.ceil((p1.pagination?.total ?? 0) / 2)));
      expect(p1.items.length).toBe(2);

      const p2Res = await testInject(app, {
        method: 'GET',
        url: `${base}?page=2&pageSize=2`,
        headers: { cookie: cookieHeader(budi.cookies) },
      });
      expect(p2Res.statusCode, `${base} page 2`).toBe(200);
      const p2 = p2Res.json() as {
        items: Array<{ id: string }>;
        pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      };
      expect(p2.pagination?.page).toBe(2);
      expect(p2.pagination?.total).toBe(p1.pagination?.total);
      expect(p2.items.length).toBeGreaterThanOrEqual(1);

      const p1Ids = new Set(p1.items.map((x) => x.id));
      for (const item of p2.items) {
        expect(p1Ids.has(item.id), `${base} duplicate across pages`).toBe(false);
      }

      // Repeat page 1 request to verify deterministic ordering
      const p1Repeat = await testInject(app, {
        method: 'GET',
        url: `${base}?page=1&pageSize=2`,
        headers: { cookie: cookieHeader(budi.cookies) },
      });
      const p1RepeatBody = p1Repeat.json() as { items: Array<{ id: string }> };
      expect(p1RepeatBody.items.map((x) => x.id)).toEqual(p1.items.map((x) => x.id));
    }
  });

  it('[ITEM-13] GET /api/account/prescriptions supports status, path, and WIB date-range filters, rejects invalid inputs with 422, and enforces shop.* host + req.user.id scoping', async () => {
    // Host-gate: ops.localhost -> 404
    const opsHostRes = await testInject(app, {
      method: 'GET',
      url: '/api/account/prescriptions',
      headers: { host: 'ops.localhost', cookie: cookieHeader(adminManager.cookies) },
    });
    expect(opsHostRes.statusCode).toBe(404);

    // Invalid enum / path / date / inverted range -> 422
    for (const badQs of [
      '?status=NOT_A_REAL_STATUS',
      '?path=INVALID_PATH',
      '?fromDate=2026-13-01',
      '?fromDate=2026-02-30',
      '?toDate=not-a-date',
      '?fromDate=2026-11-20&toDate=2026-11-10',
    ]) {
      const badRes = await testInject(app, {
        method: 'GET',
        url: `/api/account/prescriptions${badQs}`,
        headers: { cookie: cookieHeader(budi.cookies) },
      });
      expect(badRes.statusCode, `prescriptions ${badQs} should be 422`).toBe(422);
    }

    // Multi-select status filter
    const statusRes = await testInject(app, {
      method: 'GET',
      url: '/api/account/prescriptions?status=CONSUMED_ONLINE,VOIDED&pageSize=24',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(statusRes.statusCode).toBe(200);
    const statusBody = statusRes.json() as {
      items: Array<{ id: string; status: string; fulfillmentPath: string }>;
    };
    expect(statusBody.items.length).toBeGreaterThanOrEqual(2);
    expect(statusBody.items.every((r) => ['CONSUMED_ONLINE', 'VOIDED'].includes(r.status))).toBe(true);
    // Siti's prescription must never appear
    const sitiRxId = createdRxIds[4]!;
    expect(statusBody.items.some((r) => r.id === sitiRxId)).toBe(false);

    // Path A vs Path B filter
    const pathARes = await testInject(app, {
      method: 'GET',
      url: '/api/account/prescriptions?path=PATH_A_ONLINE&pageSize=24',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(pathARes.statusCode).toBe(200);
    const pathABody = pathARes.json() as {
      items: Array<{ id: string; fulfillmentPath: string }>;
    };
    expect(pathABody.items.some((r) => r.id === createdRxIds[0])).toBe(true);
    expect(pathABody.items.every((r) => r.fulfillmentPath === 'PATH_A_ONLINE')).toBe(true);

    const pathBRes = await testInject(app, {
      method: 'GET',
      url: '/api/account/prescriptions?path=PATH_B_PICKUP&pageSize=24',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(pathBRes.statusCode).toBe(200);
    const pathBBody = pathBRes.json() as {
      items: Array<{ id: string; fulfillmentPath: string }>;
    };
    expect(pathBBody.items.some((r) => r.id === createdRxIds[1])).toBe(true);
    expect(pathBBody.items.every((r) => r.fulfillmentPath === 'PATH_B_PICKUP')).toBe(true);

    // WIB date range: 2026-11-15T16:30:00Z is 2026-11-15 23:30 WIB (so included in 2026-11-15..2026-11-15 WIB!)
    const dateRes = await testInject(app, {
      method: 'GET',
      url: '/api/account/prescriptions?fromDate=2026-11-15&toDate=2026-11-15&pageSize=24',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(dateRes.statusCode).toBe(200);
    const dateBody = dateRes.json() as {
      items: Array<{ id: string; status: string }>;
    };
    expect(dateBody.items.some((r) => r.id === createdRxIds[1])).toBe(true);
    expect(dateBody.items.some((r) => r.id === createdRxIds[0])).toBe(false);
    expect(dateBody.items.some((r) => r.id === createdRxIds[2])).toBe(false);
    // Cross-user isolation even on the exact same WIB timestamp
    expect(dateBody.items.some((r) => r.id === sitiRxId)).toBe(false);
    // Zero raw 16-digit KTP NIK leaked in payload
    expect(JSON.stringify(dateBody)).not.toMatch(/"nik"\s*:/i);
  });
});
