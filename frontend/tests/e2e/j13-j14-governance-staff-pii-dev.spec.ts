import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { AdminLoginPage } from '../pages/AdminLoginPage';
import { AdminPiiRequestsPage } from '../pages/AdminPiiRequestsPage';
import { AdminStaffPage } from '../pages/AdminStaffPage';
import { DeveloperInspectModal } from '../pages/DeveloperInspectModal';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.11-screenshots');
const ADMIN_PREFIX =
  process.env.ADMIN_ROUTE_PREFIX ??
  (() => {
    throw new Error('ADMIN_ROUTE_PREFIX env var is required to run J13-J14 E2E');
  })();
const MAILPIT_API_URL = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8125';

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

function encryptAeadLocal(plaintext: string, masterKeyB64: string, aad: string): string {
  const key = Buffer.from(masterKeyB64, 'base64');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function hmacLocal(val: string, pepperB64: string): string {
  return crypto
    .createHmac('sha256', Buffer.from(pepperB64, 'base64'))
    .update(val, 'utf8')
    .digest('hex');
}

async function fetchLatestOtpFromMailpit(recipient: string, dbFallback: pg.Client): Promise<string> {
  try {
    const res = await fetch(`${MAILPIT_API_URL}/api/v1/search?query=to:${encodeURIComponent(recipient)}`);
    if (res.ok) {
      const data = (await res.json()) as { messages?: Array<{ ID: string }> };
      const latestId = data.messages?.[0]?.ID;
      if (latestId) {
        const msgRes = await fetch(`${MAILPIT_API_URL}/api/v1/message/${latestId}`);
        if (msgRes.ok) {
          const msg = (await msgRes.json()) as { Text?: string; HTML?: string };
          const m = `${msg.Text ?? ''} ${msg.HTML ?? ''}`.match(/\b(\d{6})\b/);
          if (m?.[1]) return m[1];
        }
      }
    }
  } catch {
    // Fallback to DB outbox if Mailpit HTTP unreachable
  }
  const res = await dbFallback.query<{ payload: { code: string } }>(
    `SELECT payload FROM email_outbox
     WHERE to_email = $1 AND template = 'DEVELOPER_STEP_UP_OTP'
     ORDER BY created_at DESC LIMIT 1`,
    [recipient],
  );
  return res.rows[0]!.payload.code;
}

function attachErrorGuards(
  page: Page,
  consoleErrors: string[],
  pageErrors: string[],
  hydrationWarnings: string[],
) {
  page.on('console', (msg) => {
    const text = msg.text();
    if (/418|hydrat/i.test(text) && msg.type() === 'error') {
      hydrationWarnings.push(text);
    } else if (/hydration/i.test(text) && /mismatch|did not match|418/i.test(text)) {
      hydrationWarnings.push(text);
    }
    if (msg.type() === 'error') {
      if (/Failed to load resource.*(ERR_ABORTED|status of 409|status of 422)|network error/i.test(text))
        return;
      consoleErrors.push(text);
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
}

async function assertNoOverflow(page: Page): Promise<void> {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `Horizontal overflow: ${scrollWidth} > ${innerWidth}`).toBeLessThanOrEqual(
    innerWidth,
  );
}

async function assertCleanCopy(page: Page): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  expect(EMOJI_RE.test(text), 'Unexpected raw Unicode emoji in rendered UI').toBe(false);
  expect(BANNED_COPY_RE.test(text), 'Forbidden sandbox/mock/fake copy detected').toBe(false);
}

async function assertAxeClean(page: Page): Promise<void> {
  await page.evaluate(() => {
    const finite = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    return Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    blocking,
    blocking.map((v) => `${v.impact}: ${v.id} (${v.nodes.length} nodes)`).join('; '),
  ).toEqual([]);
}

test.describe('Journeys J13 & J14 — Staff .pdf STR/SIP, 5A 15-Min PII Vault, and DEVELOPER Inline Audit', () => {
  let db: pg.Client;
  const runTag = crypto.randomBytes(2).toString('hex');
  const newDocName = `Dr. J13 ${runTag}`;
  const newDocEmail = `j13-doc-${runTag}@clinicfourteens.local`;
  const newStr = `3174099999${String(Math.floor(100000 + Math.random() * 899999))}`;
  const newSip = `SIP-J13-${runTag.toUpperCase()}`;
  const testNik = '3174059876543210';
  const chatText = `J14 decrypted message check ${runTag}`;

  let customerId = '';
  let doctorId = '';
  let chatSessionId = '';
  let chatMsgId = '';
  let seededBindingExisted = false;

  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    db = new Client({ connectionString: adminUrl });
    await db.connect();

    const custRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'siti.rahma@clinicfourteens.local' LIMIT 1`,
    );
    customerId = custRes.rows[0]!.id;

    const docRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'dr.andi@clinicfourteens.local' LIMIT 1`,
    );
    doctorId = docRes.rows[0]!.id;

    const aeadKey = process.env.AEAD_MASTER_KEY_V1!;
    const pepperKey = process.env.HMAC_PEPPER_KEY!;

    const bindCheck = await db.query(`SELECT user_id FROM user_identity_bindings WHERE user_id = $1`, [
      customerId,
    ]);
    seededBindingExisted = Boolean(bindCheck.rows[0]);
    if (!seededBindingExisted) {
      await db.query(
        `INSERT INTO user_identity_bindings (
           user_id, nik_hmac, nik_ciphertext, face_payload_ciphertext, key_version, bound_at, face_retention_until
         ) VALUES ($1, $2, $3, $4, 'v1', now(), now() + INTERVAL '1 year')`,
        [
          customerId,
          hmacLocal(`ktp-nik-binding-v1:${testNik}`, pepperKey),
          encryptAeadLocal(testNik, aeadKey, `user-kyc-nik-v1:${customerId}`),
          encryptAeadLocal(TINY_WEBP.toString('base64'), aeadKey, `user-kyc-face-v1:${customerId}`),
        ],
      );
    }

    chatSessionId = crypto.randomUUID();
    chatMsgId = crypto.randomUUID();
    await db.query(
      `INSERT INTO consultation_sessions (id, patient_id, doctor_id, consultation_type, fee_idr, status, started_at)
       VALUES ($1, $2, $3, 'GENERAL', 120000, 'ACTIVE', now())`,
      [chatSessionId, customerId, doctorId],
    );
    await db.query(
      `INSERT INTO consultation_messages (id, session_id, sender_id, client_message_id, body_ciphertext, key_version)
       VALUES ($1, $2, $3, $4, $5, 'v1')`,
      [
        chatMsgId,
        chatSessionId,
        customerId,
        crypto.randomUUID(),
        encryptAeadLocal(chatText, aeadKey, `chat-msg:${chatSessionId}:${chatMsgId}:${customerId}`),
      ],
    );
  });

  test.afterAll(async () => {
    if (db) {
      await db.query(`DELETE FROM developer_access_logs WHERE target_id = $1`, [chatSessionId]);
      await db.query(`DELETE FROM consultation_messages WHERE session_id = $1`, [chatSessionId]);
      await db.query(`DELETE FROM consultation_sessions WHERE id = $1`, [chatSessionId]);
      await db.query(`DELETE FROM pii_requests WHERE target_user_id = $1`, [customerId]);
      if (!seededBindingExisted) {
        await db.query(`DELETE FROM user_identity_bindings WHERE user_id = $1`, [customerId]);
      }
      await db.query(`DELETE FROM email_outbox WHERE to_email = $1`, [newDocEmail]);
      await db.query(
        `DELETE FROM notifications WHERE category IN ('Staff & SIP','PII & Audit') AND created_at >= now() - INTERVAL '10 minutes'`,
      );
      await db.query(
        `DELETE FROM email_otps WHERE user_id IN (SELECT id FROM users WHERE email = $1)`,
        [newDocEmail],
      );
      await db.query(
        `DELETE FROM doctor_profiles WHERE user_id IN (SELECT id FROM users WHERE email = $1)`,
        [newDocEmail],
      );
      await db.query(`DELETE FROM users WHERE email = $1`, [newDocEmail]);
      await db.end();
    }
  });

  test('J13 + J14 full workflow on Desktop (1440x900) and Mobile (390x844)', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    const loginPage = new AdminLoginPage(page);
    const staffPage = new AdminStaffPage(page, ADMIN_PREFIX);
    const piiPage = new AdminPiiRequestsPage(page, ADMIN_PREFIX);
    const devModal = new DeveloperInspectModal(page);

    // -----------------------------------------------------------------------
    // J13: ADMIN_MANAGER provisions Doctor + .pdf STR/SIP + 5A 15-Min PII Vault
    // -----------------------------------------------------------------------
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginPage.loginAsStaff('manager@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);

    await staffPage.goto();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j13-staff-desktop.png'), fullPage: true });

    await staffPage.provisionDoctor({
      fullName: newDocName,
      email: newDocEmail,
      phone: '081233334444',
      strNumber: newStr,
      sipNumber: newSip,
      sipExpiryDate: '2030-06-30',
      generalChatFeeIdr: '125000',
      obatKerasChatFeeIdr: '80000',
      appointmentFeeIdr: '160000',
    });

    // Verify renamed .png rejected with 422
    await staffPage.uploadCredentialPdf(newDocName, 'str', {
      name: 'bad-str.pdf',
      mimeType: 'application/pdf',
      buffer: TINY_PNG,
    });
    await expect(page.getByText(/magic header/i)).toBeVisible();
    await page.getByRole('button', { name: /Close credential upload modal/i }).click();

    // Upload valid %PDF- for STR and SIP
    await staffPage.uploadCredentialPdf(newDocName, 'str', {
      name: 'valid-str.pdf',
      mimeType: 'application/pdf',
      buffer: VALID_PDF,
    });
    await expect(page.getByText(/STR PDF credential uploaded/i)).toBeVisible();

    await staffPage.uploadCredentialPdf(newDocName, 'sip', {
      name: 'valid-sip.pdf',
      mimeType: 'application/pdf',
      buffer: VALID_PDF,
    });
    await expect(page.getByText(/SIP PDF credential uploaded/i)).toBeVisible();

    // PII Requests page
    await piiPage.goto();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);

    await piiPage.requestUnmask('J13 verification audit test for single KYC record');
    await expect(page.getByTestId('unmasked-ktp-nik')).toHaveText(testNik);
    await expect(page.getByRole('button', { name: /export|download/i })).toHaveCount(0);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j13-pii-unmasked-desktop.png'), fullPage: true });
    await piiPage.closeActivePanel();

    // Mobile overflow & a11y spot check for J13
    await page.setViewportSize({ width: 390, height: 844 });
    await staffPage.goto();
    await assertNoOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j13-staff-mobile.png'), fullPage: true });

    await piiPage.goto();
    await assertNoOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j13-pii-mobile.png'), fullPage: true });

    // Sign out Manager
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: /Sign out of Store Dashboard/i }).click();
    await page.waitForURL((u) => u.pathname.endsWith('/login'), { timeout: 10_000 });

    // -----------------------------------------------------------------------
    // J14: DEVELOPER logs into SAME Store Dashboard -> inline Clinical Ops inspect
    // -----------------------------------------------------------------------
    await loginPage.loginAsStaff('dev@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);

    // Ensure zero standalone /developer portal route exists (returns 404)
    const devPortalRes = await page.request.get('/developer');
    expect(devPortalRes.status()).toBe(404);

    await page.goto(`/${ADMIN_PREFIX}/clinical-ops`, { waitUntil: 'load' });
    await page.getByRole('tab', { name: /Live Chat Metadata/i }).click();
    const chatRef = `CS-${chatSessionId.slice(0, 8).toUpperCase()}`;
    const chatRow = page.locator('tr', { hasText: chatRef });
    await expect(chatRow).toBeVisible();
    await chatRow.getByRole('button', { name: /Inspect Chat Content/i }).click();

    await devModal.requestEmailOtp();
    const otpCode = await fetchLatestOtpFromMailpit('dev@clinicfourteens.local', db);
    await devModal.verifyStepUpCode(otpCode);
    await devModal.submitInlineReason(`J14 safety audit verification ${runTag}`);

    await expect(page.getByText(chatText)).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j14-dev-inspect-desktop.png'), fullPage: true });
    await assertAxeClean(page);
    await assertNoOverflow(page);
    await devModal.closeAndClear();

    // Verify immutable row exists in developer_access_logs via DB helper
    const logRes = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM developer_access_logs
       WHERE target_type = 'LIVE_CHAT_SESSION' AND target_id = $1`,
      [chatSessionId],
    );
    expect(Number(logRes.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(1);

    // Verify mobile clinical-ops has zero overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoOverflow(page);

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(hydrationWarnings, `React #418 hydration warnings: ${hydrationWarnings.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  });
});
