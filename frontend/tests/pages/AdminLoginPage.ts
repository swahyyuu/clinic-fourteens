import { expect, type Page } from '@playwright/test';
import { opsUrl } from './hosts.helper';
import { waitForE2eLoginSlot } from './login-rate-limit.helper';

export class AdminLoginPage {
  constructor(private readonly page: Page) {}

  async loginAsStaff(email: string, password: string): Promise<void> {
    await this.page.goto(opsUrl('/login'), { waitUntil: 'load' });
    await expect(
      this.page.getByRole('heading', { name: /Operations Console Sign In/i }),
    ).toBeVisible();
    await expect(this.page.locator('a[href="/register"]')).toHaveCount(0);
    await expect(this.page.locator('#login-pin')).toHaveCount(0);
    await this.page.getByLabel('Email address').fill(email);
    await this.page.getByLabel('Password', { exact: true }).fill(password);
    await waitForE2eLoginSlot();
    await this.page.getByRole('button', { name: /^Sign In to Console$/i }).click();
    await this.page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 15_000 });
    await this.page.goto(opsUrl('/overview'), { waitUntil: 'load' });
    await expect(
      this.page.getByRole('heading', { name: /Store Dashboard Overview/i }),
    ).toBeVisible();
  }
}
