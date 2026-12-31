// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PharmacyCatalogClient } from '../../src/app/(public)/pharmacy/PharmacyCatalogClient';
import { ConsultSpecialistSection } from '../../src/app/(public)/pharmacy/[slug]/ConsultSpecialistSection';
import { ProductFlowsSection } from '../../src/app/(public)/pharmacy/[slug]/ProductFlowsSection';
import { ProductReviewsSection } from '../../src/app/(public)/pharmacy/[slug]/ProductReviewsSection';
import { DoctorDirectoryClient } from '../../src/app/(public)/doctors/DoctorDirectoryClient';
import { LiveChatCheckoutClient } from '../../src/app/(storefront)/consultations/new/LiveChatCheckoutClient';
import type { PharmacyCatalogResponse, ProductReviewItem, ProductReviewSummary } from '../../src/lib/pharmacy-api';
import type { DoctorsListResponse, PublicDoctorDetail } from '../../src/lib/public-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/pharmacy',
  useSearchParams: () => new URLSearchParams(),
}));

let container: HTMLDivElement;
let root: Root;

function render(el: React.ReactElement) {
  act(() => {
    root.render(el);
  });
}

function setScrollMetrics(
  el: HTMLElement,
  metrics: { scrollLeft: number; clientWidth: number; scrollWidth: number },
) {
  Object.defineProperty(el, 'scrollLeft', { configurable: true, writable: true, value: metrics.scrollLeft });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: metrics.clientWidth });
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: metrics.scrollWidth });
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

const SAMPLE_CATALOG: PharmacyCatalogResponse = {
  items: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'paracetamol-500mg',
      name: 'Paracetamol 500mg Extra Relief Long Name Variant',
      priceIdr: '12000',
      bpomNie: 'DBL2514000110A1',
      bpomVerified: true,
      cpobCertRef: 'CPOB-ID-2025-0001',
      avgRating: 4.8,
      reviewCount: 4,
      category: { slug: 'demam-nyeri', name: 'Demam & Nyeri' },
      classification: { code: 'OBAT_BEBAS', label: 'Obat Bebas' },
      dosageForm: { bpomCode: '10', name: 'Tablet' },
      manufacturer: { companyName: 'PT Kimia Farma Tbk', city: 'Bandung', country: 'Indonesia' },
      isObatKeras: false,
      isObatTerbatas: false,
      stockAvailable: true,
      inStock: true,
      imageUrls: [],
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'ibuprofen-200mg',
      name: 'Ibuprofen 200mg',
      priceIdr: '25000',
      bpomNie: 'DTL2514000210A1',
      bpomVerified: true,
      cpobCertRef: 'CPOB-ID-2025-0002',
      avgRating: 4.5,
      reviewCount: 2,
      category: { slug: 'demam-nyeri', name: 'Demam & Nyeri' },
      classification: { code: 'OBAT_BEBAS_TERBATAS', label: 'Obat Bebas Terbatas' },
      dosageForm: { bpomCode: '10', name: 'Tablet' },
      manufacturer: { companyName: 'PT Kalbe Farma Tbk', city: 'Jakarta', country: 'Indonesia' },
      isObatKeras: false,
      isObatTerbatas: true,
      stockAvailable: false,
      inStock: false,
      imageUrls: [],
    },
  ],
  facets: {
    categories: [
      { slug: 'demam-nyeri', name: 'Demam & Nyeri' },
      { slug: 'alergi-kulit', name: 'Alergi & Kulit' },
    ],
    classifications: [
      { code: 'OBAT_BEBAS', label: 'Obat Bebas' },
      { code: 'OBAT_BEBAS_TERBATAS', label: 'Obat Bebas Terbatas' },
      { code: 'OBAT_KERAS', label: 'Obat Keras' },
    ],
    dosageForms: [{ bpomCode: '10', name: 'Tablet' }],
    priceBounds: { minIdr: '9000', maxIdr: '100000' },
  },
  pagination: { page: 1, pageSize: 12, total: 2, totalItems: 2, totalPages: 1 },
};

const SAMPLE_DOCTOR: PublicDoctorDetail = {
  id: 'doc-1111-4111-8111-111111111111',
  fullName: 'dr. Andi Pratama, Sp.PD',
  bio: 'Internal medicine specialist.',
  specialization: { slug: 'penyakit-dalam', name: 'Penyakit Dalam' },
  generalChatFeeIdr: '85000',
  obatKerasChatFeeIdr: '60000',
  appointmentFeeIdr: '150000',
  availabilityStatus: 'ONLINE',
  onlineBadgeVisible: true,
  notifyEnabled: true,
  activeChatCount: 1,
  maxActiveChats: 5,
  inBreakWindow: false,
  isRegularHours: true,
  regularHoursWib: '09:00-16:00 WIB',
  strVerified: true,
  sipVerified: true,
  strNumber: '1234567890123456',
  strValidityLabel: 'Lifetime',
  sipNumber: 'SIP/2026/001',
  sipExpiryDate: '2030-12-31',
  sipValidityYears: 5,
  breakWindowWib: '11:30-13:00 WIB',
  breakBlocked: false,
  credentials: {
    str: { type: 'str', available: true },
    sip: { type: 'sip', available: true },
  },
};

const SAMPLE_DOCTOR_2: PublicDoctorDetail = {
  ...SAMPLE_DOCTOR,
  id: 'doc-2222-4222-8222-222222222222',
  fullName: 'dr. Sari Wulandari, Sp.A',
  specialization: { slug: 'anak', name: 'Anak' },
  availabilityStatus: 'OFFLINE',
};

const SAMPLE_SUMMARY: ProductReviewSummary = {
  totalReviews: 2,
  averageRating: 4.5,
  satisfactionPercent: 100,
  distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 },
  withMediaCount: 0,
};

const SAMPLE_REVIEWS: ProductReviewItem[] = [
  {
    id: 'rev-1111',
    reviewerName: 'Siti Rahma',
    isVerifiedPurchase: true,
    isDoctorBadge: false,
    isOwner: false,
    rating: 5,
    topic: 'EFFECTIVENESS',
    comment: 'Arrived fast and worked gently.',
    mediaItems: [],
    photoUrls: [],
    helpfulCount: 2,
    viewerHasVotedHelpful: false,
    createdAt: '2026-12-29T10:00:00.000Z',
    createdAtWib: '29 Dec 2026 17:00 WIB',
  },
];

describe('Wave rc2-4 Catalog symmetry & conditional scroll arrows', () => {
  it('hides both tab arrows when tabs fit, shows right at start, shows left after scrolling', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 }))),
    );

    render(
      React.createElement(PharmacyCatalogClient, {
        initialData: SAMPLE_CATALOG,
        initialQuery: {
          q: '',
          category: '',
          classification: [],
          dosageForm: [],
          inStock: false,
          minPriceIdr: '',
          maxPriceIdr: '',
          sort: 'relevance',
          page: 1,
        },
      }),
    );

    // Card symmetry classes
    const card = container.querySelector('article');
    expect(card?.className).toContain('h-full');
    expect(card?.className).toContain('flex-col');
    expect(card?.className).toContain('justify-between');

    const tabsEl = container.querySelector('[role="group"][aria-label="Quick category filters"]') as HTMLElement;
    expect(tabsEl).not.toBeNull();

    // When all tabs fit -> BOTH hidden
    setScrollMetrics(tabsEl, { scrollLeft: 0, clientWidth: 600, scrollWidth: 400 });
    act(() => {
      tabsEl.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('resize'));
    });
    expect(container.querySelector('button[aria-label="Scroll categories left"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Scroll categories right"]')).toBeNull();

    // Overflowing at start -> LEFT hidden, RIGHT visible
    setScrollMetrics(tabsEl, { scrollLeft: 0, clientWidth: 300, scrollWidth: 700 });
    act(() => {
      tabsEl.dispatchEvent(new Event('scroll'));
    });
    expect(container.querySelector('button[aria-label="Scroll categories left"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Scroll categories right"]')).not.toBeNull();

    // Scrolled to end -> LEFT visible, RIGHT hidden
    setScrollMetrics(tabsEl, { scrollLeft: 400, clientWidth: 300, scrollWidth: 700 });
    act(() => {
      tabsEl.dispatchEvent(new Event('scroll'));
    });
    expect(container.querySelector('button[aria-label="Scroll categories left"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Scroll categories right"]')).toBeNull();
  });
});

describe('Wave rc2-4 Specific Drug Page overhaul (Items #9-#16)', () => {
  it('ConsultSpecialistSection links to locked specialist consultation initiation screen', () => {
    render(
      React.createElement(ConsultSpecialistSection, {
        productId: 'prod-1',
        productSlug: 'paracetamol-500mg',
        productName: 'Paracetamol 500mg',
        isObatKeras: true,
        initialDoctors: [
          {
            doctorId: SAMPLE_DOCTOR.id,
            fullName: SAMPLE_DOCTOR.fullName,
            specialty: SAMPLE_DOCTOR.specialization,
            generalChatFeeIdr: '85000',
            obatKerasChatFeeIdr: '60000',
            availabilityStatus: 'ONLINE',
            onlineBadgeVisible: true,
            activeChatCount: 1,
            maxActiveChats: 5,
          },
        ],
        initialPagination: { page: 1, pageSize: 4, total: 1, totalItems: 1, totalPages: 1 },
      }),
    );

    const consultLink = Array.from(container.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Consult',
    );
    expect(consultLink?.getAttribute('href')).toContain('lockedSpecialist=true');
    expect(consultLink?.getAttribute('href')).toContain(`doctorId=${SAMPLE_DOCTOR.id}`);
  });

  it('LiveChatCheckoutClient locks Selected Specialist when lockedSpecialist=true and uses green WCAG AA Proceed button', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ wallets: [] }), { status: 200 }))),
    );

    await act(async () => {
      root.render(
        React.createElement(LiveChatCheckoutClient, {
          currentUserId: 'customer-1',
          initialDoctor: SAMPLE_DOCTOR,
          doctors: [SAMPLE_DOCTOR, SAMPLE_DOCTOR_2],
          obatKerasProducts: [{ id: 'prod-1', slug: 'amox', name: 'Amoxicillin 500mg' }],
          initialType: 'OBAT_KERAS_PRODUCT',
          initialProductId: 'prod-1',
          lockedSpecialist: true,
          backHref: '/pharmacy/amox#consult-specialist',
        }),
      );
      await Promise.resolve();
    });

    expect(container.querySelector('#doctor-select')).toBeNull();
    expect(container.textContent).toContain(SAMPLE_DOCTOR.fullName);
    const changeLink = Array.from(container.querySelectorAll('a')).find((a) =>
      a.textContent?.toLowerCase().includes('choose a different doctor'),
    );
    expect(changeLink).toBeDefined();

    const proceedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Proceed to Live Consultation'),
    );
    expect(proceedBtn).toBeDefined();
    expect(proceedBtn?.className).toMatch(/bg-\[#15803D\]|bg-\[#14532D\]/);
    expect(proceedBtn?.className).toContain('text-white');
  });

  it('LiveChatCheckoutClient preserves doctor dropdown when NOT locked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ wallets: [] }), { status: 200 }))),
    );

    await act(async () => {
      root.render(
        React.createElement(LiveChatCheckoutClient, {
          currentUserId: 'customer-1',
          initialDoctor: SAMPLE_DOCTOR,
          doctors: [SAMPLE_DOCTOR, SAMPLE_DOCTOR_2],
          obatKerasProducts: [],
          initialType: 'GENERAL_SPECIALIST',
          initialProductId: '',
          lockedSpecialist: false,
        }),
      );
      await Promise.resolve();
    });

    expect(container.querySelector('#doctor-select')).not.toBeNull();
  });

  it('ProductFlowsSection is borderless transparent with arrows between consumption steps and medium courier logos', () => {
    render(React.createElement(ProductFlowsSection));

    const shipping = container.querySelector('section[aria-labelledby="shipping-flow-heading"]');
    const consumption = container.querySelector('section[aria-labelledby="consumption-flow-heading"]');
    expect(shipping?.className).not.toContain('border-cf-border');
    expect(shipping?.className).not.toContain('bg-cf-surface');
    expect(consumption?.className).not.toContain('border-cf-border');
    expect(consumption?.className).not.toContain('bg-cf-surface');

    // Arrows between 4 consumption steps -> at least 3 arrow icons inside consumption section
    const consumptionArrows = consumption?.querySelectorAll('.cf-flow-arrow') ?? [];
    expect(consumptionArrows.length).toBeGreaterThanOrEqual(3);

    // Medium+ GoSend & GrabExpress logos
    const goSendSlot = container.querySelector('[data-provider-slot="brand-logo/gosend.webp"]') as HTMLElement | null;
    const grabSlot = container.querySelector('[data-provider-slot="brand-logo/grab-express.webp"]') as HTMLElement | null;
    expect(parseInt(goSendSlot?.style.width ?? '0', 10)).toBeGreaterThanOrEqual(104);
    expect(parseInt(grabSlot?.style.width ?? '0', 10)).toBeGreaterThanOrEqual(104);
  });

  it('ProductReviewsSection renders 2-column "Reviews" layout with ZERO "verified" copy anywhere in heading, summary, or badges', () => {
    render(
      React.createElement(ProductReviewsSection, {
        productSlug: 'paracetamol-500mg',
        initialSummary: SAMPLE_SUMMARY,
        initialReviews: SAMPLE_REVIEWS,
        initialUser: null,
      }),
    );

    const heading = container.querySelector('h2');
    expect(heading?.textContent?.trim()).toBe('Reviews');
    expect(container.textContent?.toLowerCase()).not.toContain('verified');
    expect(container.textContent).toContain('100% of customers satisfied (4-5 stars)');
    expect(container.querySelector('[data-testid="reviews-two-column"]')).not.toBeNull();
  });

  it('Drug Detail page uses customer-friendly Expiry label (zero lot code/FEFO) and divider-free Clinical & Handling Ways', () => {
    const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const detailSrc = fs.readFileSync(
      path.join(frontendRoot, 'src/app/(public)/pharmacy/[slug]/page.tsx'),
      'utf8',
    );
    expect(detailSrc).not.toContain('Earliest Active Unexpired Batch');
    expect(detailSrc).not.toContain('batchLotCode');
    expect(detailSrc).toContain('earliestExpiryLabel');
    expect(detailSrc).not.toContain('md:border-l md:border-cf-border');
    expect(detailSrc).not.toContain('border-b border-cf-border pb-4 last:border-b-0');
    expect(detailSrc).not.toMatch(/No verified reviews yet/i);
  });
});

describe('Wave rc2-4 Doctor Lists Specialty Areas filter & symmetry (Item #17)', () => {
  it('stages multi-checkbox Specialty Areas inside Filters behind Apply, preserves visitor privacy, and aligns action buttons', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          viewerAuthenticated: false,
          generatedAtWib: '2026-12-31 15:00 WIB',
          specialties: [
            { slug: 'penyakit-dalam', name: 'Penyakit Dalam' },
            { slug: 'anak', name: 'Anak' },
          ],
          pagination: { page: 1, pageSize: 12, total: 2, totalPages: 1 },
          items: [
            { ...SAMPLE_DOCTOR, onlineBadgeVisible: false, availabilityStatus: null, activeChatCount: null, notifyEnabled: false },
            { ...SAMPLE_DOCTOR_2, onlineBadgeVisible: false, availabilityStatus: null, activeChatCount: null, notifyEnabled: false },
          ],
        } satisfies DoctorsListResponse),
        { status: 200 },
      ),
    );

    const data: DoctorsListResponse = {
      viewerAuthenticated: false,
      generatedAtWib: '2026-12-31 15:00 WIB',
      specialties: [
        { slug: 'penyakit-dalam', name: 'Penyakit Dalam' },
        { slug: 'anak', name: 'Anak' },
      ],
      pagination: { page: 1, pageSize: 12, total: 2, totalPages: 1 },
      items: [
        { ...SAMPLE_DOCTOR, onlineBadgeVisible: false, availabilityStatus: null, activeChatCount: null, notifyEnabled: false },
        { ...SAMPLE_DOCTOR_2, onlineBadgeVisible: false, availabilityStatus: null, activeChatCount: null, notifyEnabled: false },
      ],
    };

    render(React.createElement(DoctorDirectoryClient, { initialData: data }));

    // Visitor privacy: no Online Now, no Notify, no status badge
    expect(container.querySelector('[data-doctor-status]')).toBeNull();
    expect(container.textContent).not.toContain('Notify');

    // Card button symmetry: bottom primary action anchored with mt-auto
    const article = container.querySelector('article');
    expect(article?.querySelector('.mt-auto')).not.toBeNull();

    // Open Filters -> Specialty Areas multi-checkbox present
    const filtersBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Filters'),
    );
    act(() => {
      filtersBtn?.click();
    });

    const panel = container.querySelector('[data-testid="doctor-filters-panel"]')!;
    expect(panel.textContent).toContain('Specialty Areas');
    expect(panel.textContent).not.toContain('Online Now');

    const pdCheckbox = Array.from(panel.querySelectorAll('label'))
      .find((l) => l.textContent?.trim() === 'Penyakit Dalam')
      ?.querySelector('input') as HTMLInputElement;
    const anakCheckbox = Array.from(panel.querySelectorAll('label'))
      .find((l) => l.textContent?.trim() === 'Anak')
      ?.querySelector('input') as HTMLInputElement;

    act(() => {
      pdCheckbox.click();
      anakCheckbox.click();
    });
    // Must NOT fetch before Apply
    expect(fetchSpy).not.toHaveBeenCalled();

    const applyBtn = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply',
    );
    await act(async () => {
      applyBtn?.click();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = String(fetchSpy.mock.calls[0]?.[0]);
    expect(url).toContain('specialty=penyakit-dalam%2Canak');
  });
});
