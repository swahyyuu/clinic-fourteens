'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  ArrowLeft,
  CalendarClock,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import {
  formatHoldCountdown,
  getAppointmentStatusMeta,
} from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';

interface DoctorAppointmentDetail {
  id: string;
  appointmentRef: string;
  patientName: string;
  slotStartAt: string;
  slotEndAt: string;
  slotDateWib: string;
  slotTimeWib: string;
  slotLabelWib: string;
  visitReason: string;
  status: string;
  feeIdr: string;
  originalFeeIdr: string;
  discountPercent: number;
  finalFeeIdr: string;
  discountSource: string;
  declineNote: string | null;
  confirmedAt: string | null;
  paymentExpiresAt: string | null;
  paidAt: string | null;
  allowedActions: Array<'CONFIRM' | 'DECLINE' | 'CHECKED_IN' | 'COMPLETED'>;
  createdAt: string;
  updatedAt: string;
  serverNow: string;
}

export default function DoctorAppointmentDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? '';
  const toast = useToast();

  const [data, setData] = useState<DoctorAppointmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [declineNote, setDeclineNote] = useState('');
  const [pendingAction, setPendingAction] = useState<
    'CONFIRM' | 'DECLINE' | 'CHECKED_IN' | 'COMPLETED' | null
  >(null);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setNotFoundErr(false);
    const res = await apiRequest<DoctorAppointmentDetail>(
      `/api/doctor/appointments/${encodeURIComponent(id)}`,
    );
    setLoading(false);
    if (!res.ok || !res.data) {
      if (res.status === 404) {
        setNotFoundErr(true);
        return;
      }
      setError(res.message ?? 'Unable to load scheduled visit details.');
      return;
    }
    setData(res.data);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const executeAction = async () => {
    if (!data || !pendingAction) return;
    setBusy(true);
    setActionError(null);

    let res: Awaited<ReturnType<typeof apiRequest>>;
    if (pendingAction === 'CONFIRM' || pendingAction === 'DECLINE') {
      res = await apiRequest(`/api/doctor/appointments/${data.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision: pendingAction,
          declineNote:
            pendingAction === 'DECLINE' && declineNote.trim() ? declineNote.trim() : undefined,
        }),
      });
    } else {
      res = await apiRequest(`/api/doctor/appointments/${data.id}/visit-status`, {
        method: 'POST',
        body: JSON.stringify({ status: pendingAction }),
      });
    }

    setBusy(false);
    const completedAction = pendingAction;
    setPendingAction(null);
    setDeclineNote('');

    if (!res.ok) {
      const msg = res.message ?? 'Could not update appointment status.';
      setActionError(msg);
      toast.error('Update failed', msg);
      return;
    }
    toast.success(
      'Appointment updated',
      `${data.appointmentRef} updated (${completedAction.replaceAll('_', ' ')}).`,
    );
    await load();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-10 w-40" label="Loading navigation" />
        <LoadingSkeleton heightClass="h-44" label="Loading appointment summary" />
        <LoadingSkeleton heightClass="h-36" label="Loading fee snapshot and actions" />
      </div>
    );
  }

  if (notFoundErr) {
    return (
      <div className="space-y-4 rounded-lg border border-cf-border bg-cf-surface p-6 text-center shadow-card">
        <CalendarClock className="mx-auto h-7 w-7 text-cf-muted" aria-hidden="true" />
        <h1 className="font-display text-lg font-bold text-cf-ink">Appointment not found</h1>
        <p className="text-xs text-cf-muted">
          This visit does not exist or belongs to another specialist.
        </p>
        <Link
          href="/calendar"
          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Calendar</span>
        </Link>
      </div>
    );
  }

  if (error || !data) {
    return <ApiErrorBanner message={error ?? 'Unable to load visit.'} onRetry={() => void load()} />;
  }

  const meta = getAppointmentStatusMeta(data.status);

  return (
    <div className="space-y-5" data-testid="doctor-appointment-detail-page">
      <Link
        href="/calendar"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-cf-navy no-underline hover:text-cf-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to Live Calendar</span>
      </Link>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="doctor-appt-ref"
                className="font-mono text-xs font-bold text-cf-navy tabular-nums"
              >
                {data.appointmentRef}
              </span>
              <span className={`rounded-pill border px-2.5 py-0.5 text-[11px] font-semibold ${meta.className}`}>
                {meta.label}
              </span>
            </div>
            <h1 className="font-display text-2xl font-bold text-cf-ink">{data.patientName}</h1>
            <p className="inline-flex items-center gap-1.5 font-mono text-xs text-cf-muted tabular-nums">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{data.slotLabelWib}</span>
            </p>
            {nowMs > 0 && data.status === 'AWAITING_PAYMENT_24H' && data.paymentExpiresAt ? (
              <p className="font-mono text-xs font-semibold text-cf-umber tabular-nums">
                Payment hold expires in {formatHoldCountdown(data.paymentExpiresAt, nowMs)}
              </p>
            ) : null}
          </div>

          <div className="rounded-md border border-cf-border bg-white px-4 py-3 text-right">
            <p className="text-[11px] font-semibold text-cf-muted">Paid Finality Fee Snapshot</p>
            {data.discountPercent > 0 ? (
              <p className="mt-0.5 font-mono text-[11px] text-cf-muted line-through tabular-nums">
                {formatIdr(data.originalFeeIdr)} ({data.discountPercent}% off)
              </p>
            ) : null}
            <p
              data-testid="doctor-appt-fee-snapshot"
              className="mt-0.5 font-mono text-lg font-bold text-cf-ink tabular-nums"
            >
              {formatIdr(data.finalFeeIdr)}
            </p>
            <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-[#14532D]">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              <span>{data.paidAt ? 'Paid & Final' : 'Snapshot Locked'}</span>
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-md border border-cf-border bg-white p-4">
          <p className="text-xs font-semibold text-cf-navy">Visit Reason Summary</p>
          <p className="mt-1 text-sm leading-relaxed text-cf-ink">{data.visitReason}</p>
          {data.declineNote ? (
            <p className="mt-2 rounded bg-[#FEE2E2]/60 px-3 py-1.5 text-xs text-[#7F1D1D]">
              Decline note: {data.declineNote}
            </p>
          ) : null}
        </div>

        {actionError ? (
          <div className="mt-4">
            <ValidationErrorBanner message={actionError} />
          </div>
        ) : null}

        {data.allowedActions.length > 0 ? (
          <div className="mt-5 space-y-3 border-t border-cf-border pt-4">
            {data.allowedActions.includes('DECLINE') ? (
              <div>
                <label htmlFor="detail-decline-note" className="block text-xs font-semibold text-cf-ink">
                  Optional Decline Note (max 200 chars)
                </label>
                <input
                  id="detail-decline-note"
                  type="text"
                  maxLength={200}
                  value={declineNote}
                  onChange={(e) => setDeclineNote(e.target.value)}
                  placeholder="Provide a short reason if declining"
                  className="mt-1 w-full max-w-md rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                />
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {data.allowedActions.includes('CONFIRM') ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingAction('CONFIRM')}
                  className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-60"
                >
                  Confirm (24h Hold)
                </button>
              ) : null}
              {data.allowedActions.includes('DECLINE') ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingAction('DECLINE')}
                  className="rounded-pill border border-[#FECACA] bg-white px-4 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2] disabled:opacity-60"
                >
                  Decline Request
                </button>
              ) : null}
              {data.allowedActions.includes('CHECKED_IN') ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingAction('CHECKED_IN')}
                  className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-60"
                >
                  Check In Patient
                </button>
              ) : null}
              {data.allowedActions.includes('COMPLETED') ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingAction('COMPLETED')}
                  className="rounded-pill bg-[#DCFCE7] px-4 py-2 text-xs font-semibold text-[#14532D] hover:opacity-90 disabled:opacity-60"
                >
                  Mark Completed
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      <CrudConfirmModal
        open={Boolean(pendingAction)}
        mode={pendingAction === 'DECLINE' ? 'destructive' : 'clinical'}
        title={
          pendingAction === 'CONFIRM'
            ? 'Confirm Appointment Request?'
            : pendingAction === 'DECLINE'
              ? 'Decline Appointment Request?'
              : pendingAction === 'CHECKED_IN'
                ? 'Check In Patient?'
                : 'Complete Appointment Visit?'
        }
        description={
          pendingAction === 'CONFIRM'
            ? `Start a 24-hour payment hold for ${data.appointmentRef} (${data.slotLabelWib}).`
            : pendingAction === 'DECLINE'
              ? `Decline ${data.appointmentRef} and release the 30-minute slot immediately.`
              : pendingAction === 'CHECKED_IN'
                ? `Mark ${data.patientName} as checked in at Clinic Fourteens.`
                : `Mark ${data.appointmentRef} as completed. Paid finality remains enforced.`
        }
        confirmLabel={
          pendingAction === 'DECLINE'
            ? 'Confirm Decline'
            : pendingAction === 'COMPLETED'
              ? 'Mark Completed'
              : pendingAction === 'CHECKED_IN'
                ? 'Check In'
                : 'Confirm & Hold 24h'
        }
        loading={busy}
        onConfirm={() => void executeAction()}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
