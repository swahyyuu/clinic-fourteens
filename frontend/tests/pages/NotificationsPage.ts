import { expect, type Page } from '@playwright/test';
import { doctorUrl } from './hosts.helper';

export class NotificationsPage {
  constructor(private readonly page: Page) {}

  async gotoCustomer(): Promise<void> {
    await this.page.goto('/account/notifications', { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'Notification Center' })).toBeVisible();
  }

  async gotoDoctor(): Promise<void> {
    await this.page.goto(doctorUrl('/notifications'), { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'Doctor Notifications' })).toBeVisible();
  }

  async selectTab(label: string): Promise<void> {
    const slug = label.toLowerCase().replace(/\s+/g, '-');
    const tabBtn = this.page.getByTestId(`notif-tab-${slug}`);
    if (await tabBtn.isVisible({ timeout: 500 }).catch(() => false)) {
      await tabBtn.click();
      await expect(tabBtn).toHaveAttribute('aria-selected', 'true');
      return;
    }

    const filterBtn = this.page.getByRole('button', { name: /^Filters/i }).first();
    const applyBtn = this.page.getByRole('button', { name: /^Apply$/i });
    if (!(await applyBtn.isVisible().catch(() => false))) {
      await filterBtn.click();
    }
    const clearBtn = this.page.getByRole('button', { name: /^Clear all$/i });
    if (await clearBtn.isVisible().catch(() => false)) {
      await clearBtn.click();
      if (!(await applyBtn.isVisible().catch(() => false))) {
        await filterBtn.click();
      }
    }
    const labelRe = label === 'Live Chat' ? /Live Chat/i : new RegExp(label, 'i');
    await this.page.getByRole('checkbox', { name: labelRe }).first().check();
    await applyBtn.click();
  }

  async markCategoryRead(): Promise<void> {
    await this.page.getByTestId('mark-category-read-btn').click();
  }
}
