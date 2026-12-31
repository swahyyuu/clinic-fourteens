'use client';

import {
  DRUG_CLASSIFICATIONS,
  ORDER_STATUSES,
  formatIdr,
  type DrugClassification,
  type OrderStatus,
} from '@clinic-fourteens/shared';
import { ChevronLeft, ChevronRight, ClipboardList, FileSignature } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  CompactFilterPanel,
  type FilterChipItem,
} from '@/components/ui/CompactFilterPanel';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { OrderSummaryItem } from '@/lib/pharmacy-api';

const DRUG_CLASS_LABELS: Record<DrugClassification, string> = {
  OBAT_BEBAS: 'Obat Bebas (OTC)',
  OBAT_BEBAS_TERBATAS: 'Obat Bebas Terbatas',
  OBAT_KERAS: 'Obat Keras (Rx)',
};

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Pending Payment',
  PAYMENT_EXPIRED: 'Payment Expired',
  CANCELLED_UNPAID: 'Cancelled (Unpaid)',
  PAID_PROCESSING: 'Paid & Processing',
  PACKING: 'Packing',
  SHIPPED: 'Shipped',
  READY_FOR_PICKUP: 'Ready for Pickup',
  DELIVERED: 'Delivered',
  COLLECTED: 'Collected',
  COMPLETED: 'Completed',
  DISPUTED: 'Disputed',
};

const STATUS_BADGE: Record<string, string> = {
  PENDING_PAYMENT: 'bg-cf-apricot text-cf-umber',
  PAYMENT_EXPIRED: 'bg-slate-200 text-slate-700',
  CANCELLED_UNPAID: 'bg-slate-200 text-slate-700',
  PAID_PROCESSING: 'bg-cf-sky text-cf-navy',
  PACKING: 'bg-cf-sky text-cf-navy',
  SHIPPED: 'bg-[#DBEAFE] text-[#1E3A8A]',
  READY_FOR_PICKUP: 'bg-[#DBEAFE] text-[#1E3A8A]',
  DELIVERED: 'bg-[#DCFCE7] text-[#14532D]',
  COLLECTED: 'bg-[#DCFCE7] text-[#14532D]',
  COMPLETED: 'bg-[#DCFCE7] text-[#14532D]',
  DISPUTED: 'bg-[#FEE2E2] text-[#7F1D1D]',
};

interface OrdersFilterState {
  classifications: string[];
  statuses: string[];
}

function parseListParam(raw: string | null, allowed: readonly string[]): string[] {
  if (!raw) return [];
  const allowedSet = new Set(allowed);
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((v) => v.trim().toUpperCase())
        .filter((v) => allowedSet.has(v)),
    ),
  );
}

function OrdersHistoryContent() {
  const searchParams = useSearchParams();

  const initialFilters = useMemo<OrdersFilterState>(
    () => ({
      classifications: parseListParam(searchParams.get('classification'), DRUG_CLASSIFICATIONS),
      statuses: parseListParam(searchParams.get('status'), ORDER_STATUSES),
    }),
    [],
  );
  const initialPage = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<OrdersFilterState>(initialFilters);
  const [draftFilters, setDraftFilters] = useState<OrdersFilterState>(initialFilters);
  const [page, setPage] = useState(initialPage);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [orders, setOrders] = useState<OrderSummaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const loadOrders = useCallback(async (filters: OrdersFilterState, nextPage: number) => {
    setLoading(true);
    setApiError(null);
    const params = new URLSearchParams();
    if (filters.classifications.length > 0) {
      params.set('classification', filters.classifications.join(','));
    }
    if (filters.statuses.length > 0) {
      params.set('status', filters.statuses.join(','));
    }
    params.set('page', String(nextPage));
    params.set('pageSize', '12');

    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams();
      if (filters.classifications.length > 0) {
        urlParams.set('classification', filters.classifications.join(','));
      }
      if (filters.statuses.length > 0) {
        urlParams.set('status', filters.statuses.join(','));
      }
      if (nextPage > 1) urlParams.set('page', String(nextPage));
      const nextUrl = urlParams.toString()
        ? `/account/orders?${urlParams.toString()}`
        : '/account/orders';
      window.history.replaceState(null, '', nextUrl);
    }

    const res = await apiRequest<{
      items: OrderSummaryItem[];
      pagination?: { page: number; pageSize: number; total: number; totalPages: number };
    }>(`/api/account/orders?${params.toString()}`);
    setLoading(false);
    if (!res.ok || !res.data) {
      setApiError(res.message ?? 'Unable to load your orders.');
      return;
    }
    setOrders(res.data.items);
    setTotal(res.data.pagination?.total ?? res.data.items.length);
    setTotalPages(res.data.pagination?.totalPages ?? 1);
  }, []);

  useEffect(() => {
    void loadOrders(appliedFilters, page);
  }, [appliedFilters, page, loadOrders]);

  const toggleDraftClass = (code: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      classifications: prev.classifications.includes(code)
        ? prev.classifications.filter((c) => c !== code)
        : [...prev.classifications, code],
    }));
  };

  const toggleDraftStatus = (status: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      statuses: prev.statuses.includes(status)
        ? prev.statuses.filter((s) => s !== status)
        : [...prev.statuses, status],
    }));
  };

  const handleApply = () => {
    setAppliedFilters(draftFilters);
    setPage(1);
    setFiltersOpen(false);
  };

  const handleClearAll = () => {
    const empty: OrdersFilterState = { classifications: [], statuses: [] };
    setDraftFilters(empty);
    setAppliedFilters(empty);
    setPage(1);
    setFiltersOpen(false);
  };

  const activeChips: FilterChipItem[] = [
    ...appliedFilters.classifications.map((code) => ({
      key: `class-${code}`,
      label: DRUG_CLASS_LABELS[code as DrugClassification] ?? code,
      onRemove: () => {
        const next = {
          ...appliedFilters,
          classifications: appliedFilters.classifications.filter((c) => c !== code),
        };
        setAppliedFilters(next);
        setDraftFilters(next);
        setPage(1);
      },
    })),
    ...appliedFilters.statuses.map((st) => ({
      key: `status-${st}`,
      label: ORDER_STATUS_LABELS[st as OrderStatus] ?? st,
      onRemove: () => {
        const next = {
          ...appliedFilters,
          statuses: appliedFilters.statuses.filter((s) => s !== st),
        };
        setAppliedFilters(next);
        setDraftFilters(next);
        setPage(1);
      },
    })),
  ];

  const activeCount = appliedFilters.classifications.length + appliedFilters.statuses.length;

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-cf-ink">Order History</h2>
            <p className="mt-1 text-sm text-cf-muted">
              Track pharmacy deliveries, Clinic Self-Pickup orders, and submit reviews once
              completed.
            </p>
          </div>
          {!loading ? (
            <span className="font-mono text-xs font-semibold text-cf-muted tabular-nums">
              {total} order{total === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>

        <div className="mt-4">
          <CompactFilterPanel
            open={filtersOpen}
            onToggleOpen={() => {
              if (!filtersOpen) setDraftFilters(appliedFilters);
              setFiltersOpen((v) => !v);
            }}
            onClose={() => {
              setDraftFilters(appliedFilters);
              setFiltersOpen(false);
            }}
            onApply={handleApply}
            onClearAll={handleClearAll}
            activeCount={activeCount}
            chips={activeChips}
            ariaLabel="Order filters"
            groups={[
              {
                id: 'order-category',
                legend: 'Category (Drug Classification)',
                options: DRUG_CLASSIFICATIONS.map((c) => ({
                  value: c,
                  label: DRUG_CLASS_LABELS[c],
                })),
                selected: draftFilters.classifications,
                onToggle: toggleDraftClass,
              },
              {
                id: 'order-status',
                legend: 'Order Status',
                options: ORDER_STATUSES.map((s) => ({
                  value: s,
                  label: ORDER_STATUS_LABELS[s],
                })),
                selected: draftFilters.statuses,
                onToggle: toggleDraftStatus,
              },
            ]}
          />
        </div>
      </div>

      {apiError ? (
        <ApiErrorBanner message={apiError} onRetry={() => void loadOrders(appliedFilters, page)} />
      ) : loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-24" label="Loading order" />
          <LoadingSkeleton heightClass="h-24" label="Loading order" />
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-5 w-5" aria-hidden="true" />}
          title="No orders found"
          description={
            activeCount === 0
              ? 'Orders placed from the Pharmacy Catalog will appear here with full tracking.'
              : 'No orders match the selected category and status filters.'
          }
          action={
            activeCount > 0 ? (
              <button
                type="button"
                onClick={handleClearAll}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Clear Filters
              </button>
            ) : (
              <Link
                href="/pharmacy"
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy no-underline hover:no-underline hover:bg-cf-sky-hover"
              >
                Browse Pharmacy Catalog
              </Link>
            )
          }
        />
      ) : (
        <>
          <ul className="space-y-3" aria-label="Your orders" data-testid="orders-list">
            {orders.map((order) => (
              <li key={order.id}>
                <Link
                  href={`/account/orders/${order.id}`}
                  data-testid={`order-card-${order.orderRef}`}
                  className="flex flex-col gap-3 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card no-underline transition-colors duration-micro hover:border-cf-border-strong hover:no-underline sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                        {order.orderRef}
                      </span>
                      <span
                        className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                          STATUS_BADGE[order.status] ?? 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {ORDER_STATUS_LABELS[order.status as OrderStatus] ??
                          order.status.replaceAll('_', ' ')}
                      </span>
                      {order.hasPrescription ? (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                          <FileSignature className="h-3 w-3" aria-hidden="true" />
                          <span>E-Prescription</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-cf-muted">
                      {order.createdAtWib} · {order.itemCount} unit(s) ·{' '}
                      {order.fulfillmentMode.replaceAll('_', ' ')}
                    </p>
                    {order.paymentMethod ? (
                      <div className="pt-0.5">
                        <ProviderLogoSlot
                          provider={order.paymentMethod}
                          width={60}
                          height={26}
                          showLabel
                        />
                      </div>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-3 sm:justify-end">
                    <span className="font-mono text-base font-bold text-cf-ink tabular-nums">
                      {formatIdr(order.grandTotalIdr)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-cf-muted" aria-hidden="true" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          {totalPages > 1 ? (
            <nav
              aria-label="Orders pagination"
              className="flex items-center justify-between gap-3 rounded-lg border border-cf-border bg-cf-surface px-4 py-3 text-xs"
            >
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 font-semibold text-cf-navy hover:bg-cf-cyan/50 disabled:opacity-50"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Previous</span>
              </button>
              <span className="font-mono font-semibold text-cf-muted tabular-nums">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 font-semibold text-cf-navy hover:bg-cf-cyan/50 disabled:opacity-50"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function OrdersHistoryPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading orders header" />
          <LoadingSkeleton heightClass="h-24" label="Loading orders" />
        </div>
      }
    >
      <OrdersHistoryContent />
    </Suspense>
  );
}
