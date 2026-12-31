import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testHostForEmail, testInject } from './_test-host.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;
const MAILPIT_API_URL = (process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8125').replace(/\/+$/, '');

if (!process.env.RX_SIGNING_PRIVATE_KEY_V1 || !process.env.RX_SIGNING_PUBLIC_KEY_V1) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.RX_SIGNING_PRIVATE_KEY_V1 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RX_SIGNING_PUBLIC_KEY_V1 = publicKey.export({ type: 'spki', format: 'pem' }).toString();
}
process.env.SHOP_ORIGIN = 'http://shop.localhost';
process.env.DOCTOR_ORIGIN = 'http://doctor.localhost';
process.env.OPS_ORIGIN = 'http://ops.localhost';
process.env.EMAIL_ADAPTER = 'mailpit';
process.env.PHONE_OTP_DRIVER = 'mailpit_sink';
process.env.SMTP_HOST = process.env.TEST_SMTP_HOST ?? '127.0.0.1';
process.env.SMTP_PORT = process.env.TEST_SMTP_PORT ?? '1125';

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

async function fetchMailpitMessage(
  recipient: string,
  subjectNeedle: string,
  minTimeMs: number,
): Promise<{ subject: string; text: string }> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const searchRes = await fetch(
      `${MAILPIT_API_URL}/api/v1/search?query=${encodeURIComponent(`to:${recipient}`)}`,
    );
    if (searchRes.ok) {
      const data = (await searchRes.json()) as {
        messages?: Array<{ ID: string; Created: string; Subject?: string }>;
      };
      const sorted = (data.messages ?? [])
        .filter((m) => new Date(m.Created).getTime() >= minTimeMs - 3000)
        .filter((m) => (m.Subject ?? '').toLowerCase().includes(subjectNeedle.toLowerCase()))
        .sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime());
      if (sorted[0]) {
        const msgRes = await fetch(`${MAILPIT_API_URL}/api/v1/message/${sorted[0].ID}`);
        if (msgRes.ok) {
          const msg = (await msgRes.json()) as { Subject?: string; Text?: string; Snippet?: string };
          return { subject: msg.Subject ?? '', text: msg.Text ?? msg.Snippet ?? '' };
        }
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Mailpit message (${subjectNeedle}) to ${recipient}`);
}

async function loginUser(app: FastifyInstance, email: string, password: string) {
  const host = testHostForEmail(email);
  const cookies = new Map<string, string>();
  const csrfRes = await testInject(app, { method: 'GET', url: '/api/auth/csrf', headers: { host } });
  mergeCookies(cookies, csrfRes.headers['set-cookie']);
  const csrf = cookies.get('cf_csrf') ?? '';

  const loginRes = await testInject(app, {
    method: 'POST',
    url: '/api/auth/login',
    headers: { host, origin: `http://${host}`, cookie: cookieHeader(cookies), 'x-csrf-token': csrf },
    payload: { email, password },
  });
  expect(loginRes.statusCode).toBe(200);
  mergeCookies(cookies, loginRes.headers['set-cookie']);
  return {
    host,
    cookies,
    csrf: cookies.get('cf_csrf') ?? '',
    userId: (loginRes.json() as { user: { id: string } }).user.id,
  };
}

describe('Wave rc2-6: Profile Security OTP, E-Prescription PDF & Appointments .ics', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const runId = crypto.randomUUID().slice(0, 8);
  const startPassword = 'ClinicFourteens#2026';
  const changedPassword = 'NewClinicStrong!2027';

  let customerId = '';
  let initialEmail = '';
  let newEmail = '';
  let otherCustomer: { host: string; cookies: Map<string, string>; csrf: string; userId: string };
  let doctor: { host: string; cookies: Map<string, string>; csrf: string; userId: string };

  const createdUserIds: string[] = [];
  const createdChatIds: string[] = [];
  const createdRxIds: string[] = [];
  const createdApptIds: string[] = [];

  beforeAll(async () => {
    const dbUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!dbUrl) throw new Error('DATABASE_URL missing');
    adminDb = new Client({ connectionString: dbUrl });
    await adminDb.connect();

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    // Register a fresh customer via Mailpit OTP so seeded accounts stay untouched
    initialEmail = `rc26-user-${runId}@clinicfourteens.local`;
    newEmail = `rc26-new-${runId}@clinicfourteens.local`;

    const csrfRes = await testInject(app, {
      method: 'GET',
      url: '/api/auth/csrf',
      headers: { host: 'shop.localhost' },
    });
    const cookies = extractCookies(csrfRes.headers['set-cookie']);
    const csrf = cookies.get('cf_csrf') ?? '';
    const regAt = Date.now();
    const regRes = await testInject(app, {
      method: 'POST',
      url: '/api/auth/register',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(cookies),
        'x-csrf-token': csrf,
      },
      payload: {
        fullName: 'RC26 Test Patient',
        email: initialEmail,
        phone: '081234009901',
        password: startPassword,
        consentAccepted: true,
        adultOrGuardianConfirmed: true,
      },
    });
    expect(regRes.statusCode).toBe(201);

    const regMail = await fetchMailpitMessage(initialEmail, 'Verify your email', regAt);
    const regCode = regMail.text.match(/\b([0-9]{6})\b/)?.[1];
    expect(regCode).toBeTruthy();

    const verifyRes = await testInject(app, {
      method: 'POST',
      url: '/api/auth/verify-email',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(cookies),
        'x-csrf-token': csrf,
      },
      payload: { email: initialEmail, code: regCode },
    });
    expect(verifyRes.statusCode).toBe(200);
    customerId = (verifyRes.json() as { user: { id: string } }).user.id;
    createdUserIds.push(customerId);

    otherCustomer = await loginUser(app, 'siti.rahma@clinicfourteens.local', startPassword);
    doctor = await loginUser(app, 'dr.andi@clinicfourteens.local', startPassword);
  });

  afterAll(async () => {
    if (createdApptIds.length > 0) {
      await adminDb.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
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
    if (createdUserIds.length > 0) {
      await adminDb.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM email_otps WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM user_consents WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
      await adminDb.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
    await app.close();
    await adminDb.end();
  });

  it('Email change: lockout increment, duplicate 409, Mailpit OTP + old-email alert, attempt cap, single-use, revokes other sessions, writes audit_logs', async () => {
    const devA = await loginUser(app, initialEmail, startPassword);
    const devB = await loginUser(app, initialEmail, startPassword);

    // Wrong current password returns 401 and increments failed_login_attempts
    const wrongPw = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/email/request-otp',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { currentPassword: 'WrongPassword!123', newEmail },
    });
    expect(wrongPw.statusCode).toBe(401);

    const failRow = await adminDb.query<{ failed_login_attempts: number }>(
      `SELECT failed_login_attempts FROM users WHERE id = $1`,
      [customerId],
    );
    expect(failRow.rows[0]?.failed_login_attempts).toBe(1);

    // Duplicate email returns 409
    const dupRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/email/request-otp',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { currentPassword: startPassword, newEmail: 'siti.rahma@clinicfourteens.local' },
    });
    expect(dupRes.statusCode).toBe(409);

    // Request OTP for valid newEmail
    const sentAt = Date.now();
    const reqRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/email/request-otp',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { currentPassword: startPassword, newEmail },
    });
    expect(reqRes.statusCode).toBe(200);
    const reqJson = JSON.stringify(reqRes.json());

    const otpMail = await fetchMailpitMessage(newEmail, 'Confirm your new email', sentAt);
    const otpCode = otpMail.text.match(/\b([0-9]{6})\b/)?.[1];
    expect(otpCode).toBeTruthy();
    // OTP must never be echoed in HTTP JSON response
    expect(reqJson).not.toContain(otpCode!);

    // Security alert sent to OLD email
    const alertMail = await fetchMailpitMessage(initialEmail, 'Email change requested', sentAt);
    expect(alertMail.text).toContain('remains active');

    // Wrong OTP 5 times invalidates challenge (5th returns 429)
    for (let i = 1; i <= 5; i++) {
      const badOtp = await testInject(app, {
        method: 'POST',
        url: '/api/account/profile/email/confirm',
        headers: {
          host: 'shop.localhost',
          origin: 'http://shop.localhost',
          cookie: cookieHeader(devA.cookies),
          'x-csrf-token': devA.csrf,
        },
        payload: { newEmail, otpCode: '000000' === otpCode ? '111111' : '000000' },
      });
      expect(badOtp.statusCode).toBe(i < 5 ? 422 : 429);
    }

    // Wait-bypass cooldown ONLY in DB row timestamp for deterministic re-request test
    await adminDb.query(
      `UPDATE email_otps SET created_at = now() - interval '2 minutes' WHERE user_id = $1 AND purpose = 'EMAIL_CHANGE'`,
      [customerId],
    );

    const sentAt2 = Date.now();
    const reqRes2 = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/email/request-otp',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { currentPassword: startPassword, newEmail },
    });
    expect(reqRes2.statusCode).toBe(200);
    const otpMail2 = await fetchMailpitMessage(newEmail, 'Confirm your new email', sentAt2);
    const otpCode2 = otpMail2.text.match(/\b([0-9]{6})\b/)?.[1];
    expect(otpCode2).toBeTruthy();

    // Confirm email change succeeds
    const confirmRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/email/confirm',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { newEmail, otpCode: otpCode2 },
    });
    expect(confirmRes.statusCode).toBe(200);
    expect((confirmRes.json() as { profile: { email: string } }).profile.email).toBe(newEmail);

    // Replay of single-use OTP fails
    const replayRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/email/confirm',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { newEmail, otpCode: otpCode2 },
    });
    expect(replayRes.statusCode).toBe(422);

    // Current session (devA) remains active; other session (devB) is revoked
    const devAProfile = await testInject(app, {
      method: 'GET',
      url: '/api/account/profile',
      headers: { host: 'shop.localhost', cookie: cookieHeader(devA.cookies) },
    });
    expect(devAProfile.statusCode).toBe(200);

    const devBProfile = await testInject(app, {
      method: 'GET',
      url: '/api/account/profile',
      headers: { host: 'shop.localhost', cookie: cookieHeader(devB.cookies) },
    });
    expect(devBProfile.statusCode).toBe(401);

    // Immutable audit_logs recorded without raw OTP or password
    const auditRes = await adminDb.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_logs WHERE actor_id = $1 AND action = 'PROFILE_EMAIL_CHANGED' ORDER BY created_at DESC LIMIT 1`,
      [customerId],
    );
    expect(auditRes.rows[0]?.action).toBe('PROFILE_EMAIL_CHANGED');
    expect(JSON.stringify(auditRes.rows[0]?.metadata)).not.toContain(otpCode2!);
    expect(JSON.stringify(auditRes.rows[0]?.metadata)).not.toContain(startPassword);

    // Confirmation alert sent to old email
    const doneMail = await fetchMailpitMessage(initialEmail, 'Account email changed', sentAt2);
    expect(doneMail.text).toContain('signed out');
  });

  it('Phone change: delivers via phone-otp.adapter.ts sink, hides OTP from JSON, revokes other sessions, writes audit_logs', async () => {
    const devA = await loginUser(app, newEmail, startPassword);
    const devB = await loginUser(app, newEmail, startPassword);
    const targetPhone = '081299887766';
    const sentAt = Date.now();

    const reqRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/phone/request-otp',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { currentPassword: startPassword, newPhone: targetPhone },
    });
    expect(reqRes.statusCode).toBe(200);

    const smsMail = await fetchMailpitMessage(newEmail, 'Phone number verification code', sentAt);
    const otpCode = smsMail.text.match(/\b([0-9]{6})\b/)?.[1];
    expect(otpCode).toBeTruthy();
    expect(JSON.stringify(reqRes.json())).not.toContain(otpCode!);

    const confirmRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/phone/confirm',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: { newPhone: targetPhone, otpCode },
    });
    expect(confirmRes.statusCode).toBe(200);
    expect((confirmRes.json() as { profile: { phone: string } }).profile.phone).toBe(targetPhone);

    // Other device revoked
    const devBProfile = await testInject(app, {
      method: 'GET',
      url: '/api/account/profile',
      headers: { host: 'shop.localhost', cookie: cookieHeader(devB.cookies) },
    });
    expect(devBProfile.statusCode).toBe(401);

    const auditRes = await adminDb.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_logs WHERE actor_id = $1 AND action = 'PROFILE_PHONE_CHANGED' ORDER BY created_at DESC LIMIT 1`,
      [customerId],
    );
    expect(auditRes.rows[0]?.action).toBe('PROFILE_PHONE_CHANGED');
    expect(JSON.stringify(auditRes.rows[0]?.metadata)).not.toContain(otpCode!);
  });

  it('Password change: rejects weak/same password, updates Argon2id hash, revokes other sessions, writes audit_logs', async () => {
    const devA = await loginUser(app, newEmail, startPassword);
    const devB = await loginUser(app, newEmail, startPassword);

    // Rejects identical password
    const sameRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/password',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: {
        currentPassword: startPassword,
        newPassword: startPassword,
        confirmPassword: startPassword,
      },
    });
    expect(sameRes.statusCode).toBe(422);

    const sentAt = Date.now();
    const okRes = await testInject(app, {
      method: 'POST',
      url: '/api/account/profile/password',
      headers: {
        host: 'shop.localhost',
        origin: 'http://shop.localhost',
        cookie: cookieHeader(devA.cookies),
        'x-csrf-token': devA.csrf,
      },
      payload: {
        currentPassword: startPassword,
        newPassword: changedPassword,
        confirmPassword: changedPassword,
      },
    });
    expect(okRes.statusCode).toBe(200);

    // Other device revoked
    const devBProfile = await testInject(app, {
      method: 'GET',
      url: '/api/account/profile',
      headers: { host: 'shop.localhost', cookie: cookieHeader(devB.cookies) },
    });
    expect(devBProfile.statusCode).toBe(401);

    // New password logs in cleanly
    await loginUser(app, newEmail, changedPassword);

    // Security alert sent
    const pwMail = await fetchMailpitMessage(newEmail, 'Password changed', sentAt);
    expect(pwMail.text).toContain('signed out');

    const auditRes = await adminDb.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_logs WHERE actor_id = $1 AND action = 'PROFILE_PASSWORD_CHANGED' ORDER BY created_at DESC LIMIT 1`,
      [customerId],
    );
    expect(auditRes.rows[0]?.action).toBe('PROFILE_PASSWORD_CHANGED');
    expect(JSON.stringify(auditRes.rows[0]?.metadata)).not.toContain(changedPassword);
  });

  it('E-Prescription PDF: doctor issuance notifies patient, inline & attachment PDF headers, 404 cross-user, zero NIK, STR/SIP non-downloadable invariant', async () => {
    const patient = await loginUser(app, newEmail, changedPassword);
    const kerasProduct = await adminDb.query<{ id: string }>(
      `SELECT p.id FROM products p
       JOIN drug_classifications dc ON dc.id = p.classification_id
       WHERE dc.code = 'OBAT_KERAS' AND p.status = 'PUBLISHED'
       LIMIT 1`,
    );
    expect(kerasProduct.rows[0]?.id).toBeTruthy();

    const chatRes = await adminDb.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status, started_at)
       VALUES ($1, $2, 'GENERAL', 50000, 'ACTIVE', now())
       RETURNING id`,
      [customerId, doctor.userId],
    );
    const chatId = chatRes.rows[0]!.id;
    createdChatIds.push(chatId);

    const issueRes = await testInject(app, {
      method: 'POST',
      url: '/api/doctor/prescriptions',
      headers: {
        host: 'doctor.localhost',
        origin: 'http://doctor.localhost',
        cookie: cookieHeader(doctor.cookies),
        'x-csrf-token': doctor.csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        consultationSessionId: chatId,
        items: [
          {
            productId: kerasProduct.rows[0]!.id,
            prescribedQty: 1,
            dosageInstructions: '1 tablet twice daily after meals',
          },
        ],
        clinicalNotes: 'Monitor symptoms closely.',
      },
    });
    expect(issueRes.statusCode).toBe(201);
    const rxId = (issueRes.json() as { id: string }).id;
    createdRxIds.push(rxId);

    // Patient receives notification and sees Rx in wallet
    const notifRes = await adminDb.query<{ title: string; target_url: string }>(
      `SELECT title, target_url FROM notifications WHERE user_id = $1 AND target_url = $2 LIMIT 1`,
      [customerId, `/account/prescriptions/${rxId}`],
    );
    expect(notifRes.rows[0]?.title).toContain('E-Prescription');

    // Inline PDF on shop.*
    const inlinePdf = await testInject(app, {
      method: 'GET',
      url: `/api/account/prescriptions/${rxId}/pdf`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(patient.cookies) },
    });
    expect(inlinePdf.statusCode).toBe(200);
    expect(inlinePdf.headers['content-type']).toBe('application/pdf');
    expect(String(inlinePdf.headers['content-disposition'])).toMatch(/^inline; filename="ClinicFourteens-Rx-/);
    expect(String(inlinePdf.headers['cache-control'])).toContain('no-store');
    expect(inlinePdf.headers['x-content-type-options']).toBe('nosniff');
    expect(inlinePdf.headers['content-security-policy']).toBe("default-src 'none'");
    expect(inlinePdf.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(inlinePdf.rawPayload.toString('latin1')).not.toMatch(/3174[0-9]{12}/);

    // Attachment PDF (?download=1)
    const downloadPdf = await testInject(app, {
      method: 'GET',
      url: `/api/account/prescriptions/${rxId}/pdf?download=1`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(patient.cookies) },
    });
    expect(downloadPdf.statusCode).toBe(200);
    expect(String(downloadPdf.headers['content-disposition'])).toMatch(
      /^attachment; filename="ClinicFourteens-Rx-/,
    );

    // Cross-user patient gets 404
    const crossUserPdf = await testInject(app, {
      method: 'GET',
      url: `/api/account/prescriptions/${rxId}/pdf`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(otherCustomer.cookies) },
    });
    expect(crossUserPdf.statusCode).toBe(404);

    // Doctor alias works on doctor.* and returns 404 on shop.*
    const docPdf = await testInject(app, {
      method: 'GET',
      url: `/api/doctor/prescriptions/${rxId}/pdf`,
      headers: { host: 'doctor.localhost', cookie: cookieHeader(doctor.cookies) },
    });
    expect(docPdf.statusCode).toBe(200);
    expect(docPdf.headers['content-type']).toBe('application/pdf');

    const docPdfWrongHost = await testInject(app, {
      method: 'GET',
      url: `/api/doctor/prescriptions/${rxId}/pdf`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(doctor.cookies) },
    });
    expect(docPdfWrongHost.statusCode).toBe(404);

    // Verify EXPIRED_7D prescription still returns valid PDF (with EXPIRED watermark stamped server-side)
    await adminDb.query(`UPDATE e_prescriptions SET status = 'EXPIRED_7D' WHERE id = $1`, [rxId]);
    const expiredPdf = await testInject(app, {
      method: 'GET',
      url: `/api/account/prescriptions/${rxId}/pdf`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(patient.cookies) },
    });
    expect(expiredPdf.statusCode).toBe(200);
    expect(expiredPdf.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify REAL STR/SIP credential PDF stream endpoint stays strictly inline (non-downloadable invariant)
    const tokenRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${doctor.userId}/credentials/str/token`,
      headers: { host: 'shop.localhost' },
    });
    expect(tokenRes.statusCode).toBe(200);
    const credToken = (tokenRes.json() as { token: string }).token;
    const credPdf = await testInject(app, {
      method: 'GET',
      url: `/api/public/doctors/${doctor.userId}/credentials/str/stream?token=${encodeURIComponent(credToken)}&download=1`,
      headers: { host: 'shop.localhost' },
    });
    if (credPdf.statusCode === 200) {
      expect(credPdf.headers['content-disposition']).toBe('inline');
      expect(String(credPdf.headers['cache-control'])).toContain('no-store');
      expect(credPdf.headers['x-content-type-options']).toBe('nosniff');
    } else {
      // Local test runner may lack MEDIA_LOCAL_DIR credential PDFs on host disk
      expect(credPdf.statusCode).toBe(404);
    }
  });

  it('Appointments .ics: returns valid UTC VCALENDAR/VEVENT for owner, 404 for cross-user, 409 for cancelled', async () => {
    const patient = await loginUser(app, newEmail, changedPassword);
    const activeRef = `APT-RC26-${runId.toUpperCase()}-1`;
    const cancelRef = `APT-RC26-${runId.toUpperCase()}-2`;

    const activeAppt = await adminDb.query<{ id: string }>(
      `INSERT INTO appointments (
         appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at,
         visit_reason, fee_idr, original_fee_idr, discount_percent, final_fee_idr, status
       ) VALUES (
         $1, $2, $3, '2027-01-15T02:00:00Z', '2027-01-15T02:30:00Z',
         'Private medical complaint text must never leak into calendar', 150000, 150000, 0, 150000, 'CONFIRMED_PAID'
       ) RETURNING id`,
      [activeRef, customerId, doctor.userId],
    );
    const cancelAppt = await adminDb.query<{ id: string }>(
      `INSERT INTO appointments (
         appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at,
         visit_reason, fee_idr, original_fee_idr, discount_percent, final_fee_idr, status
       ) VALUES (
         $1, $2, $3, '2027-01-16T02:00:00Z', '2027-01-16T02:30:00Z',
         'Cancelled visit test', 150000, 150000, 0, 150000, 'CANCELLED_UNPAID'
       ) RETURNING id`,
      [cancelRef, customerId, doctor.userId],
    );
    createdApptIds.push(activeAppt.rows[0]!.id, cancelAppt.rows[0]!.id);

    const icsRes = await testInject(app, {
      method: 'GET',
      url: `/api/account/appointments/${activeAppt.rows[0]!.id}/calendar.ics`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(patient.cookies) },
    });
    expect(icsRes.statusCode).toBe(200);
    expect(String(icsRes.headers['content-type'])).toContain('text/calendar');
    expect(String(icsRes.headers['content-disposition'])).toContain(
      `attachment; filename="clinic-fourteens-appointment-${activeRef}.ics"`,
    );
    expect(String(icsRes.headers['cache-control'])).toContain('no-store');
    expect(icsRes.body).toContain('BEGIN:VCALENDAR\r\n');
    expect(icsRes.body).toContain('DTSTART:20270115T020000Z\r\n');
    expect(icsRes.body).toContain('DTEND:20270115T023000Z\r\n');
    expect(icsRes.body).not.toContain('Private medical complaint');

    // Cross-user returns 404
    const crossRes = await testInject(app, {
      method: 'GET',
      url: `/api/account/appointments/${activeAppt.rows[0]!.id}/calendar.ics`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(otherCustomer.cookies) },
    });
    expect(crossRes.statusCode).toBe(404);

    // Cancelled appointment returns 409
    const cancelRes = await testInject(app, {
      method: 'GET',
      url: `/api/account/appointments/${cancelAppt.rows[0]!.id}/calendar.ics`,
      headers: { host: 'shop.localhost', cookie: cookieHeader(patient.cookies) },
    });
    expect(cancelRes.statusCode).toBe(409);
  });
});
