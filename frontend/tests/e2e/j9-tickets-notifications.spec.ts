import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { CreateTicketModal } from '../pages/CreateTicketModal';
import { DoctorLoginPage } from '../pages/DoctorLoginPage';
import { doctorUrl } from '../pages/hosts.helper';
import { LoginPage } from '../pages/LoginPage';
import { NotificationsPage } from '../pages/NotificationsPage';
import { SupportTicketsPage } from '../pages/SupportTicketsPage';
import { TicketDetailPage } from '../pages/TicketDetailPage';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.8-screenshots');

// Minimal valid 1x1 PNG buffer (no external fixture dependency)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

test.describe('Journey J9 — M7 Support Tickets (UU PDP 3x24h SLA) & Categorized Notifications', () => {
  let adminDb: pg.Client;
  let customerId = '';
  let doctorId = '';
  let evidencePath = '';
  const createdTicketIds: string[] = [];
  const createdNotificationIds: string[] = [];

  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    evidencePath = path.join(SCREENSHOT_DIR, 'j9-evidence.png');
    await fs.writeFile(evidencePath, Buffer.from(TINY_PNG_BASE64, 'base64'));

    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    adminDb = new Client({ connectionString: adminUrl });
    await adminDb.connect();

    const usersRes = await adminDb.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE email IN ('siti.rahma@clinicfourteens.local', 'dr.andi@clinicfourteens.local')`,
    );
    customerId = usersRes.rows.find((r) => r.email === 'siti.rahma@clinicfourteens.local')!.id;
    doctorId = usersRes.rows.find((r) => r.email === 'dr.andi@clinicfourteens.local')!.id;
  });

  test.afterAll(async () => {
    if (createdNotificationIds.length > 0) {
      await adminDb.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [
        createdNotificationIds,
      ]);
    }
    if (createdTicketIds.length > 0) {
      await adminDb.query(
        `DELETE FROM notifications WHERE title LIKE 'UU PDP Privacy/Data Rights Ticket%' OR title LIKE 'Customer replied on TKT-%'`,
      );
      await adminDb.query(`DELETE FROM support_tickets WHERE id = ANY($1::uuid[])`, [
        createdTicketIds,
      ]);
    }
    await adminDb.end();
  });

  test('completes J9 flow across desktop (1440x900) and mobile (390x844) with 99+ bell clamp and 3-tab doctor view', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    const loginPage = new LoginPage(page);
    const ticketsPage = new SupportTicketsPage(page);
    const createModal = new CreateTicketModal(page);
    const detailPage = new TicketDetailPage(page);
    const notificationsPage = new NotificationsPage(page);

    // 1. Desktop 1440x900 — Customer creates PRIVACY_DATA_RIGHTS_UUPDP ticket with PNG evidence
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginPage.goto();
    await loginPage.loginWithPassword('siti.rahma@clinicfourteens.local', 'ClinicFourteens#2026');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));

    await ticketsPage.goto();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);

    await ticketsPage.openCreateModal();
    await createModal.fillAndSubmit({
      category: 'PRIVACY_DATA_RIGHTS_UUPDP',
      subject: 'J9 UU PDP data access request',
      description: 'Requesting access to my personal health and consent records under UU PDP.',
      evidenceFilePath: evidencePath,
    });

    await page.waitForURL(/\/account\/tickets\/[0-9a-f-]{36}/i);
    const ticketId = page.url().split('/').pop()!;
    createdTicketIds.push(ticketId);

    await detailPage.expectLoaded();
    await detailPage.expectCurrentStage('OPEN');
    await detailPage.expectUuPdpSlaBadge();
    await detailPage.expectEvidenceImageVisible();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j9-ticket-detail-desktop.png'),
      fullPage: true,
    });

    // 2. DB helper moves ticket to AWAITING_CUSTOMER -> customer reply auto-transitions to IN_REVIEW
    await adminDb.query(
      `UPDATE support_tickets SET status = 'AWAITING_CUSTOMER'::ticket_status_enum WHERE id = $1`,
      [ticketId],
    );
    await page.reload({ waitUntil: 'networkidle' });
    await detailPage.expectCurrentStage('AWAITING_CUSTOMER');
    await detailPage.sendReply('Confirmed my email identity for the UU PDP data request.');
    await detailPage.expectCurrentStage('IN_REVIEW');

    // 3. Seed > 100 unread notifications to verify 99+ navbar bell clamp on mobile 390x844
    const bulkIdsRes = await adminDb.query<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body, target_url)
       SELECT $1,
              CASE WHEN g % 2 = 0 THEN 'Doctor Online' ELSE 'Tickets' END,
              'J9 Alert #' || g,
              'Automated notification clamp verification item.',
              '/account/tickets'
       FROM generate_series(1, 102) AS g
       RETURNING id`,
      [customerId],
    );
    for (const r of bulkIdsRes.rows) createdNotificationIds.push(r.id);

    await page.setViewportSize({ width: 390, height: 844 });
    await notificationsPage.gotoCustomer();
    await expect(page.getByTestId('navbar-notification-count')).toHaveText('99+');
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j9-customer-notifications-mobile.png'),
      fullPage: false,
    });

    // Filter across Doctor Online and Tickets areas and mark category read
    await notificationsPage.selectTab('Doctor Online');
    await notificationsPage.selectTab('Tickets');
    await notificationsPage.markCategoryRead();
    await expect(page.getByTestId('mark-category-read-btn')).toBeDisabled();

    // 4. Doctor signs in on DOCTOR_ORIGIN and verifies 3-tab /notifications + single Busy badge polish
    await page.setViewportSize({ width: 1440, height: 900 });
    const docNotifRes = await adminDb.query<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body, target_url)
       VALUES
         ($1, 'Live Chat', 'J9 Doctor Chat Alert', 'New chat waiting for response.', '/chats'),
         ($1, 'Appointments', 'J9 Doctor Appointment Alert', 'New 30-min visit request.', '/calendar'),
         ($1, 'System', 'J9 Doctor System Alert', 'Schedule check reminder.', '/')
       RETURNING id`,
      [doctorId],
    );
    for (const r of docNotifRes.rows) createdNotificationIds.push(r.id);

    await page.context().clearCookies();
    const docLogin = new DoctorLoginPage(page);
    await docLogin.loginAsDoctor('dr.andi@clinicfourteens.local', 'ClinicFourteens#2026');

    // Check Doctor Overview never renders duplicate "Busy (5/5 Cap Reached)" pill
    await page.goto(doctorUrl('/'), { waitUntil: 'networkidle' });
    await expect(page.getByText('Busy (5/5 Cap Reached)')).toHaveCount(0);

    await notificationsPage.gotoDoctor();
    await notificationsPage.selectTab('Live Chat');
    await notificationsPage.selectTab('Appointments');
    await notificationsPage.selectTab('System');
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j9-doctor-notifications-desktop.png'),
      fullPage: true,
    });

    expect(hydrationWarnings, `Hydration warnings detected: ${hydrationWarnings.join(' | ')}`).toEqual([]);
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  });
});
