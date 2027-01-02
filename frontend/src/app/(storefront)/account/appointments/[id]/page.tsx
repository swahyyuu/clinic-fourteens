'use client';

import {
  buildGoogleCalendarUrl,
  formatIdr,
  isAppointmentCalendarExportable,
  PAYMENT_METHODS,
  type PaymentMethod,
} from '@clinic-fourteens/shared';
import {
  CalendarClock,
  CalendarPlus,
  ChevronLeft,
  Clock,
  Download,
  LifeBuoy,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { PaymentSettlementPanel } from '@/components/ui/PaymentSettlementPanel';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import {
  formatHoldCountdown,
  getAppointmentStatusMeta,
  type AppointmentDetailResponse,
} from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';
import type { PaymentInstruction } from '@/lib/pharmacy-api';

const PAID_STATES = new Set(['CONFIRMED_PAID', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW']);

export default function AppointmentDetailPage() {
  const params = useParams<{ id: string }>();
  const toast = useToast();
  const apptId = params?.id ?? '';

  const [appt, setAppt] = useState<AppointmentDetailResponse | null>(null);
  const [notFoundState, setNotFoundState] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('QRIS');
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingInstruction, setPendingInstruction] = useState<{
    paymentId: string;
    instruction: PaymentInstruction;
  } | null>(null);

  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const load = useCallback(async () => {
    if (!apptId) return;
    setLoading(true);
    setApiError(null);
    setNotFoundState(false);
    const res = await apiRequest<AppointmentDetailResponse>(`/api/account/appointments/${apptId}`);
    setLoading(false);
    if (!res.ok) {
      if (res.status === 404) {
        setNotFoundState(true);
        return;
      }
      setApiError(res.message ?? 'Unable to load appointment details.');
      return;
    }
    if (res.data) {
      setAppt(res.data);
      if (res.data.payment && res.data.paymentInstruction && res.data.status === 'AWAITING_PAYMENT_24H') {
        setPendingInstruction({
          paymentId: res.data.payment.id,
          instruction: res.data.paymentInstruction,
        });
      } else {
        setPendingInstruction(null);
      }
    }
  }, [apptId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirmInitiatePay = async () => {
    if (!appt) return;
    setActionBusy(true);
    setActionError(null);
    const res = await apiRequest<{
      payment: { id: string };
      paymentInstruction: PaymentInstruction;
    }>(`/api/appointments/${appt.id}/pay`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ paymentMethod: selectedMethod }),
    });
    setActionBusy(false);
    setPayModalOpen(false);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not prepare payment instructions.';
      setActionError(msg);
      toast.error('Payment setup failed', msg);
      if (res.status === 409) await load();
      return;
    }
    toast.success('Payment instructions ready', 'Complete your payment within the 24-hour hold.');
    setPendingInstruction({
      paymentId: res.data.payment.id,
      instruction: res.data.paymentInstruction,
    });
  };

  const handleCancelUnpaid = async () => {
    if (!appt) return;
    setActionBusy(true);
    setActionError(null);
    const res = await apiRequest<{ status: string }>(
      `/api/appointments/${appt.id}/cancel-unpaid`,
      { method: 'POST' },
    );
    setActionBusy(false);
    setCancelModalOpen(false);
    if (!res.ok) {
      const msg = res.message ?? 'Could not cancel this appointment.';
      setActionError(msg);
      toast.error('Cancellation failed', msg);
      return;
    }
    toast.success('Appointment cancelled', `${appt.appointmentRef} has been cancelled.`);
    await load();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-36" label="Loading appointment details" />
        <LoadingSkeleton heightClass="h-44" label="Loading payment controls" />
      </div>
    );
  }

  if (notFoundState || (!appt && !apiError)) {
    return (
      <EmptyState
        icon={<CalendarClock className="h-5 w-5" aria-hidden="true" />}
        title="Appointment not found"
        description="This appointment does not exist or belongs to another account."
        action={
          <Link
            href="/account/appointments"
            className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy"
          >
            Back to Appointments
          </Link>
        }
      />
    );
  }

  if (apiError || !appt) {
    return <ApiErrorBanner message={apiError ?? 'Error loading appointment.'} onRetry={() => void load()} />;
  }

  const statusMeta = getAppointmentStatusMeta(appt.status);
  const isPaid = PAID_STATES.has(appt.status);

  return (
    <div className="space-y-5">
      <Link
        href="/account/appointments"
        className="inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
      >
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Appointments</span>
      </Link>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-xl font-bold text-cf-ink tabular-nums">
                {appt.appointmentRef}
              </h2>
              <span
                data-testid="appointment-status-badge"
                className={`rounded-pill border px-3 py-0.5 text-xs font-semibold ${statusMeta.className}`}
              >
                {statusMeta.label}
              </span>
            </div>
            <p className="mt-1 font-display text-base font-semibold text-cf-navy">
              {appt.doctorName} · {appt.specialtyName}
            </p>
            <p className="mt-0.5 font-mono text-xs text-cf-muted tabular-nums">
              {appt.slotLabelWib}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
              Clinic Visit Fee
            </p>
            <p className="font-mono text-xl font-bold text-cf-ink tabular-nums">
              {formatIdr(appt.feeIdr)}
            </p>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-cf-border pt-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-semibold text-cf-muted">Visit Reason</dt>
            <dd className="mt-1 text-sm text-cf-ink">{appt.visitReason}</dd>
          </div>
          {appt.declineNote ? (
            <div>
              <dt className="font-semibold text-[#7F1D1D]">Doctor Note</dt>
              <dd className="mt-1 text-sm text-[#7F1D1D]">{appt.declineNote}</dd>
            </div>
          ) : null}
        </dl>

        {mounted && nowMs > 0 && appt.status === 'AWAITING_PAYMENT_24H' && appt.paymentExpiresAt ? (
          <div
            role="status"
            data-testid="appointment-hold-countdown"
            className="mt-4 flex items-center gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-semibold text-cf-umber"
          >
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="font-mono tabular-nums">
              24-Hour Payment Hold: {formatHoldCountdown(appt.paymentExpiresAt, nowMs)}
            </span>
          </div>
        ) : null}

        {isAppointmentCalendarExportable(appt.status) ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-cf-border pt-4">
            <a
              href={buildGoogleCalendarUrl({
                id: appt.id,
                appointmentRef: appt.appointmentRef,
                doctorName: appt.doctorName,
                specialtyName: appt.specialtyName,
                slotStartAt: appt.slotStartAt,
                slotEndAt: appt.slotEndAt,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
            >
              <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add to Google Calendar</span>
            </a>
            <a
              href={`/api/account/appointments/${appt.id}/calendar.ics`}
              className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60 hover:no-underline"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download .ics</span>
            </a>
          </div>
        ) : null}

        {isPaid ? (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-3 text-xs text-[#14532D]"
          >
            <div className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Paid Finality: Confirmed clinic visits cannot be cancelled or refunded in Clinic
                Fourteens.
              </span>
            </div>
            <Link
              href={`/account/tickets?ref=${encodeURIComponent(appt.appointmentRef)}`}
              className="inline-flex items-center gap-1.5 rounded-pill bg-white px-3 py-1.5 font-semibold text-cf-navy hover:bg-cf-cyan/60"
            >
              <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Need Help? Open Support Ticket</span>
            </Link>
          </div>
        ) : null}
      </section>

      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {/* Payment section strictly for AWAITING_PAYMENT_24H (zero coupon input!) */}
      {appt.status === 'AWAITING_PAYMENT_24H' ? (
        pendingInstruction ? (
          <PaymentSettlementPanel
            paymentId={pendingInstruction.paymentId}
            instruction={pendingInstruction.instruction}
            finalityNotice="Paid Finality: Once payment is completed, clinic appointments cannot be cancelled or refunded in Clinic Fourteens."
            onSettled={() => {
              void load();
            }}
          />
        ) : (
          <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
            <h3 className="font-display text-base font-bold text-cf-ink">Complete Payment</h3>
            <p className="mt-1 text-xs text-cf-muted">
              Select your payment method to confirm this 30-minute clinic slot. Coupons are not
              accepted on clinic appointments.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {PAYMENT_METHODS.map((method) => {
                const active = selectedMethod === method;
                return (
                  <button
                    key={method}
                    type="button"
                    aria-pressed={active}
                    data-testid={`appt-pay-method-${method}`}
                    onClick={() => setSelectedMethod(method)}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2.5 text-left text-xs font-semibold transition-colors duration-micro ${
                      active
                        ? 'border-cf-navy bg-cf-sky text-cf-navy'
                        : 'border-cf-border-strong bg-white text-cf-ink hover:bg-cf-cyan/50'
                    }`}
                  >
                    <ProviderLogoSlot provider={method} width={64} height={30} />
                    <span>{method.replaceAll('_', ' ')}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Zero coupon input applies to clinic visits. Once paid, this visit cannot be
                cancelled or refunded.
              </span>
            </div>
            <button
              type="button"
              data-testid="appt-pay-now-btn"
              onClick={() => setPayModalOpen(true)}
              className="mt-4 inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Pay Now ({formatIdr(appt.feeIdr)})
            </button>
          </section>
        )
      ) : null}

      {/* Unpaid-only Cancel button (hidden permanently once PAID) */}
      {appt.canCancelUnpaid && !isPaid ? (
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="appt-cancel-unpaid-btn"
            onClick={() => setCancelModalOpen(true)}
            className="rounded-pill border border-[#FECACA] bg-white px-4 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]"
          >
            Cancel Unpaid Request
          </button>
        </div>
      ) : null}

      <CrudConfirmModal
        open={payModalOpen}
        mode="paid-finality"
        title="Confirm Paid Finality Payment"
        description={`Proceed to pay ${formatIdr(appt.feeIdr)} via ${selectedMethod.replaceAll('_', ' ')} for ${appt.appointmentRef}. Once payment is completed, clinic appointments cannot be cancelled or refunded in Clinic Fourteens.`}
        confirmLabel="Proceed to Payment"
        loading={actionBusy}
        onConfirm={() => void handleConfirmInitiatePay()}
        onCancel={() => setPayModalOpen(false)}
      />

      <CrudConfirmModal
        open={cancelModalOpen}
        mode="destructive"
        title="Cancel Unpaid Appointment Request"
        description={`Cancel ${appt.appointmentRef} and release the ${appt.slotLabelWib} slot back to the bookable pool?`}
        confirmLabel="Cancel Unpaid Request"
        loading={actionBusy}
        onConfirm={() => void handleCancelUnpaid()}
        onCancel={() => setCancelModalOpen(false)}
      />
    </div>
  );
}
