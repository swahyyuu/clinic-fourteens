// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductDetailActions } from '../../src/app/(public)/pharmacy/[slug]/ProductDetailActions';
import { PharmacyCatalogClient } from '../../src/app/(public)/pharmacy/PharmacyCatalogClient';
import AccountAppointmentsPage from '../../src/app/(storefront)/account/appointments/page';
import { LiveChatsListClient } from '../../src/app/(storefront)/account/chats/LiveChatsListClient';
import OrdersHistoryPage from '../../src/app/(storefront)/account/orders/page';
import PrescriptionsWalletPage from '../../src/app/(storefront)/account/prescriptions/page';
import AccountProfilePage from '../../src/app/(storefront)/account/profile/page';
import AccountSecurityPage from '../../src/app/(storefront)/account/security/page';
import SupportTicketsPage from '../../src/app/(storefront)/account/tickets/page';
import WishlistPage from '../../src/app/(storefront)/account/wishlist/page';
import { NotificationCenterView } from '../../src/components/notifications/NotificationCenterView';
import { ToastProvider } from '../../src/components/providers/ToastProvider';
import { CUSTOMER_NOTIFICATION_TABS } from '../../src/lib/tickets-notifications-api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
const replaceMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: replaceMock, refresh: vi.fn() }),
  usePathname: () => '/account/wishlist',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

let container: HTMLDivElement;
let root: Root;

function renderWithToast(el: React.ReactElement) {
  act(() => {
    root.render(<ToastProvider>{el}</ToastProvider>);
  });
}

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function mockJson(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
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

const sampleAuthUser = {
  authenticated: true,
  user: {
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
};

beforeEach(() => {
  pushMock.mockReset();
  replaceMock.mockReset();
  window.history.replaceState(null, '', '/');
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

describe('Wave rc3-3 Customer UX, Pagination, Filters & Toasts', () => {
  it('[ITEM-10] Wishlist renders responsive equal-height product card grid with /media/ .webp images, aligned actions, and empty state', async () => {
    let emptyMode = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        mockJson({
          items: emptyMode
            ? []
            : [
                {
                  productId: 'p-1',
                  slug: 'paracetamol-500mg',
                  name: 'Paracetamol 500mg',
                  priceIdr: '15000',
                  bpomNie: 'DBL1234567890A1',
                  imageUrls: ['/media/medicine-image/paracetamol-500mg.webp'],
                  classification: { code: 'OBAT_BEBAS', label: 'Obat Bebas' },
                  dosageForm: 'Tablet',
                  manufacturerName: 'Kimia Farma',
                  isObatKeras: false,
                  availableStock: 12,
                  inStock: true,
                  canMoveToCart: true,
                  earliestLotCode: 'LOT-01',
                  earliestExpiryDate: '2027-06-01',
                  savedAt: '2026-12-30T06:00:00.000Z',
                },
                {
                  productId: 'p-2',
                  slug: 'amoxicillin-500mg',
                  name: 'Amoxicillin 500mg',
                  priceIdr: '35000',
                  bpomNie: 'DKL1234567890A1',
                  imageUrls: ['/media/medicine-image/amoxicillin-500mg.webp'],
                  classification: { code: 'OBAT_KERAS', label: 'Obat Keras' },
                  dosageForm: 'Capsule',
                  manufacturerName: 'Dexa Medica',
                  isObatKeras: true,
                  availableStock: 5,
                  inStock: true,
                  canMoveToCart: false,
                  earliestLotCode: 'LOT-02',
                  earliestExpiryDate: '2027-07-01',
                  savedAt: '2026-12-30T05:00:00.000Z',
                },
              ],
        }),
      ),
    );

    renderWithToast(<WishlistPage />);
    await flush();

    const grid = container.querySelector('[data-testid="wishlist-card-grid"]');
    expect(grid).toBeTruthy();
    expect(grid?.className).toContain('grid-cols-1');
    expect(grid?.className).toContain('sm:grid-cols-2');
    expect(grid?.className).toContain('lg:grid-cols-3');

    const imgs = Array.from(container.querySelectorAll<HTMLImageElement>('[data-testid="wishlist-card-grid"] img'));
    expect(imgs.length).toBe(2);
    for (const img of imgs) {
      expect(img.getAttribute('src')).toMatch(/^\/media\/.*\.webp$/);
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.className).toContain('object-contain');
      expect(img.getAttribute('src')).not.toContain('docs/');
      expect(img.getAttribute('src')).not.toContain('localhost:9000');
    }

    const detailLink = container.querySelector<HTMLAnchorElement>('a[href="/pharmacy/paracetamol-500mg"]');
    expect(detailLink).toBeTruthy();
    expect(detailLink?.className).not.toContain('hover:underline');

    // Empty state renders cleanly
    emptyMode = true;
    act(() => root.unmount());
    root = createRoot(container);
    renderWithToast(<WishlistPage />);
    await flush();
    expect(container.textContent).toContain('Your wishlist is empty');
  });

  it('[ITEM-11] Wishlist add & remove fire Toast notifications (NOT FeedbackPopupModal) on success and error toast on failure across catalog, detail, and wishlist page', async () => {
    let failWish = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/auth/session')) return mockJson(sampleAuthUser);
        if (url.includes('/api/account/wishlist') && (init?.method === 'POST' || init?.method === 'DELETE')) {
          if (failWish) return mockJson({ error: 'SERVER_ERROR', message: 'Wishlist service unavailable.' }, 500);
          return mockJson({ ok: true });
        }
        if (url.includes('/api/account/wishlist')) {
          return mockJson({
            items: [
              {
                productId: 'p-1',
                slug: 'paracetamol-500mg',
                name: 'Paracetamol 500mg',
                priceIdr: '15000',
                bpomNie: 'DBL1234567890A1',
                imageUrls: ['/media/medicine-image/paracetamol-500mg.webp'],
                classification: { code: 'OBAT_BEBAS', label: 'Obat Bebas' },
                dosageForm: 'Tablet',
                manufacturerName: 'Kimia Farma',
                isObatKeras: false,
                availableStock: 10,
                inStock: true,
                canMoveToCart: true,
                earliestLotCode: 'LOT-1',
                earliestExpiryDate: '2027-01-01',
                savedAt: '2026-12-30T06:00:00.000Z',
              },
            ],
          });
        }
        return mockJson({});
      }),
    );

    // 1. PharmacyCatalogClient add & remove -> toast (no FeedbackPopupModal dialog)
    renderWithToast(
      <PharmacyCatalogClient
        initialData={{
          items: [
            {
              id: 'p-2',
              slug: 'vitamin-c-500mg',
              name: 'Vitamin C 500mg',
              priceIdr: '20000',
              bpomNie: 'DBL1234567890A2',
              bpomVerified: true,
              cpobCertRef: 'CPOB-2',
              avgRating: 4.9,
              reviewCount: 5,
              category: { slug: 'vitamins', name: 'Vitamins' },
              classification: { code: 'OBAT_BEBAS', label: 'Obat Bebas' },
              dosageForm: { bpomCode: 'TB', name: 'Tablet' },
              manufacturer: { companyName: 'Kalbe', city: 'Jakarta', country: 'ID' },
              isObatKeras: false,
              isObatTerbatas: false,
              stockAvailable: true,
              inStock: true,
            },
          ],
          facets: { categories: [], classifications: [], dosageForms: [] },
          pagination: { page: 1, pageSize: 12, total: 1, totalItems: 1, totalPages: 1 },
        }}
        initialQuery={{
          q: '',
          category: '',
          classification: [],
          dosageForm: [],
          inStock: false,
          minPriceIdr: '',
          maxPriceIdr: '',
          sort: 'relevance',
          page: 1,
        }}
      />,
    );
    await flush();

    const saveBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="Save Vitamin C"]')!;
    act(() => saveBtn.click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    let toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.some((t) => t.getAttribute('data-toast-variant') === 'success' && t.textContent?.includes('Vitamin C 500mg'))).toBe(true);

    // 2. ProductDetailActions error -> error toast (zero success toast, zero popup)
    failWish = true;
    act(() => root.unmount());
    root = createRoot(container);
    renderWithToast(
      <ProductDetailActions
        productId="p-99"
        slug="ibuprofen-400mg"
        productName="Ibuprofen 400mg"
        unitPriceIdr="18000"
        isObatKeras={false}
        availableStock={8}
      />,
    );
    await flush();
    const detailWishBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Save to Wishlist'),
    )!;
    act(() => detailWishBtn.click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.some((t) => t.getAttribute('data-toast-variant') === 'error')).toBe(true);
    expect(toasts.some((t) => t.getAttribute('data-toast-variant') === 'success')).toBe(false);

    // 3. WishlistPage single remove -> Confirm modal -> success toast (no FeedbackPopupModal)
    failWish = false;
    act(() => root.unmount());
    root = createRoot(container);
    renderWithToast(<WishlistPage />);
    await flush();
    const removeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Remove Paracetamol 500mg from wishlist"]')!;
    act(() => removeBtn.click());
    await flush();
    const confirmRemove = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Remove Item'),
    ) as HTMLButtonElement;
    act(() => confirmRemove.click());
    await flush(250);
    toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.some((t) => t.getAttribute('data-toast-variant') === 'success' && t.textContent?.includes('Paracetamol 500mg'))).toBe(true);
  });

  it('[ITEM-12] PaginationBar switches pages and resets to page=1 on filter Apply across all 5 customer account pages', async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        const qs = new URLSearchParams(url.split('?')[1] ?? '');
        const page = Number(qs.get('page') ?? 1);
        if (url.startsWith('/api/notifications')) {
          return mockJson({
            page,
            pageSize: 12,
            limit: 12,
            total: 25,
            totalPages: 3,
            pagination: { page, pageSize: 12, total: 25, totalPages: 3 },
            unreadCount: 2,
            totalUnreadCount: 2,
            categories: [...CUSTOMER_NOTIFICATION_TABS],
            countsByCategory: { Orders: 2 },
            items: [
              {
                id: `n-p${page}`,
                category: 'Orders',
                title: `Notif Page ${page}`,
                body: 'Update',
                targetUrl: null,
                readAt: null,
                createdAt: '2026-12-30T06:00:00.000Z',
                createdAtWib: '2026-12-30 13:00 WIB',
              },
            ],
          });
        }
        if (url.startsWith('/api/tickets')) {
          return mockJson({
            page,
            pageSize: 12,
            limit: 12,
            total: 25,
            totalPages: 3,
            pagination: { page, pageSize: 12, total: 25, totalPages: 3 },
            items: [
              {
                id: `t-p${page}`,
                ticketRef: `TKT-P${page}`,
                category: 'ORDER_DELIVERY',
                priority: 'NORMAL',
                status: 'OPEN',
                stageIndex: 0,
                linkedRefId: null,
                subject: `Ticket Page ${page}`,
                slaDueAt: null,
                replyCount: 1,
                createdAt: '2026-12-30T06:00:00.000Z',
                createdAtWib: '2026-12-30 13:00 WIB',
                updatedAt: '2026-12-30T06:00:00.000Z',
              },
            ],
          });
        }
        if (url.startsWith('/api/account/prescriptions')) {
          return mockJson({
            page,
            pageSize: 12,
            total: 25,
            totalPages: 3,
            pagination: { page, pageSize: 12, total: 25, totalPages: 3 },
            items: [
              {
                id: `rx-p${page}`,
                pickupRefId: `RX-P${page}`,
                status: 'ISSUED_SIGNED',
                fulfillmentPath: 'UNASSIGNED',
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
                  id: 'd1',
                  fullName: 'Dr. Andi',
                  specialty: 'General',
                  strNumber: '1234567890123456',
                  strValidityLabel: 'Valid Seumur Hidup',
                  sipNumber: 'SIP-1',
                  sipExpiryDate: '2028-12-31',
                },
                items: [],
              },
            ],
          });
        }
        if (url.startsWith('/api/account/appointments')) {
          return mockJson({
            page,
            pageSize: 12,
            total: 25,
            totalPages: 3,
            pagination: { page, pageSize: 12, total: 25, totalPages: 3 },
            specialties: [{ id: 's1', slug: 'general', name: 'General' }],
            items: [
              {
                id: `apt-p${page}`,
                appointmentRef: `APT-P${page}`,
                patientId: 'u-1',
                patientName: 'Budi',
                doctorId: 'd1',
                doctorName: 'Dr. Andi',
                specialtyName: 'General',
                slotStartAt: '2026-12-20T02:00:00Z',
                slotEndAt: '2026-12-20T02:30:00Z',
                slotDateWib: '2026-12-20',
                slotTimeWib: '09:00',
                slotLabelWib: '2026-12-20 09:00-09:30 WIB',
                visitReason: 'Checkup',
                feeIdr: '150000',
                originalFeeIdr: '150000',
                discountPercent: 0,
                finalFeeIdr: '150000',
                discountSource: 'NONE',
                status: 'CONFIRMED_PAID',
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
          });
        }
        return mockJson({
          page,
          pageSize: 12,
          total: 25,
          totalPages: 3,
          pagination: { page, pageSize: 12, total: 25, totalPages: 3 },
          items: [
            {
              id: `ord-p${page}`,
              orderRef: `ORD-P${page}`,
              fulfillmentMode: 'REGULAR_COURIER',
              trackingNumber: null,
              grandTotalIdr: '30000',
              status: 'PAID_PROCESSING',
              hasPrescription: false,
              itemCount: 1,
              paymentMethod: 'QRIS',
              paymentExpiresAt: null,
              paidAt: null,
              completedAt: null,
              createdAt: '2026-12-30T06:00:00.000Z',
              createdAtWib: '2026-12-30 13:00 WIB',
            },
          ],
        });
      }),
    );

    const pagesToVerify: Array<{ name: string; element: React.ReactElement; apiPrefix: string }> = [
      {
        name: 'Notifications',
        element: (
          <NotificationCenterView
            title="Notification Center"
            subtitle="Updates"
            tabs={CUSTOMER_NOTIFICATION_TABS}
          />
        ),
        apiPrefix: '/api/notifications',
      },
      { name: 'Tickets', element: <SupportTicketsPage />, apiPrefix: '/api/tickets' },
      { name: 'Prescriptions', element: <PrescriptionsWalletPage />, apiPrefix: '/api/account/prescriptions' },
      { name: 'Appointments', element: <AccountAppointmentsPage />, apiPrefix: '/api/account/appointments' },
      { name: 'Orders', element: <OrdersHistoryPage />, apiPrefix: '/api/account/orders' },
    ];

    for (const entry of pagesToVerify) {
      requestedUrls.length = 0;
      window.history.replaceState(null, '', '/');
      renderWithToast(entry.element);
      await flush();

      const nav = container.querySelector('[data-testid="pagination-bar"]');
      expect(nav, `${entry.name} PaginationBar`).toBeTruthy();
      expect(nav?.getAttribute('aria-label')).toBe('Pagination');

      // Click page 2
      const page2Btn = container.querySelector<HTMLButtonElement>('[data-testid="pagination-page-2"]')!;
      expect(page2Btn).toBeTruthy();
      act(() => page2Btn.click());
      await flush();
      expect(
        requestedUrls.some((u) => u.startsWith(entry.apiPrefix) && u.includes('page=2')),
        `${entry.name} should fetch page=2`,
      ).toBe(true);
      expect(page2Btn.getAttribute('aria-current')).toBe('page');

      // Open Filters -> Apply -> resets page to 1
      const filterToggle = container.querySelector<HTMLButtonElement>('[data-testid="filter-toggle-btn"]')!;
      act(() => filterToggle.click());
      await flush();
      const applyBtn = container.querySelector<HTMLButtonElement>('[data-testid="filter-apply-btn"]')!;
      const countBefore = requestedUrls.length;
      act(() => applyBtn.click());
      await flush();
      const lastUrl = requestedUrls[requestedUrls.length - 1] ?? '';
      expect(requestedUrls.length).toBeGreaterThan(countBefore);
      expect(lastUrl.includes('page=1'), `${entry.name} Apply should reset to page=1 (got ${lastUrl})`).toBe(true);

      act(() => root.unmount());
      root = createRoot(container);
    }
  });

  it('[ITEM-13] Prescriptions renders CompactFilterPanel with status, path, date range, active badge count, Apply URL sync, and Clear all', async () => {
    const fetchUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        fetchUrls.push(String(input));
        return mockJson({
          page: 1,
          pageSize: 12,
          total: 1,
          totalPages: 1,
          pagination: { page: 1, pageSize: 12, total: 1, totalPages: 1 },
          items: [],
        });
      }),
    );

    renderWithToast(<PrescriptionsWalletPage />);
    await flush();

    const toggle = container.querySelector<HTMLButtonElement>('[data-testid="filter-toggle-btn"]')!;
    act(() => toggle.click());
    await flush();

    // Select ISSUED_SIGNED + PATH_A_ONLINE + date range
    const issuedCb = Array.from(container.querySelectorAll('label'))
      .find((l) => l.textContent?.includes('Issued & Signed'))
      ?.querySelector('input') as HTMLInputElement;
    const pathACb = Array.from(container.querySelectorAll('label'))
      .find((l) => l.textContent?.includes('Path A: Online Cart'))
      ?.querySelector('input') as HTMLInputElement;
    const fromInput = container.querySelector<HTMLInputElement>('#rx-from-date')!;
    const toInput = container.querySelector<HTMLInputElement>('#rx-to-date')!;

    act(() => {
      issuedCb.click();
      pathACb.click();
      setInputValue(fromInput, '2026-11-01');
      setInputValue(toInput, '2026-11-30');
    });
    await flush();

    const applyBtn = container.querySelector<HTMLButtonElement>('[data-testid="filter-apply-btn"]')!;
    act(() => applyBtn.click());
    await flush();

    const lastUrl = fetchUrls[fetchUrls.length - 1] ?? '';
    expect(lastUrl).toContain('status=ISSUED_SIGNED');
    expect(lastUrl).toContain('path=PATH_A_ONLINE');
    expect(lastUrl).toContain('fromDate=2026-11-01');
    expect(lastUrl).toContain('toDate=2026-11-30');

    const badge = container.querySelector('[data-testid="filter-active-count"]');
    expect(badge?.textContent).toBe('4');

    // Clear all resets everything
    const clearBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Clear all',
    )!;
    act(() => clearBtn.click());
    await flush();
    expect(container.querySelector('[data-testid="filter-active-count"]')).toBeNull();
  });

  it('[ITEM-14] Live Consultations toggles Full chat view (aria-pressed), hides/restores conversation list pane, and exits on Escape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/chats') {
          return mockJson({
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
                unreadCount: 1,
                readStatus: 'UNREAD',
                lastMessagePreview: 'Hello',
                startedAt: '2026-12-30T06:00:00.000Z',
                consultEndAt: '2026-12-30T06:15:00.000Z',
                closedAt: null,
                closureReason: null,
                hasEPrescription: false,
                createdAt: '2026-12-30T06:00:00.000Z',
                createdAtWib: '2026-12-30 13:00 WIB',
              },
            ],
          });
        }
        if (url === '/api/chats/chat-1') {
          return mockJson({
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
          });
        }
        return mockJson({ items: [], nextCursor: null });
      }),
    );

    renderWithToast(<LiveChatsListClient />);
    await flush();

    // Default split mode
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-testid="chat-full-view-toggle"]')!;
    expect(toggleBtn).toBeTruthy();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[data-testid="chat-switcher-list"]')?.className).not.toContain('hidden lg:hidden');

    // Enter full chat view
    act(() => toggleBtn.click());
    await flush();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');
    expect(toggleBtn.textContent).toContain('Exit full view');
    expect(container.querySelector('[data-testid="chat-switcher-list"]')).toBeNull();

    // Escape exits full chat view & restores conversation list with Read/Unread pills
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await flush();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[data-testid="chat-switcher-list"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="chat-read-pill-chat-1"]')).toBeTruthy();
  });

  it('[ITEM-15] Appointments removes standalone List|Calendar switcher and activates Calendar via Filters -> Apply with URL ?view=calendar and active chip', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        mockJson({
          page: 1,
          pageSize: 12,
          total: 1,
          totalPages: 1,
          pagination: { page: 1, pageSize: 12, total: 1, totalPages: 1 },
          specialties: [{ id: 's-1', slug: 'internal-medicine', name: 'Internal Medicine' }],
          items: [
            {
              id: 'apt-1',
              appointmentRef: 'APT-001',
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
              visitReason: 'Checkup',
              feeIdr: '150000',
              originalFeeIdr: '150000',
              discountPercent: 0,
              finalFeeIdr: '150000',
              discountSource: 'NONE',
              status: 'CONFIRMED_PAID',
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
      ),
    );

    renderWithToast(<AccountAppointmentsPage />);
    await flush();

    // Standalone top List | Calendar buttons must be removed
    expect(container.querySelector('[data-testid="appt-view-calendar-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="appt-view-list-btn"]')).toBeNull();

    // Open Filters -> select Calendar -> Apply
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="filter-toggle-btn"]')!.click());
    await flush();
    const calRadio = container.querySelector<HTMLInputElement>('[data-testid="appt-filter-view-calendar"]')!;
    expect(calRadio).toBeTruthy();
    act(() => calRadio.click());
    await flush();
    // Still in list mode until Apply is clicked
    expect(container.querySelector('[data-testid="appointments-wib-calendar"]')).toBeNull();

    act(() => container.querySelector<HTMLButtonElement>('[data-testid="filter-apply-btn"]')!.click());
    await flush();

    expect(container.querySelector('[data-testid="appointments-wib-calendar"]')).toBeTruthy();
    expect(window.location.search).toContain('view=calendar');
    expect(container.querySelector('[data-testid="filter-active-count"]')?.textContent).toBe('1');
    expect(container.textContent).toContain('View: Calendar');

    // Clear all restores List view cleanly
    const clearBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Clear all',
    )!;
    act(() => clearBtn.click());
    await flush();
    expect(container.querySelector('[data-testid="appointments-wib-calendar"]')).toBeNull();
    expect(window.location.search).not.toContain('view=calendar');
  });

  it('[ITEM-16] Security & Profile fire success/error toasts for device revoke, profile save, email/phone OTP, and password change without echoing secrets', async () => {
    const SECRET_PW = 'SuperSecretPass!99';
    const SECRET_OTP = '847291';
    let failRevoke = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/auth/me') return mockJson({ user: sampleAuthUser.user });
        if (url === '/api/account/devices' && init?.method === 'DELETE') {
          return failRevoke
            ? mockJson({ error: 'ERROR', message: 'Unable to revoke devices.' }, 500)
            : mockJson({ ok: true });
        }
        if (url.startsWith('/api/account/devices/') && init?.method === 'DELETE') {
          return mockJson({ ok: true, revokedCurrent: false });
        }
        if (url === '/api/account/devices') {
          return mockJson({
            items: [
              {
                id: 'dev-1',
                deviceLabel: 'Chrome Windows',
                maskedIp: '127.0.0.*',
                loginAtWib: '2026-12-30 10:00 WIB',
                lastActiveAtWib: '2026-12-30 12:00 WIB',
                isCurrentDevice: true,
              },
              {
                id: 'dev-2',
                deviceLabel: 'Safari iPhone',
                maskedIp: '103.10.2.*',
                loginAtWib: '2026-12-29 10:00 WIB',
                lastActiveAtWib: '2026-12-29 12:00 WIB',
                isCurrentDevice: false,
              },
            ],
          });
        }
        if (url === '/api/account/profile' && init?.method === 'PATCH') {
          return mockJson({ profile: { ...sampleAuthUser.user, fullName: 'Budi Updated' } });
        }
        if (url === '/api/account/profile') {
          return mockJson({ profile: sampleAuthUser.user });
        }
        if (url === '/api/account/profile/email/request-otp') {
          return mockJson({ message: 'Verification code sent to your new email.', cooldownSeconds: 60 });
        }
        if (url === '/api/account/profile/email/confirm') {
          return mockJson({
            profile: { ...sampleAuthUser.user, email: 'budi.new@example.com' },
            message: 'Email updated successfully.',
          });
        }
        if (url === '/api/account/profile/phone/request-otp') {
          return mockJson({ message: 'Phone verification code dispatched.', cooldownSeconds: 60 });
        }
        if (url === '/api/account/profile/phone/confirm') {
          return mockJson({
            profile: { ...sampleAuthUser.user, phone: '081299887766' },
            message: 'Phone updated successfully.',
          });
        }
        if (url === '/api/account/profile/password') {
          return mockJson({ ok: true, message: 'Password changed successfully.' });
        }
        return mockJson({});
      }),
    );

    // 1. Security page: revoke single device + revoke all error
    renderWithToast(<AccountSecurityPage />);
    await flush();

    const revokeSingleBtn = Array.from(container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Sign Out This Device'),
    )[1]!;
    act(() => revokeSingleBtn.click());
    await flush();
    const confirmRevoke = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Revoke Session'),
    ) as HTMLButtonElement;
    expect(document.querySelector('[role="dialog"] input[type="text"]')).toBeNull();
    act(() => confirmRevoke.click());
    await flush(150);
    let toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.some((t) => t.getAttribute('data-toast-variant') === 'success')).toBe(true);

    // Revoke all others -> failure fires error toast
    failRevoke = true;
    const revokeAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sign Out All Other Devices'),
    )!;
    act(() => revokeAllBtn.click());
    await flush();
    const confirmAll = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Revoke Session'),
    ) as HTMLButtonElement;
    act(() => confirmAll.click());
    await flush(150);
    toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.some((t) => t.getAttribute('data-toast-variant') === 'error')).toBe(true);

    // 2. Profile page: personal info + email OTP + phone OTP + password change -> toasts without leaking secrets
    act(() => root.unmount());
    root = createRoot(container);
    renderWithToast(<AccountProfilePage />);
    await flush();

    // Personal info update
    act(() => {
      setInputValue(container.querySelector('#profile-name')!, 'Budi Updated');
    });
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save Changes'),
    )!;
    act(() => saveBtn.click());
    await flush();
    const confirmProfile = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Save Profile'),
    ) as HTMLButtonElement;
    act(() => confirmProfile.click());
    await flush(150);

    // Email OTP request + confirm
    act(() => {
      setInputValue(container.querySelector('#email-current-password')!, SECRET_PW);
      setInputValue(container.querySelector('#new-email-input')!, 'budi.new@example.com');
    });
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="request-email-otp-btn"]')!.click());
    await flush();
    act(() => {
      ([...document.querySelectorAll('[role="dialog"] button')].find((b) =>
        b.textContent?.includes('Send Verification Code'),
      ) as HTMLButtonElement).click();
    });
    await flush(150);

    act(() => {
      setInputValue(container.querySelector('#email-otp-code')!, SECRET_OTP);
    });
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="confirm-email-otp-btn"]')!.click());
    await flush();
    act(() => {
      ([...document.querySelectorAll('[role="dialog"] button')].find((b) =>
        b.textContent?.includes('Update Email'),
      ) as HTMLButtonElement).click();
    });
    await flush(150);

    // Phone OTP request + confirm
    act(() => {
      setInputValue(container.querySelector('#phone-current-password')!, SECRET_PW);
      setInputValue(container.querySelector('#new-phone-input')!, '081299887766');
    });
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="request-phone-otp-btn"]')!.click());
    await flush();
    act(() => {
      ([...document.querySelectorAll('[role="dialog"] button')].find((b) =>
        b.textContent?.includes('Send Verification Code'),
      ) as HTMLButtonElement).click();
    });
    await flush(150);

    act(() => {
      setInputValue(container.querySelector('#phone-otp-code')!, SECRET_OTP);
    });
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="confirm-phone-otp-btn"]')!.click());
    await flush();
    act(() => {
      ([...document.querySelectorAll('[role="dialog"] button')].find((b) =>
        b.textContent?.includes('Update Phone Number'),
      ) as HTMLButtonElement).click();
    });
    await flush(150);

    // Password change
    act(() => {
      setInputValue(container.querySelector('#pw-current-password')!, SECRET_PW);
      setInputValue(container.querySelector('#pw-new-password')!, 'AnotherStrong!2028');
      setInputValue(container.querySelector('#pw-confirm-password')!, 'AnotherStrong!2028');
    });
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="submit-password-change-btn"]')!.click());
    await flush();
    act(() => {
      ([...document.querySelectorAll('[role="dialog"] button')].find((b) =>
        b.textContent?.includes('Update Password'),
      ) as HTMLButtonElement).click();
    });
    await flush(150);

    const toastRegionText = document.querySelector('[data-testid="cf-toast-region"]')?.textContent ?? '';
    expect(toastRegionText.length).toBeGreaterThan(0);
    expect(toastRegionText).not.toContain(SECRET_PW);
    expect(toastRegionText).not.toContain('AnotherStrong!2028');
    expect(toastRegionText).not.toContain(SECRET_OTP);
    expect(document.querySelectorAll('[data-testid="cf-toast"][data-toast-variant="success"]').length).toBeGreaterThanOrEqual(1);
  });
});
