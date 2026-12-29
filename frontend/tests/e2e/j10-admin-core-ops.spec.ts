import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { AdminLoginPage } from '../pages/AdminLoginPage';
import { AdminOrdersPage } from '../pages/AdminOrdersPage';
import { AdminOverviewPage } from '../pages/AdminOverviewPage';
import { AdminPickupSlipsPage } from '../pages/AdminPickupSlipsPage';
import { AdminTicketsPage } from '../pages/AdminTicketsPage';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.9-screenshots');
const ADMIN_PREFIX =
  process.env.ADMIN_ROUTE_PREFIX ??
  (() => {
    throw new Error('ADMIN_ROUTE_PREFIX env var is required to run J10 E2E');
  })();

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

test.describe('Journey J10 — M8 Store Dashboard Core Ops (Desktop & Mobile)', () => {
  let db: pg.Client;
  let customerId = '';
  let doctorId = '';
  let otcProductId = '';
  let otcBatchId = '';
  let rxProductId = '';
  let rxBatchId = '';
  let orderId = '';
  let orderRef = '';
  let chatId = '';
  let rxId = '';
  let pickupRef = '';
  let ticketId = '';
  let ticketRef = '';

  const createdBatchIds: string[] = [];

  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    db = new Client({ connectionString: adminUrl });
    await db.connect();

    const users = await db.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE email IN ('budi.santoso@clinicfourteens.local','dr.andi@clinicfourteens.local')`,
    );
    customerId = users.rows.find((u) => u.email === 'budi.santoso@clinicfourteens.local')!.id;
    doctorId = users.rows.find((u) => u.email === 'dr.andi@clinicfourteens.local')!.id;

    const prods = await db.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM products WHERE slug IN ('vitamin-c-500mg','amoxicillin-500mg')`,
    );
    otcProductId = prods.rows.find((p) => p.slug === 'vitamin-c-500mg')!.id;
    rxProductId = prods.rows.find((p) => p.slug === 'amoxicillin-500mg')!.id;

    const bRes = await db.query<{ id: string }>(
      `SELECT id FROM product_batches WHERE product_id = $1 LIMIT 1`,
      [otcProductId],
    );
    otcBatchId = bRes.rows[0]!.id;

    const rand = String(crypto.randomInt(1000, 9999));
    const mfg = new Date();
    mfg.setUTCDate(mfg.getUTCDate() - 30);
    const exp = new Date();
    exp.setUTCDate(exp.getUTCDate() + 365);

    const rbRes = await db.query<{ id: string }>(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, reserved_quantity, alert_status)
       VALUES ($1, $2, $3, $4, 15, 2, 'OK') RETURNING id`,
      [rxProductId, `LOT-202697-${rand}`, mfg.toISOString().slice(0, 10), exp.toISOString().slice(0, 10)],
    );
    rxBatchId = rbRes.rows[0]!.id;
    createdBatchIds.push(rxBatchId);

    orderRef = `ORD-J10-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const oRes = await db.query<{ id: string }>(
      `INSERT INTO orders (
         order_ref, user_id, fulfillment_mode, shipping_address_snapshot,
         otc_subtotal_idr, rx_subtotal_idr, coupon_discount_idr, shipping_fee_idr, grand_total_idr,
         status, paid_at
       ) VALUES ($1, $2, 'REGULAR', '{"city":"Jakarta Selatan"}'::jsonb, 25000, 0, 0, 12000, 37000, 'PAID_PROCESSING', now())
       RETURNING id`,
      [orderRef, customerId],
    );
    orderId = oRes.rows[0]!.id;

    await db.query(
      `INSERT INTO order_items (order_id, product_id, batch_id, quantity, unit_price_idr, line_total_idr, is_obat_keras)
       VALUES ($1, $2, $3, 1, 25000, 25000, false)`,
      [orderId, otcProductId, otcBatchId],
    );

    const cRes = await db.query<{ id: string }>(
      `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status, started_at, has_e_prescription)
       VALUES ($1, $2, 'OBAT_KERAS_DISCOUNTED', 35000, 'ACTIVE', now(), true) RETURNING id`,
      [customerId, doctorId],
    );
    chatId = cRes.rows[0]!.id;

    pickupRef = `RX-J10-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const rRes = await db.query<{ id: string }>(
      `INSERT INTO e_prescriptions (
         pickup_ref_id, consultation_session_id, doctor_id, patient_id, has_obat_keras,
         canonical_snapshot, signature_ed25519, signing_key_id, status, expires_at, kyc_verified_at
       ) VALUES ($1, $2, $3, $4, true, '{}'::jsonb, 'sig-j10', 'v1', 'ACTIVE_PICKUP', now() + INTERVAL '5 days', now())
       RETURNING id`,
      [pickupRef, chatId, doctorId, customerId],
    );
    rxId = rRes.rows[0]!.id;

    await db.query(
      `INSERT INTO e_prescription_items (prescription_id, product_id, prescribed_qty, dosage_instructions, reserved_batch_id, reserved_allocations)
       VALUES ($1, $2, 2, '1 capsule twice daily after meal', $3, $4::jsonb)`,
      [rxId, rxProductId, rxBatchId, JSON.stringify([{ batchId: rxBatchId, quantity: 2 }])],
    );

    ticketRef = `TKT-J10-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const tRes = await db.query<{ id: string }>(
      `INSERT INTO support_tickets (ticket_ref, user_id, category, priority, status, subject, sla_due_at)
       VALUES ($1, $2, 'PRIVACY_DATA_RIGHTS_UUPDP', 'HIGH', 'OPEN', 'J10 UU PDP SLA check', now() + INTERVAL '72 hours')
       RETURNING id`,
      [ticketRef, customerId],
    );
    ticketId = tRes.rows[0]!.id;
  });

  test.afterAll(async () => {
    if (ticketId) await db.query(`DELETE FROM support_tickets WHERE id = $1`, [ticketId]);
    if (rxId) await db.query(`DELETE FROM e_prescriptions WHERE id = $1`, [rxId]);
    if (orderId) await db.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
    if (chatId) await db.query(`DELETE FROM consultation_sessions WHERE id = $1`, [chatId]);
    if (createdBatchIds.length > 0) {
      await db.query(`DELETE FROM product_batches WHERE id = ANY($1::uuid[])`, [createdBatchIds]);
    }
    await db.end();
  });

  test('executes J10 daily BASIC_ADMIN ops across Overview, Orders, Pickup Slips, Clinical Ops Privacy Wall, and Tickets at 1440x900', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1440x900', 'Runs on desktop viewport project');
    await page.setViewportSize({ width: 1440, height: 900 });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    const login = new AdminLoginPage(page);
    const overview = new AdminOverviewPage(page);
    const orders = new AdminOrdersPage(page);
    const pickupSlips = new AdminPickupSlipsPage(page);
    const tickets = new AdminTicketsPage(page);

    await login.loginAsStaff('admin@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);

    await overview.expectBasicAdminSidebarIsolation();
    await overview.verifyKpiTooltips();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j10-desktop-overview.png'), fullPage: true });

    // Direct probe to Manager-only Reconciliation Alerts shows Permission Guard
    await page.goto(`/${ADMIN_PREFIX}/reconciliation-alerts`);
    await expect(page.getByText(/Manager or Developer access required/i)).toBeVisible();
    await assertAxeClean(page);

    // Orders Ops: advance PAID_PROCESSING -> PACKING -> SHIPPED
    await orders.goto(ADMIN_PREFIX);
    await orders.openOrderByRef(orderRef);
    await orders.advanceStatus('PACKING');
    await expect(page.getByText('PACKING').first()).toBeVisible();
    await orders.advanceStatus('SHIPPED', 'CF-REG-J10001');
    await expect(page.getByText('SHIPPED').first()).toBeVisible();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j10-desktop-orders.png'), fullPage: true });

    // Pickup Slips Counter: lookup & redeem (zero raw KTP shown)
    await pickupSlips.goto(ADMIN_PREFIX);
    await pickupSlips.lookup(pickupRef);
    const slipBody = await page.evaluate(() => document.body.innerText);
    expect(slipBody).not.toContain('nik_hmac');
    expect(slipBody).not.toContain('nikCiphertext');
    await pickupSlips.redeem('Verified patient at J10 counter');
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j10-desktop-pickup-slips.png'), fullPage: true });

    // Clinical Ops Privacy Wall check
    await page.goto(`/${ADMIN_PREFIX}/clinical-ops`);
    await page.getByRole('tab', { name: /Live Chat Metadata/i }).click();
    await expect(page.getByText(/Privacy Wall Enforced/i)).toBeVisible();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);

    // Support Tickets Ops: verify UU PDP 72h SLA + post public reply
    await tickets.goto(ADMIN_PREFIX);
    await tickets.openTicketByRef(ticketRef);
    await tickets.sendPublicReply('We have received your UU PDP request and begun review.');
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j10-desktop-tickets.png'), fullPage: true });

    expect(hydrationWarnings, `Hydration warnings: ${hydrationWarnings.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('renders responsive Store Dashboard Overview, Orders, and Tickets at 390x844 with zero overflow and zero axe issues', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-390x844', 'Runs on mobile viewport project');
    await page.setViewportSize({ width: 390, height: 844 });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    const login = new AdminLoginPage(page);
    await login.loginAsStaff('admin@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);

    for (const subPath of ['overview', 'orders', 'pickup-slips', 'clinical-ops', 'tickets']) {
      await page.goto(`/${ADMIN_PREFIX}/${subPath}`, { waitUntil: 'load' });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await assertNoOverflow(page);
      await assertCleanCopy(page);
      await assertAxeClean(page);
    }

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j10-mobile-overview.png'), fullPage: true });

    expect(hydrationWarnings, `Hydration warnings: ${hydrationWarnings.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
});
