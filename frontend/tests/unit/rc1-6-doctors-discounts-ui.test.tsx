// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoctorDirectoryClient } from '../../src/app/(public)/doctors/DoctorDirectoryClient';
import { DoctorStatusBadge } from '../../src/components/ui/DoctorStatusBadge';
import { WibFeeTooltip } from '../../src/components/ui/WibFeeTooltip';
import { FeeDiscountDisplay } from '../../src/components/ui/FeeDiscountDisplay';
import { DoctorAvatar3D } from '../../src/components/ui/DoctorAvatar3D';
import type { DoctorsListResponse } from '../../src/lib/public-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/doctors',
  useSearchParams: () => new URLSearchParams(),
}));

let container: HTMLDivElement;
let root: Root;

function render(el: React.ReactElement) {
  act(() => {
    root.render(el);
  });
}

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

const SAMPLE_DOCTORS: DoctorsListResponse = {
  viewerAuthenticated: false,
  generatedAtWib: '2026-12-30 15:00 WIB',
  specialties: [
    { slug: 'dokter-umum', name: 'Dokter Umum' },
    { slug: 'anak', name: 'Anak' },
  ],
  pagination: { page: 1, pageSize: 12, total: 1, totalPages: 1 },
  items: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      fullName: 'dr. Andi Pratama',
      bio: 'General practitioner with clinic focus.',
      specialization: { slug: 'dokter-umum', name: 'Dokter Umum' },
      generalChatFeeIdr: '120000',
      obatKerasChatFeeIdr: '75000',
      appointmentFeeIdr: '150000',
      pricing: {
        liveConsultation: {
          originalFeeIdr: '120000',
          discountPercent: 25,
          finalFeeIdr: '90000',
          discountSource: 'DOCTOR_OVERRIDE',
        },
        obatKerasConsultation: {
          originalFeeIdr: '75000',
          discountPercent: 0,
          finalFeeIdr: '75000',
          discountSource: 'NONE',
        },
        appointment: {
          originalFeeIdr: '150000',
          discountPercent: 10,
          finalFeeIdr: '135000',
          discountSource: 'SPECIALTY_DEFAULT',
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
      isFollowingOnline: false,
    },
  ],
};

describe('Wave rc1-6 Doctor Lists & UI components', () => {
  it('hides online indicator, Notify, and Online Now filter for unauthenticated visitors and removes lembur/load copy', () => {
    render(<DoctorDirectoryClient initialData={SAMPLE_DOCTORS} />);

    const text = container.textContent ?? '';
    expect(text).not.toMatch(/lembur/i);
    expect(text).not.toMatch(/active chat load/i);
    expect(text).not.toMatch(/updated.*wib/i);
    expect(text).not.toContain('Notify');
    expect(text).toContain('Live Consultation (15 min)');
    expect(text).toContain('-25%');
    expect(text).toContain('Rp 90.000');
    expect(container.querySelector('[data-doctor-status]')).toBeNull();
    expect(container.querySelector('[data-testid="doctor-avatar-3d"]')).not.toBeNull();

    // Open Filters panel -> Online Now MUST NOT render for visitors
    const filtersBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Filters'),
    );
    expect(filtersBtn).toBeTruthy();
    act(() => {
      filtersBtn?.click();
    });

    const panel = container.querySelector('[data-testid="doctor-filters-panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Consultation Type');
    expect(panel?.textContent).toContain('Has Discount');
    expect(panel?.textContent).not.toContain('Online Now');
    expect(panel?.textContent).toContain('Apply');

    // Fee inputs must be text + inputMode="numeric", never type="number"
    const minFeeInput = container.querySelector('#doctor-min-fee') as HTMLInputElement | null;
    expect(minFeeInput?.type).toBe('text');
    expect(minFeeInput?.getAttribute('inputmode')).toBe('numeric');
  });

  it('stages filter changes behind Apply and shows Online Now for authenticated users when visible', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => SAMPLE_DOCTORS,
    } as Response);

    const authData: DoctorsListResponse = {
      ...SAMPLE_DOCTORS,
      viewerAuthenticated: true,
      items: [
        {
          ...SAMPLE_DOCTORS.items[0]!,
          availabilityStatus: 'LEMBUR',
          onlineBadgeVisible: true,
          notifyEnabled: true,
          activeChatCount: 2,
        },
      ],
    };

    render(<DoctorDirectoryClient initialData={authData} />);

    // LEMBUR renders cleanly as "Online" (never "lembur")
    const badge = container.querySelector('[data-doctor-status]');
    expect(badge?.textContent).toBe('Online');
    expect(container.textContent).toContain('Active chats');
    expect(container.textContent).toContain('2/5');
    expect(container.textContent).toContain('Notify');

    const filtersBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Filters'),
    );
    act(() => {
      filtersBtn?.click();
    });

    const panel = container.querySelector('[data-testid="doctor-filters-panel"]')!;
    expect(panel.textContent).toContain('Online Now');

    const hasDiscountCheckbox = Array.from(panel.querySelectorAll('label'))
      .find((l) => l.textContent?.includes('Has Discount'))
      ?.querySelector('input');
    expect(hasDiscountCheckbox).toBeTruthy();

    act(() => {
      hasDiscountCheckbox?.click();
    });
    // Must NOT trigger fetch before clicking Apply
    expect(fetchSpy).not.toHaveBeenCalled();

    const applyBtn = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply',
    );
    await act(async () => {
      applyBtn?.click();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('hasDiscount=true');
  });

  it('DoctorStatusBadge renders null when hidden and clean Online for LEMBUR', () => {
    render(<DoctorStatusBadge status={null} />);
    expect(container.innerHTML).toBe('');

    render(<DoctorStatusBadge status="LEMBUR" activeChatCount={1} />);
    expect(container.textContent).toBe('Online');
    expect(container.textContent).not.toMatch(/lembur/i);
  });

  it('WibFeeTooltip opens on click/focus and explains WIB & GMT+7', () => {
    render(<WibFeeTooltip />);
    const btn = container.querySelector('button')!;
    act(() => {
      btn.click();
    });
    const tip = container.querySelector('[role="tooltip"]');
    expect(tip).not.toBeNull();
    expect(tip?.textContent).toContain('WIB');
    expect(tip?.textContent).toContain('GMT+7');
  });

  it('FeeDiscountDisplay and DoctorAvatar3D render discount badge, strikethrough, and initials', () => {
    render(
      <div>
        <DoctorAvatar3D name="dr. Budi Santoso" specialtySlug="anak" />
        <FeeDiscountDisplay
          quote={{
            originalFeeIdr: '100000',
            discountPercent: 20,
            finalFeeIdr: '80000',
            discountSource: 'SPECIALTY_DEFAULT',
          }}
          fallbackFeeIdr="100000"
        />
      </div>,
    );
    expect(container.textContent).toContain('BS');
    expect(container.textContent).toContain('-20%');
    expect(container.textContent).toContain('Rp 100.000');
    expect(container.textContent).toContain('Rp 80.000');
  });
});
