import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class AddressBookPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/account/addresses', { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Delivery Addresses/i })).toBeVisible();
  }

  async addAddress(input: {
    label: string;
    recipientName: string;
    recipientPhone: string;
    province: string;
    city: string;
    district: string;
    postalCode: string;
    streetAddress: string;
    latitude: string;
    longitude: string;
    courierNotes: string;
    isPrimary?: boolean;
  }): Promise<void> {
    const addBtn = this.page.getByRole('button', { name: /Add Address|Add First Address/i }).first();
    await addBtn.click();

    await expect(this.page.getByTestId('address-progress-bar')).toBeVisible();
    await expect(this.page.getByTestId('address-step-1')).toHaveAttribute('data-state', 'current');

    // Step 1: Recipient
    await this.page.getByLabel('Label').fill(input.label);
    await this.page.getByLabel('Recipient name').fill(input.recipientName);
    await this.page.getByLabel('Recipient phone').fill(input.recipientPhone);
    await this.page.getByTestId('address-next-btn').click();

    // Step 2: Area
    await expect(this.page.getByTestId('address-step-2')).toHaveAttribute('data-state', 'current');
    await this.page.getByLabel('Province').fill(input.province);
    await this.page.getByLabel('City / Regency').fill(input.city);
    await this.page.getByLabel('District').fill(input.district);
    await this.page.getByLabel('Postal code').fill(input.postalCode);
    await this.page.getByTestId('address-next-btn').click();

    // Step 3: Pinpoint (Leaflet OSM map + coordinates + street + notes)
    await expect(this.page.getByTestId('address-step-3')).toHaveAttribute('data-state', 'current');
    await expect(this.page.locator('.leaflet-container')).toBeVisible({ timeout: 15_000 });
    await this.page.getByLabel(/Latitude/i).fill(input.latitude);
    await this.page.getByLabel(/Longitude/i).fill(input.longitude);
    await this.page.getByLabel('Full street address').fill(input.streetAddress);
    await this.page.getByLabel(/Courier notes/i).fill(input.courierNotes);
    if (input.isPrimary !== undefined) {
      const cb = this.page.locator('#addr-primary');
      if (input.isPrimary) await cb.check();
      else await cb.uncheck();
    }

    await this.page.getByRole('button', { name: /^Save Address$/i }).click();
    await confirmStandardModal(this.page, 'Save Address');
    await expect(this.page.getByRole('heading', { name: input.label, exact: true })).toBeVisible();
  }

  async setDefaultByLabel(label: string): Promise<void> {
    const card = this.page.locator('article', { has: this.page.getByRole('heading', { name: label, exact: true }) });
    await card.getByRole('button', { name: /^Set as default$/i }).click();
    await expect(card.getByTestId('address-default-badge')).toBeVisible();
  }
}
