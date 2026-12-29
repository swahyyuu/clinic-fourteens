import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { AdminArticlesPage } from '../pages/AdminArticlesPage';
import { AdminBatchesModal } from '../pages/AdminBatchesModal';
import { AdminCouponsPage } from '../pages/AdminCouponsPage';
import { AdminLoginPage } from '../pages/AdminLoginPage';
import { AdminMasterDataPage } from '../pages/AdminMasterDataPage';
import { AdminProductsPage } from '../pages/AdminProductsPage';

const { Client } = pg;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.10-screenshots');
const ADMIN_PREFIX =
  process.env.ADMIN_ROUTE_PREFIX ??
  (() => {
    throw new Error('ADMIN_ROUTE_PREFIX env var is required to run J11-J12 E2E');
  })();

// Minimal valid 1x1 PNG bytes for cover upload
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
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
      if (/Failed to load resource.*(ERR_ABORTED|status of 409)|network error/i.test(text)) return;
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
  // Wait for CrudConfirmModal AnimatePresence exit transition before sampling contrast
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

test.describe('Journeys J11 & J12 — 2B SEO Editorial Gate, Master Data, BPOM Products, 90d Alerts & OTC Coupons', () => {
  let db: pg.Client;
  const runTag = crypto.randomBytes(2).toString('hex');
  const articleTitle = `J11 Safe Storage Guide ${runTag}`;
  const articleSlug = `j11-safe-storage-${runTag}`;
  const mfgName = `PT J12 Pharma ${runTag}`;
  const prodName = `J12 Vitamin D3 ${runTag}`;
  const prodNie = `DBL2688${String(Math.floor(1000 + Math.random() * 8999))}10A1`;
  const lotCode = `LOT-202604-${String(Math.floor(1000 + Math.random() * 8999))}`;
  const couponCode = `J12OTC${runTag.toUpperCase()}`;
  let seededMfgName = '';

  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    db = new Client({ connectionString: adminUrl });
    await db.connect();

    const mfgRes = await db.query<{ company_name: string }>(
      `SELECT m.company_name FROM manufacturers m
       WHERE EXISTS (SELECT 1 FROM products p WHERE p.manufacturer_id = m.id)
       ORDER BY m.company_name ASC
       LIMIT 1`,
    );
    seededMfgName = mfgRes.rows[0]!.company_name;
  });

  test.afterAll(async () => {
    if (db) {
      await db.query(`DELETE FROM notifications WHERE category = 'Inventory Alerts' AND title LIKE $1`, [
        `%${lotCode}%`,
      ]);
      await db.query(`DELETE FROM notifications WHERE category = 'Approvals' AND title = 'SEO Article Pending Review'`);
      await db.query(`DELETE FROM seo_articles WHERE slug = $1`, [articleSlug]);
      await db.query(
        `DELETE FROM product_batches WHERE product_id IN (SELECT id FROM products WHERE name = $1)`,
        [prodName],
      );
      await db.query(`DELETE FROM products WHERE name = $1`, [prodName]);
      await db.query(`DELETE FROM manufacturers WHERE company_name = $1`, [mfgName]);
      await db.query(`DELETE FROM coupons WHERE code = $1`, [couponCode]);
      await db.end();
    }
  });

  test('J11 + J12 full workflow on Desktop (1440x900) and Mobile (390x844)', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    attachErrorGuards(page, consoleErrors, pageErrors, hydrationWarnings);

    const loginPage = new AdminLoginPage(page);
    const articlesPage = new AdminArticlesPage(page, ADMIN_PREFIX);
    const masterDataPage = new AdminMasterDataPage(page, ADMIN_PREFIX);
    const productsPage = new AdminProductsPage(page, ADMIN_PREFIX);
    const batchesModal = new AdminBatchesModal(page);
    const couponsPage = new AdminCouponsPage(page, ADMIN_PREFIX);

    // -----------------------------------------------------------------------
    // J11: BASIC_ADMIN drafts + submits -> Manager publishes -> Public + Audit
    // -----------------------------------------------------------------------
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginPage.loginAsStaff('admin@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);
    await articlesPage.goto();
    await assertNoOverflow(page);
    await assertCleanCopy(page);

    await articlesPage.createDraft({
      title: articleTitle,
      slug: articleSlug,
      category: 'Pharmacy & BPOM',
      bodyHtml: '<h2>Home Storage</h2><p>Store medicines in cool dry places away from children.</p>',
      coverPngBuffer: TINY_PNG,
    });
    await articlesPage.expectPublishButtonAbsent();
    await articlesPage.submitForReview();
    await articlesPage.expectPublishButtonAbsent();

    // Switch to ADMIN_MANAGER
    await page.context().clearCookies();
    await loginPage.loginAsStaff('manager@clinicfourteens.local', 'ClinicFourteens#2026', ADMIN_PREFIX);
    await articlesPage.goto();
    await articlesPage.openArticleByTitle(articleTitle);
    await articlesPage.approveAndPublish();
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j11-articles-desktop.png'), fullPage: true });

    // Confirm public render on /articles/:slug
    await page.goto(`/articles/${articleSlug}`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: articleTitle })).toBeVisible();
    await expect(page.locator(`img[alt="Cover image for ${articleTitle}"]`)).toBeVisible();
    await assertCleanCopy(page);
    await assertAxeClean(page);

    // Verify seo_articles_audit DB rows
    const artAudit = await db.query<{ action: string }>(
      `SELECT sa.action FROM seo_articles_audit sa
       JOIN seo_articles a ON a.id = sa.entity_id
       WHERE a.slug = $1`,
      [articleSlug],
    );
    expect(artAudit.rows.map((r) => r.action)).toContain('ARTICLE_PUBLISHED');

    // -----------------------------------------------------------------------
    // J12: Master Data -> 409 In Use -> BPOM Product -> Batch <=90d -> Coupon
    // -----------------------------------------------------------------------
    await masterDataPage.goto('manufacturers');
    await assertAxeClean(page);
    await masterDataPage.createManufacturer({
      companyName: mfgName,
      city: 'Surabaya',
      country: 'Indonesia',
      defaultCpobNotes: 'CPOB-J12',
    });
    await masterDataPage.attemptDeleteManufacturer(seededMfgName);
    await expect(page.getByText(/Cannot delete: record is currently referenced/i)).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j12-masterdata-desktop.png'), fullPage: true });

    await productsPage.goto();
    await productsPage.createOtcProduct({
      name: prodName,
      priceIdr: '35000',
      bpomNie: prodNie,
      cpobCertRef: 'CPOB-J12-001',
      manufacturerName: mfgName,
    });
    await productsPage.openBatchesFor(prodName);
    await batchesModal.expectOpen();

    // Short shelf-life (< 6 months) blocked in UI
    await batchesModal.fillAndSubmitBatch({
      lotCode,
      manufactureDate: '2026-01-01',
      expiryDate: '2026-05-01',
      quantity: '20',
    });
    await expect(page.getByText(/at least 6 calendar months/i)).toBeVisible();

    // Valid batch within <= 90 days triggers EXPIRING_SOON badge
    await batchesModal.fillAndSubmitBatch({
      lotCode,
      manufactureDate: addDaysIso(-220),
      expiryDate: addDaysIso(45),
      quantity: '20',
    });
    await batchesModal.confirmCreate();
    await expect(page.getByText(/EXPIRING_SOON \(≤90d\)/i).first()).toBeVisible();
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j12-batches-desktop.png'), fullPage: true });
    await batchesModal.close();

    // Verify Overview KPI / Inventory Alerts reflect <=90d expiring batch
    await page.goto(`/${ADMIN_PREFIX}/overview`, { waitUntil: 'networkidle' });
    await expect(page.getByText(/Expiring Batches/i).first()).toBeVisible();
    await expect(page.getByText(/BPOM batches require FEFO priority/i)).toBeVisible();

    // Coupons page (OTC Only badge + creation)
    await couponsPage.goto();
    await couponsPage.createOtcCoupon({ code: couponCode, discountValue: '15' });
    await expect(page.getByText('OTC Only').first()).toBeVisible();
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j12-coupons-desktop.png'), fullPage: true });

    // Mobile 390x844 overflow & a11y spot-check
    await page.setViewportSize({ width: 390, height: 844 });
    await productsPage.goto();
    await assertNoOverflow(page);
    await assertCleanCopy(page);
    await assertAxeClean(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'j12-products-mobile.png'), fullPage: true });

    await articlesPage.goto();
    await assertNoOverflow(page);
    await assertAxeClean(page);

    expect(hydrationWarnings, 'React hydration #418 warnings detected').toEqual([]);
    expect(pageErrors, 'Uncaught page errors detected').toEqual([]);
    expect(consoleErrors, 'Console errors detected').toEqual([]);
  });
});
