import type { Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';

export class AppointmentBookingPage {
  constructor(private readonly page: Page) {}

  async goto(doctorId: string): Promise<void> {
    await this.page.goto(`/doctors/${doctorId}/book`);
    await this.page.getByTestId('request-appointment-btn').waitFor({ state: 'visible' });
  }

  async selectDate(dateIso: string): Promise<void> {
    await this.page.getByTestId(`booking-date-${dateIso}`).click();
  }

  async selectSlot(timeHHMM: string): Promise<void> {
    const slotBtn = this.page.getByTestId(`slot-${timeHHMM}`);
    await slotBtn.waitFor({ state: 'visible' });
    await slotBtn.click();
  }

  async fillReason(reason: string): Promise<void> {
    await this.page.getByLabel(/Brief Visit Reason/i).fill(reason);
  }

  async submitRequest(): Promise<void> {
    await this.page.getByTestId('request-appointment-btn').click();
    await confirmStandardModal(this.page, 'Submit Request');
    await this.page.waitForURL(/\/account\/appointments\/[0-9a-f-]+$/);
  }
}
