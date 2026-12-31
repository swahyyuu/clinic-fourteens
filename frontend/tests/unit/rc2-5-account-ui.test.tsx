// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountAddressesPage from '../../src/app/(storefront)/account/addresses/page';
import AccountAppointmentsPage from '../../src/app/(storefront)/account/appointments/page';
import { LiveChatsListClient } from '../../src/app/(storefront)/account/chats/LiveChatsListClient';
import OrdersHistoryPage from '../../src/app/(storefront)/account/orders/page';
import SupportTicketsPage from '../../src/app/(storefront)/account/tickets/page';
import { NotificationCenterView } from '../../src/components/notifications/NotificationCenterView';
import { CUSTOMER_NOTIFICATION_TABS } from '../../src/lib/tickets-notifications-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/account/orders',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next/dynamic', () => ({
  default: () => {
    const MockMap = (props: { latitude: number; longitude: number }) =>
      React.createElement(
        'div',
        { 'data-testid': 'mock-leaflet-map' },
        `Map ${props.latitude.toFixed(4)}, ${props.longitude.toFixed(4)}`,
      );
    return MockMap;
  },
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
    await new Promise((r) => setTimeout(r, 15));
  });
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  document.cookie = 'cf_csrf=test-csrf-token-1234567890abcdef';
  vi.stubGlobal(
    'EventSource',
    class {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      addEventListener() {}
      close() {}
    },
  );
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

describe('Wave rc2-5 Account UI', () => {
  it('Orders page renders ALL >=2 confirmed orders, links to /account/orders/[id], and stages filters behind Apply', async () => {
    const fetchUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchUrls.push(url);
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'ord-1',
                orderRef: 'ORD-CONF-001',
                fulfillmentMode: 'REGULAR_COURIER',
                trackingNumber: 'TRK-1',
                grandTotalIdr: '42000',
                status: 'PAID_PROCESSING',
                hasPrescription: false,
                itemCount: 2,
                paymentMethod: 'QRIS',
                paymentExpiresAt: null,
                paidAt: '2026-12-30T06:00:00.000Z',
                completedAt: null,
                createdAt: '2026-12-30T06:00:00.000Z',
                createdAtWib: '2026-12-30 13:00 WIB',
              },
              {
                id: 'ord-2',
                orderRef: 'ORD-CONF-002',
                fulfillmentMode: 'CLINIC_SELF_PICKUP',
                trackingNumber: 'TRK-2',
                grandTotalIdr: '18000',
                status: 'PAID_PROCESSING',
                hasPrescription: false,
                itemCount: 1,
                paymentMethod: 'QRIS',
                paymentExpiresAt: null,
                paidAt: '2026-12-31T06:00:00.000Z',
                completedAt: null,
                createdAt: '2026-12-31T06:00:00.000Z',
                createdAtWib: '2026-12-31 13:00 WIB',
              },
            ],
            pagination: { page: 1, pageSize: 12, total: 2, totalPages: 1 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    render(React.createElement(OrdersHistoryPage));
    await flush();

    expect(container.textContent).toContain('ORD-CONF-001');
    expect(container.textContent).toContain('ORD-CONF-002');
    const link1 = container.querySelector('[data-testid="order-card-ORD-CONF-001"]') as HTMLAnchorElement;
    expect(link1.getAttribute('href')).toBe('/account/orders/ord-1');
    expect(link1.className).toContain('no-underline');

    const beforeCount = fetchUrls.length;
    const toggle = container.querySelector('[data-testid="filter-toggle-btn"]') as HTMLButtonElement;
    act(() => toggle.click());
    await flush();

    const obCheckbox = Array.from(container.querySelectorAll('label'))
      .find((l) => l.textContent?.includes('Obat Bebas (OTC)'))
      ?.querySelector('input') as HTMLInputElement;
    act(() => obCheckbox.click());
    await flush();

    // Must NOT fire fetch before Apply is clicked
    expect(fetchUrls.length).toBe(beforeCount);

    const applyBtn = container.querySelector('[data-testid="filter-apply-btn"]') as HTMLButtonElement;
    act(() => applyBtn.click());
    await flush();

    expect(fetchUrls.some((u) => u.includes('classification=OBAT_BEBAS'))).toBe(true);
  });

  it('Addresses page renders 3-step progress bar, numeric phone/postal inputs, Leaflet map wrapper, and 1-click Set as default', async () => {
    const patchCalls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'PATCH' && url.endsWith('/default')) {
          patchCalls.push(url);
          return new Response(
            JSON.stringify({ address: { id: 'addr-2', isPrimary: true } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'addr-1',
                label: 'Home',
                recipientName: 'Budi Santoso',
                recipientPhone: '081234567890',
                province: 'DKI Jakarta',
                city: 'Jakarta Selatan',
                district: 'Kebayoran Baru',
                postalCode: '12110',
                streetAddress: 'Jl. Senopati No. 14 RT 01 RW 02',
                latitude: -6.225,
                longitude: 106.809,
                courierNotes: 'White gate',
                isPrimary: true,
                updatedAt: '2026-12-30T06:00:00.000Z',
              },
              {
                id: 'addr-2',
                label: 'Office',
                recipientName: 'Budi Santoso',
                recipientPhone: '081234567891',
                province: 'DKI Jakarta',
                city: 'Jakarta Pusat',
                district: 'Menteng',
                postalCode: '10310',
                streetAddress: 'Jl. Thamrin No. 28 Jakarta Pusat',
                latitude: -6.1944,
                longitude: 106.8229,
                courierNotes: '',
                isPrimary: false,
                updatedAt: '2026-12-30T06:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    render(React.createElement(AccountAddressesPage));
    await flush();

    // 1-click Set as default button swaps badge
    const setDefaultBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Set as default'),
    ) as HTMLButtonElement;
    expect(setDefaultBtn).toBeDefined();
    act(() => setDefaultBtn.click());
    await flush();
    expect(patchCalls).toContain('/api/account/addresses/addr-2/default');
    expect(container.textContent).toContain('is now your default delivery address');

    // Open Add Address -> verify 3-step stepper
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Address'),
    ) as HTMLButtonElement;
    act(() => addBtn.click());
    await flush();

    expect(container.querySelector('[data-testid="address-progress-bar"]')).toBeTruthy();
    const phoneInput = container.querySelector('#addr-phone') as HTMLInputElement;
    expect(phoneInput.type).toBe('text');
    expect(phoneInput.getAttribute('inputmode')).toBe('numeric');

    act(() => {
      setInputValue(container.querySelector('#addr-recipient') as HTMLInputElement, 'Siti Rahma');
      setInputValue(phoneInput, '081234567899');
    });
    act(() => (container.querySelector('[data-testid="address-next-btn"]') as HTMLButtonElement).click());
    await flush();

    // Step 2 -> verify postal inputMode="numeric"
    expect(container.querySelector('[data-testid="address-step-2"]')?.getAttribute('data-state')).toBe('current');
    const postalInput = container.querySelector('#addr-postal') as HTMLInputElement;
    expect(postalInput.type).toBe('text');
    expect(postalInput.getAttribute('inputmode')).toBe('numeric');

    act(() => (container.querySelector('[data-testid="address-next-btn"]') as HTMLButtonElement).click());
    await flush();

    // Step 3 -> dynamic Leaflet map rendered safely
    expect(container.querySelector('[data-testid="address-step-3"]')?.getAttribute('data-state')).toBe('current');
    expect(container.querySelector('[data-testid="mock-leaflet-map"]')).toBeTruthy();
  });

  it('Live Consultations renders split-pane switcher with Read and Unread pills', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/chats') {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'chat-1',
                  sessionRef: 'CHT-001',
                  viewerRole: 'PATIENT',
                  patientId: 'u1',
                  patientName: 'Budi',
                  doctorId: 'd1',
                  doctorName: 'dr. Andi Wijaya',
                  specialtyName: 'General Practitioner',
                  consultationType: 'GENERAL_SPECIALIST',
                  feeIdr: '35000',
                  status: 'ACTIVE',
                  unreadCount: 2,
                  readStatus: 'UNREAD',
                  lastMessagePreview: 'Please confirm your fever temperature.',
                  startedAt: '2026-12-30T06:00:00.000Z',
                  consultEndAt: '2026-12-30T06:15:00.000Z',
                  closedAt: null,
                  closureReason: null,
                  hasEPrescription: false,
                  createdAt: '2026-12-30T06:00:00.000Z',
                  createdAtWib: '2026-12-30 13:00 WIB',
                },
                {
                  id: 'chat-2',
                  sessionRef: 'CHT-002',
                  viewerRole: 'PATIENT',
                  patientId: 'u1',
                  patientName: 'Budi',
                  doctorId: 'd2',
                  doctorName: 'dr. Larasati Putri',
                  specialtyName: 'Pediatrics',
                  consultationType: 'GENERAL_SPECIALIST',
                  feeIdr: '45000',
                  status: 'CLOSED_DUAL',
                  unreadCount: 0,
                  readStatus: 'READ',
                  lastMessagePreview: 'Thank you doctor!',
                  startedAt: '2026-12-28T06:00:00.000Z',
                  consultEndAt: '2026-12-28T06:15:00.000Z',
                  closedAt: '2026-12-28T06:16:00.000Z',
                  closureReason: 'CLOSED_DUAL',
                  hasEPrescription: false,
                  createdAt: '2026-12-28T06:00:00.000Z',
                  createdAtWib: '2026-12-28 13:00 WIB',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === '/api/chats/chat-1') {
          return new Response(
            JSON.stringify({
              id: 'chat-1',
              sessionRef: 'CHT-001',
              viewerRole: 'PATIENT',
              patientId: 'u1',
              patientName: 'Budi',
              doctorId: 'd1',
              doctorName: 'dr. Andi Wijaya',
              specialtyName: 'General Practitioner',
              doctorAvailability: 'ONLINE',
              doctorActiveChats: 1,
              doctorMaxActiveChats: 5,
              consultationType: 'GENERAL_SPECIALIST',
              triggerProduct: null,
              feeIdr: '35000',
              status: 'ACTIVE',
              startedAt: '2026-12-30T06:00:00.000Z',
              consultEndAt: '2026-12-30T06:15:00.000Z',
              wrapUpAt: null,
              doctorClosedAt: null,
              patientClosedAt: null,
              closedAt: null,
              closureReason: null,
              hasEPrescription: false,
              canCancelUnpaid: false,
              canSendMessage: true,
              canConfirmClose: true,
              paymentExpiresAt: null,
              payment: null,
              paymentInstruction: null,
              createdAt: '2026-12-30T06:00:00.000Z',
              createdAtWib: '2026-12-30 13:00 WIB',
              serverNow: '2026-12-30T06:05:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(React.createElement(LiveChatsListClient));
    await flush();

    expect(container.querySelector('[data-testid="chat-switcher-list"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="chat-read-pill-chat-1"]')?.getAttribute('data-read-status')).toBe('UNREAD');
    expect(container.querySelector('[data-testid="chat-read-pill-chat-2"]')?.getAttribute('data-read-status')).toBe('READ');
    expect(container.querySelector('[data-testid="chats-total-unread"]')?.textContent).toContain('2 unread');
  });

  it('Support Tickets renders larger Create modal with Escape close and compact Apply-staged Filters', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            page: 1,
            limit: 24,
            total: 1,
            totalPages: 1,
            items: [
              {
                id: 'tkt-1',
                ticketRef: 'TKT-SEED-001',
                category: 'ORDER_DELIVERY',
                priority: 'NORMAL',
                status: 'OPEN',
                stageIndex: 0,
                linkedRefId: 'ORD-SEED-004',
                subject: 'Delivery ETA question',
                slaDueAt: null,
                replyCount: 1,
                createdAt: '2026-12-30T06:00:00.000Z',
                createdAtWib: '2026-12-30 13:00 WIB',
                updatedAt: '2026-12-30T06:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    render(React.createElement(SupportTicketsPage));
    await flush();

    const card = container.querySelector('[data-testid="ticket-card-TKT-SEED-001"]') as HTMLAnchorElement;
    expect(card.getAttribute('href')).toBe('/account/tickets/tkt-1');
    expect(card.className).toContain('no-underline');

    act(() => (container.querySelector('[data-testid="open-create-ticket-btn"]') as HTMLButtonElement).click());
    await flush();

    const modal = container.querySelector('[data-testid="create-ticket-modal"]') as HTMLElement;
    expect(modal).toBeTruthy();
    expect(modal.className).toContain('max-w-3xl');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await flush();
    expect(container.querySelector('[data-testid="create-ticket-modal"]')).toBeNull();
  });

  it('Appointments and Notifications render compact Apply-staged Filters with Live Chat / Live Consultation label', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/account/appointments')) {
          return new Response(
            JSON.stringify({
              items: [],
              specialties: [{ id: 's1', slug: 'dokter-umum', name: 'General Practitioner' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            page: 1,
            limit: 30,
            total: 0,
            totalPages: 1,
            unreadCount: 0,
            totalUnreadCount: 0,
            categories: [...CUSTOMER_NOTIFICATION_TABS],
            countsByCategory: {},
            items: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    render(React.createElement(AccountAppointmentsPage));
    await flush();
    expect(container.querySelector('[data-testid="filter-toggle-btn"]')).toBeTruthy();

    act(() => root.unmount());
    root = createRoot(container);

    render(
      React.createElement(NotificationCenterView, {
        title: 'Notification Center',
        subtitle: 'Categorized updates',
        tabs: CUSTOMER_NOTIFICATION_TABS,
      }),
    );
    await flush();
    act(() => (container.querySelector('[data-testid="filter-toggle-btn"]') as HTMLButtonElement).click());
    await flush();
    expect(container.textContent).toContain('Live Chat / Live Consultation');
    expect(container.textContent).toContain('Unread only');
  });
});
