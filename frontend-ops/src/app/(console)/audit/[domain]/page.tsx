'use client';

import { ChevronDown, ChevronUp, Lock, ShieldCheck } from 'lucide-react';
import { useParams } from 'next/navigation';
import { Fragment, useCallback, useEffect, useId, useState } from 'react';
import {
  AuditFilterPresetBar,
  validateUtcDateRange,
  type AuditFilterState,
} from '@/components/ui/AuditFilterPresetBar';
import { SearchAutocomplete } from '@/components/ui/SearchAutocomplete';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../../_components/AdminShell';
import { BreachIncidentsPanel } from '../../_components/BreachIncidentsPanel';
import { DeveloperInlineInspectModal } from '../../_components/DeveloperInlineInspectModal';
import {
  fetchAdminAudit,
  fetchDeveloperAudit,
  type AdminAuditResponse,
  type AdminDeveloperAuditResponse,
} from '../../_components/admin-analytics-api';

const DOMAIN_META: Record<string, { title: string; description: string }> = {
  orders: {
    title: 'Orders Audit',
    description: 'Immutable ledger of order status transitions, fulfillments, and reconciliation actions.',
  },
  couriers: {
    title: 'Couriers Audit',
    description: 'Immutable log of courier rate updates and shipment milestone overrides.',
  },
  products: {
    title: 'Products Audit',
    description: 'Immutable log of BPOM/CPOB product updates, batch/lot entries, and master data changes.',
  },
  tickets: {
    title: 'Support Tickets Audit',
    description: 'Immutable log of support ticket priority, status, and UU PDP SLA updates.',
  },
  coupons: {
    title: 'Coupons Audit',
    description: 'Immutable log of OTC-only coupon creation, edits, toggles, and exports.',
  },
  articles: {
    title: 'SEO Articles Audit',
    description: 'Immutable log of 2B editorial workflow transitions from draft to publish.',
  },
  'live-chats': {
    title: 'Live Chat Audit (Metadata Only)',
    description:
      'Immutable lifecycle metadata only. Zero message bodies or symptom image URLs are exposed to Admin Managers.',
  },
  'developer-access': {
    title: 'Developer Access Audit',
    description:
      'Immutable append-only record of every Developer step-up inspection across encrypted chats and identity records.',
  },
};

function StatusPill({ status }: { status: string }) {
  const cls =
    status === 'SUCCESS'
      ? 'bg-[#DCFCE7] text-[#14532D]'
      : status === 'DENIED' || status === 'FAILED'
        ? 'bg-[#FEE2E2] text-[#7F1D1D]'
        : 'bg-cf-apricot text-cf-umber';
  return (
    <span className={`inline-block rounded-pill px-2.5 py-0.5 font-mono text-[11px] font-semibold ${cls}`}>
      {status}
    </span>
  );
}

export default function AdminAuditDomainPage() {
  const params = useParams<{ domain: string }>();
  const domain = String(params?.domain ?? '').toLowerCase();
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();

  const isDevAudit = domain === 'developer-access';
  const isKnownDomain = domain in DOMAIN_META;
  const allowed = isDevAudit
    ? role === 'DEVELOPER'
    : role === 'ADMIN_MANAGER' || role === 'DEVELOPER';
  const isDeveloper = role === 'DEVELOPER';

  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  // Domain audit filters (7 tables)
  const [preset, setPreset] = useState<AuditFilterState>({
    statuses: [],
    fromUtc: '',
    toUtc: '',
    actorId: '',
  });
  const [entitySearch, setEntitySearch] = useState('');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  // Dev access audit filters
  const [devReason, setDevReason] = useState('');
  const [devTarget, setDevTarget] = useState('');
  const [devFrom, setDevFrom] = useState('');
  const [devTo, setDevTo] = useState('');

  // Data
  const [auditData, setAuditData] = useState<AdminAuditResponse | null>(null);
  const [devData, setDevData] = useState<AdminDeveloperAuditResponse | null>(null);

  // Inline Developer Inspect Modal on live-chats rows
  const [inspectTarget, setInspectTarget] = useState<{ id: string; label: string } | null>(null);

  const entityInputId = useId();
  const devReasonId = useId();
  const devTargetId = useId();
  const devFromId = useId();
  const devToId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadDomain = useCallback(async () => {
    if (!adminPrefix || !allowed || !isKnownDomain || isDevAudit) {
      setLoading(false);
      return;
    }
    const rangeErr = validateUtcDateRange(preset.fromUtc, preset.toUtc, 366);
    if (rangeErr) return;

    const qp = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (preset.statuses.length > 0) qp.set('status', preset.statuses.join(','));
    if (preset.fromUtc) qp.set('from', preset.fromUtc);
    if (preset.toUtc) qp.set('to', preset.toUtc);
    if (preset.actorId.trim()) qp.set('actorId', preset.actorId.trim());
    if (entitySearch.trim()) qp.set('entityId', entitySearch.trim());

    setLoading(true);
    setError(null);
    const res = await fetchAdminAudit(adminPrefix, domain, `?${qp.toString()}`);
    if (res.ok && res.data) {
      setAuditData(res.data);
    } else {
      setError(res.message ?? 'Unable to load immutable audit log.');
    }
    setLoading(false);
  }, [adminPrefix, allowed, isKnownDomain, isDevAudit, domain, page, preset, entitySearch]);

  const loadDev = useCallback(async () => {
    if (!adminPrefix || !allowed || !isDevAudit) {
      setLoading(false);
      return;
    }
    const rangeErr = validateUtcDateRange(devFrom, devTo, 366);
    if (rangeErr) return;

    const qp = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (devReason) qp.set('reasonCode', devReason);
    if (devTarget.trim()) qp.set('targetId', devTarget.trim());
    if (devFrom) qp.set('from', devFrom);
    if (devTo) qp.set('to', devTo);

    setLoading(true);
    setError(null);
    const res = await fetchDeveloperAudit(adminPrefix, `?${qp.toString()}`);
    if (res.ok && res.data) {
      setDevData(res.data);
    } else {
      setError(res.message ?? 'Unable to load developer access audit log.');
    }
    setLoading(false);
  }, [adminPrefix, allowed, isDevAudit, page, devReason, devTarget, devFrom, devTo]);

  useEffect(() => {
    setPage(1);
    setExpandedRowId(null);
  }, [domain]);

  useEffect(() => {
    if (isDevAudit) {
      void loadDev();
    } else {
      void loadDomain();
    }
  }, [isDevAudit, loadDev, loadDomain]);

  if (!isKnownDomain) {
    return (
      <EmptyState
        title="Audit domain not found"
        description="Choose one of the 7 operational audit logs or Developer Access Audit from the sidebar."
      />
    );
  }

  if (!allowed) {
    return (
      <PermissionGuardState
        title={isDevAudit ? 'Developer role required' : 'Admin Manager or Developer access required'}
        description={
          isDevAudit
            ? 'The immutable developer_access_logs view is restricted strictly to Developer accounts.'
            : 'Immutable audit logs are hidden and forbidden for Basic Admin accounts.'
        }
      />
    );
  }

  const meta = DOMAIN_META[domain]!;
  const kpiSrc = isDevAudit ? devData?.kpis : auditData?.kpis;
  const kpiCards: AdminKpiItem[] = [
    {
      id: 'audit-today',
      label: 'Events Today',
      value: kpiSrc ? String(kpiSrc.eventsToday) : '—',
      trend: 'Since 00:00 WIB',
      tooltip: 'Immutable audit records written since the start of today in Asia/Jakarta (WIB).',
    },
    {
      id: 'audit-critical',
      label: 'Critical / Override Events',
      value: kpiSrc ? String(kpiSrc.criticalOverrideEvents) : '—',
      trend: isDevAudit ? 'Safety & misconduct reviews' : 'Denied, failed, conflict, or overrides',
      tooltip: 'Count of sensitive overrides, denials, conflicts, voids, or safety investigations.',
      tone: kpiSrc && kpiSrc.criticalOverrideEvents > 0 ? 'warning' : 'default',
    },
    {
      id: 'audit-actors-7d',
      label: 'Unique Actors (7d)',
      value: kpiSrc ? String(kpiSrc.uniqueActors7d) : '—',
      trend: 'Distinct staff/developer IDs',
      tooltip: 'Distinct authenticated actors recorded in this immutable audit table over the past 7 days.',
    },
    {
      id: 'audit-last-action',
      label: 'Last Recorded Action',
      value: mounted && kpiSrc ? kpiSrc.lastRecordedActionWib : '—',
      trend: 'Append-only (zero edit/delete)',
      tooltip: 'Timestamp (WIB) of the most recent immutable record committed to this audit table.',
    },
  ];

  const totalPages = Math.max(
    1,
    Math.ceil(
      ((isDevAudit ? devData?.pagination.total : auditData?.pagination.total) ?? 0) / 25,
    ),
  );

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-xl font-bold text-cf-ink">{meta.title}</h1>
          <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            <span>Read-Only Immutable</span>
          </span>
        </div>
        <p className="mt-0.5 text-xs text-cf-muted">{meta.description}</p>
      </div>

      <AdminKpiStrip items={kpiCards} />

      {isDevAudit ? (
        <div className="space-y-6">
          <section
            aria-label="Developer access audit filters"
            className="grid grid-cols-1 gap-3 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:grid-cols-2 lg:grid-cols-4"
          >
            <div>
              <label htmlFor={devReasonId} className="mb-1 block text-xs font-semibold text-cf-ink">
                Reason Code
              </label>
              <select
                id={devReasonId}
                value={devReason}
                onChange={(e) => {
                  setDevReason(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
              >
                <option value="">All reasons</option>
                <option value="SAFETY_INVESTIGATION">SAFETY_INVESTIGATION</option>
                <option value="MISCONDUCT_REVIEW">MISCONDUCT_REVIEW</option>
                <option value="SYSTEM_DEBUG">SYSTEM_DEBUG</option>
                <option value="COMPLIANCE_AUDIT">COMPLIANCE_AUDIT</option>
              </select>
            </div>
            <div>
              <label htmlFor={devTargetId} className="mb-1 block text-xs font-semibold text-cf-ink">
                Target ID
              </label>
              <SearchAutocomplete
                id={devTargetId}
                value={devTarget}
                onChange={(val) => {
                  setDevTarget(val);
                  setPage(1);
                }}
                endpoint="/api/ops/search/suggest?scope=audits&auditDomain=developer-access"
                placeholder="Opaque UUID prefix"
                ariaLabel="Filter developer access target ID"
                showLeadingIcon={false}
                inputClassName="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink"
                onSelectSuggestion={(item) => {
                  setDevTarget(item.value);
                  setPage(1);
                }}
              />
            </div>
            <div>
              <label htmlFor={devFromId} className="mb-1 block text-xs font-semibold text-cf-ink">
                From (UTC)
              </label>
              <input
                id={devFromId}
                type="date"
                value={devFrom}
                onChange={(e) => {
                  setDevFrom(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
              />
            </div>
            <div>
              <label htmlFor={devToId} className="mb-1 block text-xs font-semibold text-cf-ink">
                To (UTC)
              </label>
              <input
                id={devToId}
                type="date"
                value={devTo}
                onChange={(e) => {
                  setDevTo(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
              />
            </div>
          </section>

          <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
            {loading ? (
              <LoadingSkeleton heightClass="h-48" label="Loading developer access logs" />
            ) : error ? (
              <ApiErrorBanner message={error} onRetry={() => void loadDev()} />
            ) : !devData || devData.items.length === 0 ? (
              <EmptyState
                title="No developer access entries found"
                description="Step-up inspections of live chats or customer PII records appear here immutably."
              />
            ) : (
              <div tabIndex={0} role="region" aria-label="Developer access logs table" className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-cf-border text-cf-muted">
                      <th className="py-2 pr-3">Timestamp (WIB)</th>
                      <th className="py-2 pr-3">Developer</th>
                      <th className="py-2 pr-3">Target</th>
                      <th className="py-2 pr-3">Reason Code</th>
                      <th className="py-2 pr-3">Note</th>
                      <th className="py-2">IP Hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {devData.items.map((row) => (
                      <tr key={row.id} className="border-b border-cf-border last:border-b-0">
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-cf-muted tabular-nums">
                          {row.accessedAtWib}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-cf-ink">{row.developerName}</td>
                        <td className="py-2.5 pr-3">
                          <p className="font-mono text-[11px] font-semibold text-cf-navy">{row.targetType}</p>
                          <p className="font-mono text-[11px] text-cf-muted">{row.targetId.slice(0, 12)}...</p>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="inline-block rounded-pill bg-cf-apricot px-2.5 py-0.5 font-mono text-[11px] font-semibold text-cf-umber">
                            {row.reasonCode}
                          </span>
                        </td>
                        <td className="max-w-xs py-2.5 pr-3 text-cf-ink">{row.reasonNote}</td>
                        <td className="py-2.5 font-mono text-[11px] text-cf-muted">{row.ipHashPrefix}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {totalPages > 1 ? (
              <div className="mt-4 flex items-center justify-between border-t border-cf-border pt-3 text-xs">
                <span className="font-mono text-cf-muted tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 font-semibold text-cf-navy disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 font-semibold text-cf-navy disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          <BreachIncidentsPanel adminPrefix={adminPrefix} />
        </div>
      ) : (
        <div className="space-y-4">
          <AuditFilterPresetBar
            value={preset}
            maxRangeDays={366}
            actors={auditData?.actors.map((a) => ({ id: a.id, label: a.label }))}
            onChange={(next) => {
              setPreset(next);
              setPage(1);
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cf-border bg-cf-surface px-4 py-3 shadow-card">
            <div className="relative w-full sm:w-80">
              <label htmlFor={entityInputId} className="sr-only">
                Search by opaque entity ID
              </label>
              <SearchAutocomplete
                id={entityInputId}
                value={entitySearch}
                onChange={(val) => {
                  setEntitySearch(val);
                  setPage(1);
                }}
                endpoint={`/api/ops/search/suggest?scope=audits&auditDomain=${encodeURIComponent(domain)}`}
                placeholder="Filter by opaque entity UUID..."
                ariaLabel="Filter by opaque entity UUID"
                inputClassName="w-full rounded-md border border-cf-border-strong bg-white py-1.5 pl-9 pr-3 font-mono text-xs text-cf-ink"
                onSelectSuggestion={(item) => {
                  setEntitySearch(item.value);
                  setPage(1);
                }}
              />
            </div>
            <p className="text-[11px] text-cf-muted">
              Showing {auditData?.items.length ?? 0} of {auditData?.pagination.total ?? 0} immutable
              records (read-only)
            </p>
          </div>

          {error ? null : null}

          <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
            {loading ? (
              <LoadingSkeleton heightClass="h-52" label="Loading audit table" />
            ) : error ? (
              <ApiErrorBanner message={error} onRetry={() => void loadDomain()} />
            ) : !auditData || auditData.items.length === 0 ? (
              <EmptyState
                title="No matching audit records"
                description="Adjust the status preset, UTC date range, or actor filter to inspect other immutable events."
              />
            ) : (
              <div tabIndex={0} role="region" aria-label={`${meta.title} table`} className="overflow-x-auto">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-cf-border text-cf-muted">
                      <th className="py-2 pr-3">Timestamp (WIB)</th>
                      <th className="py-2 pr-3">Actor &amp; Role</th>
                      <th className="py-2 pr-3">Entity ID</th>
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditData.items.map((row) => {
                      const isExpanded = expandedRowId === row.id;
                      return (
                        <Fragment key={row.id}>
                          <tr className="border-b border-cf-border last:border-b-0">
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-cf-muted tabular-nums">
                              {row.createdAtWib}
                            </td>
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-cf-ink">{row.actorLabel}</p>
                              <p className="font-mono text-[11px] text-cf-muted">{row.actorRole}</p>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-cf-navy tabular-nums">
                              {row.entityId.slice(0, 12)}...
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold text-cf-ink">
                              {row.action}
                            </td>
                            <td className="py-2.5 pr-3">
                              <StatusPill status={row.status} />
                            </td>
                            <td className="py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() =>
                                    setExpandedRowId((prev) => (prev === row.id ? null : row.id))
                                  }
                                  className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan"
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                  )}
                                  <span>Diff</span>
                                </button>
                                {domain === 'live-chats' && isDeveloper ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectTarget({
                                        id: row.entityId,
                                        label: `Session ${row.entityId.slice(0, 8)}`,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-pill border border-cf-navy bg-cf-apricot px-2.5 py-1 text-[11px] font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                                  >
                                    <Lock className="h-3 w-3" aria-hidden="true" />
                                    <span>Inspect Chat</span>
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                          {isExpanded ? (
                            <tr className="border-b border-cf-border bg-cf-cyan/25">
                              <td colSpan={6} className="p-3">
                                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                                  <div>
                                    <p className="mb-1 text-[11px] font-semibold text-cf-navy">
                                      Before State
                                    </p>
                                    <pre className="max-h-40 overflow-auto rounded-md border border-cf-border bg-white p-2 font-mono text-[11px] text-cf-ink">
                                      {JSON.stringify(row.beforeState ?? {}, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="mb-1 text-[11px] font-semibold text-cf-navy">
                                      After State
                                    </p>
                                    <pre className="max-h-40 overflow-auto rounded-md border border-cf-border bg-white p-2 font-mono text-[11px] text-cf-ink">
                                      {JSON.stringify(row.afterState ?? {}, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="mb-1 text-[11px] font-semibold text-cf-navy">
                                      Metadata
                                    </p>
                                    <pre className="max-h-40 overflow-auto rounded-md border border-cf-border bg-white p-2 font-mono text-[11px] text-cf-ink">
                                      {JSON.stringify(row.metadata ?? {}, null, 2)}
                                    </pre>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {totalPages > 1 ? (
              <div className="mt-4 flex items-center justify-between border-t border-cf-border pt-3 text-xs">
                <span className="font-mono text-cf-muted tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 font-semibold text-cf-navy disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 font-semibold text-cf-navy disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      )}

      {isDeveloper && inspectTarget ? (
        <DeveloperInlineInspectModal
          open={Boolean(inspectTarget)}
          adminPrefix={adminPrefix}
          targetType="LIVE_CHAT_SESSION"
          targetId={inspectTarget.id}
          targetLabel={inspectTarget.label}
          onClose={() => setInspectTarget(null)}
        />
      ) : null}
    </div>
  );
}
