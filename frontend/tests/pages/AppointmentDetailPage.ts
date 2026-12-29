import type { Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class AppointmentDetailPage {
  constructor(private readonly page: Page) {}

  async goto(appointmentId: string): Promise<void> {
    await this.page.goto(`/account/appointments/${appointmentId}`);
    await this.page.getByTestId('appointment-status-badge').waitFor({ state: 'visible' });
  }

  async payWithQris(): Promise<void> {
    await this.page.getByTestId('appt-pay-method-QRIS').click();
    await this.page.getByTestId('appt-pay-now-btn').click();
    await confirmStandardModal(this.page, 'Proceed to Payment');
    await this.page.getByRole('button', { name: /Complete Payment/i }).click();
    await this.page.getByTestId('appointment-status-badge').filter({ hasText: /Confirmed Paid/i }).waitFor({
      state: 'visible',
    });
  }
}
