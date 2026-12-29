'use client';

import { BarChart3, Calendar, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../_components/AdminShell';
import {
  fetchAdminAnalytics,
  formatBigIntIdr,
  type AdminAnalyticsResponse,
} from '../_components/admin-analytics-api';

type RangeKey = '7d' | '30d' | '90d' | 'custom';

function TrendAreaChart({ trend }: { trend: AdminAnalyticsResponse['trend'] }) {
  const width = 760;
  const height = 220;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 34;

  const { maxVal, orderPath, consultPath, orderArea, labels } = useMemo(() => {
    if (trend.length === 0) {
      return { maxVal: 1, orderPath: '', consultPath: '', orderArea: '', labels: [] as Array<{ x: number; text: string }> };
    }
    const vals = trend.flatMap((t) => [Number(t.orderRevenueIdr), Number(t.consultRevenueIdr)]);
    const peak = Math.max(1000, ...vals);
    const chartW = width - padL - padR;
    const chartH = height - padT - padB;
    const xAt = (i: number) =>
      trend.length === 1 ? padL + chartW / 2 : padL + (i / (trend.length - 1)) * chartW;
    const yAt = (v: number) => padT + chartH - (v / peak) * chartH;

    const oPts = trend.map((t, i) => `${xAt(i).toFixed(1)},${yAt(Number(t.orderRevenueIdr)).toFixed(1)}`);
    const cPts = trend.map((t, i) => `${xAt(i).toFixed(1)},${yAt(Number(t.consultRevenueIdr)).toFixed(1)}`);
    const baseY = (padT + chartH).toFixed(1);
    const firstX = xAt(0).toFixed(1);
    const lastX = xAt(trend.length - 1).toFixed(1);

    const step = Math.max(1, Math.ceil(trend.length / 6));
    const lbls = trend
      .map((t, i) => ({ i, x: xAt(i), text: t.date.slice(5) }))
      .filter((item, idx) => item.i % step === 0 || idx === trend.length - 1);

    return {
      maxVal: peak,
      orderPath: `M ${oPts.join(' L ')}`,
      consultPath: `M ${cPts.join(' L ')}`,
      orderArea: `M ${firstX},${baseY} L ${oPts.join(' L ')} L ${lastX},${baseY} Z`,
      labels: lbls.map(({ x, text }) => ({ x, text })),
    };
  }, [trend]);

  const yTicks = [1, 0.5, 0];

  return (
    <div className="w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Daily revenue trend chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-56 w-full min-w-[520px]"
        role="img"
        aria-label="Daily pharmacy and consultation revenue trend"
      >
        {yTicks.map((ratio) => {
          const y = padT + (height - padT - padB) * (1 - ratio);
          const v = Math.round(maxVal * ratio);
          const label = v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : String(v);
          return (
            <g key={ratio}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="rgba(15,41,66,0.08)" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fill="#475569" fontSize="11" fontFamily="monospace">
                {label}
              </text>
            </g>
          );
        })}
        {orderArea ? <path d={orderArea} fill="rgba(198,231,255,0.45)" /> : null}
        {orderPath ? <path d={orderPath} fill="none" stroke="#0F2942" strokeWidth="2.2" strokeLinejoin="round" /> : null}
        {consultPath ? <path d={consultPath} fill="none" stroke="#B45309" strokeWidth="2" strokeLinejoin="round" strokeDasharray="5 3" /> : null}
        {labels.map((lbl) => (
          <text key={`${lbl.x}-${lbl.text}`} x={lbl.x} y={height - 10} textAnchor="middle" fill="#475569" fontSize="11" fontFamily="monospace">
            {lbl.text}
          </text>
        ))}
      </svg>
    </div>
  );
}

export default function AdminAnalyticsPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const allowed = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  const [mounted, setMounted] = useState(false);
  const [range, setRange] = useState<RangeKey>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AdminAnalyticsResponse | null>(null);

  const fromId = useId();
  const toId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  const load = useCallback(async () => {
    if (!adminPrefix || !allowed) {
      setLoading(false);
      return;
    }
    setValidationError(null);
    const params = new URLSearchParams({ range });
    if (range === 'custom') {
      if (!customFrom || !customTo) {
        setValidationError('Select both UTC start and end dates for a custom range.');
        setLoading(false);
        return;
      }
      if (customTo < customFrom) {
        setValidationError('End date must be on or after start date.');
        setLoading(false);
        return;
      }
      params.set('from', customFrom);
      params.set('to', customTo);
    }

    setLoading(true);
    setError(null);
    const res = await fetchAdminAnalytics(adminPrefix, `?${params.toString()}`);
    if (res.ok && res.data) {
      setData(res.data);
    } else {
      setError(res.message ?? 'Unable to load analytics metrics.');
    }
    setLoading(false);
  }, [adminPrefix, allowed, range, customFrom, customTo]);

  useEffect(() => {
    if (range !== 'custom') {
      void load();
    }
  }, [range, load]);

  if (!allowed) {
    return (
      <PermissionGuardState
        title="Admin Manager or Developer access required"
        description="Analytics and funnel conversion reports are restricted to Admin Manager and Developer roles."
      />
    );
  }

  const kpiCards: AdminKpiItem[] = [
    {
      id: 'otc-conversion',
      label: 'OTC Conversion Rate',
      value: data ? `${data.kpis.otcConversionRate.toFixed(1)}%` : '—',
      trend: 'Paid OTC orders vs created',
      tooltip: 'Percentage of OTC-containing orders created in the selected range that reached paid finality.',
      tone: 'success',
    },
    {
      id: 'chat-rx-fulfillment',
      label: 'Chat-to-Rx Fulfillment',
      value: data ? `${data.kpis.chatToRxFulfillment.toFixed(1)}%` : '—',
      trend: 'Path A online & Path B pickup',
      tooltip: 'Percentage of issued E-Prescriptions fulfilled via online checkout or offline clinic pickup.',
    },
    {
      id: 'appt-confirm-pay',
      label: 'Appt Confirm-to-Pay',
      value: data ? `${data.kpis.apptConfirmToPay.toFixed(1)}%` : '—',
      trend: 'Settled within 24h hold',
      tooltip: 'Percentage of doctor-confirmed 30-minute clinic appointments settled within the 24-hour window.',
    },
    {
      id: 'net-revenue-30d',
      label: 'Net Revenue (30d)',
      value: data ? formatBigIntIdr(data.kpis.netRevenue30dIdr) : '—',
      trend: 'Exact IDR (orders + chats + appts)',
      tooltip: 'Combined settled revenue in Indonesian Rupiah over the trailing 30 days.',
      tone: 'success',
    },
  ];

  const hasAnyActivity = Boolean(
    data &&
      (data.funnels.some((f) => f.stages.some((s) => s.count > 0)) ||
        data.trend.some((t) => Number(t.totalRevenueIdr) > 0)),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">Analytics &amp; OKR Funnels</h1>
          <p className="text-xs text-cf-muted">
            PostgreSQL native revenue rollups and the 3 V1 conversion funnels paired with
            non-blocking, PII-scrubbed PostHog Free Tier telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Analytics date range" className="inline-flex rounded-pill border border-cf-border-strong bg-cf-surface p-0.5">
            {(['7d', '30d', '90d', 'custom'] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={range === key}
                onClick={() => setRange(key)}
                className={`rounded-pill px-3 py-1.5 text-xs font-semibold transition-colors duration-micro ${
                  range === key
                    ? 'bg-cf-sky text-cf-navy'
                    : 'text-cf-muted hover:text-cf-ink'
                }`}
              >
                {key === 'custom' ? 'Custom' : key.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-surface px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {range === 'custom' ? (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
          <div>
            <label htmlFor={fromId} className="mb-1 flex items-center gap-1 text-xs font-semibold text-cf-ink">
              <Calendar className="h-3.5 w-3.5 text-cf-muted" aria-hidden="true" />
              From (UTC)
            </label>
            <input
              id={fromId}
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
            />
          </div>
          <div>
            <label htmlFor={toId} className="mb-1 block text-xs font-semibold text-cf-ink">
              To (UTC)
            </label>
            <input
              id={toId}
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            Apply Range
          </button>
        </div>
      ) : null}

      {validationError ? <ValidationErrorBanner message={validationError} /> : null}

      <div className="flex items-center gap-2 rounded-md border border-cf-border bg-cf-cyan/50 px-3.5 py-2 text-xs text-cf-navy">
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Strict PII scrubbing active: zero KTP NIK, email, phone, address, or chat message text is
          displayed here or transmitted to analytics telemetry.
        </span>
      </div>

      <AdminKpiStrip items={kpiCards} />

      {loading ? (
        <LoadingSkeleton heightClass="h-64" label="Loading analytics charts and OKR funnels" />
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void load()} />
      ) : !data ? (
        <EmptyState
          title="No analytics data available"
          description="Select a date range and retry to inspect revenue trends and conversion funnels."
        />
      ) : (
        <div className="space-y-6">
          <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 font-display text-base font-bold text-cf-ink">
                  <BarChart3 className="h-4 w-4 text-cf-navy" aria-hidden="true" />
                  <span>Revenue &amp; Consultations Trend</span>
                </h2>
                <p className="text-xs text-cf-muted">
                  UTC window:{' '}
                  <span className="font-mono tabular-nums">
                    {mounted ? `${data.from} to ${data.to}` : '—'}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-1.5 text-cf-navy">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#0F2942]" aria-hidden="true" />
                  Pharmacy Orders (IDR)
                </span>
                <span className="inline-flex items-center gap-1.5 text-cf-umber">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#B45309]" aria-hidden="true" />
                  Chats &amp; Appointments (IDR)
                </span>
              </div>
            </div>
            <TrendAreaChart trend={data.trend} />
            {!hasAnyActivity ? (
              <p className="mt-2 text-center text-xs text-cf-muted">
                No settled revenue transactions occurred in this UTC date window.
              </p>
            ) : null}
          </section>

          <section aria-label="V1 OKR conversion funnels" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {data.funnels.map((funnel) => (
              <article
                key={funnel.id}
                className="flex flex-col rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
              >
                <h2 className="font-display text-sm font-bold text-cf-ink">{funnel.label}</h2>
                <div className="mt-4 space-y-3.5">
                  {funnel.stages.map((stage, idx) => {
                    const widthPct = Math.min(100, Math.max(stage.count > 0 ? 4 : 0, stage.ratePct));
                    const barColor =
                      idx === 0
                        ? 'bg-cf-navy'
                        : idx === 1
                          ? 'bg-[#2563EB]'
                          : idx === 2
                            ? 'bg-[#15803D]'
                            : 'bg-[#B45309]';
                    return (
                      <div key={stage.label} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-cf-ink">{stage.label}</span>
                          <span className="font-mono text-cf-muted tabular-nums">
                            {stage.count} ({stage.ratePct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-pill bg-cf-cyan">
                          <div
                            className={`h-full rounded-pill ${barColor}`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
