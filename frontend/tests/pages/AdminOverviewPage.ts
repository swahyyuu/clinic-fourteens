import { expect, type Page } from '@playwright/test';
import { opsUrl } from './hosts.helper';

export class AdminOverviewPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto(opsUrl('/overview'));
    await this.page.getByRole('heading', { name: /Store Dashboard Overview/i }).waitFor({
      state: 'visible',
    });
  }

  async expectBasicAdminSidebarIsolation(): Promise<void> {
    const nav = this.page.getByRole('navigation', { name: /Store Dashboard navigation/i });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('button', { name: /Governance & Security/i })).toHaveCount(0);
    await expect(nav.getByRole('button', { name: /Audit Logs/i })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: /Reconciliation Alerts/i })).toHaveCount(0);
  }

  async verifyKpiTooltips(): Promise<void> {
    const buttons = this.page.getByRole('button', { name: /^About /i });
    await buttons.first().waitFor({ state: 'visible', timeout: 10_000 });
    const count = await buttons.count();
    expect(count).toBeGreaterThanOrEqual(4);

    // Focus first KPI (i) tooltip, verify visible + no viewport clipping, dismiss with Escape
    const firstBtn = buttons.first();
    await firstBtn.focus();
    const tooltip = this.page.getByRole('tooltip').first();
    await expect(tooltip).toBeVisible();
    const box = await tooltip.boundingBox();
    const vw = this.page.viewportSize()?.width ?? 1440;
    expect(box).not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vw + 1);
    }
    await this.page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  }
}
