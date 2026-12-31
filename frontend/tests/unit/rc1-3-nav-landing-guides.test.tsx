// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArticlesFilterClient } from '../../src/app/(public)/articles/ArticlesFilterClient';
import { FaqAccordionClient } from '../../src/app/(public)/faq/FaqAccordionClient';
import { GuideAccordionClient } from '../../src/app/(public)/guide/GuideAccordionClient';
import { StorefrontFooter } from '../../src/components/layout/StorefrontFooter';
import { StorefrontNavbar } from '../../src/components/layout/StorefrontNavbar';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockPathname = '/';
const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush, replace: vi.fn(), refresh: vi.fn() }),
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

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  mockPathname = '/';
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

describe('Wave rc1-3 Storefront Navbar, Footer, Landing, Guides, FAQ & Health Articles', () => {
  it('renders Navbar with left search bar, dropdown labels, and hides Wishlist & Bell for visitors', async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/api/auth/session')) {
        return Promise.resolve(
          new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 }),
        );
      }
      if (url.includes('/api/public/nav-taxonomy')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              drugCategories: [{ slug: 'demam-nyeri', name: 'Demam & Nyeri' }],
              doctorSpecialties: [{ slug: 'dokter-umum', name: 'Dokter Umum' }],
              articleCategories: ['Pharmacy & BPOM'],
              articleTags: [{ code: 'FACT_CHECK', label: 'Fact & Check' }],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(React.createElement(StorefrontNavbar));
    });
    await act(async () => {
      await Promise.resolve();
    });

    const nav = container.querySelector('nav[aria-label="Primary navigation"]');
    expect(nav).not.toBeNull();
    expect(container.querySelector('input[type="search"]')).not.toBeNull();
    expect(container.querySelector('a[href="/account/wishlist"]')).toBeNull();
    expect(container.querySelector('[data-testid="navbar-notification-bell"]')).toBeNull();

    // Consolidated single mega-dropdown trigger holds all 4 sections
    const megaBtn = container.querySelector(
      '[data-testid="navbar-mega-menu-trigger"]',
    ) as HTMLButtonElement;
    expect(megaBtn).not.toBeNull();
    expect(megaBtn.textContent).toContain('Browse Menu');
    act(() => {
      megaBtn.click();
    });
    expect(megaBtn.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('Pharmacy Drugs');
    expect(container.textContent).toContain('Doctors');
    expect(container.textContent).toContain('Appointments');
    expect(container.textContent).toContain('Health Articles');
    expect(container.textContent).not.toContain('Health Guide');
    expect(container.textContent).toContain('All Pharmacy Drugs');
    expect(container.textContent).toContain('Demam & Nyeri');
    expect(container.querySelector('a[href="/appointments"]')).not.toBeNull();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(megaBtn.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows Wishlist and Bell icons in Navbar when authenticated', async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/api/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              authenticated: true,
              user: { id: 'u-1', fullName: 'Budi Santoso', role: 'CUSTOMER', doctorBadge: false },
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes('/api/cart')) {
        return Promise.resolve(new Response(JSON.stringify({ totalQuantity: 2 }), { status: 200 }));
      }
      if (url.includes('/api/notifications')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ totalUnreadCount: 3, countsByCategory: { Orders: 3 }, items: [] }),
            { status: 200 },
          ),
        );
      }
      if (url.includes('/api/public/nav-taxonomy')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              drugCategories: [],
              doctorSpecialties: [],
              articleCategories: [],
              articleTags: [],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(React.createElement(StorefrontNavbar));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(container.querySelector('a[href="/account/wishlist"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="navbar-notification-bell"]')).not.toBeNull();
  });

  it('cleans Footer copy: removes Paid transactions... in-app and (WIB) - IDR, uses User Guide', async () => {
    render(React.createElement(StorefrontFooter));
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Paid transactions.*in-app/i);
    expect(text).not.toMatch(/\(WIB\)\s*[·-]\s*IDR/i);
    expect(text).toContain('User Guide');
    expect(text).not.toContain('Usage Guide');
  });

  it('updates Landing page: Pharmacy Drugs heading, no Inspect button, clickable drug titles, no hover:underline, landing-page/*.webp', () => {
    const landingSrc = fs.readFileSync(
      path.resolve(FRONTEND_ROOT, 'src/app/(public)/(home)/page.tsx'),
      'utf8',
    );
    expect(landingSrc).not.toContain('Top-Rated OTC Pharmacy');
    expect(landingSrc).toMatch(/>\s*Pharmacy Drugs\s*</);
    expect(landingSrc).not.toMatch(/>\s*Inspect\s*</);
    expect(landingSrc).toContain('href={`/pharmacy/${product.slug}`}');
    expect(landingSrc).not.toContain('hover:underline');
    expect(landingSrc).toContain('PUBLIC_LANDING_BANNER_KEYS');
    expect(landingSrc).not.toContain('Usage Guide');
    expect(landingSrc).not.toContain('localhost:9000');
  });

  it('has zero remaining "Usage Guide" occurrences anywhere in frontend/src', () => {
    const matches: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          if (/usage guide/i.test(content)) matches.push(full);
        }
      }
    };
    walk(path.resolve(FRONTEND_ROOT, 'src'));
    expect(matches).toEqual([]);
  });

  it('removes FAQ topic tabs and renames link to "Read user guide"', async () => {
    const faqPageSrc = fs.readFileSync(
      path.resolve(FRONTEND_ROOT, 'src/app/(public)/faq/page.tsx'),
      'utf8',
    );
    expect(faqPageSrc).toContain('Read user guide');
    expect(faqPageSrc).not.toMatch(/Read full Usage Guide/i);

    render(
      React.createElement(FaqAccordionClient, {
        topics: ['Pharmacy & BPOM', 'Live Chat'],
        initialItems: [
          {
            id: 'f-1',
            slug: 'faq-bpom',
            topic: 'Pharmacy & BPOM',
            question: 'How does verification work?',
            answer: 'With 15-character BPOM NIE.',
          },
        ],
      }),
    );
    expect(container.querySelector('[aria-label="Filter FAQ by topic"]')).toBeNull();
    expect(container.textContent).toContain('How does verification work?');
  });

  it('renders User Guide with accessible accordions and zero filter/direct-link pill tabs', async () => {
    const guidePageSrc = fs.readFileSync(
      path.resolve(FRONTEND_ROOT, 'src/app/(public)/guide/page.tsx'),
      'utf8',
    );
    expect(guidePageSrc).toContain('User Guide');
    expect(guidePageSrc).not.toContain('GUIDE_SECTIONS.map((section) => (\n            <a');
    expect(guidePageSrc).toContain('GuideAccordionClient');

    render(React.createElement(GuideAccordionClient));
    const triggers = Array.from(container.querySelectorAll('button[aria-expanded]'));
    expect(triggers.length).toBeGreaterThanOrEqual(6);
    expect(triggers[0]?.getAttribute('aria-expanded')).toBe('true');
    expect(triggers[1]?.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      (triggers[1] as HTMLButtonElement).click();
    });
    expect(triggers[1]?.getAttribute('aria-expanded')).toBe('true');
    expect(triggers[1]?.getAttribute('aria-controls')).toBeTruthy();
  });

  it('stages Health Articles multi-checkbox filters until Apply is clicked and supports writer search', async () => {
    const fetchMock = vi.fn((_url: string | URL | Request) =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            items: [],
            categories: ['Pharmacy & BPOM'],
            drugCategories: [{ id: 'c1', slug: 'demam-nyeri', name: 'Demam & Nyeri' }],
            tags: [{ code: 'FACT_CHECK', label: 'Fact & Check' }],
            writers: [
              { id: '11111111-1111-4111-8111-111111111111', fullName: 'Nadia Kusuma' },
              { id: '22222222-2222-4222-8222-222222222222', fullName: 'Dimas Hidayat' },
            ],
            pagination: { page: 1, pageSize: 12, total: 0, totalPages: 1 },
          }),
          { status: 200 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      React.createElement(ArticlesFilterClient, {
        initialData: {
          items: [
            {
              id: 'a1',
              slug: 'sample-article',
              title: 'Sample BPOM Article',
              category: 'Pharmacy & BPOM',
              excerpt: 'Sample excerpt.',
              publishedAt: '2026-12-01T00:00:00.000Z',
              readingTimeMinutes: 3,
              authorName: 'Nadia Kusuma',
              drugCategories: [{ slug: 'demam-nyeri', name: 'Demam & Nyeri', tag: 'FACT_CHECK' }],
            },
          ],
          categories: ['Pharmacy & BPOM'],
          drugCategories: [{ id: 'c1', slug: 'demam-nyeri', name: 'Demam & Nyeri' }],
          tags: [{ code: 'FACT_CHECK', label: 'Fact & Check' }],
          writers: [
            { id: '11111111-1111-4111-8111-111111111111', fullName: 'Nadia Kusuma' },
            { id: '22222222-2222-4222-8222-222222222222', fullName: 'Dimas Hidayat' },
          ],
          pagination: { page: 1, pageSize: 12, total: 1, totalPages: 1 },
        },
      }),
    );

    const filterBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Filters'),
    ) as HTMLButtonElement;
    expect(filterBtn).toBeDefined();
    act(() => {
      filterBtn.click();
    });

    // Check a drug category and tag — fetch MUST NOT fire yet
    const checkboxes = Array.from(
      container.querySelectorAll('input[type="checkbox"]'),
    ) as HTMLInputElement[];
    expect(checkboxes.length).toBeGreaterThanOrEqual(4);
    act(() => {
      checkboxes[0]!.click();
      checkboxes[1]!.click();
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // Writer search input exists inside filter panel
    const writerSearch = container.querySelector(
      'input[placeholder="Search writers..."]',
    ) as HTMLInputElement;
    expect(writerSearch).not.toBeNull();
    act(() => {
      setInputValue(writerSearch, 'Nadia');
    });
    expect(container.textContent).toContain('Nadia Kusuma');
    expect(container.textContent).not.toContain('Dimas Hidayat');

    // Clicking Apply fires the fetch with staged params
    const applyBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply',
    ) as HTMLButtonElement;
    expect(applyBtn).toBeDefined();
    await act(async () => {
      applyBtn.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock.mock.calls[0]?.[0] ?? '');
    expect(calledUrl).toContain('drugCategory=demam-nyeri');
    expect(calledUrl).toContain('tag=FACT_CHECK');
  });
});
