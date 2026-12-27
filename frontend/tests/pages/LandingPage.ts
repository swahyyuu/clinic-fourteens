import { expect, type Page } from '@playwright/test';

export class LandingPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    const res = await this.page.goto('/', { waitUntil: 'load' });
    expect(res?.status()).toBe(200);
    await this.page.evaluate(() => document.fonts.ready);
  }

  async expectCorePillarsAndLiveSections(): Promise<void> {
    await expect(
      this.page.getByRole('heading', { name: /Three Pillars of Care/i }),
    ).toBeVisible();
    await expect(
      this.page.getByRole('heading', { name: /BPOM-Verified Pharmacy/i }),
    ).toBeVisible();
    await expect(
      this.page.getByRole('heading', { name: /15-Minute Specialist Chat/i }),
    ).toBeVisible();
    await expect(
      this.page.getByRole('heading', { name: /30-Minute Clinic Visits/i }),
    ).toBeVisible();
    await expect(
      this.page.getByRole('heading', { name: /Featured Specialists/i }),
    ).toBeVisible();
    await expect(
      this.page.getByRole('heading', { name: /Latest Health Guide Articles/i }),
    ).toBeVisible();
  }

  async openGuide(): Promise<void> {
    await this.page.getByRole('link', { name: 'Usage Guide' }).first().click();
    await this.page.waitForURL('**/guide');
  }

  async openFaq(): Promise<void> {
    await this.page.getByRole('link', { name: 'FAQ Center' }).first().click();
    await this.page.waitForURL('**/faq');
  }

  async openFirstArticle(): Promise<void> {
    const articleHeadingLink = this.page
      .locator('section[aria-labelledby="articles-heading"] article h3 a')
      .first();
    await expect(articleHeadingLink).toBeVisible();
    await articleHeadingLink.click();
    await this.page.waitForURL('**/articles/*');
  }
}
