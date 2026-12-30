import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class LiveChatCheckoutPage {
  constructor(private readonly page: Page) {}

  async goto(params?: { doctorId?: string; type?: 'GENERAL_SPECIALIST' | 'OBAT_KERAS_PRODUCT'; productId?: string }): Promise<void> {
    const qs = new URLSearchParams();
    if (params?.doctorId) qs.set('doctorId', params.doctorId);
    if (params?.type) qs.set('type', params.type);
    if (params?.productId) qs.set('productId', params.productId);
    const url = qs.toString() ? `/consultations/new?${qs.toString()}` : '/consultations/new';
    await this.page.goto(url);
    await expect(
      this.page.getByRole('heading', { name: /Start 15-Minute Specialist Live Consultation/i }),
    ).toBeVisible();
  }

  async selectPaymentMethod(label: string): Promise<void> {
    await this.page.getByRole('button', { name: new RegExp(label, 'i') }).first().click();
  }

  async proceedAndConfirmPaidFinality(): Promise<void> {
    await this.page.getByRole('button', { name: /Proceed to Live Consultation Payment/i }).click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/cannot be cancelled or refunded/i);
    await confirmStandardModal(this.page, 'Confirm & Continue to Payment');
    await expect(this.page.getByRole('button', { name: /Complete Payment/i })).toBeVisible();
  }

  async completePayment(): Promise<string> {
    await this.page.getByRole('button', { name: /Complete Payment/i }).click();
    await this.page.waitForURL(/\/account\/chats\/[0-9a-f-]+/i);
    const match = /\/account\/chats\/([0-9a-f-]+)/i.exec(this.page.url());
    return match?.[1] ?? '';
  }
}
