import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class AdminBatchesModal {
  constructor(private readonly page: Page) {}

  async expectOpen(): Promise<void> {
    await expect(this.page.getByRole('region', { name: /Batches and lots for/i })).toBeVisible();
  }

  async fillAndSubmitBatch(params: {
    lotCode: string;
    manufactureDate: string;
    expiryDate: string;
    quantity: string;
  }): Promise<void> {
    await this.page.getByLabel(/Lot Code/i).fill(params.lotCode);
    await this.page.getByLabel('Manufacture Date').fill(params.manufactureDate);
    await this.page.getByLabel(/Expiry Date/i).fill(params.expiryDate);
    await this.page.getByLabel('Quantity').fill(params.quantity);
    await this.page.getByRole('button', { name: 'Add Batch' }).click();
  }

  async confirmCreate(): Promise<void> {
    await confirmTypedPhraseModal(this.page, 'CREATE', 'Create Batch');
    await expect(this.page.getByRole('status').filter({ hasText: /Batch added/i })).toBeVisible();
  }

  async close(): Promise<void> {
    await this.page.getByRole('button', { name: 'Close batches modal' }).click();
  }
}
