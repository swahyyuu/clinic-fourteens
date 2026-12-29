import { expect, type Page } from '@playwright/test';

export class NotificationsPage {
  constructor(private readonly page: Page) {}

  async gotoCustomer(): Promise<void> {
    await this.page.goto('/account/notifications', { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'Notification Center' })).toBeVisible();
  }

  async gotoDoctor(): Promise<void> {
    await this.page.goto('/doctor/workspace/notifications', { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'Doctor Notifications' })).toBeVisible();
  }

  async selectTab(label: string): Promise<void> {
    const slug = label.toLowerCase().replace(/\s+/g, '-');
    await this.page.getByTestId(`notif-tab-${slug}`).click();
    await expect(this.page.getByTestId(`notif-tab-${slug}`)).toHaveAttribute(
      'aria-selected',
      'true',
    );
  }

  async markCategoryRead(): Promise<void> {
    await this.page.getByTestId('mark-category-read-btn').click();
  }
}
