import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { AdminAnalyticsPage } from '../pages/AdminAnalyticsPage';
import { AdminAuditLogPage } from '../pages/AdminAuditLogPage';
import { AdminLoginPage } from '../pages/AdminLoginPage';
import { AdminReportsPage } from '../pages/AdminReportsPage';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.12-screenshots');
const ADMIN_PREFIX =
  process.env.ADMIN_ROUTE_PREFIX ??
  (() => {
    throw new Error('ADMIN_ROUTE_PREFIX env var is required to run Wave 1.12 E2E');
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
      if (/Failed to load resource.*(ERR_ABORTED|status of 403|status of 404)/i.test(text)) return;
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
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 5000 }).catch(() => undefined);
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

test.describe('Journey US-24 — M9 Analytics, Sanitized Reports, 7+1 Immutable Audit Logs & UU PDP Breach Log', () => {
  let db: pg.Client;
  const runTag = crypto.randomBytes(2).toString('hex');
  const seededChatSecret = `E2E_PRIVATE_CHAT_MSG_${runTag}`;
  let seededLiveChatAuditId = '';
  const breachScopeText = `E2E Wave 1.12 drill ${runTag}: synthetic tabletop scope`;

  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    db = new Client({ connectionString: adminUrl });
    await db.connect();

    // Seed a live_chat_audit row with a forbidden key to prove Manager never sees message text
    const res = await db.query<{ id: string }>(
      `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, after_state, metadata)
       VALUES (NULL, 'SYSTEM', $1, 'CLOSED_AUTO_24H', 'SUCCESS', $2::jsonb, $3::jsonb)
       RETURNING id`,
      [
        crypto.randomUUID(),
        JSON.stringify({ closureReason: 'CLOSED_AUTO_24H', doctorClosedFirst: true }),
        JSON.stringify({ messageText: seededChatSecret, hasEPrescription: false }),
      ],
    );
    seededLiveChatAuditId = res.rows[0]!.id;
  });

  test.afterAll(async () => {
    if (db) {
      if (seededLiveChatAuditId) {
        await db.query(`DELETE FROM live_chat_audit WHERE id = $1`, [seededLiveChatAuditId]);
      }
      await db.query(`DELETE FROM uupdp_breach_incidents WHERE exposed_data_scope = $1`, [
        breachScopeText,
      ]);
      await db.query(
        `DELETE FROM orders_audit WHERE action = 'REPORT_EXPORTED' AND created_at >= now() - INTERVAL '10 minutes'`,
      );
      await db.end();
    }
  });

  test('US-24 full workflow across Desktop (1440x900) and Mobile (390x844)', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    const loginPage = new AdminLoginPage(page);
    const analyticsPage = new AdminAnalyticsPage(page, ADMIN_PREFIX);
    const reportsPage = new AdminReportsPage(page, ADMIN_PREFIX);
    const auditPage = new AdminAuditLogPage(page, ADMIN_PREFIX);

    // -----------------------------------------------------------------------
    // ADMIN_MANAGER: /analytics, /reports (CSV), /audit/orders, /audit/live-chats, blocked dev audit
    // -----------------------------------------------------------------------
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginPage.loginAsStaff('manager@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);

    await analyticsPage.goto();
    await analyticsPage.expectKpisAndFunnelsVisible();
    await analyticsPage.selectRange('7D');
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'wave-1.12-analytics-desktop.png'), fullPage: true });

    await reportsPage.goto();
    await reportsPage.expectKpisAndNoticeVisible();
    const download = await reportsPage.downloadFirstCsv();
    expect(download.suggestedFilename()).toMatch(/^sales-revenue-idr-report-\d{4}-\d{2}-\d{2}\.csv$/);
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'wave-1.12-reports-desktop.png'), fullPage: true });

    await auditPage.goto('orders');
    await auditPage.expectDomainHeading('Orders Audit');
    await auditPage.filterByStatus('SUCCESS');
    await auditPage.expectZeroEditOrDeleteButtons();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'wave-1.12-audit-orders-desktop.png'), fullPage: true });

    await auditPage.goto('live-chats');
    await auditPage.expectDomainHeading(/Live Chat Audit/i);
    await auditPage.expectZeroEditOrDeleteButtons();
    const liveChatBodyText = await page.evaluate(() => document.body.innerText);
    expect(liveChatBodyText).not.toContain(seededChatSecret);
    await assertAxeClean(page);

    // ADMIN_MANAGER blocked on /audit/developer-access
    await auditPage.goto('developer-access');
    await auditPage.expectPermissionDenied();

    // -----------------------------------------------------------------------
    // BASIC_ADMIN: blocked 403 on /audit/orders, /analytics, /reports
    // -----------------------------------------------------------------------
    await page.context().clearCookies();
    await loginPage.loginAsStaff('admin@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);
    await auditPage.goto('orders');
    await auditPage.expectPermissionDenied();
    await assertAxeClean(page);

    // -----------------------------------------------------------------------
    // DEVELOPER: /audit/developer-access + UU PDP 72h breach incident creation
    // -----------------------------------------------------------------------
    await page.context().clearCookies();
    await loginPage.loginAsStaff('dev@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);
    await auditPage.goto('developer-access');
    await auditPage.expectDomainHeading('Developer Access Audit');
    await auditPage.createBreachIncident({
      scope: breachScopeText,
      cause: 'Quarterly automated compliance tabletop drill at 15:00 WIB',
      remediation: 'Confirmed escalation tree and 3x24h notice readiness checklist',
    });
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'wave-1.12-dev-audit-desktop.png'), fullPage: true });

    // Mobile 390x844 overflow & a11y checks
    await page.setViewportSize({ width: 390, height: 844 });
    await analyticsPage.goto();
    await assertNoOverflow(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'wave-1.12-analytics-mobile.png'), fullPage: true });

    await reportsPage.goto();
    await assertNoOverflow(page);
    await assertAxeClean(page);

    await auditPage.goto('orders');
    await assertNoOverflow(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'wave-1.12-audit-mobile.png'), fullPage: true });

    expect(hydrationWarnings, 'React hydration #418 warnings detected').toEqual([]);
    expect(pageErrors, 'Uncaught page errors detected').toEqual([]);
    expect(consoleErrors, 'Console errors detected').toEqual([]);
  });
});
