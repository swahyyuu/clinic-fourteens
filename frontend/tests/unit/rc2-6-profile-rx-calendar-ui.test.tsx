// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountAppointmentsPage from '../../src/app/(storefront)/account/appointments/page';
import PrescriptionsWalletPage from '../../src/app/(storefront)/account/prescriptions/page';
import AccountProfilePage from '../../src/app/(storefront)/account/profile/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/account/profile',
  useSearchParams: () => new URLSearchParams(),
}));

let container: HTMLDivElement;
let root: Root;

function render(el: React.ReactElement) {
  act(() => {
    root.render(el);
  });
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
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

describe('Wave rc2-6 Account UI', () => {
  it('Profile renders security cards with inputMode="numeric", live password checklist, and double-confirmation modal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            profile: {
              id: 'u-1',
              fullName: 'Budi Santoso',
              email: 'budi@clinicfourteens.local',
              phone: '081234567890',
              dob: '1992-01-10',
              role: 'CUSTOMER',
              avatarUrl: null,
              hasPin: false,
              pinLockedUntil: null,
              doctorBadge: false,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    render(<AccountProfilePage />);
    await flush();

    // Phone field uses text + inputMode="numeric" (never type="number")
    const phoneInput = container.querySelector<HTMLInputElement>('#new-phone-input');
    expect(phoneInput).toBeTruthy();
    expect(phoneInput?.getAttribute('type')).toBe('text');
    expect(phoneInput?.getAttribute('inputmode')).toBe('numeric');

    // Live password checklist updates dynamically
    const checklist = container.querySelector('[data-testid="profile-password-checklist"]');
    expect(checklist?.textContent).toContain('Not entered');
    const newPw = container.querySelector<HTMLInputElement>('#pw-new-password')!;
    act(() => {
      setInputValue(newPw, 'StrongPass!2027');
    });
    expect(checklist?.textContent).toContain('Strong');

    // Submitting email change opens double-confirmation modal first
    act(() => {
      setInputValue(container.querySelector('#email-current-password')!, 'OldPassword!2026');
      setInputValue(container.querySelector('#new-email-input')!, 'new.budi@example.com');
    });
    const reqBtn = container.querySelector<HTMLButtonElement>('[data-testid="request-email-otp-btn"]')!;
    act(() => {
      reqBtn.click();
    });
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Confirm Email Change Request');
    expect(dialog?.textContent).toContain('new.budi@example.com');
  });

  it('Prescriptions renders View PDF (new tab) and Download PDF links', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                id: 'rx-100',
                pickupRefId: 'RX-ABCDEF12',
                status: 'ISSUED_SIGNED',
                hasObatKeras: true,
                clinicalNotes: null,
                issuedAt: '2026-12-20T02:00:00Z',
                issuedAtWib: '2026-12-20 09:00 WIB',
                expiresAt: '2026-12-27T02:00:00Z',
                expiresAtWib: '2026-12-27 09:00 WIB',
                signingKeyId: 'rx-v1',
                signatureVerified: true,
                kycVerified: false,
                kycVerifiedAt: null,
                kycRequired: true,
                redeemedAt: null,
                canOrderOnline: false,
                canActivatePickup: true,
                doctor: {
                  id: 'doc-1',
                  fullName: 'Dr. Andi Pratama',
                  specialty: 'Internal Medicine',
                  strNumber: '3111001122334455',
                  strValidityLabel: 'Valid Seumur Hidup',
                  sipNumber: 'SIP-001',
                  sipExpiryDate: '2028-12-31',
                },
                items: [
                  {
                    id: 'i-1',
                    productId: 'p-1',
                    slug: 'amoxicillin',
                    name: 'Amoxicillin 500mg',
                    priceIdr: '25000',
                    bpomNie: 'DKL2514000110A1',
                    classification: { code: 'OBAT_KERAS', label: 'Obat Keras' },
                    prescribedQty: 1,
                    dosageInstructions: '3x1 daily',
                    availableStock: 10,
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    render(<PrescriptionsWalletPage />);
    await flush();

    const viewLink = container.querySelector<HTMLAnchorElement>('[data-testid="rx-view-pdf-rx-100"]');
    const dlLink = container.querySelector<HTMLAnchorElement>('[data-testid="rx-download-pdf-rx-100"]');
    expect(viewLink?.getAttribute('href')).toBe('/api/account/prescriptions/rx-100/pdf');
    expect(viewLink?.getAttribute('target')).toBe('_blank');
    expect(viewLink?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(dlLink?.getAttribute('href')).toBe('/api/account/prescriptions/rx-100/pdf?download=1');
  });

  it('Appointments toggles List|Calendar, renders WIB month grid + agenda, and hides export links on cancelled rows', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            specialties: [{ id: 's-1', slug: 'internal-medicine', name: 'Internal Medicine' }],
            items: [
              {
                id: 'apt-active',
                appointmentRef: 'APT-ACTIVE-001',
                patientId: 'u-1',
                patientName: 'Budi',
                doctorId: 'doc-1',
                doctorName: 'Dr. Clara Wijaya',
                specialtyName: 'Internal Medicine',
                slotStartAt: '2026-12-20T02:00:00Z',
                slotEndAt: '2026-12-20T02:30:00Z',
                slotDateWib: '2026-12-20',
                slotTimeWib: '09:00',
                slotLabelWib: '2026-12-20 09:00-09:30 WIB',
                visitReason: 'Routine check',
                feeIdr: '150000',
                originalFeeIdr: '150000',
                discountPercent: 0,
                finalFeeIdr: '150000',
                discountSource: 'NONE',
                status: 'CONFIRMED_PAID',
                declineNote: null,
                confirmedAt: '2026-12-18T02:00:00Z',
                paymentExpiresAt: null,
                paidAt: '2026-12-18T03:00:00Z',
                canPay: false,
                canCancelUnpaid: false,
                createdAt: '2026-12-17T02:00:00Z',
                updatedAt: '2026-12-18T03:00:00Z',
              },
              {
                id: 'apt-cancelled',
                appointmentRef: 'APT-CANCEL-002',
                patientId: 'u-1',
                patientName: 'Budi',
                doctorId: 'doc-1',
                doctorName: 'Dr. Clara Wijaya',
                specialtyName: 'Internal Medicine',
                slotStartAt: '2026-12-21T02:00:00Z',
                slotEndAt: '2026-12-21T02:30:00Z',
                slotDateWib: '2026-12-21',
                slotTimeWib: '09:00',
                slotLabelWib: '2026-12-21 09:00-09:30 WIB',
                visitReason: 'Cancelled visit',
                feeIdr: '150000',
                originalFeeIdr: '150000',
                discountPercent: 0,
                finalFeeIdr: '150000',
                discountSource: 'NONE',
                status: 'CANCELLED_UNPAID',
                declineNote: null,
                confirmedAt: null,
                paymentExpiresAt: null,
                paidAt: null,
                canPay: false,
                canCancelUnpaid: false,
                createdAt: '2026-12-17T02:00:00Z',
                updatedAt: '2026-12-18T03:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    render(<AccountAppointmentsPage />);
    await flush();

    // List mode shows export links only for active appointment (1 Google Calendar + 1 .ics)
    const gcalLinks = container.querySelectorAll('a[href^="https://calendar.google.com/"]');
    const icsLinks = container.querySelectorAll('a[href$="/calendar.ics"]');
    expect(gcalLinks.length).toBe(1);
    expect(icsLinks.length).toBe(1);
    expect(icsLinks[0]?.getAttribute('href')).toBe('/api/account/appointments/apt-active/calendar.ics');

    // Switch to Calendar view via CompactFilterPanel -> Apply (Wave rc3-3 Item #15)
    const filterToggle = container.querySelector<HTMLButtonElement>('[data-testid="filter-toggle-btn"]')!;
    act(() => {
      filterToggle.click();
    });
    await flush();
    const calRadio = container.querySelector<HTMLInputElement>('[data-testid="appt-filter-view-calendar"]')!;
    act(() => {
      calRadio.click();
    });
    await flush();
    const applyBtn = container.querySelector<HTMLButtonElement>('[data-testid="filter-apply-btn"]')!;
    act(() => {
      applyBtn.click();
    });
    await flush();

    expect(container.querySelector('[data-testid="appointments-wib-calendar"]')).toBeTruthy();
    expect(container.textContent).toContain('WIB (GMT+7)');
    expect(container.querySelector('[data-testid="calendar-day-agenda"]')?.textContent).toContain(
      'APT-ACTIVE-001',
    );

    // Click cancelled date (2026-12-21): agenda shows APT-CANCEL-002 with zero export links
    const day21 = container.querySelector<HTMLButtonElement>('[data-testid="calendar-day-2026-12-21"]')!;
    act(() => {
      day21.click();
    });
    await flush();
    const agenda = container.querySelector('[data-testid="calendar-day-agenda"]')!;
    expect(agenda.textContent).toContain('APT-CANCEL-002');
    expect(agenda.querySelectorAll('a[href^="https://calendar.google.com/"]').length).toBe(0);
    expect(agenda.querySelectorAll('a[href$="/calendar.ics"]').length).toBe(0);
  });
});
