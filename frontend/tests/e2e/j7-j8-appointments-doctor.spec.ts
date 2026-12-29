import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { AppointmentBookingPage } from '../pages/AppointmentBookingPage';
import { AppointmentDetailPage } from '../pages/AppointmentDetailPage';
import { DoctorCalendarPage } from '../pages/DoctorCalendarPage';
import { DoctorWorkspacePage } from '../pages/DoctorWorkspacePage';
import { LoginPage } from '../pages/LoginPage';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.7-screenshots');

function getTodayWibIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function addDays(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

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

test.describe.serial('Journeys J7 & J8: Busy Cap + Doctor Online Alert & 30-Min Clinic Appointments', () => {
  let db: pg.Client;
  let drAndiId = '';
  let budiId = '';
  let savedDocState: {
    availability_status: string;
    break_blocked: boolean;
    last_online_alert_at: string | Date | null;
  } | null = null;
  const createdSessionIds: string[] = [];
  const createdApptIds: string[] = [];
  const createdBlockDate = addDays(getTodayWibIso(), 4);
  const bookingDate = addDays(getTodayWibIso(), 3);
  const testStartIso = new Date().toISOString();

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
      last_online_alert_at: string | Date | null;
    }>(
      `SELECT dp.user_id, dp.availability_status, dp.break_blocked, dp.last_online_alert_at
       FROM doctor_profiles dp JOIN users u ON u.id = dp.user_id
       WHERE u.email = 'dr.andi@clinicfourteens.local' LIMIT 1`,
    );
    drAndiId = docRes.rows[0]!.user_id;
    savedDocState = {
      availability_status: docRes.rows[0]!.availability_status,
      break_blocked: docRes.rows[0]!.break_blocked,
      last_online_alert_at: docRes.rows[0]!.last_online_alert_at,
    };

    const budiRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'budi.santoso@clinicfourteens.local' LIMIT 1`,
    );
    budiId = budiRes.rows[0]!.id;
  });

  test.afterAll(async () => {
    if (db) {
      if (createdSessionIds.length > 0) {
        await db.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
          createdSessionIds,
        ]);
      }
      if (createdApptIds.length > 0) {
        await db.query(
          `DELETE FROM payment_transactions WHERE target_type = 'APPOINTMENT' AND target_id = ANY($1::uuid[])`,
          [createdApptIds],
        );
        await db.query(`DELETE FROM appointments WHERE id = ANY($1::uuid[])`, [createdApptIds]);
      }
      await db.query(
        `DELETE FROM doctor_schedule_blocks WHERE doctor_id = $1 AND block_date = ANY($2::date[])`,
        [drAndiId, [createdBlockDate, bookingDate]],
      );
      await db.query(`DELETE FROM doctor_online_follows WHERE user_id = $1 AND doctor_id = $2`, [
        budiId,
        drAndiId,
      ]);
      await db.query(
        `DELETE FROM notifications WHERE user_id = ANY($1::uuid[]) AND created_at >= $2::timestamptz`,
        [[budiId, drAndiId], testStartIso],
      );
      if (savedDocState) {
        await db.query(
          `UPDATE doctor_profiles
           SET availability_status = $2::doc_avail_enum,
               break_blocked = $3,
               last_online_alert_at = $4::timestamptz
           WHERE user_id = $1`,
          [
            drAndiId,
            savedDocState.availability_status,
            savedDocState.break_blocked,
            savedDocState.last_online_alert_at
              ? new Date(savedDocState.last_online_alert_at).toISOString()
              : null,
          ],
        );
      }
      await db.end();
    }
  });

  test('J7: 5/5 Busy cap -> Notify When Online -> Doctor goes Online (Lembur) -> Alert in NotificationBell', async ({
    browser,
  }) => {
    // Seed 5 active chats so Dr. Andi is Busy (5/5)
    for (let i = 0; i < 5; i++) {
      const s = await db.query<{ id: string }>(
        `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
         VALUES ($1, $2, 'GENERAL', 75000, 'WAITING_DOCTOR')
         RETURNING id`,
        [budiId, drAndiId],
      );
      createdSessionIds.push(s.rows[0]!.id);
    }
    await db.query(
      `UPDATE doctor_profiles SET availability_status = 'OFFLINE', last_online_alert_at = NULL WHERE user_id = $1`,
      [drAndiId],
    );

    const custCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const custPage = await custCtx.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(custPage, consoleErrors, pageErrors, hydrationWarnings);

    const custLogin = new LoginPage(custPage);
    await custLogin.goto();
    await custLogin.loginWithPassword('budi.santoso@clinicfourteens.local', 'ClinicFourteens#2026');
    await custPage.waitForURL((u) => !u.pathname.startsWith('/login'));

    await custPage.goto('/doctors');
    await custPage.getByTestId(`notify-online-btn-${drAndiId}`).waitFor({ state: 'visible' });
    await expect(custPage.getByRole('button', { name: /Chat Busy \(5\/5\)/i })).toBeDisabled();
    await custPage.getByTestId(`notify-online-btn-${drAndiId}`).click();
    await expect(custPage.getByTestId(`notify-online-btn-${drAndiId}`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await assertNoOverflow(custPage);
    await assertCleanCopy(custPage);
    await assertAxeClean(custPage);
    await custPage.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j7-busy-directory-desktop.png'),
      fullPage: true,
    });

    // Doctor opens workspace, releases 5 active chats to DOCTOR_CLOSE_PENDING, toggles Lembur
    const docCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const docPage = await docCtx.newPage();
    attachErrorGuards(docPage, consoleErrors, pageErrors, hydrationWarnings);

    const docLogin = new LoginPage(docPage);
    await docLogin.goto();
    await docLogin.loginWithPassword('dr.andi@clinicfourteens.local', 'ClinicFourteens#2026');
    await docPage.waitForURL((u) => !u.pathname.startsWith('/login'));

    const docWs = new DoctorWorkspacePage(docPage);
    await docWs.goto();
    expect(await docWs.getActiveLoadText()).toContain('5 / 5');
    await assertNoOverflow(docPage);
    await assertCleanCopy(docPage);
    await assertAxeClean(docPage);
    await docPage.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j7-doctor-workspace-desktop.png'),
      fullPage: true,
    });

    // Mark 1 chat finished (DOCTOR_CLOSE_PENDING releases active slot immediately -> 4/5)
    await db.query(
      `UPDATE consultation_sessions SET status = 'DOCTOR_CLOSE_PENDING', doctor_closed_at = now() WHERE id = $1`,
      [createdSessionIds[0]],
    );
    await docWs.setAvailability('LEMBUR');

    // Verify mobile viewport on Doctor Workspace
    await docPage.setViewportSize({ width: 390, height: 844 });
    await docPage.goto('/doctor/workspace');
    await docPage.getByTestId('doctor-active-load-meter').waitFor({ state: 'visible' });
    expect(await docWs.getActiveLoadText()).toContain('4 / 5');
    await assertNoOverflow(docPage);
    await docPage.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j7-doctor-workspace-mobile.png'),
      fullPage: true,
    });

    // Customer opens NotificationBell and sees Doctor Online alert linking to /doctors/:id
    await custPage.reload();
    await custPage.getByTestId('navbar-notification-bell').click();
    const popover = custPage.getByTestId('navbar-notification-popover');
    await popover.waitFor({ state: 'visible' });
    await expect(popover).toContainText(/Doctor Online/i);
    await expect(popover.locator(`a[href="/doctors/${drAndiId}"]`).first()).toBeVisible();

    expect(hydrationWarnings).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    await custCtx.close();
    await docCtx.close();
  });

  test('J8: 30-min booking (<2d disabled) -> Doctor confirm -> 24h hold -> Paid Finality & Manual Block', async ({
    browser,
  }) => {
    const todayWib = getTodayWibIso();
    const tomorrowWib = addDays(todayWib, 1);

    const docCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const docPage = await docCtx.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(docPage, consoleErrors, pageErrors, hydrationWarnings);

    const docLogin = new LoginPage(docPage);
    await docLogin.goto();
    await docLogin.loginWithPassword('dr.andi@clinicfourteens.local', 'ClinicFourteens#2026');
    await docPage.waitForURL((u) => !u.pathname.startsWith('/login'));

    const calendar = new DoctorCalendarPage(docPage);
    await calendar.goto();
    await calendar.blockSlot(createdBlockDate, '14:00', 'Clinical seminar');

    const custCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const custPage = await custCtx.newPage();
    attachErrorGuards(custPage, consoleErrors, pageErrors, hydrationWarnings);

    const custLogin = new LoginPage(custPage);
    await custLogin.goto();
    await custLogin.loginWithPassword('budi.santoso@clinicfourteens.local', 'ClinicFourteens#2026');
    await custPage.waitForURL((u) => !u.pathname.startsWith('/login'));

    const booking = new AppointmentBookingPage(custPage);
    await booking.goto(drAndiId);

    // < 2d dates are disabled
    await expect(custPage.getByTestId(`booking-date-${todayWib}`)).toBeDisabled();
    await expect(custPage.getByTestId(`booking-date-${tomorrowWib}`)).toBeDisabled();

    // Manually blocked slot is disabled
    await booking.selectDate(createdBlockDate);
    await expect(custPage.getByTestId('slot-14:00')).toBeDisabled();

    // Book valid slot >= 2d ahead
    await booking.selectDate(bookingDate);
    await booking.selectSlot('10:00');
    await booking.fillReason('Follow-up consultation for seasonal allergy treatment');
    await assertNoOverflow(custPage);
    await assertCleanCopy(custPage);
    await assertAxeClean(custPage);
    await custPage.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j8-booking-desktop.png'),
      fullPage: true,
    });
    await booking.submitRequest();

    const apptUrl = new URL(custPage.url());
    const apptId = apptUrl.pathname.split('/').pop()!;
    createdApptIds.push(apptId);
    await expect(custPage.getByTestId('appointment-status-badge')).toContainText(
      /Awaiting Doctor Confirm/i,
    );

    // Doctor confirms request -> AWAITING_PAYMENT_24H
    await calendar.goto();
    await calendar.confirmAppointment(apptId);
    await assertNoOverflow(docPage);
    await assertCleanCopy(docPage);
    await assertAxeClean(docPage);
    await docPage.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j8-doctor-calendar-desktop.png'),
      fullPage: true,
    });

    // Customer opens appointment detail -> sees 24h hold countdown, ZERO coupon input -> pays with Paid Finality
    const detail = new AppointmentDetailPage(custPage);
    await detail.goto(apptId);
    await expect(custPage.getByTestId('appointment-hold-countdown')).toBeVisible();
    await expect(custPage.getByPlaceholder(/coupon/i)).toHaveCount(0);
    await detail.payWithQris();

    await expect(custPage.getByTestId('appointment-status-badge')).toContainText(/Confirmed Paid/i);
    await expect(custPage.getByTestId('appt-cancel-unpaid-btn')).toHaveCount(0);
    await expect(custPage.getByRole('button', { name: /refund|cancel/i })).toHaveCount(0);

    // Check mobile viewport cleanly
    await custPage.setViewportSize({ width: 390, height: 844 });
    await detail.goto(apptId);
    await assertNoOverflow(custPage);
    await assertCleanCopy(custPage);
    await assertAxeClean(custPage);
    await custPage.screenshot({
      path: path.join(SCREENSHOT_DIR, 'j8-appointment-paid-mobile.png'),
      fullPage: true,
    });

    expect(hydrationWarnings).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    await custCtx.close();
    await docCtx.close();
  });
});
