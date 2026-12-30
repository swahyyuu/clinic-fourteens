import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { waitForE2eLoginSlot } from '../pages/login-rate-limit.helper';

const PUBLIC_AND_AUTH_ROUTES = [
  '/',
  '/pharmacy',
  '/login',
  '/register',
  '/verify-email',
  '/forgot-password',
] as const;

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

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
  await page.evaluate(async () => {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const finite = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
    // Wait briefly if staggered ScrollReveal items are mid-fade
    const start = performance.now();
    while (performance.now() - start < 1500) {
      const pending = Array.from(document.querySelectorAll('article')).some((el) => {
        const parent = el.parentElement;
        return parent && Number.parseFloat(getComputedStyle(parent).opacity) < 0.99;
      });
      if (!pending) break;
      await new Promise((r) => setTimeout(r, 50));
    }
  });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  expect(
    blocking,
    blocking.map((v) => `${v.impact}: ${v.id} (${v.nodes.length} nodes)`).join('; '),
  ).toEqual([]);
}

function attachErrorCollectors(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  return { consoleErrors, pageErrors };
}

for (const route of PUBLIC_AND_AUTH_ROUTES) {
  test(`shell health, overflow, copy, and a11y: ${route}`, async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const response = await page.goto(route, { waitUntil: 'load' });
    expect(response?.status()).toBe(200);
    await page.evaluate(() => document.fonts.ready);

    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });
}

test('landing navbar scroll shadow, BackToTop visibility, and mobile drawer', async ({
  page,
}, testInfo) => {
  const errors = attachErrorCollectors(page);
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  const nav = page.locator('header nav');
  const shadowAtTop = await nav.evaluate((el) => getComputedStyle(el).boxShadow);
  await expect(page.getByRole('button', { name: 'Back to top' })).toHaveCount(0);

  await page.evaluate(() => window.scrollTo(0, 600));
  const backToTop = page.getByRole('button', { name: 'Back to top' });
  await expect(backToTop).toBeVisible();
  await expect
    .poll(() => nav.evaluate((el) => getComputedStyle(el).boxShadow))
    .not.toBe(shadowAtTop);

  await backToTop.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThanOrEqual(4);

  if (testInfo.project.name === 'mobile-390x844') {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('button', { name: /Pharmacy Drugs/i }).last()).toBeVisible();
    await assertNoOverflow(page);
    await page.getByRole('button', { name: 'Close menu' }).click();
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
  }

  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

test('pharmacy Obat Keras guard and mobile filter toggle', async ({ page }, testInfo) => {
  await page.goto('/pharmacy', { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  if (testInfo.project.name === 'mobile-390x844') {
    const toggle = page.getByRole('button', { name: /Filters/i });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await assertNoOverflow(page);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }

  const kerasCard = page.locator('article', { hasText: 'Amoxicillin 500mg' });
  await expect(kerasCard.getByRole('link', { name: /Consult Doctor/i })).toBeVisible();
  await expect(kerasCard.getByRole('button', { name: /Add to Cart/i })).toHaveCount(0);
});

test('invalid admin prefix probe returns stealth 404 with Referrer-Policy: no-referrer', async ({
  page,
}) => {
  const response = await page.goto('/invalid-prefix-probe-check/overview', { waitUntil: 'load' });
  expect(response?.status()).toBe(404);
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');

  const bodyText = await page.evaluate(() => document.body.innerText);
  expect(bodyText).not.toMatch(/Store Dashboard|Audit Logs|Orders Ops|Pickup Slips Counter/i);
});

test('admin overview shell: stealth 404 for guests, then authenticated accordion, KPI tooltips, filter panel, and a11y', async ({
  page,
}, testInfo) => {
  const adminPrefix = process.env.ADMIN_ROUTE_PREFIX;
  test.skip(!adminPrefix, 'ADMIN_ROUTE_PREFIX unset; skipped cleanly for public environments');

  // Unauthenticated probe to valid admin prefix must return uniform stealth 404
  const unauthRes = await page.goto(`/${adminPrefix}/overview`, { waitUntil: 'load' });
  expect(unauthRes?.status()).toBe(404);
  expect(unauthRes?.headers()['referrer-policy']).toBe('no-referrer');

  // Sign in as seeded ADMIN_MANAGER via /login before verifying the Store Dashboard shell
  const errors = attachErrorCollectors(page);
  await page.goto('/login', { waitUntil: 'load' });
  await page.getByLabel('Email address').fill('manager@clinicfourteens.local');
  await page.getByLabel('Password', { exact: true }).fill('ClinicFourteens#2026');
  await waitForE2eLoginSlot();
  await page.getByRole('button', { name: /^Sign In$/i }).click();
  await page.waitForURL((url) => url.pathname === '/');

  const response = await page.goto(`/${adminPrefix}/overview`, { waitUntil: 'load' });
  expect(response?.status()).toBe(200);
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  await page.evaluate(() => document.fonts.ready);

  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  const isMobile = testInfo.project.name === 'mobile-390x844';
  if (isMobile) {
    await page.getByRole('button', { name: 'Open navigation drawer' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Store Dashboard navigation drawer' }),
    ).toBeVisible();
  }

  const navScope = isMobile
    ? page.getByRole('dialog', { name: 'Store Dashboard navigation drawer' })
    : page.locator('aside').first();
  const accordionButtons = navScope.locator(
    'nav[aria-label="Store Dashboard navigation"] button[aria-expanded]',
  );
  await expect(accordionButtons).toHaveCount(7);

  const pharmacyGroup = navScope.getByRole('button', { name: /Pharmacy & Commerce/i });
  await expect(pharmacyGroup).toHaveAttribute('aria-expanded', 'false');
  await pharmacyGroup.click();
  await expect(pharmacyGroup).toHaveAttribute('aria-expanded', 'true');
  await expect(navScope.getByRole('link', { name: 'Pickup Slips Counter' })).toBeVisible();
  await pharmacyGroup.click();
  await expect(pharmacyGroup).toHaveAttribute('aria-expanded', 'false');

  if (isMobile) {
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('dialog', { name: 'Store Dashboard navigation drawer' }),
    ).toHaveCount(0);
  }

  const viewportWidth = page.viewportSize()?.width ?? 1440;
  const infoButtons = page.locator('section[aria-label="Key operational metrics"] button');
  await expect(infoButtons).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    await infoButtons.nth(i).focus();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    const box = await tooltip.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth);
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  }

  await expect(
    page
      .getByRole('region', { name: 'Recent operational activity table' })
      .or(page.getByText('No recent operational events')),
  ).toBeVisible();

  await page.goto(`/${adminPrefix}/orders`, { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'Orders Operations' })).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Filter and export' });
  await trigger.click();

  const panel = page.getByRole('region', { name: 'Table filters and report exports' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Status').selectOption('PACKING');
  await expect(trigger.getByTestId('active-filter-count')).toHaveText('1');
  const panelBox = await panel.boundingBox();
  expect(panelBox).not.toBeNull();
  expect(panelBox!.x).toBeGreaterThanOrEqual(0);
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(viewportWidth);

  await panel.getByRole('button', { name: 'Remove filter Status' }).click();
  await expect(trigger.getByTestId('active-filter-count')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close filter and export panel' }).click();
  await expect(panel).toHaveCount(0);

  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});
