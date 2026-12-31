import dotenv from 'dotenv';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encryptAead } from '../../src/security/crypto.js';
import { buildChatMessageAad } from '../../src/modules/live-chat/helpers.js';
import {
  buildFaceArtifactAad,
  buildNikBindingAad,
  computeNikBindingHmac,
} from '../../src/modules/prescriptions-kyc/helpers.js';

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

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TINY_WEBP = Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  'base64',
);
const VALID_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
  'latin1',
);
const JS_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>\nendobj\n%%EOF\n',
  'latin1',
);
const LAUNCH_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Action /S /Launch /F (cmd.exe) >>\nendobj\n%%EOF\n',
  'latin1',
);

function buildMultipartSingleFile(fieldName: string, filename: string, contentType: string, buf: Buffer) {
  const boundary = `----cfTestBoundary${crypto.randomBytes(6).toString('hex')}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat([head, buf, tail]),
  };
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
  const rawSetCookie = loginRes.headers['set-cookie'];
  mergeCookies(cookies, rawSetCookie);
  return {
    cookies,
    csrf: cookies.get('cf_csrf') ?? '',
    userId: (loginRes.json() as { user: { id: string } }).user.id,
    setCookie: Array.isArray(rawSetCookie) ? rawSetCookie : rawSetCookie ? [rawSetCookie] : [],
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

describe('Wave 1.11 Governance Integration (5xx Sanitizer, Staff & PDF STR/SIP, 5A PII, DEVELOPER Inline Audit)', () => {
  let app: FastifyInstance;
  let db: pg.Client;
  let appDb: pg.Client;
  let adminPrefix: string;

  let customer: Awaited<ReturnType<typeof loginUser>>;
  let doctor: Awaited<ReturnType<typeof loginUser>>;
  let basicAdmin: Awaited<ReturnType<typeof loginUser>>;
  let manager: Awaited<ReturnType<typeof loginUser>>;
  let developer: Awaited<ReturnType<typeof loginUser>>;

  const runTag = crypto.randomBytes(3).toString('hex');
  const testNik = '3174011234567890';
  const createdUserIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdApptIds: string[] = [];
  const createdPiiReqIds: string[] = [];
  const createdEmails: string[] = [];
  const createdMediaFiles: string[] = [];
  let specializationId = '';
  let kycUserId = '';
  let chatSessionId = '';
  let chatMessageId = '';
  let chatSymptomFilename = '';
  const seededChatMessageText = `Encrypted symptom note ${runTag}`;
  let seededBindingExisted = false;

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

    // Register a test route strictly in test instance to verify global 5xx SQL sanitization
    app.get('/__test_5xx_sql_leak', async () => {
      const err = new Error('relation "secret_internal_table" does not exist; bind message supplies 1 parameters');
      (err as { severity?: string; code?: string }).severity = 'ERROR';
      (err as { code?: string }).code = '42P01';
      throw err;
    });

    await app.ready();
    adminPrefix = '/api/ops';

    customer = await loginUser(app, 'siti.rahma@clinicfourteens.local', 'shop.localhost');
    doctor = await loginUser(app, 'dr.andi@clinicfourteens.local', 'doctor.localhost');
    basicAdmin = await loginUser(app, 'admin@clinicfourteens.local', 'ops.localhost');
    manager = await loginUser(app, 'manager@clinicfourteens.local', 'ops.localhost');
    developer = await loginUser(app, 'dev@clinicfourteens.local', 'ops.localhost');

    // Confirm DEVELOPER session cookie is host-only cf_ops_session with HttpOnly + SameSite=Lax
    const devSessionCookie = developer.setCookie.find((c) => c.startsWith('cf_ops_session=')) ?? '';
    expect(devSessionCookie.toLowerCase()).toContain('samesite=lax');
    expect(devSessionCookie.toLowerCase()).toContain('httponly');
    expect(devSessionCookie.toLowerCase()).not.toContain('domain=');

    const specRes = await db.query<{ id: string }>(
      `SELECT id FROM doctor_specializations WHERE is_active = true ORDER BY name ASC LIMIT 1`,
    );
    specializationId = specRes.rows[0]!.id;

    // Seed a KYC identity binding on customer if not already present
    kycUserId = customer.userId;
    const existingBind = await db.query<{ user_id: string }>(
      `SELECT user_id FROM user_identity_bindings WHERE user_id = $1`,
      [kycUserId],
    );
    seededBindingExisted = Boolean(existingBind.rows[0]);
    if (!seededBindingExisted) {
      const nikEnv = encryptAead(testNik, process.env.AEAD_MASTER_KEY_V1!, buildNikBindingAad(kycUserId), 'v1');
      const faceEnv = encryptAead(
        TINY_WEBP.toString('base64'),
        process.env.AEAD_MASTER_KEY_V1!,
        buildFaceArtifactAad(kycUserId),
        'v1',
      );
      const nikHmac = computeNikBindingHmac(testNik, process.env.HMAC_PEPPER_KEY!);
      await db.query(
        `INSERT INTO user_identity_bindings (
           user_id, nik_hmac, nik_ciphertext, face_payload_ciphertext, key_version, bound_at, face_retention_until
         ) VALUES ($1, $2, $3, $4, 'v1', now(), now() + INTERVAL '1 year')`,
        [kycUserId, nikHmac, nikEnv.ciphertext, faceEnv.ciphertext],
      );
    }

    // Seed a live chat session with an AEAD-encrypted message + private symptom .webp attachment
    const mediaDir = process.env.MEDIA_LOCAL_DIR ?? path.resolve(process.cwd(), '../media-storage');
    chatSymptomFilename = `${crypto.randomUUID()}.webp`;
    const symptomPath = path.join(mediaDir, 'symptoms', chatSymptomFilename);
    await fs.mkdir(path.dirname(symptomPath), { recursive: true });
    await fs.writeFile(symptomPath, TINY_WEBP);
    createdMediaFiles.push(symptomPath);

    chatSessionId = crypto.randomUUID();
    chatMessageId = crypto.randomUUID();
    createdSessionIds.push(chatSessionId);
    await db.query(
      `INSERT INTO consultation_sessions (id, patient_id, doctor_id, consultation_type, fee_idr, status, started_at)
       VALUES ($1, $2, $3, 'GENERAL', 120000, 'ACTIVE', now())`,
      [chatSessionId, customer.userId, doctor.userId],
    );
    const bodyEnv = encryptAead(
      seededChatMessageText,
      process.env.AEAD_MASTER_KEY_V1!,
      buildChatMessageAad(chatSessionId, chatMessageId, customer.userId),
      'v1',
    );
    await db.query(
      `INSERT INTO consultation_messages (id, session_id, sender_id, client_message_id, body_ciphertext, symptom_webp_key, key_version)
       VALUES ($1, $2, $3, $4, $5, $6, 'v1')`,
      [chatMessageId, chatSessionId, customer.userId, crypto.randomUUID(), bodyEnv.ciphertext, `symptoms/${chatSymptomFilename}`],
    );
  });

  afterAll(async () => {
    try {
      for (const reqId of createdPiiReqIds) {
        await db.query(`DELETE FROM pii_requests WHERE id = $1`, [reqId]);
      }
      if (createdSessionIds.length > 0) {
        await db.query(`DELETE FROM developer_access_logs WHERE target_id = ANY($1::uuid[])`, [
          createdSessionIds,
        ]);
        await db.query(`DELETE FROM consultation_messages WHERE session_id = ANY($1::uuid[])`, [
          createdSessionIds,
        ]);
        await db.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
          createdSessionIds,
        ]);
      }
      if (createdApptIds.length > 0) {
        await db.query(`DELETE FROM notifications WHERE target_url LIKE '/account/appointments/%'`);
        await db.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
      }
      if (!seededBindingExisted && kycUserId) {
        await db.query(`DELETE FROM developer_access_logs WHERE target_id = $1`, [kycUserId]);
        await db.query(`DELETE FROM pii_requests WHERE target_user_id = $1`, [kycUserId]);
        await db.query(`DELETE FROM user_identity_bindings WHERE user_id = $1`, [kycUserId]);
      }
      if (createdUserIds.length > 0) {
        await db.query(`DELETE FROM developer_access_logs WHERE developer_user_id = ANY($1::uuid[])`, [
          createdUserIds,
        ]);
        await db.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
        await db.query(`DELETE FROM email_otps WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
        await db.query(`DELETE FROM doctor_profiles WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
        await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
      }
      if (createdEmails.length > 0) {
        await db.query(`DELETE FROM email_outbox WHERE to_email = ANY($1::text[])`, [createdEmails]);
      }
      await db.query(
        `DELETE FROM notifications WHERE category IN ('Staff & SIP','PII & Audit','System') AND created_at >= now() - INTERVAL '10 minutes'`,
      );
      for (const filePath of createdMediaFiles) {
        await fs.unlink(filePath).catch(() => undefined);
      }
    } finally {
      await app?.close();
      await appDb?.end();
      await db?.end();
    }
  });

  it('sanitizes unexpected 5xx database errors globally without leaking SQL or relation names', async () => {
    const res = await testInject(app, { method: 'GET', url: '/__test_5xx_sql_leak' });
    expect(res.statusCode).toBe(500);
    const body = res.json() as { error: string; message: string; requestId?: string };
    expect(body.error).toBe('INTERNAL_ERROR');
    expect(body.message).toBe('An unexpected server error occurred. Please try again.');
    expect(res.body).not.toMatch(/secret_internal_table|bind message|42P01|stack/i);
  });

  it('enforces uniform 404 stealth parity and BASIC_ADMIN 403 across staff and PII routes', async () => {
    for (const url of [`${adminPrefix}/staff`, `${adminPrefix}/pii-requests`]) {
      const guestRes = await testInject(app, { method: 'GET', url });
      expect(guestRes.statusCode).toBe(404);
      const custRes = await testInject(app, {
        method: 'GET',
        url,
        headers: { cookie: cookieHeader(customer.cookies) },
      });
      expect(custRes.statusCode).toBe(404);
      const docRes = await testInject(app, {
        method: 'GET',
        url,
        headers: { cookie: cookieHeader(doctor.cookies) },
      });
      expect(docRes.statusCode).toBe(404);
      const basicRes = await testInject(app, {
        method: 'GET',
        url,
        headers: { cookie: cookieHeader(basicAdmin.cookies) },
      });
      expect(basicRes.statusCode).toBe(403);
    }
  });

  it('enforces staff role hierarchy, email OTP invite, FR-55 paid-session protection, .pdf-only STR/SIP, and <=90d SIP alerts', async () => {
    // ADMIN_MANAGER blocked from creating ADMIN_MANAGER or DEVELOPER
    for (const forbiddenRole of ['ADMIN_MANAGER', 'DEVELOPER']) {
      const forbidRes = await testInject(app, {
        method: 'POST',
        url: `${adminPrefix}/staff`,
        headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
        payload: {
          fullName: 'Blocked Attempt',
          email: `blocked-${forbiddenRole.toLowerCase()}-${runTag}@clinicfourteens.local`,
          phone: '081299990001',
          role: forbiddenRole,
        },
      });
      expect(forbidRes.statusCode).toBe(403);
    }

    // ADMIN_MANAGER blocked from modifying DEVELOPER
    const editDevRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/staff/${developer.userId}`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: { status: 'SUSPENDED' },
    });
    expect(editDevRes.statusCode).toBe(403);

    // ADMIN_MANAGER provisions BASIC_ADMIN -> OTP queued in email_outbox
    const basicEmail = `staff-basic-${runTag}@clinicfourteens.local`;
    createdEmails.push(basicEmail);
    const basicCreateRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        fullName: 'Provisioned Basic Admin',
        email: basicEmail,
        phone: '081299990002',
        role: 'BASIC_ADMIN',
      },
    });
    expect(basicCreateRes.statusCode).toBe(201);
    const createdBasicId = (basicCreateRes.json() as { staff: { id: string } }).staff.id;
    createdUserIds.push(createdBasicId);

    const outboxRes = await db.query<{ template: string; to_email: string }>(
      `SELECT template, to_email FROM email_outbox WHERE to_email = $1 LIMIT 1`,
      [basicEmail],
    );
    expect(outboxRes.rows[0]?.template).toBe('STAFF_INVITE_OTP');

    // DEVELOPER provisions ADMIN_MANAGER successfully
    const mgrEmail = `staff-mgr-${runTag}@clinicfourteens.local`;
    createdEmails.push(mgrEmail);
    const mgrCreateRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff`,
      headers: { cookie: cookieHeader(developer.cookies), 'x-csrf-token': developer.csrf },
      payload: {
        fullName: 'Provisioned Manager',
        email: mgrEmail,
        phone: '081299990003',
        role: 'ADMIN_MANAGER',
      },
    });
    expect(mgrCreateRes.statusCode).toBe(201);
    createdUserIds.push((mgrCreateRes.json() as { staff: { id: string } }).staff.id);

    // ADMIN_MANAGER provisions DOCTOR with SIP expiring within 30 days
    const docEmail = `staff-doc-${runTag}@clinicfourteens.local`;
    createdEmails.push(docEmail);
    const strNum = `3174010000${String(Math.floor(100000 + Math.random() * 899999))}`;
    const sipNum = `SIP-W111-${runTag.toUpperCase()}`;
    const docCreateRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        fullName: `Dr. Test ${runTag}`,
        email: docEmail,
        phone: '081299990004',
        role: 'DOCTOR',
        specializationId,
        generalChatFeeIdr: 120000,
        obatKerasChatFeeIdr: 75000,
        appointmentFeeIdr: 150000,
        strNumber: strNum,
        sipNumber: sipNum,
        sipExpiryDate: addDaysIso(30),
      },
    });
    expect(docCreateRes.statusCode).toBe(201);
    const createdDocId = (docCreateRes.json() as { staff: { id: string } }).staff.id;
    createdUserIds.push(createdDocId);

    // Deduplicated SIP <=90d alert fired for manager/dev and doctor
    const { sweepDoctorSipExpiryAlerts } = await import('../../src/jobs/expiry-sweeps.js');
    const sweep1 = await sweepDoctorSipExpiryAlerts();
    expect(sweep1.flaggedDoctors).toBeGreaterThanOrEqual(1);
    const sweep2 = await sweepDoctorSipExpiryAlerts();
    expect(sweep2.alertsInserted).toBe(0);

    // Reject renamed .png as .pdf (422)
    const fakePdf = buildMultipartSingleFile('file', 'sip.pdf', 'application/pdf', TINY_PNG);
    const badPngRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff/${createdDocId}/credentials/sip`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
        'content-type': fakePdf.contentType,
      },
      payload: fakePdf.payload,
    });
    expect(badPngRes.statusCode).toBe(422);

    // Reject PDF containing /JavaScript (422)
    const jsPdfPart = buildMultipartSingleFile('file', 'str.pdf', 'application/pdf', JS_PDF);
    const badJsRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff/${createdDocId}/credentials/str`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
        'content-type': jsPdfPart.contentType,
      },
      payload: jsPdfPart.payload,
    });
    expect(badJsRes.statusCode).toBe(422);

    // Reject PDF containing /Launch (422)
    const launchPdfPart = buildMultipartSingleFile('file', 'str.pdf', 'application/pdf', LAUNCH_PDF);
    const badLaunchRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff/${createdDocId}/credentials/str`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
        'content-type': launchPdfPart.contentType,
      },
      payload: launchPdfPart.payload,
    });
    expect(badLaunchRes.statusCode).toBe(422);

    // Accept valid %PDF- for both STR and SIP and verify Wave 1.1 PDF.js stream serves it
    const validStr = buildMultipartSingleFile('file', 'str.pdf', 'application/pdf', VALID_PDF);
    const strRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff/${createdDocId}/credentials/str`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
        'content-type': validStr.contentType,
      },
      payload: validStr.payload,
    });
    expect(strRes.statusCode).toBe(200);

    const validSip = buildMultipartSingleFile('file', 'sip.pdf', 'application/pdf', VALID_PDF);
    const sipRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/staff/${createdDocId}/credentials/sip`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
        'content-type': validSip.contentType,
      },
      payload: validSip.payload,
    });
    expect(sipRes.statusCode).toBe(200);

    const tokRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${createdDocId}/credentials/str/token`,
    });
    expect(tokRes.statusCode).toBe(200);
    const token = (tokRes.json() as { token: string }).token;
    const streamRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${createdDocId}/credentials/str/stream?token=${encodeURIComponent(token)}`,
    });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.headers['content-type']).toContain('application/pdf');
    expect(streamRes.headers['cache-control']).toContain('no-store');

    // Track uploaded keys for cleanup
    const keysRes = await db.query<{ str_pdf_media_key: string; sip_pdf_media_key: string }>(
      `SELECT str_pdf_media_key, sip_pdf_media_key FROM doctor_profiles WHERE user_id = $1`,
      [createdDocId],
    );
    const mediaDir = process.env.MEDIA_LOCAL_DIR ?? path.resolve(process.cwd(), '../media-storage');
    if (keysRes.rows[0]?.str_pdf_media_key) {
      createdMediaFiles.push(path.join(mediaDir, keysRes.rows[0].str_pdf_media_key));
    }
    if (keysRes.rows[0]?.sip_pdf_media_key) {
      createdMediaFiles.push(path.join(mediaDir, keysRes.rows[0].sip_pdf_media_key));
    }

    // FR-55: Suspending doctor cancels unpaid appointment and preserves paid appointment + chat
    const unpaidApptId = crypto.randomUUID();
    const paidApptId = crypto.randomUUID();
    const paidChatId = crypto.randomUUID();
    createdApptIds.push(unpaidApptId, paidApptId);
    createdSessionIds.push(paidChatId);

    const start1 = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const end1 = new Date(start1.getTime() + 30 * 60 * 1000);
    const start2 = new Date(start1.getTime() + 60 * 60 * 1000);
    const end2 = new Date(start2.getTime() + 30 * 60 * 1000);

    await db.query(
      `INSERT INTO appointments (id, appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at, visit_reason, fee_idr, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'Unpaid test visit', 150000, 'PENDING_DOCTOR_CONFIRM'),
              ($7, $8, $3, $4, $9, $10, 'Paid test visit', 150000, 'CONFIRMED_PAID')`,
      [
        unpaidApptId,
        `APT-U-${runTag}`,
        customer.userId,
        createdDocId,
        start1.toISOString(),
        end1.toISOString(),
        paidApptId,
        `APT-P-${runTag}`,
        start2.toISOString(),
        end2.toISOString(),
      ],
    );
    await db.query(
      `INSERT INTO consultation_sessions (id, patient_id, doctor_id, consultation_type, fee_idr, status)
       VALUES ($1, $2, $3, 'GENERAL', 120000, 'WAITING_DOCTOR')`,
      [paidChatId, customer.userId, createdDocId],
    );

    const suspendRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/staff/${createdDocId}`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: { status: 'SUSPENDED' },
    });
    expect(suspendRes.statusCode).toBe(200);
    const sum = (suspendRes.json() as { suspensionSummary: { cancelledUnpaidAppointments: number; preservedPaidAppointments: number; preservedPaidChats: number } }).suspensionSummary;
    expect(sum.cancelledUnpaidAppointments).toBe(1);
    expect(sum.preservedPaidAppointments).toBe(1);
    expect(sum.preservedPaidChats).toBe(1);

    const apptState = await db.query<{ id: string; status: string }>(
      `SELECT id, status FROM appointments WHERE id = ANY($1::uuid[])`,
      [[unpaidApptId, paidApptId]],
    );
    expect(apptState.rows.find((r) => r.id === unpaidApptId)?.status).toBe('CANCELLED_SYSTEM');
    expect(apptState.rows.find((r) => r.id === paidApptId)?.status).toBe('CONFIRMED_PAID');
  });

  it('enforces 5A 15-minute single-record PII session with hard 403 relock on close/expiry', async () => {
    const createRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/pii-requests`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        targetUserId: kycUserId,
        reasonCode: 'IDENTITY_MISMATCH_REVIEW',
        justificationNote: 'Verifying customer identity mismatch report #1024',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const reqId = (createRes.json() as { request: { id: string } }).request.id;
    createdPiiReqIds.push(reqId);

    const viewRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/pii-requests/${reqId}/view`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(viewRes.statusCode).toBe(200);
    expect(viewRes.headers['cache-control']).toContain('no-store');
    expect(viewRes.headers['referrer-policy']).toBe('no-referrer');
    const viewData = viewRes.json() as { record: { nik: string; faceImageUrl: string } };
    expect(viewData.record.nik).toBe(testNik);

    const faceRes = await testInject(app, {
      method: 'GET',
      url: viewData.record.faceImageUrl,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(faceRes.statusCode).toBe(200);
    expect(faceRes.headers['content-type']).toBe('image/webp');
    expect(faceRes.headers['cache-control']).toContain('no-store');

    // Close session -> hard 403 PII_SESSION_EXPIRED on both /view and /face
    const closeRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/pii-requests/${reqId}/close`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {},
    });
    expect(closeRes.statusCode).toBe(200);

    const relockedView = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/pii-requests/${reqId}/view`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(relockedView.statusCode).toBe(403);
    expect((relockedView.json() as { error: string }).error).toBe('PII_SESSION_EXPIRED');

    const relockedFace = await testInject(app, {
      method: 'GET',
      url: viewData.record.faceImageUrl,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(relockedFace.statusCode).toBe(403);

    // Backdated expiry without close also enforces hard 403
    const createRes2 = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/pii-requests`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        targetUserId: kycUserId,
        reasonCode: 'COMPLIANCE_AUDIT',
        justificationNote: 'Scheduled single-record compliance verification test',
      },
    });
    expect(createRes2.statusCode).toBe(201);
    const reqId2 = (createRes2.json() as { request: { id: string } }).request.id;
    createdPiiReqIds.push(reqId2);

    await db.query(
      `UPDATE pii_requests SET expires_at = now() - INTERVAL '1 minute' WHERE id = $1`,
      [reqId2],
    );
    const expiredRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/pii-requests/${reqId2}/view`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(expiredRes.statusCode).toBe(403);
    expect((expiredRes.json() as { error: string }).error).toBe('PII_SESSION_EXPIRED');
  });

  it('enforces DEVELOPER step-up, fail-closed immutable developer_access_logs, and keeps clinical-ops/chats metadata-only', async () => {
    // BASIC_ADMIN and ADMIN_MANAGER blocked from developer routes
    for (const actor of [basicAdmin, manager]) {
      const su = await testInject(app, {
        method: 'POST',
        url: `${adminPrefix}/developer/step-up`,
        headers: { cookie: cookieHeader(actor.cookies), 'x-csrf-token': actor.csrf },
        payload: { method: 'OTP', code: '123456' },
      });
      expect(su.statusCode).toBe(403);
      const ins = await testInject(app, {
        method: 'POST',
        url: `${adminPrefix}/developer/inspect`,
        headers: { cookie: cookieHeader(actor.cookies), 'x-csrf-token': actor.csrf },
        payload: {
          targetType: 'LIVE_CHAT_SESSION',
          targetId: chatSessionId,
          reasonCode: 'SYSTEM_DEBUG',
          reasonNote: 'Unauthorized inspect probe',
        },
      });
      expect(ins.statusCode).toBe(403);
    }

    // Ensure clinical-ops/chats remains strictly metadata-only for BASIC_ADMIN and ADMIN_MANAGER
    for (const actor of [basicAdmin, manager]) {
      const metaRes = await testInject(app, {
        method: 'GET',
        url: `${adminPrefix}/clinical-ops/chats`,
        headers: { cookie: cookieHeader(actor.cookies) },
      });
      expect(metaRes.statusCode).toBe(200);
      expect(metaRes.body).not.toContain(seededChatMessageText);
      expect(metaRes.body).not.toContain(chatSymptomFilename);
    }

    // Ensure DEVELOPER session starts with step_up_verified_at NULL -> 403 STEP_UP_REQUIRED
    await db.query(`UPDATE user_sessions SET step_up_verified_at = NULL WHERE user_id = $1`, [
      developer.userId,
    ]);
    const noStepUpRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/developer/inspect`,
      headers: { cookie: cookieHeader(developer.cookies), 'x-csrf-token': developer.csrf },
      payload: {
        targetType: 'LIVE_CHAT_SESSION',
        targetId: chatSessionId,
        reasonCode: 'SAFETY_INVESTIGATION',
        reasonNote: 'Attempt without completing step-up verification',
      },
    });
    expect(noStepUpRes.statusCode).toBe(403);
    expect((noStepUpRes.json() as { error: string }).error).toBe('STEP_UP_REQUIRED');

    // Request OTP -> fetch from Mailpit (or email_outbox fallback if Mailpit offline)
    const otpReqRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/developer/step-up/request-otp`,
      headers: { cookie: cookieHeader(developer.cookies), 'x-csrf-token': developer.csrf },
      payload: {},
    });
    expect(otpReqRes.statusCode).toBe(200);

    const outboxOtpRes = await db.query<{ payload: { code: string } }>(
      `SELECT payload FROM email_outbox
       WHERE to_email = 'dev@clinicfourteens.local' AND template = 'DEVELOPER_STEP_UP_OTP'
       ORDER BY created_at DESC LIMIT 1`,
    );
    const otpCode = outboxOtpRes.rows[0]!.payload.code;
    expect(otpCode).toMatch(/^\d{6}$/);

    const verifyStepUpRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/developer/step-up`,
      headers: { cookie: cookieHeader(developer.cookies), 'x-csrf-token': developer.csrf },
      payload: { method: 'OTP', code: otpCode },
    });
    expect(verifyStepUpRes.statusCode).toBe(200);
    expect((verifyStepUpRes.json() as { stepUpActive: boolean }).stepUpActive).toBe(true);

    // Inspect LIVE_CHAT_SESSION with inline reason -> decrypts text + symptom stream + writes developer_access_logs
    const inspectRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/developer/inspect`,
      headers: { cookie: cookieHeader(developer.cookies), 'x-csrf-token': developer.csrf },
      payload: {
        targetType: 'LIVE_CHAT_SESSION',
        targetId: chatSessionId,
        reasonCode: 'SAFETY_INVESTIGATION',
        reasonNote: 'Wave 1.11 safety investigation transcript check',
      },
    });
    expect(inspectRes.statusCode).toBe(200);
    expect(inspectRes.headers['cache-control']).toContain('no-store');
    expect(inspectRes.headers['referrer-policy']).toBe('no-referrer');
    const inspectData = inspectRes.json() as {
      auditLogId: string;
      chat: { messages: Array<{ text: string; attachmentUrl: string | null }> };
    };
    expect(inspectData.chat.messages[0]?.text).toBe(seededChatMessageText);
    const attachUrl = inspectData.chat.messages[0]?.attachmentUrl;
    expect(attachUrl).toBeTruthy();

    const attachRes = await testInject(app, {
      method: 'GET',
      url: attachUrl!,
      headers: { cookie: cookieHeader(developer.cookies) },
    });
    expect(attachRes.statusCode).toBe(200);
    expect(attachRes.headers['content-type']).toBe('image/webp');
    expect(attachRes.headers['cache-control']).toContain('no-store');

    // Confirm clinic_app cannot UPDATE or DELETE developer_access_logs
    await expect(
      appDb.query(`UPDATE developer_access_logs SET reason_note = 'TAMPERED' WHERE id = $1`, [
        inspectData.auditLogId,
      ]),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      appDb.query(`DELETE FROM developer_access_logs WHERE id = $1`, [inspectData.auditLogId]),
    ).rejects.toThrow(/permission denied/i);

    // Prove fail-closed: if developer_access_logs INSERT fails, decryption aborts with sanitized 500 & zero plaintext
    await db.query(`
      CREATE OR REPLACE FUNCTION __test_block_dev_log_insert() RETURNS trigger AS $$
      BEGIN
        IF NEW.reason_note = '__FORCE_AUDIT_FAIL__' THEN
          RAISE EXCEPTION 'simulated audit storage failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS trg_test_block_dev_log ON developer_access_logs;
      CREATE TRIGGER trg_test_block_dev_log
        BEFORE INSERT ON developer_access_logs
        FOR EACH ROW EXECUTE FUNCTION __test_block_dev_log_insert();
    `);
    try {
      const failClosedRes = await testInject(app, {
        method: 'POST',
        url: `${adminPrefix}/developer/inspect`,
        headers: { cookie: cookieHeader(developer.cookies), 'x-csrf-token': developer.csrf },
        payload: {
          targetType: 'LIVE_CHAT_SESSION',
          targetId: chatSessionId,
          reasonCode: 'SYSTEM_DEBUG',
          reasonNote: '__FORCE_AUDIT_FAIL__',
        },
      });
      expect(failClosedRes.statusCode).toBe(500);
      expect(failClosedRes.body).not.toContain(seededChatMessageText);
      expect(failClosedRes.body).not.toMatch(/simulated audit storage failure/i);
    } finally {
      await db.query(`
        DROP TRIGGER IF EXISTS trg_test_block_dev_log ON developer_access_logs;
        DROP FUNCTION IF EXISTS __test_block_dev_log_insert();
      `);
    }
  });
});
