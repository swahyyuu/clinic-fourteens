import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DemoSafePaymentAdapter } from '../../src/adapters/payment-gateway.adapter.js';
import {
  addDaysToDateIso,
  getEarliestBookableDateWib,
  wibDateTimeToUtcDate,
} from '../../src/modules/appointments/helpers.js';
import { suspendDoctorAndProtectPaidSessionsInTx } from '../../src/modules/doctor-workspace/suspension.js';
import { getWibClock } from '../../src/modules/public-seo/helpers.js';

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

function buildMultipartSingleFile(params: {
  fieldname: string;
  filename: string;
  contentType: string;
  data: Buffer;
}) {
  const boundary = `----cf-sig-${crypto.randomBytes(8).toString('hex')}`;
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

describe('Wave 1.7: M5 30-Min Appointments, M6 Doctor Workspace, 4h Cooldown & FR-55 Suspension', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let sweepExpiredAppointments: (now?: Date) => Promise<number>;
  const paymentAdapter = new DemoSafePaymentAdapter();

  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };
  let drAndi: { cookies: Map<string, string>; csrf: string; userId: string };
  let drMaya: { cookies: Map<string, string>; csrf: string; userId: string };
  let adminManager: { cookies: Map<string, string>; csrf: string; userId: string };

  const savedDocStates = new Map<
    string,
    {
      userStatus: string;
      availability_status: string;
      break_blocked: boolean;
      last_online_alert_at: string | Date | null;
      signature_webp_key: string | null;
    }
  >();
  const createdApptIds: string[] = [];
  const createdBlockIds: string[] = [];
  const createdSessionIds: string[] = [];
  const testStartTime = new Date();

  const targetDateWib = addDaysToDateIso(getEarliestBookableDateWib(), 5);
  const targetDate2Wib = addDaysToDateIso(getEarliestBookableDateWib(), 6);
  const targetDate3Wib = addDaysToDateIso(getEarliestBookableDateWib(), 7);

  beforeAll(async () => {
    const [{ buildServer }, sweeps] = await Promise.all([
      import('../../src/server.js'),
      import('../../src/jobs/expiry-sweeps.js'),
    ]);
    sweepExpiredAppointments = sweeps.sweepExpiredAppointments;
    app = await buildServer();
    await app.ready();

    adminDb = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    budi = await loginUser(app, 'budi.santoso@clinicfourteens.local', 'shop.localhost');
    siti = await loginUser(app, 'siti.rahma@clinicfourteens.local', 'shop.localhost');
    drAndi = await loginUser(app, 'dr.andi@clinicfourteens.local', 'doctor.localhost');
    drMaya = await loginUser(app, 'dr.maya@clinicfourteens.local', 'doctor.localhost');
    adminManager = await loginUser(app, 'manager@clinicfourteens.local', 'ops.localhost');

    for (const id of [drAndi.userId, drMaya.userId]) {
      const r = await adminDb.query<{
        status: string;
        availability_status: string;
        break_blocked: boolean;
        last_online_alert_at: string | Date | null;
        signature_webp_key: string | null;
      }>(
        `SELECT u.status, dp.availability_status, dp.break_blocked, dp.last_online_alert_at, dp.signature_webp_key
         FROM doctor_profiles dp JOIN users u ON u.id = dp.user_id
         WHERE dp.user_id = $1`,
        [id],
      );
      savedDocStates.set(id, {
        userStatus: r.rows[0]!.status,
        availability_status: r.rows[0]!.availability_status,
        break_blocked: r.rows[0]!.break_blocked,
        last_online_alert_at: r.rows[0]!.last_online_alert_at,
        signature_webp_key: r.rows[0]!.signature_webp_key,
      });
    }

    // Ensure clean starting state for test doctors
    await adminDb.query(
      `UPDATE doctor_profiles SET break_blocked = true, last_online_alert_at = NULL, availability_status = 'OFFLINE' WHERE user_id = ANY($1::uuid[])`,
      [[drAndi.userId, drMaya.userId]],
    );
  });

  afterAll(async () => {
    if (adminDb) {
      if (createdApptIds.length > 0) {
        await adminDb.query(
          `DELETE FROM payment_reconciliation_alerts WHERE target_type = 'APPOINTMENT' AND target_id = ANY($1::uuid[])`,
          [createdApptIds],
        );
        await adminDb.query(
          `DELETE FROM payment_transactions WHERE target_type = 'APPOINTMENT' AND target_id = ANY($1::uuid[])`,
          [createdApptIds],
        );
        await adminDb.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
      }
      if (createdBlockIds.length > 0) {
        await adminDb.query(`DELETE FROM doctor_schedule_blocks WHERE id = ANY($1::uuid[])`, [
          createdBlockIds,
        ]);
      }
      if (createdSessionIds.length > 0) {
        await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
          createdSessionIds,
        ]);
      }
      await adminDb.query(`DELETE FROM doctor_online_follows WHERE user_id = ANY($1::uuid[])`, [
        [budi.userId, siti.userId],
      ]);
      await adminDb.query(
        `DELETE FROM notifications WHERE user_id = ANY($1::uuid[]) AND created_at >= $2::timestamptz`,
        [[budi.userId, siti.userId, drAndi.userId, drMaya.userId, adminManager.userId], testStartTime.toISOString()],
      );
      for (const [id, st] of savedDocStates.entries()) {
        await adminDb.query(`UPDATE users SET status = $2::account_status_enum WHERE id = $1`, [
          id,
          st.userStatus,
        ]);
        await adminDb.query(
          `UPDATE doctor_profiles
           SET availability_status = $2::doc_avail_enum,
               break_blocked = $3,
               last_online_alert_at = $4::timestamptz,
               signature_webp_key = $5
           WHERE user_id = $1`,
          [
            id,
            st.availability_status,
            st.break_blocked,
            st.last_online_alert_at ? new Date(st.last_online_alert_at).toISOString() : null,
            st.signature_webp_key,
          ],
        );
      }
      await adminDb.end();
    }
    await app?.close();
  });

  it('rejects < 2d WIB slot discovery (422), applies break toggle (11 vs 14), and blocks manual slots with 0 bookings', async () => {
    const todayWib = getWibClock(new Date()).dateIso;
    const tomorrowWib = addDaysToDateIso(todayWib, 1);

    const badRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${drAndi.userId}/slots?date=${tomorrowWib}`,
    });
    expect(badRes.statusCode).toBe(422);
    expect((badRes.json() as { earliestBookableDateWib: string }).earliestBookableDateWib).toBe(
      getEarliestBookableDateWib(),
    );

    // break_blocked = true -> 11 slots
    const blockedBreakRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${drAndi.userId}/slots?date=${targetDateWib}`,
    });
    expect(blockedBreakRes.statusCode).toBe(200);
    const blockedJson = blockedBreakRes.json() as {
      totalSlotCount: number;
      slots: Array<{ startTime: string; available: boolean }>;
    };
    expect(blockedJson.totalSlotCount).toBe(11);
    expect(blockedJson.slots.some((s) => s.startTime === '11:30')).toBe(false);

    // Toggle break open -> 14 slots
    const openBreakPatch = await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/availability',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { breakBlocked: false },
    });
    expect(openBreakPatch.statusCode).toBe(200);

    const openBreakRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${drAndi.userId}/slots?date=${targetDateWib}`,
    });
    expect(openBreakRes.statusCode).toBe(200);
    expect((openBreakRes.json() as { totalSlotCount: number }).totalSlotCount).toBe(14);

    // Doctor manually blocks 14:00 WIB with zero bookings
    const blockRes = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/blocks',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { blockDate: targetDateWib, slotStartTime: '14:00', reason: 'Internal review' },
    });
    expect(blockRes.statusCode).toBe(201);
    const blockId = (blockRes.json() as { id: string }).id;
    createdBlockIds.push(blockId);

    const afterBlockRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${drAndi.userId}/slots?date=${targetDateWib}`,
    });
    const slot14 = (
      afterBlockRes.json() as { slots: Array<{ startTime: string; available: boolean }> }
    ).slots.find((s) => s.startTime === '14:00');
    expect(slot14?.available).toBe(false);

    // Direct booking on blocked slot returns 409
    const directBookRes = await testInject(app, {
      method: 'POST',
      url: '/api/appointments',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        slotStartAt: wibDateTimeToUtcDate(targetDateWib, '14:00').toISOString(),
        visitReason: 'Attempting to book a manually blocked clinic slot',
      },
    });
    expect(directBookRes.statusCode).toBe(409);

    // Restore break_blocked = true for subsequent tests
    await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/availability',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { breakBlocked: true },
    });
  });

  it('prevents concurrent double-booking on the same 30-min WIB slot (1 succeeds, 1 gets 409)', async () => {
    const slotIso = wibDateTimeToUtcDate(targetDateWib, '10:00').toISOString();
    const [r1, r2] = await Promise.all([
      testInject(app, {
        method: 'POST',
        url: '/api/appointments',
        headers: {
          cookie: cookieHeader(budi.cookies),
          'x-csrf-token': budi.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId: drAndi.userId,
          slotStartAt: slotIso,
          visitReason: 'Persistent cough and mild fever for four days',
        },
      }),
      testInject(app, {
        method: 'POST',
        url: '/api/appointments',
        headers: {
          cookie: cookieHeader(siti.cookies),
          'x-csrf-token': siti.csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        payload: {
          doctorId: drAndi.userId,
          slotStartAt: slotIso,
          visitReason: 'Routine check-up and blood pressure evaluation',
        },
      }),
    ]);

    const statuses = [r1.statusCode, r2.statusCode].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = r1.statusCode === 201 ? r1 : r2;
    const apptId = (winner.json() as { appointment: { id: string } }).appointment.id;
    createdApptIds.push(apptId);
  });

  it('handles confirm -> 24h hold expiry reopening slot, decline freeing slot, coupon reject (422), paid finality & late webhook alert', async () => {
    const slotIso = wibDateTimeToUtcDate(targetDate2Wib, '09:30').toISOString();
    // 1. Create & Decline frees slot immediately
    const req1 = await testInject(app, {
      method: 'POST',
      url: '/api/appointments',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        slotStartAt: slotIso,
        visitReason: 'Initial appointment request that doctor will decline',
      },
    });
    expect(req1.statusCode).toBe(201);
    const declId = (req1.json() as { appointment: { id: string } }).appointment.id;
    createdApptIds.push(declId);

    const declRes = await testInject(app, {
      method: 'POST',
      url: `/api/doctor/appointments/${declId}/decision`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { decision: 'DECLINE', declineNote: 'Schedule conflict' },
    });
    expect(declRes.statusCode).toBe(200);
    expect((declRes.json() as { status: string }).status).toBe('DECLINED_BY_DOCTOR');

    // 2. Re-book exact same slot -> confirm -> expire -> late webhook raises reconciliation alert
    const req2 = await testInject(app, {
      method: 'POST',
      url: '/api/appointments',
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        slotStartAt: slotIso,
        visitReason: 'Re-booking declined slot to verify expiry hold sweep',
      },
    });
    expect(req2.statusCode).toBe(201);
    const expId = (req2.json() as { appointment: { id: string } }).appointment.id;
    createdApptIds.push(expId);

    const confirmRes = await testInject(app, {
      method: 'POST',
      url: `/api/doctor/appointments/${expId}/decision`,
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { decision: 'CONFIRM' },
    });
    expect(confirmRes.statusCode).toBe(200);
    expect((confirmRes.json() as { status: string }).status).toBe('AWAITING_PAYMENT_24H');

    // Reject coupon on payment (422)
    const badCouponPay = await testInject(app, {
      method: 'POST',
      url: `/api/appointments/${expId}/pay`,
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { paymentMethod: 'QRIS', couponCode: 'HEMAT10' },
    });
    expect(badCouponPay.statusCode).toBe(422);

    // Initiate valid payment -> backdate payment_expires_at -> run sweep
    const initPay = await testInject(app, {
      method: 'POST',
      url: `/api/appointments/${expId}/pay`,
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { paymentMethod: 'QRIS' },
    });
    expect(initPay.statusCode).toBe(200);
    const expPaymentId = (initPay.json() as { payment: { id: string } }).payment.id;

    await adminDb.query(
      `UPDATE appointments SET payment_expires_at = now() - INTERVAL '1 minute' WHERE id = $1`,
      [expId],
    );
    const sweptCount = await sweepExpiredAppointments();
    expect(sweptCount).toBeGreaterThanOrEqual(1);

    const expRow = await adminDb.query<{ status: string }>(
      `SELECT status FROM appointments WHERE id = $1`,
      [expId],
    );
    expect(expRow.rows[0]?.status).toBe('EXPIRED_UNPAID');

    // Verified external webhook arriving after EXPIRED_UNPAID raises PAYMENT_RECONCILIATION_ALERT
    const whBody = JSON.stringify({
      eventId: `evt-late-appt-${crypto.randomUUID().slice(0, 8)}`,
      paymentId: expPaymentId,
      status: 'PAID',
    });
    const whTs = String(Math.floor(Date.now() / 1000));
    const whSig = paymentAdapter.signWebhook(whBody, whTs);
    const whRes = await testInject(app, {
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-cf-signature': whSig,
        'x-cf-timestamp': whTs,
      },
      payload: whBody,
    });
    expect(whRes.statusCode).toBe(200);
    expect((whRes.json() as { outcome: string }).outcome).toBe('RECONCILIATION_ALERT');

    const alertRes = await adminDb.query<{ status: string }>(
      `SELECT status FROM payment_reconciliation_alerts WHERE target_type = 'APPOINTMENT' AND target_id = $1`,
      [expId],
    );
    expect(alertRes.rows[0]?.status).toBe('OPEN');

    // 3. Reopen exact slot -> request -> confirm -> pay -> CONFIRMED_PAID -> block post-paid cancel (409) & block overwrite (409)
    const req3 = await testInject(app, {
      method: 'POST',
      url: '/api/appointments',
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId: drAndi.userId,
        slotStartAt: slotIso,
        visitReason: 'Booking reopened slot after 24h expiry sweep',
      },
    });
    expect(req3.statusCode).toBe(201);
    const paidId = (req3.json() as { appointment: { id: string } }).appointment.id;
    createdApptIds.push(paidId);

    expect(
      (
        await testInject(app, {
          method: 'POST',
          url: `/api/doctor/appointments/${paidId}/decision`,
          headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
          payload: { decision: 'CONFIRM' },
        })
      ).statusCode,
    ).toBe(200);

    const payInit2 = await testInject(app, {
      method: 'POST',
      url: `/api/appointments/${paidId}/pay`,
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: { paymentMethod: 'QRIS' },
    });
    expect(payInit2.statusCode).toBe(200);
    const payId2 = (payInit2.json() as { payment: { id: string } }).payment.id;

    const confirmPay2 = await testInject(app, {
      method: 'POST',
      url: `/api/payments/${payId2}/confirm`,
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
    });
    expect(confirmPay2.statusCode).toBe(200);
    expect((confirmPay2.json() as { appointmentStatus: string }).appointmentStatus).toBe(
      'CONFIRMED_PAID',
    );

    // Post-paid cancel strictly blocked (409)
    const cancelPaid = await testInject(app, {
      method: 'POST',
      url: `/api/appointments/${paidId}/cancel-unpaid`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(cancelPaid.statusCode).toBe(409);

    // Blocking slot with CONFIRMED_PAID strictly rejected (409)
    const blockPaid = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/blocks',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { blockDate: targetDate2Wib, slotStartTime: '09:30' },
    });
    expect(blockPaid.statusCode).toBe(409);
  });

  it('enforces 4-hour Doctor Online notification cooldown, signature .webp conversion & SVG reject, and DOCTOR RBAC', async () => {
    // Non-doctor denied on /api/doctor/*
    const nonDocRes = await testInject(app, {
      method: 'GET',
      url: '/api/doctor/availability',
      headers: { cookie: cookieHeader(budi.cookies) },
    });
    // Customer cf_session cookie is strictly rejected on doctor.localhost (401 Unauthenticated)
    expect(nonDocRes.statusCode).toBe(401);

    // Opt-in follow
    const followRes = await testInject(app, {
      method: 'POST',
      url: `/api/doctors/${drAndi.userId}/follow-online`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(followRes.statusCode).toBe(200);
    expect((followRes.json() as { isFollowingOnline: boolean }).isFollowingOnline).toBe(true);

    // First OFFLINE -> ONLINE sends alert
    const on1 = await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/availability',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { availabilityStatus: 'ONLINE' },
    });
    expect(on1.statusCode).toBe(200);
    expect((on1.json() as { alertSuppressedByCooldown: boolean; notificationsSent: number })).toMatchObject({
      alertSuppressedByCooldown: false,
      notificationsSent: 1,
    });

    // Toggle OFFLINE then ONLINE again within 4h -> suppressed
    await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/availability',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { availabilityStatus: 'OFFLINE' },
    });
    const on2 = await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/availability',
      headers: { cookie: cookieHeader(drAndi.cookies), 'x-csrf-token': drAndi.csrf },
      payload: { availabilityStatus: 'LEMBUR' },
    });
    expect(on2.statusCode).toBe(200);
    expect((on2.json() as { alertSuppressedByCooldown: boolean; notificationsSent: number })).toMatchObject({
      alertSuppressedByCooldown: true,
      notificationsSent: 0,
    });

    // Signature upload: reject renamed SVG with 422
    const svgPart = buildMultipartSingleFile({
      fieldname: 'file',
      filename: 'sig.png',
      contentType: 'image/png',
      data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    });
    const badSig = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/signature',
      headers: {
        cookie: cookieHeader(drAndi.cookies),
        'x-csrf-token': drAndi.csrf,
        'content-type': svgPart.contentType,
      },
      payload: svgPart.payload,
    });
    expect(badSig.statusCode).toBe(422);

    // Signature upload: valid PNG converts to EXIF-stripped .webp
    const pngBuf = await sharp({
      create: { width: 120, height: 40, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const okPart = buildMultipartSingleFile({
      fieldname: 'file',
      filename: 'sig.png',
      contentType: 'image/png',
      data: pngBuf,
    });
    const okSig = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/signature',
      headers: {
        cookie: cookieHeader(drAndi.cookies),
        'x-csrf-token': drAndi.csrf,
        'content-type': okPart.contentType,
      },
      payload: okPart.payload,
    });
    expect(okSig.statusCode).toBe(200);
    const sigUrl = (okSig.json() as { signatureUrl: string }).signatureUrl;
    expect(sigUrl).toMatch(/^\/api\/doctor\/signature\/[0-9a-f-]{36}\.webp$/);

    const getSig = await testInject(app, {
      method: 'GET',
      url: sigUrl,
      headers: { cookie: cookieHeader(drAndi.cookies) },
    });
    expect(getSig.statusCode).toBe(200);
    expect(getSig.headers['content-type']).toBe('image/webp');
  });

  it('FR-55: suspendDoctorAndProtectPaidSessionsInTx cancels unpaid appointments and preserves paid chats/appointments', async () => {
    const unpaidSlot = wibDateTimeToUtcDate(targetDate3Wib, '10:00');
    const paidSlot = wibDateTimeToUtcDate(targetDate3Wib, '11:00');

    const unpaidInsert = await adminDb.query<{ id: string }>(
      `INSERT INTO appointments (appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at, visit_reason, fee_idr, status)
       VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, 'Unpaid request for FR-55 test', 150000, 'PENDING_DOCTOR_CONFIRM')
       RETURNING id`,
      [
        `APT-FR55-U-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        budi.userId,
        drMaya.userId,
        unpaidSlot.toISOString(),
        new Date(unpaidSlot.getTime() + 30 * 60 * 1000).toISOString(),
      ],
    );
    const unpaidId = unpaidInsert.rows[0]!.id;
    createdApptIds.push(unpaidId);

    const paidInsert = await adminDb.query<{ id: string }>(
      `INSERT INTO appointments (appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at, visit_reason, fee_idr, status, paid_at)
       VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, 'Paid appointment for FR-55 test', 150000, 'CONFIRMED_PAID', now())
       RETURNING id`,
      [
        `APT-FR55-P-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        siti.userId,
        drMaya.userId,
        paidSlot.toISOString(),
        new Date(paidSlot.getTime() + 30 * 60 * 1000).toISOString(),
      ],
    );
    const paidId = paidInsert.rows[0]!.id;
    createdApptIds.push(paidId);

    const chatInsert = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
       VALUES ($1, $2, 'GENERAL', 75000, 'ACTIVE')
       RETURNING id`,
      [budi.userId, drMaya.userId],
    );
    const chatId = chatInsert.rows[0]!.id;
    createdSessionIds.push(chatId);

    await adminDb.query('BEGIN');
    const summary = await suspendDoctorAndProtectPaidSessionsInTx(
      adminDb as unknown as pg.PoolClient,
      drMaya.userId,
      adminManager.userId,
    );
    await adminDb.query('COMMIT');

    expect(summary.cancelledUnpaidAppointments).toBe(1);
    expect(summary.preservedPaidAppointments).toBe(1);
    expect(summary.preservedPaidChats).toBe(1);
    expect(summary.staffAlertsSent).toBeGreaterThanOrEqual(1);

    const [docUserRes, docProfRes, unpaidRes, paidRes, chatRes] = await Promise.all([
      adminDb.query<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [drMaya.userId]),
      adminDb.query<{ availability_status: string }>(
        `SELECT availability_status FROM doctor_profiles WHERE user_id = $1`,
        [drMaya.userId],
      ),
      adminDb.query<{ status: string }>(`SELECT status FROM appointments WHERE id = $1`, [unpaidId]),
      adminDb.query<{ status: string }>(`SELECT status FROM appointments WHERE id = $1`, [paidId]),
      adminDb.query<{ status: string }>(
        `SELECT status FROM consultation_sessions WHERE id = $1`,
        [chatId],
      ),
    ]);

    expect(docUserRes.rows[0]?.status).toBe('SUSPENDED');
    expect(docProfRes.rows[0]?.availability_status).toBe('OFFLINE');
    expect(unpaidRes.rows[0]?.status).toBe('CANCELLED_SYSTEM');
    expect(paidRes.rows[0]?.status).toBe('CONFIRMED_PAID');
    expect(chatRes.rows[0]?.status).toBe('ACTIVE');
  });
});
