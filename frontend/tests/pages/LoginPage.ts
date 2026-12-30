import { expect, type Page } from '@playwright/test';
import { waitForE2eLoginSlot } from './login-rate-limit.helper';

export class LoginPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/login', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Sign in to Clinic Fourteens/i })).toBeVisible();
  }

  async loginWithPassword(email: string, password: string): Promise<void> {
    await this.page.getByLabel('Email address').fill(email);
    await this.page.getByLabel('Password', { exact: true }).fill(password);
    await waitForE2eLoginSlot();
    await this.page.getByRole('button', { name: /^Sign In$/i }).click();
  }

  async loginWithPinChallenge(email: string, password: string, pin: string): Promise<void> {
    await this.loginWithPassword(email, password);
    const pinInput = this.page.getByLabel(/6-digit/i);
    await expect(pinInput).toBeVisible();
    await pinInput.fill(pin);
    await this.page.getByRole('button', { name: /Verify PIN|Confirm|Sign In/i }).click();
  }
}
