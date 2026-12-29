import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class DeveloperInspectModal {
  constructor(private readonly page: Page) {}

  async requestEmailOtp(): Promise<void> {
    const dialog = this.page.getByRole('dialog', { name: /Developer Inline Content Audit/i });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Request Email OTP/i }).click();
    await expect(dialog.getByText(/verification code was sent/i)).toBeVisible();
  }

  async verifyStepUpCode(code: string): Promise<void> {
    const dialog = this.page.getByRole('dialog', { name: /Developer Inline Content Audit/i });
    await dialog.getByLabel(/6-Digit Email OTP Code/i).fill(code);
    await dialog.getByRole('button', { name: /Verify Step-Up/i }).click();
    await expect(dialog.getByLabel(/Inline Reason Note/i)).toBeVisible();
  }

  async submitInlineReason(reasonNote: string): Promise<void> {
    const dialog = this.page.getByRole('dialog', { name: /Developer Inline Content Audit/i });
    await dialog.getByLabel(/Inline Reason Note/i).fill(reasonNote);
    await dialog.getByRole('button', { name: /Continue to Audit Confirm/i }).click();
    await confirmTypedPhraseModal(this.page, 'INSPECT', 'Log & Inspect');
    await expect(dialog.getByText(/Read-Only Decrypted View/i)).toBeVisible();
  }

  async closeAndClear(): Promise<void> {
    await this.page.getByRole('button', { name: /Close & Clear View/i }).click();
    await expect(
      this.page.getByRole('dialog', { name: /Developer Inline Content Audit/i }),
    ).toBeHidden();
  }
}
