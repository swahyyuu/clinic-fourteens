import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';
import { opsUrl } from './hosts.helper';

export class AdminOrdersPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto(opsUrl('/orders'));
    await this.page.getByRole('heading', { name: /Orders Operations/i }).waitFor({ state: 'visible' });
  }

  async openOrderByRef(orderRef: string): Promise<void> {
    await this.page.getByLabel('Search orders by reference').fill(orderRef);
    const row = this.page.getByRole('row').filter({ hasText: orderRef }).first();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Manage' }).click();
    await expect(
      this.page.getByRole('heading', { name: new RegExp(orderRef) }),
    ).toBeVisible();
  }

  async advanceStatus(nextStatus: string, trackingNumber?: string): Promise<void> {
    await this.page.getByLabel('Advance Status').selectOption(nextStatus);
    if (nextStatus === 'SHIPPED' && trackingNumber) {
      await this.page.getByLabel('Tracking Number').fill(trackingNumber);
    }
    await this.page.getByRole('button', { name: 'Update Order Status' }).click();
    await confirmTypedPhraseModal(this.page, 'CONFIRM', 'Update Status');
  }
}
