import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class OrderDetailPage {
  constructor(private readonly page: Page) {}

  async expectStatus(expectedLabel: string): Promise<void> {
    await expect(this.page.getByTestId('order-status-badge')).toContainText(expectedLabel);
  }

  async expectPaidFinalityNoCancelRefund(): Promise<void> {
    await expect(this.page.getByRole('button', { name: /cancel|refund/i })).toHaveCount(0);
    await expect(
      this.page.getByRole('link', { name: /Need Help\? Open Support Ticket/i }),
    ).toBeVisible();
  }

  async confirmOrderReceived(): Promise<void> {
    await this.page.getByRole('button', { name: 'Confirm Order Received' }).click();
    await confirmStandardModal(this.page, 'Confirm Received');
  }

  async openReviewModal(): Promise<void> {
    await this.page.getByRole('button', { name: 'Write Review' }).first().click();
  }
}
