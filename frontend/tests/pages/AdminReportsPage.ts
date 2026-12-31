import { expect, type Download, type Page } from '@playwright/test';
import { opsUrl } from './hosts.helper';

export class AdminReportsPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto(opsUrl('/reports'), { waitUntil: 'networkidle' });
    await expect(
      this.page.getByRole('heading', { name: 'Reports & Compliance Exports' }),
    ).toBeVisible();
  }

  async expectKpisAndNoticeVisible(): Promise<void> {
    await expect(this.page.getByText('Reports Generated (30d)')).toBeVisible();
    await expect(this.page.getByText('Total Gross Revenue (30d)')).toBeVisible();
    await expect(this.page.getByText('Expiring Stock Value (<=90d)')).toBeVisible();
    await expect(this.page.getByText('Active Coupons Used')).toBeVisible();
    await expect(this.page.getByText(/Privacy Exclusion Guarantee/i)).toBeVisible();
  }

  async downloadFirstCsv(): Promise<Download> {
    const downloadPromise = this.page.waitForEvent('download');
    await this.page.getByRole('button', { name: 'Download CSV' }).first().click();
    return downloadPromise;
  }
}
