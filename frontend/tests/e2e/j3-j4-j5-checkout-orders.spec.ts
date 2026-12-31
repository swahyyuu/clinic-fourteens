import crypto from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { CartPage } from '../pages/CartPage';
import { CheckoutPage } from '../pages/CheckoutPage';
import { LoginPage } from '../pages/LoginPage';
import { OrderDetailPage } from '../pages/OrderDetailPage';
import { PaymentModal } from '../pages/PaymentModal';
import { PrescriptionDetailPage } from '../pages/PrescriptionDetailPage';
import { ProductDetailPage } from '../pages/ProductDetailPage';
import { ReviewModal } from '../pages/ReviewModal';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

// Valid 1x1 solid PNG buffer (no external fixture file required)
const TINY_VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((i) => canonicalJsonStringify(i)).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(rec[k])}`).join(',')}}`;
}

function signRxSnapshot(payload: Record<string, unknown>): string {
  const raw = process.env.RX_SIGNING_PRIVATE_KEY_V1 ?? '';
  const pem = raw.includes('BEGIN PRIVATE KEY')
    ? raw
    : Buffer.from(raw, 'base64').toString('utf8');
  const privateKey = crypto.createPrivateKey(pem);
  const sig = crypto.sign(null, Buffer.from(canonicalJsonStringify(payload), 'utf8'), privateKey);
  return sig.toString('base64');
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

test.describe.serial('Journeys J3, J4, J5: Checkout, Orders, Reviews, Path A Rx & Doctor Badge', () => {
  let db: pg.Client;
  const cleanupOrderIds: string[] = [];
  const cleanupReviewIds: string[] = [];
  const cleanupRxIds: string[] = [];
  const cleanupConsultIds: string[] = [];
  let tempCouponId = '';
  let tempCouponCode = '';
  let drAndiId = '';
  let amoxicillinId = '';
  let vitaminCId = '';
  let savedBatches: Array<{ id: string; quantity: number; reserved_quantity: number }> = [];

  test.beforeAll(async () => {
    db = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await db.connect();

    const docRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'dr.andi@clinicfourteens.local' LIMIT 1`,
    );
    drAndiId = docRes.rows[0]!.id;

    const prods = await db.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM products WHERE slug IN ('amoxicillin-500mg', 'vitamin-c-500mg')`,
    );
    const bySlug = new Map(prods.rows.map((r) => [r.slug, r.id]));
    amoxicillinId = bySlug.get('amoxicillin-500mg')!;
    vitaminCId = bySlug.get('vitamin-c-500mg')!;

    const batchRes = await db.query<{ id: string; quantity: number; reserved_quantity: number }>(
      `SELECT pb.id, pb.quantity, pb.reserved_quantity
       FROM product_batches pb
       JOIN products p ON p.id = pb.product_id
       WHERE p.slug IN ('paracetamol-500mg', 'vitamin-c-500mg', 'amoxicillin-500mg')`,
    );
    savedBatches = batchRes.rows;

    tempCouponCode = `E2EOTC${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const cRes = await db.query<{ id: string }>(
      `INSERT INTO coupons (code, scope, discount_type, discount_value, max_discount_idr, min_otc_spend_idr, max_uses, per_user_limit, starts_at, ends_at, is_active)
       VALUES ($1, 'OTC_ONLY', 'PERCENTAGE', 10, 50000, 50000, 100, 10, now() - INTERVAL '1 hour', now() + INTERVAL '2 days', true)
       RETURNING id`,
      [tempCouponCode],
    );
    tempCouponId = cRes.rows[0]!.id;
  });

  test.afterAll(async () => {
    if (cleanupReviewIds.length > 0) {
      await db.query(`DELETE FROM product_reviews WHERE id = ANY($1::uuid[])`, [cleanupReviewIds]);
    }
    if (cleanupOrderIds.length > 0) {
      await db.query(`DELETE FROM payment_reconciliation_alerts WHERE target_id = ANY($1::uuid[])`, [
        cleanupOrderIds,
      ]);
      await db.query(`DELETE FROM payment_transactions WHERE target_id = ANY($1::uuid[])`, [
        cleanupOrderIds,
      ]);
      await db.query(`DELETE FROM coupon_redemptions WHERE order_id = ANY($1::uuid[])`, [
        cleanupOrderIds,
      ]);
      await db.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [cleanupOrderIds]);
    }
    if (cleanupRxIds.length > 0) {
      await db.query(`DELETE FROM e_prescriptions WHERE id = ANY($1::uuid[])`, [cleanupRxIds]);
    }
    if (cleanupConsultIds.length > 0) {
      await db.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
        cleanupConsultIds,
      ]);
    }
    if (tempCouponId) {
      await db.query(`DELETE FROM coupons WHERE id = $1`, [tempCouponId]);
    }
    for (const b of savedBatches) {
      await db.query(
        `UPDATE product_batches SET quantity = $2, reserved_quantity = $3 WHERE id = $1`,
        [b.id, b.quantity, b.reserved_quantity],
      );
    }
    await db.query(
      `UPDATE products p
       SET avg_rating = COALESCE((SELECT ROUND(AVG(rating)::numeric, 2) FROM product_reviews pr WHERE pr.product_id = p.id), 0),
           review_count = (SELECT COUNT(*)::int FROM product_reviews pr WHERE pr.product_id = p.id)
       WHERE p.id = $1`,
      [vitaminCId],
    );
    await db.end();
  });

  test('J3: OTC coupon checkout, Paid Finality, confirm received & verified .webp review', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const isMobile = testInfo.project.name === 'mobile-390x844';
    const customerEmail = isMobile
      ? 'siti.rahma@clinicfourteens.local'
      : 'budi.santoso@clinicfourteens.local';
    const tag = isMobile ? 'mobile' : 'desktop';
    const screenshotDir = '../tmp/wave-1.4-screenshots';

    const login = new LoginPage(page);
    const detail = new ProductDetailPage(page);
    const cart = new CartPage(page);
    const checkout = new CheckoutPage(page);
    const payment = new PaymentModal(page);
    const orderDetail = new OrderDetailPage(page);
    const reviewModal = new ReviewModal(page);

    await login.goto();
    await login.loginWithPassword(customerEmail, 'ClinicFourteens#2026');
    await page.waitForURL((url) => url.pathname === '/account/profile' || url.pathname === '/');

    await cart.goto();
    await cart.clearCartIfNonEmpty();

    // Add 2x Vitamin C (2 x Rp 25.000 = Rp 50.000)
    await detail.goto('vitamin-c-500mg');
    await detail.setQuantityAndAddToCart(2);

    await cart.goto();
    await cart.applyCoupon(tempCouponCode);
    await expect(page.getByTestId('cart-grand-subtotal')).toContainText('45.000');

    await cart.proceedToCheckout();
    await checkout.selectFulfillment(/Clinic Fourteens Self-Pickup/i);
    await checkout.selectPaymentMethod(/QRIS/i);
    await checkout.expectGrandTotalContains('45.000');
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: `${screenshotDir}/${tag}-checkout.png`, fullPage: false });

    await checkout.placeOrderAndConfirmPaidFinality(isMobile);
    await payment.expectSettlementVisible();
    await page.screenshot({ path: `${screenshotDir}/${tag}-payment-qris.png`, fullPage: false });
    await payment.completePayment();

    await page.waitForURL(/\/account\/orders\/[0-9a-f-]+$/);
    const orderId = page.url().split('/').pop()!;
    cleanupOrderIds.push(orderId);

    await orderDetail.expectStatus('PAID PROCESSING');
    await orderDetail.expectPaidFinalityNoCancelRefund();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: `${screenshotDir}/${tag}-order-paid.png`, fullPage: false });

    // Test setup transitions order to DELIVERED in DB (zero runtime bypass endpoints)
    await db.query(`UPDATE orders SET status = 'DELIVERED' WHERE id = $1`, [orderId]);
    await page.reload();
    await orderDetail.expectStatus('DELIVERED');

    await orderDetail.confirmOrderReceived();
    await orderDetail.expectStatus('COMPLETED');

    await orderDetail.openReviewModal();
    await reviewModal.submitVerifiedReview({
      rating: 5,
      comment: `Fresh sealed Vitamin C batch verified cleanly (${tag}).`,
      photoBuffer: { name: 'review.png', mimeType: 'image/png', buffer: TINY_VALID_PNG },
    });
    await expect(page.getByText('Reviewed (5/5)')).toBeVisible();

    const revRows = await db.query<{ id: string }>(
      `SELECT pr.id FROM product_reviews pr
       JOIN order_items oi ON oi.id = pr.order_item_id
       WHERE oi.order_id = $1`,
      [orderId],
    );
    for (const row of revRows.rows) cleanupReviewIds.push(row.id);

    // Verify .webp review photo renders cleanly on product detail (scroll to trigger LazySection)
    await detail.goto('vitamin-c-500mg');
    const reviewHeading = page.getByRole('heading', { name: 'Reviews', exact: true });
    await reviewHeading.scrollIntoViewIfNeeded();
    await expect(page.getByText(`Fresh sealed Vitamin C batch verified cleanly (${tag}).`)).toBeVisible();
    await expect(page.locator('img[src^="/api/public/reviews/media/"]').first()).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('J4: KYC-verified Ed25519 E-Prescription Path A cart lock, mixed-cart OTC coupon & CONSUMED_ONLINE', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const isMobile = testInfo.project.name === 'mobile-390x844';
    const customerEmail = isMobile
      ? 'siti.rahma@clinicfourteens.local'
      : 'budi.santoso@clinicfourteens.local';
    const tag = isMobile ? 'mobile' : 'desktop';
    const screenshotDir = '../tmp/wave-1.4-screenshots';

    const userRes = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1 LIMIT 1`, [
      customerEmail,
    ]);
    const patientId = userRes.rows[0]!.id;

    // Seed KYC-verified Ed25519 signed Obat Keras E-Prescription in test DB
    const consultRes = await db.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
       VALUES ($1, $2, 'OBAT_KERAS_DISCOUNTED', 35000, 'CLOSED_DUAL') RETURNING id`,
      [patientId, drAndiId],
    );
    const consultId = consultRes.rows[0]!.id;
    cleanupConsultIds.push(consultId);

    const snapshot = {
      patientId,
      doctor: {
        id: drAndiId,
        fullName: 'dr. Andi Wijaya',
        specialty: 'Dokter Umum',
        strNumber: '3111100123456701',
        sipNumber: 'SIP/C14/DU/2026/001',
      },
      items: [{ productId: amoxicillinId, prescribedQty: 1 }],
    };
    const sig = signRxSnapshot(snapshot);
    const rxRes = await db.query<{ id: string }>(
      `INSERT INTO e_prescriptions (
         pickup_ref_id, consultation_session_id, doctor_id, patient_id,
         has_obat_keras, clinical_notes, canonical_snapshot, signature_ed25519,
         signing_key_id, status, issued_at, expires_at, kyc_verified_at
       ) VALUES ($1,$2,$3,$4,true,'Finish full course as directed.',$5::jsonb,$6,'rx-v1','ISSUED_SIGNED',now(),now() + INTERVAL '7 days',now())
       RETURNING id`,
      [
        `RX-E2E-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        consultId,
        drAndiId,
        patientId,
        JSON.stringify(snapshot),
        sig,
      ],
    );
    const rxId = rxRes.rows[0]!.id;
    cleanupRxIds.push(rxId);

    await db.query(
      `INSERT INTO e_prescription_items (prescription_id, product_id, prescribed_qty, dosage_instructions)
       VALUES ($1, $2, 1, '3x1 capsule after meals for 5 days')`,
      [rxId, amoxicillinId],
    );

    const login = new LoginPage(page);
    const rxPage = new PrescriptionDetailPage(page);
    const detail = new ProductDetailPage(page);
    const cart = new CartPage(page);
    const checkout = new CheckoutPage(page);
    const payment = new PaymentModal(page);
    const orderDetail = new OrderDetailPage(page);

    await login.goto();
    await login.loginWithPassword(customerEmail, 'ClinicFourteens#2026');
    await page.waitForURL((url) => url.pathname === '/account/profile' || url.pathname === '/');

    await cart.goto();
    await cart.clearCartIfNonEmpty();

    await rxPage.goto(rxId);
    await rxPage.expectVerifiedSignature();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: `${screenshotDir}/${tag}-prescription.png`, fullPage: false });

    await rxPage.clickOrderOnline();
    await page.waitForURL('**/cart');
    await expect(page.getByText('E-Prescription Locked')).toBeVisible();
    // Increase button on locked Rx item must be disabled
    await expect(
      page.getByRole('button', { name: 'Increase quantity of Amoxicillin 500mg' }),
    ).toBeDisabled();

    // Add companion OTC (2x Vitamin C = Rp 50.000) alongside Amoxicillin (Rp 28.000)
    await detail.goto('vitamin-c-500mg');
    await detail.setQuantityAndAddToCart(2);

    await cart.goto();
    await cart.applyCoupon(tempCouponCode);
    // 10% of Rp 50.000 OTC ONLY = Rp 5.000 -> total Rp 73.000 (NOT Rp 70.200)
    await expect(page.getByTestId('cart-grand-subtotal')).toContainText('73.000');

    await cart.proceedToCheckout();
    await checkout.selectFulfillment(/Clinic Fourteens Self-Pickup/i);
    await checkout.selectPaymentMethod(/QRIS/i);
    await checkout.expectGrandTotalContains('73.000');
    await checkout.placeOrderAndConfirmPaidFinality(isMobile);
    await payment.completePayment();

    await page.waitForURL(/\/account\/orders\/[0-9a-f-]+$/);
    cleanupOrderIds.push(page.url().split('/').pop()!);
    await orderDetail.expectStatus('PAID PROCESSING');

    // Verify E-Prescription became CONSUMED_ONLINE and Path B permanently disabled
    await rxPage.goto(rxId);
    await rxPage.expectConsumedOnlinePathBDisabled();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('J5: Doctor cannot log in on shop.* (host isolation) while customer completes personal OTC checkout via SwipeToConfirm', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const isMobile = testInfo.project.name === 'mobile-390x844';
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        if (msg.text().includes('401') || msg.text().includes('403')) return;
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const login = new LoginPage(page);
    const detail = new ProductDetailPage(page);
    const cart = new CartPage(page);
    const checkout = new CheckoutPage(page);
    const payment = new PaymentModal(page);
    const orderDetail = new OrderDetailPage(page);

    // Doctor accounts are strictly isolated to doctor.* and rejected on shop.*/login
    await login.goto();
    await login.loginWithPassword('dr.andi@clinicfourteens.local', 'ClinicFourteens#2026');
    await expect(page).toHaveURL(/\/login/);

    const customerEmail = isMobile
      ? 'siti.rahma@clinicfourteens.local'
      : 'budi.santoso@clinicfourteens.local';
    await login.loginWithPassword(customerEmail, 'ClinicFourteens#2026');
    await page.waitForURL((url) => url.pathname === '/account/profile' || url.pathname === '/');

    await cart.goto();
    await cart.clearCartIfNonEmpty();

    await detail.goto('paracetamol-500mg');
    await detail.setQuantityAndAddToCart(1);

    await checkout.goto();
    await checkout.selectFulfillment(/Clinic Fourteens Self-Pickup/i);
    await checkout.selectPaymentMethod(/BCA Virtual Account/i);
    await checkout.placeOrderAndConfirmPaidFinality(isMobile);
    await payment.completePayment();

    await page.waitForURL(/\/account\/orders\/[0-9a-f-]+$/);
    cleanupOrderIds.push(page.url().split('/').pop()!);
    await orderDetail.expectStatus('PAID PROCESSING');
    await orderDetail.expectPaidFinalityNoCancelRefund();
    await assertNoOverflow(page);
    await assertCleanCopy(page);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
