import { expect, type Page } from '@playwright/test';

export class ReviewModal {
  constructor(private readonly page: Page) {}

  async submitVerifiedReview(opts: {
    rating: number;
    comment: string;
    photoBuffer?: { name: string; mimeType: string; buffer: Buffer };
  }): Promise<void> {
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: new RegExp(`^Rate ${opts.rating} star`) }).click();
    await dialog.getByLabel(/Review Comment/i).fill(opts.comment);

    if (opts.photoBuffer) {
      await dialog.locator('input[type="file"][accept*="image"]').setInputFiles(opts.photoBuffer);
    }

    await dialog.getByRole('button', { name: 'Submit Review' }).click();
    const confirmDialog = this.page.getByRole('dialog', { name: 'Publish Verified Review' });
    await confirmDialog.waitFor({ state: 'visible' });
    await confirmDialog.getByRole('button', { name: 'Publish Review' }).click();
  }
}
