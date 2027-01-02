'use client';

import { ShieldCheck, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  AdminTableFilterExportPanel,
  type ActiveFilterChip,
} from '@/components/ui/AdminTableFilterExportPanel';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { SearchAutocomplete } from '@/components/ui/SearchAutocomplete';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole, useRefreshAdminBell } from '../_components/AdminShell';
import {
  adminApi,
  type AdminOrderDetail,
  type AdminOrdersResponse,
} from '../_components/admin-ops-api';

const ORDER_STATUS_OPTIONS = [
  'ALL',
  'PAID_PROCESSING',
  'PACKING',
  'SHIPPED',
  'READY_FOR_PICKUP',
  'DELIVERED',
  'COLLECTED',
  'COMPLETED',
  'PAYMENT_EXPIRED',
  'CANCELLED_UNPAID',
] as const;

export default function AdminOrdersPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const refreshBell = useRefreshAdminBell();

  const [data, setData] = useState<AdminOrdersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [doctorOnlyFilter, setDoctorOnlyFilter] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [selectedOrder, setSelectedOrder] = useState<AdminOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [targetStatus, setTargetStatus] = useState<string>('');
  const [courierCode, setCourierCode] = useState('CF-REG');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [mutating, setMutating] = useState(false);

  const loadOrders = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (modeFilter !== 'ALL') params.set('fulfillmentMode', modeFilter);
    if (doctorOnlyFilter) params.set('placedByRole', 'DOCTOR');
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    const qs = params.toString();
    const res = await adminApi<AdminOrdersResponse>(adminPrefix, `/orders${qs ? `?${qs}` : ''}`);
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load orders.');
    setLoading(false);
  }, [adminPrefix, statusFilter, modeFilter, doctorOnlyFilter, searchQuery, fromDate, toDate]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const openOrderDetail = async (orderId: string) => {
    setDetailLoading(true);
    setActionError(null);
    const res = await adminApi<{ order: AdminOrderDetail }>(adminPrefix, `/orders/${orderId}`);
    if (res.ok && res.data) {
      setSelectedOrder(res.data.order);
      setTargetStatus(res.data.order.allowedNextStatuses[0] ?? '');
      setCourierCode(res.data.order.courierCode ?? 'CF-REG');
      setTrackingNumber(res.data.order.trackingNumber ?? '');
    } else {
      setActionError(res.message ?? 'Unable to load order detail.');
    }
    setDetailLoading(false);
  };

  const requestTransition = () => {
    setActionError(null);
    if (!selectedOrder || !targetStatus) return;
    if (targetStatus === 'SHIPPED' && (!courierCode.trim() || trackingNumber.trim().length < 4)) {
      setActionError('Enter both a courier code and a tracking number (at least 4 characters) to mark SHIPPED.');
      return;
    }
    setConfirmOpen(true);
  };

  const commitTransition = async () => {
    if (!selectedOrder || !targetStatus) return;
    setMutating(true);
    setActionError(null);
    const payload: Record<string, string> = { status: targetStatus };
    if (targetStatus === 'SHIPPED') {
      payload.courierCode = courierCode.trim();
      payload.trackingNumber = trackingNumber.trim();
    }
    const res = await adminApi<{ order: { status: string } }>(adminPrefix, `/orders/${selectedOrder.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    setMutating(false);
    setConfirmOpen(false);
    if (res.ok) {
      await Promise.all([loadOrders(), openOrderDetail(selectedOrder.id), refreshBell()]);
    } else {
      setActionError(res.message ?? 'Order status update failed.');
    }
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'orders-packing',
      label: 'Awaiting Packing',
      value: String(data?.kpis.awaitingPacking ?? 0),
      trend: 'PAID_PROCESSING & PACKING',
      tooltip: 'Settled orders waiting to be packed, shipped, or staged for counter pickup.',
    },
    {
      id: 'orders-pickup',
      label: 'Ready for Clinic Pickup',
      value: String(data?.kpis.readyForPickup ?? 0),
      trend: 'Awaiting patient handover',
      tooltip: 'Paid self-pickup orders staged at Clinic Fourteens pharmacy counter.',
    },
    {
      id: 'orders-delivery',
      label: 'In Delivery',
      value: String(data?.kpis.inDelivery ?? 0),
      trend: 'Dispatched with tracking',
      tooltip: 'Orders currently in SHIPPED status with courier tracking codes attached.',
    },
    {
      id: 'orders-expired',
      label: 'Unpaid Expired / Cancelled 7d',
      value: String(data?.kpis.unpaidExpiredCancelled7d ?? 0),
      trend: 'Strict Paid Finality enforced',
      tooltip: 'Orders that expired or were cancelled strictly BEFORE payment in the last 7 days.',
    },
  ];

  const activeFilters: ActiveFilterChip[] = [];
  if (statusFilter !== 'ALL') activeFilters.push({ key: 'status', label: 'Status', value: statusFilter });
  if (modeFilter !== 'ALL') activeFilters.push({ key: 'mode', label: 'Mode', value: modeFilter });
  if (doctorOnlyFilter) activeFilters.push({ key: 'buyerRole', label: 'Buyer Role', value: 'Doctor' });
  if (fromDate) activeFilters.push({ key: 'from', label: 'From', value: fromDate });
  if (toDate) activeFilters.push({ key: 'to', label: 'To', value: toDate });

  const clearFilter = (key: string) => {
    if (key === 'status') setStatusFilter('ALL');
    if (key === 'mode') setModeFilter('ALL');
    if (key === 'buyerRole') setDoctorOnlyFilter(false);
    if (key === 'from') setFromDate('');
    if (key === 'to') setToDate('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-cf-ink">Orders Operations</h1>
        <p className="text-xs text-cf-muted">
          Strict Paid Finality applies: paid orders can advance forward only. No refund or post-paid
          cancel actions exist.
        </p>
      </div>

      <AdminKpiStrip items={kpis} />

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <SearchAutocomplete
            value={searchQuery}
            onChange={setSearchQuery}
            endpoint="/api/ops/search/suggest?scope=orders"
            placeholder="Search order ref (e.g. ORD-...)"
            ariaLabel="Search orders by reference"
            containerClassName="w-full max-w-xs"
            onSelectSuggestion={(item) => setSearchQuery(item.value)}
          />

          <AdminTableFilterExportPanel
            moduleSlug="orders-ops"
            role={role}
            isPiiTable={true}
            activeFilters={activeFilters}
            onRemoveFilter={clearFilter}
            onClearAllFilters={() => {
              setStatusFilter('ALL');
              setModeFilter('ALL');
              setDoctorOnlyFilter(false);
              setFromDate('');
              setToDate('');
            }}
          >
            <div>
              <label htmlFor="orders-status-filter" className="block text-[11px] font-semibold text-cf-muted">
                Status
              </label>
              <select
                id="orders-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
              >
                {ORDER_STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="orders-mode-filter" className="block text-[11px] font-semibold text-cf-muted">
                Fulfillment Mode
              </label>
              <select
                id="orders-mode-filter"
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
              >
                <option value="ALL">All Modes</option>
                <option value="REGULAR">Regular Courier</option>
                <option value="SAME_DAY">Same-Day / Instant</option>
                <option value="CLINIC_SELF_PICKUP">Clinic Self-Pickup</option>
              </select>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-md border border-cf-border bg-white px-2.5 py-1.5 text-xs font-medium text-cf-ink hover:bg-cf-cyan/30">
              <input
                type="checkbox"
                data-testid="ops-orders-doctor-filter"
                checked={doctorOnlyFilter}
                onChange={(e) => setDoctorOnlyFilter(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-cf-border-strong accent-[#0F2942]"
              />
              <span>Buyer Role: Doctor only</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="orders-from" className="block text-[11px] font-semibold text-cf-muted">
                  From (UTC)
                </label>
                <input
                  id="orders-from"
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label htmlFor="orders-to" className="block text-[11px] font-semibold text-cf-muted">
                  To (UTC)
                </label>
                <input
                  id="orders-to"
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2 py-1 text-xs"
                />
              </div>
            </div>
          </AdminTableFilterExportPanel>
        </div>

        {loading ? (
          <LoadingSkeleton heightClass="h-56" label="Loading orders table" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void loadOrders()} />
        ) : (data?.items ?? []).length === 0 ? (
          <EmptyState
            title="No orders match these filters"
            description="Adjust your search or date filter to view pharmacy fulfillment orders."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="Orders operations table" className="overflow-x-auto">
            <table className="w-full min-w-[740px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-cf-border text-xs font-semibold text-cf-muted">
                  <th className="py-2.5 pr-4">Order Ref</th>
                  <th className="py-2.5 pr-4">Customer</th>
                  <th className="py-2.5 pr-4">Mode</th>
                  <th className="py-2.5 pr-4">Created (WIB)</th>
                  <th className="py-2.5 pr-4 text-right">Total</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.items ?? []).map((row) => (
                  <tr key={row.id} className="border-b border-cf-border last:border-b-0">
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-cf-navy tabular-nums">
                      {row.orderRef}
                    </td>
                    <td className="py-3 pr-4 text-xs text-cf-ink">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span>{row.customerLabel}</span>
                        {row.placedByRole === 'DOCTOR' ? (
                          <span
                            data-testid={`ops-order-doctor-badge-${row.id}`}
                            className="inline-flex items-center rounded-pill bg-cf-navy px-2 py-0.5 text-[10px] font-bold tracking-wide text-white"
                          >
                            Doctor
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-xs text-cf-muted">
                      {row.fulfillmentMode.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-cf-muted tabular-nums">
                      {row.createdAtWib}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-xs font-semibold text-cf-ink tabular-nums">
                      {formatIdr(row.grandTotalIdr)}
                    </td>
                    <td className="py-3 pr-4">
                      <span className="inline-block rounded-pill bg-cf-sky px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                        {row.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void openOrderDetail(row.id)}
                        className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
                      >
                        Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {detailLoading ? (
        <LoadingSkeleton heightClass="h-44" label="Loading order detail" />
      ) : selectedOrder ? (
        <section
          aria-label={`Order detail ${selectedOrder.orderRef}`}
          className="rounded-lg border border-cf-border-strong bg-cf-surface p-5 shadow-modal"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cf-border pb-3">
            <div>
              <h2 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-cf-ink">
                <span>{selectedOrder.orderRef}</span>
                {selectedOrder.placedByRole === 'DOCTOR' ? (
                  <span
                    data-testid="ops-order-detail-doctor-badge"
                    className="inline-flex items-center rounded-pill bg-cf-navy px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white"
                  >
                    Doctor
                  </span>
                ) : null}
              </h2>
              <p className="text-xs text-cf-muted">
                {selectedOrder.customerLabel} · {selectedOrder.fulfillmentMode.replace(/_/g, ' ')} ·{' '}
                {selectedOrder.createdAtWib}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close order detail"
              onClick={() => setSelectedOrder(null)}
              className="rounded-md p-1.5 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-3 py-1 text-xs font-semibold text-cf-umber">
              Paid Finality: zero refund or paid cancellation
            </span>
            {selectedOrder.ePrescriptionVerified ? (
              <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-3 py-1 text-xs font-semibold text-[#14532D]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>E-Prescription Verified ({selectedOrder.ePrescriptionRef})</span>
              </span>
            ) : null}
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Medicine</th>
                  <th className="py-2 pr-3">BPOM NIE</th>
                  <th className="py-2 pr-3">Batch / Expiry</th>
                  <th className="py-2 pr-3 text-right">Qty</th>
                  <th className="py-2 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody>
                {selectedOrder.items.map((item) => (
                  <tr key={item.id} className="border-b border-cf-border last:border-b-0">
                    <td className="py-2.5 pr-3 font-medium text-cf-ink">{item.productName}</td>
                    <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">{item.bpomNie}</td>
                    <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">
                      {item.batchLotCode} ({item.batchExpiryDate})
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{item.quantity}</td>
                    <td className="py-2.5 text-right font-mono font-semibold text-cf-ink tabular-nums">
                      {formatIdr(item.lineTotalIdr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {actionError ? <ValidationErrorBanner className="mt-4" message={actionError} /> : null}

          {selectedOrder.allowedNextStatuses.length > 0 ? (
            <div className="mt-5 grid grid-cols-1 gap-3 rounded-md border border-cf-border bg-white p-4 sm:grid-cols-3">
              <div>
                <label htmlFor="next-order-status" className="block text-xs font-semibold text-cf-ink">
                  Advance Status
                </label>
                <select
                  id="next-order-status"
                  value={targetStatus}
                  onChange={(e) => setTargetStatus(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                >
                  {selectedOrder.allowedNextStatuses.map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              {targetStatus === 'SHIPPED' ? (
                <>
                  <div>
                    <label htmlFor="ship-courier" className="block text-xs font-semibold text-cf-ink">
                      Courier Code
                    </label>
                    <input
                      id="ship-courier"
                      type="text"
                      value={courierCode}
                      onChange={(e) => setCourierCode(e.target.value)}
                      className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="ship-tracking" className="block text-xs font-semibold text-cf-ink">
                      Tracking Number
                    </label>
                    <input
                      id="ship-tracking"
                      type="text"
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                      placeholder="e.g. CF-REG-8842"
                      className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                </>
              ) : null}
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={requestTransition}
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  Update Order Status
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-4 text-xs text-cf-muted">
              No further forward fulfillment transitions are available for status{' '}
              <span className="font-mono font-semibold">{selectedOrder.status}</span>.
            </p>
          )}
        </section>
      ) : null}

      <CrudConfirmModal
        open={confirmOpen}
        title="Confirm Order Status Progression"
        description={`Advance ${selectedOrder?.orderRef ?? 'order'} from ${selectedOrder?.status ?? ''} to ${targetStatus}.`}
        mode="routine"
        cautionNotice="This status transition is recorded immutably in Orders Audit and notifies the customer."
        requireTypedPhrase="CONFIRM"
        confirmLabel="Update Status"
        loading={mutating}
        onConfirm={commitTransition}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
