import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export interface ProvisionDoctorInput {
  fullName: string;
  email: string;
  phone: string;
  strNumber: string;
  sipNumber: string;
  sipExpiryDate: string;
  generalChatFeeIdr: string;
  obatKerasChatFeeIdr: string;
  appointmentFeeIdr: string;
}

export class AdminStaffPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/staff`, { waitUntil: 'load' });
    await expect(this.page.getByRole('heading', { name: /Staff Management/i })).toBeVisible();
  }

  async provisionDoctor(input: ProvisionDoctorInput): Promise<void> {
    await this.page.getByRole('button', { name: /Provision Staff/i }).click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /Provision New Staff Account/i })).toBeVisible();
    await dialog.getByLabel('Full Name').fill(input.fullName);
    await dialog.getByLabel('Phone Number (ID)').fill(input.phone);
    await dialog.getByLabel('Work Email').fill(input.email);
    await dialog.getByLabel('Role Tier').selectOption('DOCTOR');
    await dialog.getByLabel(/STR Number/i).fill(input.strNumber);
    await dialog.getByLabel(/Clinic Fourteens SIP Number/i).fill(input.sipNumber);
    await dialog.getByLabel(/SIP Expiry Date/i).fill(input.sipExpiryDate);
    await dialog.getByLabel(/General Chat Fee/i).fill(input.generalChatFeeIdr);
    await dialog.getByLabel(/Obat Keras Chat Fee/i).fill(input.obatKerasChatFeeIdr);
    await dialog.getByLabel(/Clinic Appointment Fee/i).fill(input.appointmentFeeIdr);
    await dialog.getByRole('button', { name: /Review & Provision/i }).click();
    await confirmTypedPhraseModal(this.page, 'CREATE', 'Provision Account');
    await expect(this.page.getByText(/onboarding verification OTP queued/i)).toBeVisible();
  }

  async uploadCredentialPdf(
    doctorName: string,
    type: 'str' | 'sip',
    filePayload: { name: string; mimeType: string; buffer: Buffer },
  ): Promise<void> {
    const row = this.page.locator('tr', { hasText: doctorName });
    await row.getByRole('button', { name: /STR\/SIP PDF/i }).click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /Upload Doctor Credential/i })).toBeVisible();
    await dialog.getByRole('tab', { name: type === 'str' ? /STR PDF/i : /SIP PDF/i }).click();
    await dialog.locator('input[type="file"]').setInputFiles(filePayload);
    await dialog
      .getByRole('button', { name: type === 'str' ? /Upload STR PDF/i : /Upload SIP PDF/i })
      .click();
  }
}
