// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductReviewsSection } from '../../src/app/(public)/pharmacy/[slug]/ProductReviewsSection';
import { AdminReviewsView } from '../../../frontend-ops/src/app/(console)/reviews/AdminReviewsView';
import type { ProductReviewItem, ProductReviewSummary } from '../../src/lib/pharmacy-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/pharmacy/paracetamol-500mg',
  useSearchParams: () => new URLSearchParams(),
}));

let container: HTMLDivElement;
let root: Root;

function render(el: React.ReactElement) {
  act(() => {
    root.render(el);
  });
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  document.cookie = 'cf_csrf=test-csrf-token-1234567890abcdef';
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

const SAMPLE_SUMMARY: ProductReviewSummary = {
  totalReviews: 4,
  averageRating: 4.25,
  satisfactionPercent: 75,
  distribution: { 1: 0, 2: 1, 3: 0, 4: 1, 5: 2 },
  withMediaCount: 1,
};

const SAMPLE_REVIEWS: ProductReviewItem[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    reviewerName: 'Siti Rahma',
    isVerifiedPurchase: true,
    isDoctorBadge: false,
    isOwner: false,
    rating: 5,
    topic: 'EFFECTIVENESS',
    comment: 'Works quickly and arrived well sealed.',
    mediaItems: [
      {
        type: 'image',
        url: '/api/public/reviews/media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp',
        mimeType: 'image/webp',
        sizeBytes: 12000,
        moderationStatus: 'APPROVED',
      },
      {
        type: 'video',
        url: '/api/public/reviews/media/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 42000,
        moderationStatus: 'APPROVED',
      },
    ],
    photoUrls: ['/api/public/reviews/media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp'],
    helpfulCount: 3,
    viewerHasVotedHelpful: false,
    createdAt: '2026-12-29T10:00:00.000Z',
    createdAtWib: '29 Dec 2026 17:00 WIB',
  },
];

describe('Wave rc1-5 ProductReviewsSection & AdminReviewsView UI', () => {
  it('stages multi-checkbox filters behind Apply, applies sort immediately, opens lightbox, and prompts visitor on Helpful', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          summary: SAMPLE_SUMMARY,
          items: SAMPLE_REVIEWS,
          pagination: { page: 1, pageSize: 10, total: 1, totalItems: 1, totalPages: 1 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ProductReviewsSection
        productSlug="paracetamol-500mg"
        initialSummary={SAMPLE_SUMMARY}
        initialReviews={SAMPLE_REVIEWS}
        initialUser={null}
      />,
    );

    expect(container.textContent).toContain('Reviews');
    expect(container.textContent).toContain('75% of customers satisfied (4-5 stars)');
    expect(container.textContent?.toLowerCase()).not.toContain('verified');
    expect(container.textContent).toContain('Effectiveness');
    expect(container.querySelector('video')?.getAttribute('preload')).toBe('metadata');
    expect(container.querySelector('video')?.hasAttribute('autoplay')).toBe(false);

    // Check 5 star checkbox -> must NOT fetch until Apply is clicked
    const fiveStarLabel = Array.from(container.querySelectorAll('label')).find((l) =>
      l.textContent?.includes('5 stars'),
    );
    const fiveStarInput = fiveStarLabel?.querySelector('input') as HTMLInputElement;
    act(() => {
      fiveStarInput.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(0);

    // Click Apply -> triggers fetch with stars=5
    const applyBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply',
    );
    await act(async () => {
      applyBtn?.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('stars=5');

    // Sort dropdown applies immediately
    const sortSelect = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      sortSelect.value = 'most_helpful';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('sort=most_helpful');

    // Photo lightbox opens and closes with Escape
    const photoBtn = container.querySelector('img[alt*="Review photo 1"]')?.closest('button');
    act(() => {
      photoBtn?.click();
    });
    expect(document.querySelector('[role="dialog"][aria-label="Review photo viewer"]')).not.toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[role="dialog"][aria-label="Review photo viewer"]')).toBeNull();

    // Visitor clicking Helpful sees login prompt without firing mutating 401 POST
    const helpfulBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Helpful'),
    );
    await act(async () => {
      helpfulBtn?.click();
    });
    expect(container.textContent).toContain('Please sign in to mark a review as helpful.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends authenticated Helpful toggle POST and updates count live', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          reviewId: SAMPLE_REVIEWS[0]!.id,
          helpfulCount: 4,
          viewerHasVotedHelpful: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ProductReviewsSection
        productSlug="paracetamol-500mg"
        initialSummary={SAMPLE_SUMMARY}
        initialReviews={SAMPLE_REVIEWS}
        initialUser={{
          id: '22222222-2222-4222-8222-222222222222',
          email: 'budi@example.com',
          fullName: 'Budi Santoso',
          phone: '0812****789',
          dob: null,
          role: 'CUSTOMER',
          avatarUrl: null,
          hasPin: false,
          pinLockedUntil: null,
          doctorBadge: false,
        }}
      />,
    );

    const helpfulBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Helpful'),
    ) as HTMLButtonElement;
    await act(async () => {
      helpfulBtn.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      `/api/pharmacy/reviews/${SAMPLE_REVIEWS[0]!.id}/helpful`,
    );
    expect(helpfulBtn.textContent).toContain('(4)');
    expect(helpfulBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('renders AdminReviewsView with KPI strip, Filters grid Apply, 3-dot dropdown, and typed-phrase modal', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            id: SAMPLE_REVIEWS[0]!.id,
            mediaModerationStatus: 'APPROVED',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/reviews')) {
        return new Response(
          JSON.stringify({
            kpis: { pendingMedia: 1, approvedMedia: 2, hiddenOrRejected: 0, totalWithMedia: 3 },
            pagination: { page: 1, pageSize: 20, total: 1, totalItems: 1, totalPages: 1 },
            items: [
              {
                id: SAMPLE_REVIEWS[0]!.id,
                opaqueRef: 'REV-11111111',
                productId: 'prod-1',
                productName: 'Paracetamol 500mg',
                productSlug: 'paracetamol-500mg',
                reviewerLabel: 'Siti R.',
                rating: 5,
                topic: 'EFFECTIVENESS',
                comment: 'Clear sealed box with fast relief.',
                mediaModerationStatus: 'PENDING',
                hasMedia: true,
                mediaItems: SAMPLE_REVIEWS[0]!.mediaItems,
                helpfulCount: 1,
                createdAt: '2026-12-29T10:00:00.000Z',
                createdAtWib: '29 Dec 2026 17:00 WIB',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<AdminReviewsView adminPrefixOverride="safe-test-prefix" />);
    });

    expect(container.textContent).toContain('Pending Media');
    expect(container.textContent).toContain('Approved Media');
    expect(container.textContent).toContain('Hidden / Rejected');
    expect(container.textContent).toContain('Total With Media');

    // Open Filters grid popover and confirm explicit Apply button
    const filtersBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Filters',
    );
    act(() => {
      filtersBtn?.click();
    });
    expect(document.body.textContent).toContain('Filter Reviews');
    expect(
      Array.from(document.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Apply'),
    ).toBe(true);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    // Open 3-dot More actions dropdown -> no filter inputs inside menu
    const menuBtn = container.querySelector('button[aria-label="More actions for REV-11111111"]');
    act(() => {
      menuBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const menu = container.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.querySelectorAll('input').length).toBe(0);

    // Click Approve -> opens typed-phrase auto-uppercase modal
    const approveItem = Array.from(menu!.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Approve',
    );
    act(() => {
      approveItem?.click();
    });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('APPROVE');

    const phraseInput = dialog?.querySelector('input[type="text"]') as HTMLInputElement;
    act(() => {
      setInputValue(phraseInput, 'approve');
    });
    expect(phraseInput.value).toBe('APPROVE');

    const confirmBtn = Array.from(dialog!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Approve Media'),
    ) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);
    await act(async () => {
      confirmBtn.click();
    });

    const patchCall = fetchMock.mock.calls.find((c) => c[1]?.method === 'PATCH');
    expect(patchCall).toBeDefined();
    expect(String(patchCall?.[0])).toContain(`/api/ops/reviews/${SAMPLE_REVIEWS[0]!.id}/media-moderation`);
  });
});
