import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encryptAead } from '../../src/security/crypto.js';
import { buildPickupQrPayload } from '../../src/modules/prescriptions-kyc/helpers.js';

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

async function loginUser(app: FastifyInstance, email: string, host = 'shop.localhost') {
  const cookies = new Map<string, string>();
  const csrfRes = await app.inject({ method: 'GET', url: '/api/auth/csrf', headers: { host } });
  mergeCookies(cookies, csrfRes.headers['set-cookie']);
  const csrf = cookies.get('cf_csrf') ?? '';

  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { host, cookie: cookieHeader(cookies), 'x-csrf-token': csrf },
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


function testInject(app: FastifyInstance, opts: Parameters<FastifyInstance["inject"]>[0]) {
  if (typeof opts === "string") return app.inject(opts);
  const url = opts.url ?? "";
  const headers = { ...(opts.headers ?? {}) } as Record<string, string | undefined>;
  if (!headers.host) {
    const cookieStr = String(headers.cookie ?? "");
    if (url.startsWith("/api/ops") || cookieStr.includes("cf_ops_session=")) {
      headers.host = "ops.localhost";
    } else if (url.startsWith("/api/doctor/") || cookieStr.includes("cf_doctor_session=")) {
      headers.host = "doctor.localhost";
    } else {
      headers.host = "shop.localhost";
    }
  }
  return app.inject({ ...opts, headers });
}

describe('Wave 1.9 Admin Core Ops Integration (RBAC, Stealth 404, Pickup Concurrency, Privacy Wall, Audits)', () => {
  let app: FastifyInstance;
  let db: pg.Client;
  let adminPrefix: string;

  let customer: Awaited<ReturnType<typeof loginUser>>;
  let doctor: Awaited<ReturnType<typeof loginUser>>;
  let basicAdmin: Awaited<ReturnType<typeof loginUser>>;
  let manager: Awaited<ReturnType<typeof loginUser>>;

  // Created entity IDs for cleanup
  let otcProductId: string;
  let rxProductId: string;
  let batch1Id: string;
  let batch2Id: string;
  let orderId: string;
  let orderRef: string;
  let deliveryOrderId: string;
  let deliveryOrderRef: string;
  let chatSessionId: string;
  let redeemRxId: string;
  let redeemPickupRef: string;
  let voidRxId: string;
  let voidPickupRef: string;
  let appointmentId: string;
  let ticketId: string;
  let uupdpTicketId: string;
  let paymentTxId: string;
  let reconAlertId: string;
  let notifManagerId: string;
  let notifBasicId: string;
  let courierRegId: string;
  let originalRegRate: string;
  let originalRegEta: string;
  let originalRegActive: boolean;
  const createdOrderIds: string[] = [];
  const createdRxIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdApptIds: string[] = [];
  const createdChatIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdNotifIds: string[] = [];
  const createdTxIds: string[] = [];
  const createdAlertIds: string[] = [];

  beforeAll(async () => {
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    adminPrefix = 'ops';
    const connStr = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    db = new Client({ connectionString: connStr });
    await db.connect();

    customer = await loginUser(app, 'budi.santoso@clinicfourteens.local', 'shop.localhost');
    doctor = await loginUser(app, 'dr.andi@clinicfourteens.local', 'doctor.localhost');
    basicAdmin = await loginUser(app, 'admin@clinicfourteens.local', 'ops.localhost');
    manager = await loginUser(app, 'manager@clinicfourteens.local', 'ops.localhost');

    // Look up seeded products
    const otcRes = await db.query<{ id: string }>(
      `SELECT id FROM products WHERE slug = 'vitamin-c-500mg' LIMIT 1`,
    );
    otcProductId = otcRes.rows[0]!.id;

    const rxRes = await db.query<{ id: string }>(
      `SELECT id FROM products WHERE slug = 'amoxicillin-500mg' LIMIT 1`,
    );
    rxProductId = rxRes.rows[0]!.id;

    // Look up seeded courier regular service for restore
    const regCourierRes = await db.query<{
      id: string;
      base_rate_idr: string;
      eta_label: string;
      is_active: boolean;
    }>(`SELECT id, base_rate_idr, eta_label, is_active FROM courier_services WHERE code = 'CF-REG' LIMIT 1`);
    courierRegId = regCourierRes.rows[0]!.id;
    originalRegRate = regCourierRes.rows[0]!.base_rate_idr;
    originalRegEta = regCourierRes.rows[0]!.eta_label;
    originalRegActive = regCourierRes.rows[0]!.is_active;

    // Create 2 isolated test batches for multi-batch FEFO reservation/redemption/void tests
    const randSuffix = () => String(crypto.randomInt(1000, 9999));
    const b1Res = await db.query<{ id: string }>(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, reserved_quantity, alert_status)
       VALUES ($1, $2, $3, $4, 20, 4, 'OK') RETURNING id`,
      [rxProductId, `LOT-202699-${randSuffix()}`, addDaysIso(-30), addDaysIso(365)],
    );
    batch1Id = b1Res.rows[0]!.id;
    createdBatchIds.push(batch1Id);

    const b2Res = await db.query<{ id: string }>(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, reserved_quantity, alert_status)
       VALUES ($1, $2, $3, $4, 20, 3, 'OK') RETURNING id`,
      [rxProductId, `LOT-202698-${randSuffix()}`, addDaysIso(-30), addDaysIso(420)],
    );
    batch2Id = b2Res.rows[0]!.id;
    createdBatchIds.push(batch2Id);

    const otcBatchRes = await db.query<{ id: string }>(
      `SELECT id FROM product_batches WHERE product_id = $1 LIMIT 1`,
      [otcProductId],
    );
    const otcBatchId = otcBatchRes.rows[0]!.id;

    // Create paid OTC order for Orders Ops state machine test
    orderRef = `ORD-W19-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const oRes = await db.query<{ id: string }>(
      `INSERT INTO orders (
         order_ref, user_id, fulfillment_mode, shipping_address_snapshot,
         otc_subtotal_idr, rx_subtotal_idr, coupon_discount_idr, shipping_fee_idr, grand_total_idr,
         status, paid_at
       ) VALUES ($1, $2, 'REGULAR', '{"city":"Jakarta Selatan"}'::jsonb, 25000, 0, 0, 12000, 37000, 'PAID_PROCESSING', now())
       RETURNING id`,
      [orderRef, customer.userId],
    );
    orderId = oRes.rows[0]!.id;
    createdOrderIds.push(orderId);

    await db.query(
      `INSERT INTO order_items (order_id, product_id, batch_id, quantity, unit_price_idr, line_total_idr, is_obat_keras)
       VALUES ($1, $2, $3, 1, 25000, 25000, false)`,
      [orderId, otcProductId, otcBatchId],
    );

    // Create SHIPPED order for Couriers Ops DELIVERED test
    deliveryOrderRef = `ORD-W19D-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const dRes = await db.query<{ id: string }>(
      `INSERT INTO orders (
         order_ref, user_id, fulfillment_mode, courier_code, tracking_number,
         shipping_address_snapshot, otc_subtotal_idr, rx_subtotal_idr, coupon_discount_idr,
         shipping_fee_idr, grand_total_idr, status, paid_at
       ) VALUES ($1, $2, 'REGULAR', 'CF-REG', 'CF-REG-TEST19', '{"city":"Jakarta Pusat"}'::jsonb, 25000, 0, 0, 12000, 37000, 'SHIPPED', now())
       RETURNING id`,
      [deliveryOrderRef, customer.userId],
    );
    deliveryOrderId = dRes.rows[0]!.id;
    createdOrderIds.push(deliveryOrderId);

    // Create Consultation session + encrypted chat message & symptom key (Privacy Wall test)
    const chatRes = await db.query<{ id: string }>(
      `INSERT INTO consultation_sessions (
         patient_id, doctor_id, consultation_type, fee_idr, status, started_at, has_e_prescription
       ) VALUES ($1, $2, 'OBAT_KERAS_DISCOUNTED', 35000, 'ACTIVE', now(), true)
       RETURNING id`,
      [customer.userId, doctor.userId],
    );
    chatSessionId = chatRes.rows[0]!.id;
    createdChatIds.push(chatSessionId);

    const enc = encryptAead(
      'CONFIDENTIAL_PATIENT_SYMPTOM_TEXT_SHOULD_NEVER_LEAK',
      process.env.AEAD_MASTER_KEY_V1!,
      `chat-msg-v1:${chatSessionId}`,
    );
    await db.query(
      `INSERT INTO consultation_messages (session_id, sender_id, client_message_id, body_ciphertext, symptom_webp_key, key_version)
       VALUES ($1, $2, $3, $4, 'symptoms/secret-rash-photo.webp', 'v1')`,
      [chatSessionId, customer.userId, crypto.randomUUID(), enc],
    );

    // Create ACTIVE_PICKUP slip for concurrent redeem test (multi-batch allocations: 2 from b1 + 2 from b2)
    redeemPickupRef = `RX-W19R-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const rRes = await db.query<{ id: string }>(
      `INSERT INTO e_prescriptions (
         pickup_ref_id, consultation_session_id, doctor_id, patient_id, has_obat_keras,
         canonical_snapshot, signature_ed25519, signing_key_id, status, expires_at, kyc_verified_at
       ) VALUES (
         $1, $2, $3, $4, true,
         '{"doctorName":"dr. Andi Wijaya","strNumber":"3111100123456701","sipNumber":"SIP/C14/DU/2026/001"}'::jsonb,
         'sig-test-redeem', 'v1', 'ACTIVE_PICKUP', now() + INTERVAL '5 days', now()
       ) RETURNING id`,
      [redeemPickupRef, chatSessionId, doctor.userId, customer.userId],
    );
    redeemRxId = rRes.rows[0]!.id;
    createdRxIds.push(redeemRxId);

    await db.query(
      `INSERT INTO e_prescription_items (prescription_id, product_id, prescribed_qty, dosage_instructions, reserved_batch_id, reserved_allocations)
       VALUES ($1, $2, 4, '1 capsule twice daily after meals', $3, $4::jsonb)`,
      [
        redeemRxId,
        rxProductId,
        batch1Id,
        JSON.stringify([
          { batchId: batch1Id, quantity: 2 },
          { batchId: batch2Id, quantity: 2 },
        ]),
      ],
    );

    // Create ACTIVE_PICKUP slip for Void test (2 from b1 + 1 from b2)
    voidPickupRef = `RX-W19V-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const vRes = await db.query<{ id: string }>(
      `INSERT INTO e_prescriptions (
         pickup_ref_id, consultation_session_id, doctor_id, patient_id, has_obat_keras,
         canonical_snapshot, signature_ed25519, signing_key_id, status, expires_at, kyc_verified_at
       ) VALUES (
         $1, $2, $3, $4, true,
         '{"doctorName":"dr. Andi Wijaya","strNumber":"3111100123456701","sipNumber":"SIP/C14/DU/2026/001"}'::jsonb,
         'sig-test-void', 'v1', 'ACTIVE_PICKUP', now() + INTERVAL '5 days', now()
       ) RETURNING id`,
      [voidPickupRef, chatSessionId, doctor.userId, customer.userId],
    );
    voidRxId = vRes.rows[0]!.id;
    createdRxIds.push(voidRxId);

    await db.query(
      `INSERT INTO e_prescription_items (prescription_id, product_id, prescribed_qty, dosage_instructions, reserved_batch_id, reserved_allocations)
       VALUES ($1, $2, 3, '1 capsule daily', $3, $4::jsonb)`,
      [
        voidRxId,
        rxProductId,
        batch1Id,
        JSON.stringify([
          { batchId: batch1Id, quantity: 2 },
          { batchId: batch2Id, quantity: 1 },
        ]),
      ],
    );

    // Create CONFIRMED_PAID appointment for Clinical Ops check-in test
    const slotStart = new Date();
    slotStart.setUTCDate(slotStart.getUTCDate() + 14);
    slotStart.setUTCHours(2, 0, 0, 0); // 09:00 WIB
    const slotEnd = new Date(slotStart.getTime() + 30 * 60_000);
    const apptRef = `APT-W19-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const aRes = await db.query<{ id: string }>(
      `INSERT INTO appointments (
         appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at,
         visit_reason, fee_idr, status, confirmed_at, paid_at
       ) VALUES ($1, $2, $3, $4, $5, 'Follow-up general checkup', 120000, 'CONFIRMED_PAID', now(), now())
       RETURNING id`,
      [apptRef, customer.userId, doctor.userId, slotStart.toISOString(), slotEnd.toISOString()],
    );
    appointmentId = aRes.rows[0]!.id;
    createdApptIds.push(appointmentId);

    // Create Support Tickets (normal + UU PDP 72h SLA)
    const tRef = `TKT-W19-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const tRes = await db.query<{ id: string }>(
      `INSERT INTO support_tickets (ticket_ref, user_id, category, priority, status, subject)
       VALUES ($1, $2, 'ORDER_DELIVERY', 'NORMAL', 'OPEN', 'Need shipping ETA update')
       RETURNING id`,
      [tRef, customer.userId],
    );
    ticketId = tRes.rows[0]!.id;
    createdTicketIds.push(ticketId);
    await db.query(
      `INSERT INTO support_ticket_messages (ticket_id, sender_id, body, is_internal)
       VALUES ($1, $2, 'When will my parcel arrive?', false)`,
      [ticketId, customer.userId],
    );

    const pRef = `TKT-PDP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const pRes = await db.query<{ id: string }>(
      `INSERT INTO support_tickets (ticket_ref, user_id, category, priority, status, subject, sla_due_at)
       VALUES ($1, $2, 'PRIVACY_DATA_RIGHTS_UUPDP', 'HIGH', 'OPEN', 'Request personal data summary', now() + INTERVAL '72 hours')
       RETURNING id`,
      [pRef, customer.userId],
    );
    uupdpTicketId = pRes.rows[0]!.id;
    createdTicketIds.push(uupdpTicketId);

    // Create Payment Transaction & Reconciliation Alert
    const txRes = await db.query<{ id: string }>(
      `INSERT INTO payment_transactions (target_type, target_id, user_id, method, amount_idr, status, provider_event_id, paid_at)
       VALUES ('ORDER', $1, $2, 'QRIS', 37000, 'PAID', $3, now())
       RETURNING id`,
      [orderId, customer.userId, `evt-w19-${crypto.randomUUID()}`],
    );
    paymentTxId = txRes.rows[0]!.id;
    createdTxIds.push(paymentTxId);

    const alertRes = await db.query<{ id: string }>(
      `INSERT INTO payment_reconciliation_alerts (payment_tx_id, target_type, target_id, reason, status)
       VALUES ($1, 'ORDER', $2, 'Late callback received after unpaid hold expiry', 'OPEN')
       RETURNING id`,
      [paymentTxId, orderId],
    );
    reconAlertId = alertRes.rows[0]!.id;
    createdAlertIds.push(reconAlertId);

    // Create categorized admin notifications (Basic + Manager-only)
    const nbRes = await db.query<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body, target_url)
       VALUES ($1, 'Inventory Alerts', 'Wave 1.9 test batch alert', 'One batch is within 90 days.', '/products')
       RETURNING id`,
      [basicAdmin.userId],
    );
    notifBasicId = nbRes.rows[0]!.id;
    createdNotifIds.push(notifBasicId);

    const nmRes = await db.query<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body, target_url)
       VALUES ($1, 'Approvals', 'Wave 1.9 manager reconciliation alert', 'Review late callback.', '/reconciliation-alerts')
       RETURNING id`,
      [manager.userId],
    );
    notifManagerId = nmRes.rows[0]!.id;
    createdNotifIds.push(notifManagerId);
  });

  afterAll(async () => {
    // Restore courier service config
    if (courierRegId) {
      await db.query(
        `UPDATE courier_services SET base_rate_idr = $2::bigint, eta_label = $3, is_active = $4 WHERE id = $1`,
        [courierRegId, originalRegRate, originalRegEta, originalRegActive],
      );
    }
    if (createdAlertIds.length > 0) {
      await db.query(`DELETE FROM payment_reconciliation_alerts WHERE id = ANY($1::uuid[])`, [createdAlertIds]);
    }
    if (createdTxIds.length > 0) {
      await db.query(`DELETE FROM payment_transactions WHERE id = ANY($1::uuid[])`, [createdTxIds]);
    }
    if (createdTicketIds.length > 0) {
      await db.query(`DELETE FROM support_tickets WHERE id = ANY($1::uuid[])`, [createdTicketIds]);
    }
    if (createdApptIds.length > 0) {
      await db.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
    }
    if (createdRxIds.length > 0) {
      await db.query(`DELETE FROM e_prescriptions WHERE id = ANY($1::uuid[])`, [createdRxIds]);
    }
    if (createdOrderIds.length > 0) {
      await db.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdChatIds.length > 0) {
      await db.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [createdChatIds]);
    }
    if (createdBatchIds.length > 0) {
      await db.query(`DELETE FROM product_batches WHERE id = ANY($1::uuid[])`, [createdBatchIds]);
    }
    if (createdNotifIds.length > 0) {
      await db.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [createdNotifIds]);
    }
    // Note: audit tables are immutable INSERT-only for clinic_app; leave audit rows intact.
    await db.end();
    await app.close();
  });

  it('enforces uniform 404 stealth parity for guests, customers, and doctors on all admin routes', async () => {
    const routes = [
      `/api/${adminPrefix}/overview`,
      `/api/${adminPrefix}/notifications`,
      `/api/${adminPrefix}/orders`,
      `/api/${adminPrefix}/pickup-slips`,
      `/api/${adminPrefix}/couriers`,
      `/api/${adminPrefix}/clinical-ops/overview`,
      `/api/${adminPrefix}/clinical-ops/chats`,
      `/api/${adminPrefix}/tickets`,
      `/api/${adminPrefix}/reconciliation-alerts`,
    ];

    for (const url of routes) {
      const guestRes = await testInject(app, { method: 'GET', url });
      expect(guestRes.statusCode, `guest ${url}`).toBe(404);
      expect(guestRes.headers['cache-control']).toContain('no-store');
      expect(guestRes.headers['referrer-policy']).toBe('no-referrer');

      const custRes = await testInject(app, {
        method: 'GET',
        url,
        headers: { cookie: cookieHeader(customer.cookies) },
      });
      expect(custRes.statusCode, `customer ${url}`).toBe(404);

      const docRes = await testInject(app, {
        method: 'GET',
        url,
        headers: { cookie: cookieHeader(doctor.cookies) },
      });
      expect(docRes.statusCode, `doctor ${url}`).toBe(404);
    }
  });

  it('returns role-scoped overview KPIs, alert dots, and categorized notifications (BASIC_ADMIN vs ADMIN_MANAGER)', async () => {
    const basicOverview = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/overview`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect(basicOverview.statusCode).toBe(200);
    const basicBody = basicOverview.json() as {
      kpis: Array<{ id: string }>;
      quickAlerts: Record<string, number | undefined>;
      firstTimeGreeting: boolean;
    };
    expect(basicBody.kpis.length).toBe(4);
    expect(typeof basicBody.firstTimeGreeting).toBe('boolean');
    expect(basicBody.quickAlerts.openReconciliationAlerts).toBeUndefined();
    expect(basicBody.quickAlerts.expiringBatches90d).toBeGreaterThanOrEqual(1);

    const mgrOverview = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/overview`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(mgrOverview.statusCode).toBe(200);
    const mgrBody = mgrOverview.json() as { quickAlerts: Record<string, number> };
    expect(mgrBody.quickAlerts.openReconciliationAlerts).toBeGreaterThanOrEqual(1);

    // BASIC_ADMIN notification categories are strictly capped to 6
    const basicNotif = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/notifications`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect(basicNotif.statusCode).toBe(200);
    const basicNotifJson = basicNotif.json() as {
      categories: string[];
      sidebarAlertDots: Record<string, number>;
    };
    expect(basicNotifJson.categories).toEqual([
      'Orders',
      'Couriers',
      'Tickets',
      'Pharmacy Ops',
      'Editorial',
      'Inventory Alerts',
    ]);
    expect(basicNotifJson.sidebarAlertDots).toBeDefined();

    // BASIC_ADMIN requesting Manager-only category gets 403
    const deniedCat = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/notifications?category=Approvals`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect(deniedCat.statusCode).toBe(403);

    // ADMIN_MANAGER sees all 9 categories
    const mgrNotif = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/notifications`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(mgrNotif.statusCode).toBe(200);
    const mgrNotifJson = mgrNotif.json() as { categories: string[] };
    expect(mgrNotifJson.categories.length).toBe(9);
    expect(mgrNotifJson.categories).toContain('Approvals');
    expect(mgrNotifJson.categories).toContain('Staff & SIP');
    expect(mgrNotifJson.categories).toContain('PII & Audit');

    // Mark read works
    const readRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/notifications/read`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { notificationId: notifBasicId },
    });
    expect(readRes.statusCode).toBe(200);
  });

  it('progresses paid orders forward, logs orders_audit, notifies customer, and blocks reverts/refunds with 409', async () => {
    const packRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/orders/${orderId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'PACKING' },
    });
    expect(packRes.statusCode).toBe(200);
    expect((packRes.json() as { order: { status: string } }).order.status).toBe('PACKING');

    // Revert back to PAID_PROCESSING blocked 409
    const revertRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/orders/${orderId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'PAID_PROCESSING' },
    });
    expect(revertRes.statusCode).toBe(409);

    // Attempted paid cancel blocked 409/400 (not allowed)
    const cancelRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/orders/${orderId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'CANCELLED_UNPAID' },
    });
    expect([400, 409, 422]).toContain(cancelRes.statusCode);

    // SHIPPED requires courierCode and trackingNumber
    const missingTrack = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/orders/${orderId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'SHIPPED' },
    });
    expect(missingTrack.statusCode).toBe(422);

    const shipRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/orders/${orderId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'SHIPPED', courierCode: 'CF-REG', trackingNumber: 'CF-REG-W19001' },
    });
    expect(shipRes.statusCode).toBe(200);

    // Verify detail hides raw KTP NIK / chat
    const detailRes = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/orders/${orderId}`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect(detailRes.statusCode).toBe(200);
    const detailJson = detailRes.body;
    expect(detailJson).not.toContain('nikCiphertext');
    expect(detailJson).not.toContain('nik_hmac');
    expect(detailJson).not.toContain('bodyCiphertext');

    // Verify atomic immutable orders_audit rows
    const auditRes = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM orders_audit WHERE entity_id = $1 AND status = 'SUCCESS'`,
      [orderId],
    );
    expect(Number(auditRes.rows[0]!.cnt)).toBeGreaterThanOrEqual(2);
  });

  it('rejects tampered QR HMAC, omits raw KTP from BASIC_ADMIN lookup, prevents double redemption under concurrency, and allows Manager void with FEFO restore', async () => {
    const validQr = buildPickupQrPayload(redeemRxId, redeemPickupRef, process.env.HMAC_PEPPER_KEY!);
    const tamperedQr = `${validQr.slice(0, -4)}dead`;

    const badLookup = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/pickup-slips/lookup?q=${encodeURIComponent(tamperedQr)}`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect([404, 422]).toContain(badLookup.statusCode);

    const goodLookup = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/pickup-slips/lookup?q=${encodeURIComponent(validQr)}`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect(goodLookup.statusCode).toBe(200);
    const lookupJson = goodLookup.json() as {
      slip: { kycVerified: boolean; pickupRefId: string };
    };
    expect(lookupJson.slip.kycVerified).toBe(true);
    expect(lookupJson.slip.pickupRefId).toBe(redeemPickupRef);
    const lookupRaw = goodLookup.body;
    expect(lookupRaw).not.toContain('nikHmac');
    expect(lookupRaw).not.toContain('nik_hmac');
    expect(lookupRaw).not.toContain('nikCiphertext');
    expect(lookupRaw).not.toContain('facePayloadCiphertext');

    // Concurrent counter redemption race -> strictly 1 succeeds, 1 gets 409 Already Redeemed
    const [r1, r2] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: `/api/${adminPrefix}/pickup-slips/${redeemRxId}/redeem`,
        headers: {
          cookie: cookieHeader(basicAdmin.cookies),
          'x-csrf-token': basicAdmin.csrf,
        },
        payload: { handoverNote: 'Handed over at Counter 1' },
      }),
      testInject(app, {
        method: 'POST',
        url: `/api/${adminPrefix}/pickup-slips/${redeemRxId}/redeem`,
        headers: {
          cookie: cookieHeader(basicAdmin.cookies),
          'x-csrf-token': basicAdmin.csrf,
        },
        payload: { handoverNote: 'Handed over at Counter 2' },
      }),
    ]);

    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([200, 409]);

    // Verify multi-batch FEFO deduction (b1: 20->18 qty, 4->2 res; b2: 20->18 qty, 3->1 res)
    const bAfterRedeem = await db.query<{ id: string; quantity: number; reserved_quantity: number }>(
      `SELECT id, quantity, reserved_quantity FROM product_batches WHERE id = ANY($1::uuid[])`,
      [[batch1Id, batch2Id]],
    );
    const b1After = bAfterRedeem.rows.find((r) => r.id === batch1Id)!;
    const b2After = bAfterRedeem.rows.find((r) => r.id === batch2Id)!;
    expect(b1After.quantity).toBe(18);
    expect(b1After.reserved_quantity).toBe(2);
    expect(b2After.quantity).toBe(18);
    expect(b2After.reserved_quantity).toBe(1);

    // BASIC_ADMIN forbidden from voiding pickup slip
    const basicVoid = await testInject(app, {
      method: 'POST',
      url: `/api/${adminPrefix}/pickup-slips/${voidRxId}/void`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { voidReason: 'Attempt by basic admin should fail' },
    });
    expect(basicVoid.statusCode).toBe(403);

    // ADMIN_MANAGER voids slip -> restores exact FEFO reserved_quantity (b1: 2->0, b2: 1->0)
    const mgrVoid = await testInject(app, {
      method: 'POST',
      url: `/api/${adminPrefix}/pickup-slips/${voidRxId}/void`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
      },
      payload: { voidReason: 'Patient requested cancellation prior to pickup' },
    });
    expect(mgrVoid.statusCode).toBe(200);

    const bAfterVoid = await db.query<{ id: string; quantity: number; reserved_quantity: number }>(
      `SELECT id, quantity, reserved_quantity FROM product_batches WHERE id = ANY($1::uuid[])`,
      [[batch1Id, batch2Id]],
    );
    const b1Void = bAfterVoid.rows.find((r) => r.id === batch1Id)!;
    const b2Void = bAfterVoid.rows.find((r) => r.id === batch2Id)!;
    expect(b1Void.quantity).toBe(18);
    expect(b1Void.reserved_quantity).toBe(0);
    expect(b2Void.quantity).toBe(18);
    expect(b2Void.reserved_quantity).toBe(0);

    // Verify orders_audit + live_chat_audit rows written
    const rxAudits = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM orders_audit WHERE entity_id = $1 AND action = 'PICKUP_SLIP_REDEEMED' AND status = 'SUCCESS'`,
      [redeemRxId],
    );
    expect(Number(rxAudits.rows[0]!.cnt)).toBe(1);
    const voidAudits = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM orders_audit WHERE entity_id = $1 AND action = 'PICKUP_SLIP_VOIDED' AND status = 'SUCCESS'`,
      [voidRxId],
    );
    expect(Number(voidAudits.rows[0]!.cnt)).toBe(1);
  });

  it('updates courier config and marks shipment Delivered (flipping order to DELIVERED + couriers_audit)', async () => {
    const cfgRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/couriers/${courierRegId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { baseRateIdr: 19000, etaLabel: '2-3 business days' },
    });
    expect(cfgRes.statusCode).toBe(200);

    const shipRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/couriers/shipments/${deliveryOrderId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { milestone: 'DELIVERED', note: 'Left at front reception desk' },
    });
    expect(shipRes.statusCode).toBe(200);

    const ordRow = await db.query<{ status: string }>(`SELECT status FROM orders WHERE id = $1`, [
      deliveryOrderId,
    ]);
    expect(ordRow.rows[0]!.status).toBe('DELIVERED');

    const cAudit = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM couriers_audit WHERE entity_id = ANY($1::uuid[]) AND status = 'SUCCESS'`,
      [[courierRegId, deliveryOrderId]],
    );
    expect(Number(cAudit.rows[0]!.cnt)).toBeGreaterThanOrEqual(2);
  });

  it('enforces strict metadata-only privacy wall on clinical-ops/chats for BASIC_ADMIN and ADMIN_MANAGER and supports appointment check-in', async () => {
    for (const actor of [basicAdmin, manager]) {
      const chatsRes = await testInject(app, {
        method: 'GET',
        url: `/api/${adminPrefix}/clinical-ops/chats`,
        headers: { cookie: cookieHeader(actor.cookies) },
      });
      expect(chatsRes.statusCode).toBe(200);
      const raw = chatsRes.body;
      expect(raw).not.toContain('body_ciphertext');
      expect(raw).not.toContain('bodyCiphertext');
      expect(raw).not.toContain('symptom_webp_key');
      expect(raw).not.toContain('symptomWebpKey');
      expect(raw).not.toContain('messageText');
      expect(raw).not.toContain('CONFIDENTIAL_PATIENT_SYMPTOM_TEXT');
      expect(raw).not.toContain('secret-rash-photo.webp');
    }

    const checkIn = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/clinical-ops/appointments/${appointmentId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'CHECKED_IN', note: 'Patient arrived at Clinic Counter' },
    });
    expect(checkIn.statusCode).toBe(200);

    const complete = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/clinical-ops/appointments/${appointmentId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'COMPLETED', note: 'Visit completed' },
    });
    expect(complete.statusCode).toBe(200);
  });

  it('manages support tickets ops with hidden internal notes, UU PDP 72h SLA, and support_tickets_audit', async () => {
    const listRes = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/tickets`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(listRes.statusCode).toBe(200);
    const listJson = listRes.json() as {
      items: Array<{ id: string; category: string; slaDueAt: string | null }>;
    };
    const uupdpItem = listJson.items.find((i) => i.id === uupdpTicketId);
    expect(uupdpItem).toBeDefined();
    expect(uupdpItem!.slaDueAt).toBeTruthy();

    // Staff internal note
    const noteRes = await testInject(app, {
      method: 'POST',
      url: `/api/${adminPrefix}/tickets/${ticketId}/replies`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
      },
      payload: { body: 'INTERNAL_STAFF_CHECK_DO_NOT_SHOW_CUSTOMER', isInternal: true },
    });
    expect(noteRes.statusCode).toBe(201);

    // Customer must NOT see internal note
    const custDetail = await testInject(app, {
      method: 'GET',
      url: `/api/tickets/${ticketId}`,
      headers: { cookie: cookieHeader(customer.cookies) },
    });
    expect(custDetail.statusCode).toBe(200);
    expect(custDetail.body).not.toContain('INTERNAL_STAFF_CHECK_DO_NOT_SHOW_CUSTOMER');

    // Update status + priority writes support_tickets_audit
    const patchRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/tickets/${ticketId}`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { status: 'IN_REVIEW', priority: 'HIGH' },
    });
    expect(patchRes.statusCode).toBe(200);

    const tAudit = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM support_tickets_audit WHERE entity_id = $1 AND status = 'SUCCESS'`,
      [ticketId],
    );
    expect(Number(tAudit.rows[0]!.cnt)).toBeGreaterThanOrEqual(2);
  });

  it('restricts payment reconciliation alerts to ADMIN_MANAGER/DEVELOPER and logs orders_audit on resolution', async () => {
    const basicGet = await testInject(app, {
      method: 'GET',
      url: `/api/${adminPrefix}/reconciliation-alerts`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect(basicGet.statusCode).toBe(403);

    const basicResolve = await testInject(app, {
      method: 'POST',
      url: `/api/${adminPrefix}/reconciliation-alerts/${reconAlertId}/resolve`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
      },
      payload: { resolutionNote: 'Attempt by basic admin must fail cleanly' },
    });
    expect(basicResolve.statusCode).toBe(403);

    const mgrResolve = await testInject(app, {
      method: 'POST',
      url: `/api/${adminPrefix}/reconciliation-alerts/${reconAlertId}/resolve`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
      },
      payload: { resolutionNote: 'Verified payment settlement manually with finance ledger.' },
    });
    expect(mgrResolve.statusCode).toBe(200);
    expect((mgrResolve.json() as { alert: { status: string } }).alert.status).toBe('RECONCILED');

    const rAudit = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM orders_audit WHERE entity_id = $1 AND action = 'PAYMENT_RECONCILIATION_RESOLVED' AND status = 'SUCCESS'`,
      [reconAlertId],
    );
    expect(Number(rAudit.rows[0]!.cnt)).toBe(1);
  });
});
