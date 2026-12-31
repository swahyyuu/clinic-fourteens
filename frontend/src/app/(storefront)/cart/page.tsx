'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  AlertTriangle,
  ChevronRight,
  ExternalLink,
  Loader2,
  Minus,
  Pill,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { StorefrontShell } from '@/components/layout/StorefrontShell';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser } from '@/lib/auth-api';
import { emitCartUpdated, type CartLineItem, type CartResponse } from '@/lib/pharmacy-api';

export default function CartPage() {
  const router = useRouter();
  const [authState, setAuthState] = useState<'checking' | 'guest' | 'authed'>('checking');
  const [cart, setCart] = useState<CartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<CartLineItem | null>(null);
  const [clearCartOpen, setClearCartOpen] = useState(false);
  const [proceedConfirmOpen, setProceedConfirmOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadCart = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const user = await fetchCurrentUser();
    if (!user) {
      setAuthState('guest');
      setLoading(false);
      return;
    }
    setAuthState('authed');
    const res = await apiRequest<CartResponse>('/api/cart');
    setLoading(false);
    if (!res.ok || !res.data) {
      setApiError(res.message ?? 'Unable to load your shopping cart.');
      return;
    }
    setCart(res.data);
    emitCartUpdated(res.data.totalQuantity);
  }, []);

  useEffect(() => {
    void loadCart();
  }, [loadCart]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = new URLSearchParams(window.location.search).get('coupon');
    if (!raw) return;
    const cleaned = raw.replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, 32);
    if (cleaned.length >= 3) {
      setCouponInput(cleaned);
    }
  }, []);

  const checkoutImpactSummary = useMemo(() => {
    if (!cart) return [];
    const lines = [
      `Items: ${cart.totalQuantity} unit(s) across ${cart.items.length} product line(s)`,
      `Subtotal: ${formatIdr(cart.grandSubtotalIdr)}`,
    ];
    if (cart.appliedCoupon && BigInt(cart.couponDiscountIdr) > 0n) {
      lines.push(
        `Coupon (${cart.appliedCoupon.code}): -${formatIdr(cart.couponDiscountIdr)} (OTC only)`,
      );
    }
    if (cart.items.some((item) => item.isObatKeras)) {
      lines.push(
        'Obat Keras reminder: Requires your verified E-Prescription and KYC before pickup or online checkout.',
      );
    }
    if (cart.items.some((item) => item.isObatTerbatas)) {
      lines.push(
        'Obat Bebas Terbatas reminder: Weekly unit purchase limits apply per customer account.',
      );
    }
    return lines;
  }, [cart]);

  const handleUpdateQty = async (item: CartLineItem, nextQty: number) => {
    setValidationError(null);
    setFeedback(null);
    if (nextQty < 1) return;
    setBusyItemId(item.itemId);
    const res = await apiRequest<CartResponse>(`/api/cart/items/${item.itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity: nextQty }),
    });
    setBusyItemId(null);
    if (!res.ok || !res.data) {
      setValidationError(res.message ?? 'Could not update item quantity.');
      return;
    }
    setCart(res.data);
    emitCartUpdated(res.data.totalQuantity);
  };

  const handleApplyCoupon = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);
    setFeedback(null);
    const code = couponInput.trim().toUpperCase();
    if (code.length < 3) {
      setValidationError('Enter a valid OTC coupon code (3–32 characters).');
      return;
    }
    setCouponBusy(true);
    const res = await apiRequest<CartResponse>('/api/cart/coupon', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    setCouponBusy(false);
    if (!res.ok || !res.data) {
      setValidationError(res.message ?? 'Coupon could not be applied.');
      return;
    }
    setCart(res.data);
    setCouponInput('');
    setFeedback(`Coupon ${res.data.appliedCoupon?.code ?? code} applied to OTC items.`);
  };

  const handleRemoveCoupon = async () => {
    setValidationError(null);
    setFeedback(null);
    setCouponBusy(true);
    const res = await apiRequest<CartResponse>('/api/cart/coupon', { method: 'DELETE' });
    setCouponBusy(false);
    if (!res.ok || !res.data) {
      setValidationError(res.message ?? 'Could not remove coupon.');
      return;
    }
    setCart(res.data);
    setFeedback('Coupon removed from cart.');
  };

  const confirmRemoveItem = async () => {
    if (!removeTarget) return;
    setConfirmBusy(true);
    setValidationError(null);
    const res = await apiRequest<CartResponse>(`/api/cart/items/${removeTarget.itemId}`, {
      method: 'DELETE',
    });
    setConfirmBusy(false);
    if (!res.ok || !res.data) {
      setValidationError(res.message ?? 'Could not remove item from cart.');
      setRemoveTarget(null);
      return;
    }
    setCart(res.data);
    emitCartUpdated(res.data.totalQuantity);
    setFeedback(`Removed ${removeTarget.name} from your cart.`);
    setRemoveTarget(null);
  };

  const confirmClearCart = async () => {
    setConfirmBusy(true);
    setValidationError(null);
    const res = await apiRequest<CartResponse>('/api/cart', { method: 'DELETE' });
    setConfirmBusy(false);
    if (!res.ok || !res.data) {
      setValidationError(res.message ?? 'Could not clear your cart.');
      setClearCartOpen(false);
      return;
    }
    setCart(res.data);
    emitCartUpdated(0);
    setFeedback('Your cart has been cleared.');
    setClearCartOpen(false);
  };

  return (
    <StorefrontShell>
      <div className="mx-auto w-full max-w-[1200px] px-4 pb-14 pt-8 sm:px-6">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-cf-muted">
          <Link href="/" className="hover:text-cf-navy">
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <Link href="/pharmacy" className="hover:text-cf-navy">
            Pharmacy Catalog
          </Link>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-medium text-cf-ink">Shopping Cart</span>
        </nav>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-cf-ink">
              Shopping Cart
            </h1>
            <p className="mt-1 text-sm text-cf-muted">
              Server-validated IDR pricing and unexpired FEFO stock checks.
            </p>
          </div>
          {cart && cart.items.length > 0 ? (
            <button
              type="button"
              onClick={() => setClearCartOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-pill border border-[#FECACA] bg-white px-4 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear Cart</span>
            </button>
          ) : null}
        </div>

        <div className="mt-6">
          {authState === 'guest' ? (
            <PermissionGuardState
              title="Sign in to view your cart"
              description="Your pharmacy cart is securely stored per account with live unexpired batch validation."
              action={
                <Link
                  href="/login?next=/cart"
                  className="rounded-pill bg-cf-sky px-6 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  Sign In
                </Link>
              }
            />
          ) : apiError ? (
            <ApiErrorBanner message={apiError} onRetry={() => void loadCart()} />
          ) : loading || !cart ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-8">
                <LoadingSkeleton heightClass="h-28" label="Loading cart item" />
                <LoadingSkeleton heightClass="h-28" label="Loading cart item" />
              </div>
              <div className="lg:col-span-4">
                <LoadingSkeleton heightClass="h-64" label="Loading order summary" />
              </div>
            </div>
          ) : cart.items.length === 0 ? (
            <EmptyState
              icon={<ShoppingCart className="h-5 w-5" aria-hidden="true" />}
              title="Your cart is empty"
              description="Add BPOM-verified OTC medicines from the Pharmacy Catalog to get started."
              action={
                <Link
                  href="/pharmacy"
                  className="rounded-pill bg-cf-sky px-6 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  Browse Pharmacy Catalog
                </Link>
              }
            />
          ) : (
            <div className="space-y-4">
              {cart.hasStockWarning ? (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-[#F5C690] bg-cf-apricot px-4 py-3 text-xs font-medium text-cf-umber"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    One or more items have limited or expired FEFO stock. Adjust quantities or
                    remove unavailable items before proceeding.
                  </span>
                </div>
              ) : null}

              {validationError ? <ValidationErrorBanner message={validationError} /> : null}
              {cart.couponWarning ? <ValidationErrorBanner message={cart.couponWarning} /> : null}
              {feedback ? (
                <div
                  role="status"
                  className="rounded-md border border-cf-border bg-cf-cyan/60 px-4 py-2.5 text-xs font-medium text-cf-navy"
                >
                  {feedback}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <ul className="space-y-3 lg:col-span-8" aria-label="Cart items">
                  {cart.items.map((item) => {
                    const isBusy = busyItemId === item.itemId;
                    return (
                      <li
                        key={item.itemId}
                        className="flex flex-col gap-4 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex items-start gap-3.5">
                          <Link
                            href={`/pharmacy/${item.slug}`}
                            aria-label={`View ${item.name}`}
                            className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-cf-border bg-cf-cyan/60 text-cf-navy"
                          >
                            <Pill className="h-6 w-6" aria-hidden="true" />
                          </Link>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <GolonganObatBadge classification={item.classification.code} compact />
                              {item.isRxLocked ? (
                                <span className="rounded-pill bg-cf-apricot px-2 py-0.5 text-[10px] font-semibold text-cf-umber">
                                  E-Prescription Locked
                                </span>
                              ) : null}
                            </div>
                            <Link
                              href={`/pharmacy/${item.slug}`}
                              className="mt-1 block font-display text-base font-semibold text-cf-ink hover:text-cf-navy hover:underline"
                            >
                              {item.name}
                            </Link>
                            <p className="text-xs text-cf-muted">
                              {item.manufacturerName} · {item.dosageForm}
                            </p>
                            <p className="mt-1 font-mono text-xs text-cf-muted tabular-nums">
                              {formatIdr(item.unitPriceIdr)} each · {item.availableFefoStock}{' '}
                              unexpired available
                            </p>
                            {item.isObatTerbatas &&
                            typeof item.weeklyQuotaLimit === 'number' &&
                            typeof item.weeklyQuotaRemaining === 'number' ? (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                                <span className="rounded-pill bg-[#DBEAFE] px-2 py-0.5 font-semibold text-[#1E3A8A] tabular-nums">
                                  {item.weeklyQuotaRemaining} of {item.weeklyQuotaLimit} remaining this week
                                </span>
                                <Link
                                  href="/doctors"
                                  className="font-semibold text-[#15803D] no-underline hover:text-[#14532D] hover:no-underline"
                                >
                                  Need more? Book Clinic Visit
                                </Link>
                              </div>
                            ) : null}
                            {item.stockWarning === 'OUT_OF_STOCK' ? (
                              <p className="mt-1 text-xs font-semibold text-cf-danger">
                                Currently out of unexpired stock. Remove this item to continue.
                              </p>
                            ) : item.stockWarning === 'EXCEEDS_AVAILABLE' ? (
                              <p className="mt-1 text-xs font-semibold text-cf-umber">
                                Stock dropped to {item.availableFefoStock}. Reduce quantity to match
                                available stock.
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-col sm:items-end">
                          <span className="font-mono text-base font-bold text-cf-ink tabular-nums">
                            {formatIdr(item.lineTotalIdr)}
                          </span>

                          <div className="flex items-center gap-2">
                            <div className="inline-flex items-center rounded-pill border border-cf-border-strong bg-white">
                              <button
                                type="button"
                                aria-label={`Decrease quantity of ${item.name}`}
                                disabled={item.quantity <= 1 || isBusy}
                                onClick={() => void handleUpdateQty(item, item.quantity - 1)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-l-pill text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-40"
                              >
                                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <span
                                className="min-w-[2rem] text-center font-mono text-xs font-semibold text-cf-ink tabular-nums"
                                data-testid={`cart-qty-${item.slug}`}
                              >
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase quantity of ${item.name}`}
                                disabled={
                                  item.isRxLocked ||
                                  isBusy ||
                                  (item.isObatTerbatas &&
                                    typeof item.weeklyQuotaRemaining === 'number' &&
                                    item.quantity >= item.weeklyQuotaRemaining)
                                }
                                onClick={() => void handleUpdateQty(item, item.quantity + 1)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-r-pill text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-40"
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>

                            <button
                              type="button"
                              aria-label={`Remove ${item.name} from cart`}
                              disabled={isBusy}
                              onClick={() => setRemoveTarget(item)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#FECACA] bg-white text-cf-danger hover:bg-[#FEE2E2] disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {/* Summary & OTC-Only Coupon Panel */}
                <aside className="lg:col-span-4">
                  <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
                    <h2 className="font-display text-base font-bold text-cf-ink">Order Summary</h2>

                    {/* OTC-Only Single Coupon */}
                    <div className="mt-4 border-b border-cf-border pb-4">
                      <label
                        htmlFor="otc-coupon-input"
                        className="flex items-center gap-1.5 text-xs font-semibold text-cf-ink"
                      >
                        <Tag className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                        <span>OTC-Only Coupon (Max 1)</span>
                      </label>
                      {cart.appliedCoupon ? (
                        <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-cf-border bg-cf-cyan/60 px-3 py-2">
                          <div>
                            <p className="font-mono text-xs font-bold text-cf-navy">
                              {cart.appliedCoupon.code}
                            </p>
                            <p className="text-[11px] text-cf-muted">
                              OTC discount: -{formatIdr(cart.couponDiscountIdr)}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={couponBusy}
                            aria-label={`Remove coupon ${cart.appliedCoupon.code}`}
                            onClick={() => void handleRemoveCoupon()}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-cf-navy hover:bg-white disabled:opacity-50"
                          >
                            <X className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <form onSubmit={(e) => void handleApplyCoupon(e)} className="mt-2 flex gap-2">
                          <input
                            id="otc-coupon-input"
                            type="text"
                            maxLength={32}
                            value={couponInput}
                            onChange={(event) => setCouponInput(event.target.value.toUpperCase())}
                            placeholder="e.g. SEHATOTC10"
                            className="min-w-0 flex-1 rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs uppercase text-cf-ink placeholder:normal-case placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                          />
                          <button
                            type="submit"
                            disabled={couponBusy}
                            className="inline-flex shrink-0 items-center gap-1 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                          >
                            {couponBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : null}
                            <span>Apply</span>
                          </button>
                        </form>
                      )}
                      <p className="mt-1.5 text-[11px] text-cf-muted">
                        Applies strictly to OTC medicines; zero discount on Obat Keras items.
                      </p>
                      <Link
                        href="/cart/coupons"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-cf-navy no-underline transition-colors duration-micro hover:text-cf-ink hover:no-underline"
                      >
                        <span>View Coupon Terms &amp; Conditions</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </div>

                    <dl className="mt-4 space-y-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-cf-muted">OTC Subtotal</dt>
                        <dd className="font-mono font-medium text-cf-ink tabular-nums">
                          {formatIdr(cart.otcSubtotalIdr)}
                        </dd>
                      </div>
                      {BigInt(cart.rxSubtotalIdr) > 0n ? (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-cf-muted">E-Prescription Subtotal</dt>
                          <dd className="font-mono font-medium text-cf-ink tabular-nums">
                            {formatIdr(cart.rxSubtotalIdr)}
                          </dd>
                        </div>
                      ) : null}
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-cf-muted">Coupon Discount</dt>
                        <dd className="font-mono font-medium text-[#15803D] tabular-nums">
                          -{formatIdr(cart.couponDiscountIdr)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-cf-border pt-3 text-base font-bold">
                        <dt className="text-cf-ink">Subtotal</dt>
                        <dd
                          className="font-mono text-cf-ink tabular-nums"
                          data-testid="cart-grand-subtotal"
                        >
                          {formatIdr(cart.grandSubtotalIdr)}
                        </dd>
                      </div>
                    </dl>

                    {cart.hasStockWarning ? (
                      <button
                        type="button"
                        disabled
                        className="mt-5 inline-flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-pill bg-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-600"
                      >
                        <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                        <span>Proceed to Checkout</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setProceedConfirmOpen(true)}
                        className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
                      >
                        <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                        <span>Proceed to Checkout</span>
                      </button>
                    )}
                  </div>
                </aside>
              </div>
            </div>
          )}
        </div>

        <CrudConfirmModal
          open={Boolean(removeTarget)}
          title="Remove Item from Cart"
          description={`Remove ${removeTarget?.name ?? 'this medicine'} from your shopping cart?`}
          mode="destructive"
          confirmLabel="Remove Item"
          loading={confirmBusy}
          onConfirm={() => void confirmRemoveItem()}
          onCancel={() => setRemoveTarget(null)}
        />

        <CrudConfirmModal
          open={clearCartOpen}
          title="Clear Shopping Cart"
          description={`Remove all ${cart?.items.length ?? 0} medicine lines and any applied coupon from your cart?`}
          mode="destructive"
          confirmLabel="Clear Cart"
          loading={confirmBusy}
          onConfirm={() => void confirmClearCart()}
          onCancel={() => setClearCartOpen(false)}
        />

        <CrudConfirmModal
          open={proceedConfirmOpen}
          title="Proceed to Checkout?"
          description="Confirm your cart summary below before continuing to delivery and payment selection."
          mode="customer"
          impactSummary={checkoutImpactSummary}
          confirmLabel="Confirm & Continue"
          cancelLabel="Cancel"
          onConfirm={() => {
            setProceedConfirmOpen(false);
            router.push('/checkout');
          }}
          onCancel={() => setProceedConfirmOpen(false)}
        />
      </div>
    </StorefrontShell>
  );
}
