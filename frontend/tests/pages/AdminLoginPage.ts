import { expect, type Page } from '@playwright/test';
import { waitForE2eLoginSlot } from './login-rate-limit.helper';

export class AdminLoginPage {
  constructor(private readonly page: Page) {}

  async loginAsStaff(email: string, password: string, adminPrefix: string): Promise<void> {
    await this.page.goto('/login', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Sign in to Clinic Fourteens/i })).toBeVisible();
    await this.page.getByRole('tab', { name: /Email & Password/i }).click();
    await this.page.getByLabel('Email address').fill(email);
    await this.page.getByLabel('Password', { exact: true }).fill(password);
    await waitForE2eLoginSlot();
    await this.page.getByRole('button', { name: /^Sign In$/i }).click();
    await this.page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 15_000 });
    await this.page.goto(`/${adminPrefix}/overview`, { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Store Dashboard Overview/i })).toBeVisible();
  }
}
