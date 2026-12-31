import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DemoSafePaymentAdapter } from '../../src/adapters/payment-gateway.adapter.js';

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

function buildMultipartSingleFile(params: {
  fieldname: string;
  filename: string;
  contentType: string;
  data: Buffer;
}) {
  const boundary = `----cf-chat-${crypto.randomBytes(8).toString('hex')}`;
  const chunks: Buffer[] = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${params.fieldname}"; filename="${params.filename}"\r\nContent-Type: ${params.contentType}\r\n\r\n`,
      'utf8',
    ),
    params.data,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ];
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

describe('Wave 1.5: M4 Paid 15-Min Live Chat, 5-Chat Busy Cap, AEAD, Symptom .webp & Privacy Wall', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let sweepLiveChatLifecycles: () => Promise<number>;
  const paymentAdapter = new DemoSafePaymentAdapter();

  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };
  let drAndi: { cookies: Map<string, string>; csrf: string; userId: string };
  let drMaya: { cookies: Map<string, string>; csrf: string; userId: string };
  let drHendra: { cookies: Map<string, string>; csrf: string; userId: string };
  let drFajar: { cookies: Map<string, string>; csrf: string; userId: string };
  let basicAdmin: { cookies: Map<string, string>; csrf: string; userId: string };
  let adminManager: { cookies: Map<string, string>; csrf: string; userId: string };

  let amoxicillinId = '';
  let paracetamolId = '';
  const createdSessionIds: string[] = [];
  let savedDocStates: Array<{
    user_id: string;
    availability_status: string;
    break_blocked: boolean;
  }> = [];

  beforeAll(async () => {
    const [{ buildServer }, sweeps] = await Promise.all([
      import('../../src/server.js'),
      import('../../src/jobs/expiry-sweeps.js'),
    ]);
    sweepLiveChatLifecycles = sweeps.sweepLiveChatLifecycles;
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
    drHendra = await loginUser(app, 'dr.hendra@clinicfourteens.local');
    drFajar = await loginUser(app, 'dr.fajar@clinicfourteens.local');
    basicAdmin = await loginUser(app, 'admin@clinicfourteens.local');
    adminManager = await loginUser(app, 'manager@clinicfourteens.local');

    const prods = await adminDb.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM products WHERE slug IN ('amoxicillin-500mg', 'paracetamol-500mg')`,
    );
    const bySlug = new Map(prods.rows.map((r) => [r.slug, r.id]));
    amoxicillinId = bySlug.get('amoxicillin-500mg')!;
    paracetamolId = bySlug.get('paracetamol-500mg')!;

    const docSnap = await adminDb.query<{
      user_id: string;
      availability_status: string;
      break_blocked: boolean;
    }>(`SELECT user_id, availability_status, break_blocked FROM doctor_profiles`);
    savedDocStates = docSnap.rows;

    // Ensure drAndi & drFajar are available and break_blocked = false for deterministic timing tests
    await adminDb.query(
      `UPDATE doctor_profiles SET availability_status = 'ONLINE', break_blocked = false WHERE user_id = $1`,
      [drAndi.userId],
    );
    await adminDb.query(
      `UPDATE doctor_profiles SET availability_status = 'LEMBUR', break_blocked = false WHERE user_id = $1`,
      [drFajar.userId],
    );
    await adminDb.query(
      `UPDATE doctor_profiles SET availability_status = 'OFFLINE', break_blocked = true WHERE user_id = $1`,
      [drHendra.userId],
    );
  });

  afterAll(async () => {
    if (createdSessionIds.length > 0) {
      await adminDb.query(`DELETE FROM payment_reconciliation_alerts WHERE target_id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
      await adminDb.query(`DELETE FROM payment_transactions WHERE target_id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
      await adminDb.query(`DELETE FROM consultation_messages WHERE session_id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
    }
    for (const d of savedDocStates) {
      await adminDb.query(
        `UPDATE doctor_profiles SET availability_status = $2::doc_avail_enum, break_blocked = $3 WHERE user_id = $1`,
        [d.user_id, d.availability_status, d.break_blocked],
      );
    }
    await adminDb.end();
    await app.close();
  });

  it('rejects coupons (422), BOPLA tampering (422), OFFLINE doctor (409), and OTC triggerProductId on OBAT_KERAS_PRODUCT', async () => {
    // Coupon rejected strictly with 422
    const couponRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
        couponCode: 'SAVE10',
      },
    });
    expect(couponRes.statusCode).toBe(422);

    // Tampered fee_idr / status / role rejected strictly with 422
    const boplaRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
        feeIdr: '100',
        status: 'WAITING_DOCTOR',
      },
    });
    expect(boplaRes.statusCode).toBe(422);

    // Offline doctor rejected with 409
    const offlineRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drHendra.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
      },
    });
    expect(offlineRes.statusCode).toBe(409);

    // OTC product rejected for OBAT_KERAS_PRODUCT
    const otcTriggerRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        consultationType: 'OBAT_KERAS_PRODUCT',
        triggerProductId: paracetamolId,
        paymentMethod: 'QRIS',
      },
    });
    expect(otcTriggerRes.statusCode).toBe(422);

    // LEMBUR doctor charges exact normal fee with zero overtime surcharge
    const lemburRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drFajar.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
      },
    });
    expect(lemburRes.statusCode).toBe(201);
    const lemburBody = lemburRes.json() as {
      session: { id: string; feeIdr: string; isLembur: boolean };
    };
    createdSessionIds.push(lemburBody.session.id);
    expect(lemburBody.session.feeIdr).toBe('80000'); // Exact dr. Fajar general fee
    expect(lemburBody.session.isLembur).toBe(true);
    expect(lemburRes.body).not.toMatch(/sandbox|mock|fake/i);

    // 11:30-13:00 WIB break window rejects new initiation when break_blocked = true
    await adminDb.query(`UPDATE doctor_profiles SET break_blocked = true WHERE user_id = $1`, [
      drAndi.userId,
    ]);
    vi.useFakeTimers({ now: new Date('2026-12-29T05:00:00Z'), toFake: ['Date'] }); // 12:00 WIB
    try {
      const breakRes = await testInject(app, {
        method: 'POST',
        url: '/api/chats/initiate',
        headers: {
          cookie: cookieHeader(budi.cookies),
          'x-csrf-token': budi.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId: drAndi.userId,
          consultationType: 'GENERAL_SPECIALIST',
          paymentMethod: 'QRIS',
        },
      });
      expect(breakRes.statusCode).toBe(409);
      expect((breakRes.json() as { error: string }).error).toBe('DOCTOR_ON_BREAK');
    } finally {
      vi.useRealTimers();
      await adminDb.query(`UPDATE doctor_profiles SET break_blocked = false WHERE user_id = $1`, [
        drAndi.userId,
      ]);
    }
  });

  it('allows unpaid cancel only on PENDING_PAYMENT, blocks post-paid cancel (409), and expires >24h unpaid chats', async () => {
    const initRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        consultationType: 'OBAT_KERAS_PRODUCT',
        triggerProductId: amoxicillinId,
        paymentMethod: 'QRIS',
      },
    });
    expect(initRes.statusCode).toBe(201);
    const created = initRes.json() as {
      session: { id: string; feeIdr: string };
      payment: { id: string };
    };
    createdSessionIds.push(created.session.id);
    expect(created.session.feeIdr).toBe('35000'); // Discounted Obat Keras fee

    // Cancel unpaid -> 200 CANCELLED_UNPAID
    const cancelRes = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${created.session.id}/cancel-unpaid`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect((cancelRes.json() as { status: string }).status).toBe('CANCELLED_UNPAID');

    // Backdate a second unpaid session >24h -> sweep flips to EXPIRED_UNPAID
    const initExpRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'BCA_VA',
      },
    });
    const expSession = (initExpRes.json() as { session: { id: string } }).session;
    createdSessionIds.push(expSession.id);
    await adminDb.query(
      `UPDATE consultation_sessions SET created_at = now() - INTERVAL '25 hours' WHERE id = $1`,
      [expSession.id],
    );
    await sweepLiveChatLifecycles();
    const expRead = await testInject(app, {
      method: 'GET',
      url: `/api/chats/${expSession.id}`,
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    expect((expRead.json() as { status: string }).status).toBe('EXPIRED_UNPAID');
  });

  it('enforces transactional 5/5 Busy cap race on BOTH concurrent initiate AND concurrent payment confirm', async () => {
    // Seed 4 active chats for drAndi (4/5 load)
    const seededActive: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await adminDb.query<{ id: string }>(
        `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
         VALUES ($1, $2, 'GENERAL', 50000, $3::chat_status_enum)
         RETURNING id`,
        [i % 2 === 0 ? budi.userId : siti.userId, drAndi.userId, i === 0 ? 'WAITING_DOCTOR' : i === 1 ? 'WRAP_UP' : 'ACTIVE'],
      );
      seededActive.push(r.rows[0]!.id);
      createdSessionIds.push(r.rows[0]!.id);
    }

    // Part A: Pre-initiate TWO unpaid chats concurrently (allowed while active < 5)
    const [initA, initB] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: '/api/chats/initiate',
        headers: {
          cookie: cookieHeader(budi.cookies),
          'x-csrf-token': budi.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId: drAndi.userId,
          consultationType: 'GENERAL_SPECIALIST',
          paymentMethod: 'QRIS',
        },
      }),
      testInject(app, {
        method: 'POST',
        url: '/api/chats/initiate',
        headers: {
          cookie: cookieHeader(siti.cookies),
          'x-csrf-token': siti.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId: drAndi.userId,
          consultationType: 'GENERAL_SPECIALIST',
          paymentMethod: 'QRIS',
        },
      }),
    ]);
    expect(initA.statusCode).toBe(201);
    expect(initB.statusCode).toBe(201);
    const bodyA = initA.json() as { session: { id: string }; payment: { id: string } };
    const bodyB = initB.json() as { session: { id: string }; payment: { id: string } };
    createdSessionIds.push(bodyA.session.id, bodyB.session.id);

    // Confirm BOTH payments concurrently at 4/5 active -> EXACTLY 1 succeeds (5/5 Busy) & 1 fails (409 DOCTOR_BUSY)
    const [payA, payB] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: `/api/payments/${bodyA.payment.id}/confirm`,
        headers: {
          cookie: cookieHeader(budi.cookies),
          'x-csrf-token': budi.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
      }),
      testInject(app, {
        method: 'POST',
        url: `/api/payments/${bodyB.payment.id}/confirm`,
        headers: {
          cookie: cookieHeader(siti.cookies),
          'x-csrf-token': siti.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
      }),
    ]);
    expect([payA.statusCode, payB.statusCode].sort()).toEqual([200, 409]);

    const winnerSessionId = payA.statusCode === 200 ? bodyA.session.id : bodyB.session.id;
    const loserPaymentId = payA.statusCode === 409 ? bodyA.payment.id : bodyB.payment.id;
    const loserSessionId = payA.statusCode === 409 ? bodyA.session.id : bodyB.session.id;
    const winnerUser = payA.statusCode === 200 ? budi : siti;

    // Loser payment MUST NOT be charged (status FAILED)
    const loserPayRow = await adminDb.query<{ status: string }>(
      `SELECT status FROM payment_transactions WHERE id = $1`,
      [loserPaymentId],
    );
    expect(loserPayRow.rows[0]!.status).toBe('FAILED');
    const loserSessRow = await adminDb.query<{ status: string }>(
      `SELECT status FROM consultation_sessions WHERE id = $1`,
      [loserSessionId],
    );
    expect(loserSessRow.rows[0]!.status).toBe('PAYMENT_FAILED');

    // Authenticated directory view shows doctor BUSY (5/5); visitor view hides online status
    const dirVisitorRes = await testInject(app, { method: 'GET', url: `/api/public/doctors/${drAndi.userId}` });
    const visitorDoc = dirVisitorRes.json() as { availabilityStatus: string | null; activeChatCount: number | null };
    expect(visitorDoc.availabilityStatus).toBeNull();
    expect(visitorDoc.activeChatCount).toBeNull();

    const dirRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${drAndi.userId}`,
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    const docDetail = dirRes.json() as { availabilityStatus: string; activeChatCount: number };
    expect(docDetail.availabilityStatus).toBe('BUSY');
    expect(docDetail.activeChatCount).toBe(5);

    // Concurrent initiate while at 5/5 MUST return 409 DOCTOR_BUSY
    const blockedInit = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
      },
    });
    expect(blockedInit.statusCode).toBe(409);

    // Post-paid cancel MUST return 409
    const postPaidCancel = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${winnerSessionId}/cancel-unpaid`,
      headers: { cookie: cookieHeader(winnerUser.cookies), 'x-csrf-token': winnerUser.csrf },
    });
    expect(postPaidCancel.statusCode).toBe(409);

    // Patient-first close (PATIENT_CLOSE_PENDING) does NOT release slot or trigger 24h auto-close
    const patClose = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${winnerSessionId}/close-confirm`,
      headers: { cookie: cookieHeader(winnerUser.cookies), 'x-csrf-token': winnerUser.csrf },
    });
    expect(patClose.statusCode).toBe(200);
    expect((patClose.json() as { status: string }).status).toBe('PATIENT_CLOSE_PENDING');

    // Cleanly close seeded active sessions afterwards? Wait - first verify PATIENT_CLOSE_PENDING didn't auto-close
    await adminDb.query(
      `UPDATE consultation_sessions SET patient_closed_at = now() - INTERVAL '26 hours' WHERE id = $1`,
      [winnerSessionId],
    );
    await sweepLiveChatLifecycles();
    const patAfterSweep = await testInject(app, {
      method: 'GET',
      url: `/api/chats/${winnerSessionId}`,
      headers: { cookie: cookieHeader(winnerUser.cookies) },
    });
    expect((patAfterSweep.json() as { status: string }).status).toBe('PATIENT_CLOSE_PENDING');

    // Now doctor confirms first on one of the remaining ACTIVE sessions -> IMMEDIATELY releases 5/5 slot!
    const activeTarget = seededActive[2]!;
    const docClose = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${activeTarget}/close-confirm`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
    });
    expect(docClose.statusCode).toBe(200);
    expect((docClose.json() as { status: string }).status).toBe('DOCTOR_CLOSE_PENDING');

    const dirAfterRelease = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${drAndi.userId}`,
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    const releasedDetail = dirAfterRelease.json() as { availabilityStatus: string; activeChatCount: number };
    expect(releasedDetail.activeChatCount).toBeLessThan(5);

    // Backdate doctor_closed_at > 24h -> lazy-on-read flips to CLOSED_AUTO_24H
    await adminDb.query(
      `UPDATE consultation_sessions SET doctor_closed_at = now() - INTERVAL '25 hours' WHERE id = $1`,
      [activeTarget],
    );
    const autoClosedRead = await testInject(app, {
      method: 'GET',
      url: `/api/chats/${activeTarget}`,
      headers: { cookie: cookieHeader(drAndi.cookies) },
    });
    expect((autoClosedRead.json() as { status: string }).status).toBe('CLOSED_AUTO_24H');

    // Release the rest of the seeded active sessions for subsequent tests
    await adminDb.query(
      `UPDATE consultation_sessions SET status = 'CLOSED_DUAL', closed_at = now() WHERE id = ANY($1::uuid[])`,
      [createdSessionIds],
    );
  });

  it('starts 15:00 timer strictly on doctor first reply, deduplicates clientMessageId, encrypts AEAD, converts symptom PNG->.webp, enforces privacy wall & audits cleanly', async () => {
    // Initiate and settle via HMAC webhook
    const initRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
      },
    });
    expect(initRes.statusCode).toBe(201);
    const { session, payment } = initRes.json() as {
      session: { id: string };
      payment: { id: string };
    };
    createdSessionIds.push(session.id);

    const ts = String(Math.floor(Date.now() / 1000));
    const whBody = JSON.stringify({
      eventId: `evt_lc_${crypto.randomBytes(6).toString('hex')}`,
      paymentId: payment.id,
      status: 'PAID',
    });
    const whRes = await testInject(app, {
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-cf-timestamp': ts,
        'x-cf-signature': paymentAdapter.signWebhook(whBody, ts),
      },
      payload: whBody,
    });
    expect(whRes.statusCode).toBe(200);
    expect((whRes.json() as { outcome: string }).outcome).toBe('SETTLED');

    // Patient sends first message -> status stays WAITING_DOCTOR (timer NOT started yet!)
    const patSecretText = 'Confidential headache symptom for Budi 9912';
    const patMsgClientId = crypto.randomUUID();
    const patMsgRes = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/messages`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { clientMessageId: patMsgClientId, body: patSecretText },
    });
    expect(patMsgRes.statusCode).toBe(201);
    expect((patMsgRes.json() as { sessionStatus: string }).sessionStatus).toBe('WAITING_DOCTOR');

    // Idempotent duplicate clientMessageId returns 200 without creating a second row
    const dupRes = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/messages`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: { clientMessageId: patMsgClientId, body: patSecretText },
    });
    expect(dupRes.statusCode).toBe(200);

    // Raw DB column MUST store AES-256-GCM ciphertext (zero plaintext leak)
    const rawMsgRows = await adminDb.query<{ body_ciphertext: string }>(
      `SELECT body_ciphertext FROM consultation_messages WHERE session_id = $1`,
      [session.id],
    );
    expect(rawMsgRows.rows).toHaveLength(1);
    expect(rawMsgRows.rows[0]!.body_ciphertext).not.toContain(patSecretText);
    expect(rawMsgRows.rows[0]!.body_ciphertext.startsWith('v1.')).toBe(true);

    // Doctor sends first reply -> atomically starts 15:00 timer (WAITING_DOCTOR -> ACTIVE)
    const docReplyText = 'Hello Budi, how long have you had these symptoms?';
    const docMsgRes = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/messages`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { clientMessageId: crypto.randomUUID(), body: docReplyText },
    });
    expect(docMsgRes.statusCode).toBe(201);
    const docMsgBody = docMsgRes.json() as {
      sessionStatus: string;
      startedAt: string;
      consultEndAt: string;
    };
    expect(docMsgBody.sessionStatus).toBe('ACTIVE');
    const diffMs = new Date(docMsgBody.consultEndAt).getTime() - new Date(docMsgBody.startedAt).getTime();
    expect(diffMs).toBe(15 * 60 * 1000);

    // Upload renamed SVG -> rejected with 422
    const badForm = buildMultipartSingleFile({
      fieldname: 'file',
      filename: 'symptom.png',
      contentType: 'image/png',
      data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    });
    const badUp = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/attachments`,
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'content-type': badForm.contentType,
      },
      payload: badForm.payload,
    });
    expect(badUp.statusCode).toBe(422);

    // Upload valid PNG -> EXIF-stripped .webp outside webroot
    const pngBuf = await sharp({
      create: { width: 12, height: 12, channels: 4, background: { r: 212, g: 246, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const goodForm = buildMultipartSingleFile({
      fieldname: 'file',
      filename: 'rash.png',
      contentType: 'image/png',
      data: pngBuf,
    });
    const goodUp = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/attachments`,
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'content-type': goodForm.contentType,
      },
      payload: goodForm.payload,
    });
    expect(goodUp.statusCode).toBe(201);
    const upBody = goodUp.json() as { key: string; url: string };
    expect(upBody.key).toMatch(/^symptoms\/[0-9a-f-]+\.webp$/);

    // Attach symptom photo to message
    const attachMsg = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/messages`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: {
        clientMessageId: crypto.randomUUID(),
        body: 'Symptom photo attached.',
        symptomAttachmentKey: upBody.key,
      },
    });
    expect(attachMsg.statusCode).toBe(201);

    // Assigned participant streams .webp with private no-store headers
    const attStream = await testInject(app, {
      method: 'GET',
      url: upBody.url,
      headers: { cookie: cookieHeader(drAndi.cookies) },
    });
    expect(attStream.statusCode).toBe(200);
    expect(attStream.headers['content-type']).toBe('image/webp');
    expect(attStream.headers['cache-control']).toContain('no-store');
    expect(attStream.headers['x-content-type-options']).toBe('nosniff');

    // Privacy wall: non-participant customer, other doctor, BASIC_ADMIN, ADMIN_MANAGER -> uniform 404
    for (const intruder of [siti, drMaya, basicAdmin, adminManager]) {
      for (const path of [
        `/api/chats/${session.id}`,
        `/api/chats/${session.id}/messages`,
        upBody.url,
      ]) {
        const res = await testInject(app, {
          method: 'GET',
          url: path,
          headers: { cookie: cookieHeader(intruder.cookies) },
        });
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain(patSecretText);
        expect(res.body).not.toContain(upBody.key);
      }
    }

    // Dual close lifecycle: ACTIVE -> WRAP_UP -> DOCTOR_CLOSE_PENDING -> CLOSED_DUAL
    await adminDb.query(
      `UPDATE consultation_sessions SET consult_end_at = now() - INTERVAL '1 minute' WHERE id = $1`,
      [session.id],
    );
    const wrapRead = await testInject(app, {
      method: 'GET',
      url: `/api/chats/${session.id}`,
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    expect((wrapRead.json() as { status: string }).status).toBe('WRAP_UP');

    const closeDoc = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/close-confirm`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
    });
    expect((closeDoc.json() as { status: string }).status).toBe('DOCTOR_CLOSE_PENDING');

    const closePat = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${session.id}/close-confirm`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect((closePat.json() as { status: string }).status).toBe('CLOSED_DUAL');

    // Immutable live_chat_audit contains metadata with zero message text or symptom URLs
    const auditRes = await adminDb.query<{ action: string; status: string; metadata: Record<string, unknown> | null }>(
      `SELECT action, status, metadata FROM live_chat_audit WHERE entity_id = $1`,
      [session.id],
    );
    expect(auditRes.rows.length).toBeGreaterThanOrEqual(4);
    const serializedAudits = JSON.stringify(auditRes.rows);
    expect(serializedAudits).not.toContain(patSecretText);
    expect(serializedAudits).not.toContain(docReplyText);
    expect(serializedAudits).not.toContain(upBody.key);
    expect(auditRes.rows.some((r) => r.action === 'CHAT_CLOSED_DUAL' && r.status === 'SUCCESS')).toBe(true);
    expect(auditRes.rows.some((r) => r.action === 'CHAT_FIRST_DOCTOR_REPLY' && r.status === 'SUCCESS')).toBe(true);
  });
});
