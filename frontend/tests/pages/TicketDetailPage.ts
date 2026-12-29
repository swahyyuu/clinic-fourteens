import { expect, type Page } from '@playwright/test';

export class TicketDetailPage {
  constructor(private readonly page: Page) {}

  async expectLoaded(): Promise<void> {
    await expect(this.page.getByTestId('ticket-progress-bar')).toBeVisible();
  }

  async expectCurrentStage(
    stage: 'OPEN' | 'IN_REVIEW' | 'AWAITING_CUSTOMER' | 'RESOLVED' | 'CLOSED',
  ): Promise<void> {
    await expect(this.page.getByTestId(`ticket-step-${stage}`)).toHaveAttribute(
      'data-state',
      'current',
    );
  }

  async expectUuPdpSlaBadge(): Promise<void> {
    await expect(this.page.getByTestId('ticket-detail-sla-badge')).toBeVisible();
  }

  async expectEvidenceImageVisible(): Promise<void> {
    const img = this.page.getByTestId('ticket-evidence-img').first();
    await expect(img).toBeVisible();
    await expect
      .poll(async () => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
  }

  async sendReply(body: string): Promise<void> {
    await this.page.getByTestId('ticket-reply-input').fill(body);
    await this.page.getByTestId('ticket-reply-submit-btn').click();
    await expect(this.page.getByTestId('ticket-thread')).toContainText(body);
  }
}
