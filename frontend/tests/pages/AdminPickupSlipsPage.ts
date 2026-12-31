import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';
import { opsUrl } from './hosts.helper';

export class AdminPickupSlipsPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto(opsUrl('/pickup-slips'));
    await this.page.getByRole('heading', { name: /Pickup Slips Counter/i }).waitFor({
      state: 'visible',
    });
  }

  async lookup(refOrQr: string): Promise<void> {
    await this.page.getByLabel(/Lookup Pickup Ref ID or Signed QR Payload/i).fill(refOrQr);
    await this.page.getByRole('button', { name: 'Lookup Slip' }).click();
    await expect(this.page.getByText(/KYC Verified/i)).toBeVisible();
  }

  async redeem(note?: string): Promise<void> {
    if (note) {
      await this.page.getByLabel(/Counter Handover Note/i).fill(note);
    }
    await this.page.getByRole('button', { name: /Mark as Redeemed \/ Picked Up/i }).click();
    await confirmTypedPhraseModal(this.page, 'REDEEM', 'Mark as Redeemed');
    await expect(this.page.getByRole('dialog')).toBeHidden();
    await expect(this.page.getByRole('status').filter({ hasText: /REDEEMED_OFFLINE/i })).toBeVisible();
  }
}
