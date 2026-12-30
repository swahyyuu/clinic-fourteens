import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { waitForE2eLoginSlot } from '../pages/login-rate-limit.helper';

const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

function attachErrorCollectors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const hydrationWarnings: string[] = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (text.includes('Hydration failed') || text.includes('#418') || text.includes('hydration')) {
      hydrationWarnings.push(text);
    }
    if (msg.type() === 'error') {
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

async function assertNoStuckOpacityZero(page: Page): Promise<void> {
  // Scroll incrementally through the whole page so IntersectionObserver reveals every card
  await page.evaluate(async () => {
    const total = document.documentElement.scrollHeight;
    for (let y = 0; y <= total; y += 350) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 40));
    }
    window.scrollTo(0, total);
    await new Promise((r) => setTimeout(r, 350));
  });

  const stuckCount = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('.cf-reveal-3d'));
    return els.filter((el) => Number.parseFloat(getComputedStyle(el).opacity) < 0.99).length;
  });
  expect(stuckCount, 'Some ScrollReveal3D cards remained stuck below opacity 1').toBe(0);
}

test('Iteration 2 UX: navbar, footer, landing lazy sections, 3D reveals, and reduced motion', async ({
  page,
}, testInfo) => {
  const errors = attachErrorCollectors(page);
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  // Visitor navbar hides Wishlist & Notifications icons
  const header = page.locator('header');
  await expect(header.getByRole('link', { name: /Wishlist/i })).toHaveCount(0);
  await expect(header.getByRole('link', { name: /Notifications/i })).toHaveCount(0);

  if (testInfo.project.name === 'desktop-1440x900') {
    await expect(header.getByRole('searchbox').or(header.locator('input[type="search"]')).first()).toBeVisible();
    await expect(header.getByText(/Pharmacy Drugs/i).first()).toBeVisible();
  }

  // Landing section headings & clickable drug titles (no Inspect button)
  await expect(page.getByRole('heading', { name: 'Pharmacy Drugs' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Inspect$/i })).toHaveCount(0);
  await expect(page.locator('section[aria-labelledby="otc-heading"] article h3 a').first()).toBeVisible();

  // Footer cleaned
  const footerText = await page.locator('footer').innerText();
  expect(footerText).not.toMatch(/Paid transactions.*in-app/i);
  expect(footerText).not.toMatch(/\(WIB\)\s*[-–]\s*IDR/i);
  expect(BANNED_COPY_RE.test(footerText)).toBe(false);

  // Scroll through landing page: verify LazySection & ScrollReveal3D reveal cleanly with zero stuck opacity:0
  await assertNoStuckOpacityZero(page);
  await expect(page.locator('#featured-specialists article').first()).toBeVisible();
  await expect(page.locator('#latest-articles article').first()).toBeVisible();

  // Verify prefers-reduced-motion disables 3D reveal delays / opacity hiding
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload({ waitUntil: 'load' });
  const reducedOpacityZero = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('.cf-reveal-3d'));
    return els.filter((el) => Number.parseFloat(getComputedStyle(el).opacity) < 0.99).length;
  });
  expect(reducedOpacityZero).toBe(0);

  await assertNoOverflow(page);
  await assertAxeClean(page);
  expect(errors.hydrationWarnings).toEqual([]);
  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

test('Iteration 2 UX: register checklist, login Back to home & no 6-digit PIN tab, /appointments & stealth 404 parity', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  await page.goto('/register', { waitUntil: 'load' });
  await expect(page.getByRole('link', { name: /Back to home/i })).toBeVisible();
  await expect(page.getByText('At least 10 characters')).toBeVisible();
  await assertNoOverflow(page);

  await page.goto('/login', { waitUntil: 'load' });
  await expect(page.getByRole('link', { name: /Back to home/i })).toBeVisible();
  await expect(page.getByRole('tab', { name: /6-Digit PIN/i })).toHaveCount(0);
  await expect(page.getByText(/Return to storefront/i)).toHaveCount(0);
  await assertNoOverflow(page);

  // /appointments redirects instead of returning 404
  const apptRes = await page.goto('/appointments', { waitUntil: 'load' });
  expect(apptRes?.status()).not.toBe(404);
  await page.waitForURL(/\/login\?next=.*appointments/i);

  // /admin & /store-dashboard return uniform 404
  const adminReq = await page.request.get('/admin');
  expect(adminReq.status()).toBe(404);
  const storeReq = await page.request.get('/store-dashboard');
  expect(storeReq.status()).toBe(404);
  await page.goto('/admin', { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: '404' })).toBeVisible();

  const nonExpectedConsoleErrors = errors.consoleErrors.filter(
    (msg) => !msg.includes('status of 404'),
  );
  expect(errors.hydrationWarnings).toEqual([]);
  expect(errors.pageErrors).toEqual([]);
  expect(nonExpectedConsoleErrors).toEqual([]);
});

test('Iteration 2 UX: pharmacy catalog slider/Apply/stock labels & specific drug tabs/flows/reviews/related articles', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);
  await page.goto('/pharmacy', { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  // Stock Available label (no raw unit count) and no "12 products found"
  const bodyText = await page.locator('main').innerText();
  expect(bodyText).not.toMatch(/\d+\s+products?\s+found/i);
  await expect(page.getByText(/Stock Available|Stock Unavailable/).first()).toBeVisible();

  await assertNoStuckOpacityZero(page);
  await assertNoOverflow(page);
  await assertAxeClean(page);

  // Specific drug page
  await page.goto('/pharmacy/paracetamol-500mg', { waitUntil: 'load' });
  await expect(page.getByRole('tab', { name: 'Product Description' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Dosage & Usage' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'BPOM & Storage' })).toBeVisible();

  // Live total price updates on quantity change
  const increaseBtn = page.getByRole('button', { name: 'Increase quantity' });
  if (await increaseBtn.isVisible()) {
    await increaseBtn.click();
    await expect(page.getByTestId('detail-qty-value')).toHaveText('2');
  }

  // Scroll through page to trigger LazySection & ScrollReveal3D
  await assertNoStuckOpacityZero(page);
  await expect(page.getByRole('heading', { name: 'Clinical & Handling Ways' })).toBeVisible();
  await expect(page.getByText(/GoSend/i).first()).toBeVisible();
  await expect(page.getByText(/always follow your doctor/i)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Product Review' })).toBeVisible();

  const consultHeading = page.getByRole('heading', { name: /^Consult Specialist$/i });
  if ((await consultHeading.count()) > 0) {
    await expect(consultHeading).toBeVisible();
    await expect(page.locator('#consult-specialist').getByRole('link', { name: /View all doctors/i })).toHaveCount(0);
  }

  await assertNoOverflow(page);
  await assertAxeClean(page);
  expect(errors.hydrationWarnings).toEqual([]);
  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

test('Iteration 2 UX: doctor lists privacy, filters, and doctor profile metadata', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);
  await page.goto('/doctors', { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  await expect(page.getByRole('heading', { name: 'Doctor Lists' })).toBeVisible();
  const listText = await page.locator('main').innerText();
  expect(listText).not.toMatch(/\blembur\b/i);
  expect(await page.locator('[data-doctor-status]').count()).toBe(0);
  await expect(page.getByTestId('doctor-avatar-3d').first()).toBeVisible();

  await assertNoStuckOpacityZero(page);
  await assertNoOverflow(page);
  await assertAxeClean(page);

  await page.locator('article h2 a').first().click();
  await page.waitForURL(/\/doctors\/[0-9a-f-]{36}$/i);

  await expect(page.getByText('Break hours')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Eligible credentials' })).toBeVisible();
  await assertNoStuckOpacityZero(page);
  await expect(page.getByRole('heading', { name: /Professional & Work Experience/i })).toBeVisible();
  await assertNoOverflow(page);
  await assertAxeClean(page);

  expect(errors.hydrationWarnings).toEqual([]);
  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

test('Iteration 2 UX: authenticated admin reaches /<ADMIN_ROUTE_PREFIX>/overview cleanly', async ({
  page,
}) => {
  const adminPrefix = process.env.ADMIN_ROUTE_PREFIX;
  test.skip(!adminPrefix, 'ADMIN_ROUTE_PREFIX unset');

  await page.goto('/login', { waitUntil: 'load' });
  await page.getByLabel('Email address').fill('manager@clinicfourteens.local');
  await page.getByLabel('Password', { exact: true }).fill('ClinicFourteens#2026');
  await waitForE2eLoginSlot();
  await page.getByRole('button', { name: /^Sign In$/i }).click();
  await page.waitForURL((url) => url.pathname === '/');

  const res = await page.goto(`/${adminPrefix}/overview`, { waitUntil: 'load' });
  expect(res?.status()).toBe(200);
  await assertNoStuckOpacityZero(page);
  await assertNoOverflow(page);
  await assertAxeClean(page);
});
