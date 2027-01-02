// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsultSpecialistSection } from '../../src/app/(public)/pharmacy/[slug]/ConsultSpecialistSection';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement('a', { href, ...rest }, children),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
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

describe('Wave rc3-4 — Storefront Anti-Doctor-Interaction UI', () => {
  it('[ITEM-23] ConsultSpecialistSection disables Consult CTAs when viewerIsDoctor is true', () => {
    act(() => {
      root.render(
        React.createElement(ConsultSpecialistSection, {
          productId: 'prod-1',
          productSlug: 'paracetamol-500mg',
          productName: 'Paracetamol 500mg',
          isObatKeras: false,
          viewerIsDoctor: true,
          initialDoctors: [
            {
              doctorId: 'doc-1',
              fullName: 'dr. Andi Pratama',
              specialty: { slug: 'dokter-umum', name: 'Dokter Umum' },
              generalChatFeeIdr: '50000',
              obatKerasChatFeeIdr: '35000',
              availabilityStatus: 'ONLINE',
              onlineBadgeVisible: true,
              activeChatCount: 1,
              maxActiveChats: 5,
            },
          ],
          initialPagination: { page: 1, pageSize: 4, total: 1, totalItems: 1, totalPages: 1 },
        }),
      );
    });

    const disabledBtn = container.querySelector(
      '[data-testid="drug-consult-disabled-doc-1"]',
    ) as HTMLButtonElement | null;
    expect(disabledBtn).not.toBeNull();
    expect(disabledBtn?.disabled).toBe(true);
    expect(disabledBtn?.textContent).toContain('Unavailable for doctor accounts');
  });
});
