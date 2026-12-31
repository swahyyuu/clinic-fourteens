'use client';

import { formatIdr, type PaymentMethod } from '@clinic-fourteens/shared';
import {
  AlertTriangle,
  ChevronRight,
  MapPin,
  ShieldAlert,
  ShoppingCart,
  Truck,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StorefrontShell } from '@/components/layout/StorefrontShell';
import { FeedbackPopupModal } from '@/components/ui/FeedbackPopupModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { PaymentSettlementPanel } from '@/components/ui/PaymentSettlementPanel';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { SwipeToConfirm } from '@/components/ui/SwipeToConfirm';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import {
  apiRequest,
  fetchCurrentUser,
  type LinkedWalletItem,
  type UserAddressItem,
} from '@/lib/auth-api';
import {
  emitCartUpdated,
  type CartResponse,
  type FulfillmentOptionCode,
  type PaymentInstruction,
  type ShippingRateOption,
} from '@/lib/pharmacy-api';

const STATIC_PAYMENT_METHODS: Array<{ method: PaymentMethod; label: string; group: string }> = [
  { method: 'QRIS', label: 'QRIS (Instant Scan)', group: 'Instant QR' },
  { method: 'BCA_VA', label: 'BCA Virtual Account', group: 'Bank Transfer (VA)' },
  { method: 'MANDIRI_VA', label: 'Mandiri Virtual Account', group: 'Bank Transfer (VA)' },
  { method: 'BNI_VA', label: 'BNI Virtual Account', group: 'Bank Transfer (VA)' },
  { method: 'BRI_VA', label: 'BRI Virtual Account', group: 'Bank Transfer (VA)' },
  { method: 'CARD', label: 'Credit / Debit Card', group: 'Card' },
];

export default function CheckoutPage() {
  const router = useRouter();
  const [authState, setAuthState] = useState<'checking' | 'guest' | 'authed'>('checking');
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [cart, setCart] = useState<CartResponse | null>(null);
  const [addresses, setAddresses] = useState<UserAddressItem[]>([]);
  const [wallets, setWallets] = useState<LinkedWalletItem[]>([]);
  const [shippingRates, setShippingRates] = useState<ShippingRateOption[]>([]);

  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentOptionCode>('CLINIC_SELF_PICKUP');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('QRIS');

  const [creating, setCreating] = useState(false);
  const [swipeResetSignal, setSwipeResetSignal] = useState(0);
  const [thankYouOpen, setThankYouOpen] = useState(false);

  const [createdPayment, setCreatedPayment] = useState<{
    orderId: string;
    orderRef: string;
    paymentId: string;
    instruction: PaymentInstruction;
  } | null>(null);

  // Single UUIDv4 Idempotency-Key per checkout attempt payload
  const attemptKeyRef = useRef<{ signature: string; key: string } | null>(null);

  const loadShippingRates = useCallback(async (addressId?: string) => {
    const res = await apiRequest<{ options: ShippingRateOption[] }>('/api/checkout/shipping-rates', {
      method: 'POST',
      body: JSON.stringify(addressId ? { addressId } : {}),
    });
    if (res.ok && res.data) {
      setShippingRates(res.data.options);
      setFulfillmentMode((prev) => {
        const match = res.data!.options.find((o) => o.code === prev && o.available);
        if (match) return prev;
        return 'CLINIC_SELF_PICKUP';
      });
    }
  }, []);

  const loadCheckoutData = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const user = await fetchCurrentUser();
    if (!user) {
      setAuthState('guest');
      setLoading(false);
      return;
    }
    setAuthState('authed');

    const [cartRes, addrRes, walletRes] = await Promise.all([
      apiRequest<CartResponse>('/api/cart'),
      apiRequest<{ items: UserAddressItem[] }>('/api/account/addresses'),
      apiRequest<{ items: LinkedWalletItem[] }>('/api/account/wallets'),
    ]);

    if (!cartRes.ok || !cartRes.data) {
      setApiError(cartRes.message ?? 'Unable to load your checkout details.');
      setLoading(false);
      return;
    }

    setCart(cartRes.data);
    emitCartUpdated(cartRes.data.totalQuantity);

    const addrList = addrRes.ok && addrRes.data ? addrRes.data.items : [];
    setAddresses(addrList);
    const defaultAddr = addrList.find((a) => a.isPrimary) ?? addrList[0];
    if (defaultAddr) {
      setSelectedAddressId(defaultAddr.id);
      await loadShippingRates(defaultAddr.id);
    } else {
      await loadShippingRates();
    }

    const walletList = walletRes.ok && walletRes.data ? walletRes.data.items : [];
    setWallets(walletList);
    setLoading(false);
  }, [loadShippingRates]);

  useEffect(() => {
    void loadCheckoutData();
  }, [loadCheckoutData]);

  const handleSelectAddress = async (addressId: string) => {
    setSelectedAddressId(addressId);
    setValidationError(null);
    await loadShippingRates(addressId);
  };

  const selectedRate = useMemo(
    () => shippingRates.find((r) => r.code === fulfillmentMode) ?? null,
    [shippingRates, fulfillmentMode],
  );

  const shippingFeeBigInt = useMemo(
    () => (selectedRate?.available ? BigInt(selectedRate.feeIdr) : 0n),
    [selectedRate],
  );

  const grandTotalBigInt = useMemo(() => {
    if (!cart) return 0n;
    return BigInt(cart.grandSubtotalIdr) + shippingFeeBigInt;
  }, [cart, shippingFeeBigInt]);

  const checkoutDisabledReason = useMemo(() => {
    if (!cart || cart.items.length === 0) return 'Your cart is empty.';
    if (cart.hasStockWarning) return 'Resolve stock warnings in your cart before checking out.';
    const missingRxItem = cart.items.find((item) => item.isObatKeras && !item.prescriptionId);
    if (missingRxItem) {
      return `Verified E-Prescription required for ${missingRxItem.name} before checkout.`;
    }
    const overQuotaItem = cart.items.find(
      (item) =>
        item.isObatTerbatas &&
        typeof item.weeklyQuotaRemaining === 'number' &&
        (item.weeklyQuotaRemaining <= 0 || item.quantity > item.weeklyQuotaRemaining),
    );
    if (overQuotaItem) {
      return `Weekly limit exceeded for ${overQuotaItem.name}. Reduce quantity in your cart before checking out.`;
    }
    if (fulfillmentMode !== 'CLINIC_SELF_PICKUP' && !selectedAddressId) {
      return 'Select a saved delivery address or switch to Clinic Self-Pickup.';
    }
    if (!selectedRate?.available) {
      return 'Selected fulfillment option is unavailable for this address.';
    }
    if (!paymentMethod) {
      return 'Select a payment method before confirming your order.';
    }
    return null;
  }, [cart, fulfillmentMode, selectedAddressId, selectedRate, paymentMethod]);

  const handleCreateOrder = async () => {
    if (checkoutDisabledReason) {
      setValidationError(checkoutDisabledReason);
      setSwipeResetSignal((n) => n + 1);
      return;
    }

    setCreating(true);
    setValidationError(null);

    const bodyObj = {
      fulfillmentMode,
      ...(fulfillmentMode !== 'CLINIC_SELF_PICKUP' ? { addressId: selectedAddressId } : {}),
      paymentMethod,
    };
    const signature = JSON.stringify(bodyObj);
    if (!attemptKeyRef.current || attemptKeyRef.current.signature !== signature) {
      attemptKeyRef.current = {
        signature,
        key:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : '00000000-0000-4000-8000-000000000002',
      };
    }

    let res: Awaited<
      ReturnType<
        typeof apiRequest<{
          order: { id: string; orderRef: string };
          payment: { id: string };
          paymentInstruction: PaymentInstruction;
        }>
      >
    >;
    try {
      res = await apiRequest<{
        order: { id: string; orderRef: string };
        payment: { id: string };
        paymentInstruction: PaymentInstruction;
      }>('/api/checkout/orders', {
        method: 'POST',
        headers: {
          'Idempotency-Key': attemptKeyRef.current.key,
        },
        body: JSON.stringify(bodyObj),
      });
    } catch {
      setCreating(false);
      setValidationError('Network error while creating your order. Please swipe again to retry.');
      setSwipeResetSignal((n) => n + 1);
      return;
    }

    setCreating(false);

    if (!res.ok || !res.data) {
      setValidationError(res.message ?? 'Could not create your order. Please try again.');
      setSwipeResetSignal((n) => n + 1);
      return;
    }

    attemptKeyRef.current = null;
    emitCartUpdated(0);
    setCreatedPayment({
      orderId: res.data.order.id,
      orderRef: res.data.order.orderRef,
      paymentId: res.data.payment.id,
      instruction: res.data.paymentInstruction,
    });
    setThankYouOpen(true);
  };

  return (
    <StorefrontShell>
      <div className="mx-auto w-full max-w-[1200px] px-4 pb-14 pt-8 sm:px-6">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-cf-muted">
          <Link href="/" className="hover:text-cf-navy">
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <Link href="/cart" className="hover:text-cf-navy">
            Cart
          </Link>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-medium text-cf-ink">Checkout</span>
        </nav>

        <h1 className="mt-3 font-display text-[28px] font-bold tracking-[-0.02em] text-cf-ink">
          Checkout
        </h1>
        <p className="mt-1 text-sm text-cf-muted">
          Choose fulfillment, review exact IDR totals, and complete payment with Paid Finality
          protection.
        </p>

        <div className="mt-6">
          {authState === 'guest' ? (
            <PermissionGuardState
              title="Sign in to check out"
              description="Orders, saved addresses, and linked Indonesian e-wallets require an authenticated account."
              action={
                <Link
                  href="/login?next=/checkout"
                  className="rounded-pill bg-cf-sky px-6 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  Sign In
                </Link>
              }
            />
          ) : apiError ? (
            <ApiErrorBanner message={apiError} onRetry={() => void loadCheckoutData()} />
          ) : loading ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-8">
                <LoadingSkeleton heightClass="h-44" label="Loading delivery options" />
                <LoadingSkeleton heightClass="h-48" label="Loading payment methods" />
              </div>
              <div className="lg:col-span-4">
                <LoadingSkeleton heightClass="h-72" label="Loading checkout summary" />
              </div>
            </div>
          ) : createdPayment ? (
            <div className="mx-auto max-w-xl space-y-4">
              <div
                role="status"
                className="rounded-lg border border-cf-border bg-cf-cyan/70 px-4 py-3 text-sm text-cf-navy"
              >
                Order <span className="font-mono font-bold">{createdPayment.orderRef}</span> is
                reserved for 24 hours. Complete payment below to begin fulfillment.
              </div>
              <PaymentSettlementPanel
                paymentId={createdPayment.paymentId}
                instruction={createdPayment.instruction}
                onSettled={(orderId) => {
                  router.push(`/account/orders/${orderId}`);
                }}
              />
              <div className="flex justify-center">
                <Link
                  href={`/account/orders/${createdPayment.orderId}`}
                  className="text-xs font-semibold text-cf-navy underline"
                >
                  Pay later from Order Detail (24h hold)
                </Link>
              </div>
            </div>
          ) : !cart || cart.items.length === 0 ? (
            <EmptyState
              icon={<ShoppingCart className="h-5 w-5" aria-hidden="true" />}
              title="Your cart is empty"
              description="Add verified medicines from the Pharmacy Catalog before checking out."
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
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-8">
                {validationError ? <ValidationErrorBanner message={validationError} /> : null}
                {cart.hasStockWarning ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-lg border border-[#F5C690] bg-cf-apricot px-4 py-3 text-xs font-medium text-cf-umber"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Some items in your cart exceed live unexpired stock.{' '}
                      <Link href="/cart" className="underline">
                        Return to Cart
                      </Link>{' '}
                      to adjust quantities.
                    </span>
                  </div>
                ) : null}

                {/* 1. Fulfillment Selector */}
                <section
                  aria-labelledby="fulfillment-heading"
                  className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
                >
                  <div className="flex items-center gap-2">
                    <Truck className="h-4 w-4 text-cf-navy" aria-hidden="true" />
                    <h2
                      id="fulfillment-heading"
                      className="font-display text-base font-bold text-cf-ink"
                    >
                      Fulfillment Method
                    </h2>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {shippingRates.map((rate) => {
                      const active = fulfillmentMode === rate.code;
                      return (
                        <label
                          key={rate.code}
                          className={`flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3.5 transition-colors duration-micro ${
                            !rate.available
                              ? 'cursor-not-allowed border-cf-border bg-slate-50 opacity-65'
                              : active
                                ? 'border-cf-navy bg-cf-cyan/50'
                                : 'border-cf-border bg-white hover:bg-cf-cyan/25'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <input
                              type="radio"
                              name="fulfillmentMode"
                              value={rate.code}
                              checked={active}
                              disabled={!rate.available}
                              onChange={() => setFulfillmentMode(rate.code)}
                              className="mt-1 h-4 w-4 accent-cf-navy"
                            />
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <ProviderLogoSlot provider={rate.logoObjectKey ?? rate.providerSlot} width={72} height={32} />
                                <span className="text-sm font-semibold text-cf-ink">
                                  {rate.label}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-cf-muted">{rate.description}</p>
                              <p className="mt-0.5 text-xs font-medium text-cf-navy">
                                {rate.available ? rate.etaLabel : rate.unavailableReason}
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-sm font-bold text-cf-ink tabular-nums">
                            {BigInt(rate.feeIdr) === 0n ? 'Rp 0' : formatIdr(rate.feeIdr)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </section>

                {/* 2. Delivery Address Picker (when courier selected) */}
                {fulfillmentMode !== 'CLINIC_SELF_PICKUP' ? (
                  <section
                    aria-labelledby="address-heading"
                    className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-cf-navy" aria-hidden="true" />
                        <h2
                          id="address-heading"
                          className="font-display text-base font-bold text-cf-ink"
                        >
                          Delivery Address
                        </h2>
                      </div>
                      <Link
                        href="/account/addresses"
                        className="text-xs font-semibold text-cf-navy hover:underline"
                      >
                        Manage Addresses
                      </Link>
                    </div>

                    {addresses.length === 0 ? (
                      <div className="mt-3 rounded-md border border-dashed border-cf-border-strong bg-white p-4 text-xs text-cf-muted">
                        No saved delivery addresses yet. Add one in{' '}
                        <Link href="/account/addresses" className="font-semibold text-cf-navy underline">
                          Addresses
                        </Link>{' '}
                        or choose Clinic Fourteens Self-Pickup (Rp 0).
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {addresses.map((addr) => {
                          const selected = selectedAddressId === addr.id;
                          return (
                            <label
                              key={addr.id}
                              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 ${
                                selected
                                  ? 'border-cf-navy bg-cf-cyan/50'
                                  : 'border-cf-border bg-white hover:bg-cf-cyan/25'
                              }`}
                            >
                              <input
                                type="radio"
                                name="addressId"
                                value={addr.id}
                                checked={selected}
                                onChange={() => void handleSelectAddress(addr.id)}
                                className="mt-1 h-4 w-4 accent-cf-navy"
                              />
                              <div className="min-w-0 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-cf-ink">{addr.label}</span>
                                  {addr.isPrimary ? (
                                    <span className="rounded-pill bg-cf-sky px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                                      Primary
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 font-medium text-cf-ink">
                                  {addr.recipientName} · {addr.recipientPhone}
                                </p>
                                <p className="mt-0.5 text-cf-muted">
                                  {addr.streetAddress}, {addr.district}, {addr.city},{' '}
                                  {addr.province} {addr.postalCode}
                                </p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </section>
                ) : null}

                {/* 3. Payment Method Selector */}
                <section
                  aria-labelledby="payment-method-heading"
                  className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
                >
                  <h2
                    id="payment-method-heading"
                    className="font-display text-base font-bold text-cf-ink"
                  >
                    Payment Method
                  </h2>

                  {wallets.length > 0 ? (
                    <div className="mt-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                        Linked E-Wallets
                      </p>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {wallets.map((wallet) => {
                          const active = paymentMethod === wallet.provider;
                          return (
                            <label
                              key={wallet.id}
                              className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-3 ${
                                active
                                  ? 'border-cf-navy bg-cf-cyan/50'
                                  : 'border-cf-border bg-white hover:bg-cf-cyan/25'
                              }`}
                            >
                              <div className="flex items-center gap-2.5">
                                <input
                                  type="radio"
                                  name="paymentMethod"
                                  value={wallet.provider}
                                  checked={active}
                                  onChange={() => setPaymentMethod(wallet.provider)}
                                  className="h-4 w-4 accent-cf-navy"
                                />
                                <ProviderLogoSlot provider={wallet.provider} width={68} height={32} />
                                <span className="font-mono text-xs text-cf-ink tabular-nums">
                                  {wallet.maskedPhone}
                                </span>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                      QRIS, Virtual Account &amp; Card
                    </p>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {STATIC_PAYMENT_METHODS.map((pm) => {
                        const active = paymentMethod === pm.method;
                        return (
                          <label
                            key={pm.method}
                            className={`flex cursor-pointer items-center gap-2.5 rounded-lg border p-3 ${
                              active
                                ? 'border-cf-navy bg-cf-cyan/50'
                                : 'border-cf-border bg-white hover:bg-cf-cyan/25'
                            }`}
                          >
                            <input
                              type="radio"
                              name="paymentMethod"
                              value={pm.method}
                              checked={active}
                              onChange={() => setPaymentMethod(pm.method)}
                              className="h-4 w-4 accent-cf-navy"
                            />
                            <ProviderLogoSlot provider={pm.method} width={68} height={32} />
                            <span className="text-xs font-medium text-cf-ink">{pm.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </section>
              </div>

              {/* Right Summary Column */}
              <aside className="lg:col-span-4">
                <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
                  <h2 className="font-display text-base font-bold text-cf-ink">Order Summary</h2>

                  <ul className="mt-3 space-y-2.5 border-b border-cf-border pb-3">
                    {cart.items.map((item) => (
                      <li key={item.itemId} className="flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-cf-ink">{item.name}</p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <GolonganObatBadge classification={item.classification.code} compact />
                            <span className="font-mono text-cf-muted tabular-nums">
                              x{item.quantity}
                            </span>
                            {item.isRxLocked ? (
                              <span className="rounded-pill bg-cf-apricot px-1.5 py-0.5 text-[10px] font-semibold text-cf-umber">
                                Rx
                              </span>
                            ) : null}
                            {item.isObatTerbatas &&
                            typeof item.weeklyQuotaLimit === 'number' &&
                            typeof item.weeklyQuotaRemaining === 'number' ? (
                              <span className="rounded-pill bg-[#DBEAFE] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E3A8A] tabular-nums">
                                {item.weeklyQuotaRemaining}/{item.weeklyQuotaLimit} left (7d)
                              </span>
                            ) : null}
                          </div>
                          {item.isObatTerbatas ? (
                            <Link
                              href="/doctors"
                              className="mt-1 inline-block text-[10px] font-semibold text-[#15803D] no-underline hover:text-[#14532D] hover:no-underline"
                            >
                              Need more? Book Clinic Visit
                            </Link>
                          ) : null}
                        </div>
                        <span className="shrink-0 font-mono font-semibold text-cf-ink tabular-nums">
                          {formatIdr(item.lineTotalIdr)}
                        </span>
                      </li>
                    ))}
                  </ul>

                  <dl className="mt-3 space-y-2 text-sm">
                    <div className="flex items-center justify-between">
                      <dt className="text-cf-muted">OTC Subtotal</dt>
                      <dd className="font-mono font-medium text-cf-ink tabular-nums">
                        {formatIdr(cart.otcSubtotalIdr)}
                      </dd>
                    </div>
                    {BigInt(cart.rxSubtotalIdr) > 0n ? (
                      <div className="flex items-center justify-between">
                        <dt className="text-cf-muted">E-Prescription Subtotal</dt>
                        <dd className="font-mono font-medium text-cf-ink tabular-nums">
                          {formatIdr(cart.rxSubtotalIdr)}
                        </dd>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between">
                      <dt className="text-cf-muted">
                        Coupon {cart.appliedCoupon ? `(${cart.appliedCoupon.code})` : ''}
                      </dt>
                      <dd className="font-mono font-medium text-[#15803D] tabular-nums">
                        -{formatIdr(cart.couponDiscountIdr)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-cf-muted">Shipping Fee</dt>
                      <dd className="font-mono font-medium text-cf-ink tabular-nums">
                        {shippingFeeBigInt === 0n ? 'Rp 0' : formatIdr(shippingFeeBigInt)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between border-t border-cf-border pt-3 text-base font-bold">
                      <dt className="text-cf-ink">Grand Total</dt>
                      <dd
                        data-testid="checkout-grand-total"
                        className="font-mono text-cf-ink tabular-nums"
                      >
                        {formatIdr(grandTotalBigInt)}
                      </dd>
                    </div>
                  </dl>

                  <div
                    role="note"
                    className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3 py-2 text-[11px] font-medium text-cf-umber"
                  >
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Orders cannot be cancelled or refunded once payment is completed.</span>
                  </div>

                  <div className="mt-4">
                    <SwipeToConfirm
                      label="Swipe to Place Order & Pay"
                      loadingLabel="Placing order..."
                      ariaLabel="Swipe right to Place Order & Pay"
                      disabled={Boolean(checkoutDisabledReason)}
                      disabledReason={checkoutDisabledReason}
                      isSubmitting={creating}
                      resetSignal={swipeResetSignal}
                      onConfirm={handleCreateOrder}
                    />
                  </div>
                </div>
              </aside>
            </div>
          )}
        </div>

        <FeedbackPopupModal
          open={Boolean(createdPayment) && thankYouOpen}
          variant="thank-you"
          title="Thank you!"
          description="Your order has been placed and stock is reserved for 24 hours. Complete your payment below or review your order anytime."
          details={
            createdPayment
              ? [
                  { label: 'Order Reference', value: createdPayment.orderRef, mono: true },
                  {
                    label: 'Total Amount',
                    value: formatIdr(createdPayment.instruction.amountIdr),
                    mono: true,
                  },
                  {
                    label: 'Payment Method',
                    value: createdPayment.instruction.providerLabel,
                  },
                  {
                    label: 'Status',
                    value: 'Awaiting Payment (24h Hold)',
                  },
                ]
              : []
          }
          primaryAction={
            createdPayment
              ? {
                  label: 'View Order Details',
                  href: `/account/orders/${createdPayment.orderId}`,
                }
              : undefined
          }
          secondaryAction={{
            label: 'Back to Orders',
            href: '/account/orders',
          }}
          onClose={() => setThankYouOpen(false)}
        />
      </div>
    </StorefrontShell>
  );
}
