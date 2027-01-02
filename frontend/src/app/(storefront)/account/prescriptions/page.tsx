'use client';

import {
  RX_FULFILLMENT_PATHS,
  RX_STATUSES,
  isValidIsoCalendarDate,
  type RxFulfillmentPath,
  type RxStatus,
} from '@clinic-fourteens/shared';
import {
  ChevronRight,
  Download,
  Eye,
  FileSignature,
  QrCode,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  CompactFilterPanel,
  type FilterChipItem,
} from '@/components/ui/CompactFilterPanel';
import { PaginationBar } from '@/components/ui/PaginationBar';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { PrescriptionDetail } from '@/lib/pharmacy-api';

const RX_STATUS_BADGE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  ISSUED_SIGNED: 'bg-[#DCFCE7] text-[#14532D]',
  PENDING_KYC: 'bg-cf-apricot text-cf-umber',
  KYC_BLOCKED: 'bg-[#FEE2E2] text-[#7F1D1D]',
  IN_CART_HOLD: 'bg-cf-cyan text-cf-navy',
  PENDING_PAYMENT: 'bg-cf-apricot text-cf-umber',
  CONSUMED_ONLINE: 'bg-cf-sky text-cf-navy',
  ACTIVE_PICKUP: 'bg-[#DBEAFE] text-[#1E3A8A]',
  REDEEMED_OFFLINE: 'bg-cf-sky text-cf-navy',
  EXPIRED_7D: 'bg-slate-200 text-slate-700',
  VOIDED: 'bg-[#FEE2E2] text-[#7F1D1D]',
};

const RX_STATUS_LABELS: Record<RxStatus, string> = {
  DRAFT: 'Draft',
  ISSUED_SIGNED: 'Issued & Signed',
  PENDING_KYC: 'Pending KYC',
  KYC_BLOCKED: 'KYC Blocked',
  IN_CART_HOLD: 'In Cart Hold',
  PENDING_PAYMENT: 'Pending Payment',
  CONSUMED_ONLINE: 'Fulfilled Online',
  ACTIVE_PICKUP: 'Active Pickup Slip',
  REDEEMED_OFFLINE: 'Redeemed at Clinic',
  EXPIRED_7D: 'Expired (7d)',
  VOIDED: 'Voided',
};

const RX_PATH_LABELS: Record<RxFulfillmentPath, string> = {
  PATH_A_ONLINE: 'Path A: Online Cart',
  PATH_B_PICKUP: 'Path B: Clinic Pickup',
  UNASSIGNED: 'Not Yet Selected',
};

interface RxFilterState {
  statuses: string[];
  paths: string[];
  fromDate: string;
  toDate: string;
}

function parseAllowedCsv(raw: string | null, allowed: readonly string[]): string[] {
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

function parseValidDateParam(raw: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  return isValidIsoCalendarDate(trimmed) ? trimmed : '';
}

function PrescriptionsWalletContent() {
  const searchParams = useSearchParams();

  const initialFilters = useMemo<RxFilterState>(() => {
    const fromDate = parseValidDateParam(searchParams.get('fromDate'));
    const toDate = parseValidDateParam(searchParams.get('toDate'));
    const validRange = !fromDate || !toDate || fromDate <= toDate;
    return {
      statuses: parseAllowedCsv(searchParams.get('status'), RX_STATUSES),
      paths: parseAllowedCsv(searchParams.get('path'), RX_FULFILLMENT_PATHS),
      fromDate: validRange ? fromDate : '',
      toDate: validRange ? toDate : '',
    };
  }, []);
  const initialPage = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<RxFilterState>(initialFilters);
  const [draftFilters, setDraftFilters] = useState<RxFilterState>(initialFilters);
  const [filterValidationError, setFilterValidationError] = useState<string | null>(null);
  const [page, setPage] = useState(initialPage);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const pageSize = 12;

  const [items, setItems] = useState<PrescriptionDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const loadPrescriptions = useCallback(async (filters: RxFilterState, nextPage: number) => {
    setLoading(true);
    setApiError(null);

    const params = new URLSearchParams({
      page: String(nextPage),
      pageSize: String(pageSize),
    });
    if (filters.statuses.length > 0) params.set('status', filters.statuses.join(','));
    if (filters.paths.length > 0) params.set('path', filters.paths.join(','));
    if (filters.fromDate) params.set('fromDate', filters.fromDate);
    if (filters.toDate) params.set('toDate', filters.toDate);

    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams();
      if (filters.statuses.length > 0) urlParams.set('status', filters.statuses.join(','));
      if (filters.paths.length > 0) urlParams.set('path', filters.paths.join(','));
      if (filters.fromDate) urlParams.set('fromDate', filters.fromDate);
      if (filters.toDate) urlParams.set('toDate', filters.toDate);
      if (nextPage > 1) urlParams.set('page', String(nextPage));
      const nextUrl = urlParams.toString()
        ? `/account/prescriptions?${urlParams.toString()}`
        : '/account/prescriptions';
      window.history.replaceState(null, '', nextUrl);
    }

    const res = await apiRequest<{
      items: PrescriptionDetail[];
      pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      total?: number;
      totalPages?: number;
    }>(`/api/account/prescriptions?${params.toString()}`);
    setLoading(false);
    if (!res.ok || !res.data) {
      setApiError(res.message ?? 'Unable to load your E-Prescriptions.');
      return;
    }
    setItems(res.data.items);
    setTotal(res.data.pagination?.total ?? res.data.total ?? res.data.items.length);
    setTotalPages(res.data.pagination?.totalPages ?? res.data.totalPages ?? 1);
  }, []);

  useEffect(() => {
    void loadPrescriptions(appliedFilters, page);
  }, [appliedFilters, page, loadPrescriptions]);

  const toggleDraftStatus = (val: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      statuses: prev.statuses.includes(val)
        ? prev.statuses.filter((s) => s !== val)
        : [...prev.statuses, val],
    }));
  };

  const toggleDraftPath = (val: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      paths: prev.paths.includes(val)
        ? prev.paths.filter((p) => p !== val)
        : [...prev.paths, val],
    }));
  };

  const handleApplyFilters = () => {
    setFilterValidationError(null);
    if (draftFilters.fromDate && !isValidIsoCalendarDate(draftFilters.fromDate)) {
      setFilterValidationError('Start date must be a valid YYYY-MM-DD date.');
      return;
    }
    if (draftFilters.toDate && !isValidIsoCalendarDate(draftFilters.toDate)) {
      setFilterValidationError('End date must be a valid YYYY-MM-DD date.');
      return;
    }
    if (draftFilters.fromDate && draftFilters.toDate && draftFilters.fromDate > draftFilters.toDate) {
      setFilterValidationError('Start date cannot be after end date.');
      return;
    }
    setAppliedFilters({ ...draftFilters });
    setPage(1);
    setFiltersOpen(false);
  };

  const handleClearFilters = () => {
    const empty: RxFilterState = { statuses: [], paths: [], fromDate: '', toDate: '' };
    setFilterValidationError(null);
    setDraftFilters(empty);
    setAppliedFilters(empty);
    setPage(1);
    setFiltersOpen(false);
  };

  const activeChips: FilterChipItem[] = [
    ...appliedFilters.statuses.map((st) => ({
      key: `status-${st}`,
      label: RX_STATUS_LABELS[st as RxStatus] ?? st.replaceAll('_', ' '),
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
    ...appliedFilters.paths.map((p) => ({
      key: `path-${p}`,
      label: RX_PATH_LABELS[p as RxFulfillmentPath] ?? p,
      onRemove: () => {
        const next = {
          ...appliedFilters,
          paths: appliedFilters.paths.filter((item) => item !== p),
        };
        setAppliedFilters(next);
        setDraftFilters(next);
        setPage(1);
      },
    })),
    ...(appliedFilters.fromDate
      ? [
          {
            key: 'from-date',
            label: `From: ${appliedFilters.fromDate}`,
            onRemove: () => {
              const next = { ...appliedFilters, fromDate: '' };
              setAppliedFilters(next);
              setDraftFilters(next);
              setPage(1);
            },
          },
        ]
      : []),
    ...(appliedFilters.toDate
      ? [
          {
            key: 'to-date',
            label: `To: ${appliedFilters.toDate}`,
            onRemove: () => {
              const next = { ...appliedFilters, toDate: '' };
              setAppliedFilters(next);
              setDraftFilters(next);
              setPage(1);
            },
          },
        ]
      : []),
  ];

  const activeCount =
    appliedFilters.statuses.length +
    appliedFilters.paths.length +
    (appliedFilters.fromDate ? 1 : 0) +
    (appliedFilters.toDate ? 1 : 0);

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-cf-ink">E-Prescription Wallet</h2>
            <p className="mt-1 text-sm text-cf-muted">
              Doctor-signed Ed25519 prescriptions issued after specialist consultations. Complete KTP
              NIK and Face Confirmation to fulfill once online (Path A) or via Clinic Pickup Slip
              (Path B).
            </p>
          </div>
          {!loading ? (
            <span className="font-mono text-xs font-semibold text-cf-muted tabular-nums">
              {total} prescription{total === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>

        <div className="mt-4">
          <CompactFilterPanel
            open={filtersOpen}
            onToggleOpen={() => {
              if (!filtersOpen) {
                setDraftFilters(appliedFilters);
                setFilterValidationError(null);
              }
              setFiltersOpen((v) => !v);
            }}
            onClose={() => {
              setDraftFilters(appliedFilters);
              setFilterValidationError(null);
              setFiltersOpen(false);
            }}
            onApply={handleApplyFilters}
            onClearAll={handleClearFilters}
            activeCount={activeCount}
            chips={activeChips}
            ariaLabel="Prescription filters"
            groups={[
              {
                id: 'rx-status',
                legend: 'Prescription Status',
                options: RX_STATUSES.map((s) => ({
                  value: s,
                  label: RX_STATUS_LABELS[s],
                })),
                selected: draftFilters.statuses,
                onToggle: toggleDraftStatus,
              },
              {
                id: 'rx-path',
                legend: 'Fulfillment Path',
                options: RX_FULFILLMENT_PATHS.map((p) => ({
                  value: p,
                  label: RX_PATH_LABELS[p],
                })),
                selected: draftFilters.paths,
                onToggle: toggleDraftPath,
              },
            ]}
            extraContent={
              <fieldset className="space-y-2.5">
                <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
                  Issued Date Range (WIB)
                </legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor="rx-from-date" className="block text-[11px] font-medium text-cf-muted">
                      From date
                    </label>
                    <input
                      id="rx-from-date"
                      type="date"
                      value={draftFilters.fromDate}
                      onChange={(e) => {
                        setFilterValidationError(null);
                        setDraftFilters((prev) => ({ ...prev, fromDate: e.target.value }));
                      }}
                      className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />
                  </div>
                  <div>
                    <label htmlFor="rx-to-date" className="block text-[11px] font-medium text-cf-muted">
                      To date
                    </label>
                    <input
                      id="rx-to-date"
                      type="date"
                      value={draftFilters.toDate}
                      onChange={(e) => {
                        setFilterValidationError(null);
                        setDraftFilters((prev) => ({ ...prev, toDate: e.target.value }));
                      }}
                      className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />
                  </div>
                </div>
                {filterValidationError ? (
                  <ValidationErrorBanner message={filterValidationError} />
                ) : null}
              </fieldset>
            }
          />
        </div>
      </div>

      {apiError ? (
        <ApiErrorBanner
          message={apiError}
          onRetry={() => void loadPrescriptions(appliedFilters, page)}
        />
      ) : loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading prescription" />
          <LoadingSkeleton heightClass="h-28" label="Loading prescription" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<FileSignature className="h-5 w-5" aria-hidden="true" />}
          title="No E-Prescriptions found"
          description={
            activeCount > 0
              ? 'No E-Prescriptions match your selected status, fulfillment path, or WIB date range.'
              : 'Signed E-Prescriptions issued by Clinic Fourteens specialists will appear here for 7 days.'
          }
          action={
            activeCount > 0 ? (
              <button
                type="button"
                onClick={handleClearFilters}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Clear Filters
              </button>
            ) : (
              <Link
                href="/doctors"
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
              >
                Browse Specialists
              </Link>
            )
          }
        />
      ) : (
        <>
          <ul className="space-y-3" aria-label="Your E-Prescriptions" data-testid="prescriptions-list">
            {items.map((rx) => (
              <li
                key={rx.id}
                className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card transition-colors duration-micro hover:border-cf-border-strong"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <Link
                    href={`/account/prescriptions/${rx.id}`}
                    className="flex-1 space-y-1 no-underline hover:no-underline"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                        {rx.pickupRefId}
                      </span>
                      <span
                        className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                          RX_STATUS_BADGE[rx.status] ?? 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {RX_STATUS_LABELS[rx.status as RxStatus] ?? rx.status.replaceAll('_', ' ')}
                      </span>
                      {rx.fulfillmentPath && rx.fulfillmentPath !== 'UNASSIGNED' ? (
                        <span className="rounded-pill border border-cf-border bg-white px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                          {RX_PATH_LABELS[rx.fulfillmentPath]}
                        </span>
                      ) : null}
                      {rx.signatureVerified ? (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Ed25519 Verified</span>
                        </span>
                      ) : null}
                      {rx.kycRequired &&
                      (rx.status === 'ISSUED_SIGNED' || rx.status === 'KYC_BLOCKED') ? (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2 py-0.5 text-[10px] font-semibold text-cf-umber">
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                          <span>KYC Required</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs font-medium text-cf-ink">
                      {rx.doctor.fullName} · {rx.doctor.specialty}
                    </p>
                    <p className="text-xs text-cf-muted">
                      {rx.items.length} prescribed item(s) · Valid until {rx.expiresAtWib}
                    </p>
                  </Link>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`/api/account/prescriptions/${rx.id}/pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`rx-view-pdf-${rx.id}`}
                      className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60 hover:no-underline"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>View PDF</span>
                    </a>
                    <a
                      href={`/api/account/prescriptions/${rx.id}/pdf?download=1`}
                      data-testid={`rx-download-pdf-${rx.id}`}
                      className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download PDF</span>
                    </a>
                    {rx.status === 'ACTIVE_PICKUP' || rx.status === 'REDEEMED_OFFLINE' ? (
                      <Link
                        href={`/account/prescriptions/${rx.id}/slip`}
                        className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-3.5 py-1.5 text-xs font-semibold text-cf-umber no-underline hover:bg-cf-apricot-hover hover:no-underline"
                      >
                        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>View Pickup Slip</span>
                      </Link>
                    ) : null}
                    <Link
                      href={`/account/prescriptions/${rx.id}`}
                      aria-label={`Open E-Prescription ${rx.pickupRefId}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-cf-muted no-underline hover:bg-cf-cyan hover:text-cf-navy hover:no-underline"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <PaginationBar
            page={page}
            totalPages={totalPages}
            totalItems={total}
            pageSize={pageSize}
            onPageChange={setPage}
            itemLabel="prescriptions"
          />
        </>
      )}
    </div>
  );
}

export default function PrescriptionsWalletPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading prescriptions header" />
          <LoadingSkeleton heightClass="h-28" label="Loading prescriptions" />
        </div>
      }
    >
      <PrescriptionsWalletContent />
    </Suspense>
  );
}
