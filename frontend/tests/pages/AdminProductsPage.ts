import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class AdminProductsPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/products`, { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'Products & Inventory' })).toBeVisible();
  }

  async createOtcProduct(params: {
    name: string;
    priceIdr: string;
    bpomNie: string;
    cpobCertRef: string;
    manufacturerName: string;
  }): Promise<void> {
    await this.page.getByRole('button', { name: 'Add Product' }).click();
    await this.page.getByLabel('Product Name').fill(params.name);
    await this.page.getByLabel('Price (IDR)').fill(params.priceIdr);
    await this.page.getByLabel(/BPOM NIE/i).fill(params.bpomNie);
    await this.page.getByLabel('CPOB Cert Ref').fill(params.cpobCertRef);
    await this.page.getByLabel('Manufacturer').selectOption({ label: params.manufacturerName });
    await this.page.getByLabel('Active Ingredients').fill('Vitamin D3 1000 IU');
    await this.page.getByLabel('Indications', { exact: true }).fill('Supports bone and immune health.');
    await this.page.getByLabel('Target Symptoms').fill('Low vitamin D intake.');
    await this.page.getByLabel(/Dosage & Administration/i).fill('1 tablet daily with meal.');
    await this.page.getByLabel('Contraindications').fill('Hypercalcemia.');
    await this.page.getByLabel('Side Effects').fill('Mild nausea in rare cases.');
    await this.page.getByLabel('Storage Conditions').fill('Store below 30C in a dry place.');
    await this.page.getByRole('button', { name: 'Create Product' }).click();
    await confirmTypedPhraseModal(this.page, 'CREATE', 'Create Product');
    await expect(this.page.getByRole('region', { name: 'Create Product' })).toBeHidden();
    await expect(this.page.getByRole('row', { name: new RegExp(params.name, 'i') })).toBeVisible();
  }

  async openBatchesFor(productName: string): Promise<void> {
    const row = this.page.getByRole('row', { name: new RegExp(productName, 'i') });
    await row.getByRole('button', { name: 'Batches' }).click();
  }
}
