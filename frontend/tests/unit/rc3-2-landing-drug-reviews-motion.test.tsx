// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeaturedSpecialistsBento } from '../../src/app/(public)/(home)/FeaturedSpecialistsBento';
import { SupportedProvidersStrip } from '../../src/app/(public)/(home)/SupportedProvidersStrip';
import { ProductFlowsSection } from '../../src/app/(public)/pharmacy/[slug]/ProductFlowsSection';
import { ProductReviewsSection } from '../../src/app/(public)/pharmacy/[slug]/ProductReviewsSection';
import { ToastProvider } from '../../src/components/providers/ToastProvider';
import type { ProductReviewItem, ProductReviewSummary } from '../../src/lib/pharmacy-api';
import type { PublicDoctorSummary } from '../../src/lib/public-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/pharmacy/paracetamol-500mg',
  useSearchParams: () => new URLSearchParams(),
}));

const FRONTEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let container: HTMLDivElement;
let root: Root;

function render(element: React.ReactElement): void {
  act(() => {
    root.render(element);
  });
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const LONG_COMMENT =
  'This paracetamol tablet worked smoothly within twenty minutes for my mild fever and headache after a long workday in Jakarta. Packaging arrived sealed tightly with crisp BPOM verification details, expiry date clearly printed on the blister strip, and zero crushed corners inside the courier pouch.';

const SUMMARY_WITH_MEDIA: ProductReviewSummary = {
  totalReviews: 12,
  averageRating: 4.7,
  satisfactionPercent: 92,
  distribution: { 1: 0, 2: 0, 3: 1, 4: 3, 5: 8 },
  withMediaCount: 2,
};

const REVIEWS_WITH_MEDIA: ProductReviewItem[] = [
  {
    id: 'rev-1',
    reviewerName: 'Siti Rahma',
    isVerifiedPurchase: true,
    isDoctorBadge: false,
    isOwner: false,
    rating: 5,
    topic: 'EFFECTIVENESS',
    comment: LONG_COMMENT,
    mediaItems: [
      {
        type: 'image',
        url: '/api/public/reviews/media/photo-1.webp',
        mimeType: 'image/webp',
        sizeBytes: 15000,
        moderationStatus: 'APPROVED',
      },
      {
        type: 'video',
        url: '/api/public/reviews/media/video-1.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 54000,
        moderationStatus: 'APPROVED',
      },
    ],
    photoUrls: ['/api/public/reviews/media/photo-1.webp'],
    helpfulCount: 5,
    viewerHasVotedHelpful: false,
    createdAt: '2026-12-29T10:00:00.000Z',
    createdAtWib: '29 Dec 2026 17:00 WIB',
  },
  {
    id: 'rev-2',
    reviewerName: 'Budi Santoso',
    isVerifiedPurchase: true,
    isDoctorBadge: false,
    isOwner: false,
    rating: 4,
    topic: 'DELIVERY_SPEED',
    comment: 'Fast delivery and intact seal.',
    mediaItems: [],
    photoUrls: [],
    helpfulCount: 1,
    viewerHasVotedHelpful: false,
    createdAt: '2026-12-28T08:00:00.000Z',
    createdAtWib: '28 Dec 2026 15:00 WIB',
  },
];

const SAMPLE_DOCTORS: PublicDoctorSummary[] = [
  {
    id: 'doc-1',
    fullName: 'dr. Andi Pratama, Sp.PD',
    bio: 'Internal medicine specialist focused on chronic metabolic care and evidence-based adult consultation.',
    specialization: { slug: 'penyakit-dalam', name: 'Penyakit Dalam' },
    generalChatFeeIdr: '85000',
    obatKerasChatFeeIdr: '60000',
    appointmentFeeIdr: '150000',
    pricing: {
      liveConsultation: {
        originalFeeIdr: '85000',
        discountPercent: 20,
        finalFeeIdr: '68000',
        discountSource: 'DOCTOR_OVERRIDE',
      },
      obatKerasConsultation: {
        originalFeeIdr: '60000',
        discountPercent: 0,
        finalFeeIdr: '60000',
        discountSource: 'NONE',
      },
      appointment: {
        originalFeeIdr: '150000',
        discountPercent: 0,
        finalFeeIdr: '150000',
        discountSource: 'NONE',
      },
    },
    hasDiscount: true,
    availabilityStatus: null,
    onlineBadgeVisible: false,
    notifyEnabled: false,
    activeChatCount: null,
    maxActiveChats: 5,
    inBreakWindow: false,
    isRegularHours: true,
    regularHoursWib: '09:00-16:00 WIB',
    strVerified: true,
    sipVerified: true,
  },
  {
    id: 'doc-2',
    fullName: 'dr. Sari Wulandari, Sp.A',
    bio: 'Pediatrician supporting childhood nutrition and preventive immunizations.',
    specialization: { slug: 'anak', name: 'Anak' },
    generalChatFeeIdr: '75000',
    obatKerasChatFeeIdr: '55000',
    appointmentFeeIdr: '140000',
    availabilityStatus: null,
    onlineBadgeVisible: false,
    notifyEnabled: false,
    activeChatCount: null,
    maxActiveChats: 5,
    inBreakWindow: false,
    isRegularHours: true,
    regularHoursWib: '09:00-16:00 WIB',
    strVerified: true,
    sipVerified: true,
  },
  {
    id: 'doc-3',
    fullName: 'dr. Hendra Wijaya',
    bio: 'General practitioner for everyday primary care and symptom triage.',
    specialization: { slug: 'dokter-umum', name: 'Dokter Umum' },
    generalChatFeeIdr: '50000',
    obatKerasChatFeeIdr: '40000',
    appointmentFeeIdr: '100000',
    availabilityStatus: null,
    onlineBadgeVisible: false,
    notifyEnabled: false,
    activeChatCount: null,
    maxActiveChats: 5,
    inBreakWindow: false,
    isRegularHours: true,
    regularHoursWib: '09:00-16:00 WIB',
    strVerified: true,
    sipVerified: true,
  },
  {
    id: 'doc-4',
    fullName: 'dr. Nadia Kusuma, Sp.KK',
    bio: 'Dermatologist specializing in eczema, acne, and safe topical regimens.',
    specialization: { slug: 'kulit-kelamin', name: 'Kulit & Kelamin' },
    generalChatFeeIdr: '90000',
    obatKerasChatFeeIdr: '65000',
    appointmentFeeIdr: '160000',
    availabilityStatus: null,
    onlineBadgeVisible: false,
    notifyEnabled: false,
    activeChatCount: null,
    maxActiveChats: 5,
    inBreakWindow: false,
    isRegularHours: true,
    regularHoursWib: '09:00-16:00 WIB',
    strVerified: true,
    sipVerified: true,
  },
  {
    id: 'doc-5',
    fullName: 'dr. Dimas Hidayat, Sp.THT-KL',
    bio: 'ENT specialist helping patients with sinusitis, rhinitis, and ear care.',
    specialization: { slug: 'tht', name: 'THT-KL' },
    generalChatFeeIdr: '80000',
    obatKerasChatFeeIdr: '60000',
    appointmentFeeIdr: '145000',
    availabilityStatus: null,
    onlineBadgeVisible: false,
    notifyEnabled: false,
    activeChatCount: null,
    maxActiveChats: 5,
    inBreakWindow: false,
    isRegularHours: true,
    regularHoursWib: '09:00-16:00 WIB',
    strVerified: true,
    sipVerified: true,
  },
];

describe('Wave rc3-2 Item #17 — ProductFlowsSection logos-only equal 2-column delivery row', () => {
  it('renders GoSend and GrabExpress side-by-side in grid-cols-2 with zero visible text captions inside/under logos and preserved alt/title', () => {
    render(React.createElement(ProductFlowsSection));

    const logoRow = container.querySelector('[data-testid="fast-delivery-logo-row"]') as HTMLElement | null;
    expect(logoRow).not.toBeNull();
    expect(logoRow?.className).toContain('grid-cols-2');
    expect(logoRow?.textContent?.trim()).toBe('');

    const goSendImg = logoRow?.querySelector('img[src*="brand-logo/gosend.webp"]') as HTMLImageElement | null;
    const grabImg = logoRow?.querySelector('img[src*="brand-logo/grab-express.webp"]') as HTMLImageElement | null;
    expect(goSendImg).not.toBeNull();
    expect(grabImg).not.toBeNull();
    expect(goSendImg?.alt).toBe('GoSend');
    expect(grabImg?.alt).toBe('GrabExpress');

    const shippingSection = container.querySelector('section[aria-labelledby="shipping-flow-heading"]');
    expect(shippingSection?.textContent).not.toContain('GoSend');
    expect(shippingSection?.textContent).not.toContain('GrabExpress');
  });
});

describe('Wave rc3-2 Item #18 — ProductReviewsSection layout, GSAP ScrollTrigger fallback, media strip, truncation & tactile toast', () => {
  it('renders tabular-nums sticky score anchor, media gallery strip, TabPillGlide List/Cards toggle with pagination in both views, progressive truncation, zero verified text, and reduced-motion-safe visibility', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    );

    render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(ProductReviewsSection, {
          productSlug: 'paracetamol-500mg',
          initialSummary: SUMMARY_WITH_MEDIA,
          initialReviews: REVIEWS_WITH_MEDIA,
          initialPagination: { page: 1, pageSize: 10, total: 22, totalItems: 22, totalPages: 3 },
          initialUser: null,
        }),
      ),
    );

    expect(container.textContent?.toLowerCase()).not.toContain('verified');

    // Sticky tabular score anchor
    const scoreAnchor = container.querySelector('[data-testid="review-score-anchor"]') as HTMLElement | null;
    expect(scoreAnchor).not.toBeNull();
    expect(scoreAnchor?.textContent).toContain('4.7');
    expect(scoreAnchor?.textContent).toContain('92%');
    const stickyAside = scoreAnchor?.closest('aside');
    expect(stickyAside?.className).toContain('lg:sticky');
    expect(stickyAside?.className).toContain('lg:top-24');

    // Horizontal media gallery strip with photo + video tile -> opens lightbox and closes on Escape
    const mediaStrip = container.querySelector('[data-testid="review-media-strip"]');
    expect(mediaStrip).not.toBeNull();
    const stripPhoto = mediaStrip?.querySelector('img') as HTMLImageElement | null;
    expect(stripPhoto).not.toBeNull();
    expect(stripPhoto?.getAttribute('loading')).toBe('lazy');
    expect(stripPhoto?.getAttribute('decoding')).toBe('async');

    const videoTileBtn = mediaStrip?.querySelector('[data-testid="review-media-strip-video"]') as HTMLButtonElement | null;
    expect(videoTileBtn).not.toBeNull();
    act(() => {
      videoTileBtn?.click();
    });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('video')).not.toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // Progressive truncation for long comment only
    const readMoreButtons = Array.from(
      container.querySelectorAll('[data-testid="review-read-more"]'),
    ) as HTMLButtonElement[];
    expect(readMoreButtons.length).toBe(1);
    expect(readMoreButtons[0]?.getAttribute('aria-expanded')).toBe('false');
    expect(readMoreButtons[0]?.textContent?.trim()).toBe('Read more');
    act(() => {
      readMoreButtons[0]?.click();
    });
    expect(readMoreButtons[0]?.getAttribute('aria-expanded')).toBe('true');
    expect(readMoreButtons[0]?.textContent?.trim()).toBe('Show less');

    // TabPillGlide List vs Cards toggle + pagination present in BOTH views
    const listTab = container.querySelector('[data-testid="reviews-view-list"]') as HTMLButtonElement | null;
    const cardsTab = container.querySelector('[data-testid="reviews-view-cards"]') as HTMLButtonElement | null;
    expect(listTab).not.toBeNull();
    expect(cardsTab).not.toBeNull();
    expect(listTab?.getAttribute('aria-selected')).toBe('true');
    expect(container.textContent).toContain('Page 1 of 3');

    const reviewList = container.querySelector('[data-testid="reviews-items-container"]') as HTMLElement | null;
    expect(reviewList?.className).not.toContain('md:grid-cols-2');

    act(() => {
      cardsTab?.click();
    });
    expect(cardsTab?.getAttribute('aria-selected')).toBe('true');
    const reviewGrid = container.querySelector('[data-testid="reviews-items-container"]') as HTMLElement | null;
    expect(reviewGrid?.className).toContain('md:grid-cols-2');
    expect(container.textContent).toContain('Page 1 of 3');

    // Reduced-motion-safe fallback: zero cards stuck invisible
    const cards = Array.from(container.querySelectorAll('[data-review-card]')) as HTMLElement[];
    expect(cards.length).toBe(2);
    for (const card of cards) {
      expect(card.style.opacity).not.toBe('0');
    }
  });

  it('omits horizontal media gallery strip gracefully when zero approved media exist', () => {
    render(
      React.createElement(ProductReviewsSection, {
        productSlug: 'paracetamol-500mg',
        initialSummary: { ...SUMMARY_WITH_MEDIA, withMediaCount: 0 },
        initialReviews: [REVIEWS_WITH_MEDIA[1]!],
        initialUser: null,
      }),
    );
    expect(container.querySelector('[data-testid="review-media-strip"]')).toBeNull();
  });

  it('triggers ToastProvider feedback on authenticated helpful vote success and API error', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reviewId: 'rev-1',
            helpfulCount: 6,
            viewerHasVotedHelpful: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Unable to save vote.' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(ProductReviewsSection, {
          productSlug: 'paracetamol-500mg',
          initialSummary: SUMMARY_WITH_MEDIA,
          initialReviews: REVIEWS_WITH_MEDIA,
          initialUser: {
            id: 'user-1',
            email: 'budi@example.com',
            fullName: 'Budi Santoso',
            phone: '0812****123',
            dob: null,
            role: 'CUSTOMER',
            avatarUrl: null,
            hasPin: false,
            pinLockedUntil: null,
            doctorBadge: false,
          },
        }),
      ),
    );

    const helpfulBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Helpful'),
    ) as HTMLButtonElement;

    await act(async () => {
      helpfulBtn.click();
    });
    expect(helpfulBtn.textContent).toContain('(6)');
    expect(container.querySelector('[data-testid="cf-toast"][data-toast-variant="success"]')).not.toBeNull();

    await act(async () => {
      helpfulBtn.click();
    });
    expect(container.querySelector('[data-testid="cf-toast"][data-toast-variant="error"]')).not.toBeNull();
  });
});

describe('Wave rc3-2 Items #19, #20, #21 — Landing Bento, Mastercard Logos-Only Strip & CTA Hover Parity', () => {
  it('renders Featured Specialists bento grid (1 large left + 4 right 2x2) with enlarged DoctorAvatar3D and zero visitor online leak', () => {
    render(React.createElement(FeaturedSpecialistsBento, { doctors: SAMPLE_DOCTORS }));

    const bento = container.querySelector('[data-testid="featured-specialists-bento"]');
    expect(bento?.className).toContain('lg:grid-cols-12');

    const hero = container.querySelector('[data-testid="featured-specialist-hero"]');
    expect(hero).not.toBeNull();
    expect(hero?.textContent).toContain('dr. Andi Pratama, Sp.PD');
    expect(hero?.textContent).toContain('20% OFF');
    expect(hero?.querySelector('[data-testid="doctor-avatar-3d"]')).not.toBeNull();
    expect(hero?.querySelector('a[href="/doctors/doc-1"]')).not.toBeNull();

    const compactCards = container.querySelectorAll('[data-testid="featured-specialist-compact"]');
    expect(compactCards.length).toBe(4);
    expect(container.querySelectorAll('[data-testid="doctor-avatar-3d"]').length).toBe(5);

    // Zero visitor online-privacy leak
    expect(container.querySelector('[data-doctor-status]')).toBeNull();
    expect(container.textContent).not.toContain('Active chats');
    expect(container.textContent).not.toContain('Notify');
  });

  it('handles fewer than 5 doctors gracefully without broken empty holes', () => {
    render(React.createElement(FeaturedSpecialistsBento, { doctors: SAMPLE_DOCTORS.slice(0, 1) }));
    const hero = container.querySelector('[data-testid="featured-specialist-hero"]');
    expect(hero).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="featured-specialist-compact"]').length).toBe(0);
  });

  it('renders SupportedProvidersStrip logos-only including mastercard.webp with zero visible text labels inside tiles', () => {
    render(React.createElement(SupportedProvidersStrip));

    const strip = container.querySelector('[data-testid="supported-providers-strip"]') as HTMLElement | null;
    expect(strip).not.toBeNull();
    expect(strip?.textContent?.trim()).toBe('');

    const imgs = Array.from(strip?.querySelectorAll('img') ?? []) as HTMLImageElement[];
    expect(imgs.length).toBeGreaterThanOrEqual(15);

    const mcImg = imgs.find((img) => img.getAttribute('src')?.includes('brand-logo/mastercard.webp'));
    expect(mcImg).toBeDefined();
    expect(mcImg?.alt).toBe('Mastercard');

    for (const img of imgs) {
      const src = img.getAttribute('src') ?? '';
      expect(src).not.toContain('docs/');
      expect(src).not.toContain('localhost:9000');
      expect(img.alt.trim().length).toBeGreaterThan(0);
    }
  });

  it('applies unified tactile hover states on landing CTA buttons with zero hover:underline', () => {
    const landingSrc = fs.readFileSync(
      path.resolve(FRONTEND_ROOT, 'src/app/(public)/(home)/page.tsx'),
      'utf8',
    );
    expect(landingSrc).not.toContain('hover:underline');
    expect(landingSrc).toContain('motion-safe:hover:-translate-y-px');
    expect(landingSrc).toContain('hover:shadow-nav');
    expect(landingSrc).toContain('FeaturedSpecialistsBento');
    expect(landingSrc).toContain('SupportedProvidersStrip');
  });
});
