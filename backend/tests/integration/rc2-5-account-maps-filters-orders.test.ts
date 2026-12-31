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

describe('Wave rc2-5: Orders Bug #25, Address Default Switch, Chat Read/Unread & Multi-Select Filters', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };
  let drAndi: { cookies: Map<string, string>; csrf: string; userId: string };

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdChatIds: string[] = [];
  const createdNotifIds: string[] = [];

  let originalPrimaryAddressId: string | null = null;

  beforeAll(async () => {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) throw new Error('DATABASE_URL missing');
    adminDb = new Client({ connectionString: dbUrl });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    budi = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    siti = await loginUser(app, 'siti.rahma@clinicfourteens.local');
    drAndi = await loginUser(app, 'dr.andi@clinicfourteens.local');

    const orig = await adminDb.query<{ id: string }>(
      `SELECT id FROM user_addresses WHERE user_id = $1 AND is_primary = true LIMIT 1`,
      [budi.userId],
    );
    originalPrimaryAddressId = orig.rows[0]?.id ?? null;
  });

  afterAll(async () => {
    if (createdNotifIds.length > 0) {
      await adminDb.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [createdNotifIds]);
    }
    if (createdChatIds.length > 0) {
      await adminDb.query(`DELETE FROM consultation_messages WHERE session_id = ANY($1::uuid[])`, [createdChatIds]);
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [createdChatIds]);
    }
    if (createdTicketIds.length > 0) {
      await adminDb.query(`DELETE FROM support_ticket_messages WHERE ticket_id = ANY($1::uuid[])`, [createdTicketIds]);
      await adminDb.query(`DELETE FROM support_tickets WHERE id = ANY($1::uuid[])`, [createdTicketIds]);
    }
    if (createdOrderIds.length > 0) {
      await adminDb.query(`DELETE FROM order_items WHERE order_id = ANY($1::uuid[])`, [createdOrderIds]);
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdAddressIds.length > 0) {
      await adminDb.query(`DELETE FROM user_addresses WHERE id = ANY($1::uuid[])`, [createdAddressIds]);
    }
    if (originalPrimaryAddressId) {
      await adminDb.query(`UPDATE user_addresses SET is_primary = false WHERE user_id = $1`, [budi.userId]);
      await adminDb.query(`UPDATE user_addresses SET is_primary = true WHERE id = $1 AND user_id = $2`, [
        originalPrimaryAddressId,
        budi.userId,
      ]);
    }
    await app.close();
    await adminDb.end();
  });

  it('Bug #25 regression: returns ALL confirmed/paid orders for budi.santoso and deduplicates multi-item classification filter via EXISTS', async () => {
    const paidRes = await adminDb.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM orders WHERE user_id = $1 AND status = 'PAID_PROCESSING'`,
      [budi.userId],
    );
    const expectedPaid = Number(paidRes.rows[0]?.cnt ?? 0);
    expect(expectedPaid).toBeGreaterThanOrEqual(2);

    const apiAll = await testInject(app, {
      method: 'GET',
      url: '/api/account/orders?pageSize=24',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(apiAll.statusCode).toBe(200);
    const allBody = apiAll.json() as {
      items: Array<{ id: string; orderRef: string; status: string }>;
      pagination: { total: number; page: number; pageSize: number };
    };
    const returnedPaid = allBody.items.filter((o) => o.status === 'PAID_PROCESSING');
    expect(returnedPaid.length).toBe(expectedPaid);
    expect(allBody.pagination.total).toBeGreaterThanOrEqual(expectedPaid);

    const apiMultiStatus = await testInject(app, {
      method: 'GET',
      url: '/api/account/orders?status=PAID_PROCESSING,COMPLETED',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(apiMultiStatus.statusCode).toBe(200);
    const multiBody = apiMultiStatus.json() as {
      items: Array<{ id: string; status: string }>;
    };
    expect(multiBody.items.every((o) => ['PAID_PROCESSING', 'COMPLETED'].includes(o.status))).toBe(true);
    expect(multiBody.items.length).toBeGreaterThanOrEqual(expectedPaid);

    // Insert a multi-item order containing TWO distinct OBAT_BEBAS products to prove EXISTS does not duplicate rows
    const otcProds = await adminDb.query<{ id: string; batch_id: string }>(
      `SELECT p.id, (SELECT id FROM product_batches pb WHERE pb.product_id = p.id LIMIT 1) AS batch_id
       FROM products p
       JOIN drug_classifications dc ON dc.id = p.classification_id
       WHERE dc.code = 'OBAT_BEBAS' AND p.status = 'PUBLISHED'
       LIMIT 2`,
    );
    expect(otcProds.rows.length).toBe(2);

    const multiOrderRef = `ORD-RC25-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const inserted = await adminDb.query<{ id: string }>(
      `INSERT INTO orders (order_ref, user_id, fulfillment_mode, otc_subtotal_idr, grand_total_idr, status, paid_at)
       VALUES ($1, $2, 'CLINIC_SELF_PICKUP', 20000, 20000, 'PAID_PROCESSING', now())
       RETURNING id`,
      [multiOrderRef, budi.userId],
    );
    const multiOrderId = inserted.rows[0]!.id;
    createdOrderIds.push(multiOrderId);

    for (const p of otcProds.rows) {
      await adminDb.query(
        `INSERT INTO order_items (order_id, product_id, batch_id, quantity, unit_price_idr, line_total_idr, is_obat_keras)
         VALUES ($1, $2, $3, 1, 10000, 10000, false)`,
        [multiOrderId, p.id, p.batch_id],
      );
    }

    const classRes = await testInject(app, {
      method: 'GET',
      url: '/api/account/orders?classification=OBAT_BEBAS&status=PAID_PROCESSING&pageSize=24',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(classRes.statusCode).toBe(200);
    const classBody = classRes.json() as { items: Array<{ id: string }> };
    const occurrences = classBody.items.filter((o) => o.id === multiOrderId);
    expect(occurrences.length).toBe(1);

    // Invalid enum rejected with 422
    const badRes = await testInject(app, {
      method: 'GET',
      url: '/api/account/orders?classification=INVALID_CLASS',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(badRes.statusCode).toBe(422);

    // Cross-user IDOR returns 404
    const idorRes = await testInject(app, {
      method: 'GET',
      url: `/api/account/orders/${multiOrderId}`,
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    expect(idorRes.statusCode).toBe(404);
  });

  it('Addresses: strict phone/postal/name validation, lat/lng persistence & transactional PATCH /api/account/addresses/:id/default', async () => {
    const badPhone = await testInject(app, {
      method: 'POST',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: {
        label: 'Test',
        recipientName: 'Budi Santoso',
        recipientPhone: '0812abc7890',
        province: 'DKI Jakarta',
        city: 'Jakarta Selatan',
        district: 'Kebayoran Baru',
        postalCode: '12110',
        streetAddress: 'Jl. Senopati No. 14 RT 01 RW 02',
        latitude: -6.225,
        longitude: 106.809,
      },
    });
    expect(badPhone.statusCode).toBe(422);

    const badPostal = await testInject(app, {
      method: 'POST',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: {
        label: 'Test',
        recipientName: 'Budi Santoso',
        recipientPhone: '081234567890',
        province: 'DKI Jakarta',
        city: 'Jakarta Selatan',
        district: 'Kebayoran Baru',
        postalCode: '12A10',
        streetAddress: 'Jl. Senopati No. 14 RT 01 RW 02',
        latitude: -6.225,
        longitude: 106.809,
      },
    });
    expect(badPostal.statusCode).toBe(422);

    const addrARes = await testInject(app, {
      method: 'POST',
      url: '/api/account/addresses',
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: {
        label: 'RC25 Office A',
        recipientName: 'Budi Santoso',
        recipientPhone: '081234567891',
        province: 'DKI Jakarta',
        city: 'Jakarta Pusat',
        district: 'Menteng',
        postalCode: '10310',
        streetAddress: 'Jl. Thamrin No. 101 Jakarta Pusat',
        latitude: -6.1944,
        longitude: 106.8229,
        courierNotes: 'Leave at lobby',
        isPrimary: false,
      },
    });
    expect(addrARes.statusCode).toBe(201);
    const addrA = (addrARes.json() as { address: { id: string; latitude: number; longitude: number; isPrimary: boolean } }).address;
    createdAddressIds.push(addrA.id);
    expect(addrA.latitude).toBeCloseTo(-6.1944, 4);
    expect(addrA.longitude).toBeCloseTo(106.8229, 4);

    // Swap default to addrA
    const swapRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/account/addresses/${addrA.id}/default`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(swapRes.statusCode).toBe(200);
    expect((swapRes.json() as { address: { isPrimary: boolean } }).address.isPrimary).toBe(true);

    const checkDefaults = await adminDb.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM user_addresses WHERE user_id = $1 AND is_primary = true`,
      [budi.userId],
    );
    expect(Number(checkDefaults.rows[0]?.cnt)).toBe(1);

    // Cross-user attempt returns 404
    const idorDefault = await testInject(app, {
      method: 'PATCH',
      url: `/api/account/addresses/${addrA.id}/default`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(idorDefault.statusCode).toBe(404);
  });

  it('Live Consultations GET /api/chats returns accurate unreadCount, lastMessagePreview, and readStatus based on read_at', async () => {
    const sessRes = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status, started_at, consult_end_at)
       VALUES ($1, $2, 'GENERAL', 35000, 'ACTIVE', now(), now() + interval '15 minutes')
       RETURNING id`,
      [budi.userId, drAndi.userId],
    );
    const chatId = sessRes.rows[0]!.id;
    createdChatIds.push(chatId);

    // Doctor sends a message (unread by Budi)
    const msgRes = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${chatId}/messages`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: {
        clientMessageId: crypto.randomUUID(),
        body: 'Hello Budi, how are your symptoms today?',
      },
    });
    expect(msgRes.statusCode).toBe(201);

    const listBefore = await testInject(app, {
      method: 'GET',
      url: '/api/chats',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(listBefore.statusCode).toBe(200);
    const beforeItem = (listBefore.json() as {
      items: Array<{ id: string; unreadCount: number; readStatus: string; lastMessagePreview: string | null; lastMessageAt: string | null }>;
    }).items.find((i) => i.id === chatId);
    expect(beforeItem).toBeDefined();
    expect(beforeItem!.unreadCount).toBe(1);
    expect(beforeItem!.readStatus).toBe('UNREAD');
    expect(beforeItem!.lastMessagePreview).toContain('Hello Budi');
    expect(beforeItem!.lastMessageAt).toBeTruthy();

    // Non-participant cannot see Budi's chat
    const listSiti = await testInject(app, {
      method: 'GET',
      url: '/api/chats',
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    expect(listSiti.statusCode).toBe(200);
    const leaked = (listSiti.json() as { items: Array<{ id: string }> }).items.find((i) => i.id === chatId);
    expect(leaked).toBeUndefined();

    // Mark messages read as Budi
    const markRes = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${chatId}/messages/read`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(markRes.statusCode).toBe(200);

    const listAfter = await testInject(app, {
      method: 'GET',
      url: '/api/chats',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    const afterItem = (listAfter.json() as {
      items: Array<{ id: string; unreadCount: number; readStatus: string }>;
    }).items.find((i) => i.id === chatId);
    expect(afterItem!.unreadCount).toBe(0);
    expect(afterItem!.readStatus).toBe('READ');
  });

  it('Multi-select backend filters: Tickets, Appointments, and Notifications validate enums (422) and isolate users (404)', async () => {
    // 1. Tickets multi-select + invalid 422 + IDOR 404
    const tRes = await testInject(app, {
      method: 'GET',
      url: '/api/tickets?category=ORDER_DELIVERY,ACCOUNT_SECURITY&status=OPEN,IN_REVIEW',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(tRes.statusCode).toBe(200);
    const tBody = tRes.json() as { items: Array<{ id: string; category: string; status: string }> };
    expect(
      tBody.items.every(
        (t) =>
          ['ORDER_DELIVERY', 'ACCOUNT_SECURITY'].includes(t.category) &&
          ['OPEN', 'IN_REVIEW'].includes(t.status),
      ),
    ).toBe(true);

    const badTicket = await testInject(app, {
      method: 'GET',
      url: '/api/tickets?status=BOGUS_STATUS',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(badTicket.statusCode).toBe(422);

    if (tBody.items[0]) {
      const idorTicket = await testInject(app, {
        method: 'GET',
        url: `/api/tickets/${tBody.items[0].id}`,
        headers: { cookie: cookieHeader(siti.cookies) },
      });
      expect(idorTicket.statusCode).toBe(404);
    }

    // 2. Appointments multi-select + invalid 422
    const apptBad = await testInject(app, {
      method: 'GET',
      url: '/api/account/appointments?status=NOT_REAL',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(apptBad.statusCode).toBe(422);

    const apptRes = await testInject(app, {
      method: 'GET',
      url: '/api/account/appointments?status=CONFIRMED_PAID,COMPLETED',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(apptRes.statusCode).toBe(200);
    const apptBody = apptRes.json() as {
      items: Array<{ status: string; specialtyName: string }>;
      specialties: Array<{ slug: string; name: string }>;
    };
    expect(Array.isArray(apptBody.specialties)).toBe(true);
    expect(apptBody.items.every((a) => ['CONFIRMED_PAID', 'COMPLETED'].includes(a.status))).toBe(true);

    // 3. Notifications multi-select + Live Chat compatibility + invalid 422
    const notifInsert = await adminDb.query<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body, read_at)
       VALUES ($1, 'Live Chat', 'RC25 Test Unread Chat', 'Unread notification check', NULL)
       RETURNING id`,
      [budi.userId],
    );
    createdNotifIds.push(notifInsert.rows[0]!.id);

    const notifBad = await testInject(app, {
      method: 'GET',
      url: '/api/notifications?category=NotARealArea',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(notifBad.statusCode).toBe(422);

    const notifRes = await testInject(app, {
      method: 'GET',
      url: '/api/notifications?category=Live%20Chat,Orders&unreadOnly=true',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect(notifRes.statusCode).toBe(200);
    const notifBody = notifRes.json() as {
      items: Array<{ id: string; category: string; readAt: string | null }>;
    };
    expect(notifBody.items.some((n) => n.id === notifInsert.rows[0]!.id)).toBe(true);
    expect(
      notifBody.items.every((n) => ['Live Chat', 'Orders'].includes(n.category) && n.readAt === null),
    ).toBe(true);
  });
});
