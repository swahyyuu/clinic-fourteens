import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class AdminPiiRequestsPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/pii-requests`, { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /PII Requests/i })).toBeVisible();
  }

  async requestUnmask(note: string): Promise<void> {
    await this.page.getByRole('button', { name: /Request PII Access/i }).click();
    const dialog = this.page.getByRole('dialog');
    await expect(
      dialog.getByRole('heading', { name: /Request 15-Minute Single-Record PII Access/i }),
    ).toBeVisible();
    await dialog.getByLabel(/Justification Note/i).fill(note);
    await dialog.getByRole('button', { name: /Continue to Confirmation/i }).click();
    await confirmTypedPhraseModal(this.page, 'UNMASK', 'Open 15-Min Session');
    await expect(this.page.getByTestId('pii-countdown')).toBeVisible();
    await expect(this.page.getByTestId('unmasked-ktp-nik')).toBeVisible();
  }

  async closeActivePanel(): Promise<void> {
    await this.page.getByRole('button', { name: /Close & Relock/i }).click();
    await expect(this.page.getByTestId('unmasked-ktp-nik')).toBeHidden();
  }
}
