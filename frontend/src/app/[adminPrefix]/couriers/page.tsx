'use client';

import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix } from '../_components/AdminShell';
import {
  adminApi,
  type AdminCourierService,
  type AdminCouriersResponse,
  type AdminShipmentItem,
} from '../_components/admin-ops-api';

export default function AdminCouriersPage() {
  const adminPrefix = useAdminPrefix();
  const [data, setData] = useState<AdminCouriersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [pendingService, setPendingService] = useState<{
    service: AdminCourierService;
    nextRate: number;
    nextEta: string;
    nextActive: boolean;
  } | null>(null);

  const [pendingShipment, setPendingShipment] = useState<{
    shipment: AdminShipmentItem;
    milestone: 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'DELAYED';
  } | null>(null);

  const [mutating, setMutating] = useState(false);

  const load = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const res = await adminApi<AdminCouriersResponse>(adminPrefix, '/couriers');
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load couriers operations.');
    setLoading(false);
  }, [adminPrefix]);

  useEffect(() => {
    void load();
  }, [load]);

  const commitServiceUpdate = async () => {
    if (!pendingService) return;
    setMutating(true);
    setActionError(null);
    const res = await adminApi<{ service: AdminCourierService }>(
      adminPrefix,
      `/couriers/${pendingService.service.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          baseRateIdr: pendingService.nextRate,
          etaLabel: pendingService.nextEta,
          isActive: pendingService.nextActive,
        }),
      },
    );
    setMutating(false);
    setPendingService(null);
    if (res.ok) await load();
    else setActionError(res.message ?? 'Failed to update courier configuration.');
  };

  const commitShipmentUpdate = async () => {
    if (!pendingShipment) return;
    setMutating(true);
    setActionError(null);
    const res = await adminApi<{ shipment: { status: string } }>(
      adminPrefix,
      `/couriers/shipments/${pendingShipment.shipment.orderId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ milestone: pendingShipment.milestone }),
      },
    );
    setMutating(false);
    setPendingShipment(null);
    if (res.ok) await load();
    else setActionError(res.message ?? 'Failed to update shipment milestone.');
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'couriers-active',
      label: 'Active Couriers',
      value: String(data?.kpis.activeCouriers ?? 0),
      trend: 'Configured delivery tiers',
      tooltip: 'Courier and pickup fulfillment tiers currently enabled for checkout.',
    },
    {
      id: 'couriers-instant',
      label: 'Instant/Same-Day In Transit',
      value: String(data?.kpis.instantInTransit ?? 0),
      trend: 'Greater Jakarta radius',
      tooltip: 'Active SHIPPED orders using Instant or Same-Day delivery.',
    },
    {
      id: 'couriers-regular',
      label: 'Regular In Transit',
      value: String(data?.kpis.regularInTransit ?? 0),
      trend: 'Nationwide parcel dispatch',
      tooltip: 'Active SHIPPED orders using Regular nationwide courier delivery.',
    },
    {
      id: 'couriers-delayed',
      label: 'Delayed Shipments',
      value: String(data?.kpis.delayedShipments ?? 0),
      trend: 'In transit > 3 days',
      tooltip: 'Shipped orders without a delivery update for more than 72 hours.',
      tone: (data?.kpis.delayedShipments ?? 0) > 0 ? 'warning' : 'default',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-cf-ink">Couriers Operations</h1>
        <p className="text-xs text-cf-muted">
          Manage fulfillment rates, ETA bands, active flags, and live shipment milestones. Marking a
          shipment DELIVERED notifies the customer and unlocks verified product reviews.
        </p>
      </div>

      <AdminKpiStrip items={kpis} />
      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {loading ? (
        <LoadingSkeleton heightClass="h-44" label="Loading courier services" />
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void load()} />
      ) : (
        <>
          <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {(data?.services ?? []).map((svc) => (
              <div
                key={svc.id}
                className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <ProviderLogoSlot provider={svc.logoSlot} width={56} height={28} />
                    <span
                      className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                        svc.isActive
                          ? 'bg-[#DCFCE7] text-[#14532D]'
                          : 'bg-[#FEE2E2] text-[#7F1D1D]'
                      }`}
                    >
                      {svc.isActive ? 'Active' : 'Paused'}
                    </span>
                  </div>
                  <h2 className="mt-3 font-display text-sm font-bold text-cf-ink">
                    {svc.displayName}
                  </h2>
                  <p className="mt-1 font-mono text-lg font-semibold text-cf-navy tabular-nums">
                    {formatIdr(svc.baseRateIdr)}
                  </p>
                  <p className="text-xs text-cf-muted">ETA: {svc.etaLabel}</p>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setPendingService({
                      service: svc,
                      nextRate: svc.baseRateIdr,
                      nextEta: svc.etaLabel,
                      nextActive: !svc.isActive,
                    })
                  }
                  className="mt-4 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
                >
                  {svc.isActive ? 'Pause Service' : 'Activate Service'}
                </button>
              </div>
            ))}
          </section>

          <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
            <h2 className="mb-3 font-display text-base font-semibold text-cf-ink">
              Active Shipments Queue
            </h2>
            {(data?.shipments ?? []).length === 0 ? (
              <EmptyState
                title="No active shipments"
                description="Orders marked SHIPPED in Orders Ops appear here for milestone tracking."
              />
            ) : (
              <div tabIndex={0} role="region" aria-label="Shipments tracking table" className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-cf-border text-cf-muted">
                      <th className="py-2 pr-3">Order Ref</th>
                      <th className="py-2 pr-3">Customer</th>
                      <th className="py-2 pr-3">Courier / Tracking</th>
                      <th className="py-2 pr-3">Updated (WIB)</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Milestone</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.shipments ?? []).map((s) => (
                      <tr key={s.orderId} className="border-b border-cf-border last:border-b-0">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-cf-navy tabular-nums">
                          {s.orderRef}
                        </td>
                        <td className="py-2.5 pr-3 text-cf-ink">{s.customerLabel}</td>
                        <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">
                          {s.courierCode ?? '—'} · {s.trackingNumber ?? '—'}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">
                          {s.updatedAtWib}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="inline-block rounded-pill bg-cf-sky px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                            {s.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {s.status === 'SHIPPED' ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingShipment({ shipment: s, milestone: 'DELIVERED' })
                              }
                              className="rounded-pill bg-cf-sky px-3 py-1 font-semibold text-cf-navy hover:bg-cf-sky-hover"
                            >
                              Mark Delivered
                            </button>
                          ) : (
                            <span className="text-cf-muted">Delivered</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <CrudConfirmModal
        open={Boolean(pendingService)}
        title="Confirm Courier Service Update"
        description={`Change ${pendingService?.service.displayName ?? ''} status to ${
          pendingService?.nextActive ? 'ACTIVE' : 'PAUSED'
        }.`}
        mode="routine"
        cautionNotice="Courier configuration updates are recorded immutably in Couriers Audit."
        requireTypedPhrase="CONFIRM"
        confirmLabel="Save Update"
        loading={mutating}
        onConfirm={commitServiceUpdate}
        onCancel={() => setPendingService(null)}
      />

      <CrudConfirmModal
        open={Boolean(pendingShipment)}
        title="Confirm Shipment Delivery"
        description={`Mark shipment ${pendingShipment?.shipment.orderRef ?? ''} as DELIVERED.`}
        mode="routine"
        cautionNotice="Advances the linked order to DELIVERED, notifies the customer, and logs to Couriers Audit."
        requireTypedPhrase="CONFIRM"
        confirmLabel="Mark Delivered"
        loading={mutating}
        onConfirm={commitShipmentUpdate}
        onCancel={() => setPendingShipment(null)}
      />
    </div>
  );
}
