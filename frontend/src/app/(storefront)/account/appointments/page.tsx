'use client';

import {
  APPOINTMENT_STATUSES,
  buildGoogleCalendarUrl,
  formatIdr,
  isAppointmentCalendarExportable,
} from '@clinic-fourteens/shared';
import { Calendar, CalendarClock, CalendarPlus, ChevronRight, Clock, Download, List } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  CompactFilterPanel,
  type FilterChipItem,
} from '@/components/ui/CompactFilterPanel';
import { FeeDiscountDisplay } from '@/components/ui/FeeDiscountDisplay';
import { PaginationBar } from '@/components/ui/PaginationBar';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import {
  formatHoldCountdown,
  getAppointmentStatusMeta,
  type AppointmentItem,
} from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';
import { AppointmentsWibCalendar } from './_components/AppointmentsWibCalendar';

interface SpecialtyOption {
  id: string;
  slug: string;
  name: string;
}

type AppointmentViewMode = 'list' | 'calendar';

interface ApptFilterState {
  specialties: string[];
  statuses: string[];
  view: AppointmentViewMode;
}

function parseCsv(raw: string | null, allowed?: readonly string[]): string[] {
  if (!raw) return [];
  const allowedSet = allowed ? new Set(allowed) : null;
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v.length > 0 && (!allowedSet || allowedSet.has(v.toUpperCase()))),
    ),
  );
}

function parseViewParam(raw: string | null): AppointmentViewMode {
  return raw?.trim().toLowerCase() === 'calendar' ? 'calendar' : 'list';
}

function AccountAppointmentsContent() {
  const searchParams = useSearchParams();

  const initialFilters = useMemo<ApptFilterState>(
    () => ({
      specialties: parseCsv(searchParams.get('specialty')).map((v) => v.toLowerCase()),
      statuses: parseCsv(searchParams.get('status'), APPOINTMENT_STATUSES).map((v) =>
        v.toUpperCase(),
      ),
      view: parseViewParam(searchParams.get('view')),
    }),
    [],
  );
  const initialPage = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);

  const [items, setItems] = useState<AppointmentItem[]>([]);
  const [specialties, setSpecialties] = useState<SpecialtyOption[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<ApptFilterState>(initialFilters);
  const [draftFilters, setDraftFilters] = useState<ApptFilterState>(initialFilters);
  const [page, setPage] = useState(initialPage);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const listPageSize = 12;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const load = useCallback(async (filters: ApptFilterState, nextPage: number) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (filters.specialties.length > 0) params.set('specialty', filters.specialties.join(','));
    if (filters.statuses.length > 0) params.set('status', filters.statuses.join(','));
    const effectivePage = filters.view === 'calendar' ? 1 : nextPage;
    const effectivePageSize = filters.view === 'calendar' ? 100 : listPageSize;
    params.set('page', String(effectivePage));
    params.set('pageSize', String(effectivePageSize));

    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams();
      if (filters.specialties.length > 0) urlParams.set('specialty', filters.specialties.join(','));
      if (filters.statuses.length > 0) urlParams.set('status', filters.statuses.join(','));
      if (filters.view === 'calendar') urlParams.set('view', 'calendar');
      if (filters.view === 'list' && nextPage > 1) urlParams.set('page', String(nextPage));
      const nextUrl = urlParams.toString()
        ? `/account/appointments?${urlParams.toString()}`
        : '/account/appointments';
      window.history.replaceState(null, '', nextUrl);
    }

    const res = await apiRequest<{
      items: AppointmentItem[];
      specialties?: SpecialtyOption[];
      pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      total?: number;
      totalPages?: number;
    }>(`/api/account/appointments?${params.toString()}`);
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load your clinic appointments.');
      return;
    }
    setItems(res.data.items);
    setTotal(res.data.pagination?.total ?? res.data.total ?? res.data.items.length);
    setTotalPages(res.data.pagination?.totalPages ?? res.data.totalPages ?? 1);
    if (Array.isArray(res.data.specialties)) {
      setSpecialties(res.data.specialties);
    }
  }, []);

  useEffect(() => {
    void load(appliedFilters, page);
  }, [appliedFilters, page, load]);

  const toggleDraftSpecialty = (slug: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      specialties: prev.specialties.includes(slug)
        ? prev.specialties.filter((s) => s !== slug)
        : [...prev.specialties, slug],
    }));
  };

  const toggleDraftStatus = (status: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      statuses: prev.statuses.includes(status)
        ? prev.statuses.filter((s) => s !== status)
        : [...prev.statuses, status],
    }));
  };

  const handleApply = () => {
    setAppliedFilters({ ...draftFilters });
    setPage(1);
    setFiltersOpen(false);
  };

  // Clear all resets specialty/status filters and returns view mode cleanly to default 'list'
  const handleClearAll = () => {
    const empty: ApptFilterState = { specialties: [], statuses: [], view: 'list' };
    setDraftFilters(empty);
    setAppliedFilters(empty);
    setPage(1);
    setFiltersOpen(false);
  };

  const activeChips: FilterChipItem[] = [
    ...(appliedFilters.view === 'calendar'
      ? [
          {
            key: 'view-calendar',
            label: 'View: Calendar',
            onRemove: () => {
              const next: ApptFilterState = { ...appliedFilters, view: 'list' };
              setAppliedFilters(next);
              setDraftFilters(next);
              setPage(1);
            },
          },
        ]
      : []),
    ...appliedFilters.specialties.map((slug) => ({
      key: `spec-${slug}`,
      label: specialties.find((s) => s.slug === slug)?.name ?? slug,
      onRemove: () => {
        const next = {
          ...appliedFilters,
          specialties: appliedFilters.specialties.filter((s) => s !== slug),
        };
        setAppliedFilters(next);
        setDraftFilters(next);
        setPage(1);
      },
    })),
    ...appliedFilters.statuses.map((st) => ({
      key: `status-${st}`,
      label: getAppointmentStatusMeta(st).label,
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
  ];

  const activeCount =
    appliedFilters.specialties.length +
    appliedFilters.statuses.length +
    (appliedFilters.view === 'calendar' ? 1 : 0);

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-cf-ink">Clinic Appointments</h2>
            <p className="mt-0.5 text-sm text-cf-muted">
              Track 30-minute in-clinic visit requests, 24-hour payment holds, and confirmed visits.
            </p>
          </div>
          <Link
            href="/doctors"
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy no-underline hover:no-underline hover:bg-cf-sky-hover"
          >
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Book New Visit</span>
          </Link>
        </div>

        <div className="mt-4">
          <CompactFilterPanel
            open={filtersOpen}
            onToggleOpen={() => {
              if (!filtersOpen) setDraftFilters(appliedFilters);
              setFiltersOpen((v) => !v);
            }}
            onClose={() => {
              setDraftFilters(appliedFilters);
              setFiltersOpen(false);
            }}
            onApply={handleApply}
            onClearAll={handleClearAll}
            activeCount={activeCount}
            chips={activeChips}
            ariaLabel="Appointment filters"
            groups={[
              {
                id: 'appt-specialty',
                legend: 'Category (Specialty)',
                options: specialties.map((s) => ({ value: s.slug, label: s.name })),
                selected: draftFilters.specialties,
                onToggle: toggleDraftSpecialty,
              },
              {
                id: 'appt-status',
                legend: 'Appointment Status',
                options: APPOINTMENT_STATUSES.map((s) => ({
                  value: s,
                  label: getAppointmentStatusMeta(s).label,
                })),
                selected: draftFilters.statuses,
                onToggle: toggleDraftStatus,
              },
            ]}
            extraContent={
              <fieldset>
                <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
                  View Mode
                </legend>
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  <label
                    className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors duration-micro ${
                      draftFilters.view === 'list'
                        ? 'border-cf-navy/40 bg-cf-cyan/70 text-cf-navy'
                        : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                    }`}
                  >
                    <input
                      type="radio"
                      name="appt-view-mode"
                      value="list"
                      data-testid="appt-filter-view-list"
                      checked={draftFilters.view === 'list'}
                      onChange={() => setDraftFilters((prev) => ({ ...prev, view: 'list' }))}
                      className="h-4 w-4 shrink-0 accent-[#0F2942]"
                    />
                    <List className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>List</span>
                  </label>
                  <label
                    className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors duration-micro ${
                      draftFilters.view === 'calendar'
                        ? 'border-cf-navy/40 bg-cf-cyan/70 text-cf-navy'
                        : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                    }`}
                  >
                    <input
                      type="radio"
                      name="appt-view-mode"
                      value="calendar"
                      data-testid="appt-filter-view-calendar"
                      checked={draftFilters.view === 'calendar'}
                      onChange={() => setDraftFilters((prev) => ({ ...prev, view: 'calendar' }))}
                      className="h-4 w-4 shrink-0 accent-[#0F2942]"
                    />
                    <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Calendar</span>
                  </label>
                </div>
              </fieldset>
            }
          />
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading appointment card" />
          <LoadingSkeleton heightClass="h-28" label="Loading appointment card" />
        </div>
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void load(appliedFilters, page)} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-5 w-5" aria-hidden="true" />}
          title="No clinic appointments found"
          description={
            activeCount > 0
              ? 'No appointments match the selected specialty and status filters.'
              : 'Request a 30-minute in-clinic appointment at least 2 calendar days ahead from any specialist profile.'
          }
          action={
            activeCount > 0 ? (
              <button
                type="button"
                onClick={handleClearAll}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Clear Filters
              </button>
            ) : (
              <Link
                href="/doctors"
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy no-underline hover:no-underline hover:bg-cf-sky-hover"
              >
                Browse Specialists
              </Link>
            )
          }
        />
      ) : appliedFilters.view === 'calendar' ? (
        <AppointmentsWibCalendar items={items} />
      ) : (
        <>
          <ul className="space-y-3" data-testid="appointments-list">
            {items.map((appt) => {
              const meta = getAppointmentStatusMeta(appt.status);
              const hasDiscount = Number(appt.discountPercent ?? 0) > 0 && appt.originalFeeIdr;
              const exportable = isAppointmentCalendarExportable(appt.status);
              const gcalUrl = exportable
                ? buildGoogleCalendarUrl({
                    id: appt.id,
                    appointmentRef: appt.appointmentRef,
                    doctorName: appt.doctorName,
                    specialtyName: appt.specialtyName,
                    slotStartAt: appt.slotStartAt,
                    slotEndAt: appt.slotEndAt,
                  })
                : null;
              return (
                <li
                  key={appt.id}
                  className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card transition-colors duration-micro hover:border-cf-border-strong"
                >
                  <Link
                    href={`/account/appointments/${appt.id}`}
                    className="block no-underline hover:no-underline"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-cf-navy tabular-nums">
                            {appt.appointmentRef}
                          </span>
                          <span
                            className={`rounded-pill border px-2.5 py-0.5 text-[11px] font-semibold ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <h3 className="font-display text-base font-bold text-cf-ink">
                          {appt.doctorName} · {appt.specialtyName}
                        </h3>
                        <p className="font-mono text-xs text-cf-muted tabular-nums">
                          {appt.slotLabelWib}
                        </p>
                        {mounted &&
                        nowMs > 0 &&
                        appt.status === 'AWAITING_PAYMENT_24H' &&
                        appt.paymentExpiresAt ? (
                          <p className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-cf-umber tabular-nums">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              Pay within {formatHoldCountdown(appt.paymentExpiresAt, nowMs)}
                            </span>
                          </p>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-3">
                        {hasDiscount ? (
                          <FeeDiscountDisplay
                            quote={{
                              originalFeeIdr: appt.originalFeeIdr!,
                              finalFeeIdr: appt.finalFeeIdr ?? appt.feeIdr,
                              discountPercent: Number(appt.discountPercent),
                              discountSource:
                                appt.discountSource === 'DOCTOR_OVERRIDE' ||
                                appt.discountSource === 'SPECIALTY_DEFAULT'
                                  ? appt.discountSource
                                  : 'NONE',
                            }}
                            fallbackFeeIdr={appt.feeIdr}
                          />
                        ) : (
                          <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                            {formatIdr(appt.feeIdr)}
                          </span>
                        )}
                        <ChevronRight className="h-4 w-4 text-cf-muted" aria-hidden="true" />
                      </div>
                    </div>
                  </Link>

                  {exportable && gcalUrl ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-cf-border pt-3">
                      <a
                        href={gcalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add to Google Calendar</span>
                      </a>
                      <a
                        href={`/api/account/appointments/${appt.id}/calendar.ics`}
                        className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60 hover:no-underline"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download .ics</span>
                      </a>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <PaginationBar
            page={page}
            totalPages={totalPages}
            totalItems={total}
            pageSize={listPageSize}
            onPageChange={setPage}
            itemLabel="appointments"
          />
        </>
      )}
    </div>
  );
}

export default function AccountAppointmentsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading appointments header" />
          <LoadingSkeleton heightClass="h-28" label="Loading appointments" />
        </div>
      }
    >
      <AccountAppointmentsContent />
    </Suspense>
  );
}
