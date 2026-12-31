import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMediaStorageAdapter } from '../../src/adapters/media-storage.adapter.js';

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

function buildMultipartForm(
  fields: Record<string, string>,
  files: Array<{ fieldname: string; filename: string; contentType: string; data: Buffer }>,
) {
  const boundary = `----cfTestBoundary${crypto.randomUUID().replace(/-/g, '')}`;
  const parts: Buffer[] = [];
  for (const [key, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  for (const f of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.fieldname}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    parts.push(f.data);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe('M7 Support Tickets (UU PDP 3x24h SLA) & Categorized Notifications (FR-50..FR-54)', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const createdTicketIds: string[] = [];
  const createdNotificationIds: string[] = [];
  const createdMediaKeys: string[] = [];
  const createdCustomerBId: string | null = null;
  let validPngBuffer: Buffer;

  let customerA: { cookies: Map<string, string>; csrf: string; userId: string };
  let customerB: { cookies: Map<string, string>; csrf: string; userId: string };
  let doctor: { cookies: Map<string, string>; csrf: string; userId: string };
  let adminManagerId: string;
  let developerId: string;

  beforeAll(async () => {
    const adminUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    adminDb = new Client({ connectionString: adminUrl });
    await adminDb.connect();

    validPngBuffer = await sharp({
      create: { width: 48, height: 48, channels: 4, background: { r: 198, g: 231, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    customerA = await loginUser(app, 'siti.rahma@clinicfourteens.local');
    customerB = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    doctor = await loginUser(app, 'dr.andi@clinicfourteens.local');

    const staffRes = await adminDb.query<{ id: string; role: string }>(
      `SELECT id, role::text FROM users WHERE role::text IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
    );
    adminManagerId = staffRes.rows.find((r) => r.role === 'ADMIN_MANAGER')!.id;
    developerId = staffRes.rows.find((r) => r.role === 'DEVELOPER')!.id;
  });

  afterAll(async () => {
    const storage = createMediaStorageAdapter();
    for (const key of createdMediaKeys) {
      await storage.deleteObject(key);
    }
    if (createdNotificationIds.length > 0) {
      await adminDb.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [
        createdNotificationIds,
      ]);
    }
    if (createdTicketIds.length > 0) {
      // Remove alerts generated for these test tickets
      await adminDb.query(
        `DELETE FROM notifications WHERE title LIKE 'UU PDP Privacy/Data Rights Ticket%' OR title LIKE 'Customer replied on TKT-%'`,
      );
      await adminDb.query(`DELETE FROM support_tickets WHERE id = ANY($1::uuid[])`, [
        createdTicketIds,
      ]);
    }
    if (createdCustomerBId) {
      await adminDb.query(`DELETE FROM user_sessions WHERE user_id = $1`, [createdCustomerBId]);
      await adminDb.query(`DELETE FROM notifications WHERE user_id = $1`, [createdCustomerBId]);
      await adminDb.query(`DELETE FROM users WHERE id = $1`, [createdCustomerBId]);
    }
    if (customerA && doctor) {
      await adminDb.query(
        `DELETE FROM doctor_online_follows WHERE user_id = $1 AND doctor_id = $2`,
        [customerA.userId, doctor.userId],
      );
    }
    await app.close();
    await adminDb.end();
  });

  it('creates PRIVACY_DATA_RIGHTS_UUPDP ticket with 72h SLA, .webp evidence, audit log, and staff alerts', async () => {
    const mp = buildMultipartForm(
      {
        category: 'PRIVACY_DATA_RIGHTS_UUPDP',
        linkedRefId: 'ORD-TEST-W18',
        subject: 'UU PDP personal data export request',
        description: 'Requesting a copy of my Clinic Fourteens account and consent records under UU PDP.',
      },
      [
        {
          fieldname: 'files',
          filename: 'evidence.png',
          contentType: 'image/png',
          data: validPngBuffer,
        },
      ],
    );

    const res = await testInject(app, {
      method: 'POST',
      url: '/api/tickets',
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
        'content-type': mp.contentType,
      },
      payload: mp.payload,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      id: string;
      ticketRef: string;
      category: string;
      status: string;
      slaDueAt: string | null;
      createdAt: string;
      attachmentUrls: string[];
    };
    createdTicketIds.push(body.id);

    expect(body.category).toBe('PRIVACY_DATA_RIGHTS_UUPDP');
    expect(body.status).toBe('OPEN');
    expect(body.slaDueAt).toBeTruthy();
    const diffHours =
      (new Date(body.slaDueAt!).getTime() - new Date(body.createdAt).getTime()) / (1000 * 60 * 60);
    expect(diffHours).toBeGreaterThanOrEqual(71.9);
    expect(diffHours).toBeLessThanOrEqual(72.1);

    // Attachment stored as .webp outside webroot
    expect(body.attachmentUrls).toHaveLength(1);
    const attUrl = body.attachmentUrls[0]!;
    expect(attUrl).toMatch(/^\/api\/tickets\/[0-9a-f-]{36}\/attachments\/[0-9a-f-]{36}\.webp$/i);
    const filename = attUrl.split('/').pop()!;
    createdMediaKeys.push(`tickets/${filename}`);

    // Owner can stream the .webp attachment with no-store & nosniff
    const attRes = await testInject(app, {
      method: 'GET',
      url: attUrl,
      headers: { cookie: cookieHeader(customerA.cookies) },
    });
    expect(attRes.statusCode).toBe(200);
    expect(attRes.headers['content-type']).toBe('image/webp');
    expect(attRes.headers['cache-control']).toContain('no-store');
    expect(attRes.headers['x-content-type-options']).toBe('nosniff');

    // Cross-user attachment stream returns uniform 404
    const crossAttRes = await testInject(app, {
      method: 'GET',
      url: attUrl,
      headers: { cookie: cookieHeader(customerB.cookies) },
    });
    expect(crossAttRes.statusCode).toBe(404);

    // Verify immutable support_tickets_audit row (status = SUCCESS)
    const auditRes = await adminDb.query<{ action: string; status: string }>(
      `SELECT action, status::text FROM support_tickets_audit WHERE entity_id = $1`,
      [body.id],
    );
    expect(auditRes.rows.some((r) => r.action === 'TICKET_CREATED' && r.status === 'SUCCESS')).toBe(
      true,
    );

    // Verify ADMIN_MANAGER and DEVELOPER both received high-visibility notifications
    const staffAlerts = await adminDb.query<{ user_id: string }>(
      `SELECT user_id FROM notifications WHERE body LIKE $1`,
      [`%${body.ticketRef}%`],
    );
    const alertedIds = new Set(staffAlerts.rows.map((r) => r.user_id));
    expect(alertedIds.has(adminManagerId)).toBe(true);
    expect(alertedIds.has(developerId)).toBe(true);
  });

  it('rejects renamed SVG/HTML evidence with 422 and rejects > 3 files with 422', async () => {
    const fakeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const badMp = buildMultipartForm(
      {
        category: 'OTHER',
        subject: 'Testing invalid SVG upload',
        description: 'This upload contains an SVG payload renamed to PNG to verify magic-byte guard.',
      },
      [
        {
          fieldname: 'files',
          filename: 'renamed.png',
          contentType: 'image/png',
          data: fakeSvg,
        },
      ],
    );
    const badRes = await testInject(app, {
      method: 'POST',
      url: '/api/tickets',
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
        'content-type': badMp.contentType,
      },
      payload: badMp.payload,
    });
    expect(badRes.statusCode).toBe(422);

    const fourFilesMp = buildMultipartForm(
      {
        category: 'OTHER',
        subject: 'Testing four file limit guard',
        description: 'Submitting four PNG images to confirm the server strictly rejects more than 3 files.',
      },
      [1, 2, 3, 4].map((i) => ({
        fieldname: 'files',
        filename: `img-${i}.png`,
        contentType: 'image/png',
        data: validPngBuffer,
      })),
    );
    const fourRes = await testInject(app, {
      method: 'POST',
      url: '/api/tickets',
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
        'content-type': fourFilesMp.contentType,
      },
      payload: fourFilesMp.payload,
    });
    expect(fourRes.statusCode).toBe(422);
  });

  it('enforces uniform 404 cross-user, hides is_internal notes, auto-reopens AWAITING_CUSTOMER -> IN_REVIEW, and blocks CLOSED with 409', async () => {
    const createRes = await testInject(app, {
      method: 'POST',
      url: '/api/tickets',
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
      },
      payload: {
        category: 'ORDER_DELIVERY',
        subject: 'Parcel tracking delayed in Jakarta',
        description: 'My regular courier parcel has not updated its status for 24 hours after dispatch.',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const ticketId = (createRes.json() as { id: string }).id;
    createdTicketIds.push(ticketId);

    // Insert internal staff note directly in DB
    await adminDb.query(
      `INSERT INTO support_ticket_messages (ticket_id, sender_id, body, is_internal)
       VALUES ($1, $2, 'INTERNAL_CONFIDENTIAL_STAFF_NOTE_999', true)`,
      [ticketId, adminManagerId],
    );

    // Owner detail never leaks internal staff note
    const detailRes = await testInject(app, {
      method: 'GET',
      url: `/api/tickets/${ticketId}`,
      headers: { cookie: cookieHeader(customerA.cookies) },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.body).not.toContain('INTERNAL_CONFIDENTIAL_STAFF_NOTE_999');

    // Cross-user GET and POST reply return uniform 404
    const crossGet = await testInject(app, {
      method: 'GET',
      url: `/api/tickets/${ticketId}`,
      headers: { cookie: cookieHeader(customerB.cookies) },
    });
    expect(crossGet.statusCode).toBe(404);

    const crossReply = await testInject(app, {
      method: 'POST',
      url: `/api/tickets/${ticketId}/replies`,
      headers: {
        cookie: cookieHeader(customerB.cookies),
        'x-csrf-token': customerB.csrf,
      },
      payload: { body: 'Attempting unauthorized cross-user reply.' },
    });
    expect(crossReply.statusCode).toBe(404);

    // Move ticket to AWAITING_CUSTOMER -> customer reply auto-transitions to IN_REVIEW
    await adminDb.query(
      `UPDATE support_tickets SET status = 'AWAITING_CUSTOMER'::ticket_status_enum WHERE id = $1`,
      [ticketId],
    );

    const replyRes = await testInject(app, {
      method: 'POST',
      url: `/api/tickets/${ticketId}/replies`,
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
      },
      payload: { body: 'Here is my updated delivery note confirming reception hours.' },
    });
    expect(replyRes.statusCode).toBe(201);
    expect((replyRes.json() as { status: string }).status).toBe('IN_REVIEW');

    const reopenAudit = await adminDb.query<{ action: string; status: string }>(
      `SELECT action, status::text FROM support_tickets_audit WHERE entity_id = $1 AND action = 'CUSTOMER_REPLIED_REOPENED_REVIEW'`,
      [ticketId],
    );
    expect(reopenAudit.rows).toHaveLength(1);
    expect(reopenAudit.rows[0]!.status).toBe('SUCCESS');

    // Move ticket to CLOSED -> reply rejected with 409 Conflict
    await adminDb.query(
      `UPDATE support_tickets SET status = 'CLOSED'::ticket_status_enum WHERE id = $1`,
      [ticketId],
    );
    const closedReply = await testInject(app, {
      method: 'POST',
      url: `/api/tickets/${ticketId}/replies`,
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
      },
      payload: { body: 'Trying to reply after closure.' },
    });
    expect(closedReply.statusCode).toBe(409);
  });

  it('serves categorized 6-tab customer & 3-tab doctor notifications, neutralizes unsafe URLs, enforces 404 cross-user read, and maps Doctor Online alerts', async () => {
    // Seed notifications for Customer A across multiple categories including legacy casing & unsafe target_url
    const custInserts = [
      { cat: 'ORDERS', title: 'W18 Order update', body: 'Order packed.', url: '/account/orders' },
      { cat: 'Doctor Online', title: 'W18 Doc Online', body: 'Specialist is now online.', url: '/doctors' },
      { cat: 'Tickets', title: 'W18 Ticket reply', body: 'Support replied.', url: 'javascript:alert(1)' },
      { cat: 'Promos', title: 'W18 OTC Promo', body: '10% off OTC.', url: 'https://evil.example/phish' },
    ];
    const custIds: string[] = [];
    for (const n of custInserts) {
      const r = await adminDb.query<{ id: string }>(
        `INSERT INTO notifications (user_id, category, title, body, target_url)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [customerA.userId, n.cat, n.title, n.body, n.url],
      );
      custIds.push(r.rows[0]!.id);
      createdNotificationIds.push(r.rows[0]!.id);
    }

    // Fetch Customer A feed
    const custFeed = await testInject(app, {
      method: 'GET',
      url: '/api/notifications?limit=30',
      headers: { cookie: cookieHeader(customerA.cookies) },
    });
    expect(custFeed.statusCode).toBe(200);
    const custData = custFeed.json() as {
      categories: string[];
      countsByCategory: Record<string, number>;
      items: Array<{ id: string; category: string; title: string; targetUrl: string | null }>;
    };
    expect(custData.categories).toEqual([
      'Orders',
      'Appointments',
      'Live Chat',
      'Doctor Online',
      'Tickets',
      'Promos',
    ]);
    expect(custData.countsByCategory['Doctor Online']).toBeGreaterThanOrEqual(1);
    expect(custData.countsByCategory['Orders']).toBeGreaterThanOrEqual(1);
    expect(custData.countsByCategory['Tickets']).toBeGreaterThanOrEqual(1);
    expect(custData.countsByCategory['Promos']).toBeGreaterThanOrEqual(1);

    // Unsafe target_url values must be neutralized to null
    const jsItem = custData.items.find((i) => i.title === 'W18 Ticket reply');
    const extItem = custData.items.find((i) => i.title === 'W18 OTC Promo');
    expect(jsItem?.targetUrl).toBeNull();
    expect(extItem?.targetUrl).toBeNull();

    // Cross-user mark-read returns uniform 404
    const crossRead = await testInject(app, {
      method: 'PATCH',
      url: '/api/notifications/read',
      headers: {
        cookie: cookieHeader(customerB.cookies),
        'x-csrf-token': customerB.csrf,
      },
      payload: { notificationId: custIds[0] },
    });
    expect(crossRead.statusCode).toBe(404);

    // Mark only 'Promos' category read -> leaves 'Doctor Online' unread intact
    const beforeDocOnline = custData.countsByCategory['Doctor Online']!;
    const markCat = await testInject(app, {
      method: 'PATCH',
      url: '/api/notifications/read',
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
      },
      payload: { category: 'Promos' },
    });
    expect(markCat.statusCode).toBe(200);
    const afterCat = markCat.json() as { countsByCategory: Record<string, number> };
    expect(afterCat.countsByCategory['Promos']).toBe(0);
    expect(afterCat.countsByCategory['Doctor Online']).toBe(beforeDocOnline);

    // Doctor 3-tab categories & legacy normalization
    const docInserts = [
      { cat: 'LIVE_CHAT', title: 'W18 Doc Chat', body: 'Patient waiting.' },
      { cat: 'Appointments', title: 'W18 Doc Appt', body: 'New 30m request.' },
      { cat: 'RECONCILIATION', title: 'W18 Doc System', body: 'System notice.' },
    ];
    for (const n of docInserts) {
      const r = await adminDb.query<{ id: string }>(
        `INSERT INTO notifications (user_id, category, title, body, target_url)
         VALUES ($1, $2, $3, $4, NULL) RETURNING id`,
        [doctor.userId, n.cat, n.title, n.body],
      );
      createdNotificationIds.push(r.rows[0]!.id);
    }

    const docFeed = await testInject(app, {
      method: 'GET',
      url: '/api/notifications?limit=30',
      headers: { cookie: cookieHeader(doctor.cookies) },
    });
    expect(docFeed.statusCode).toBe(200);
    const docData = docFeed.json() as {
      categories: string[];
      countsByCategory: Record<string, number>;
    };
    expect(docData.categories).toEqual(['Live Chat', 'Appointments', 'System']);
    expect(docData.countsByCategory['Live Chat']).toBeGreaterThanOrEqual(1);
    expect(docData.countsByCategory['Appointments']).toBeGreaterThanOrEqual(1);
    expect(docData.countsByCategory['System']).toBeGreaterThanOrEqual(1);

    // Confirm Wave 1.7 follow-online toggle still works cleanly
    const followRes = await testInject(app, {
      method: 'POST',
      url: `/api/doctors/${doctor.userId}/follow-online`,
      headers: {
        cookie: cookieHeader(customerA.cookies),
        'x-csrf-token': customerA.csrf,
      },
    });
    expect(followRes.statusCode).toBe(200);
    expect((followRes.json() as { isFollowingOnline: boolean }).isFollowingOnline).toBe(true);
  });
});
