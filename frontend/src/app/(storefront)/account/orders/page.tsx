'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { ChevronRight, ClipboardList, FileSignature } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { OrderSummaryItem } from '@/lib/pharmacy-api';

const STATUS_TABS = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING_PAYMENT', label: 'Pending Payment' },
  { key: 'PAID_PROCESSING', label: 'Processing' },
  { key: 'SHIPPED', label: 'Shipped' },
  { key: 'DELIVERED', label: 'Delivered' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'CANCELLED_UNPAID', label: 'Cancelled' },
] as const;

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

export default function OrdersHistoryPage() {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [orders, setOrders] = useState<OrderSummaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const loadOrders = useCallback(async (status: string) => {
    setLoading(true);
    setApiError(null);
    const qs = status === 'ALL' ? '' : `?status=${encodeURIComponent(status)}`;
    const res = await apiRequest<{ items: OrderSummaryItem[] }>(`/api/account/orders${qs}`);
    setLoading(false);
    if (!res.ok || !res.data) {
      setApiError(res.message ?? 'Unable to load your orders.');
      return;
    }
    setOrders(res.data.items);
  }, []);

  useEffect(() => {
    void loadOrders(statusFilter);
  }, [statusFilter, loadOrders]);

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h2 className="font-display text-lg font-bold text-cf-ink">Order History</h2>
        <p className="mt-1 text-sm text-cf-muted">
          Track pharmacy deliveries, Clinic Self-Pickup orders, and submit verified reviews once
          completed.
        </p>

        <div className="mt-4 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Order status filter">
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tab.key)}
                className={`shrink-0 rounded-pill px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors duration-micro ${
                  active
                    ? 'bg-cf-sky text-cf-navy'
                    : 'border border-cf-border bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {apiError ? (
        <ApiErrorBanner message={apiError} onRetry={() => void loadOrders(statusFilter)} />
      ) : loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-24" label="Loading order" />
          <LoadingSkeleton heightClass="h-24" label="Loading order" />
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-5 w-5" aria-hidden="true" />}
          title="No orders yet"
          description={
            statusFilter === 'ALL'
              ? 'Orders placed from the Pharmacy Catalog will appear here with full tracking.'
              : 'No orders match the selected status filter.'
          }
          action={
            <Link
              href="/pharmacy"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Browse Pharmacy Catalog
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3" aria-label="Your orders">
          {orders.map((order) => (
            <li key={order.id}>
              <Link
                href={`/account/orders/${order.id}`}
                className="flex flex-col gap-3 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card transition-colors duration-micro hover:border-cf-border-strong sm:flex-row sm:items-center sm:justify-between"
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
                      {order.status.replaceAll('_', ' ')}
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
                      <ProviderLogoSlot provider={order.paymentMethod} width={60} height={26} showLabel />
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
      )}
    </div>
  );
}
