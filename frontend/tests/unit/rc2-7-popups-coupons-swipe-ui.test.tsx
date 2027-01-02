// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductDetailActions } from '../../src/app/(public)/pharmacy/[slug]/ProductDetailActions';
import { PharmacyCatalogClient } from '../../src/app/(public)/pharmacy/PharmacyCatalogClient';
import WishlistPage from '../../src/app/(storefront)/account/wishlist/page';
import CouponsTermsPage from '../../src/app/(storefront)/cart/coupons/page';
import CartPage from '../../src/app/(storefront)/cart/page';
import CheckoutPage from '../../src/app/(storefront)/checkout/page';
import { ToastProvider } from '../../src/components/providers/ToastProvider';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/cart',
  useSearchParams: () => new URLSearchParams(),
}));

let container: HTMLDivElement;
let root: Root;

function render(el: React.ReactElement) {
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

const sampleCart = {
  items: [
    {
      itemId: 'ci-1',
      productId: 'p-1',
      slug: 'paracetamol-500mg',
      name: 'Paracetamol 500mg',
      unitPriceIdr: '15000',
      lineTotalIdr: '30000',
      quantity: 2,
      availableFefoStock: 20,
      isObatKeras: false,
      isObatTerbatas: true,
      isRxLocked: false,
      prescriptionId: null,
      bpomNie: 'DTL1234567890A1',
      classification: { code: 'OBAT_BEBAS_TERBATAS', label: 'Obat Bebas Terbatas' },
      dosageForm: 'Tablet',
      manufacturerName: 'Kimia Farma',
      earliestLotCode: 'LOT-01',
      earliestExpiryDate: '2027-06-01',
      stockWarning: null,
      weeklyQuotaLimit: 4,
      weeklyQuotaUsed: 0,
      weeklyQuotaRemaining: 4,
      weeklyQuotaNextAvailableAt: null,
    },
  ],
  appliedCoupon: {
    code: 'SEHATOTC10',
    scope: 'OTC_ONLY',
    discountType: 'PERCENTAGE',
    discountValue: '10',
    maxDiscountIdr: '50000',
    minOtcSpendIdr: '10000',
    discountAppliedIdr: '3000',
    valid: true,
  },
  couponWarning: null,
  otcSubtotalIdr: '30000',
  rxSubtotalIdr: '0',
  couponDiscountIdr: '3000',
  grandSubtotalIdr: '27000',
  totalQuantity: 2,
  hasStockWarning: false,
};

function dispatchPointer(el: Element, type: string, clientX: number, pointerId = 1) {
  const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
  Object.defineProperty(evt, 'pointerId', { value: pointerId });
  el.dispatchEvent(evt);
}

async function flushModalExit() {
  for (let i = 0; i < 15; i += 1) {
    if (!document.querySelector('[role="dialog"]')) return;
    await flush(50);
  }
}

beforeEach(() => {
  pushMock.mockReset();
  window.history.replaceState(null, '', '/');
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

describe('Wave rc2-7 — Popups, Coupons T&C Route & SwipeToConfirm Checkout', () => {
  it('Item #33: ProductDetailActions shows Thank you popup on Add-to-Cart success and suppresses it on 409/422 failure', async () => {
    let cartStatus = 200;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/auth/session')) return mockJson(sampleAuthUser);
        if (url.includes('/api/account/wishlist')) return mockJson({ items: [] });
        if (url.includes('/api/cart/items') && init?.method === 'POST') {
          if (cartStatus === 200) return mockJson(sampleCart);
          return mockJson({ error: 'WEEKLY_QUOTA_EXCEEDED', message: 'Weekly limit exceeded.' }, cartStatus);
        }
        return mockJson({});
      }),
    );

    render(
      <ProductDetailActions
        productId="p-1"
        slug="paracetamol-500mg"
        productName="Paracetamol 500mg"
        unitPriceIdr="15000"
        isObatKeras={false}
        availableStock={10}
      />,
    );
    await flush();

    // Error 409 -> NO Thank you popup
    cartStatus = 409;
    const addBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add to Cart'),
    )!;
    act(() => addBtn.click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('Weekly limit exceeded');

    // Error 422 -> NO Thank you popup
    cartStatus = 422;
    act(() => addBtn.click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // Success 200 -> Thank you popup with product name, quantity, Continue Shopping & View Cart
    cartStatus = 200;
    act(() => addBtn.click());
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('Thank you');
    expect(dialog?.textContent).toContain('Paracetamol 500mg');
    expect(dialog?.textContent).toContain('Continue Shopping');
    const viewCartLink = dialog?.querySelector<HTMLAnchorElement>('a[href="/cart"]');
    expect(viewCartLink?.textContent).toContain('View Cart');
  });

  it('Item #33 & #34: PharmacyCatalogClient shows Thank you popup on cart add and Success popup on wishlist add/remove', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/auth/session')) return mockJson(sampleAuthUser);
        if (url.includes('/api/account/wishlist') && init?.method === 'POST') return mockJson({ ok: true });
        if (url.includes('/api/account/wishlist/') && init?.method === 'DELETE') return mockJson({ ok: true });
        if (url.includes('/api/account/wishlist')) return mockJson({ items: [] });
        if (url.includes('/api/cart/items') && init?.method === 'POST') return mockJson(sampleCart);
        return mockJson({});
      }),
    );

    render(
      <PharmacyCatalogClient
        initialData={{
          items: [
            {
              id: 'p-1',
              slug: 'paracetamol-500mg',
              name: 'Paracetamol 500mg',
              priceIdr: '15000',
              bpomNie: 'DBL1234567890A1',
              bpomVerified: true,
              cpobCertRef: 'CPOB-1',
              avgRating: 4.8,
              reviewCount: 10,
              category: { slug: 'pain', name: 'Pain Relief' },
              classification: { code: 'OBAT_BEBAS', label: 'Obat Bebas' },
              dosageForm: { bpomCode: 'TB', name: 'Tablet' },
              manufacturer: { companyName: 'Kimia Farma', city: 'Jakarta', country: 'ID' },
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

    // Wishlist Add -> Toast notification (Wave rc3-3 Item #11 overrides rc2-7 popup on Wishlist)
    const wishBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="Save Paracetamol"]')!;
    act(() => wishBtn.click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    let toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(
      toasts.some(
        (t) =>
          t.getAttribute('data-toast-variant') === 'success' &&
          t.textContent?.includes('Paracetamol 500mg'),
      ),
    ).toBe(true);

    // Wishlist Remove -> Toast notification
    const removeWishBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="Remove Paracetamol"]')!;
    act(() => removeWishBtn.click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(
      toasts.some(
        (t) =>
          t.getAttribute('data-toast-variant') === 'success' &&
          t.textContent?.toLowerCase().includes('removed'),
      ),
    ).toBe(true);

    // Add to Cart -> Thank you popup (preserved)
    const addBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add to Cart'),
    )!;
    act(() => addBtn.click());
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Thank you');
    expect(dialog?.textContent).toContain('Paracetamol 500mg');
  });

  it('Item #34 (rc3-3 Item #11 override): WishlistPage fires error toast on API error and success toast on remove without FeedbackPopupModal', async () => {
    let deleteOk = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/account/wishlist/') && init?.method === 'DELETE') {
          return deleteOk
            ? mockJson({ ok: true })
            : mockJson({ error: 'SERVER_ERROR', message: 'Failed to remove' }, 500);
        }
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
              savedAt: new Date().toISOString(),
            },
          ],
        });
      }),
    );

    render(<WishlistPage />);
    await flush();

    const removeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Remove Paracetamol 500mg from wishlist"]')!;
    act(() => removeBtn.click());
    await flush();
    let confirmBtn = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Remove Item'),
    ) as HTMLButtonElement;
    act(() => confirmBtn.click());
    await flushModalExit();
    // Error -> error toast, zero success toast, zero FeedbackPopupModal
    expect(container.textContent).toContain('Failed to remove');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    let toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.some((t) => t.getAttribute('data-toast-variant') === 'error')).toBe(true);

    // Retry with success -> success toast (no FeedbackPopupModal)
    deleteOk = true;
    act(() => removeBtn.click());
    await flush();
    confirmBtn = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Remove Item'),
    ) as HTMLButtonElement;
    act(() => confirmBtn.click());
    await flushModalExit();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    toasts = Array.from(document.querySelectorAll('[data-testid="cf-toast"]'));
    expect(
      toasts.some(
        (t) =>
          t.getAttribute('data-toast-variant') === 'success' &&
          t.textContent?.toLowerCase().includes('removed'),
      ),
    ).toBe(true);
  });

  it('Item #38: Checkout disables SwipeToConfirm with clear reason when preconditions fail', async () => {
    const orderCalls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/auth/session')) return mockJson(sampleAuthUser);
        if (url.includes('/api/cart')) {
          return mockJson({
            ...sampleCart,
            items: [
              {
                ...sampleCart.items[0]!,
                isObatTerbatas: true,
                quantity: 3,
                weeklyQuotaLimit: 2,
                weeklyQuotaRemaining: 1,
              },
            ],
          });
        }
        if (url.includes('/api/account/addresses')) return mockJson({ items: [] });
        if (url.includes('/api/account/wallets')) return mockJson({ items: [] });
        if (url.includes('/api/checkout/shipping-rates')) {
          return mockJson({
            options: [
              {
                code: 'CLINIC_SELF_PICKUP',
                providerSlot: 'CLINIC_SELF_PICKUP',
                courierCode: 'CF-PICKUP',
                label: 'Clinic Fourteens Self-Pickup',
                description: 'Pick up at clinic',
                etaLabel: 'Ready in 1-2 hours',
                feeIdr: '0',
                available: true,
                unavailableReason: null,
              },
            ],
          });
        }
        if (url.includes('/api/checkout/orders') && init?.method === 'POST') {
          orderCalls.push(url);
        }
        return mockJson({});
      }),
    );

    render(<CheckoutPage />);
    await flush();

    const slider = container.querySelector<HTMLElement>('[role="slider"]')!;
    expect(slider.getAttribute('aria-disabled')).toBe('true');
    expect(container.textContent).toContain('Weekly limit exceeded');

    act(() => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    await flush();
    expect(orderCalls).toHaveLength(0);
  });

  it('Item #35 & #37: Cart opens customer Confirm/Cancel modal before checkout, prefills ?coupon=, and links to /cart/coupons in a new tab', async () => {
    window.history.replaceState(null, '', '/cart?coupon=SEHATOTC10');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/auth/session')) return mockJson(sampleAuthUser);
        if (url.includes('/api/cart')) {
          return mockJson({ ...sampleCart, appliedCoupon: null, couponDiscountIdr: '0', grandSubtotalIdr: '30000' });
        }
        return mockJson({});
      }),
    );

    render(<CartPage />);
    await flush();

    // ?coupon= prefill
    const couponInput = container.querySelector<HTMLInputElement>('#otc-coupon-input');
    expect(couponInput?.value).toBe('SEHATOTC10');

    // New-tab Coupons T&C link
    const termsLink = container.querySelector<HTMLAnchorElement>('a[href="/cart/coupons"]');
    expect(termsLink).toBeTruthy();
    expect(termsLink?.getAttribute('target')).toBe('_blank');
    expect(termsLink?.getAttribute('rel')).toContain('noopener');
    expect(termsLink?.getAttribute('rel')).toContain('noreferrer');

    // Proceed to Checkout opens customer-tier Confirm/Cancel modal (no typed phrase input)
    const proceedBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Proceed to Checkout'),
    )!;
    act(() => proceedBtn.click());
    await flush();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('input[type="text"]')).toBeNull();
    expect(dialog.textContent).toContain('2 unit');
    expect(dialog.textContent).toContain('Obat Bebas Terbatas');

    // Cancel keeps user on /cart
    const cancelBtn = [...dialog.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Cancel'),
    )!;
    act(() => cancelBtn.click());
    await flushModalExit();
    expect(pushMock).not.toHaveBeenCalled();

    // Confirm navigates to /checkout
    act(() => proceedBtn.click());
    await flush();
    const confirmBtn = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Confirm'),
    ) as HTMLButtonElement;
    act(() => confirmBtn.click());
    await flush();
    expect(pushMock).toHaveBeenCalledWith('/checkout');
  });

  it('Item #37: CouponsTermsPage renders active OTC coupons, T&C checklist, Copy Code feedback, and /cart?coupon= link', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/public/coupons')) {
          return mockJson({
            items: [
              {
                code: 'SEHATOTC10',
                scope: 'OTC_ONLY',
                discountType: 'PERCENTAGE',
                discountValue: '10',
                minOtcSpendIdr: '50000',
                maxDiscountIdr: '50000',
                startsAt: '2026-12-01T00:00:00.000Z',
                endsAt: '2027-03-31T23:59:59.000Z',
                startsAtWib: '01 Dec 2026, 07:00 WIB',
                endsAtWib: '01 Apr 2027, 06:59 WIB',
                perUserLimit: 1,
                usageLimit: 500,
                remainingCount: 498,
                isAvailable: true,
                terms: ['Valid for OTC medicines only.', 'Maximum 1 coupon per order.'],
              },
            ],
          });
        }
        return mockJson({});
      }),
    );

    render(<CouponsTermsPage />);
    await flush();

    expect(container.textContent).toContain('SEHATOTC10');
    expect(container.textContent).toContain('OTC Only — Single Coupon');
    expect(container.textContent).toContain('Valid for OTC medicines only.');
    expect(container.querySelector('a[href="/cart?coupon=SEHATOTC10"]')).toBeTruthy();
    expect(container.querySelector('a[href="/cart"]')).toBeTruthy();

    const copyBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Copy Code'),
    )!;
    act(() => copyBtn.click());
    await flush();
    expect(writeText).toHaveBeenCalledWith('SEHATOTC10');
    expect(container.textContent).toContain('Copied');
  });

  it('Item #36 & #38: Checkout uses ONLY SwipeToConfirm (no Place Order button), enforces 90% threshold, End key, error reset + Idempotency-Key reuse, and Thank you popup', async () => {
    const orderCalls: Array<{ key: string | null }> = [];
    let shouldFailNext = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/auth/session')) return mockJson(sampleAuthUser);
        if (url.includes('/api/cart')) return mockJson(sampleCart);
        if (url.includes('/api/account/addresses')) return mockJson({ items: [] });
        if (url.includes('/api/account/wallets')) return mockJson({ items: [] });
        if (url.includes('/api/checkout/shipping-rates')) {
          return mockJson({
            options: [
              {
                code: 'CLINIC_SELF_PICKUP',
                providerSlot: 'CLINIC_SELF_PICKUP',
                courierCode: 'CF-PICKUP',
                label: 'Clinic Fourteens Self-Pickup',
                description: 'Pick up at clinic',
                etaLabel: 'Ready in 1-2 hours',
                feeIdr: '0',
                available: true,
                unavailableReason: null,
              },
            ],
          });
        }
        if (url.includes('/api/checkout/orders') && init?.method === 'POST') {
          const headers = new Headers(init.headers);
          orderCalls.push({ key: headers.get('Idempotency-Key') });
          if (shouldFailNext) {
            shouldFailNext = false;
            return mockJson({ error: 'VALIDATION_ERROR', message: 'Temporary stock hold failure.' }, 422);
          }
          return mockJson({
            order: { id: 'ord-999', orderRef: 'ORD-20261231-ABC123' },
            payment: { id: 'pay-999' },
            paymentInstruction: {
              kind: 'QRIS',
              method: 'QRIS',
              amountIdr: '27000',
              orderRef: 'ORD-20261231-ABC123',
              providerLabel: 'QRIS Instant',
              instructions: 'Scan QRIS to pay.',
            },
          });
        }
        return mockJson({});
      }),
    );

    render(<CheckoutPage />);
    await flush();

    // Must NOT have a clickable "Place Order & Pay" button
    const payButtons = [...container.querySelectorAll('button')].filter((b) =>
      b.textContent?.includes('Place Order'),
    );
    expect(payButtons).toHaveLength(0);

    const slider = container.querySelector<HTMLElement>('[role="slider"]')!;
    expect(slider).toBeTruthy();
    expect(slider.getAttribute('aria-label')).toContain('Place Order & Pay');

    // Mock track geometry (width = 200px)
    const track = slider.parentElement!;
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 200,
      bottom: 52,
      width: 200,
      height: 52,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 44,
      bottom: 44,
      width: 44,
      height: 44,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Drag to ~50% (< 90%) -> snaps back, NO API call
    act(() => {
      dispatchPointer(slider, 'pointerdown', 0);
      dispatchPointer(slider, 'pointermove', 75);
      dispatchPointer(slider, 'pointerup', 75);
    });
    await flush();
    expect(orderCalls).toHaveLength(0);
    expect(slider.getAttribute('aria-valuenow')).toBe('0');

    // Drag >= 90% -> triggers ONCE, API fails -> resets slider to 0% cleanly
    act(() => {
      dispatchPointer(slider, 'pointerdown', 0);
      dispatchPointer(slider, 'pointermove', 160);
      dispatchPointer(slider, 'pointerup', 160);
    });
    await flush();
    expect(orderCalls).toHaveLength(1);
    expect(orderCalls[0]!.key).toBeTruthy();
    expect(container.textContent).toContain('Temporary stock hold failure.');
    expect(slider.getAttribute('aria-valuenow')).toBe('0');

    // Keyboard End triggers retry with SAME Idempotency-Key -> succeeds -> opens Thank you popup!
    act(() => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    await flush();
    expect(orderCalls).toHaveLength(2);
    expect(orderCalls[1]!.key).toBe(orderCalls[0]!.key);

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('Thank you');
    expect(dialog?.textContent).toContain('ORD-20261231-ABC123');
    expect(dialog?.querySelector('a[href="/account/orders/ord-999"]')).toBeTruthy();
    expect(dialog?.querySelector('a[href="/account/orders"]')).toBeTruthy();
  });
});
