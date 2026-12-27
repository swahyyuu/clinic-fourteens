'use client';

import { useState } from 'react';
import {
  AdminTableFilterExportPanel,
  type ActiveFilterChip,
} from '@/components/ui/AdminTableFilterExportPanel';
import { LoadingSkeleton } from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminRole } from '../_components/AdminShell';

const OVERVIEW_KPIS: readonly AdminKpiItem[] = [
  {
    id: 'total-revenue',
    label: 'Total Revenue',
    value: 'Rp 48.250.000',
    trend: '+12.4% vs last month',
    tooltip: 'Net paid pharmacy orders, live consultations, and clinic appointments in IDR.',
    tone: 'success',
  },
  {
    id: 'active-orders',
    label: 'Active Orders',
    value: '142',
    trend: 'Paid and in fulfillment queue',
    tooltip: 'Orders currently in PAID_PROCESSING, PACKING, SHIPPED, or READY_FOR_PICKUP.',
  },
  {
    id: 'pending-appointments',
    label: 'Pending Appointments',
    value: '28',
    trend: '12 awaiting confirmation',
    tooltip: '30-minute clinic appointment requests awaiting doctor review or 24h payment hold.',
  },
  {
    id: 'expiry-alerts',
    label: 'Expiry Alerts',
    value: '7',
    trend: 'BPOM batches within 90 days',
    tooltip: 'Active product batches whose expiry date falls within the next 90 days in WIB.',
    tone: 'warning',
  },
];

const STATIC_QUEUE_ROWS = [
  {
    id: '#ORD-4028',
    type: 'Order (Obat Bebas)',
    customer: 'Customer A.',
    time: 'Today, 10:24 WIB',
    channel: 'Instant Delivery',
    amount: 'Rp 185.000',
    status: 'Processing',
    pill: 'bg-cf-apricot text-cf-umber',
  },
  {
    id: '#APT-2089',
    type: 'Appointment',
    customer: 'Patient S.',
    time: 'Today, 09:30 WIB',
    channel: 'Dr. Dian R. (Sp.A)',
    amount: 'Rp 150.000',
    status: 'Confirmed',
    pill: 'bg-cf-sky text-cf-navy',
  },
  {
    id: '#ORD-4026',
    type: 'Order (Obat Keras)',
    customer: 'Customer B.',
    time: 'Today, 09:15 WIB',
    channel: 'Clinic Pickup',
    amount: 'Rp 320.000',
    status: 'Confirmed',
    pill: 'bg-cf-sky text-cf-navy',
  },
  {
    id: '#APT-2088',
    type: 'Appointment',
    customer: 'Patient R.',
    time: 'Today, 08:45 WIB',
    channel: 'Dr. Hendra K. (Sp.PD)',
    amount: 'Rp 120.000',
    status: 'Awaiting Payment',
    pill: 'bg-cf-apricot text-cf-umber',
  },
] as const;

export default function AdminOverviewPage() {
  const role = useAdminRole();
  const [statusFilter, setStatusFilter] = useState<'All' | 'Processing' | 'Confirmed' | 'Awaiting Payment'>('All');

  const activeFilters: ActiveFilterChip[] =
    statusFilter === 'All' ? [] : [{ key: 'status', label: 'Status', value: statusFilter }];

  const visibleRows =
    statusFilter === 'All'
      ? STATIC_QUEUE_ROWS
      : STATIC_QUEUE_ROWS.filter((row) => row.status === statusFilter);

  return (
    <div className="space-y-6">
      <h1 className="sr-only">Store Dashboard Overview</h1>
      <AdminKpiStrip items={OVERVIEW_KPIS} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card xl:col-span-2">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-cf-ink">
              Revenue &amp; Consultations
            </h2>
            <span className="shrink-0 whitespace-nowrap font-mono text-xs text-cf-muted tabular-nums">
              7D · 30D · 6M · 1Y
            </span>
          </div>
          <LoadingSkeleton heightClass="h-48" label="Analytics chart placeholder" />
        </section>

        <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <h2 className="mb-4 font-display text-base font-semibold text-cf-ink">Order Breakdown</h2>
          <LoadingSkeleton heightClass="h-48" label="Order breakdown chart placeholder" />
        </section>
      </div>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="mb-4 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-cf-ink">
              Recent Orders &amp; Appointments
            </h2>

            <AdminTableFilterExportPanel
              moduleSlug="overview-operations"
              role={role}
              activeFilters={activeFilters}
              onRemoveFilter={() => setStatusFilter('All')}
              onClearAllFilters={() => setStatusFilter('All')}
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['All', 'Processing', 'Confirmed', 'Awaiting Payment'] as const).map((chip) => {
              const active = statusFilter === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(chip)}
                  className={`rounded-pill border px-3 py-1 text-xs font-medium transition-colors duration-micro ${
                    active
                      ? 'border-cf-navy bg-cf-sky text-cf-navy font-semibold'
                      : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                  }`}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-label="Recent orders and appointments table"
          className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-navy"
        >
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-cf-border text-xs font-semibold text-cf-muted">
                <th className="py-2.5 pr-4">ID</th>
                <th className="py-2.5 pr-4">Type</th>
                <th className="py-2.5 pr-4">Customer / Patient</th>
                <th className="py-2.5 pr-4">Date &amp; Time</th>
                <th className="py-2.5 pr-4">Doctor / Courier</th>
                <th className="py-2.5 pr-4 text-right">Amount</th>
                <th className="py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.id} className="border-b border-cf-border last:border-b-0">
                  <td className="py-3 pr-4 font-mono text-xs font-semibold text-cf-navy tabular-nums">
                    {row.id}
                  </td>
                  <td className="py-3 pr-4 text-xs text-cf-ink">{row.type}</td>
                  <td className="py-3 pr-4 text-xs text-cf-ink">{row.customer}</td>
                  <td className="py-3 pr-4 font-mono text-xs text-cf-muted tabular-nums">
                    {row.time}
                  </td>
                  <td className="py-3 pr-4 text-xs text-cf-muted">{row.channel}</td>
                  <td className="py-3 pr-4 text-right font-mono text-xs font-semibold text-cf-ink tabular-nums">
                    {row.amount}
                  </td>
                  <td className="py-3 text-right">
                    <span
                      className={`inline-block rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${row.pill}`}
                    >
                      {row.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
