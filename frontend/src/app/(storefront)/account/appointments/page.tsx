'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { CalendarClock, ChevronRight, Clock } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
} from '@/components/ui/UiStates';
import {
  formatHoldCountdown,
  getAppointmentStatusMeta,
  type AppointmentItem,
} from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';

const STATUS_FILTERS = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING_DOCTOR_CONFIRM', label: 'Awaiting Confirm' },
  { key: 'AWAITING_PAYMENT_24H', label: 'Pay Within 24h' },
  { key: 'CONFIRMED_PAID', label: 'Confirmed Paid' },
  { key: 'COMPLETED', label: 'Completed' },
] as const;

export default function AccountAppointmentsPage() {
  const [items, setItems] = useState<AppointmentItem[]>([]);
  const [filter, setFilter] = useState('ALL');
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

  const load = useCallback(async (statusFilter: string) => {
    setLoading(true);
    setError(null);
    const qs = statusFilter !== 'ALL' ? `?status=${encodeURIComponent(statusFilter)}` : '';
    const res = await apiRequest<{ items: AppointmentItem[] }>(`/api/account/appointments${qs}`);
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load your clinic appointments.');
      return;
    }
    setItems(res.data.items);
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-cf-ink">Clinic Appointments</h2>
          <p className="mt-0.5 text-sm text-cf-muted">
            Track 30-minute in-clinic visit requests, 24-hour payment holds, and confirmed visits.
          </p>
        </div>
        <Link
          href="/doctors"
          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
        >
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Book New Visit</span>
        </Link>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter appointments">
        {STATUS_FILTERS.map((opt) => {
          const active = filter === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(opt.key)}
              className={`rounded-pill border px-3.5 py-1.5 text-xs font-semibold transition-colors duration-micro ${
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

      {loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading appointment card" />
          <LoadingSkeleton heightClass="h-28" label="Loading appointment card" />
        </div>
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void load(filter)} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-5 w-5" aria-hidden="true" />}
          title="No clinic appointments yet"
          description="Request a 30-minute in-clinic appointment at least 2 calendar days ahead from any specialist profile."
          action={
            <Link
              href="/doctors"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Browse Specialists
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {items.map((appt) => {
            const meta = getAppointmentStatusMeta(appt.status);
            return (
              <li key={appt.id}>
                <Link
                  href={`/account/appointments/${appt.id}`}
                  className="block rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card transition-colors duration-micro hover:border-cf-border-strong"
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
                      <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                        {formatIdr(appt.feeIdr)}
                      </span>
                      <ChevronRight className="h-4 w-4 text-cf-muted" aria-hidden="true" />
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
