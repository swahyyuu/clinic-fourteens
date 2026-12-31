import { expect, test } from '@playwright/test';

const SHOP_URL = (process.env.PLAYWRIGHT_BASE_URL ?? 'http://shop.localhost').replace(/\/+$/, '');
const DOCTOR_URL = (process.env.PLAYWRIGHT_DOCTOR_URL ?? 'http://doctor.localhost').replace(/\/+$/, '');
const OPS_URL = (process.env.PLAYWRIGHT_OPS_URL ?? 'http://ops.localhost').replace(/\/+$/, '');

test('3-subdomain smoke: shop, doctor, and ops render cleanly with zero overflow', async ({ page }) => {
  await page.goto(`${SHOP_URL}/`, { waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await expect(page.locator('body')).toContainText(/Clinic Fourteens/i);

  // Wave rc2-2: single Navbar mega-dropdown + autocomplete + transparent clinic logo
  const megaTrigger = page.getByTestId('navbar-mega-menu-trigger');
  await expect(megaTrigger).toBeVisible();
  await megaTrigger.click();
  const megaPanel = page.getByTestId('navbar-mega-menu-panel');
  await expect(megaPanel).toBeVisible();
  await expect(megaPanel).toContainText(/Pharmacy Drugs/i);
  await expect(megaPanel).toContainText(/Doctors/i);
  await expect(megaPanel).toContainText(/Appointments/i);
  await expect(megaPanel).toContainText(/Health Articles/i);
  await page.keyboard.press('Escape');
  await expect(megaPanel).toBeHidden();

  const navSearch = page.locator('header input[role="combobox"]').first();
  await navSearch.click();
  await navSearch.fill('para');
  await expect(page.locator('[role="listbox"]').first()).toContainText(/Paracetamol/i);
  await page.keyboard.press('Escape');

  const logoStatus = await page.evaluate(() =>
    fetch('/media/clinic-logo/c14-logo.webp').then((r) => ({
      status: r.status,
      contentType: r.headers.get('content-type') ?? '',
    })),
  );
  expect(logoStatus.status).toBe(200);
  expect(logoStatus.contentType).toContain('image/webp');

  const doctorsRes = await page.goto(`${SHOP_URL}/doctors`, { waitUntil: 'domcontentloaded' });
  expect(doctorsRes?.status()).toBe(200);

  const pharmacyRes = await page.goto(`${SHOP_URL}/pharmacy`, { waitUntil: 'domcontentloaded' });
  expect(pharmacyRes?.status()).toBe(200);

  for (const blocked of ['/admin', '/store-dashboard', '/ops', '/doctor/workspace', '/api/ops/overview', '/api/doctor/workspace']) {
    const status = await page.evaluate((path) => fetch(path).then((r) => r.status), blocked);
    expect(status, `${SHOP_URL}${blocked}`).toBe(404);
  }

  const docLogin = await page.goto(`${DOCTOR_URL}/login`, { waitUntil: 'domcontentloaded' });
  expect(docLogin?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: /Doctor Workspace Sign In/i })).toBeVisible();
  expect(await page.locator('a[href="/register"]').count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(await page.evaluate(() => fetch('/api/ops/overview').then((r) => r.status))).toBe(404);

  const opsLogin = await page.goto(`${OPS_URL}/login`, { waitUntil: 'domcontentloaded' });
  expect(opsLogin?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: /Operations Console Sign In/i })).toBeVisible();
  expect(await page.locator('a[href="/register"]').count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(await page.evaluate(() => fetch('/api/doctor/workspace').then((r) => r.status))).toBe(404);
});
