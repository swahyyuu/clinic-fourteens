import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class AdminAuditLogPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(domain: string): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/audit/${domain}`, { waitUntil: 'networkidle' });
  }

  async expectDomainHeading(heading: string | RegExp): Promise<void> {
    await expect(this.page.getByRole('heading', { name: heading })).toBeVisible();
  }

  async expectPermissionDenied(): Promise<void> {
    await expect(
      this.page.getByRole('heading', {
        name: /Developer role required|Admin Manager or Developer access required/i,
      }),
    ).toBeVisible();
  }

  async filterByStatus(status: 'SUCCESS' | 'DENIED' | 'FAILED' | 'CONFLICT'): Promise<void> {
    await this.page
      .getByTestId('audit-filter-preset-bar')
      .getByRole('button', { name: status, exact: true })
      .click();
  }

  async expectZeroEditOrDeleteButtons(): Promise<void> {
    const table = this.page.getByRole('table');
    if ((await table.count()) === 0) return;
    await expect(table.getByRole('button', { name: /^edit$|^delete$/i })).toHaveCount(0);
  }

  async createBreachIncident(params: {
    scope: string;
    cause: string;
    remediation: string;
  }): Promise<void> {
    await this.page.getByRole('button', { name: 'Log Breach Incident' }).click();
    await this.page.getByLabel('1. Exposed Data Scope').fill(params.scope);
    await this.page.getByLabel('2. Incident Time & Cause').fill(params.cause);
    await this.page.getByLabel('3. Remediation Steps').fill(params.remediation);
    await this.page.getByRole('button', { name: 'Continue to Confirm' }).click();
    // CrudConfirmModal mode="pii" has no typed phrase unless requireTypedPhrase is set; click confirm
    const dialog = this.page.getByRole('dialog').last();
    await dialog.waitFor({ state: 'visible' });
    const textbox = dialog.getByRole('textbox');
    if ((await textbox.count()) > 0) {
      await confirmTypedPhraseModal(this.page, 'CONFIRM', 'Log Incident');
    } else {
      await dialog.getByRole('button', { name: 'Log Incident' }).click();
    }
    await expect(this.page.getByText(/72-hour \(3×24h\) UU PDP notice SLA/i)).toBeVisible();
  }
}
