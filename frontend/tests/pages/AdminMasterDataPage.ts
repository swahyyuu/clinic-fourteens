import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class AdminMasterDataPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(type: 'categories' | 'drug-classifications' | 'dosage-forms' | 'manufacturers' | 'specializations'): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/master-data/${type}`, { waitUntil: 'networkidle' });
  }

  async createManufacturer(params: {
    companyName: string;
    city: string;
    country: string;
    defaultCpobNotes?: string;
  }): Promise<void> {
    await this.page.getByRole('button', { name: 'Add Record' }).click();
    await this.page.getByLabel('Company Name').fill(params.companyName);
    await this.page.getByLabel('City').fill(params.city);
    await this.page.getByLabel('Country').fill(params.country);
    if (params.defaultCpobNotes) {
      await this.page.getByLabel('Default CPOB Notes').fill(params.defaultCpobNotes);
    }
    await this.page.getByRole('button', { name: 'Create', exact: true }).click();
    await confirmTypedPhraseModal(this.page, 'CREATE', 'Create Record');
    await expect(this.page.getByText(params.companyName)).toBeVisible();
  }

  async attemptDeleteManufacturer(companyName: string): Promise<void> {
    await this.page.getByRole('button', { name: `Delete ${companyName}` }).click();
    await confirmTypedPhraseModal(this.page, 'DELETE', 'Delete Record');
  }
}
