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

import { testInject } from './_test-host.js';

function cookieHeader(map: Map<string, string>): string {
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function addDaysWibIso(daysAhead: number): string {
  const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
  nowWib.setUTCDate(nowWib.getUTCDate() + daysAhead);
  return nowWib.toISOString().slice(0, 10);
}

describe('Wave rc1-6 Doctors, Discounts, Online Privacy & Mandatory Read Receipts', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let prefix: string;

  let doctorId: string;
  let specialtyId: string;
  let baseGeneralFee: bigint;
  let baseApptFee: bigint;
  let origShowOnline: boolean;
  let origAvailability: string;
  let origLastAlertAt: string | null;

  let patientSession: { userId: string; cookies: Map<string, string>; csrf: string };
  let doctorSession: { userId: string; cookies: Map<string, string>; csrf: string };
  let adminSession: { userId: string; cookies: Map<string, string>; csrf: string };
  let basicAdminSession: { userId: string; cookies: Map<string, string>; csrf: string };
  let thirdPartySession: { userId: string; cookies: Map<string, string>; csrf: string };

  const createdExpIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdApptIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdSessionTokenHashes: string[] = [];
  let createdNotificationBeforeCount = 0;

  async function loginAs(email: string, password: string, host = 'shop.localhost') {
    const csrfRes = await testInject(app, { method: 'GET', url: '/api/auth/csrf', headers: { host } });
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);
    const csrfToken = csrfCookies.get('cf_csrf') ?? '';
    const res = await testInject(app, {
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        host,
        origin: `http://${host}`,
        cookie: cookieHeader(csrfCookies),
        'x-csrf-token': csrfToken,
        'x-forwarded-for': `10.10.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`,
      },
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    const cookies = extractCookies(res.headers['set-cookie']);
    const csrf = cookies.get('cf_csrf') ?? csrfToken;
    const me = await testInject(app, {
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieHeader(cookies) },
    });
    const userId = (me.json() as { user: { id: string } }).user.id;
    return { userId, cookies, csrf };
  }

  beforeAll(async () => {
    prefix = 'ops';
    adminDb = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    const { hashPassword } = await import('../../src/security/password.js');
    const pw = 'TestPass!2026';
    const pwHash = await hashPassword(pw);

    // Pick a seeded active doctor
    const docRes = await adminDb.query<{
      user_id: string;
      email: string;
      specialization_id: string;
      general_chat_fee_idr: string;
      appointment_fee_idr: string;
      show_online_indicator: boolean;
      availability_status: string;
      last_online_alert_at: string | null;
    }>(
      `SELECT dp.user_id, u.email, dp.specialization_id,
              dp.general_chat_fee_idr::text, dp.appointment_fee_idr::text,
              dp.show_online_indicator, dp.availability_status, dp.last_online_alert_at::text
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE u.status = 'ACTIVE' AND u.role = 'DOCTOR'
       ORDER BY dp.str_number ASC
       LIMIT 1`,
    );
    const doc = docRes.rows[0]!;
    doctorId = doc.user_id;
    specialtyId = doc.specialization_id;
    baseGeneralFee = BigInt(doc.general_chat_fee_idr);
    baseApptFee = BigInt(doc.appointment_fee_idr);
    origShowOnline = doc.show_online_indicator;
    origAvailability = doc.availability_status;
    origLastAlertAt = doc.last_online_alert_at;

    // Reset doctor password temporarily? No â€” create clean test users for patient, third party, admin manager, basic admin
    // For doctor login, reuse existing doctor via temp session row directly in user_sessions (so we never mutate seeded passwords!)
    const createTempUser = async (role: 'CUSTOMER' | 'BASIC_ADMIN' | 'ADMIN_MANAGER') => {
      const email = `rc16-${role.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@example.test`;
      const ins = await adminDb.query<{ id: string }>(
        `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
         VALUES ($1, $2, $3, $4::user_role_enum, 'ACTIVE', $5, now())
         RETURNING id`,
        [email, `Test ${role}`, `0812${String(Math.floor(10000000 + Math.random() * 89999999))}`, role, pwHash],
      );
      createdUserIds.push(ins.rows[0]!.id);
      return loginAs(email, pw, role === 'CUSTOMER' ? 'shop.localhost' : 'ops.localhost');
    };

    const { hashSessionToken } = await import('../../src/modules/auth-identity/helpers.js');
    const createSessionForExistingUser = async (userId: string) => {
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashSessionToken(rawToken);
      const csrf = crypto.randomBytes(24).toString('base64url');
      await adminDb.query(
        `INSERT INTO user_sessions (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + INTERVAL '2 hours')`,
        [userId, tokenHash],
      );
      createdSessionTokenHashes.push(tokenHash);
      const cookies = new Map<string, string>([
        ['cf_doctor_session', rawToken],
        ['cf_csrf', csrf],
      ]);
      return { userId, cookies, csrf };
    };

    [patientSession, thirdPartySession, adminSession, basicAdminSession] = await Promise.all([
      createTempUser('CUSTOMER'),
      createTempUser('CUSTOMER'),
      createTempUser('ADMIN_MANAGER'),
      createTempUser('BASIC_ADMIN'),
    ]);
    doctorSession = await createSessionForExistingUser(doctorId);

    // Ensure doctor starts clean ONLINE with show_online_indicator=true and no cooldown
    await adminDb.query(
      `UPDATE doctor_profiles
       SET availability_status = 'ONLINE', show_online_indicator = true, last_online_alert_at = NULL
       WHERE user_id = $1`,
      [doctorId],
    );
    await adminDb.query(
      `DELETE FROM consultation_sessions WHERE doctor_id = $1 AND status IN ('WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP')`,
      [doctorId],
    );
  });

  afterAll(async () => {
    // Cleanup created records safely
    await adminDb.query(`DELETE FROM doctor_consultation_discounts WHERE doctor_id = $1`, [doctorId]);
    await adminDb.query(`DELETE FROM specialty_consultation_discounts WHERE specialty_id = $1`, [specialtyId]);
    if (createdExpIds.length > 0) {
      await adminDb.query(`DELETE FROM doctor_experiences WHERE id = ANY($1::uuid[])`, [createdExpIds]);
    }
    if (createdSessionIds.length > 0) {
      await adminDb.query(`DELETE FROM consultation_messages WHERE session_id = ANY($1::uuid[])`, [createdSessionIds]);
      await adminDb.query(`DELETE FROM payment_transactions WHERE target_type = 'LIVE_CHAT' AND target_id = ANY($1::uuid[])`, [createdSessionIds]);
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [createdSessionIds]);
    }
    if (createdApptIds.length > 0) {
      await adminDb.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
    }
    await adminDb.query(
      `DELETE FROM doctor_online_follows WHERE user_id = ANY($1::uuid[])`,
      [createdUserIds],
    );
    await adminDb.query(
      `DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`,
      [createdUserIds],
    );
    await adminDb.query(
      `UPDATE doctor_profiles
       SET show_online_indicator = $2,
           availability_status = $3::doc_avail_enum,
           last_online_alert_at = $4::timestamptz
       WHERE user_id = $1`,
      [doctorId, origShowOnline, origAvailability, origLastAlertAt],
    );
    if (createdSessionTokenHashes.length > 0) {
      await adminDb.query(
        `DELETE FROM user_sessions WHERE token_hash = ANY($1::text[])`,
        [createdSessionTokenHashes],
      );
    }
    if (createdUserIds.length > 0) {
      await adminDb.query(`DELETE FROM idempotency_keys WHERE actor_id = ANY($1::text[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      // Deactivate temp users (immutable live_chat_audit rows intentionally retain actor_id FK)
      await adminDb.query(`UPDATE users SET status = 'DEACTIVATED' WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
    await app.close();
    await adminDb.end();
  });

  it('enforces visitor privacy on GET /api/public/doctors and rejects minFeeIdr > maxFeeIdr with 422', async () => {
    const visitorRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/doctors?onlineNow=true',
    });
    expect(visitorRes.statusCode).toBe(200);
    const visitorBody = visitorRes.json() as {
      viewerAuthenticated: boolean;
      items: Array<{
        id: string;
        availabilityStatus: string | null;
        activeChatCount: number | null;
        onlineBadgeVisible: boolean;
        notifyEnabled: boolean;
      }>;
    };
    expect(visitorBody.viewerAuthenticated).toBe(false);
    expect(visitorBody.items.length).toBeGreaterThan(0);
    for (const item of visitorBody.items) {
      expect(item.availabilityStatus).toBeNull();
      expect(item.activeChatCount).toBeNull();
      expect(item.onlineBadgeVisible).toBe(false);
      expect(item.notifyEnabled).toBe(false);
    }

    const badBounds = await testInject(app, {
      method: 'GET',
      url: '/api/public/doctors?minFeeIdr=200000&maxFeeIdr=50000',
    });
    expect(badBounds.statusCode).toBe(422);
  });

  it('enforces doctor show_online_indicator=false: hides badge/Notify, blocks follow-online, suppresses fan-out, yet still allows initiating Live Consultation', async () => {
    // 1. Authenticated patient follows doctor while visible
    const followOk = await testInject(app, {
      method: 'POST',
      url: `/api/doctors/${doctorId}/follow-online`,
      headers: {
        cookie: cookieHeader(patientSession.cookies),
        'x-csrf-token': patientSession.csrf,
      },
    });
    expect(followOk.statusCode).toBe(200);

    const beforeNotifs = await adminDb.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM notifications WHERE user_id = $1 AND category = 'Doctor Online'`,
      [patientSession.userId],
    );
    createdNotificationBeforeCount = Number(beforeNotifs.rows[0]?.cnt ?? 0);

    // 2. Doctor turns OFF online visibility via PATCH /api/doctor/workspace/online-visibility
    const hideRes = await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/workspace/online-visibility',
      headers: {
        cookie: cookieHeader(doctorSession.cookies),
        'x-csrf-token': doctorSession.csrf,
      },
      payload: { showOnlineIndicator: false },
    });
    expect(hideRes.statusCode).toBe(200);
    expect((hideRes.json() as { showOnlineIndicator: boolean }).showOnlineIndicator).toBe(false);

    // Verify audit_logs entry written
    const auditRow = await adminDb.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM audit_logs WHERE actor_id = $1 AND action = 'DOCTOR_ONLINE_VISIBILITY_UPDATED'`,
      [doctorId],
    );
    expect(Number(auditRow.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(1);

    // 3. Authenticated patient view hides badge & notifyEnabled=false
    const patDocRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${doctorId}`,
      headers: { cookie: cookieHeader(patientSession.cookies) },
    });
    expect(patDocRes.statusCode).toBe(200);
    const patDoc = patDocRes.json() as {
      availabilityStatus: string | null;
      onlineBadgeVisible: boolean;
      notifyEnabled: boolean;
    };
    expect(patDoc.availabilityStatus).toBeNull();
    expect(patDoc.onlineBadgeVisible).toBe(false);
    expect(patDoc.notifyEnabled).toBe(false);

    // 4. New follow-online subscription rejected with 409
    const followBlocked = await testInject(app, {
      method: 'POST',
      url: `/api/doctors/${doctorId}/follow-online`,
      headers: {
        cookie: cookieHeader(thirdPartySession.cookies),
        'x-csrf-token': thirdPartySession.csrf,
      },
    });
    expect(followBlocked.statusCode).toBe(409);

    // 5. Doctor goes OFFLINE -> ONLINE: fan-out suppressed while show_online_indicator=false
    await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/availability',
      headers: {
        cookie: cookieHeader(doctorSession.cookies),
        'x-csrf-token': doctorSession.csrf,
      },
      payload: { availabilityStatus: 'OFFLINE' },
    });
    const backOnline = await testInject(app, {
      method: 'PATCH',
      url: '/api/doctor/availability',
      headers: {
        cookie: cookieHeader(doctorSession.cookies),
        'x-csrf-token': doctorSession.csrf,
      },
      payload: { availabilityStatus: 'ONLINE' },
    });
    expect(backOnline.statusCode).toBe(200);
    const backOnlineBody = backOnline.json() as {
      notificationsSent: number;
      alertSuppressedByPrivacy: boolean;
    };
    expect(backOnlineBody.notificationsSent).toBe(0);
    expect(backOnlineBody.alertSuppressedByPrivacy).toBe(true);

    const afterNotifs = await adminDb.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM notifications WHERE user_id = $1 AND category = 'Doctor Online'`,
      [patientSession.userId],
    );
    expect(Number(afterNotifs.rows[0]?.cnt ?? 0)).toBe(createdNotificationBeforeCount);

    // 6. CRITICAL Item #19 decision: authenticated patient can STILL start a Live Consultation while badge is hidden!
    const initRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(patientSession.cookies),
        'x-csrf-token': patientSession.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
      },
    });
    expect(initRes.statusCode).toBe(201);
    const initId = (initRes.json() as { session: { id: string } }).session.id;
    createdSessionIds.push(initId);
  });

  it('enforces stealth 404 on wrong prefix, RBAC, Admin Work Experience CRUD, and endYear >= startYear validation', async () => {
    const wrongPrefix = await testInject(app, {
      method: 'GET',
      url: '/api/wrong-prefix-check/discounts',
      headers: { cookie: cookieHeader(adminSession.cookies) },
    });
    expect(wrongPrefix.statusCode).toBe(404);

    // Basic admin denied on Manager/Dev endpoints
    const basicDenied = await testInject(app, {
      method: 'GET',
      url: `/api/${prefix}/discounts`,
      headers: { cookie: cookieHeader(basicAdminSession.cookies) },
    });
    expect(basicDenied.statusCode).toBe(403);

    // Invalid year range rejected with 422
    const badExp = await testInject(app, {
      method: 'POST',
      url: `/api/${prefix}/staff/${doctorId}/experiences`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
      payload: {
        institution: 'RS Test',
        roleTitle: 'Resident',
        startYear: 2024,
        endYear: 2020,
      },
    });
    expect(badExp.statusCode).toBe(422);

    // Valid CRUD lifecycle
    const createExp = await testInject(app, {
      method: 'POST',
      url: `/api/${prefix}/staff/${doctorId}/experiences`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
      payload: {
        institution: 'RS Harapan Test',
        roleTitle: 'Attending Specialist',
        startYear: 2020,
        endYear: null,
        sortOrder: 99,
      },
    });
    expect(createExp.statusCode).toBe(201);
    const expId = (createExp.json() as { experience: { id: string } }).experience.id;
    createdExpIds.push(expId);

    const detailRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${doctorId}`,
    });
    const detail = detailRes.json() as { experiences: Array<{ id: string; institution: string }> };
    expect(detail.experiences.some((e) => e.id === expId && e.institution === 'RS Harapan Test')).toBe(true);

    const delExp = await testInject(app, {
      method: 'DELETE',
      url: `/api/${prefix}/staff/${doctorId}/experiences/${expId}`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
    });
    expect(delExp.statusCode).toBe(200);
  });

  it('applies non-stackable consultation discount precedence and locks Paid Finality snapshots', async () => {
    // 1. Set Specialty default = 20% for LIVE_CONSULTATION and 10% for APPOINTMENT
    const specLive = await testInject(app, {
      method: 'PUT',
      url: `/api/${prefix}/discounts/specialty/${specialtyId}`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
      payload: { consultationType: 'LIVE_CONSULTATION', discountPercent: '20', isActive: true },
    });
    expect(specLive.statusCode).toBe(200);

    const specAppt = await testInject(app, {
      method: 'PUT',
      url: `/api/${prefix}/discounts/specialty/${specialtyId}`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
      payload: { consultationType: 'APPOINTMENT', discountPercent: '10', isActive: true },
    });
    expect(specAppt.statusCode).toBe(200);

    // Bounds check: 95% rejected with 422
    const badPct = await testInject(app, {
      method: 'PUT',
      url: `/api/${prefix}/discounts/doctor/${doctorId}`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
      payload: { consultationType: 'LIVE_CONSULTATION', discountPercent: 95, isActive: true },
    });
    expect(badPct.statusCode).toBe(422);

    // 2. Set Doctor override = 35% for LIVE_CONSULTATION (MUST replace 20%, NEVER stack!)
    const docLive = await testInject(app, {
      method: 'PUT',
      url: `/api/${prefix}/discounts/doctor/${doctorId}`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
      payload: { consultationType: 'LIVE_CONSULTATION', discountPercent: 35, isActive: true },
    });
    expect(docLive.statusCode).toBe(200);

    // Verify tampered discount submitted by client is rejected 422
    const tamperRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(patientSession.cookies),
        'x-csrf-token': patientSession.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
        discountPercent: 90,
      },
    });
    expect(tamperRes.statusCode).toBe(422);

    // 3. Create live consultation session -> snapshots 35% DOCTOR_OVERRIDE
    const initRes = await testInject(app, {
      method: 'POST',
      url: '/api/chats/initiate',
      headers: {
        cookie: cookieHeader(patientSession.cookies),
        'x-csrf-token': patientSession.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId,
        consultationType: 'GENERAL_SPECIALIST',
        paymentMethod: 'QRIS',
      },
    });
    expect(initRes.statusCode).toBe(201);
    const createdSess = (
      initRes.json() as {
        session: {
          id: string;
          feeIdr: string;
          originalFeeIdr: string;
          discountPercent: number;
          finalFeeIdr: string;
          discountSource: string;
        };
      }
    ).session;
    createdSessionIds.push(createdSess.id);

    const expectedFinal = ((baseGeneralFee * 65n + 50n) / 100n).toString();
    expect(createdSess.originalFeeIdr).toBe(baseGeneralFee.toString());
    expect(createdSess.discountPercent).toBe(35);
    expect(createdSess.finalFeeIdr).toBe(expectedFinal);
    expect(createdSess.feeIdr).toBe(expectedFinal);
    expect(createdSess.discountSource).toBe('DOCTOR_OVERRIDE');

    // 4. Create appointment -> snapshots 10% SPECIALTY_DEFAULT
    const slotDate = addDaysWibIso(5);
    const slotStartIso = `${slotDate}T09:00:00+07:00`;
    const apptRes = await testInject(app, {
      method: 'POST',
      url: '/api/appointments',
      headers: {
        cookie: cookieHeader(patientSession.cookies),
        'x-csrf-token': patientSession.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        doctorId,
        slotStartAt: slotStartIso,
        visitReason: 'Routine specialist checkup for discount snapshot verification.',
      },
    });
    expect(apptRes.statusCode).toBe(201);
    const createdAppt = (
      apptRes.json() as {
        appointment: {
          id: string;
          originalFeeIdr: string;
          discountPercent: number;
          finalFeeIdr: string;
          discountSource: string;
        };
      }
    ).appointment;
    createdApptIds.push(createdAppt.id);

    const expectedApptFinal = ((baseApptFee * 90n + 50n) / 100n).toString();
    expect(createdAppt.discountPercent).toBe(10);
    expect(createdAppt.discountSource).toBe('SPECIALTY_DEFAULT');
    expect(createdAppt.finalFeeIdr).toBe(expectedApptFinal);

    // 5. PAID FINALITY: Admin deletes/changes discounts AFTER creation -> existing snapshots MUST NOT mutate!
    await testInject(app, {
      method: 'DELETE',
      url: `/api/${prefix}/discounts/doctor/${doctorId}/LIVE_CONSULTATION`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
    });
    await testInject(app, {
      method: 'PUT',
      url: `/api/${prefix}/discounts/specialty/${specialtyId}`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
      payload: { consultationType: 'APPOINTMENT', discountPercent: 50, isActive: true },
    });

    const sessAfter = await testInject(app, {
      method: 'GET',
      url: `/api/chats/${createdSess.id}`,
      headers: { cookie: cookieHeader(patientSession.cookies) },
    });
    expect(sessAfter.statusCode).toBe(200);
    const sessSnapshot = sessAfter.json() as {
      discountPercent: number;
      finalFeeIdr: string;
      discountSource: string;
    };
    expect(sessSnapshot.discountPercent).toBe(35);
    expect(sessSnapshot.finalFeeIdr).toBe(expectedFinal);
    expect(sessSnapshot.discountSource).toBe('DOCTOR_OVERRIDE');

    const apptAfter = await testInject(app, {
      method: 'GET',
      url: `/api/account/appointments/${createdAppt.id}`,
      headers: { cookie: cookieHeader(patientSession.cookies) },
    });
    expect(apptAfter.statusCode).toBe(200);
    const apptSnapshot = apptAfter.json() as {
      discountPercent: number;
      finalFeeIdr: string;
      discountSource: string;
    };
    expect(apptSnapshot.discountPercent).toBe(10);
    expect(apptSnapshot.finalFeeIdr).toBe(expectedApptFinal);
    expect(apptSnapshot.discountSource).toBe('SPECIALTY_DEFAULT');
  });

  it('enforces mandatory non-disableable read receipts & Clinical Ops Privacy Wall on chat messages', async () => {
    // Seed an ACTIVE session directly between patient and doctor
    const sessIns = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (
         patient_id, doctor_id, consultation_type, fee_idr, original_fee_idr, discount_percent, final_fee_idr, discount_source,
         status, started_at, consult_end_at
       ) VALUES ($1, $2, 'GENERAL', $3::bigint, $3::bigint, 0, $3::bigint, 'NONE', 'ACTIVE', now(), now() + INTERVAL '15 minutes')
       RETURNING id`,
      [patientSession.userId, doctorId, baseGeneralFee.toString()],
    );
    const sessionId = sessIns.rows[0]!.id;
    createdSessionIds.push(sessionId);

    // Patient sends a message
    const patMsgRes = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${sessionId}/messages`,
      headers: {
        cookie: cookieHeader(patientSession.cookies),
        'x-csrf-token': patientSession.csrf,
      },
      payload: {
        clientMessageId: crypto.randomUUID(),
        body: 'Hello doctor, checking read receipt.',
      },
    });
    expect(patMsgRes.statusCode).toBe(201);
    const patMsgId = (patMsgRes.json() as { id: string; readAt: string | null }).id;
    expect((patMsgRes.json() as { readAt: string | null }).readAt).toBeNull();

    // Third party and Admin Manager BOTH get uniform 404 (Clinical Ops Privacy Wall!)
    const thirdRead = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${sessionId}/messages/read`,
      headers: {
        cookie: cookieHeader(thirdPartySession.cookies),
        'x-csrf-token': thirdPartySession.csrf,
      },
    });
    expect(thirdRead.statusCode).toBe(404);

    const adminRead = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${sessionId}/messages/read`,
      headers: {
        cookie: cookieHeader(adminSession.cookies),
        'x-csrf-token': adminSession.csrf,
      },
    });
    expect(adminRead.statusCode).toBe(404);

    // Patient calling read does NOT mark their own message read
    const selfRead = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${sessionId}/messages/read`,
      headers: {
        cookie: cookieHeader(patientSession.cookies),
        'x-csrf-token': patientSession.csrf,
      },
    });
    expect(selfRead.statusCode).toBe(200);
    expect((selfRead.json() as { updatedCount: number }).updatedCount).toBe(0);

    // Doctor calling read marks peer message read even if hypothetical disable flag is passed!
    const docRead = await testInject(app, {
      method: 'POST',
      url: `/api/chats/${sessionId}/messages/read?disableReadReceipts=true`,
      headers: {
        cookie: cookieHeader(doctorSession.cookies),
        'x-csrf-token': doctorSession.csrf,
      },
      payload: { disableReadReceipts: true },
    });
    expect(docRead.statusCode).toBe(200);
    const docReadBody = docRead.json() as {
      updatedCount: number;
      messageIds: string[];
      readAt: string | null;
    };
    expect(docReadBody.updatedCount).toBe(1);
    expect(docReadBody.messageIds).toEqual([patMsgId]);
    expect(docReadBody.readAt).toBeTruthy();

    // Patient fetching message history receives readAt timestamp
    const histRes = await testInject(app, {
      method: 'GET',
      url: `/api/chats/${sessionId}/messages`,
      headers: { cookie: cookieHeader(patientSession.cookies) },
    });
    expect(histRes.statusCode).toBe(200);
    const msgs = (histRes.json() as { items: Array<{ id: string; readAt: string | null }> }).items;
    expect(msgs.find((m) => m.id === patMsgId)?.readAt).toBeTruthy();
  });
});
