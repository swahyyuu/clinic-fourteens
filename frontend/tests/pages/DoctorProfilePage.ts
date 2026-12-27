import { expect, type Page } from '@playwright/test';

export class DoctorProfilePage {
  constructor(private readonly page: Page) {}

  async expectCredentialMetadata(): Promise<void> {
    await expect(this.page.getByText('Valid Seumur Hidup')).toBeVisible();
    await expect(this.page.getByText(/SIP Clinic Fourteens/i)).toBeVisible();
    await expect(this.page.getByRole('link', { name: /Preview STR/i })).toHaveAttribute(
      'target',
      '_blank',
    );
    await expect(this.page.getByRole('link', { name: /Preview STR/i })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
    await expect(this.page.getByRole('link', { name: /Preview SIP/i })).toHaveAttribute(
      'target',
      '_blank',
    );
    await expect(this.page.getByRole('link', { name: /Preview SIP/i })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
  }

  async openCredentialInNewTab(type: 'str' | 'sip'): Promise<Page> {
    const label = type === 'str' ? /Preview STR/i : /Preview SIP/i;
    const [popup] = await Promise.all([
      this.page.context().waitForEvent('page'),
      this.page.getByRole('link', { name: label }).click(),
    ]);
    await popup.waitForLoadState('load');
    return popup;
  }
}
