import { expect, type Locator, type Page } from '@playwright/test';

export class CatalogPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/pharmacy', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: 'Pharmacy Catalog' })).toBeVisible();
  }

  async selectQuickChip(label: string): Promise<void> {
    const group = this.page.getByRole('group', { name: 'Quick category filters' });
    const chip = group.getByRole('button', { name: label, exact: true });
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
  }

  async search(query: string): Promise<void> {
    await this.page.getByLabel(/Search medicine, active ingredient/i).fill(query);
    await this.page.getByRole('button', { name: 'Search', exact: true }).click();
  }

  productCard(name: string): Locator {
    return this.page.locator('article', { hasText: name });
  }

  async openProduct(name: string): Promise<void> {
    await this.productCard(name).getByRole('link', { name }).click();
    await this.page.waitForURL(/\/pharmacy\/[a-z0-9-]+/);
  }

  async toggleWishlistOnCard(name: string): Promise<void> {
    await this.productCard(name)
      .getByRole('button', { name: new RegExp(`(Save|Remove) ${name}`, 'i') })
      .click();
  }

  async addToCartOnCard(name: string): Promise<void> {
    await this.productCard(name).getByRole('button', { name: 'Add to Cart' }).click();
  }
}
