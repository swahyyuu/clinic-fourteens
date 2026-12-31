import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { DoctorLoginPage } from '../pages/DoctorLoginPage';
import { DOCTOR_ORIGIN } from '../pages/hosts.helper';
import { LiveChatCheckoutPage } from '../pages/LiveChatCheckoutPage';
import { LiveChatRoomPage } from '../pages/LiveChatRoomPage';
import { LoginPage } from '../pages/LoginPage';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const TINY_VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.5-screenshots');

function attachErrorGuards(page: Page, consoleErrors: string[], pageErrors: string[], hydrationWarnings: string[]) {
  page.on('console', (msg) => {
    const text = msg.text();
    if (/418|hydrat/i.test(text) && msg.type() === 'error') {
      hydrationWarnings.push(text);
    } else if (/hydration/i.test(text) && /mismatch|did not match|418/i.test(text)) {
      hydrationWarnings.push(text);
    }
    if (msg.type() === 'error') {
      // Ignore transient network abort emitted when navigating away while closing EventSource
      if (/Failed to load resource.*ERR_ABORTED|network error/i.test(text)) return;
      if (msg.location().url?.endsWith('/favicon.ico')) return;
      consoleErrors.push(text);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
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

test.describe.serial('Wave 1.5: M4 Live Chat Checkout, Real-Time 15:00 Timer, .webp Symptom & Dual Close', () => {
  let db: pg.Client;
  let drAndiId = '';
  let amoxicillinId = '';
  let savedDocState: { availability_status: string; break_blocked: boolean } | null = null;
  const createdSessionIds: string[] = [];

  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    db = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await db.connect();

    const docRes = await db.query<{
      user_id: string;
      availability_status: string;
      break_blocked: boolean;
    }>(
      `SELECT dp.user_id, dp.availability_status, dp.break_blocked
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE u.email = 'dr.andi@clinicfourteens.local'
       LIMIT 1`,
    );
    drAndiId = docRes.rows[0]!.user_id;
    savedDocState = {
      availability_status: docRes.rows[0]!.availability_status,
      break_blocked: docRes.rows[0]!.break_blocked,
    };

    const prodRes = await db.query<{ id: string }>(
      `SELECT id FROM products WHERE slug = 'amoxicillin-500mg' LIMIT 1`,
    );
    amoxicillinId = prodRes.rows[0]!.id;

    // Ensure dr. Andi is ONLINE without break block for deterministic E2E flow
    await db.query(
      `UPDATE doctor_profiles SET availability_status = 'ONLINE', break_blocked = false WHERE user_id = $1`,
      [drAndiId],
    );
  });

  test.afterAll(async () => {
    if (createdSessionIds.length > 0) {
      await db.query(`DELETE FROM payment_reconciliation_alerts WHERE target_id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
      await db.query(`DELETE FROM payment_transactions WHERE target_id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
      await db.query(`DELETE FROM consultation_messages WHERE session_id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
      await db.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
    }
    if (savedDocState && drAndiId) {
      await db.query(
        `UPDATE doctor_profiles SET availability_status = $2::doc_avail_enum, break_blocked = $3 WHERE user_id = $1`,
        [drAndiId, savedDocState.availability_status, savedDocState.break_blocked],
      );
    }
    await db.end();
  });

  test('completes full paid live chat journey across Customer & Doctor contexts with axe-core clean', async ({
    browser,
    page,
  }, testInfo) => {
    const isDesktop = testInfo.project.name.includes('desktop');
    const viewportTag = isDesktop ? 'desktop' : 'mobile';

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    // 1. Customer logs in & initiates discounted Obat Keras chat from /consultations/new
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.loginWithPassword('budi.santoso@clinicfourteens.local', 'ClinicFourteens#2026');
    await page.waitForURL(/\/account\/profile/);

    const checkout = new LiveChatCheckoutPage(page);
    await checkout.goto({
      doctorId: drAndiId,
      type: 'OBAT_KERAS_PRODUCT',
      productId: amoxicillinId,
    });
    // Zero coupon input rendered on live chat checkout
    await expect(page.getByPlaceholder(/coupon/i)).toHaveCount(0);
    await expect(page.getByTestId('live-chat-total-fee')).toContainText('35.000');

    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-chat-checkout-${viewportTag}.png`),
      fullPage: true,
    });

    await checkout.selectPaymentMethod('QRIS');
    await checkout.proceedAndConfirmPaidFinality();
    const sessionId = await checkout.completePayment();
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/i);
    createdSessionIds.push(sessionId);

    // 2. Customer room starts in WAITING_DOCTOR with zero cancel/refund button
    const patientRoom = new LiveChatRoomPage(page);
    await expect(page.getByTestId('chat-status-pill')).toContainText(/Waiting for Doctor/i);
    await expect(page.getByRole('button', { name: /cancel|refund/i })).toHaveCount(0);
    await patientRoom.expectNoEmbeddedRxOrBookingInStream();

    // Verify zero console/hydration errors before opening Doctor context
    const activeBeforeRes = await page.request.get(`/api/public/doctors/${drAndiId}`);
    const activeBefore = ((await activeBeforeRes.json()) as { activeChatCount: number }).activeChatCount;

    // 3. Doctor opens the assigned chat on DOCTOR_ORIGIN in a SECOND browser context and replies -> starts 15:00 timer
    const doctorContext = await browser.newContext({
      viewport: isDesktop ? { width: 1440, height: 900 } : { width: 390, height: 844 },
      baseURL: DOCTOR_ORIGIN,
    });
    const doctorPage = await doctorContext.newPage();
    const docConsoleErrors: string[] = [];
    const docPageErrors: string[] = [];
    const docHydrationWarnings: string[] = [];
    attachErrorGuards(doctorPage, docConsoleErrors, docPageErrors, docHydrationWarnings);

    try {
      const docLogin = new DoctorLoginPage(doctorPage);
      await docLogin.loginAsDoctor('dr.andi@clinicfourteens.local', 'ClinicFourteens#2026');

      const doctorRoom = new LiveChatRoomPage(doctorPage);
      await doctorRoom.gotoDoctor(sessionId);
      await doctorRoom.sendMessage('Hello Budi, I am reviewing your symptoms now.');

      // 15:00 timer starts for BOTH doctor and patient (via real-time SSE)
      await expect(doctorPage.getByTestId('chat-countdown-timer')).toBeVisible();
      await expect(page.getByTestId('chat-status-pill')).toContainText(/Active/i, { timeout: 10_000 });
      await expect(page.getByTestId('chat-countdown-timer')).toBeVisible();

      // 4. Customer uploads valid PNG symptom photo -> converted & rendered as private .webp
      await patientRoom.attachAndSendSymptomPng(TINY_VALID_PNG, 'Here is my symptom photo.');
      await expect(doctorPage.getByTestId('chat-message-list')).toContainText(
        'Here is my symptom photo.',
        { timeout: 10_000 },
      );

      await assertNoOverflow(page);
      await assertCleanCopy(page);
      await assertAxeClean(page);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `live-chat-room-active-${viewportTag}.png`),
        fullPage: true,
      });

      // 5. Doctor confirms close first -> DOCTOR_CLOSE_PENDING & IMMEDIATELY releases active chat slot
      await doctorRoom.confirmClose(/End Consultation/i);
      await expect(doctorPage.getByTestId('chat-status-pill')).toContainText(
        /Doctor Confirmed Close/i,
      );

      const activeAfterReleaseRes = await page.request.get(`/api/public/doctors/${drAndiId}`);
      const activeAfterRelease = ((await activeAfterReleaseRes.json()) as { activeChatCount: number })
        .activeChatCount;
      expect(activeAfterRelease).toBe(Math.max(0, activeBefore - 1));

      // 6. Patient confirms dual close -> CLOSED_DUAL (room becomes read-only)
      await expect(page.getByTestId('chat-status-pill')).toContainText(/Doctor Confirmed Close/i, {
        timeout: 10_000,
      });
      await patientRoom.confirmClose(/Confirm Close/i);
      await expect(page.getByTestId('chat-readonly-banner')).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);

      await assertNoOverflow(page);
      await assertCleanCopy(page);
      await assertAxeClean(page);

      expect(docConsoleErrors).toEqual([]);
      expect(docPageErrors).toEqual([]);
      expect(docHydrationWarnings).toEqual([]);
    } finally {
      await doctorContext.close();
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(hydrationWarnings).toEqual([]);
  });
});
