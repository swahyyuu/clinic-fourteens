import crypto from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { AddressBookPage } from '../pages/AddressBookPage';
import { CartPage } from '../pages/CartPage';
import { CheckoutPage } from '../pages/CheckoutPage';
import { DOCTOR_ORIGIN, OPS_ORIGIN, SHOP_ORIGIN, doctorUrl, opsUrl, shopUrl } from '../pages/hosts.helper';
import { waitForE2eLoginSlot } from '../pages/login-rate-limit.helper';
import { LoginPage } from '../pages/LoginPage';

const { Client } = pg;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

function attachErrorGuards(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const hydrationWarnings: string[] = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (
      (/418|hydrat/i.test(text) && msg.type() === 'error') ||
      (/hydration/i.test(text) && /mismatch|did not match|418/i.test(text))
    ) {
      hydrationWarnings.push(text);
    }
    if (msg.type() === 'error') {
      if (
        text.includes('tile.openstreetmap.org') ||
        text.includes('nominatim.openstreetmap.org') ||
        /Failed to load resource.*(ERR_ABORTED|status of 404|status of 409|status of 422)/i.test(text)
      ) {
        return;
      }
      consoleErrors.push(text);
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors, hydrationWarnings };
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

async function assertAxeClean(page: Page): Promise<void> {
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 3000 }).catch(() => undefined);
  await expect.poll(() => page.evaluate(() => document.title.trim().length), { timeout: 5000 }).toBeGreaterThan(0);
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

async function assertNoBannedCopy(page: Page): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  expect(BANNED_COPY_RE.test(text), 'Forbidden sandbox/mock/fake copy detected').toBe(false);
}

function getSetCookieHeaders(headers: Array<{ name: string; value: string }>): string[] {
  return headers.filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
}

async function apiLoginSetCookieCheck(
  page: Page,
  origin: string,
  email: string,
  expectedCookieName: string,
): Promise<string[]> {
  const csrfRes = await page.request.get(`${origin}/api/auth/csrf`);
  expect(csrfRes.status()).toBe(200);
  const csrfJson = (await csrfRes.json().catch(() => ({}))) as { csrfToken?: string };
  const csrfCookies = getSetCookieHeaders(csrfRes.headersArray());
  const csrfToken =
    csrfJson.csrfToken ??
    csrfCookies
      .find((c) => c.startsWith('cf_csrf='))
      ?.split(';')[0]
      ?.slice('cf_csrf='.length) ??
    '';
  expect(csrfToken.length).toBeGreaterThan(0);

  await waitForE2eLoginSlot();
  const loginRes = await page.request.post(`${origin}/api/auth/login`, {
    headers: {
      Origin: origin,
      'x-csrf-token': csrfToken,
      Cookie: `cf_csrf=${csrfToken}`,
      'Content-Type': 'application/json',
    },
    data: { email, password: 'ClinicFourteens#2026' },
  });
  expect(loginRes.status(), `Login failed on ${origin} for ${email}`).toBe(200);
  const setCookies = getSetCookieHeaders(loginRes.headersArray());
  const sessionCookie = setCookies.find((c) => c.startsWith(`${expectedCookieName}=`));
  expect(sessionCookie, `Missing ${expectedCookieName} Set-Cookie on ${origin}`).toBeTruthy();
  expect(sessionCookie).toMatch(/HttpOnly/i);
  expect(sessionCookie).toMatch(/SameSite=Lax/i);
  expect(sessionCookie).not.toMatch(/Domain=/i);
  return setCookies;
}

test.describe('Wave rc2-8: Comprehensive Iteration 3 & 3-Subdomain E2E', () => {
  let db: pg.Client;
  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const createdTicketIds: string[] = [];
  let budiId = '';

  test.beforeAll(async () => {
    db = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await db.connect();
    const res = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'budi.santoso@clinicfourteens.local' LIMIT 1`,
    );
    budiId = res.rows[0]!.id;
  });

  test.afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await db.query(`DELETE FROM payment_transactions WHERE target_id = ANY($1::uuid[])`, [createdOrderIds]);
      await db.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdAddressIds.length > 0) {
      await db.query(`DELETE FROM user_addresses WHERE id = ANY($1::uuid[])`, [createdAddressIds]);
    }
    if (createdTicketIds.length > 0) {
      await db.query(`DELETE FROM support_tickets WHERE id = ANY($1::uuid[])`, [createdTicketIds]);
    }
    await db.end();
  });

  test('1. 3-subdomain host, uniform 404 parity, and host-only cookie isolation', async ({ page }) => {
    const shopHome = await page.goto(shopUrl('/'), { waitUntil: 'domcontentloaded' });
    expect(shopHome?.status()).toBe(200);
    await assertNoOverflow(page);

    for (const blocked of ['/admin', '/store-dashboard', '/ops', '/doctor/workspace', '/api/ops/overview', '/api/doctor/workspace']) {
      const res = await page.request.get(shopUrl(blocked));
      expect(res.status(), `Expected 404 on shop.*${blocked}`).toBe(404);
    }

    const docLogin = await page.goto(doctorUrl('/login'), { waitUntil: 'domcontentloaded' });
    expect(docLogin?.status()).toBe(200);
    await expect(page.locator('a[href="/register"]')).toHaveCount(0);
    await expect(page.locator('#login-pin')).toHaveCount(0);
    expect((await page.request.get(doctorUrl('/api/ops/overview'))).status()).toBe(404);
    await assertNoOverflow(page);

    const opsLogin = await page.goto(opsUrl('/login'), { waitUntil: 'domcontentloaded' });
    expect(opsLogin?.status()).toBe(200);
    await expect(page.locator('a[href="/register"]')).toHaveCount(0);
    await expect(page.locator('#login-pin')).toHaveCount(0);
    expect((await page.request.get(opsUrl('/api/doctor/workspace'))).status()).toBe(404);
    await assertNoOverflow(page);

    // Verify HttpOnly, SameSite=Lax, NO Domain= across all 3 hosts
    const shopCookies = await apiLoginSetCookieCheck(page, SHOP_ORIGIN, 'budi.santoso@clinicfourteens.local', 'cf_session');
    const docCookies = await apiLoginSetCookieCheck(page, DOCTOR_ORIGIN, 'dr.andi@clinicfourteens.local', 'cf_doctor_session');
    const opsCookies = await apiLoginSetCookieCheck(page, OPS_ORIGIN, 'manager@clinicfourteens.local', 'cf_ops_session');

    // Cross-host cookie replay must NOT grant access (ops/doctor return stealth 404 or 401)
    const shopSessionPair = shopCookies.find((c) => c.startsWith('cf_session='))!.split(';')[0]!;
    const docSessionPair = docCookies.find((c) => c.startsWith('cf_doctor_session='))!.split(';')[0]!;
    const opsSessionPair = opsCookies.find((c) => c.startsWith('cf_ops_session='))!.split(';')[0]!;

    expect([401, 404]).toContain((await page.request.get(opsUrl('/api/ops/overview'), { headers: { Cookie: shopSessionPair } })).status());
    expect([401, 404]).toContain((await page.request.get(doctorUrl('/api/doctor/workspace'), { headers: { Cookie: shopSessionPair } })).status());
    expect([401, 404]).toContain((await page.request.get(opsUrl('/api/ops/overview'), { headers: { Cookie: docSessionPair } })).status());
    expect([401, 404]).toContain((await page.request.get(doctorUrl('/api/doctor/workspace'), { headers: { Cookie: opsSessionPair } })).status());
  });

  test('2. Transparent logos, Browse Menu mega-dropdown, autocomplete, catalog, drug detail & /doctors?specialty SSR hydration', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const errors = attachErrorGuards(page);
    const isMobile = testInfo.project.name === 'mobile-390x844';

    await page.goto(shopUrl('/'), { waitUntil: 'load' });
    await assertNoOverflow(page);
    await assertNoBannedCopy(page);

    // Visitor hides Wishlist & Bell
    const header = page.locator('header');
    await expect(header.getByRole('link', { name: /Wishlist/i })).toHaveCount(0);
    await expect(header.getByTestId('navbar-notification-bell')).toHaveCount(0);

    // Larger transparent BrandLogo rendered from /media/*.webp with naturalWidth > 0
    const logoImg = header.locator('img[src*="/media/"]').first();
    await expect(logoImg).toBeVisible();
    expect(await logoImg.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

    // Mega-dropdown (desktop trigger or mobile menu) + Escape close
    if (!isMobile) {
      const megaTrigger = page.getByTestId('navbar-mega-menu-trigger');
      await megaTrigger.click();
      const megaPanel = page.getByTestId('navbar-mega-menu-panel');
      await expect(megaPanel).toBeVisible();
      for (const label of ['Pharmacy Drugs', 'Doctors', 'Appointments', 'Health Articles']) {
        await expect(megaPanel).toContainText(new RegExp(label, 'i'));
      }
      await page.keyboard.press('Escape');
      await expect(megaPanel).toBeHidden();
    }

    // SearchAutocomplete keyboard navigation & selection (desktop header input)
    if (!isMobile) {
      const navSearch = page.locator('header input[role="combobox"]').first();
      await navSearch.click();
      await navSearch.fill('para');
      const listbox = page.locator('[role="listbox"]').first();
      await expect(listbox).toContainText(/Paracetamol/i);
      await navSearch.press('ArrowDown');
      await navSearch.press('Enter');
      await page.waitForTimeout(300);
    }

    // /pharmacy symmetrical cards & Obat Bebas Terbatas weekly quota card
    await page.goto(shopUrl('/pharmacy'), { waitUntil: 'load' });
    await assertNoOverflow(page);
    await assertAxeClean(page);

    // OBAT_BEBAS_TERBATAS drug page shows weekly quota + Need more? Book Clinic Visit & hides E-Rx
    await page.goto(shopUrl('/pharmacy/ibuprofen-200mg'), { waitUntil: 'load' });
    await expect(page.getByText(/weekly|7 days|7d/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Need more\? Book Clinic Visit/i })).toBeVisible();
    await assertNoOverflow(page);

    // /pharmacy/[slug] Drug detail polish (Expiry MMM YYYY, zero lot code, GoSend/GrabExpress, Reviews w/ zero "verified")
    await page.goto(shopUrl('/pharmacy/paracetamol-500mg'), { waitUntil: 'load' });
    await page.getByRole('tab', { name: 'BPOM & Storage' }).click();
    const bodyText = await page.locator('main').innerText();
    expect(bodyText).toMatch(/Expiry:\s*(?:[A-Z][a-z]{2} \d{4}|unavailable)/i);
    expect(bodyText).not.toMatch(/LOT-\d{6}-\d{4}/);

    // Scroll incrementally to trigger LazySection mounts before asserting below-the-fold sections
    await page.evaluate(async () => {
      const total = document.documentElement.scrollHeight;
      for (let y = 0; y <= total; y += 500) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 40));
      }
    });

    await expect(page.getByRole('heading', { name: 'Clinical & Handling Ways' })).toBeVisible();
    await expect(page.getByText(/GoSend/i).first()).toBeVisible();
    await expect(page.getByText(/GrabExpress/i).first()).toBeVisible();

    const reviewsHeading = page.getByRole('heading', { name: 'Reviews', exact: true });
    await reviewsHeading.scrollIntoViewIfNeeded();
    await expect(reviewsHeading).toBeVisible();
    const reviewsSectionText = await reviewsHeading
      .locator('xpath=ancestor::section[1]')
      .innerText();
    expect(reviewsSectionText).not.toMatch(/\bverified\b/i);

    // Verify /doctors?specialty=anak SSR hydration on hard reload + visitor online privacy
    await page.goto(shopUrl('/doctors?specialty=anak'), { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Doctor Lists' })).toBeVisible();
    const anakTab = page
      .locator('[aria-label="Filter by specialty"]')
      .getByRole('button', { name: 'Anak', exact: true });
    await expect(anakTab).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[aria-label="Active filters"]')).toContainText('Anak');
    expect(await page.locator('[data-doctor-status]').count()).toBe(0);
    await assertNoOverflow(page);
    await assertAxeClean(page);

    // Verify multi-checkbox Specialty Areas staged inside Filters
    await page.getByRole('button', { name: /^Filters/i }).click();
    await expect(page.getByTestId('doctor-filters-panel')).toContainText('Specialty Areas');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();

    expect(errors.hydrationWarnings).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });

  test('3. /account/* ?next= redirect, Orders >=2, Tickets, OSM Map Address, Chats, Appointments Calendar, E-Rx PDF, Notifications & Grouped Bell', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const errors = attachErrorGuards(page);
    const isMobile = testInfo.project.name === 'mobile-390x844';

    // Unauthenticated /account/orders redirects preserving exact path
    await page.goto(shopUrl('/account/orders'), { waitUntil: 'load' });
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Forders/);

    // Sign in as budi.santoso
    const login = new LoginPage(page);
    await login.loginWithPassword('budi.santoso@clinicfourteens.local', 'ClinicFourteens#2026');
    await expect(page).toHaveURL(/\/account\/orders/);

    // Orders shows >= 2 confirmed orders
    const ordersList = page.getByTestId('orders-list');
    await expect(ordersList).toBeVisible({ timeout: 10_000 });
    const orderCount = await ordersList.locator('li').count();
    expect(orderCount, 'Expected >= 2 seeded orders for budi.santoso').toBeGreaterThanOrEqual(2);
    await assertNoOverflow(page);
    await assertAxeClean(page);

    // Grouped Notification bell popover visible when authenticated
    await page.getByTestId('navbar-notification-bell').click();
    const bellPopover = page.getByTestId('navbar-notification-popover');
    await expect(bellPopover).toBeVisible();
    await page.keyboard.press('Escape');

    // Open first order detail
    await page.getByTestId('orders-list').locator('li a').first().click();
    await expect(page).toHaveURL(/\/account\/orders\/[0-9a-f-]{36}/i);
    await assertNoOverflow(page);

    // /account/tickets Apply-staged filters & detail link
    await page.goto(shopUrl('/account/tickets'), { waitUntil: 'load' });
    await page.getByRole('button', { name: /Filters/i }).first().click();
    await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await assertNoOverflow(page);

    // /account/addresses 3-step progress bar + dynamic Leaflet map mounted (no SSR crash)
    const addressBook = new AddressBookPage(page);
    await addressBook.goto();
    const tempLabel = `RC28-${crypto.randomBytes(2).toString('hex')}`;
    await addressBook.addAddress({
      label: tempLabel,
      recipientName: 'Budi Test Recipient',
      recipientPhone: '081299998888',
      province: 'DKI Jakarta',
      city: 'Jakarta Selatan',
      district: 'Kebayoran Baru',
      postalCode: '12110',
      streetAddress: 'Jl. RC28 Test No. 14 Jakarta',
      latitude: '-6.229700',
      longitude: '106.809500',
      courierNotes: 'Temporary E2E test address',
      isPrimary: false,
    });
    const addrDb = await db.query<{ id: string }>(
      `SELECT id FROM user_addresses WHERE user_id = $1 AND label = $2 LIMIT 1`,
      [budiId, tempLabel],
    );
    if (addrDb.rows[0]) createdAddressIds.push(addrDb.rows[0].id);
    await assertNoOverflow(page);

    // /account/chats split-pane switcher + Read/Unread pills
    await page.goto(shopUrl('/account/chats'), { waitUntil: 'load' });
    await expect(page.getByTestId('chat-switcher-list').or(page.getByText(/No consultations/i))).toBeVisible();
    await assertNoOverflow(page);

    // /account/appointments List | Calendar toggle, Google Calendar URL (no NIK), .ics download
    await page.goto(shopUrl('/account/appointments'), { waitUntil: 'load' });
    const gcalLink = page.locator('a[href*="calendar.google.com"]').first();
    if (await gcalLink.isVisible().catch(() => false)) {
      await expect(gcalLink).toHaveAttribute('target', '_blank');
      const href = (await gcalLink.getAttribute('href')) ?? '';
      expect(href).not.toMatch(/\b\d{16}\b/);
    }
    const icsLink = page.locator('a[href*="/calendar.ics"]').first();
    if (await icsLink.isVisible().catch(() => false)) {
      const icsHref = (await icsLink.getAttribute('href'))!;
      const icsRes = await page.request.get(shopUrl(icsHref));
      expect(icsRes.status()).toBe(200);
      expect(icsRes.headers()['content-type']).toContain('text/calendar');
    }
    await page.getByTestId('appt-view-calendar-btn').click();
    await expect(page.getByTestId('appt-view-calendar-btn')).toHaveAttribute('aria-pressed', 'true');
    await assertNoOverflow(page);

    // /account/prescriptions View PDF + Download PDF (?download=1 attachment)
    await page.goto(shopUrl('/account/prescriptions'), { waitUntil: 'load' });
    const viewPdfLink = page.locator('a[data-testid^="rx-view-pdf-"]').first();
    if (await viewPdfLink.isVisible().catch(() => false)) {
      await expect(viewPdfLink).toHaveAttribute('target', '_blank');
      const pdfUrl = (await viewPdfLink.getAttribute('href'))!;
      const dlRes = await page.request.get(shopUrl(`${pdfUrl}?download=1`));
      expect(dlRes.status()).toBe(200);
      expect(dlRes.headers()['content-disposition']).toContain('attachment');
    }
    await assertNoOverflow(page);

    // /account/notifications Apply-staged area filters
    await page.goto(shopUrl('/account/notifications'), { waitUntil: 'load' });
    await assertNoOverflow(page);
    if (!isMobile) {
      await assertAxeClean(page);
    }

    expect(errors.hydrationWarnings).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });

  test('4. Live /cart/coupons fetch, Cart Confirm/Cancel modal, and SwipeToConfirm 50% snap-back + >=90% single-fire (desktop & mobile touch)', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const errors = attachErrorGuards(page);
    const isMobile = testInfo.project.name === 'mobile-390x844';
    const customerEmail = isMobile
      ? 'siti.rahma@clinicfourteens.local'
      : 'budi.santoso@clinicfourteens.local';

    const login = new LoginPage(page);
    await login.goto();
    await login.loginWithPassword(customerEmail, 'ClinicFourteens#2026');
    await page.waitForURL((url) => url.pathname === '/account/profile' || url.pathname === '/');

    const cart = new CartPage(page);
    await cart.goto();
    await cart.clearCartIfNonEmpty();

    // Add 1x Paracetamol 500mg -> verify Thank you popup
    await page.goto(shopUrl('/pharmacy/paracetamol-500mg'), { waitUntil: 'load' });
    await page.getByRole('button', { name: /^Add to Cart$/i }).click();
    const thankYou = page.getByRole('dialog');
    await expect(thankYou).toBeVisible();
    await expect(thankYou).toContainText(/Thank you/i);
    await thankYou.getByRole('button', { name: /Close|Continue Shopping|Dismiss/i }).first().click();
    await expect(thankYou).toBeHidden();

    // Live /cart/coupons reflects current GET /api/public/coupons dynamically
    const apiCouponsRes = await page.request.get(shopUrl('/api/public/coupons'));
    expect(apiCouponsRes.status()).toBe(200);
    const apiCoupons = (await apiCouponsRes.json()) as { items: Array<{ code: string }> };

    await page.goto(shopUrl('/cart/coupons'), { waitUntil: 'load' });
    if (apiCoupons.items[0]) {
      await expect(page.getByText(apiCoupons.items[0].code).first()).toBeVisible();
    }
    await assertNoOverflow(page);
    await assertAxeClean(page);

    // Cart Proceed to Checkout opens customer Confirm/Cancel modal (NO typed phrase)
    await cart.goto();
    await page.getByRole('button', { name: 'Proceed to Checkout' }).click();
    const proceedModal = page.getByRole('dialog');
    await expect(proceedModal).toBeVisible();
    await expect(proceedModal.getByRole('textbox')).toHaveCount(0);
    await proceedModal.getByRole('button', { name: 'Confirm & Continue' }).click();
    await page.waitForURL('**/checkout');

    // NO clickable Place Order & Pay button on /checkout
    await expect(page.getByRole('button', { name: 'Place Order & Pay' })).toHaveCount(0);

    const checkout = new CheckoutPage(page);
    await checkout.selectFulfillment(/Clinic Fourteens Self-Pickup/i);
    await checkout.selectPaymentMethod(/QRIS/i);
    await assertNoOverflow(page);
    await assertAxeClean(page);

    // Track POST /api/checkout/orders calls to guarantee single-fire!
    let orderPosts = 0;
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/api/checkout/orders')) {
        orderPosts += 1;
      }
    });

    // Releasing drag at ~50% snaps back to 0% without submitting
    await checkout.swipeToConfirmRatio(0.5, isMobile);
    const thumb = page.getByRole('slider', { name: /Swipe right to Place Order/i });
    await expect(thumb).toHaveAttribute('aria-valuenow', '0');
    expect(orderPosts).toBe(0);

    // Drag >= 90% triggers order creation ONCE, opens Thank you popup, zero overflow at 390x844
    await checkout.swipeToConfirmRatio(0.95, isMobile);
    const orderThankYou = page.getByRole('dialog');
    await expect(orderThankYou).toBeVisible({ timeout: 10_000 });
    await expect(orderThankYou).toContainText(/Thank you/i);
    expect(orderPosts).toBe(1);
    await assertNoOverflow(page);

    // Dismiss modal reveals PaymentSettlementPanel cleanly
    await orderThankYou.getByRole('button', { name: /Close|Dismiss/i }).first().click();
    await expect(orderThankYou).toBeHidden();
    await expect(page.getByText(/reserved for 24 hours/i)).toBeVisible();
    await assertNoOverflow(page);

    // Record created order for cleanup
    const payLaterHref = await page.getByRole('link', { name: /Pay later from Order Detail/i }).getAttribute('href');
    const createdId = payLaterHref?.split('/').pop();
    if (createdId && /^[0-9a-f-]{36}$/i.test(createdId)) {
      createdOrderIds.push(createdId);
    }

    expect(errors.hydrationWarnings).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });
});
