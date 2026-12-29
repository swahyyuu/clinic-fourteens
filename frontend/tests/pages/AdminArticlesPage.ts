import { expect, type Page } from '@playwright/test';
import { confirmTypedPhraseModal } from './confirm-modal.helper';

export class AdminArticlesPage {
  constructor(
    private readonly page: Page,
    private readonly adminPrefix: string,
  ) {}

  async goto(): Promise<void> {
    await this.page.goto(`/${this.adminPrefix}/articles`, { waitUntil: 'networkidle' });
    await expect(this.page.getByRole('heading', { name: 'SEO Health Articles' })).toBeVisible();
  }

  async createDraft(params: {
    title: string;
    slug: string;
    category: string;
    bodyHtml: string;
    coverPngBuffer?: Buffer;
  }): Promise<void> {
    await this.page.getByRole('button', { name: 'New Draft' }).click();
    await this.page.getByLabel('Article Title (10–140 chars)').fill(params.title);
    await this.page.getByLabel('URL Slug (optional)').fill(params.slug);
    await this.page.getByLabel('Category').fill(params.category);
    await this.page.getByLabel(/Body HTML/).fill(params.bodyHtml);
    if (params.coverPngBuffer) {
      await this.page.locator('#art-cover').setInputFiles({
        name: 'article-cover.png',
        mimeType: 'image/png',
        buffer: params.coverPngBuffer,
      });
    }
    await this.page.getByRole('button', { name: 'Save Draft' }).click();
    await confirmTypedPhraseModal(this.page, 'CREATE', 'Create Draft');
    await expect(this.page.getByRole('status').filter({ hasText: /Draft created/i })).toBeVisible();
  }

  async submitForReview(): Promise<void> {
    await this.page.getByRole('button', { name: 'Submit for Review' }).click();
    await confirmTypedPhraseModal(this.page, 'SUBMIT', 'Submit for Review');
    await expect(this.page.getByRole('status').filter({ hasText: /PENDING_REVIEW/i })).toBeVisible();
  }

  async expectPublishButtonAbsent(): Promise<void> {
    await expect(this.page.getByRole('button', { name: /Approve & Publish/i })).toHaveCount(0);
  }

  async openArticleByTitle(title: string): Promise<void> {
    const row = this.page.getByRole('row', { name: new RegExp(title, 'i') });
    await row.getByRole('button', { name: /Review \/ Edit|Open/ }).click();
    await expect(this.page.getByRole('region', { name: 'Edit SEO Article' })).toBeVisible();
  }

  async approveAndPublish(): Promise<void> {
    await this.page.getByRole('button', { name: /Approve & Publish/i }).click();
    await confirmTypedPhraseModal(this.page, 'PUBLISH', 'Approve & Publish');
    await expect(this.page.getByRole('status').filter({ hasText: /PUBLISHED/i })).toBeVisible();
  }
}
