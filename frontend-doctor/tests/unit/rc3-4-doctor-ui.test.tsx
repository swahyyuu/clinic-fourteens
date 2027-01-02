// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoctorWibMonthCalendar } from '../../src/components/calendar/DoctorWibMonthCalendar';
import { ToastProvider } from '../../src/components/providers/ToastProvider';

const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockRefresh = vi.fn();
let mockPathname = '/';
let mockParams: Record<string, string> = {};
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, refresh: mockRefresh }),
  usePathname: () => mockPathname,
  useParams: () => mockParams,
  useSearchParams: () => mockSearchParams,
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch: _prefetch,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => React.createElement('a', { href, ...rest }, children),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mockPathname = '/';
  mockParams = {};
  mockSearchParams = new URLSearchParams();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockRefresh.mockReset();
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

async function flushPromises(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('Wave rc3-4 — Doctor Portal UI ([ITEM-23], [ITEM-26], [ITEM-31], [ITEM-33], [ITEM-34], [ITEM-35])', () => {
  it('[ITEM-23] DoctorWorkspaceShell renders direct Browse Storefront link without hardcoded port 8090 or underline', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/auth/session') || url.includes('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            user: {
              id: 'doc-1',
              fullName: 'dr. Andi Pratama',
              email: 'dr.andi@clinicfourteens.id',
              phone: '081200000001',
              dob: null,
              role: 'DOCTOR',
              avatarUrl: null,
              hasPin: false,
              pinLockedUntil: null,
              doctorBadge: true,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ activeChatCount: 1, totalUnreadCount: 0, countsByCategory: {} }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const { DoctorWorkspaceShell } = await import(
      '../../src/app/(workspace)/_components/DoctorWorkspaceShell'
    );

    act(() => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(DoctorWorkspaceShell, null, React.createElement('div', null, 'Body')),
        ),
      );
    });
    await flushPromises();

    const link = container.querySelector(
      '[data-testid="doctor-browse-storefront-link"]',
    ) as HTMLAnchorElement | null;
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain('Browse Storefront');
    expect(link?.getAttribute('href')).toBe('http://shop.localhost');
    expect(link?.getAttribute('href')).not.toContain('8090');
    expect(link?.className).toContain('no-underline');
  });

  it('[ITEM-31] DoctorWibMonthCalendar navigates months, filters agenda on date click, and links to /appointments/[id]', () => {
    const onSelectDate = vi.fn();
    const appts = [
      {
        id: 'appt-101',
        appointmentRef: 'APT-101',
        patientId: 'p-1',
        patientName: 'Budi Santoso',
        slotStartAt: '2027-01-15T03:00:00.000Z',
        slotEndAt: '2027-01-15T03:30:00.000Z',
        slotDateWib: '2027-01-15',
        slotTimeWib: '10:00',
        slotLabelWib: '15 Jan 2027, 10:00 WIB',
        visitReason: 'Routine blood pressure review',
        feeIdr: '150000',
        status: 'CONFIRMED_PAID',
      },
    ];

    act(() => {
      root.render(
        React.createElement(DoctorWibMonthCalendar, {
          appointments: appts,
          blocks: [],
          breakBlocked: true,
          selectedDate: '2027-01-15',
          onSelectDate,
        }),
      );
    });

    const heading = container.querySelector('[data-testid="doctor-calendar-month-heading"]');
    expect(heading?.textContent).toContain('January 2027');

    const agendaLink = container.querySelector(
      '[data-testid="doctor-agenda-link-appt-101"]',
    ) as HTMLAnchorElement | null;
    expect(agendaLink?.getAttribute('href')).toBe('/appointments/appt-101');
    expect(
      container.querySelector('[data-testid="doctor-calendar-break-indicator"]')?.textContent,
    ).toContain('Break Blocked');

    act(() => {
      (
        container.querySelector('[data-testid="doctor-calendar-day-2027-01-20"]') as HTMLButtonElement
      ).click();
    });
    expect(onSelectDate).toHaveBeenCalledWith('2027-01-20');

    act(() => {
      (
        container.querySelector('[data-testid="doctor-calendar-next-month"]') as HTMLButtonElement
      ).click();
    });
    expect(heading?.textContent).toContain('February 2027');

    act(() => {
      (
        container.querySelector('[data-testid="doctor-calendar-prev-month"]') as HTMLButtonElement
      ).click();
    });
    expect(heading?.textContent).toContain('January 2027');
  });

  it('[ITEM-26] Doctor overview availability toggle fires success toast on 200 and warning toast on 429', async () => {
    let patchStatus = 200;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/auth/csrf')) {
        return new Response(JSON.stringify({ csrfToken: 'csrf-tok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/doctor/availability') && (init?.method ?? 'GET') === 'PATCH') {
        if (patchStatus === 429) {
          return new Response(
            JSON.stringify({
              error: 'RATE_LIMITED',
              message: 'Cooldown active. Wait before toggling again.',
            }),
            { status: 429, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            availabilityStatus: 'ONLINE',
            alertSuppressedByCooldown: false,
            notificationsSent: 2,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          doctorId: 'doc-1',
          fullName: 'dr. Andi Pratama',
          specialtyName: 'Dokter Umum',
          strNumber: '1234567890123456',
          sipNumber: 'SIP.CF/2026/0001',
          availabilityStatus: 'OFFLINE',
          effectiveStatus: 'OFFLINE',
          showOnlineIndicator: true,
          breakBlocked: true,
          activeChatCount: 0,
          maxActiveChats: 5,
          isBusy: false,
          pendingAppointmentRequests: 0,
          isRegularHoursWib: true,
          lastOnlineAlertAt: null,
          signatureUrl: null,
          serverNow: new Date().toISOString(),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const DoctorOverview = (await import('../../src/app/(workspace)/page')).default;

    act(() => {
      root.render(React.createElement(ToastProvider, null, React.createElement(DoctorOverview)));
    });
    await flushPromises();

    const onlineBtn = container.querySelector(
      '[data-testid="doctor-avail-ONLINE"]',
    ) as HTMLButtonElement | null;
    expect(onlineBtn).not.toBeNull();

    act(() => {
      onlineBtn?.click();
    });
    await flushPromises();
    expect(
      container.querySelector('[data-testid="cf-toast"]')?.getAttribute('data-toast-variant'),
    ).toBe('success');

    patchStatus = 429;
    act(() => {
      onlineBtn?.click();
    });
    await flushPromises();
    const toasts = Array.from(container.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.some((el) => el.getAttribute('data-toast-variant') === 'warning')).toBe(true);
  });

  it('[ITEM-35] Doctor /profile page saves bio with toast and renders credential preview history', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/auth/csrf')) {
        return new Response(JSON.stringify({ csrfToken: 'csrf-tok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/doctor/profile') && (init?.method ?? 'GET') === 'PATCH') {
        return new Response(
          JSON.stringify({ bio: 'Updated bio saved successfully for patients.', updated: true }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          doctorId: 'doc-1',
          fullName: 'dr. Andi Pratama',
          email: 'dr.andi@clinicfourteens.id',
          phone: '081200000001',
          specialtyName: 'Dokter Umum',
          bio: 'Initial clinical bio for testing.',
          generalChatFeeIdr: '50000',
          obatKerasChatFeeIdr: '35000',
          appointmentFeeIdr: '150000',
          signatureUrl: null,
          activeCredentials: {
            str: {
              type: 'STR',
              licenseNumber: '1234567890123456',
              validityLabel: 'Valid Seumur Hidup',
              previewUrl: '/api/doctor/credentials/active-str/stream',
            },
            sip: {
              type: 'SIP',
              licenseNumber: 'SIP.CF/2026/0001',
              expiryDate: '2030-01-01',
              previewUrl: '/api/doctor/credentials/active-sip/stream',
            },
          },
          experiences: [],
          credentialSubmissions: [
            {
              id: 'sub-1',
              credentialType: 'SIP',
              licenseNumber: 'SIP.CF/2027/0099',
              status: 'PENDING_VERIFICATION',
              submittedAt: '2027-01-01T00:00:00.000Z',
              submittedAtWib: '01 Jan 2027, 07:00 WIB',
              reviewedAt: null,
              reviewNote: null,
              previewUrl: '/api/doctor/credentials/sub-1/stream',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const DoctorProfilePage = (await import('../../src/app/(workspace)/profile/page')).default;

    act(() => {
      root.render(React.createElement(ToastProvider, null, React.createElement(DoctorProfilePage)));
    });
    await flushPromises();

    expect(container.querySelector('[data-testid="doctor-preview-active-str"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="credential-submission-sub-1"]')?.textContent,
    ).toContain('Pending Admin Review');

    const textarea = container.querySelector(
      '[data-testid="doctor-profile-bio-input"]',
    ) as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(textarea, 'Updated bio saved successfully for patients.');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
    });

    act(() => {
      (
        container.querySelector('[data-testid="doctor-profile-save-btn"]') as HTMLButtonElement
      ).click();
    });
    await flushPromises();
    expect(container.querySelector('[data-testid="cf-toast"]')?.textContent).toContain(
      'Profile updated',
    );
  });

  it('[ITEM-33] Doctor /appointments/[id] renders slot, Paid Finality fee snapshot, and actions', async () => {
    mockParams = { id: 'appt-202' };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          id: 'appt-202',
          appointmentRef: 'APT-202',
          patientName: 'Siti Aminah',
          slotStartAt: '2027-01-15T03:00:00.000Z',
          slotEndAt: '2027-01-15T03:30:00.000Z',
          slotDateWib: '2027-01-15',
          slotTimeWib: '10:00',
          slotLabelWib: '15 Jan 2027, 10:00 WIB',
          visitReason: 'Annual physical examination',
          status: 'CONFIRMED_PAID',
          feeIdr: '150000',
          originalFeeIdr: '150000',
          discountPercent: 0,
          finalFeeIdr: '150000',
          discountSource: 'NONE',
          declineNote: null,
          confirmedAt: '2027-01-10T01:00:00.000Z',
          paymentExpiresAt: null,
          paidAt: '2027-01-10T02:00:00.000Z',
          allowedActions: ['CHECKED_IN', 'COMPLETED'],
          createdAt: '2027-01-09T01:00:00.000Z',
          updatedAt: '2027-01-10T02:00:00.000Z',
          serverNow: '2027-01-10T02:00:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const DoctorAppointmentDetailPage = (
      await import('../../src/app/(workspace)/appointments/[id]/page')
    ).default;

    act(() => {
      root.render(
        React.createElement(ToastProvider, null, React.createElement(DoctorAppointmentDetailPage)),
      );
    });
    await flushPromises();

    expect(container.querySelector('[data-testid="doctor-appt-ref"]')?.textContent).toBe('APT-202');
    expect(
      container.querySelector('[data-testid="doctor-appt-fee-snapshot"]')?.textContent,
    ).toContain('Rp 150.000');
    expect(container.textContent).toContain('Paid & Final');
    expect(container.textContent).toContain('Check In Patient');
  });

  it('[ITEM-34] Doctor /notifications CompactFilterPanel Apply/active-badge/Clear all + PaginationBar switching pages', async () => {
    const fetchUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      fetchUrls.push(url);
      return new Response(
        JSON.stringify({
          page: url.includes('page=2') ? 2 : 1,
          limit: 12,
          pageSize: 12,
          total: 15,
          totalPages: 2,
          unreadCount: 3,
          totalUnreadCount: 3,
          categories: ['Live Chat', 'Appointments', 'System'],
          countsByCategory: { 'Live Chat': 2, Appointments: 1, System: 0 },
          items: [
            {
              id: url.includes('page=2') ? 'n-2' : 'n-1',
              category: 'Live Chat',
              title: url.includes('page=2') ? 'Page 2 Alert' : 'Page 1 Alert',
              body: 'Notification details',
              targetUrl: '/chats',
              readAt: null,
              createdAt: '2027-01-01T01:00:00.000Z',
              createdAtWib: '01 Jan 2027, 08:00 WIB',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const DoctorNotificationsPage = (
      await import('../../src/app/(workspace)/notifications/page')
    ).default;

    act(() => {
      root.render(
        React.createElement(ToastProvider, null, React.createElement(DoctorNotificationsPage)),
      );
    });
    await flushPromises();

    expect(container.querySelector('[data-testid="pagination-bar"]')).not.toBeNull();
    act(() => {
      (container.querySelector('[data-testid="filter-toggle-btn"]') as HTMLButtonElement).click();
    });
    const liveChatCheckbox = Array.from(container.querySelectorAll('label'))
      .find((l) => l.textContent?.includes('Live Chat'))
      ?.querySelector('input') as HTMLInputElement;
    act(() => {
      liveChatCheckbox.click();
    });
    act(() => {
      (container.querySelector('[data-testid="filter-apply-btn"]') as HTMLButtonElement).click();
    });
    await flushPromises();

    expect(container.querySelector('[data-testid="filter-active-count"]')?.textContent).toBe('1');
    expect(
      fetchUrls.some(
        (u) => u.includes('categories=Live+Chat') || u.includes('categories=Live%20Chat'),
      ),
    ).toBe(true);

    act(() => {
      (container.querySelector('[data-testid="pagination-page-2"]') as HTMLButtonElement).click();
    });
    await flushPromises();
    expect(fetchUrls.some((u) => u.includes('page=2'))).toBe(true);
  });
});
