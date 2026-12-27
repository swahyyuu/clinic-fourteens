import { expect, type Page } from '@playwright/test';

export class RegisterPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/register', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Create your patient account/i })).toBeVisible();
  }

  async register(input: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
  }): Promise<void> {
    await this.page.getByLabel('Full name').fill(input.fullName);
    await this.page.getByLabel('Email address').fill(input.email);
    await this.page.getByLabel('Indonesian phone number').fill(input.phone);
    await this.page.getByLabel('Password', { exact: true }).fill(input.password);
    await this.page.getByLabel('Confirm password').fill(input.password);
    await this.page.locator('#reg-consent').check();
    await this.page.locator('#reg-adult').check();
    await this.page.getByRole('button', { name: /Send Verification Code/i }).click();
  }
}
