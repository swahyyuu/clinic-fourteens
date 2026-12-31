import { expect, type Page } from '@playwright/test';

export class ProductDetailPage {
  constructor(private readonly page: Page) {}

  async goto(slug: string): Promise<void> {
    await this.page.goto(`/pharmacy/${slug}`, { waitUntil: 'load' });
    await expect(this.page.locator('h1')).toBeVisible();
  }

  async expectProvenanceAndClinicalSpecs(): Promise<void> {
    await expect(this.page.getByText('BPOM Verified').first()).toBeVisible();
    const bpomTab = this.page.getByRole('tab', { name: 'BPOM & Storage' });
    await bpomTab.click();
    await expect(this.page.getByText(/BPOM NIE \(15-Char\)/i)).toBeVisible();
    await expect(this.page.getByText(/Manufacturer & CPOB/i)).toBeVisible();
    await expect(this.page.getByText(/Expiry:\s*(?:[A-Z][a-z]{2} \d{4}|unavailable)/i)).toBeVisible();

    const clinicalHeading = this.page.getByRole('heading', { name: 'Clinical & Handling Ways' });
    await clinicalHeading.scrollIntoViewIfNeeded();
    for (const heading of [
      'Active Ingredients',
      'Indications (Best Used For)',
      'Target Symptoms',
      'Dosage & Administration',
      'Contraindications',
      'Side Effects',
      'Storage Conditions',
    ]) {
      await expect(this.page.getByRole('heading', { name: heading })).toBeVisible();
    }
  }

  async expectObatBebasTerbatasWarning(): Promise<void> {
    await expect(
      this.page.getByText(/Obat Bebas Terbatas — Follow Dosage & Warning Notice/i),
    ).toBeVisible();
  }

  async expectObatKerasGuarded(): Promise<void> {
    await expect(this.page.locator('[data-classification="OBAT_KERAS"]').first()).toBeVisible();
    await expect(
      this.page.getByRole('button', { name: /Add to Cart \(Prescription Required\)/i }),
    ).toBeDisabled();
    const consultHeading = this.page.getByRole('heading', { name: /^Consult Specialist$/i });
    await consultHeading.scrollIntoViewIfNeeded();
    await expect(consultHeading).toBeVisible();
    await expect(this.page.getByText(/Obat Keras Consultation Rate/i).first()).toBeVisible();
  }

  async saveToWishlist(): Promise<void> {
    const btn = this.page.getByRole('button', { name: /Save to Wishlist/i });
    await btn.click();
    const dialog = this.page.getByRole('dialog');
    if (await dialog.isVisible({ timeout: 2500 }).catch(() => false)) {
      await dialog.getByRole('button', { name: /Close|Dismiss|Continue|OK/i }).first().click();
      await expect(dialog).toBeHidden();
    }
    await expect(this.page.getByRole('button', { name: /^Saved$/i })).toBeVisible();
  }

  async setQuantityAndAddToCart(targetQty: number): Promise<void> {
    const qtyEl = this.page.getByTestId('detail-qty-value');
    for (let i = 1; i < targetQty; i++) {
      await this.page.getByRole('button', { name: 'Increase quantity' }).click();
    }
    await expect(qtyEl).toHaveText(String(targetQty));
    await this.page.getByRole('button', { name: /^Add to Cart$/i }).click();
    const dialog = this.page.getByRole('dialog');
    if (await dialog.isVisible({ timeout: 2500 }).catch(() => false)) {
      await expect(dialog).toContainText(/Thank you/i);
      await dialog.getByRole('button', { name: /Close|Continue Shopping|Dismiss/i }).first().click();
      await expect(dialog).toBeHidden();
    } else {
      await expect(this.page.getByRole('status').filter({ hasText: /Added/i })).toBeVisible();
    }
  }
}
