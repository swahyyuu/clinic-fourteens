import { expect, type Page } from '@playwright/test';

export class CredentialPreviewTab {
  constructor(private readonly page: Page) {}

  async expectWatermarkedCanvasWithoutDownloadControls(): Promise<void> {
    const canvas = this.page.locator('[data-testid="credential-canvas-container"] canvas').first();
    await expect(canvas).toBeVisible({ timeout: 15_000 });

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(box!.height).toBeGreaterThan(100);

    const watermark = this.page.getByTestId('credential-watermark');
    await expect(watermark).toBeVisible();
    await expect(watermark).toContainText('Clinic Fourteens — Verification Preview Only');

    // No native PDF embed/iframe/object and no download/print buttons
    await expect(this.page.locator('iframe, embed, object')).toHaveCount(0);
    await expect(this.page.getByRole('button', { name: /download|print|export/i })).toHaveCount(0);
    await expect(this.page.getByRole('link', { name: /download|print|export/i })).toHaveCount(0);
  }
}
