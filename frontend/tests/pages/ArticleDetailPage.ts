import { expect, type Page } from '@playwright/test';

export class ArticleDetailPage {
  constructor(private readonly page: Page) {}

  async goto(slug: string) {
    return this.page.goto(`/articles/${slug}`, { waitUntil: 'load' });
  }

  async expectValidSeoArticle(): Promise<void> {
    await expect(this.page.locator('article h1')).toBeVisible();

    const canonical = this.page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveCount(1);
    const href = await canonical.getAttribute('href');
    expect(href).toMatch(/\/articles\/[a-z0-9-]+$/);

    const jsonLdRaw = await this.page
      .locator('script[type="application/ld+json"]')
      .first()
      .textContent();
    expect(jsonLdRaw).toBeTruthy();
    const jsonLd = JSON.parse(jsonLdRaw!) as Record<string, unknown>;
    expect(jsonLd['@type']).toBe('Article');
    expect(typeof jsonLd.headline).toBe('string');

    // Confirm zero script tags inside article body HTML
    const bodyScripts = await this.page.locator('article .mt-6 script').count();
    expect(bodyScripts).toBe(0);
  }
}
