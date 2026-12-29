'use client';

import {
  AlertTriangle,
  ArrowRight,
  ClipboardCheck,
  FileText,
  ShieldAlert,
  Stethoscope,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../_components/AdminShell';
import { adminApi, type AdminOverviewResponse } from '../_components/admin-ops-api';

function statusPillClass(status: string): string {
  if (['DELIVERED', 'COLLECTED', 'COMPLETED', 'RESOLVED', 'CLOSED'].includes(status)) {
    return 'bg-[#DCFCE7] text-[#14532D]';
  }
  if (['PAID_PROCESSING', 'PACKING', 'OPEN', 'IN_REVIEW', 'READY_FOR_PICKUP'].includes(status)) {
    return 'bg-cf-apricot text-cf-umber';
  }
  return 'bg-cf-sky text-cf-navy';
}

export default function AdminOverviewPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [greetingDismissed, setGreetingDismissed] = useState(false);

  const load = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const res = await adminApi<AdminOverviewResponse>(adminPrefix, '/overview');
    if (res.ok && res.data) {
      setData(res.data);
    } else {
      setError(res.message ?? 'Unable to load Store Dashboard overview.');
    }
    setLoading(false);
  }, [adminPrefix]);

  useEffect(() => {
    void load();
  }, [load]);

  const kpis: AdminKpiItem[] = (data?.kpis ?? []).map((k) => ({
    id: k.id,
    label: k.label,
    value: k.valueIdr !== undefined ? formatIdr(k.valueIdr) : String(k.value ?? 0),
    trend: k.trend,
    tooltip: k.tooltip,
    tone: k.tone,
  }));

  const isMgr = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">Store Dashboard Overview</h1>
          <p className="text-xs text-cf-muted">
            Live clinic pharmacy, counter pickup, consultation metadata, and support SLA queues.
          </p>
        </div>
      </div>

      {data?.firstTimeGreeting && !greetingDismissed ? (
        <div className="flex flex-col items-start justify-between gap-3 rounded-lg border border-cf-border-strong bg-cf-cyan/70 px-4 py-3 sm:flex-row sm:items-center">
          <div>
            <p className="font-display text-sm font-semibold text-cf-navy">
              Welcome aboard, {data.staffName}
            </p>
            <p className="text-xs text-cf-muted">
              This is your first Store Dashboard session. Use the collapsible left rail to handle
              your role-scoped queues. Hover or focus any (i) icon for KPI calculation notes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGreetingDismissed(true)}
            className="shrink-0 rounded-pill border border-cf-border-strong bg-cf-surface px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <LoadingSkeleton heightClass="h-28" label="Loading overview metric" />
          <LoadingSkeleton heightClass="h-28" label="Loading overview metric" />
          <LoadingSkeleton heightClass="h-28" label="Loading overview metric" />
          <LoadingSkeleton heightClass="h-28" label="Loading overview metric" />
        </div>
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void load()} />
      ) : (
        <>
          <AdminKpiStrip items={kpis} />

          <section aria-label="Quick action operational alerts" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <div className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cf-apricot text-cf-umber">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-medium text-cf-muted">Expiring Batches (&lt;= 90d)</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-cf-ink tabular-nums">
                    {data?.quickAlerts.expiringBatches90d ?? 0}
                  </p>
                  <p className="mt-0.5 text-[11px] text-cf-muted">
                    Prioritize FEFO dispatch in Products &amp; Inventory.
                  </p>
                </div>
              </div>
              <Link
                href={`/${adminPrefix}/orders`}
                className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
              >
                <span>Open Orders Ops</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cf-sky text-cf-navy">
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-medium text-cf-muted">Active Pickup Slips</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-cf-ink tabular-nums">
                    {data?.quickAlerts.pendingPickupSlips ?? 0}
                  </p>
                  <p className="mt-0.5 text-[11px] text-cf-muted">
                    Path B slips awaiting counter verification.
                  </p>
                </div>
              </div>
              <Link
                href={`/${adminPrefix}/pickup-slips`}
                className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
              >
                <span>Open Pickup Slips Counter</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#FEE2E2] text-[#7F1D1D]">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-medium text-cf-muted">UU PDP Tickets (&lt;= 72h SLA)</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-cf-ink tabular-nums">
                    {data?.quickAlerts.openUupdpTickets ?? 0}
                  </p>
                  <p className="mt-0.5 text-[11px] text-cf-muted">
                    Open personal data rights requests requiring timely response.
                  </p>
                </div>
              </div>
              <Link
                href={`/${adminPrefix}/tickets?category=PRIVACY_DATA_RIGHTS_UUPDP`}
                className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
              >
                <span>Review Support Tickets</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {isMgr ? (
              <>
                <div className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
                  <div className="flex items-start gap-3">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cf-cyan text-cf-navy">
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="text-xs font-medium text-cf-muted">Pending 2B Article Reviews</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-cf-ink tabular-nums">
                        {data?.quickAlerts.pendingArticleReviews ?? 0}
                      </p>
                      <p className="mt-0.5 text-[11px] text-cf-muted">
                        SEO drafts queued for Manager publish approval.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
                  <div className="flex items-start gap-3">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cf-apricot text-cf-umber">
                      <Stethoscope className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="text-xs font-medium text-cf-muted">Doctor SIP Expiring &lt;= 90d</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-cf-ink tabular-nums">
                        {data?.quickAlerts.sipExpiring90d ?? 0}
                      </p>
                      <p className="mt-0.5 text-[11px] text-cf-muted">
                        Verify renewal PDF credentials before expiration.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
                  <div className="flex items-start gap-3">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cf-apricot text-cf-umber">
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="text-xs font-medium text-cf-muted">Open Reconciliation Alerts</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-cf-ink tabular-nums">
                        {data?.quickAlerts.openReconciliationAlerts ?? 0}
                      </p>
                      <p className="mt-0.5 text-[11px] text-cf-muted">
                        Late verified callbacks awaiting manual closure note.
                      </p>
                    </div>
                  </div>
                  <Link
                    href={`/${adminPrefix}/reconciliation-alerts`}
                    className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
                  >
                    <span>Open Reconciliation Alerts</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </>
            ) : null}
          </section>

          <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
            <h2 className="mb-3 font-display text-base font-semibold text-cf-ink">
              Recent Operational Activity
            </h2>
            <p className="mb-3 text-xs text-cf-muted">
              Privacy-safe activity feed. Raw KTP numbers, live chat transcripts, and symptom images
              are never exposed here.
            </p>
            {(data?.recentActivity ?? []).length === 0 ? (
              <EmptyState
                title="No recent operational events"
                description="Paid orders and support ticket updates will appear here as activity arrives."
              />
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-label="Recent operational activity table"
                className="overflow-x-auto"
              >
                <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-cf-border text-xs font-semibold text-cf-muted">
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Type</th>
                      <th className="py-2.5 pr-4">Summary</th>
                      <th className="py-2.5 pr-4">Updated (WIB)</th>
                      <th className="py-2.5 pr-4 text-right">Amount</th>
                      <th className="py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.recentActivity ?? []).map((row) => (
                      <tr key={`${row.type}-${row.id}`} className="border-b border-cf-border last:border-b-0">
                        <td className="py-3 pr-4 font-mono text-xs font-semibold text-cf-navy tabular-nums">
                          {row.ref}
                        </td>
                        <td className="py-3 pr-4 text-xs text-cf-ink">{row.label}</td>
                        <td className="py-3 pr-4 text-xs text-cf-muted">{row.actorLabel}</td>
                        <td className="py-3 pr-4 font-mono text-xs text-cf-muted tabular-nums">
                          {row.timestampWib}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono text-xs font-semibold text-cf-ink tabular-nums">
                          {row.amountIdr !== null ? formatIdr(row.amountIdr) : '—'}
                        </td>
                        <td className="py-3 text-right">
                          <span
                            className={`inline-block rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${statusPillClass(row.status)}`}
                          >
                            {row.status.replace(/_/g, ' ')}
                          </span>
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
    </div>
  );
}
