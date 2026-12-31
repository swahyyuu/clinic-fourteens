'use client';

import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole, useRefreshAdminBell } from '../_components/AdminShell';
import {
  adminApi,
  type AdminReconAlertItem,
  type AdminReconAlertsResponse,
} from '../_components/admin-ops-api';

export default function AdminReconciliationAlertsPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const refreshBell = useRefreshAdminBell();
  const isAuthorized = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  const [data, setData] = useState<AdminReconAlertsResponse | null>(null);
  const [loading, setLoading] = useState(isAuthorized);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminReconAlertItem | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [mutating, setMutating] = useState(false);

  const load = useCallback(async () => {
    if (!adminPrefix || !isAuthorized) return;
    setLoading(true);
    setError(null);
    const res = await adminApi<AdminReconAlertsResponse>(adminPrefix, '/reconciliation-alerts');
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load payment reconciliation alerts.');
    setLoading(false);
  }, [adminPrefix, isAuthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isAuthorized) {
    return (
      <PermissionGuardState
        title="Manager or Developer access required"
        description="Payment reconciliation alerts are restricted strictly to Admin Manager and Developer roles."
      />
    );
  }

  const commitResolve = async () => {
    if (!selected) return;
    setMutating(true);
    setActionError(null);
    const res = await adminApi<{ alert: { status: string } }>(
      adminPrefix,
      `/reconciliation-alerts/${selected.id}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ resolutionNote: resolutionNote.trim() }),
      },
    );
    setMutating(false);
    setConfirmOpen(false);
    if (res.ok) {
      setSelected(null);
      setResolutionNote('');
      await Promise.all([load(), refreshBell()]);
    } else {
      setActionError(res.message ?? 'Could not reconcile alert.');
    }
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'recon-open',
      label: 'Open Alerts',
      value: String(data?.kpis.openAlerts ?? 0),
      trend: 'Manual finance review needed',
      tooltip: 'Verified late payment callbacks arriving after unpaid hold expiration.',
      tone: (data?.kpis.openAlerts ?? 0) > 0 ? 'warning' : 'default',
    },
    {
      id: 'recon-closed',
      label: 'Reconciled Alerts',
      value: String(data?.kpis.reconciledAlerts ?? 0),
      trend: 'Closed with audit note',
      tooltip: 'Reconciliation alerts reviewed and logged immutably to Orders Audit.',
      tone: 'success',
    },
    {
      id: 'recon-total',
      label: 'Total Recorded',
      value: String(data?.kpis.totalAlerts ?? 0),
      trend: 'Zero automated refunds',
      tooltip: 'Cumulative late payment callbacks retained for compliance review.',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-cf-ink">Payment Reconciliation Alerts</h1>
        <p className="text-xs text-cf-muted">
          Review verified late callbacks received after an unpaid hold expired. Under Paid Finality,
          no automated in-app refunds are issued.
        </p>
      </div>

      <AdminKpiStrip items={kpis} />
      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        {loading ? (
          <LoadingSkeleton heightClass="h-44" label="Loading reconciliation alerts" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void load()} />
        ) : (data?.items ?? []).length === 0 ? (
          <EmptyState
            title="No reconciliation alerts"
            description="Verified late callbacks will appear here when manual review is needed."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="Payment reconciliation alerts table" className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Created (WIB)</th>
                  <th className="py-2 pr-3">Target</th>
                  <th className="py-2 pr-3">Method</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.items ?? []).map((item) => (
                  <tr key={item.id} className="border-b border-cf-border last:border-b-0">
                    <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">
                      {item.createdAtWib}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-cf-navy">
                      {item.targetType} · {item.targetId.slice(0, 8).toUpperCase()}
                    </td>
                    <td className="py-2.5 pr-3 text-cf-ink">{item.method}</td>
                    <td className="py-2.5 pr-3 text-right font-mono font-semibold text-cf-ink tabular-nums">
                      {formatIdr(item.amountIdr)}
                    </td>
                    <td className="py-2.5 pr-3 text-cf-muted">{item.reason}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-block rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                          item.status === 'OPEN'
                            ? 'bg-cf-apricot text-cf-umber'
                            : 'bg-[#DCFCE7] text-[#14532D]'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      {item.status === 'OPEN' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(item);
                            setResolutionNote('');
                            setActionError(null);
                          }}
                          className="rounded-pill bg-cf-sky px-3 py-1 font-semibold text-cf-navy hover:bg-cf-sky-hover"
                        >
                          Resolve
                        </button>
                      ) : (
                        <span className="text-cf-muted">Closed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected ? (
        <section className="rounded-lg border border-cf-border-strong bg-white p-5 shadow-modal">
          <h2 className="font-display text-base font-bold text-cf-ink">
            Mark Reconciled ({selected.targetType} · {formatIdr(selected.amountIdr)})
          </h2>
          <p className="mt-1 text-xs text-cf-muted">{selected.reason}</p>
          <label htmlFor="recon-note" className="mt-4 block text-xs font-semibold text-cf-ink">
            Resolution Note (10–500 chars)
          </label>
          <textarea
            id="recon-note"
            rows={3}
            maxLength={500}
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            placeholder="Describe how the verified late callback was reconciled..."
            className="mt-1 w-full rounded-md border border-cf-border-strong bg-white p-3 text-xs"
          />
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={resolutionNote.trim().length < 10}
              onClick={() => setConfirmOpen(true)}
              className="rounded-pill bg-cf-sky px-5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
            >
              Mark Reconciled
            </button>
          </div>
        </section>
      ) : null}

      <CrudConfirmModal
        open={confirmOpen}
        title="Confirm Reconciliation Closure"
        description="Close this payment reconciliation alert with your mandatory resolution note."
        mode="routine"
        cautionNotice="Recorded immutably in Orders Audit. Zero automated monetary refund is triggered."
        requireTypedPhrase="RECONCILE"
        confirmLabel="Mark Reconciled"
        loading={mutating}
        onConfirm={commitResolve}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
