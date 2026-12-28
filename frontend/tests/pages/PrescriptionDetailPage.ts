import { expect, type Page } from '@playwright/test';

export class PrescriptionDetailPage {
  constructor(private readonly page: Page) {}

  async goto(prescriptionId: string): Promise<void> {
    await this.page.goto(`/account/prescriptions/${prescriptionId}`);
    await expect(this.page.getByTestId('rx-signature-badge')).toBeVisible();
  }

  async expectVerifiedSignature(): Promise<void> {
    await expect(this.page.getByTestId('rx-signature-badge')).toContainText(
      'Ed25519 Signature Verified',
    );
  }

  async clickOrderOnline(): Promise<void> {
    await this.page.getByTestId('path-a-order-online').click();
  }

  async expectConsumedOnlinePathBDisabled(): Promise<void> {
    await expect(this.page.getByTestId('rx-status-badge')).toContainText('CONSUMED ONLINE');
    await expect(this.page.getByTestId('path-b-pickup-slip')).toBeDisabled();
  }
}
