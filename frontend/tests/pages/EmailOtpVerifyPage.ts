import { expect, type Page } from '@playwright/test';

export class EmailOtpVerifyPage {
  constructor(private readonly page: Page) {}

  async waitForPage(): Promise<void> {
    await this.page.waitForURL(/\/verify-email/);
    await expect(this.page.getByRole('heading', { name: /Verify your email/i })).toBeVisible();
  }

  async verifyCode(code: string): Promise<void> {
    await this.page.getByLabel('6-digit verification code').fill(code);
    await this.page.getByRole('button', { name: /Verify & Continue/i }).click();
    await this.page.waitForURL(/\/account\/profile/);
  }
}
