import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { confirmStandardModal } from '../pages/confirm-modal.helper';
import { DoctorLoginPage } from '../pages/DoctorLoginPage';
import { DoctorRxIssuancePage } from '../pages/DoctorRxIssuancePage';
import { DOCTOR_ORIGIN } from '../pages/hosts.helper';
import { KycVerificationPage } from '../pages/KycVerificationPage';
import { LiveChatCheckoutPage } from '../pages/LiveChatCheckoutPage';
import { LiveChatRoomPage } from '../pages/LiveChatRoomPage';
import { LoginPage } from '../pages/LoginPage';
import { PickupSlipPage } from '../pages/PickupSlipPage';
import { PrescriptionDetailPage } from '../pages/PrescriptionDetailPage';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.6-screenshots');
const TEST_NIK = '3273010101900088';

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
  await expect
    .poll(() => page.evaluate(() => document.title.trim().length), { timeout: 5000 })
    .toBeGreaterThan(0);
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

test.describe.serial('Journey J6: Obat Keras -> Live Chat -> Signed E-Rx -> KTP/Face KYC -> Path B Pickup Slip', () => {
  let db: pg.Client;
  let drAndiId = '';
  let budiId = '';
  let amoxicillinId = '';
  let paracetamolId = '';
  let savedDocState: { availability_status: string; break_blocked: boolean } | null = null;
  const savedBatchReserved = new Map<string, number>();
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

    const budiRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'budi.santoso@clinicfourteens.local' LIMIT 1`,
    );
    budiId = budiRes.rows[0]!.id;

    const prodRes = await db.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM products WHERE slug IN ('amoxicillin-500mg', 'paracetamol-500mg')`,
    );
    amoxicillinId = prodRes.rows.find((r) => r.slug === 'amoxicillin-500mg')!.id;
    paracetamolId = prodRes.rows.find((r) => r.slug === 'paracetamol-500mg')!.id;

    const batches = await db.query<{ id: string; reserved_quantity: number }>(
      `SELECT id, reserved_quantity FROM product_batches WHERE product_id = ANY($1::uuid[])`,
      [[amoxicillinId, paracetamolId]],
    );
    for (const b of batches.rows) savedBatchReserved.set(b.id, b.reserved_quantity);

    await db.query(
      `UPDATE doctor_profiles SET availability_status = 'ONLINE', break_blocked = false WHERE user_id = $1`,
      [drAndiId],
    );
    // Clear any prior test identity binding for Budi
    await db.query(`DELETE FROM kyc_verification_attempts WHERE user_id = $1`, [budiId]);
    await db.query(`DELETE FROM user_identity_bindings WHERE user_id = $1`, [budiId]);
  });

  test.afterAll(async () => {
    if (createdSessionIds.length > 0) {
      const rxRes = await db.query<{ id: string }>(
        `SELECT id FROM e_prescriptions WHERE consultation_session_id = ANY($1::uuid[])`,
        [createdSessionIds],
      );
      const rxIds = rxRes.rows.map((r) => r.id);
      if (rxIds.length > 0) {
        await db.query(`DELETE FROM cart_items WHERE prescription_id = ANY($1::uuid[])`, [rxIds]);
        await db.query(`DELETE FROM kyc_verification_attempts WHERE prescription_id = ANY($1::uuid[])`, [rxIds]);
        await db.query(`DELETE FROM e_prescriptions WHERE id = ANY($1::uuid[])`, [rxIds]);
      }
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
    await db.query(`DELETE FROM kyc_verification_attempts WHERE user_id = $1`, [budiId]);
    await db.query(`DELETE FROM user_identity_bindings WHERE user_id = $1`, [budiId]);
    await db.query(
      `DELETE FROM notifications WHERE user_id = $1 AND target_url LIKE '/account/prescriptions/%'`,
      [budiId],
    );
    for (const [batchId, reserved] of savedBatchReserved.entries()) {
      await db.query(`UPDATE product_batches SET reserved_quantity = $2 WHERE id = $1`, [
        batchId,
        reserved,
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

  test('completes Journey J6 end-to-end with webcam KYC, Path B QR slip, zero PII in QR, and axe-core clean', async ({
    browser,
    page,
  }, testInfo) => {
    const isDesktop = testInfo.project.name.includes('desktop');
    const viewportTag = isDesktop ? 'desktop' : 'mobile';

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    // 1. Customer signs in, inspects Obat Keras product, and starts discounted live chat
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.loginWithPassword('budi.santoso@clinicfourteens.local', 'ClinicFourteens#2026');
    await page.waitForURL(/\/account\/profile/);

    await page.goto('/pharmacy/amoxicillin-500mg');
    await expect(page.getByRole('button', { name: /add to cart/i })).toBeDisabled();

    const chatCheckout = new LiveChatCheckoutPage(page);
    await chatCheckout.goto({
      doctorId: drAndiId,
      type: 'OBAT_KERAS_PRODUCT',
      productId: amoxicillinId,
    });
    await chatCheckout.selectPaymentMethod('QRIS');
    await chatCheckout.proceedAndConfirmPaidFinality();
    const sessionId = await chatCheckout.completePayment();
    createdSessionIds.push(sessionId);

    // 2. Doctor logs in on DOCTOR_ORIGIN inside a second context, replies to start chat, and navigates outside chat to Rx issuance
    const doctorContext = await browser.newContext({
      viewport: isDesktop ? { width: 1440, height: 900 } : { width: 390, height: 844 },
      baseURL: DOCTOR_ORIGIN,
    });
    const doctorPage = await doctorContext.newPage();
    const docConsoleErrors: string[] = [];
    const docPageErrors: string[] = [];
    const docHydrationWarnings: string[] = [];
    attachErrorGuards(doctorPage, docConsoleErrors, docPageErrors, docHydrationWarnings);

    let pickupRefId = '';
    try {
      const docLogin = new DoctorLoginPage(doctorPage);
      await docLogin.loginAsDoctor('dr.andi@clinicfourteens.local', 'ClinicFourteens#2026');

      const docRoom = new LiveChatRoomPage(doctorPage);
      await docRoom.gotoDoctor(sessionId);
      await docRoom.sendMessage('Reviewing your antibiotic request now.');
      await expect(doctorPage.getByTestId('chat-countdown-timer')).toBeVisible();

      // Subtle outside-chat handoff button in sidebar / header
      const handoff = doctorPage.getByTestId('doctor-issue-rx-handoff').or(
        doctorPage.getByRole('link', { name: /Issue E-Prescription/i }),
      ).first();
      await expect(handoff).toBeVisible();
      await handoff.click();

      const rxIssuer = new DoctorRxIssuancePage(doctorPage);
      await expect(doctorPage).toHaveURL(new RegExp(`/prescriptions\\?consultationId=${sessionId}`));
      await rxIssuer.fillItem(0, {
        productId: amoxicillinId,
        qty: 1,
        dosageInstructions: 'Take 1 capsule 3x daily after meals for 7 days',
      });
      await rxIssuer.addItemRow();
      await rxIssuer.fillItem(1, {
        productId: paracetamolId,
        qty: 1,
        dosageInstructions: 'Take 1 tablet every 6 hours if fever occurs',
      });
      await rxIssuer.fillClinicalNotes('Complete the full course and stay hydrated.');

      await assertNoOverflow(doctorPage);
      await assertCleanCopy(doctorPage);
      await assertAxeClean(doctorPage);
      await doctorPage.screenshot({
        path: path.join(SCREENSHOT_DIR, `doctor-rx-issuance-${viewportTag}.png`),
        fullPage: true,
      });

      pickupRefId = await rxIssuer.submitAndConfirm();
      expect(docConsoleErrors).toEqual([]);
      expect(docPageErrors).toEqual([]);
      expect(docHydrationWarnings).toEqual([]);
    } finally {
      await doctorContext.close();
    }

    // 3. Look up issued Rx ID and verify Patient Wallet -> Prescription Detail -> KYC -> Path B Slip
    const rxRow = await db.query<{ id: string }>(
      `SELECT id FROM e_prescriptions WHERE pickup_ref_id = $1 LIMIT 1`,
      [pickupRefId],
    );
    const rxId = rxRow.rows[0]!.id;

    const rxDetailPage = new PrescriptionDetailPage(page);
    await rxDetailPage.goto(rxId);
    await rxDetailPage.expectVerifiedSignature();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);

    // Click Path B while unverified -> redirects to KYC page
    await page.getByTestId('path-b-pickup-slip').click();
    await expect(page).toHaveURL(new RegExp(`/account/prescriptions/${rxId}/kyc\\?next=pickup`));

    const kycPage = new KycVerificationPage(page);
    await kycPage.expectLoaded();
    await kycPage.enterNik(TEST_NIK);
    await kycPage.captureLiveCameraFrame();
    await kycPage.acceptConsent();

    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `rx-kyc-verification-${viewportTag}.png`),
      fullPage: true,
    });

    await kycPage.submitAndConfirm();

    // Back on Rx detail with KYC verified banner
    await expect(page).toHaveURL(new RegExp(`/account/prescriptions/${rxId}\\?kyc=passed`));
    await expect(page.getByTestId('kyc-passed-banner')).toBeVisible();

    // Activate Path B Offline Clinic Pickup Slip (double-confirmed)
    await page.getByTestId('path-b-pickup-slip').click();
    await confirmStandardModal(page, 'Activate Pickup Slip');

    await expect(page).toHaveURL(new RegExp(`/account/prescriptions/${rxId}/slip`));
    const slipResponse = await page.request.get(`/api/account/prescriptions/${rxId}/slip`);
    expect(slipResponse.status()).toBe(200);
    expect(slipResponse.headers()['cache-control']).toContain('no-store');

    const slipPage = new PickupSlipPage(page);
    await slipPage.expectActiveSlip(pickupRefId);
    await slipPage.expectZeroPiiInQrPayload([TEST_NIK, 'Budi', 'Santoso', 'budi.santoso']);

    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `rx-pickup-slip-${viewportTag}.png`),
      fullPage: true,
    });

    // Confirm Path A is permanently disabled back on Prescription Detail
    await rxDetailPage.goto(rxId);
    await expect(page.getByTestId('path-a-order-online')).toBeDisabled();
    await expect(page.getByTestId('view-pickup-slip-link')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(hydrationWarnings).toEqual([]);
  });
});
