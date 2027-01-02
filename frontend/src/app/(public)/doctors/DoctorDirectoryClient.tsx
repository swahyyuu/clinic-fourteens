'use client';

import type { ConsultationDiscountType } from '@clinic-fourteens/shared';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  MessageSquareHeart,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { DoctorAvatar3D } from '@/components/ui/DoctorAvatar3D';
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { FeeDiscountDisplay } from '@/components/ui/FeeDiscountDisplay';
import { NotifyWhenOnlineButton } from '@/components/ui/NotifyWhenOnlineButton';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import { SearchAutocomplete } from '@/components/ui/SearchAutocomplete';
import {
  ApiErrorBanner,
  EmptyState,
  SkeletonCardGrid,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { useHorizontalScrollArrows } from '@/hooks/useHorizontalScrollArrows';
import type { DoctorsListResponse } from '@/lib/public-api';

interface DoctorDirectoryClientProps {
  initialData: DoctorsListResponse | null;
  initialError?: boolean;
  initialQuery?: string;
  initialFilters?: Partial<DoctorDirectoryInitialFilters>;
}

export interface DoctorDirectoryInitialFilters {
  specialties: string[];
  consultationTypes: ConsultationDiscountType[];
  hasDiscount: boolean;
  onlineNow: boolean;
  minFeeIdr: string;
  maxFeeIdr: string;
}

type FilterState = DoctorDirectoryInitialFilters;

const EMPTY_FILTERS: FilterState = {
  specialties: [],
  consultationTypes: [],
  hasDiscount: false,
  onlineNow: false,
  minFeeIdr: '',
  maxFeeIdr: '',
};

const CONSULTATION_TYPE_OPTIONS: Array<{ value: ConsultationDiscountType; label: string }> = [
  { value: 'APPOINTMENT', label: 'Appointment' },
  { value: 'LIVE_CONSULTATION', label: 'Live Consultation' },
  { value: 'OBAT_KERAS_CONSULTATION', label: 'Obat Keras Consultation' },
];

export function DoctorDirectoryClient({
  initialData,
  initialError = false,
  initialQuery = '',
  initialFilters,
}: DoctorDirectoryClientProps) {
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    scrollLeft: number;
    moved: boolean;
  }>({ active: false, startX: 0, scrollLeft: 0, moved: false });

  const initialAuth = Boolean(initialData?.viewerAuthenticated);
  const [hydratedFilters] = useState<FilterState>(() => ({
    specialties: initialFilters?.specialties ?? EMPTY_FILTERS.specialties,
    consultationTypes: initialFilters?.consultationTypes ?? EMPTY_FILTERS.consultationTypes,
    hasDiscount: Boolean(initialFilters?.hasDiscount),
    onlineNow: initialAuth ? Boolean(initialFilters?.onlineNow) : false,
    minFeeIdr: initialFilters?.minFeeIdr ?? '',
    maxFeeIdr: initialFilters?.maxFeeIdr ?? '',
  }));

  const [data, setData] = useState<DoctorsListResponse | null>(initialData);
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState(initialData?.pagination?.page ?? 1);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [appliedFilters, setAppliedFilters] = useState<FilterState>(hydratedFilters);
  const [draftFilters, setDraftFilters] = useState<FilterState>(hydratedFilters);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [validationError, setValidationError] = useState<string | null>(null);

  const viewerAuthenticated = Boolean(data?.viewerAuthenticated);
  const viewerIsDoctor = Boolean(data?.viewerIsDoctor);
  const specialtyList = data?.specialties ?? [];

  const {
    canScrollLeft: canScrollTabsLeft,
    canScrollRight: canScrollTabsRight,
    scrollBy: scrollTabsBy,
  } = useHorizontalScrollArrows(tabsScrollRef, specialtyList.length);

  const loadDoctors = useCallback(
    async (
      nextQuery: string,
      nextFilters: FilterState,
      nextPage: number,
    ) => {
      const trimmed = nextQuery.trim();
      if (trimmed.length > 100) {
        setValidationError('Doctor name search must be at most 100 characters.');
        return;
      }
      if (
        nextFilters.minFeeIdr !== '' &&
        nextFilters.maxFeeIdr !== '' &&
        BigInt(nextFilters.minFeeIdr) > BigInt(nextFilters.maxFeeIdr)
      ) {
        setValidationError('Minimum fee cannot exceed maximum fee.');
        return;
      }

      setValidationError(null);
      setLoading(true);
      setError(false);

      try {
        const params = new URLSearchParams();
        if (nextFilters.specialties.length > 0) {
          params.set('specialty', nextFilters.specialties.join(','));
        }
        if (trimmed) params.set('q', trimmed);
        if (nextFilters.consultationTypes.length > 0) {
          params.set('consultationTypes', nextFilters.consultationTypes.join(','));
        }
        if (nextFilters.hasDiscount) params.set('hasDiscount', 'true');
        if (viewerAuthenticated && nextFilters.onlineNow) params.set('onlineNow', 'true');
        if (nextFilters.minFeeIdr !== '') params.set('minFeeIdr', nextFilters.minFeeIdr);
        if (nextFilters.maxFeeIdr !== '') params.set('maxFeeIdr', nextFilters.maxFeeIdr);
        params.set('page', String(nextPage));
        params.set('pageSize', '12');

        const url = `/api/public/doctors?${params.toString()}`;
        const res = await fetch(url, { cache: 'no-store', credentials: 'include' });
        if (!res.ok) {
          if (res.status === 422) {
            const errJson = (await res.json().catch(() => ({}))) as { message?: string };
            setValidationError(errJson.message ?? 'Check your filter values.');
            return;
          }
          throw new Error('Failed to load doctors');
        }
        const json = (await res.json()) as DoctorsListResponse;
        setData(json);

        if (typeof window !== 'undefined') {
          const urlParams = new URLSearchParams(params);
          urlParams.delete('pageSize');
          if (nextPage === 1) urlParams.delete('page');
          const nextUrl = urlParams.toString() ? `/doctors?${urlParams.toString()}` : '/doctors';
          window.history.replaceState(null, '', nextUrl);
        }
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [viewerAuthenticated],
  );

  // Quick search applies immediately (debounced)
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    const handle = setTimeout(() => {
      setPage(1);
      void loadDoctors(query, appliedFilters, 1);
    }, 200);
    return () => clearTimeout(handle);
  }, [query]);

  // Cursor-swipeable specialty tabs without accidental clicks
  const handleTabsPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const el = tabsScrollRef.current;
    if (!el || event.button !== 0) return;
    dragStateRef.current = {
      active: true,
      startX: event.clientX,
      scrollLeft: el.scrollLeft,
      moved: false,
    };
  };

  const handleTabsPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const el = tabsScrollRef.current;
    const state = dragStateRef.current;
    if (!el || !state.active) return;
    const delta = event.clientX - state.startX;
    if (Math.abs(delta) > 5) state.moved = true;
    el.scrollLeft = state.scrollLeft - delta;
  };

  const handleTabsPointerUp = () => {
    dragStateRef.current.active = false;
  };

  const handleSpecialtyTabClick = (slug: string) => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      return;
    }
    const nextSpecialties = slug === 'All' ? [] : [slug];
    const nextFilters = { ...appliedFilters, specialties: nextSpecialties };
    setAppliedFilters(nextFilters);
    setDraftFilters(nextFilters);
    setPage(1);
    void loadDoctors(query, nextFilters, 1);
  };

  const toggleDraftSpecialty = (slug: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      specialties: prev.specialties.includes(slug)
        ? prev.specialties.filter((s) => s !== slug)
        : [...prev.specialties, slug],
    }));
  };

  const toggleDraftConsultType = (val: ConsultationDiscountType) => {
    setDraftFilters((prev) => ({
      ...prev,
      consultationTypes: prev.consultationTypes.includes(val)
        ? prev.consultationTypes.filter((t) => t !== val)
        : [...prev.consultationTypes, val],
    }));
  };

  const handleApplyFilters = () => {
    if (
      draftFilters.minFeeIdr !== '' &&
      draftFilters.maxFeeIdr !== '' &&
      BigInt(draftFilters.minFeeIdr) > BigInt(draftFilters.maxFeeIdr)
    ) {
      setValidationError('Minimum fee cannot exceed maximum fee.');
      return;
    }
    const nextFilters: FilterState = {
      ...draftFilters,
      onlineNow: viewerAuthenticated ? draftFilters.onlineNow : false,
    };
    setAppliedFilters(nextFilters);
    setPage(1);
    setFiltersOpen(false);
    void loadDoctors(query, nextFilters, 1);
  };

  const handleClearAll = () => {
    setQuery('');
    setDraftFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setValidationError(null);
    setPage(1);
    void loadDoctors('', EMPTY_FILTERS, 1);
  };

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];
    for (const slug of appliedFilters.specialties) {
      const name = specialtyList.find((s) => s.slug === slug)?.name ?? slug;
      chips.push({
        key: `spec-${slug}`,
        label: name,
        onRemove: () => {
          const next = {
            ...appliedFilters,
            specialties: appliedFilters.specialties.filter((s) => s !== slug),
          };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void loadDoctors(query, next, 1);
        },
      });
    }
    for (const type of appliedFilters.consultationTypes) {
      const label =
        CONSULTATION_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;
      chips.push({
        key: `type-${type}`,
        label,
        onRemove: () => {
          const next = {
            ...appliedFilters,
            consultationTypes: appliedFilters.consultationTypes.filter((t) => t !== type),
          };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void loadDoctors(query, next, 1);
        },
      });
    }
    if (appliedFilters.hasDiscount) {
      chips.push({
        key: 'discount',
        label: 'Has Discount',
        onRemove: () => {
          const next = { ...appliedFilters, hasDiscount: false };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void loadDoctors(query, next, 1);
        },
      });
    }
    if (viewerAuthenticated && appliedFilters.onlineNow) {
      chips.push({
        key: 'online',
        label: 'Online Now',
        onRemove: () => {
          const next = { ...appliedFilters, onlineNow: false };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void loadDoctors(query, next, 1);
        },
      });
    }
    if (appliedFilters.minFeeIdr !== '' || appliedFilters.maxFeeIdr !== '') {
      chips.push({
        key: 'fee',
        label: `Fee ${appliedFilters.minFeeIdr || '0'}–${appliedFilters.maxFeeIdr || '∞'}`,
        onRemove: () => {
          const next = { ...appliedFilters, minFeeIdr: '', maxFeeIdr: '' };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void loadDoctors(query, next, 1);
        },
      });
    }
    return chips;
  }, [appliedFilters, specialtyList, viewerAuthenticated, query, loadDoctors]);

  const specialties = [
    { slug: 'All', name: 'All Specialist' },
    ...specialtyList,
  ];

  const pagination = data?.pagination;

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        {/* Search + compact Filters trigger */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="doctor-search" className="block text-sm font-semibold text-cf-ink">
              Search specialist by name
            </label>
            <SearchAutocomplete
              id="doctor-search"
              value={query}
              onChange={setQuery}
              endpoint="/api/public/search/suggest?scope=doctors"
              placeholder="Search doctor name or specialty..."
              ariaLabel="Search specialist by name"
              containerClassName="mt-2"
              inputClassName="w-full rounded-pill border border-cf-border-strong bg-white py-2.5 pl-10 pr-4 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              onSelectSuggestion={(item) => setQuery(item.value)}
            />
          </div>

          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls="doctor-filters-panel"
            onClick={() => {
              if (!filtersOpen) setDraftFilters(appliedFilters);
              setFiltersOpen((prev) => !prev);
            }}
            className={`inline-flex h-[42px] shrink-0 items-center justify-center gap-2 rounded-pill border px-5 text-sm font-semibold transition-colors duration-micro ${
              filtersOpen || activeChips.length > 0
                ? 'border-cf-navy bg-cf-sky text-cf-navy'
                : 'border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Filters</span>
            {activeChips.length > 0 ? (
              <span
                data-testid="doctor-filters-count"
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-cf-navy px-1.5 font-mono text-[11px] font-bold text-white tabular-nums"
              >
                {activeChips.length}
              </span>
            ) : null}
          </button>
        </div>

        {/* Staged multi-checkbox Filters grid */}
        {filtersOpen ? (
          <div
            id="doctor-filters-panel"
            data-testid="doctor-filters-panel"
            className="space-y-4 rounded-lg border border-cf-border-strong bg-white p-4"
          >
            {specialtyList.length > 0 ? (
              <fieldset className="border-b border-cf-border pb-4">
                <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
                  Specialty Areas
                </legend>
                <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                  {specialtyList.map((spec) => (
                    <label
                      key={spec.slug}
                      className="flex cursor-pointer items-center gap-2 text-sm text-cf-ink"
                    >
                      <input
                        type="checkbox"
                        checked={draftFilters.specialties.includes(spec.slug)}
                        onChange={() => toggleDraftSpecialty(spec.slug)}
                        className="h-4 w-4 rounded border-cf-border-strong accent-cf-navy"
                      />
                      <span>{spec.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}

            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              <fieldset>
                <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
                  Consultation Type
                </legend>
                <div className="mt-2.5 space-y-2">
                  {CONSULTATION_TYPE_OPTIONS.map((opt) => (
                    <label
                      key={opt.value}
                      className="flex cursor-pointer items-center gap-2 text-sm text-cf-ink"
                    >
                      <input
                        type="checkbox"
                        checked={draftFilters.consultationTypes.includes(opt.value)}
                        onChange={() => toggleDraftConsultType(opt.value)}
                        className="h-4 w-4 rounded border-cf-border-strong accent-cf-navy"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
                  Promotions{viewerAuthenticated ? ' & Presence' : ''}
                </legend>
                <div className="mt-2.5 space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-cf-ink">
                    <input
                      type="checkbox"
                      checked={draftFilters.hasDiscount}
                      onChange={(e) =>
                        setDraftFilters((prev) => ({
                          ...prev,
                          hasDiscount: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-cf-border-strong accent-cf-navy"
                    />
                    <span>Has Discount</span>
                  </label>

                  {viewerAuthenticated ? (
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-cf-ink">
                      <input
                        type="checkbox"
                        checked={draftFilters.onlineNow}
                        onChange={(e) =>
                          setDraftFilters((prev) => ({
                            ...prev,
                            onlineNow: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border-cf-border-strong accent-cf-navy"
                      />
                      <span>Online Now</span>
                    </label>
                  ) : null}
                </div>
              </fieldset>

              <fieldset>
                <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
                  Fee Range (IDR)
                </legend>
                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="doctor-min-fee" className="block text-[11px] font-medium text-cf-muted">
                      Min Fee
                    </label>
                    <input
                      id="doctor-min-fee"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={draftFilters.minFeeIdr}
                      onChange={(e) =>
                        setDraftFilters((prev) => ({
                          ...prev,
                          minFeeIdr: e.target.value.replace(/[^0-9]/g, ''),
                        }))
                      }
                      placeholder="0"
                      className="mt-1 w-full rounded-md border border-cf-border-strong bg-cf-surface px-3 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />
                  </div>
                  <div>
                    <label htmlFor="doctor-max-fee" className="block text-[11px] font-medium text-cf-muted">
                      Max Fee
                    </label>
                    <input
                      id="doctor-max-fee"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={draftFilters.maxFeeIdr}
                      onChange={(e) =>
                        setDraftFilters((prev) => ({
                          ...prev,
                          maxFeeIdr: e.target.value.replace(/[^0-9]/g, ''),
                        }))
                      }
                      placeholder="500000"
                      className="mt-1 w-full rounded-md border border-cf-border-strong bg-cf-surface px-3 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />
                  </div>
                </div>
              </fieldset>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cf-border pt-3">
              <button
                type="button"
                onClick={handleClearAll}
                className="rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-muted hover:text-cf-navy"
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyFilters}
                className="rounded-pill bg-cf-sky px-5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Apply
              </button>
            </div>
          </div>
        ) : null}

        {validationError ? (
          <ValidationErrorBanner id="doctor-filter-error" message={validationError} />
        ) : null}

        {/* Active removable filter chips */}
        {activeChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
            {activeChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onRemove}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-navy/20 bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-sky"
              >
                <span>{chip.label}</span>
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ))}
            <button
              type="button"
              onClick={handleClearAll}
              className="text-xs font-semibold text-cf-muted hover:text-cf-navy"
            >
              Clear all
            </button>
          </div>
        ) : null}

        {/* Cursor-swipeable + conditional arrow-clickable specialty category tabs */}
        <div className="flex items-center gap-2">
          {canScrollTabsLeft ? (
            <button
              type="button"
              aria-label="Scroll specialties left"
              onClick={() => scrollTabsBy(-220)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}

          <div
            ref={tabsScrollRef}
            onPointerDown={handleTabsPointerDown}
            onPointerMove={handleTabsPointerMove}
            onPointerUp={handleTabsPointerUp}
            onPointerLeave={handleTabsPointerUp}
            onPointerCancel={handleTabsPointerUp}
            role="group"
            aria-label="Filter by specialty"
            className="flex flex-1 cursor-grab select-none items-center gap-2 overflow-x-auto py-1 [scrollbar-width:none] active:cursor-grabbing [&::-webkit-scrollbar]:hidden"
          >
            {specialties.map((spec) => {
              const active =
                spec.slug === 'All'
                  ? appliedFilters.specialties.length === 0
                  : appliedFilters.specialties.includes(spec.slug);
              return (
                <button
                  key={spec.slug}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSpecialtyTabClick(spec.slug)}
                  className={`shrink-0 whitespace-nowrap rounded-pill border px-3.5 py-1.5 text-xs font-semibold transition-colors duration-micro ${
                    active
                      ? 'border-cf-navy bg-cf-cyan text-cf-navy'
                      : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                  }`}
                >
                  {spec.name}
                </button>
              );
            })}
          </div>

          {canScrollTabsRight ? (
            <button
              type="button"
              aria-label="Scroll specialties right"
              onClick={() => scrollTabsBy(220)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <ApiErrorBanner
          title="Unable to load doctor lists"
          message="Please retry to fetch specialist details."
          onRetry={() => void loadDoctors(query, appliedFilters, page)}
        />
      ) : loading ? (
        <SkeletonCardGrid
          count={6}
          colsClass="grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
          cardHeightClass="h-72"
          label="Loading specialist cards"
        />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title="No specialists match your filters"
          description="Try clearing your search or adjusting the filter options."
          action={
            <button
              type="button"
              onClick={handleClearAll}
              className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Show all specialists
            </button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {data.items.map((doctor, idx) => {
              const showOnline = Boolean(doctor.onlineBadgeVisible && doctor.availabilityStatus);
              const isBusy = showOnline && doctor.availabilityStatus === 'BUSY';
              const isOffline = showOnline && doctor.availabilityStatus === 'OFFLINE';

              return (
                <ScrollReveal3D key={doctor.id} index={idx} className="h-full">
                  <article className="cf-card-interactive flex h-full flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card hover:border-cf-border-strong hover:shadow-nav">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-h-[26px] items-center gap-2">
                          {showOnline ? (
                            <DoctorStatusBadge
                              status={doctor.availabilityStatus}
                              activeChatCount={doctor.activeChatCount}
                              maxActiveChats={doctor.maxActiveChats}
                            />
                          ) : null}
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#14532D]">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          STR/SIP
                        </span>
                      </div>

                      {/* Avatar + name + specialty tagline */}
                      <div className="mt-4 flex min-h-[4rem] items-center gap-3.5">
                        <DoctorAvatar3D
                          name={doctor.fullName}
                          specialtySlug={doctor.specialization.slug}
                        />
                        <div className="min-w-0">
                          <h2 className="line-clamp-2 font-display text-lg font-semibold leading-snug text-cf-ink">
                            <Link
                              href={`/doctors/${doctor.id}`}
                              className="no-underline transition-colors hover:text-cf-navy"
                            >
                              {doctor.fullName}
                            </Link>
                          </h2>
                          <p className="mt-0.5 truncate text-sm font-medium text-cf-navy">
                            {doctor.specialization.name}
                          </p>
                        </div>
                      </div>

                      {/* Symmetrical action buttons row (Profile, Book Visit, aligned Notify slot) */}
                      <div className="mt-4 flex min-h-[36px] flex-wrap items-center gap-2">
                        <Link
                          href={`/doctors/${doctor.id}`}
                          className="inline-flex h-8 items-center justify-center rounded-pill bg-cf-sky px-3.5 text-xs font-semibold text-cf-navy no-underline transition-colors hover:bg-cf-sky-hover"
                        >
                          Profile
                        </Link>
                        {viewerIsDoctor ? (
                          <button
                            type="button"
                            disabled
                            title="Unavailable for doctor accounts"
                            data-testid={`doctor-card-book-disabled-${doctor.id}`}
                            className="inline-flex h-8 cursor-not-allowed items-center justify-center gap-1 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3 text-xs font-semibold text-cf-muted"
                          >
                            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Book Visit</span>
                          </button>
                        ) : (
                          <Link
                            href={`/doctors/${doctor.id}/book`}
                            className="inline-flex h-8 items-center justify-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 text-xs font-semibold text-cf-navy no-underline transition-colors hover:bg-cf-cyan/60"
                          >
                            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Book Visit</span>
                          </Link>
                        )}
                        {viewerIsDoctor ? (
                          <button
                            type="button"
                            disabled
                            title="Unavailable for doctor accounts"
                            data-testid={`doctor-card-notify-disabled-${doctor.id}`}
                            className="inline-flex h-8 cursor-not-allowed items-center justify-center rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3 text-xs font-semibold text-cf-muted"
                          >
                            Notify
                          </button>
                        ) : viewerAuthenticated && doctor.notifyEnabled ? (
                          <NotifyWhenOnlineButton
                            doctorId={doctor.id}
                            initialFollowing={Boolean(doctor.isFollowingOnline)}
                            enabled={Boolean(doctor.notifyEnabled)}
                            isAuthenticated={viewerAuthenticated}
                            compact
                          />
                        ) : null}
                      </div>

                      <dl className="mt-4 space-y-2.5 border-t border-cf-border pt-4 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-cf-muted">Live Consultation (15 min)</dt>
                          <dd>
                            <FeeDiscountDisplay
                              quote={doctor.pricing?.liveConsultation}
                              fallbackFeeIdr={doctor.generalChatFeeIdr}
                            />
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-cf-muted">Obat Keras Consultation</dt>
                          <dd>
                            <FeeDiscountDisplay
                              quote={doctor.pricing?.obatKerasConsultation}
                              fallbackFeeIdr={doctor.obatKerasChatFeeIdr}
                              emphasize
                            />
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-cf-muted">Clinic Appointment (30 min)</dt>
                          <dd>
                            <FeeDiscountDisplay
                              quote={doctor.pricing?.appointment}
                              fallbackFeeIdr={doctor.appointmentFeeIdr}
                            />
                          </dd>
                        </div>
                        {showOnline && typeof doctor.activeChatCount === 'number' ? (
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-cf-muted">Active chats</dt>
                            <dd className="font-mono text-cf-ink tabular-nums">
                              {doctor.activeChatCount}/{doctor.maxActiveChats}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>

                    <div className="mt-auto pt-5">
                      {viewerIsDoctor ? (
                        <button
                          type="button"
                          disabled
                          data-testid={`doctor-card-consult-disabled-${doctor.id}`}
                          className="inline-flex h-10 w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3 text-xs font-semibold text-cf-muted"
                        >
                          <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Unavailable for doctor accounts</span>
                        </button>
                      ) : isBusy ? (
                        <button
                          type="button"
                          disabled
                          className="inline-flex h-10 w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3 text-xs font-semibold text-cf-muted"
                        >
                          <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Busy (5/5)</span>
                        </button>
                      ) : isOffline ? (
                        <button
                          type="button"
                          disabled
                          className="inline-flex h-10 w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3 text-xs font-semibold text-cf-muted"
                        >
                          <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Offline</span>
                        </button>
                      ) : (
                        <Link
                          href={`/consultations/new?doctorId=${encodeURIComponent(doctor.id)}&type=GENERAL_SPECIALIST`}
                          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-pill bg-cf-apricot px-3 text-xs font-semibold text-cf-umber no-underline transition-colors hover:bg-cf-apricot-hover"
                        >
                          <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Start Live Consultation</span>
                        </Link>
                      )}
                    </div>
                  </article>
                </ScrollReveal3D>
              );
            })}
          </div>

          {pagination && pagination.totalPages > 1 ? (
            <nav
              aria-label="Doctor lists pagination"
              className="flex items-center justify-center gap-2 pt-2"
            >
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => {
                  const next = pagination.page - 1;
                  setPage(next);
                  void loadDoctors(query, appliedFilters, next);
                }}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Previous</span>
              </button>
              <span className="px-2 font-mono text-xs text-cf-muted tabular-nums">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => {
                  const next = pagination.page + 1;
                  setPage(next);
                  void loadDoctors(query, appliedFilters, next);
                }}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
