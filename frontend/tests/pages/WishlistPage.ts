import { expect, type Locator, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class WishlistPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/account/wishlist', { waitUntil: 'load' });
    await expect(
      this.page.getByRole('heading', { name: /Saved Medicines \(Wishlist\)/i }),
    ).toBeVisible();
    await expect(
      this.page.getByRole('status', { name: 'Loading saved medicine' }).first(),
    ).toBeHidden();
  }

  itemRow(name: string): Locator {
    return this.page.locator('li', { hasText: name });
  }

  async expectMoveToCartState(name: string, enabled: boolean): Promise<void> {
    const btn = this.itemRow(name).getByRole('button', { name: 'Move to Cart' });
    if (enabled) await expect(btn).toBeEnabled();
    else await expect(btn).toBeDisabled();
  }

  async moveToCart(name: string): Promise<void> {
    await this.itemRow(name).getByRole('button', { name: 'Move to Cart' }).click();
    await expect(this.page.getByRole('status').filter({ hasText: name })).toBeVisible();
  }

  async removeItem(name: string): Promise<void> {
    await this.itemRow(name)
      .getByRole('button', { name: `Remove ${name} from wishlist` })
      .click();
    await confirmStandardModal(this.page, 'Remove Item');
    await expect(this.itemRow(name)).toHaveCount(0);
  }

  async clearAllIfNonEmpty(): Promise<void> {
    const clearBtn = this.page.getByRole('button', { name: 'Clear Wishlist' });
    if (await clearBtn.isVisible().catch(() => false)) {
      await clearBtn.click();
      await confirmStandardModal(this.page, 'Clear All');
      await expect(this.page.getByText('Your wishlist is empty')).toBeVisible();
    }
  }
}
