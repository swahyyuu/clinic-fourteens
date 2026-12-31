import type { Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';
import { doctorUrl } from './hosts.helper';

export class DoctorCalendarPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto(doctorUrl('/calendar'));
    await this.page.getByRole('heading', { name: /Live 30-Min Appointment Calendar/i }).waitFor({
      state: 'visible',
    });
  }

  async confirmAppointment(appointmentId: string): Promise<void> {
    await this.page.getByTestId(`confirm-appt-${appointmentId}`).click();
    await confirmStandardModal(this.page, 'Confirm & Start 24h Hold');
    await this.page.getByRole('status').waitFor({ state: 'visible' });
  }

  async blockSlot(dateIso: string, timeHHMM: string, reason: string): Promise<void> {
    await this.page.locator('#block-date-input').fill(dateIso);
    await this.page.locator('#block-slot-select').selectOption(timeHHMM);
    await this.page.locator('#block-reason-input').fill(reason);
    await this.page.getByTestId('add-schedule-block-btn').click();
    await confirmStandardModal(this.page, 'Confirm Block');
    await this.page.getByRole('status').waitFor({ state: 'visible' });
  }
}
