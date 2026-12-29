import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class AdminCouponsPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/coupons`, { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'Coupons (OTC Only)' })).toBeVisible();
  }

  async createOtcCoupon(params: { code: string; discountValue: string }): Promise<void> {
    await this.page.getByRole('button', { name: 'Create OTC Coupon' }).click();
    await this.page.getByLabel('Coupon Code', { exact: true }).fill(params.code);
    await this.page.getByLabel('Discount Value').fill(params.discountValue);
    await this.page.getByRole('button', { name: 'Create Coupon' }).click();
    await confirmTypedPhraseModal(this.page, 'CREATE', 'Create Coupon');
    await expect(this.page.getByText(params.code)).toBeVisible();
  }
}
