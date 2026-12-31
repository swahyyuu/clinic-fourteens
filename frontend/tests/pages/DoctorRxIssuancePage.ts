import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';
import { doctorUrl } from './hosts.helper';

export class DoctorRxIssuancePage {
  constructor(private readonly page: Page) {}

  async goto(consultationId?: string): Promise<void> {
    const query = consultationId ? `?consultationId=${encodeURIComponent(consultationId)}` : '';
    await this.page.goto(doctorUrl(`/prescriptions${query}`));
    await expect(
      this.page.getByRole('heading', { name: /Outside-Chat E-Prescription Issuance/i }),
    ).toBeVisible();
  }

  async fillItem(
    index: number,
    options: { productId: string; qty: number; dosageInstructions: string },
  ): Promise<void> {
    await this.page.locator(`#rx-product-${index}`).selectOption(options.productId);
    await this.page.locator(`#rx-qty-${index}`).fill(String(options.qty));
    await this.page.locator(`#rx-dosage-${index}`).fill(options.dosageInstructions);
  }

  async addItemRow(): Promise<void> {
    await this.page.getByRole('button', { name: /Add Medicine/i }).click();
  }

  async fillClinicalNotes(notes: string): Promise<void> {
    await this.page.locator('#rx-clinical-notes').fill(notes);
  }

  async submitAndConfirm(): Promise<string> {
    await this.page.getByTestId('doctor-issue-rx-submit').click();
    await confirmStandardModal(this.page, 'Sign & Issue');
    const banner = this.page.getByTestId('doctor-rx-success-banner');
    await expect(banner).toBeVisible();
    const text = (await banner.textContent()) ?? '';
    const match = /RX-[A-F0-9]{12}/.exec(text);
    expect(match, `Expected opaque pickup Ref ID in banner: ${text}`).not.toBeNull();
    return match![0]!;
  }
}
