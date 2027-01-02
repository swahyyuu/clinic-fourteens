// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PharmacyCatalogClient } from '../../src/app/(public)/pharmacy/PharmacyCatalogClient';
import { ProductDetailActions } from '../../src/app/(public)/pharmacy/[slug]/ProductDetailActions';
import { ProductDetailTabs } from '../../src/app/(public)/pharmacy/[slug]/ProductDetailTabs';
import { ProductFlowsSection } from '../../src/app/(public)/pharmacy/[slug]/ProductFlowsSection';
import { ConsultSpecialistSection } from '../../src/app/(public)/pharmacy/[slug]/ConsultSpecialistSection';
import { RelatedHealthArticlesSection } from '../../src/app/(public)/pharmacy/[slug]/RelatedHealthArticlesSection';
import type { PharmacyCatalogResponse } from '../../src/lib/pharmacy-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), refresh: vi.fn() }),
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

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  mockPush.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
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
      name: 'Paracetamol 500mg',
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
      imageUrls: ['/media/medicine-image/paracetamol.webp'],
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
      { slug: 'batuk-flu', name: 'Batuk & Flu' },
      { slug: 'pencernaan', name: 'Pencernaan' },
    ],
    classifications: [
      { code: 'OBAT_BEBAS', label: 'Obat Bebas' },
      { code: 'OBAT_BEBAS_TERBATAS', label: 'Obat Bebas Terbatas' },
      { code: 'OBAT_KERAS', label: 'Obat Keras' },
    ],
    dosageForms: [{ bpomCode: '10', name: 'Tablet' }],
    priceBounds: { minIdr: '9000', maxIdr: '100000' },
  },
  pagination: { page: 1, pageSize: 12, total: 2, totalItems: 2, totalPages: 2 },
};

describe('Wave rc1-4 Pharmacy Catalog UI', () => {
  it('stages price inputs/slider and in-stock checkbox behind Apply, uses inputMode numeric, hides count label & unit counts, and shows Stock Available/Unavailable', async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/api/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify(SAMPLE_CATALOG), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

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

    // Removed count label and raw unit counts
    expect(container.textContent).not.toMatch(/\d+\s+products?\s+found/i);
    expect(container.textContent).not.toMatch(/unexpired units? available/i);

    // Clean stock status badges
    expect(container.textContent).toContain('Stock Available');
    expect(container.textContent).toContain('Stock Unavailable');

    // Numeric text inputs (never type="number") with inputMode="numeric"
    const minInput = container.querySelector('#min-price') as HTMLInputElement;
    const maxInput = container.querySelector('#max-price') as HTMLInputElement;
    expect(minInput).not.toBeNull();
    expect(minInput.type).toBe('text');
    expect(minInput.getAttribute('inputmode')).toBe('numeric');
    expect(maxInput.type).toBe('text');
    expect(maxInput.getAttribute('inputmode')).toBe('numeric');

    // Dual-handle slider controls present
    const sliders = container.querySelectorAll('input[type="range"], [role="slider"]');
    expect(sliders.length).toBe(2);

    // Conditional swipeable category tab arrows are hidden when tabs fit cleanly (jsdom 0 width)
    expect(container.querySelector('button[aria-label="Scroll categories left"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Scroll categories right"]')).toBeNull();

    // Staging check: changing min/max & in-stock does NOT fetch /api/public/pharmacy yet
    fetchMock.mockClear();
    act(() => {
      setInputValue(minInput, '10000');
      setInputValue(maxInput, '50000');
    });
    const inStockCheckbox = container.querySelector('#filter-in-stock') as HTMLInputElement;
    expect(inStockCheckbox).not.toBeNull();
    act(() => {
      inStockCheckbox.click();
    });
    const catalogCallsBeforeApply = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes('/api/public/pharmacy'),
    );
    expect(catalogCallsBeforeApply.length).toBe(0);

    // Clicking Apply dispatches the staged filters
    const applyBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply',
    );
    expect(applyBtn).toBeDefined();
    await act(async () => {
      applyBtn!.click();
      await Promise.resolve();
    });
    const catalogCallsAfterApply = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes('/api/public/pharmacy'),
    );
    expect(catalogCallsAfterApply.length).toBe(1);
    const calledUrl = String(catalogCallsAfterApply[0]![0]);
    expect(calledUrl).toContain('minPriceIdr=10000');
    expect(calledUrl).toContain('maxPriceIdr=50000');
    expect(calledUrl).toContain('inStock=true');

    // Quick category tab applies immediately without Apply click
    fetchMock.mockClear();
    const catTab = Array.from(container.querySelectorAll('[role="group"][aria-label="Quick category filters"] button')).find(
      (b) => b.textContent?.trim() === 'Alergi & Kulit',
    );
    expect(catTab).toBeDefined();
    await act(async () => {
      (catTab as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes('category=alergi-kulit')),
    ).toBe(true);
  });
});

describe('Wave rc1-4 Specific Drug Page Components', () => {
  it('displays live total price calculation when adjusting quantity in ProductDetailActions', () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 }))));

    render(
      React.createElement(ProductDetailActions, {
        productId: '11111111-1111-4111-8111-111111111111',
        slug: 'paracetamol-500mg',
        productName: 'Paracetamol 500mg',
        unitPriceIdr: '12000',
        isObatKeras: false,
        availableStock: 10,
      }),
    );

    expect(container.textContent).toContain('Rp 12.000');
    const incBtn = container.querySelector('button[aria-label="Increase quantity"]') as HTMLButtonElement;
    act(() => {
      incBtn.click();
      incBtn.click();
    });
    expect(container.textContent).toContain('Rp 36.000');
  });

  it('renders accessible tabs: Product Description, Dosage & Usage, BPOM & Storage', () => {
    render(
      React.createElement(ProductDetailTabs, {
        activeIngredients: 'Paracetamol 500 mg',
        indications: 'Fever and mild pain relief',
        targetSymptoms: 'Fever, headache',
        dosageAdministration: '1 tablet every 6 hours',
        contraindications: 'Severe hepatic impairment',
        sideEffects: 'Rare skin rash',
        storageConditions: 'Store below 30C',
        bpomNie: 'DBL2514000110A1',
        bpomIssueDate: '2025-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-ID-2025-0001',
        manufacturerName: 'PT Kimia Farma Tbk',
        manufacturerLocation: 'Bandung, Indonesia',
      }),
    );

    const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      'Product Description',
      'Dosage & Usage',
      'BPOM & Storage',
    ]);
    expect(container.textContent).toContain('Paracetamol 500 mg');

    // Keyboard arrow right switches to Dosage & Usage
    act(() => {
      (tabs[0] as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(container.textContent).toContain('1 tablet every 6 hours');

    // Clicking third tab shows BPOM & Storage
    act(() => {
      (tabs[2] as HTMLElement).click();
    });
    expect(container.textContent).toContain('Store below 30C');
    expect(container.textContent).toContain('DBL2514000110A1');
  });

  it('renders Shipping Flow (GoSend & GrabExpress logos) and 4-step Consumption Flow with doctor notice', () => {
    render(React.createElement(ProductFlowsSection));

    expect(container.textContent).toContain('Buy a drug');
    expect(container.querySelector('img[alt="GoSend"]')).not.toBeNull();
    expect(container.querySelector('img[alt="GrabExpress"]')).not.toBeNull();
    expect(container.textContent).toContain('Home');
    const imgs = Array.from(container.querySelectorAll('img')).map((img) => img.getAttribute('src') ?? '');
    expect(imgs.some((s) => s.includes('brand-logo/gosend.webp'))).toBe(true);
    expect(imgs.some((s) => s.includes('brand-logo/grab-express.webp'))).toBe(true);

    expect(container.textContent).toContain('Check Label & BPOM');
    expect(container.textContent).toContain('Verify Doctor Rx / Dosage');
    expect(container.textContent).toContain('Consume as Directed');
    expect(container.textContent).toContain('Store Safely');
    expect(container.textContent?.toLowerCase()).toContain('always follow your doctor');
  });

  it('renders clean white/transparent Consult Specialist with red title, pagination, and NO View All Doctors link', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            items: [
              {
                doctorId: 'doc-2',
                fullName: 'dr. Larasati Putri, Sp.PD',
                specialty: { slug: 'penyakit-dalam', name: 'Penyakit Dalam' },
                generalChatFeeIdr: '85000',
                obatKerasChatFeeIdr: '60000',
                availabilityStatus: 'ONLINE',
                activeChatCount: 0,
                maxActiveChats: 5,
              },
            ],
            pagination: { page: 2, pageSize: 1, total: 2, totalItems: 2, totalPages: 2 },
          }),
          { status: 200 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      React.createElement(ConsultSpecialistSection, {
        productId: 'prod-1',
        productSlug: 'paracetamol-500mg',
        productName: 'Paracetamol 500mg',
        isObatKeras: true,
        initialDoctors: [
          {
            doctorId: 'doc-1',
            fullName: 'dr. Andi Wijaya',
            specialty: { slug: 'dokter-umum', name: 'Dokter Umum' },
            generalChatFeeIdr: '50000',
            obatKerasChatFeeIdr: '35000',
            availabilityStatus: 'ONLINE',
            activeChatCount: 1,
            maxActiveChats: 5,
          },
        ],
        initialPagination: { page: 1, pageSize: 1, total: 2, totalItems: 2, totalPages: 2 },
      }),
    );

    const section = container.querySelector('#consult-specialist');
    expect(section?.className).not.toContain('bg-cf-apricot');
    expect(container.textContent?.toLowerCase()).not.toContain('view all doctors');

    const heading = container.querySelector('#consult-specialist-heading');
    expect(heading?.className).toMatch(/text-cf-danger|text-red|text-\[#DC2626\]/i);

    const nextBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Next'),
    );
    expect(nextBtn).toBeDefined();
    await act(async () => {
      nextBtn!.click();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/public/pharmacy/paracetamol-500mg/doctors?page=2'),
      expect.anything(),
    );
    expect(container.textContent).toContain('dr. Larasati Putri');
  });

  it('renders Related Health Articles linking to /articles/[slug] without hover underline', () => {
    render(
      React.createElement(RelatedHealthArticlesSection, {
        articles: [
          {
            slug: 'how-to-verify-bpom-nie',
            title: 'How to Verify BPOM NIE Codes',
            category: 'Pharmacy & BPOM',
            articleTag: 'FACT_CHECK',
            authorName: 'Nadia Pratama',
            publishedAt: '2026-01-10T00:00:00.000Z',
            publishedAtWib: '2026-01-10',
          },
        ],
      }),
    );

    const link = container.querySelector('a[href="/articles/how-to-verify-bpom-nie"]');
    expect(link).not.toBeNull();
    expect(link?.className).not.toContain('hover:underline');
    expect(container.textContent).toContain('Fact & Check');
    expect(container.textContent).toContain('Nadia Pratama');
  });

  it('verifies Drug Detail page layout invariants and Admin Product compact specialty grid', () => {
    const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const detailSrc = fs.readFileSync(
      path.join(frontendRoot, 'src/app/(public)/pharmacy/[slug]/page.tsx'),
      'utf8',
    );
    expect(detailSrc).toContain('Clinical &amp; Handling Ways');
    expect(detailSrc).toContain('grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2');
    expect(detailSrc).toContain('<ProductReviewsSection');
    expect(detailSrc.indexOf('<ProductReviewsSection')).toBeLessThan(
      detailSrc.indexOf('<RelatedHealthArticlesSection'),
    );

    const adminProdSrc = fs.readFileSync(
      path.join(frontendRoot, '..', 'frontend-ops', 'src/app/(console)/products/page.tsx'),
      'utf8',
    );
    expect(adminProdSrc).toContain(
      'Responsible Specialties (Internal Matching — Hidden from Storefront)',
    );
    expect(adminProdSrc).toContain('grid-cols-2 gap-2 sm:grid-cols-3');
    expect(adminProdSrc).toContain("fd.set('responsibleSpecialtyIds'");
  });
});
