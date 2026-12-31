'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Tag,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { StorefrontShell } from '@/components/layout/StorefrontShell';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { PublicCouponItem, PublicCouponsResponse } from '@/lib/pharmacy-api';

function formatDiscountHeadline(coupon: PublicCouponItem): string {
  if (coupon.discountType === 'PERCENTAGE') {
    const base = `${coupon.discountValue}% Off OTC`;
    if (coupon.maxDiscountIdr) {
      return `${base} (up to ${formatIdr(coupon.maxDiscountIdr)})`;
    }
    return base;
  }
  return `${formatIdr(coupon.discountValue)} Off OTC`;
}

export default function CouponsTermsPage() {
  const [items, setItems] = useState<PublicCouponItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const loadCoupons = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const res = await apiRequest<PublicCouponsResponse>('/api/public/coupons');
    setLoading(false);
    if (!res.ok || !res.data) {
      setApiError(res.message ?? 'Unable to load active coupon terms right now.');
      return;
    }
    setItems(res.data.items);
  }, []);

  useEffect(() => {
    void loadCoupons();
  }, [loadCoupons]);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
      }, 2000);
    } catch {
      setCopiedCode(null);
    }
  };

  return (
    <StorefrontShell>
      <div className="mx-auto w-full max-w-[1000px] px-4 pb-14 pt-8 sm:px-6">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-cf-muted">
          <Link href="/" className="no-underline hover:text-cf-navy hover:no-underline">
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <Link href="/cart" className="no-underline hover:text-cf-navy hover:no-underline">
            Cart
          </Link>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-medium text-cf-ink">Coupon Terms &amp; Conditions</span>
        </nav>

        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-cf-ink">
              OTC Coupon Terms &amp; Conditions
            </h1>
            <p className="mt-1 text-sm text-cf-muted">
              Active pharmacy coupons apply strictly to OTC medicines (Obat Bebas and Obat Bebas
              Terbatas). Maximum 1 coupon per order.
            </p>
          </div>

          <Link
            href="/cart"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy no-underline transition-colors duration-micro hover:bg-cf-cyan/50 hover:no-underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Return to Cart</span>
          </Link>
        </div>

        <div className="mt-6">
          {apiError ? (
            <ApiErrorBanner message={apiError} onRetry={() => void loadCoupons()} />
          ) : loading ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <LoadingSkeleton heightClass="h-72" label="Loading coupon terms" />
              <LoadingSkeleton heightClass="h-72" label="Loading coupon terms" />
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Tag className="h-5 w-5" aria-hidden="true" />}
              title="No active OTC coupons right now"
              description="Check back later for verified pharmacy promotions applicable to OTC items."
              action={
                <Link
                  href="/cart"
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
                >
                  Return to Cart
                </Link>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {items.map((coupon) => {
                const isCopied = copiedCode === coupon.code;
                return (
                  <article
                    key={coupon.code}
                    className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#14532D]">
                          <Tag className="h-3 w-3" aria-hidden="true" />
                          <span>OTC Only — Single Coupon</span>
                        </span>
                        <span className="font-mono text-[11px] font-medium text-cf-muted tabular-nums">
                          {coupon.remainingCount} left
                        </span>
                      </div>

                      <h2 className="mt-3 font-display text-lg font-bold text-cf-ink">
                        {formatDiscountHeadline(coupon)}
                      </h2>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-cf-border-strong bg-white px-3.5 py-2.5">
                        <span className="font-mono text-sm font-bold tracking-wider text-cf-navy">
                          {coupon.code}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(coupon.code)}
                          className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-surface px-3 py-1 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60"
                        >
                          {isCopied ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copy Code</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="mt-3 flex items-start gap-2 rounded-md bg-cf-cyan/45 px-3 py-2 text-[11px] text-cf-navy">
                        <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {coupon.startsAtWib ? coupon.startsAtWib : 'Active now'}
                          {' — '}
                          {coupon.endsAtWib ? coupon.endsAtWib : 'Until quota reached'}
                        </span>
                      </div>

                      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-cf-muted">
                        Terms &amp; Conditions
                      </h3>
                      <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-cf-ink">
                        {coupon.terms.map((term) => (
                          <li key={term} className="flex items-start gap-2">
                            <CheckCircle2
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#15803D]"
                              aria-hidden="true"
                            />
                            <span>{term}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-cf-border pt-4">
                      <span className="text-[11px] text-cf-muted">
                        Min OTC spend:{' '}
                        <strong className="font-mono text-cf-ink tabular-nums">
                          {BigInt(coupon.minOtcSpendIdr) > 0n
                            ? formatIdr(coupon.minOtcSpendIdr)
                            : 'Rp 0'}
                        </strong>
                      </span>
                      <Link
                        href={`/cart?coupon=${encodeURIComponent(coupon.code)}`}
                        className="inline-flex items-center justify-center rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy no-underline transition-colors duration-micro hover:bg-cf-sky-hover hover:no-underline"
                      >
                        Apply in Cart
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </StorefrontShell>
  );
}
