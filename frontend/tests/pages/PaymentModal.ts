import { expect, type Page } from '@playwright/test';

export class PaymentModal {
  constructor(private readonly page: Page) {}

  async expectSettlementVisible(): Promise<void> {
    await expect(
      this.page.getByRole('region', { name: 'Payment settlement' }),
    ).toBeVisible();
    await expect(
      this.page.getByRole('button', { name: 'Complete Payment' }),
    ).toBeVisible();
  }

  async completePayment(): Promise<void> {
    await this.page.getByRole('button', { name: 'Complete Payment' }).click();
  }
}
