import type { Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';
import { doctorUrl } from './hosts.helper';

export class DoctorWorkspacePage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto(doctorUrl('/'));
    await this.page.getByTestId('doctor-active-load-meter').waitFor({ state: 'visible' });
  }

  async setAvailability(mode: 'ONLINE' | 'LEMBUR' | 'OFFLINE', confirmOfflineModal = false): Promise<void> {
    await this.page.getByTestId(`doctor-avail-${mode}`).click();
    if (confirmOfflineModal) {
      await confirmStandardModal(this.page, 'Confirm Switch Offline');
    }
    await this.page.getByText(/Availability updated/i).waitFor({ state: 'visible' });
  }

  async getActiveLoadText(): Promise<string> {
    return (await this.page.getByTestId('doctor-active-load-meter').textContent()) ?? '';
  }
}
