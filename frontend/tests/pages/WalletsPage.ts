import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class WalletsPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/account/wallets', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Link an E-Wallet/i })).toBeVisible();
  }

  async requestChallenge(provider: 'OVO' | 'GOPAY' | 'DANA', phone: string): Promise<void> {
    const label = provider === 'GOPAY' ? 'GoPay' : provider;
    await this.page.getByRole('radio', { name: new RegExp(label, 'i') }).click();
    await this.page.getByLabel(/mobile number/i).fill(phone);
    await this.page.getByRole('button', { name: /Send Verification Code/i }).click();
    await expect(this.page.getByLabel('6-digit verification code')).toBeVisible();
  }

  async completeLink(provider: 'OVO' | 'GOPAY' | 'DANA', code: string): Promise<void> {
    await this.page.getByLabel('6-digit verification code').fill(code);
    await this.page.getByRole('button', { name: new RegExp(`Link ${provider}`, 'i') }).click();
    await confirmStandardModal(this.page, 'Confirm Link');
    await expect(this.page.getByText(/0812\*{4}890/)).toBeVisible();
  }

  async unlinkFirst(): Promise<void> {
    await this.page.getByRole('button', { name: /^Unlink$/i }).first().click();
    await confirmStandardModal(this.page, 'Unlink Wallet');
    await expect(this.page.getByText(/No e-wallets linked/i)).toBeVisible();
  }
}
