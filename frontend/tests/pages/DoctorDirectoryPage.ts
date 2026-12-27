import { expect, type Page } from '@playwright/test';

export class DoctorDirectoryPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    const res = await this.page.goto('/doctors', { waitUntil: 'load' });
    expect(res?.status()).toBe(200);
    await this.page.evaluate(() => document.fonts.ready);
  }

  async filterBySpecialty(name: string): Promise<void> {
    const chip = this.page.getByRole('button', { name, exact: true });
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
  }

  async filterByAvailability(label: 'All' | 'Online' | 'Lembur'): Promise<void> {
    const btn = this.page
      .getByRole('group', { name: 'Availability filter' })
      .getByRole('button', { name: label, exact: true });
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
  }

  async openDoctorProfileByIndex(index = 0): Promise<string> {
    const link = this.page.locator('article h2 a').nth(index);
    await expect(link).toBeVisible();
    const href = await link.getAttribute('href');
    expect(href).toMatch(/^\/doctors\/[0-9a-f-]{36}$/i);
    await link.click();
    await this.page.waitForURL(`**${href}`);
    return href!;
  }
}
