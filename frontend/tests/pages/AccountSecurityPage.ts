import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class AccountSecurityPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/account/security', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Optional 6-Digit Login PIN/i })).toBeVisible();
  }

  async enablePin(currentPassword: string, pin: string): Promise<void> {
    await this.page.getByLabel('Current password').fill(currentPassword);
    await this.page.getByLabel(/Set 6-digit PIN|New 6-digit PIN/i).fill(pin);
    await this.page.getByRole('button', { name: /Enable Login PIN|Update Login PIN/i }).click();
    await confirmStandardModal(this.page, 'Confirm PIN');
    await expect(this.page.getByText('PIN Enabled')).toBeVisible();
  }

  async expectCurrentDeviceListed(): Promise<void> {
    await expect(this.page.getByRole('heading', { name: /Active Login Devices/i })).toBeVisible();
    await expect(this.page.getByText('Current Device')).toBeVisible();
  }
}
