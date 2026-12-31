import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { AccountSecurityPage } from '../pages/AccountSecurityPage';
import { AddressBookPage } from '../pages/AddressBookPage';
import { EmailOtpVerifyPage } from '../pages/EmailOtpVerifyPage';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';
import { WalletsPage } from '../pages/WalletsPage';

const MAILPIT_API_URL = (process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8125').replace(/\/+$/, '');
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

async function signOutFromNavbar(page: Page, isMobile: boolean): Promise<void> {
  if (isMobile) {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.locator('header').getByRole('button', { name: /^Sign Out$/i }).click();
  } else {
    await page.getByRole('button', { name: /Account menu/i }).click();
    await page.getByRole('menuitem', { name: /^Sign Out$/i }).click();
  }
  await page.waitForURL(/\/login/);
}

async function assertCleanCopy(page: Page): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  expect(BANNED_COPY_RE.test(text), 'Forbidden sandbox/mock/fake copy detected').toBe(false);
}

async function fetchLatestOtpFromMailpit(recipient: string, minTimeMs: number): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(
      `${MAILPIT_API_URL}/api/v1/search?query=${encodeURIComponent(`to:${recipient}`)}`,
    );
    if (res.ok) {
      const data = (await res.json()) as {
        messages?: Array<{ ID: string; Created: string }>;
      };
      const matches = (data.messages ?? [])
        .filter((m) => new Date(m.Created).getTime() >= minTimeMs - 3000)
        .sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime());
      if (matches[0]) {
        const msgRes = await fetch(`${MAILPIT_API_URL}/api/v1/message/${matches[0].ID}`);
        if (msgRes.ok) {
          const msg = (await msgRes.json()) as { Text?: string; Snippet?: string };
          const code = (msg.Text ?? msg.Snippet ?? '').match(/\b([0-9]{6})\b/)?.[1];
          if (code) return code;
        }
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for OTP email to ${recipient}`);
}

test('J2: register -> Mailpit OTP -> login + PIN -> devices -> addresses -> OVO wallet -> logout', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore external OpenStreetMap tile load errors when running offline/restricted
      if (txt.includes('tile.openstreetmap.org')) return;
      consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  const suffix = `${testInfo.project.name}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const email = `j2-${suffix}@clinicfourteens.test`;
  const password = 'PatientPassword#2026';
  const pin = '482910';

  const registerPage = new RegisterPage(page);
  const verifyPage = new EmailOtpVerifyPage(page);
  const loginPage = new LoginPage(page);
  const securityPage = new AccountSecurityPage(page);
  const addressPage = new AddressBookPage(page);
  const walletsPage = new WalletsPage(page);

  // 1. Register
  await registerPage.goto();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  const regSentAt = Date.now();
  await registerPage.register({
    fullName: 'J2 Patient Demo',
    email,
    phone: '+6281234567890',
    password,
  });

  // 2. Verify email using Mailpit OTP
  await verifyPage.waitForPage();
  const regOtp = await fetchLatestOtpFromMailpit(email, regSentAt);
  await verifyPage.verifyCode(regOtp);
  await expect(page.getByRole('heading', { name: 'J2 Patient Demo' })).toBeVisible();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  // 3. Enable optional 6-digit PIN & verify Active Devices
  await securityPage.goto();
  await securityPage.enablePin(password, pin);
  await securityPage.expectCurrentDeviceListed();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  // 4. Logout & sign back in with 6-digit PIN
  const isMobile = testInfo.project.name === 'mobile-390x844';
  await signOutFromNavbar(page, isMobile);

  await loginPage.loginWithPinChallenge(email, password, pin);
  await page.waitForURL(/\/account\/profile/);
  await expect(page.getByRole('heading', { name: 'J2 Patient Demo' })).toBeVisible();

  // 5. Save Primary + Secondary addresses (3-step wizard + Leaflet OSM map) & test Set as default
  await addressPage.goto();
  await addressPage.addAddress({
    label: 'Home',
    recipientName: 'Jane Patient Demo',
    recipientPhone: '081234567890',
    province: 'DKI Jakarta',
    city: 'Jakarta Selatan',
    district: 'Kebayoran Baru',
    postalCode: '12110',
    streetAddress: 'Jl. Senopati No. 14 RT 02 RW 03',
    latitude: '-6.229700',
    longitude: '106.809500',
    courierNotes: 'White gate near corner pharmacy',
    isPrimary: true,
  });
  await addressPage.addAddress({
    label: 'Office',
    recipientName: 'Jane Office Desk',
    recipientPhone: '081234567890',
    province: 'DKI Jakarta',
    city: 'Jakarta Pusat',
    district: 'Menteng',
    postalCode: '10310',
    streetAddress: 'Jl. MH Thamrin No. 28 Lobby A',
    latitude: '-6.194400',
    longitude: '106.822900',
    courierNotes: 'Drop at security reception',
    isPrimary: false,
  });
  await addressPage.setDefaultByLabel('Office');
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  // 5b. Wave rc2-6 Profile Email double confirmation uses customer Confirm/Cancel modal (NO typed phrase!)
  await page.goto('/account/profile', { waitUntil: 'load' });
  const newEmail = `j2-updated-${suffix}@clinicfourteens.test`;
  await page.locator('#email-current-password').fill(password);
  await page.locator('#new-email-input').fill(newEmail);
  await page.getByTestId('request-email-otp-btn').click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByRole('textbox')).toHaveCount(0);
  await expect(confirmDialog.getByRole('button', { name: /^Cancel$/i })).toBeVisible();
  const emailOtpSentAt = Date.now();
  await confirmDialog.getByRole('button', { name: 'Send Verification Code', exact: true }).click();
  await expect(page.locator('#email-otp-code')).toBeVisible({ timeout: 10_000 });
  const emailChangeOtp = await fetchLatestOtpFromMailpit(newEmail, emailOtpSentAt);
  await page.locator('#email-otp-code').fill(emailChangeOtp);
  await page.getByTestId('confirm-email-otp-btn').click();
  const confirmEmailDialog = page.getByRole('dialog');
  await expect(confirmEmailDialog).toBeVisible();
  await expect(confirmEmailDialog.getByRole('textbox')).toHaveCount(0);
  await confirmEmailDialog.getByRole('button', { name: 'Update Email', exact: true }).click();
  await expect(confirmEmailDialog).toBeHidden();
  await expect(page.getByText(newEmail, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  const activeEmail = newEmail;

  // 6. Link & Unlink OVO wallet via Mailpit 6-digit verification step
  await walletsPage.goto();
  const walletSentAt = Date.now();
  await walletsPage.requestChallenge('OVO', '+6281234567890');
  const walletOtp = await fetchLatestOtpFromMailpit(activeEmail, walletSentAt);
  await walletsPage.completeLink('OVO', walletOtp);
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await walletsPage.unlinkFirst();

  // 7. Logout cleanly
  await signOutFromNavbar(page, isMobile);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
