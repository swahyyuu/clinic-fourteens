import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class CheckoutPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/checkout');
    await expect(this.page.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  }

  async selectFulfillment(labelPattern: RegExp): Promise<void> {
    await this.page.getByRole('radio', { name: labelPattern }).check();
  }

  async selectPaymentMethod(labelPattern: RegExp): Promise<void> {
    await this.page.getByRole('radio', { name: labelPattern }).check();
  }

  async placeOrderAndConfirmPaidFinality(): Promise<void> {
    await this.page.getByRole('button', { name: 'Place Order & Pay' }).click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toContainText(/cannot be cancelled or refunded/i);
    await confirmStandardModal(this.page, 'Confirm & Proceed to Payment');
  }

  async expectGrandTotalContains(text: string): Promise<void> {
    await expect(this.page.getByTestId('checkout-grand-total')).toContainText(text);
  }
}
