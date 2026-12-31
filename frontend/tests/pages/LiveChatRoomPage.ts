import { expect, type Page } from '@playwright/test';
import { confirmStandardModal } from './confirm-modal.helper';
import { doctorUrl } from './hosts.helper';

export class LiveChatRoomPage {
  constructor(private readonly page: Page) {}

  async goto(sessionId: string): Promise<void> {
    await this.page.goto(`/account/chats/${sessionId}`);
    await expect(this.page.getByTestId('chat-status-pill')).toBeVisible();
  }

  async gotoDoctor(sessionId: string): Promise<void> {
    await this.page.goto(doctorUrl('/chats'));
    const refPrefix = `CHAT-${sessionId.slice(0, 8).toUpperCase()}`;
    const btn = this.page.getByRole('button', { name: new RegExp(refPrefix, 'i') }).first();
    await expect(btn).toBeVisible({ timeout: 10_000 });
    await btn.click();
    await expect(this.page.getByTestId('chat-status-pill')).toBeVisible();
  }

  async sendMessage(text: string): Promise<void> {
    const input = this.page.getByRole('textbox', { name: 'Message' });
    await input.fill(text);
    await this.page.getByRole('button', { name: 'Send message' }).click();
    await expect(this.page.getByTestId('chat-message-list')).toContainText(text);
  }

  async attachAndSendSymptomPng(pngBuffer: Buffer, text: string): Promise<void> {
    const fileInput = this.page.getByLabel('Upload symptom photo');
    await fileInput.setInputFiles({
      name: 'symptom.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await expect(this.page.getByText(/converted to private \.webp/i)).toBeVisible();
    await this.sendMessage(text);
    await expect(
      this.page.getByTestId('chat-message-list').locator('img[src*="/attachments/"]'),
    ).toBeVisible();
  }

  async confirmClose(buttonLabel: RegExp = /End Consultation|Confirm Close/i): Promise<void> {
    await this.page.getByRole('button', { name: buttonLabel }).click();
    await confirmStandardModal(this.page, 'Confirm Close');
  }

  async expectNoEmbeddedRxOrBookingInStream(): Promise<void> {
    const streamText = await this.page.getByTestId('chat-message-list').innerText();
    expect(streamText).not.toMatch(/Scan.*Pickup Slip|Book 15-min Appointment/i);
    await expect(this.page.getByTestId('standalone-care-sidebar-card')).toContainText(
      /30-min Clinic Appointments/i,
    );
    await expect(this.page.getByTestId('standalone-care-sidebar-card')).toContainText(
      /E-Prescriptions/i,
    );
  }
}
