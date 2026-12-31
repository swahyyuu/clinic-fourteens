import { expect, type Page } from '@playwright/test';
import { opsUrl } from './hosts.helper';

export class AdminTicketsPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto(opsUrl('/tickets'));
    await this.page.getByRole('heading', { name: /Support Tickets Operations/i }).waitFor({
      state: 'visible',
    });
  }

  async openTicketByRef(ticketRef: string): Promise<void> {
    const row = this.page.getByRole('row').filter({ hasText: ticketRef }).first();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Open' }).click();
    await expect(
      this.page.getByRole('heading', { name: new RegExp(ticketRef) }),
    ).toBeVisible();
  }

  async sendPublicReply(message: string): Promise<void> {
    await this.page.getByLabel(/Public Staff Reply/i).fill(message);
    await this.page.getByRole('button', { name: 'Send Public Reply' }).click();
    await expect(this.page.getByText(message)).toBeVisible();
  }
}
