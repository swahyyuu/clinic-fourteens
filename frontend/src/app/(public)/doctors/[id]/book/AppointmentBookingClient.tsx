'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { FeeDiscountDisplay } from '@/components/ui/FeeDiscountDisplay';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import {
  addDaysWibIso,
  getTodayWibDateIso,
  type AppointmentSlot,
  type DoctorSlotsResponse,
} from '@/lib/appointments-api';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';
import type { PublicDoctorDetail } from '@/lib/public-api';

export function AppointmentBookingClient({ doctor }: { doctor: PublicDoctorDetail }) {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [selectedDate, setSelectedDate] = useState('');
  const [slotsData, setSlotsData] = useState<DoctorSlotsResponse | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const [selectedSlot, setSelectedSlot] = useState<AppointmentSlot | null>(null);
  const [visitReason, setVisitReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitConflict, setSubmitConflict] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
    const now = Date.now();
    setNowMs(now);
    const earliest = addDaysWibIso(getTodayWibDateIso(now), 2);
    setSelectedDate(earliest);
    void fetchCurrentUser().then(setUser);
  }, []);

  const todayWib = useMemo(() => (mounted && nowMs > 0 ? getTodayWibDateIso(nowMs) : ''), [mounted, nowMs]);
  const earliestBookableWib = useMemo(
    () => (todayWib ? addDaysWibIso(todayWib, 2) : ''),
    [todayWib],
  );

  // Build next 10 calendar dates starting from today WIB so < 2d dates are visibly disabled
  const calendarDates = useMemo(() => {
    if (!todayWib) return [];
    return Array.from({ length: 10 }, (_, idx) => {
      const dateIso = addDaysWibIso(todayWib, idx);
      const disabled = idx < 2;
      const dt = new Date(`${dateIso}T00:00:00Z`);
      const label = new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        timeZone: 'UTC',
      }).format(dt);
      return { dateIso, label, disabled };
    });
  }, [todayWib]);

  const loadSlots = useCallback(
    async (dateIso: string) => {
      if (!dateIso) return;
      setLoadingSlots(true);
      setSlotsError(null);
      setSelectedSlot(null);
      const res = await apiRequest<DoctorSlotsResponse>(
        `/api/public/doctors/${encodeURIComponent(doctor.id)}/slots?date=${encodeURIComponent(dateIso)}`,
      );
      setLoadingSlots(false);
      if (!res.ok || !res.data) {
        setSlotsError(res.message ?? 'Unable to load appointment slots for this date.');
        return;
      }
      setSlotsData(res.data);
    },
    [doctor.id],
  );

  useEffect(() => {
    if (selectedDate) {
      void loadSlots(selectedDate);
    }
  }, [selectedDate, loadSlots]);

  const handleOpenConfirm = () => {
    setValidationError(null);
    setSubmitConflict(null);

    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/doctors/${doctor.id}/book`)}`);
      return;
    }
    if (!selectedSlot || !selectedSlot.available) {
      setValidationError('Select an available 30-minute WIB slot first.');
      return;
    }
    const trimmed = visitReason.trim();
    if (trimmed.length < 10 || trimmed.length > 300) {
      setValidationError('Enter a brief visit reason between 10 and 300 characters.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSubmit = async () => {
    if (!selectedSlot) return;
    setSubmitting(true);
    setValidationError(null);
    setSubmitConflict(null);

    const res = await apiRequest<{ appointment: { id: string; appointmentRef: string } }>(
      '/api/appointments',
      {
        method: 'POST',
        headers: {
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          doctorId: doctor.id,
          slotStartAt: selectedSlot.startAt,
          visitReason: visitReason.trim(),
        }),
      },
    );
    setSubmitting(false);
    setConfirmOpen(false);

    if (!res.ok || !res.data) {
      if (res.status === 409) {
        setSubmitConflict(
          res.message ?? 'This slot is no longer available. Refreshing available times...',
        );
        await loadSlots(selectedDate);
        return;
      }
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/doctors/${doctor.id}/book`)}`);
        return;
      }
      setValidationError(res.message ?? 'Could not submit your appointment request.');
      return;
    }

    router.push(`/account/appointments/${res.data.appointment.id}`);
  };

  return (
    <div className="mx-auto max-w-[1040px] space-y-6 px-4 pb-12 pt-10 sm:px-6 lg:pt-12">
      <Link
        href={`/doctors/${doctor.id}`}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to {doctor.fullName}</span>
      </Link>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-pill bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              30-Minute In-Clinic Visit · WIB (Asia/Jakarta)
            </span>
            <h1 className="mt-3 font-display text-2xl font-bold text-cf-ink">
              Book Appointment with {doctor.fullName}
            </h1>
            <p className="mt-1 text-sm text-cf-muted">
              {doctor.specialization.name} · Regular clinic hours 09:00–16:00 WIB (no payment until
              the doctor confirms your request).
            </p>
          </div>
          <div className="rounded-md border border-cf-border bg-white px-4 py-3 text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
              Visit Fee (Paid After Confirm)
            </p>
            <p className="mt-0.5 text-xl">
              <FeeDiscountDisplay
                quote={doctor.pricing?.appointment}
                fallbackFeeIdr={doctor.appointmentFeeIdr}
              />
            </p>
            <p className="text-[11px] text-cf-muted">Coupons not applicable</p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="space-y-5 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card lg:col-span-8">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-cf-ink">
                1. Choose Visit Date (min. 2 calendar days ahead)
              </h2>
              {earliestBookableWib ? (
                <span className="font-mono text-[11px] font-medium text-cf-muted tabular-nums">
                  Earliest: {earliestBookableWib} WIB
                </span>
              ) : null}
            </div>

            {!mounted ? (
              <LoadingSkeleton heightClass="h-24" label="Loading WIB calendar dates" className="mt-3" />
            ) : (
              <>
                <div
                  className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5"
                  role="group"
                  aria-label="Appointment dates in WIB"
                >
                  {calendarDates.map((d) => {
                    const active = selectedDate === d.dateIso;
                    return (
                      <button
                        key={d.dateIso}
                        type="button"
                        disabled={d.disabled}
                        aria-pressed={active}
                        data-testid={`booking-date-${d.dateIso}`}
                        data-disabled-advance={d.disabled ? 'true' : 'false'}
                        onClick={() => setSelectedDate(d.dateIso)}
                        className={`rounded-md border px-2.5 py-2.5 text-left transition-colors duration-micro ${
                          d.disabled
                            ? 'cursor-not-allowed border-cf-border bg-slate-100 text-slate-400 line-through'
                            : active
                              ? 'border-cf-navy bg-cf-sky text-cf-navy'
                              : 'border-cf-border-strong bg-white text-cf-ink hover:bg-cf-cyan/50'
                        }`}
                      >
                        <p className="font-display text-xs font-semibold">{d.label}</p>
                        <p className="font-mono text-[10px] tabular-nums">{d.dateIso}</p>
                        {d.disabled ? (
                          <p className="mt-0.5 text-[10px] font-medium no-underline">
                            &lt; 2d rule
                          </p>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-cf-muted">
                  <label htmlFor="custom-date-wib" className="font-medium text-cf-ink">
                    Or pick later date:
                  </label>
                  <input
                    id="custom-date-wib"
                    type="date"
                    min={earliestBookableWib}
                    value={selectedDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val && val >= earliestBookableWib) {
                        setSelectedDate(val);
                      }
                    }}
                    className="rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink focus:border-cf-navy focus:outline-none"
                  />
                </div>
              </>
            )}
          </div>

          <div className="border-t border-cf-border pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-cf-ink">
                2. Select 30-Minute Slot (WIB)
              </h2>
              {slotsData ? (
                <span className="text-xs text-cf-muted">
                  {slotsData.breakBlocked
                    ? '11:30–13:00 break blocked'
                    : '11:30–13:00 break open'}{' '}
                  ·{' '}
                  <span className="font-mono tabular-nums">
                    {slotsData.bookableSlotCount}/{slotsData.totalSlotCount}
                  </span>{' '}
                  available
                </span>
              ) : null}
            </div>

            {submitConflict ? (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-semibold text-cf-umber"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{submitConflict}</span>
              </div>
            ) : null}

            {loadingSlots ? (
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {Array.from({ length: 8 }, (_, i) => (
                  <LoadingSkeleton key={i} heightClass="h-12" label="Loading time slot" />
                ))}
              </div>
            ) : slotsError ? (
              <ApiErrorBanner
                message={slotsError}
                onRetry={() => void loadSlots(selectedDate)}
              />
            ) : !slotsData || slotsData.fullDateBlocked || slotsData.slots.length === 0 ? (
              <EmptyState
                className="mt-3"
                icon={<Clock className="h-5 w-5" aria-hidden="true" />}
                title="No slots available on this date"
                description="This date is blocked or fully reserved. Please pick another date at least 2 calendar days ahead."
              />
            ) : (
              <div
                className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4"
                role="group"
                aria-label="Available 30-minute time slots"
              >
                {slotsData.slots.map((slot) => {
                  const active = selectedSlot?.startAt === slot.startAt;
                  return (
                    <button
                      key={slot.startAt}
                      type="button"
                      disabled={!slot.available}
                      aria-pressed={active}
                      data-testid={`slot-${slot.startTime}`}
                      onClick={() => setSelectedSlot(slot)}
                      title={slot.unavailableReason ?? `${slot.startTime}-${slot.endTime} WIB`}
                      className={`rounded-md border px-3 py-2.5 text-center transition-colors duration-micro ${
                        !slot.available
                          ? 'cursor-not-allowed border-cf-border bg-slate-100 text-slate-400'
                          : active
                            ? 'border-cf-navy bg-cf-sky text-cf-navy'
                            : 'border-cf-border-strong bg-white text-cf-ink hover:bg-cf-cyan/60'
                      }`}
                    >
                      <span className="block font-mono text-sm font-semibold tabular-nums">
                        {slot.startTime}
                      </span>
                      <span className="block text-[10px]">
                        {!slot.available
                          ? slot.unavailableReason === 'Blocked by doctor'
                            ? 'Blocked'
                            : 'Unavailable'
                          : `to ${slot.endTime}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-cf-border pt-5">
            <label htmlFor="visit-reason" className="block font-display text-base font-bold text-cf-ink">
              3. Brief Visit Reason (10–300 chars)
            </label>
            <textarea
              id="visit-reason"
              rows={3}
              maxLength={300}
              value={visitReason}
              onChange={(e) => setVisitReason(e.target.value)}
              placeholder="Describe the primary symptom or follow-up reason for your in-clinic visit..."
              className="mt-2 w-full rounded-md border border-cf-border-strong bg-white p-3 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
            <div className="mt-1 flex items-center justify-between text-[11px] text-cf-muted">
              <span>Shared privately with the assigned doctor.</span>
              <span className="font-mono tabular-nums">{visitReason.trim().length}/300</span>
            </div>
          </div>

          {validationError ? <ValidationErrorBanner message={validationError} /> : null}
        </section>

        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
            <h2 className="font-display text-base font-bold text-cf-ink">Request Summary</h2>
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-cf-border pb-2">
                <dt className="text-cf-muted">Specialist</dt>
                <dd className="font-semibold text-cf-ink">{doctor.fullName}</dd>
              </div>
              <div className="flex items-center justify-between border-b border-cf-border pb-2">
                <dt className="text-cf-muted">Date (WIB)</dt>
                <dd className="font-mono font-semibold text-cf-ink tabular-nums">
                  {selectedDate || '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between border-b border-cf-border pb-2">
                <dt className="text-cf-muted">Time Slot</dt>
                <dd className="font-mono font-semibold text-cf-ink tabular-nums">
                  {selectedSlot ? `${selectedSlot.startTime}–${selectedSlot.endTime} WIB` : 'Not selected'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-cf-muted">Fee (Pay After Approval)</dt>
                <dd className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                  {formatIdr(doctor.appointmentFeeIdr)}
                </dd>
              </div>
            </dl>

            <div className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3 py-2.5 text-[11px] text-cf-umber">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                No charge is taken right now. After doctor confirmation, you have 24 hours to
                complete payment (Paid Finality, zero coupons).
              </span>
            </div>

            <button
              type="button"
              data-testid="request-appointment-btn"
              onClick={handleOpenConfirm}
              className="mt-4 inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
            >
              {user ? 'Request Appointment' : 'Sign In to Request'}
            </button>
          </div>
        </aside>
      </div>

      <CrudConfirmModal
        open={confirmOpen}
        mode="clinical"
        title="Confirm Appointment Request"
        description={`Submit an unpaid 30-minute clinic appointment request with ${doctor.fullName} on ${selectedSlot ? `${selectedSlot.dateWib} ${selectedSlot.startTime}–${selectedSlot.endTime} WIB` : ''}? Fee ${formatIdr(doctor.appointmentFeeIdr)} is due within 24 hours only after the doctor confirms.`}
        confirmLabel="Submit Request"
        loading={submitting}
        onConfirm={() => void handleConfirmSubmit()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
