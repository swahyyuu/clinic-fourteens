'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { Bell, CalendarClock, MessageSquareHeart, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import type { DoctorsListResponse } from '@/lib/public-api';

interface DoctorDirectoryClientProps {
  initialData: DoctorsListResponse | null;
  initialError?: boolean;
}

const AVAILABILITY_OPTIONS = [
  { key: 'ALL', label: 'All' },
  { key: 'ONLINE', label: 'Online' },
  { key: 'LEMBUR', label: 'Lembur' },
] as const;

export function DoctorDirectoryClient({
  initialData,
  initialError = false,
}: DoctorDirectoryClientProps) {
  const [data, setData] = useState<DoctorsListResponse | null>(initialData);
  const [specialty, setSpecialty] = useState('All');
  const [availability, setAvailability] = useState<'ALL' | 'ONLINE' | 'LEMBUR'>('ALL');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [validationError, setValidationError] = useState<string | null>(null);

  const loadDoctors = useCallback(
    async (nextSpec: string, nextAvail: string, nextQuery: string) => {
      const trimmed = nextQuery.trim();
      if (trimmed.length > 100) {
        setValidationError('Doctor name search must be at most 100 characters.');
        return;
      }
      setValidationError(null);
      setLoading(true);
      setError(false);

      try {
        const params = new URLSearchParams();
        if (nextSpec !== 'All') params.set('specialty', nextSpec);
        if (nextAvail !== 'ALL') params.set('availability', nextAvail);
        if (trimmed) params.set('q', trimmed);
        const url = params.toString()
          ? `/api/public/doctors?${params.toString()}`
          : '/api/public/doctors';
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error('Failed to load doctors');
        const json = (await res.json()) as DoctorsListResponse;
        setData(json);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (specialty === 'All' && availability === 'ALL' && query === '' && !initialError) return;
    const handle = setTimeout(() => {
      void loadDoctors(specialty, availability, query);
    }, 180);
    return () => clearTimeout(handle);
  }, [specialty, availability, query, loadDoctors, initialError]);

  const specialties = [
    { slug: 'All', name: 'All Specialties' },
    ...(data?.specialties ?? []),
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-8">
            <label htmlFor="doctor-search" className="block text-sm font-semibold text-cf-ink">
              Search specialist by name
            </label>
            <div className="relative mt-2">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
                aria-hidden="true"
              />
              <input
                id="doctor-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search doctor name or specialty..."
                aria-invalid={Boolean(validationError)}
                aria-describedby={validationError ? 'doctor-search-error' : undefined}
                className="w-full rounded-pill border border-cf-border-strong bg-white py-2.5 pl-10 pr-4 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            {validationError ? (
              <ValidationErrorBanner
                id="doctor-search-error"
                message={validationError}
                className="mt-2"
              />
            ) : null}
          </div>

          <div className="md:col-span-4">
            <span className="block text-sm font-semibold text-cf-ink">Availability</span>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Availability filter">
              {AVAILABILITY_OPTIONS.map((opt) => {
                const active = availability === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setAvailability(opt.key)}
                    className={`rounded-pill border px-3.5 py-2 text-xs font-semibold transition-colors duration-micro ${
                      active
                        ? 'border-cf-navy bg-cf-sky text-cf-navy'
                        : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/60 hover:text-cf-navy'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by specialty">
          {specialties.map((spec) => {
            const active = specialty === spec.slug;
            return (
              <button
                key={spec.slug}
                type="button"
                aria-pressed={active}
                onClick={() => setSpecialty(spec.slug)}
                className={`rounded-pill border px-3.5 py-1.5 text-xs font-semibold transition-colors duration-micro ${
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
      </div>

      {error ? (
        <ApiErrorBanner
          title="Unable to load specialist directory"
          message="Please retry to fetch live doctor availability."
          onRetry={() => void loadDoctors(specialty, availability, query)}
        />
      ) : loading ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          <LoadingSkeleton heightClass="h-64" label="Loading specialist card" />
          <LoadingSkeleton heightClass="h-64" label="Loading specialist card" />
          <LoadingSkeleton heightClass="h-64" label="Loading specialist card" />
        </div>
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title="No specialists match your filters"
          description="Try switching availability back to All or clearing the specialty filter."
          action={
            <button
              type="button"
              onClick={() => {
                setSpecialty('All');
                setAvailability('ALL');
                setQuery('');
                void loadDoctors('All', 'ALL', '');
              }}
              className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Show all specialists
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {data.items.map((doctor) => {
            const isBusy = doctor.availabilityStatus === 'BUSY';
            return (
              <article
                key={doctor.id}
                className="flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card transition-colors duration-micro hover:border-cf-border-strong"
              >
                <div className="flex items-start justify-between gap-2">
                  <DoctorStatusBadge
                    status={doctor.availabilityStatus}
                    activeChatCount={doctor.activeChatCount}
                    maxActiveChats={doctor.maxActiveChats}
                  />
                  <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#14532D]">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    STR/SIP
                  </span>
                </div>

                <h2 className="mt-4 font-display text-lg font-semibold text-cf-ink">
                  <Link href={`/doctors/${doctor.id}`} className="hover:text-cf-navy hover:underline">
                    {doctor.fullName}
                  </Link>
                </h2>
                <p className="mt-0.5 text-sm font-medium text-cf-navy">
                  {doctor.specialization.name}
                </p>

                <dl className="mt-4 space-y-2 border-t border-cf-border pt-4 text-xs">
                  <div className="flex items-center justify-between">
                    <dt className="text-cf-muted">General Live Chat (15 min)</dt>
                    <dd className="font-mono font-semibold text-cf-ink tabular-nums">
                      {formatIdr(doctor.generalChatFeeIdr)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-cf-muted">Obat Keras Chat (Discounted)</dt>
                    <dd className="font-mono font-semibold text-cf-navy tabular-nums">
                      {formatIdr(doctor.obatKerasChatFeeIdr)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-cf-muted">Clinic Appointment (30 min)</dt>
                    <dd className="font-mono font-semibold text-cf-ink tabular-nums">
                      {formatIdr(doctor.appointmentFeeIdr)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-cf-muted">Active chat load</dt>
                    <dd className="font-mono text-cf-ink tabular-nums">
                      {doctor.activeChatCount}/{doctor.maxActiveChats}
                    </dd>
                  </div>
                </dl>

                <div className="mt-5 flex flex-wrap gap-2">
                  {isBusy ? (
                    <button
                      type="button"
                      disabled
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3 py-2 text-xs font-semibold text-cf-muted cursor-not-allowed"
                    >
                      <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Chat Busy (5/5)</span>
                    </button>
                  ) : doctor.availabilityStatus === 'OFFLINE' ? (
                    <button
                      type="button"
                      disabled
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3 py-2 text-xs font-semibold text-cf-muted cursor-not-allowed"
                    >
                      <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Offline</span>
                    </button>
                  ) : (
                    <Link
                      href={`/consultations/new?doctorId=${encodeURIComponent(doctor.id)}&type=GENERAL_SPECIALIST`}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-pill bg-cf-apricot px-3 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                    >
                      <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Start Live Chat</span>
                    </Link>
                  )}
                  <Link
                    href={`/doctors/${doctor.id}`}
                    className="inline-flex items-center justify-center rounded-pill bg-cf-sky px-3.5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                  >
                    Profile
                  </Link>
                </div>

                {isBusy ? (
                  <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
                    <Link
                      href={`/login?next=${encodeURIComponent(`/doctors/${doctor.id}`)}`}
                      className="inline-flex items-center gap-1 font-semibold text-cf-navy hover:underline"
                    >
                      <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                      Notify When Online
                    </Link>
                    <Link
                      href={`/login?next=${encodeURIComponent('/appointments')}`}
                      className="inline-flex items-center gap-1 font-semibold text-cf-muted hover:text-cf-navy hover:underline"
                    >
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      Appointments
                    </Link>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
