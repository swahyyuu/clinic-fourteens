import { expect, type Page } from '@playwright/test';

export class AdminAnalyticsPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/analytics`, { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'Analytics & OKR Funnels' })).toBeVisible();
  }

  async expectKpisAndFunnelsVisible(): Promise<void> {
    await expect(this.page.getByText('OTC Conversion Rate')).toBeVisible();
    await expect(this.page.getByText('Chat-to-Rx Fulfillment')).toBeVisible();
    await expect(this.page.getByText('Appt Confirm-to-Pay')).toBeVisible();
    await expect(this.page.getByText('Net Revenue (30d)')).toBeVisible();
    await expect(this.page.getByText('OTC Checkout Funnel')).toBeVisible();
    await expect(this.page.getByText(/Live Chat -> E-Prescription -> Fulfillment/i)).toBeVisible();
    await expect(this.page.getByText('Appointment Confirm-to-Pay')).toBeVisible();
  }

  async selectRange(label: '7D' | '30D' | '90D' | 'Custom'): Promise<void> {
    await this.page.getByRole('button', { name: label, exact: true }).click();
  }
}
