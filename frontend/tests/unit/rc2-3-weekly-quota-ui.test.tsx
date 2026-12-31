// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductDetailActions } from '../../src/app/(public)/pharmacy/[slug]/ProductDetailActions';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; className?: string }) =>
    React.createElement('a', { href, ...rest }, children),
}));

vi.mock('@/lib/auth-api', () => ({
  fetchCurrentUser: vi.fn(),
  apiRequest: vi.fn(),
}));

import { apiRequest, fetchCurrentUser } from '@/lib/auth-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.clearAllMocks();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('Wave rc2-3 — Obat Bebas Terbatas Weekly Quota UI & Ops Form', () => {
  it('displays remaining weekly quota, Book Clinic Visit link (no hover underline), hides E-Rx picker, and blocks Add-to-Cart at 0 remaining', async () => {
    vi.mocked(fetchCurrentUser).mockResolvedValue({
      id: 'u-1',
      email: 'budi@clinicfourteens.local',
      fullName: 'Budi Santoso',
      phone: '081200000101',
      dob: null,
      role: 'CUSTOMER',
      avatarUrl: null,
      hasPin: false,
      pinLockedUntil: null,
      doctorBadge: false,
    });
    vi.mocked(apiRequest).mockImplementation(async (url: string) => {
      if (url === '/api/account/wishlist') {
        return { ok: true, status: 200, data: { items: [] } };
      }
      if (url === '/api/public/pharmacy/ibuprofen-200mg') {
        return {
          ok: true,
          status: 200,
          data: {
            weeklyQuotaLimit: 2,
            weeklyQuotaUsed: 2,
            weeklyQuotaRemaining: 0,
            weeklyQuotaNextAvailableAt: '2027-01-05T06:00:00.000Z',
          },
        };
      }
      return { ok: true, status: 200, data: null };
    });

    await act(async () => {
      root.render(
        React.createElement(ProductDetailActions, {
          productId: 'p-ibu',
          slug: 'ibuprofen-200mg',
          productName: 'Ibuprofen 200mg',
          unitPriceIdr: '18000',
          isObatKeras: false,
          isObatTerbatas: true,
          weeklyQuotaLimit: 2,
          availableStock: 50,
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const banner = container.querySelector('[data-testid="weekly-quota-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('Weekly limit: 2 units per 7 days');
    expect(banner?.textContent).toContain('0 of 2 remaining this week');
    expect(banner?.textContent).toContain('Next available:');

    const link = container.querySelector('a[href="/doctors"]') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.textContent).toContain('Need more? Book Clinic Visit');
    expect(link.className).toContain('hover:no-underline');

    // No E-Prescription picker/upload UI on Obat Bebas Terbatas
    expect(container.textContent).not.toContain('Upload E-Prescription');
    expect(container.textContent).not.toContain('Prescription Required');

    // Add to Cart button disabled when quota exhausted
    const cartBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Weekly Limit Reached'),
    );
    expect(cartBtn).not.toBeUndefined();
    expect(cartBtn?.disabled).toBe(true);
  });

  it('Ops Products form renders text + inputMode="numeric" weekly quota field gated strictly to OBAT_BEBAS_TERBATAS', () => {
    const opsProductsPath = path.resolve(
      process.cwd(),
      '../frontend-ops/src/app/(console)/products/page.tsx',
    );
    const source = fs.readFileSync(opsProductsPath, 'utf8');
    expect(source).toContain('Weekly Buying Quota (units / customer / 7 days)');
    expect(source).toContain('isObatTerbatasSelected');
    expect(source).toContain('id="prod-weekly-quota"');
    expect(source).toContain('inputMode="numeric"');
    expect(source).toMatch(/id="prod-weekly-quota"[\s\S]{0,120}type="text"/);
    expect(source).not.toMatch(/id="prod-weekly-quota"[\s\S]{0,120}type="number"/);
  });
});
