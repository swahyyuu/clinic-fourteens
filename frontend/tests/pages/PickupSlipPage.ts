import { expect, type Page } from '@playwright/test';

export class PickupSlipPage {
  constructor(private readonly page: Page) {}

  async expectActiveSlip(pickupRefId: string): Promise<void> {
    await expect(this.page.getByTestId('slip-pickup-ref')).toContainText(pickupRefId);
    await expect(this.page.getByTestId('slip-status-badge')).toContainText(/ACTIVE PICKUP/i);
    await expect(this.page.getByTestId('slip-qr-svg')).toBeVisible();
  }

  async expectZeroPiiInQrPayload(forbiddenValues: string[]): Promise<string> {
    const payload = ((await this.page.getByTestId('slip-qr-payload-text').textContent()) ?? '').trim();
    expect(payload.startsWith('C14RX:RX-')).toBe(true);
    for (const forbidden of forbiddenValues) {
      expect(payload, `QR payload leaked forbidden value: ${forbidden}`).not.toContain(forbidden);
    }
    return payload;
  }
}
