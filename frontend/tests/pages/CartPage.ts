import { expect, type Locator, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class CartPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/cart', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: 'Shopping Cart' })).toBeVisible();
    await expect(
      this.page.getByRole('status', { name: 'Loading cart item' }).first(),
    ).toBeHidden();
  }

  itemRow(name: string): Locator {
    return this.page.locator('li', { hasText: name });
  }

  async increaseQuantity(name: string): Promise<void> {
    await this.itemRow(name)
      .getByRole('button', { name: `Increase quantity of ${name}` })
      .click();
  }

  async applyCoupon(code: string): Promise<void> {
    await this.page.getByLabel(/OTC-Only Coupon/i).fill(code);
    await this.page.getByRole('button', { name: 'Apply', exact: true }).click();
  }

  async removeCoupon(code: string): Promise<void> {
    await this.page.getByRole('button', { name: `Remove coupon ${code}` }).click();
    await expect(this.page.getByLabel(/OTC-Only Coupon/i)).toBeVisible();
  }

  async removeItem(name: string): Promise<void> {
    await this.itemRow(name)
      .getByRole('button', { name: `Remove ${name} from cart` })
      .click();
    await confirmStandardModal(this.page, 'Remove Item');
    await expect(this.itemRow(name)).toHaveCount(0);
  }

  async proceedToCheckout(): Promise<void> {
    await this.page.getByRole('button', { name: 'Proceed to Checkout' }).click();
    await confirmStandardModal(this.page, 'Confirm & Continue');
    await this.page.waitForURL('**/checkout');
  }

  async clearCartIfNonEmpty(): Promise<void> {
    const clearBtn = this.page.getByRole('button', { name: 'Clear Cart' });
    if (await clearBtn.isVisible().catch(() => false)) {
      await clearBtn.click();
      await confirmStandardModal(this.page, 'Clear Cart');
      await expect(this.page.getByText('Your cart is empty')).toBeVisible();
    }
  }
}
