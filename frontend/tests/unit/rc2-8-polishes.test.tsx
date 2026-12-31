// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const redirectMock = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const headersMap = new Map<string, string>();
const fetchServerPublicJsonMock = vi.fn();
const getServerCookieHeaderMock = vi.fn();
const fetchServerSessionUserMock = vi.fn();

vi.mock('next/navigation', () => ({
  redirect: (url: string) => redirectMock(url),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/doctors',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next/headers', () => ({
  headers: async () => ({
    get: (name: string) => headersMap.get(name.toLowerCase()) ?? null,
  }),
  cookies: async () => ({
    getAll: () => [],
  }),
}));

vi.mock('@/lib/public-api', () => ({
  fetchServerPublicJson: (...args: unknown[]) => fetchServerPublicJsonMock(...args),
}));

vi.mock('@/lib/server-auth', () => ({
  getServerCookieHeader: (...args: unknown[]) => getServerCookieHeaderMock(...args),
  fetchServerSessionUser: (...args: unknown[]) => fetchServerSessionUserMock(...args),
}));

import DoctorsDirectoryPage from '../../src/app/(public)/doctors/(list)/page';
import AccountLayout from '../../src/app/(storefront)/account/layout';
import type { DoctorsListResponse } from '../../src/lib/public-api';

const SAMPLE_DOCTORS: DoctorsListResponse = {
  items: [
    {
      id: 'doc-anak-1',
      fullName: 'dr. Maya Sari, Sp.A',
      bio: 'Pediatrician',
      specialization: { slug: 'anak', name: 'Anak' },
      generalChatFeeIdr: '50000',
      obatKerasChatFeeIdr: '35000',
      appointmentFeeIdr: '120000',
      availabilityStatus: null,
      onlineBadgeVisible: false,
      activeChatCount: null,
      maxActiveChats: 5,
      inBreakWindow: false,
      isRegularHours: true,
      regularHoursWib: '09:00-16:00 WIB',
      strVerified: true,
      sipVerified: true,
    },
  ],
  specialties: [
    { slug: 'anak', name: 'Anak' },
    { slug: 'penyakit-dalam', name: 'Penyakit Dalam' },
  ],
  pagination: { page: 1, pageSize: 12, total: 1, totalPages: 1 },
  viewerAuthenticated: false,
  generatedAtWib: '2026-12-31 10:00 WIB',
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  headersMap.clear();
  redirectMock.mockClear();
  fetchServerPublicJsonMock.mockReset();
  getServerCookieHeaderMock.mockReset().mockResolvedValue('');
  fetchServerSessionUserMock.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

describe('Wave rc2-8 carry-forward polishes', () => {
  it('DoctorsDirectoryPage forwards SSR searchParams and hydrates active tab, chip, and query without onlineNow leak for visitors', async () => {
    fetchServerPublicJsonMock.mockResolvedValue({ ok: true, data: SAMPLE_DOCTORS });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const jsx = await DoctorsDirectoryPage({
      searchParams: Promise.resolve({
        specialty: 'anak',
        q: 'Maya',
        hasDiscount: 'true',
        onlineNow: 'true',
        consultationTypes: 'APPOINTMENT',
        minFeeIdr: '10000',
        maxFeeIdr: '200000',
      }),
    });

    expect(fetchServerPublicJsonMock).toHaveBeenCalledTimes(1);
    const calledPath = String(fetchServerPublicJsonMock.mock.calls[0]?.[0] ?? '');
    expect(calledPath).toContain('specialty=anak');
    expect(calledPath).toContain('q=Maya');
    expect(calledPath).toContain('hasDiscount=true');
    expect(calledPath).toContain('consultationTypes=APPOINTMENT');
    expect(calledPath).toContain('minFeeIdr=10000');
    expect(calledPath).toContain('maxFeeIdr=200000');
    expect(calledPath).not.toContain('onlineNow');

    act(() => {
      root.render(jsx);
    });

    const anakTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Anak' && b.getAttribute('aria-pressed') !== null,
    );
    expect(anakTab?.getAttribute('aria-pressed')).toBe('true');

    const searchInput = container.querySelector('#doctor-search') as HTMLInputElement | null;
    expect(searchInput?.value).toBe('Maya');

    expect(container.querySelector('[aria-label="Active filters"]')?.textContent).toContain('Anak');
    expect(container.querySelector('[aria-label="Active filters"]')?.textContent).toContain('Has Discount');
    expect(container.querySelector('[aria-label="Active filters"]')?.textContent).not.toContain('Online Now');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('AccountLayout preserves requested /account/* sub-route and query string in /login?next=', async () => {
    headersMap.set('x-cf-next-path', '/account/orders?status=PAID_PROCESSING');

    await expect(
      AccountLayout({ children: React.createElement('div', null, 'child') }),
    ).rejects.toThrow('NEXT_REDIRECT:/login?next=%2Faccount%2Forders%3Fstatus%3DPAID_PROCESSING');
  });

  it('AccountLayout rejects unsafe open-redirect values in x-cf-next-path', async () => {
    headersMap.set('x-cf-next-path', '//evil.example/steal');

    await expect(
      AccountLayout({ children: React.createElement('div', null, 'child') }),
    ).rejects.toThrow('NEXT_REDIRECT:/login?next=%2Faccount%2Fprofile');
  });
});
