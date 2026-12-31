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

const AUDIT_DOMAINS = [
  'orders',
  'couriers',
  'products',
  'tickets',
  'coupons',
  'articles',
  'live-chats',
] as const;

const ALL_AUDIT_TABLES = [
  'orders_audit',
  'couriers_audit',
  'products_audit',
  'support_tickets_audit',
  'coupons_audit',
  'seo_articles_audit',
  'live_chat_audit',
  'developer_access_logs',
] as const;

describe('Wave 1.12 Analytics, Sanitized Reports, 7+1 Immutable Audit Logs & UU PDP Breach Log', () => {
  let app: FastifyInstance;
  let db: pg.Client;
  let appDb: pg.Client;
  let adminPrefix: string;

  let customer: Awaited<ReturnType<typeof loginUser>>;
  let basicAdmin: Awaited<ReturnType<typeof loginUser>>;
  let manager: Awaited<ReturnType<typeof loginUser>>;
  let developer: Awaited<ReturnType<typeof loginUser>>;

  const runTag = crypto.randomBytes(3).toString('hex');
  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdAuditIds: Array<{ table: string; id: string }> = [];
  const createdBreachIds: string[] = [];
  const formulaOrderRef = `ORD-W112-${runTag.toUpperCase()}`;
  const seededChatLeakPhrase = `CONFIDENTIAL_SYMPTOM_TEXT_${runTag}`;
  const seededSymptomUrl = `https://private.local/symptoms/${runTag}.webp`;

  beforeAll(async () => {
    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    const appUrl = process.env.DATABASE_URL ?? adminUrl;

    db = new Client({ connectionString: adminUrl });
    await db.connect();
    appDb = new Client({ connectionString: appUrl });
    await appDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    adminPrefix = '/api/ops';

    customer = await loginUser(app, 'siti.rahma@clinicfourteens.local');
    basicAdmin = await loginUser(app, 'admin@clinicfourteens.local');
    manager = await loginUser(app, 'manager@clinicfourteens.local');
    developer = await loginUser(app, 'dev@clinicfourteens.local');

    // Seed a user whose name starts with =CMD() to verify CSV formula neutralization
    const userRes = await db.query<{ id: string }>(
      `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
       VALUES ($1, '=CMD()', '081200001112', 'CUSTOMER', 'ACTIVE', 'hash-not-used', now())
       RETURNING id`,
      [`formula-${runTag}@clinicfourteens.local`],
    );
    const formulaUserId = userRes.rows[0]!.id;
    createdUserIds.push(formulaUserId);

    // Seed a user with HTML/script chars to prove HTML entity escaping in HTML exports
    const xssUserRes = await db.query<{ id: string }>(
      `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
       VALUES ($1, '<script>alert(''x'')</script>', '081200001113', 'CUSTOMER', 'ACTIVE', 'hash-not-used', now())
       RETURNING id`,
      [`xss-${runTag}@clinicfourteens.local`],
    );
    const xssUserId = xssUserRes.rows[0]!.id;
    createdUserIds.push(xssUserId);

    const xssOrdRes = await db.query<{ id: string }>(
      `INSERT INTO orders (
         order_ref, user_id, fulfillment_mode, otc_subtotal_idr, rx_subtotal_idr,
         coupon_discount_idr, shipping_fee_idr, grand_total_idr, status, paid_at
       ) VALUES ($1, $2, 'REGULAR', 25000, 0, 0, 5000, 30000, 'PAID_PROCESSING', now())
       RETURNING id`,
      [`ORD-XSS-${runTag.toUpperCase()}`, xssUserId],
    );
    createdOrderIds.push(xssOrdRes.rows[0]!.id);

    const ordRes = await db.query<{ id: string }>(
      `INSERT INTO orders (
         order_ref, user_id, fulfillment_mode, otc_subtotal_idr, rx_subtotal_idr,
         coupon_discount_idr, shipping_fee_idr, grand_total_idr, status, paid_at
       ) VALUES ($1, $2, 'REGULAR', 50000, 0, 0, 10000, 60000, 'PAID_PROCESSING', now())
       RETURNING id`,
      [formulaOrderRef, formulaUserId],
    );
    const formulaOrderId = ordRes.rows[0]!.id;
    createdOrderIds.push(formulaOrderId);

    // Seed orders_audit rows: 1 actor=manager SUCCESS, 1 actor=NULL (SYSTEM) DENIED
    const ordAudit1 = await db.query<{ id: string }>(
      `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, metadata, created_at)
       VALUES ($1, 'ADMIN_MANAGER', $2, 'W112_MGR_OK', 'SUCCESS', '{"note":"test"}'::jsonb, '2026-12-20T10:00:00Z')
       RETURNING id`,
      [manager.userId, formulaOrderId],
    );
    createdAuditIds.push({ table: 'orders_audit', id: ordAudit1.rows[0]!.id });

    const ordAudit2 = await db.query<{ id: string }>(
      `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, metadata, created_at)
       VALUES (NULL, 'SYSTEM', $1, 'W112_SYS_DENIED', 'DENIED', '{"reason":"hold_expired"}'::jsonb, '2026-12-21T10:00:00Z')
       RETURNING id`,
      [formulaOrderId],
    );
    createdAuditIds.push({ table: 'orders_audit', id: ordAudit2.rows[0]!.id });

    // Seed a live_chat_audit row containing sensitive keys that MUST be stripped in API responses
    const chatAudit = await db.query<{ id: string }>(
      `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
       VALUES (
         NULL, 'SYSTEM', $1, 'CLOSED_AUTO_24H', 'SUCCESS',
         $2::jsonb, $3::jsonb, $4::jsonb
       )
       RETURNING id`,
      [
        crypto.randomUUID(),
        JSON.stringify({ status: 'DOCTOR_CLOSE_PENDING', messageText: seededChatLeakPhrase }),
        JSON.stringify({
          status: 'CLOSED_AUTO_24H',
          doctorClosedFirst: true,
          closureReason: 'CLOSED_AUTO_24H',
          symptomUrl: seededSymptomUrl,
        }),
        JSON.stringify({ hasEPrescription: false, body: seededChatLeakPhrase, rawNik: '3171012345670001' }),
      ],
    );
    createdAuditIds.push({ table: 'live_chat_audit', id: chatAudit.rows[0]!.id });
  });

  afterAll(async () => {
    if (db) {
      for (const id of createdBreachIds) {
        await db.query(`DELETE FROM uupdp_breach_incidents WHERE id = $1`, [id]);
      }
      for (const rec of createdAuditIds) {
        await db.query(`DELETE FROM ${rec.table} WHERE id = $1`, [rec.id]);
      }
      // Clean up REPORT_EXPORTED rows created by our manager user during this run
      if (manager?.userId) {
        await db.query(
          `DELETE FROM orders_audit WHERE action = 'REPORT_EXPORTED' AND actor_id = $1 AND created_at >= now() - INTERVAL '5 minutes'`,
          [manager.userId],
        );
        await db.query(
          `DELETE FROM live_chat_audit WHERE action = 'REPORT_EXPORTED' AND actor_id = $1 AND created_at >= now() - INTERVAL '5 minutes'`,
          [manager.userId],
        );
      }
      for (const id of createdOrderIds) {
        await db.query(`DELETE FROM orders WHERE id = $1`, [id]);
      }
      for (const id of createdUserIds) {
        await db.query(`DELETE FROM users WHERE id = $1`, [id]);
      }
      await db.end();
    }
    if (appDb) await appDb.end();
    if (app) await app.close();
  });

  it('enforces uniform 404 stealth parity for non-staff across all M9 routes', async () => {
    const guestProbes = [
      { method: 'GET' as const, url: `${adminPrefix}/analytics` },
      { method: 'GET' as const, url: `${adminPrefix}/reports/summary` },
      { method: 'GET' as const, url: `${adminPrefix}/audit/orders` },
      { method: 'GET' as const, url: `${adminPrefix}/audit/developer-access` },
      { method: 'GET' as const, url: `${adminPrefix}/breach-incidents` },
    ];
    for (const probe of guestProbes) {
      const rGuest = await testInject(app, probe);
      expect(rGuest.statusCode).toBe(404);
      expect(rGuest.headers['referrer-policy']).toBe('no-referrer');

      const rCust = await testInject(app, {
        ...probe,
        headers: { cookie: cookieHeader(customer.cookies) },
      });
      expect(rCust.statusCode).toBe(404);
    }
  });

  it('blocks BASIC_ADMIN with 403 on analytics, reports, all 7 audits, developer-access, and breach-incidents', async () => {
    const hdr = { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf };

    expect((await testInject(app, { method: 'GET', url: `${adminPrefix}/analytics`, headers: hdr })).statusCode).toBe(403);
    expect((await testInject(app, { method: 'GET', url: `${adminPrefix}/reports/summary`, headers: hdr })).statusCode).toBe(403);
    expect(
      (
        await testInject(app, {
          method: 'POST',
          url: `${adminPrefix}/reports/export`,
          headers: hdr,
          payload: { reportType: 'SALES_REVENUE_IDR', format: 'CSV' },
        })
      ).statusCode,
    ).toBe(403);

    for (const domain of AUDIT_DOMAINS) {
      const res = await testInject(app, {
        method: 'GET',
        url: `${adminPrefix}/audit/${domain}`,
        headers: hdr,
      });
      expect(res.statusCode, `Expected 403 for BASIC_ADMIN on /audit/${domain}`).toBe(403);
    }

    expect((await testInject(app, { method: 'GET', url: `${adminPrefix}/audit/developer-access`, headers: hdr })).statusCode).toBe(403);
    expect((await testInject(app, { method: 'GET', url: `${adminPrefix}/breach-incidents`, headers: hdr })).statusCode).toBe(403);
  });

  it('restricts /audit/developer-access strictly to DEVELOPER (ADMIN_MANAGER gets 403)', async () => {
    const mgrRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/audit/developer-access`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(mgrRes.statusCode).toBe(403);

    const devRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/audit/developer-access`,
      headers: { cookie: cookieHeader(developer.cookies) },
    });
    expect(devRes.statusCode).toBe(200);
    expect(devRes.json()).toHaveProperty('kpis');
    expect(devRes.json()).toHaveProperty('items');
  });

  it('returns analytics KPIs, exact IDR trend, and 3 OKR funnels with zero PII', async () => {
    const res = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/analytics?range=30d`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const body = res.json() as {
      kpis: { netRevenue30dIdr: string };
      funnels: Array<{ id: string }>;
      trend: Array<{ date: string }>;
    };
    expect(body.funnels.map((f) => f.id)).toEqual([
      'otc-checkout',
      'chat-rx-fulfillment',
      'appointment-confirm-pay',
    ]);
    expect(body.trend.length).toBeGreaterThanOrEqual(30);
    expect(/^\d+$/.test(body.kpis.netRevenue30dIdr)).toBe(true);
    expect(JSON.stringify(body)).not.toContain('siti@clinicfourteens.local');
  });

  it('neutralizes =CMD() in CSV exports and sends sandboxed escaped HTML exports', async () => {
    const hdr = { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf };

    const csvRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/reports/export`,
      headers: hdr,
      payload: { reportType: 'SALES_REVENUE_IDR', format: 'CSV' },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(String(csvRes.headers['content-disposition'])).toContain('attachment; filename="sales-revenue-idr-report-');
    expect(csvRes.body).toContain(formulaOrderRef);
    expect(csvRes.body).toContain("'=CMD()");
    expect(csvRes.body).not.toContain(`formula-${runTag}@clinicfourteens.local`);

    const htmlRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/reports/export`,
      headers: hdr,
      payload: { reportType: 'SALES_REVENUE_IDR', format: 'HTML' },
    });
    expect(htmlRes.statusCode).toBe(200);
    expect(htmlRes.headers['content-type']).toContain('text/html');
    expect(String(htmlRes.headers['content-disposition'])).toContain('attachment; filename="');
    expect(String(htmlRes.headers['content-security-policy'])).toContain('sandbox');
    expect(htmlRes.body).toContain('&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;');
    expect(htmlRes.body).not.toContain('<script');

    // Verify immutable REPORT_EXPORTED audit row was recorded
    const exportAudit = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM orders_audit WHERE action = 'REPORT_EXPORTED' AND actor_id = $1`,
      [manager.userId],
    );
    expect(Number(exportAudit.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(2);
  });

  it('filters audit logs by status, inclusive UTC date range, and opaque actorId/SYSTEM, and strips chat text on live-chats', async () => {
    const hdr = { cookie: cookieHeader(manager.cookies) };

    const sysRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/audit/orders?status=DENIED&from=2026-12-21&to=2026-12-21&actorId=SYSTEM`,
      headers: hdr,
    });
    expect(sysRes.statusCode).toBe(200);
    const sysBody = sysRes.json() as { items: Array<{ action: string; actorId: string; status: string }> };
    expect(sysBody.items.some((r) => r.action === 'W112_SYS_DENIED' && r.actorId === 'SYSTEM')).toBe(true);
    expect(sysBody.items.every((r) => r.status === 'DENIED')).toBe(true);

    const mgrRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/audit/orders?status=SUCCESS&from=2026-12-20&to=2026-12-20&actorId=${manager.userId}`,
      headers: hdr,
    });
    expect(mgrRes.statusCode).toBe(200);
    const mgrBody = mgrRes.json() as { items: Array<{ action: string }> };
    expect(mgrBody.items.some((r) => r.action === 'W112_MGR_OK')).toBe(true);

    // live-chats audit MUST strip message body, symptom URL, and raw NIK
    const chatAuditRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/audit/live-chats`,
      headers: hdr,
    });
    expect(chatAuditRes.statusCode).toBe(200);
    const chatRaw = chatAuditRes.body;
    expect(chatRaw).toContain('CLOSED_AUTO_24H');
    expect(chatRaw).not.toContain(seededChatLeakPhrase);
    expect(chatRaw).not.toContain(seededSymptomUrl);
    expect(chatRaw).not.toContain('3171012345670001');
  });

  it('rejects UPDATE, DELETE, and TRUNCATE on all 7+1 audit tables under clinic_app DB role', async () => {
    for (const table of ALL_AUDIT_TABLES) {
      await expect(
        appDb.query(`UPDATE ${table} SET id = id WHERE false`),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        appDb.query(`DELETE FROM ${table} WHERE false`),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        appDb.query(`TRUNCATE TABLE ${table}`),
      ).rejects.toThrow(/permission denied/i);
    }
  });

  it('enforces mandatory 3 UU PDP Pasal 46 fields, auto-sets 72h SLA, blocks raw NIK, and transitions OPEN -> NOTIFIED -> RESOLVED', async () => {
    const hdr = { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf };

    // Missing field rejected 422
    const badRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/breach-incidents`,
      headers: hdr,
      payload: { exposedDataScope: 'Scope only without other fields' },
    });
    expect(badRes.statusCode).toBe(422);

    // Raw 16-digit NIK blocked 422
    const nikRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/breach-incidents`,
      headers: hdr,
      payload: {
        exposedDataScope: 'Test record containing 3171012345670001 should fail',
        incidentTimeAndCause: 'Detected during internal review drill at 10:00 WIB',
        remediationSteps: 'Rotated credentials and audited access logs',
      },
    });
    expect(nikRes.statusCode).toBe(422);

    // Valid incident auto-sets 72h SLA due timestamp
    const createRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/breach-incidents`,
      headers: hdr,
      payload: {
        exposedDataScope: `W112 readiness drill ${runTag}: zero customer records exposed`,
        incidentTimeAndCause: 'Scheduled quarterly compliance tabletop drill at 14:00 WIB',
        remediationSteps: 'Verified alert routing and 3x24h supervisory authority checklist',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = (createRes.json() as {
      incident: { id: string; detectedAt: string; noticeSlaDueAt: string; status: string };
    }).incident;
    createdBreachIds.push(created.id);
    expect(created.status).toBe('OPEN');
    const diffHours =
      (Date.parse(created.noticeSlaDueAt) - Date.parse(created.detectedAt)) / 3_600_000;
    expect(Math.round(diffHours)).toBe(72);

    // OPEN -> RESOLVED skipped fails 409
    const skipRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/breach-incidents/${created.id}`,
      headers: hdr,
      payload: { status: 'RESOLVED' },
    });
    expect(skipRes.statusCode).toBe(409);

    // OPEN -> NOTIFIED -> RESOLVED succeeds
    const notifyRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/breach-incidents/${created.id}`,
      headers: hdr,
      payload: { status: 'NOTIFIED' },
    });
    expect(notifyRes.statusCode).toBe(200);
    expect((notifyRes.json() as { incident: { status: string } }).incident.status).toBe('NOTIFIED');

    const resolveRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/breach-incidents/${created.id}`,
      headers: hdr,
      payload: { status: 'RESOLVED' },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect((resolveRes.json() as { incident: { status: string } }).incident.status).toBe('RESOLVED');

    // Zero DELETE route exists
    const delRes = await testInject(app, {
      method: 'DELETE',
      url: `${adminPrefix}/breach-incidents/${created.id}`,
      headers: hdr,
    });
    expect(delRes.statusCode).toBe(404);
  });
});
