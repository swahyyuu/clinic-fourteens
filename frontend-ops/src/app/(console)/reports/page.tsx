'use client';

import {
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import {
  AdminTableFilterExportPanel,
  type ActiveFilterChip,
  type ExportFormat,
} from '@/components/ui/AdminTableFilterExportPanel';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../_components/AdminShell';
import { BreachIncidentsPanel } from '../_components/BreachIncidentsPanel';
import {
  exportAdminReport,
  fetchAdminReportsSummary,
  formatBigIntIdr,
  type AdminReportsSummaryResponse,
  type ReportExportFormat,
  type ReportType,
} from '../_components/admin-analytics-api';

export default function AdminReportsPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const allowed = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  const [tab, setTab] = useState<'reports' | 'breach'>('reports');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [summary, setSummary] = useState<AdminReportsSummaryResponse | null>(null);

  // Active export filters
  const [fromUtc, setFromUtc] = useState('');
  const [toUtc, setToUtc] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fulfillmentMode, setFulfillmentMode] = useState('');

  const fromId = useId();
  const toId = useId();
  const statusId = useId();
  const modeId = useId();

  const load = useCallback(async () => {
    if (!adminPrefix || !allowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await fetchAdminReportsSummary(adminPrefix);
    if (res.ok && res.data) {
      setSummary(res.data);
    } else {
      setError(res.message ?? 'Unable to load reports summary.');
    }
    setLoading(false);
  }, [adminPrefix, allowed]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async (reportType: ReportType, format: ReportExportFormat) => {
    setExportError(null);
    setExportSuccess(null);
    if (fromUtc && toUtc && toUtc < fromUtc) {
      setExportError('End date must be on or after start date.');
      return;
    }

    const key = `${reportType}:${format}`;
    setBusyKey(key);
    const res = await exportAdminReport(adminPrefix, {
      reportType,
      format,
      ...(fromUtc ? { from: fromUtc } : {}),
      ...(toUtc ? { to: toUtc } : {}),
      ...(statusFilter.trim() ? { statusFilter: statusFilter.trim() } : {}),
      ...(fulfillmentMode ? { fulfillmentMode } : {}),
    });
    setBusyKey(null);

    if (!res.ok || !res.blob) {
      setExportError(res.message ?? 'Report export failed.');
      return;
    }

    const blobUrl = URL.createObjectURL(res.blob);
    if (format === 'PRINTABLE_HTML_PDF') {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      setExportSuccess(`Opened printable view: ${res.filename ?? 'report.html'}`);
    } else {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = res.filename ?? 'report';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
      setExportSuccess(`Downloaded ${res.filename ?? 'report'} and logged audit record.`);
    }
    void load();
  };

  if (!allowed) {
    return (
      <PermissionGuardState
        title="Admin Manager or Developer access required"
        description="Operational and financial report exports are restricted to Admin Manager and Developer roles."
      />
    );
  }

  const activeFilters: ActiveFilterChip[] = [];
  if (fromUtc) activeFilters.push({ key: 'from', label: 'From', value: fromUtc });
  if (toUtc) activeFilters.push({ key: 'to', label: 'To', value: toUtc });
  if (statusFilter.trim()) activeFilters.push({ key: 'status', label: 'Status', value: statusFilter.trim() });
  if (fulfillmentMode) activeFilters.push({ key: 'mode', label: 'Mode', value: fulfillmentMode });

  const kpiCards: AdminKpiItem[] = [
    {
      id: 'reports-generated-30d',
      label: 'Reports Generated (30d)',
      value: summary ? String(summary.kpis.reportsGenerated30d) : '—',
      trend: 'Immutably logged in domain audits',
      tooltip: 'Total CSV, HTML snapshot, and printable PDF report exports executed in the past 30 days.',
    },
    {
      id: 'gross-revenue-30d',
      label: 'Total Gross Revenue (30d)',
      value: summary ? formatBigIntIdr(summary.kpis.totalGrossRevenue30dIdr) : '—',
      trend: 'Exact IDR settled total',
      tooltip: 'Total gross settled IDR revenue across orders, live chats, and appointments over 30 days.',
      tone: 'success',
    },
    {
      id: 'expiring-stock-val',
      label: 'Expiring Stock Value (<=90d)',
      value: summary ? formatBigIntIdr(summary.kpis.expiringStockValue90dIdr) : '—',
      trend: 'FEFO priority inventory',
      tooltip: 'Retail IDR valuation of active stock batches expiring within the next 90 calendar days.',
      tone: summary && BigInt(summary.kpis.expiringStockValue90dIdr) > 0n ? 'warning' : 'default',
    },
    {
      id: 'active-coupons-used',
      label: 'Active Coupons Used',
      value: summary ? String(summary.kpis.activeCouponsUsed) : '—',
      trend: 'OTC-only redemptions (30d)',
      tooltip: 'Count of OTC-only coupon redemptions applied on settled orders in the trailing 30 days.',
    },
  ];

  const quickFormatMap: Record<ExportFormat, ReportExportFormat> = {
    csv: 'CSV',
    html: 'HTML',
    pdf: 'PRINTABLE_HTML_PDF',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">Reports &amp; Compliance Exports</h1>
          <p className="text-xs text-cf-muted">
            Formula-injection-neutralized CSV, sandboxed HTML snapshots, and native printable PDF
            reports across all 7 clinic operational domains.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div role="tablist" aria-label="Reports view" className="inline-flex rounded-pill border border-cf-border-strong bg-cf-surface p-0.5">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'reports'}
              onClick={() => setTab('reports')}
              className={`rounded-pill px-3.5 py-1.5 text-xs font-semibold ${
                tab === 'reports' ? 'bg-cf-sky text-cf-navy' : 'text-cf-muted hover:text-cf-ink'
              }`}
            >
              Operational Reports
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'breach'}
              onClick={() => setTab('breach')}
              className={`rounded-pill px-3.5 py-1.5 text-xs font-semibold ${
                tab === 'breach' ? 'bg-cf-apricot text-cf-umber' : 'text-cf-muted hover:text-cf-ink'
              }`}
            >
              UU PDP Breach Log
            </button>
          </div>

          <AdminTableFilterExportPanel
            moduleSlug="sales-revenue"
            role={role}
            activeFilters={activeFilters}
            onRemoveFilter={(key) => {
              if (key === 'from') setFromUtc('');
              if (key === 'to') setToUtc('');
              if (key === 'status') setStatusFilter('');
              if (key === 'mode') setFulfillmentMode('');
            }}
            onClearAllFilters={() => {
              setFromUtc('');
              setToUtc('');
              setStatusFilter('');
              setFulfillmentMode('');
            }}
            onExport={(fmt) => void handleExport('SALES_REVENUE_IDR', quickFormatMap[fmt])}
          >
            <p className="text-[11px] text-cf-muted">
              Quick-export applies the active UTC date range and filters to Sales &amp; Revenue.
            </p>
          </AdminTableFilterExportPanel>
        </div>
      </div>

      <AdminKpiStrip items={kpiCards} />

      {tab === 'breach' ? (
        <BreachIncidentsPanel adminPrefix={adminPrefix} />
      ) : (
        <div className="space-y-5">
          <div className="flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs text-cf-umber">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Privacy Exclusion Guarantee:</strong> Raw KTP NIKs, face verification
              artifacts, live chat message text, and symptom image URLs are strictly excluded from
              all 7 report exports. CSV cells are formula-neutralized and HTML snapshots run with an
              isolated script-free Content-Security-Policy.
            </span>
          </div>

          <section
            aria-label="Report export filter criteria"
            className="grid grid-cols-1 gap-3 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:grid-cols-2 lg:grid-cols-4"
          >
            <div>
              <label htmlFor={fromId} className="mb-1 flex items-center gap-1 text-xs font-semibold text-cf-ink">
                <Calendar className="h-3.5 w-3.5 text-cf-muted" aria-hidden="true" />
                From (UTC Inclusive)
              </label>
              <input
                id={fromId}
                type="date"
                value={fromUtc}
                onChange={(e) => setFromUtc(e.target.value)}
                className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
              />
            </div>
            <div>
              <label htmlFor={toId} className="mb-1 block text-xs font-semibold text-cf-ink">
                To (UTC Inclusive)
              </label>
              <input
                id={toId}
                type="date"
                value={toUtc}
                onChange={(e) => setToUtc(e.target.value)}
                className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
              />
            </div>
            <div>
              <label htmlFor={statusId} className="mb-1 block text-xs font-semibold text-cf-ink">
                Status Filter (Optional)
              </label>
              <input
                id={statusId}
                type="text"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                placeholder="e.g. PAID_PROCESSING"
                className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink"
              />
            </div>
            <div>
              <label htmlFor={modeId} className="mb-1 block text-xs font-semibold text-cf-ink">
                Fulfillment Mode (Optional)
              </label>
              <select
                id={modeId}
                value={fulfillmentMode}
                onChange={(e) => setFulfillmentMode(e.target.value)}
                className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
              >
                <option value="">All modes</option>
                <option value="REGULAR">Regular</option>
                <option value="INSTANT">Instant</option>
                <option value="SAME_DAY">Same Day</option>
                <option value="CLINIC_SELF_PICKUP">Clinic Self-Pickup</option>
              </select>
            </div>
          </section>

          {exportError ? <ValidationErrorBanner message={exportError} /> : null}
          {exportSuccess ? (
            <div className="rounded-md border border-cf-border bg-[#DCFCE7] px-3.5 py-2 text-xs font-medium text-[#14532D]">
              {exportSuccess}
            </div>
          ) : null}

          {loading ? (
            <LoadingSkeleton heightClass="h-64" label="Loading report catalog" />
          ) : error ? (
            <ApiErrorBanner message={error} onRetry={() => void load()} />
          ) : !summary || summary.catalog.length === 0 ? (
            <EmptyState
              title="No reports configured"
              description="Report definitions could not be loaded right now."
            />
          ) : (
            <section aria-label="Available operational reports" className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {summary.catalog.map((item) => (
                <article
                  key={item.reportType}
                  className="flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
                >
                  <div>
                    <h2 className="font-display text-sm font-bold text-cf-ink">{item.title}</h2>
                    <p className="mt-1 text-xs leading-relaxed text-cf-muted">{item.description}</p>
                    <p className="mt-2 font-mono text-[11px] text-cf-navy">{item.reportType}</p>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-cf-border pt-3">
                    <button
                      type="button"
                      disabled={busyKey === `${item.reportType}:CSV`}
                      onClick={() => void handleExport(item.reportType, 'CSV')}
                      className="inline-flex items-center gap-1.5 rounded-pill border border-cf-navy bg-cf-sky px-3 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download CSV</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `${item.reportType}:HTML`}
                      onClick={() => void handleExport(item.reportType, 'HTML')}
                      className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-ink hover:bg-cf-cyan disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download HTML Snapshot</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `${item.reportType}:PRINTABLE_HTML_PDF`}
                      onClick={() => void handleExport(item.reportType, 'PRINTABLE_HTML_PDF')}
                      className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-apricot px-3 py-1.5 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Open Printable PDF View</span>
                    </button>
                    {busyKey?.startsWith(`${item.reportType}:`) ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-cf-muted">
                        <Download className="h-3 w-3 animate-pulse" aria-hidden="true" />
                        Generating...
                      </span>
                    ) : null}
                  </div>
                </article>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
