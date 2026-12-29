import { expect, type Page } from '@playwright/test';

export class CreateTicketModal {
  constructor(private readonly page: Page) {}

  async fillAndSubmit(params: {
    category: string;
    subject: string;
    description: string;
    evidenceFilePath?: string;
  }): Promise<void> {
    await this.page.getByTestId('ticket-category-select').selectOption(params.category);
    if (params.category === 'PRIVACY_DATA_RIGHTS_UUPDP') {
      await expect(this.page.getByTestId('uupdp-sla-notice')).toBeVisible();
    }
    await this.page.getByTestId('ticket-subject-input').fill(params.subject);
    await this.page.getByTestId('ticket-description-input').fill(params.description);
    if (params.evidenceFilePath) {
      await this.page.getByTestId('ticket-evidence-input').setInputFiles(params.evidenceFilePath);
    }
    await this.page.getByTestId('ticket-submit-btn').click();
    const confirmDialog = this.page.getByRole('dialog', { name: 'Submit Support Ticket?' });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Confirm Submit Ticket' }).click();
  }
}
