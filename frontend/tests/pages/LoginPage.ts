import { expect, type Page } from '@playwright/test';
import { waitForE2eLoginSlot } from './login-rate-limit.helper';

export class LoginPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/login', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Sign in to Clinic Fourteens/i })).toBeVisible();
  }

  async loginWithPassword(email: string, password: string): Promise<void> {
    await this.page.getByRole('tab', { name: /Email & Password/i }).click();
    await this.page.getByLabel('Email address').fill(email);
    await this.page.getByLabel('Password', { exact: true }).fill(password);
    await waitForE2eLoginSlot();
    await this.page.getByRole('button', { name: /^Sign In$/i }).click();
  }

  async loginWithPin(email: string, pin: string): Promise<void> {
    await this.page.getByRole('tab', { name: /6-Digit PIN/i }).click();
    await this.page.getByLabel('Email address').fill(email);
    await this.page.getByLabel('6-digit login PIN').fill(pin);
    await waitForE2eLoginSlot();
    await this.page.getByRole('button', { name: /Sign In with PIN/i }).click();
  }
}
