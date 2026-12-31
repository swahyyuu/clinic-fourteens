import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ArticleDetailPage } from '../pages/ArticleDetailPage';
import { CredentialPreviewTab } from '../pages/CredentialPreviewTab';
import { DoctorDirectoryPage } from '../pages/DoctorDirectoryPage';
import { DoctorProfilePage } from '../pages/DoctorProfilePage';
import { LandingPage } from '../pages/LandingPage';

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;
const SCREENSHOT_DIR = path.resolve(process.cwd(), '../tmp/wave-1.1-screenshots');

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

function attachErrorCollectors(page: Page) {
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

test('J1 public discovery: landing -> guide/FAQ -> article/draft 404 -> doctor -> new-tab PDF.js STR/SIP', async ({
  page,
}, testInfo) => {
  const errors = attachErrorCollectors(page);
  const tag = testInfo.project.name;

  // 1. Landing Page
  const landing = new LandingPage(page);
  await landing.goto();
  await landing.expectCorePillarsAndLiveSections();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `landing-${tag}.png`), fullPage: false });

  // 2. User Guide accordion & FAQ search
  await landing.openGuide();
  const paidFinalityAccordion = page.getByRole('button', { name: /Payments & Strict Paid Finality/i });
  await expect(paidFinalityAccordion).toBeVisible();
  await paidFinalityAccordion.click();
  await expect(paidFinalityAccordion).toHaveAttribute('aria-expanded', 'true');
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  await page.goto('/faq', { waitUntil: 'load' });
  const faqSearch = page.getByLabel('Search questions');
  await faqSearch.fill('Ed25519');
  await expect(page.getByText(/Ed25519 E-Prescription/i).first()).toBeVisible();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  // 3. Published SEO Article detail + Draft Article 404
  await landing.goto();
  await landing.openFirstArticle();
  const articleDetail = new ArticleDetailPage(page);
  await articleDetail.expectValidSeoArticle();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  const draftRes = await articleDetail.goto('draft-antibiotic-stewardship-guide');
  expect(draftRes?.status()).toBe(404);

  // 4. Doctor Directory filter -> Doctor Profile STR/SIP metadata
  const directory = new DoctorDirectoryPage(page);
  await directory.goto();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `doctors-${tag}.png`), fullPage: false });

  await page
    .locator('[aria-label="Filter by specialty"]')
    .getByRole('button', { name: 'Dokter Umum', exact: true })
    .click();
  await expect(page.locator('article').first()).toContainText('Dokter Umum');
  // Visitor must not see Online status badges or Online Now filter
  await expect(page.locator('[data-doctor-status]')).toHaveCount(0);
  await directory.openFiltersPanel();
  await expect(page.getByTestId('doctor-filters-panel')).not.toContainText('Online Now');
  const profilePath = await directory.openDoctorProfileByIndex(0);
  const doctorId = profilePath.split('/').pop()!;

  const profile = new DoctorProfilePage(page);
  await profile.expectCredentialMetadata();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);

  // 5. New-tab PDF.js <canvas> Preview STR & SIP (watermarked, zero download/print)
  const strTab = await profile.openCredentialInNewTab('str');
  const strErrors = attachErrorCollectors(strTab);
  const strViewer = new CredentialPreviewTab(strTab);
  await strViewer.expectWatermarkedCanvasWithoutDownloadControls();
  await assertNoOverflow(strTab);
  await assertCleanCopy(strTab);
  await assertAxeClean(strTab);
  await strTab.screenshot({
    path: path.join(SCREENSHOT_DIR, `credential-str-${tag}.png`),
    fullPage: false,
  });
  expect(strErrors.pageErrors).toEqual([]);
  await strTab.close();

  const sipTab = await profile.openCredentialInNewTab('sip');
  const sipViewer = new CredentialPreviewTab(sipTab);
  await sipViewer.expectWatermarkedCanvasWithoutDownloadControls();
  await sipTab.close();

  // Direct unauthenticated stream request without valid token must return 404
  const unauthStream = await page.request.get(`/api/public/doctors/${doctorId}/credentials/str/stream`);
  expect(unauthStream.status()).toBe(404);

  // Ignore expected 404 console error from testing draft-article 404 above
  const nonExpectedConsoleErrors = errors.consoleErrors.filter(
    (msg) => !msg.includes('status of 404'),
  );
  expect(errors.pageErrors).toEqual([]);
  expect(nonExpectedConsoleErrors).toEqual([]);
});

test('sitemap.xml and robots.txt publish public routes and omit ops/admin/doctor routes', async ({
  request,
}) => {
  const sitemapRes = await request.get('/sitemap.xml');
  expect(sitemapRes.status()).toBe(200);
  const sitemapXml = await sitemapRes.text();
  expect(sitemapXml).toContain('/articles/how-to-verify-bpom-nie');
  expect(sitemapXml).not.toContain('draft-antibiotic-stewardship-guide');
  for (const hidden of ['/admin', '/ops', '/api/ops', '/api/doctor', '/doctor/workspace']) {
    expect(sitemapXml).not.toContain(hidden);
  }

  const robotsRes = await request.get('/robots.txt');
  expect(robotsRes.status()).toBe(200);
  const robotsTxt = await robotsRes.text();
  expect(robotsTxt).toContain('Sitemap:');
  expect(robotsTxt).toContain('/api/');
  for (const hidden of ['/admin', '/ops', '/doctor/workspace']) {
    expect(robotsTxt).not.toContain(hidden);
  }
});
