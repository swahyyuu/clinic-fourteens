import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class KycVerificationPage {
  constructor(private readonly page: Page) {}

  async expectLoaded(): Promise<void> {
    await expect(
      this.page.getByRole('heading', { name: /Obat Keras Identity Verification/i }),
    ).toBeVisible();
  }

  async enterNik(nik: string): Promise<void> {
    await this.page.locator('#kyc-nik-input').fill(nik);
  }

  async captureLiveCameraFrame(): Promise<void> {
    await this.page.getByTestId('kyc-enable-camera-btn').click();
    const captureBtn = this.page.getByTestId('kyc-capture-btn');
    await expect(captureBtn).toBeVisible({ timeout: 10_000 });
    await captureBtn.click();
    await expect(this.page.getByText(/Frame Captured/i)).toBeVisible();
  }

  async acceptConsent(): Promise<void> {
    await this.page.locator('#kyc-uupdp-consent').check();
  }

  async submitAndConfirm(): Promise<void> {
    const submitBtn = this.page.getByTestId('kyc-submit-btn');
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();
    await confirmStandardModal(this.page, 'Submit Verification');
  }
}
