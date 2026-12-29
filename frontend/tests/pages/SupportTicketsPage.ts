import { expect, type Page } from '@playwright/test';

export class SupportTicketsPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/account/tickets', { waitUntil: 'networkidle' });
    await expect(
      this.page.getByRole('heading', { name: 'Support Tickets', exact: true }),
    ).toBeVisible();
  }

  async openCreateModal(): Promise<void> {
    await this.page.getByTestId('open-create-ticket-btn').click();
    await expect(this.page.getByRole('dialog')).toBeVisible();
  }

  async expectUuPdpBadgeVisible(): Promise<void> {
    await expect(this.page.getByTestId('ticket-uupdp-sla-badge').first()).toBeVisible();
  }
}
