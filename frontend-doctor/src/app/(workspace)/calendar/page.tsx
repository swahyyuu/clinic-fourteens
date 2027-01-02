'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  ArrowRight,
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { DoctorWibMonthCalendar } from '@/components/calendar/DoctorWibMonthCalendar';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import {
  formatHoldCountdown,
  getAppointmentStatusMeta,
  getTodayWibDateIso,
  type DoctorCalendarAppointment,
  type DoctorCalendarResponse,
} from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';

const BLOCK_TIMES = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '12:00',
  '12:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
] as const;

export default function DoctorCalendarPage() {
  const toast = useToast();
  const [data, setData] = useState<DoctorCalendarResponse | null>(null);
  const [startDate, setStartDate] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  // Confirm/Decline state
  const [declineDraftId, setDeclineDraftId] = useState<string | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<{
    appt: DoctorCalendarAppointment;
    decision: 'CONFIRM' | 'DECLINE';
  } | null>(null);
  const [declineNote, setDeclineNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Break toggle confirm
  const [breakConfirmOpen, setBreakConfirmOpen] = useState(false);

  // Manual block form
  const [blockDate, setBlockDate] = useState('');
  const [blockSlot, setBlockSlot] = useState<string>('');
  const [blockReason, setBlockReason] = useState('');
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [deleteBlockId, setDeleteBlockId] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
    const now = Date.now();
    setNowMs(now);
    const todayWib = getTodayWibDateIso(now);
    setStartDate(todayWib);
    setSelectedDate(todayWib);
    setBlockDate(todayWib);
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async (fromDate: string) => {
    if (!fromDate) return;
    setLoading(true);
    setError(null);
    const res = await apiRequest<DoctorCalendarResponse>(
      `/api/doctor/calendar?startDate=${encodeURIComponent(fromDate)}&days=14`,
    );
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load your live clinic calendar.');
      return;
    }
    setData(res.data);
  }, []);

  useEffect(() => {
    if (startDate) void load(startDate);
  }, [startDate, load]);

  const handleDecision = async () => {
    if (!decisionTarget) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    const res = await apiRequest<{ status: string }>(
      `/api/doctor/appointments/${decisionTarget.appt.id}/decision`,
      {
        method: 'POST',
        body: JSON.stringify({
          decision: decisionTarget.decision,
          declineNote:
            decisionTarget.decision === 'DECLINE' && declineNote.trim()
              ? declineNote.trim()
              : undefined,
        }),
      },
    );
    setBusy(false);
    setDecisionTarget(null);
    setDeclineDraftId(null);
    setDeclineNote('');
    if (!res.ok) {
      const msg = res.message ?? 'Could not process appointment decision.';
      setActionError(msg);
      toast.error('Decision failed', msg);
      return;
    }
    const msg =
      decisionTarget.decision === 'CONFIRM'
        ? `Confirmed ${decisionTarget.appt.appointmentRef}. Patient has 24 hours to complete payment.`
        : `Declined ${decisionTarget.appt.appointmentRef}. The 30-minute slot is now open.`;
    setNotice(msg);
    toast.success('Appointment updated', msg);
    await load(startDate);
  };

  const handleVisitStatus = async (apptId: string, status: 'CHECKED_IN' | 'COMPLETED') => {
    setBusy(true);
    setActionError(null);
    const res = await apiRequest(`/api/doctor/appointments/${apptId}/visit-status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    setBusy(false);
    if (!res.ok) {
      const msg = res.message ?? 'Could not update visit status.';
      setActionError(msg);
      toast.error('Visit status failed', msg);
      return;
    }
    const msg = `Appointment marked ${status.replaceAll('_', ' ')}.`;
    setNotice(msg);
    toast.success('Visit status updated', msg);
    await load(startDate);
  };

  const handleToggleBreak = async () => {
    if (!data) return;
    setBusy(true);
    setActionError(null);
    const res = await apiRequest('/api/doctor/availability', {
      method: 'PATCH',
      body: JSON.stringify({ breakBlocked: !data.breakBlocked }),
    });
    setBusy(false);
    setBreakConfirmOpen(false);
    if (!res.ok) {
      const msg = res.message ?? 'Could not toggle break window.';
      setActionError(msg);
      if (res.status === 429) {
        toast.warning('Rate limit reached', msg);
      } else {
        toast.error('Break window update failed', msg);
      }
      return;
    }
    const msg = `11:30–13:00 WIB break window is now ${!data.breakBlocked ? 'blocked' : 'open'}.`;
    setNotice(msg);
    toast.success('Break hours updated', msg);
    await load(startDate);
  };

  const handleCreateBlock = async () => {
    if (!blockDate) return;
    setBusy(true);
    setActionError(null);
    const res = await apiRequest('/api/doctor/blocks', {
      method: 'POST',
      body: JSON.stringify({
        blockDate,
        slotStartTime: blockSlot || null,
        reason: blockReason.trim() || undefined,
      }),
    });
    setBusy(false);
    setBlockModalOpen(false);
    if (!res.ok) {
      const msg = res.message ?? 'Could not block the selected date or slot.';
      setActionError(msg);
      toast.error('Schedule block failed', msg);
      return;
    }
    setBlockReason('');
    const msg = blockSlot
      ? `Blocked ${blockDate} ${blockSlot} WIB.`
      : `Blocked full date ${blockDate} WIB.`;
    setNotice(msg);
    toast.success('Schedule blocked', msg);
    await load(startDate);
  };

  const handleDeleteBlock = async () => {
    if (!deleteBlockId) return;
    setBusy(true);
    setActionError(null);
    const res = await apiRequest(`/api/doctor/blocks/${deleteBlockId}`, {
      method: 'DELETE',
    });
    setBusy(false);
    setDeleteBlockId(null);
    if (!res.ok) {
      const msg = res.message ?? 'Could not remove schedule block.';
      setActionError(msg);
      toast.error('Remove block failed', msg);
      return;
    }
    setNotice('Manual schedule block removed.');
    toast.success('Block removed', 'Manual schedule block removed.');
    await load(startDate);
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-32" label="Loading pending requests" />
        <LoadingSkeleton heightClass="h-64" label="Loading calendar grid" />
      </div>
    );
  }

  if (error || !data) {
    return <ApiErrorBanner message={error ?? 'Error loading calendar.'} onRetry={() => void load(startDate)} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">
            Live 30-Min Appointment Calendar (WIB)
          </h1>
          <p className="text-xs text-cf-muted">
            09:00–16:00 WIB clinic visits only. Confirm requests to start a 24-hour payment hold.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="Calendar start date"
            value={startDate}
            onChange={(e) => e.target.value && setStartDate(e.target.value)}
            className="rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 font-mono text-xs text-cf-ink"
          />
          <div className="inline-flex items-center gap-2 rounded-pill border border-cf-border-strong bg-white px-3 py-1">
            <span className="text-xs font-semibold text-cf-ink">
              11:30–13:00 Break: {data.breakBlocked ? 'Blocked' : 'Open'}
            </span>
            <ToggleSwitch
              checked={data.breakBlocked}
              onChange={() => setBreakConfirmOpen(true)}
              ariaLabel="Toggle 11:30 to 13:00 WIB break window"
              testId="doctor-break-toggle-btn"
              size="sm"
              onToneClass="bg-[#D97706]"
            />
          </div>
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-4 py-2.5 text-xs font-semibold text-[#14532D]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}
      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {/* Zero-dep WIB Month Grid & Selected-Day Agenda ([ITEM-31]) */}
      <DoctorWibMonthCalendar
        appointments={data.appointments}
        blocks={data.blocks}
        breakBlocked={data.breakBlocked}
        selectedDate={selectedDate || startDate}
        onSelectDate={(dateIso) => {
          setSelectedDate(dateIso);
          setStartDate(dateIso);
          setBlockDate(dateIso);
        }}
      />

      {/* Incoming PENDING_DOCTOR_CONFIRM Queue */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h2 className="font-display text-base font-bold text-cf-ink">
          Incoming Requests ({data.pendingRequests.length})
        </h2>
        {data.pendingRequests.length === 0 ? (
          <EmptyState
            className="mt-3"
            icon={<CalendarClock className="h-5 w-5" aria-hidden="true" />}
            title="No pending appointment requests"
            description="New 30-minute clinic visit requests from patients will appear here for confirmation."
          />
        ) : (
          <ul className="mt-3 space-y-3">
            {data.pendingRequests.map((req) => (
              <li
                key={req.id}
                data-testid={`pending-appt-${req.id}`}
                className="flex flex-wrap items-start justify-between gap-4 rounded-md border border-cf-border bg-white p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-cf-navy tabular-nums">
                      {req.appointmentRef}
                    </span>
                    <span className="font-mono text-xs text-cf-ink tabular-nums">
                      {req.slotLabelWib}
                    </span>
                  </div>
                  <p className="font-display text-sm font-bold text-cf-ink">{req.patientName}</p>
                  <p className="text-xs text-cf-muted">{req.visitReason}</p>
                  <p className="font-mono text-xs font-semibold text-cf-ink tabular-nums">
                    {formatIdr(req.feeIdr)}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid={`confirm-appt-${req.id}`}
                      onClick={() => {
                        setDeclineDraftId(null);
                        setDecisionTarget({ appt: req, decision: 'CONFIRM' });
                      }}
                      className="rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                    >
                      Confirm (24h Hold)
                    </button>
                    <button
                      type="button"
                      data-testid={`decline-appt-${req.id}`}
                      onClick={() => setDeclineDraftId((prev) => (prev === req.id ? null : req.id))}
                      className="rounded-pill border border-[#FECACA] bg-white px-4 py-1.5 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]"
                    >
                      Decline
                    </button>
                  </div>

                  {declineDraftId === req.id ? (
                    <div className="w-full min-w-[240px] space-y-2 rounded-md border border-[#FECACA] bg-[#FEE2E2]/40 p-2.5">
                      <label
                        htmlFor={`decline-note-${req.id}`}
                        className="block text-[11px] font-semibold text-cf-ink"
                      >
                        Optional decline note (max 200 chars)
                      </label>
                      <textarea
                        id={`decline-note-${req.id}`}
                        rows={2}
                        maxLength={200}
                        value={declineNote}
                        onChange={(e) => setDeclineNote(e.target.value)}
                        className="w-full rounded-md border border-cf-border-strong bg-white p-2 text-xs text-cf-ink"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDeclineDraftId(null);
                            setDeclineNote('');
                          }}
                          className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-[11px] font-semibold text-cf-ink"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => setDecisionTarget({ appt: req, decision: 'DECLINE' })}
                          className="rounded-pill bg-cf-danger px-3 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                        >
                          Continue to Decline
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Manual Date / Slot Blocker (works even with zero bookings) */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-cf-ink">
              Manual Date / Slot Blocks
            </h2>
            <p className="text-xs text-cf-muted">
              Block dates or individual 30-minute WIB slots even when zero bookings exist. Confirmed
              paid visits cannot be overwritten.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-3">
            <label htmlFor="block-date-input" className="block text-xs font-semibold text-cf-ink">
              Date (WIB)
            </label>
            <input
              id="block-date-input"
              type="date"
              value={blockDate}
              onChange={(e) => setBlockDate(e.target.value)}
              className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
            />
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="block-slot-select" className="block text-xs font-semibold text-cf-ink">
              Slot (optional)
            </label>
            <select
              id="block-slot-select"
              value={blockSlot}
              onChange={(e) => setBlockSlot(e.target.value)}
              className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
            >
              <option value="">Full Date</option>
              {BLOCK_TIMES.map((t) => (
                <option key={t} value={t}>
                  {t} WIB
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-4">
            <label htmlFor="block-reason-input" className="block text-xs font-semibold text-cf-ink">
              Reason (optional)
            </label>
            <input
              id="block-reason-input"
              type="text"
              maxLength={150}
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
              placeholder="e.g. Clinic symposium"
              className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
            />
          </div>
          <div className="flex items-end sm:col-span-2">
            <button
              type="button"
              data-testid="add-schedule-block-btn"
              onClick={() => setBlockModalOpen(true)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Block</span>
            </button>
          </div>
        </div>

        {data.blocks.length > 0 ? (
          <ul className="mt-4 flex flex-wrap gap-2">
            {data.blocks.map((b) => (
              <li
                key={b.id}
                className="inline-flex items-center gap-2 rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-xs"
              >
                <span className="font-mono font-semibold text-cf-ink tabular-nums">
                  {b.blockDate} {b.slotStartTime ? `${b.slotStartTime} WIB` : '(Full Date)'}
                </span>
                {b.reason ? <span className="text-cf-muted">· {b.reason}</span> : null}
                <button
                  type="button"
                  aria-label={`Remove block ${b.blockDate}`}
                  onClick={() => setDeleteBlockId(b.id)}
                  className="text-cf-danger hover:opacity-75"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {/* Active / Confirmed Appointments inside 7-day range */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h2 className="font-display text-base font-bold text-cf-ink">
          Scheduled Visits ({data.appointments.length})
        </h2>
        {data.appointments.length === 0 ? (
          <p className="mt-2 text-xs text-cf-muted">No appointments in this 7-day WIB window.</p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {data.appointments.map((appt) => {
              const meta = getAppointmentStatusMeta(appt.status);
              return (
                <li
                  key={appt.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-cf-border bg-white p-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-cf-navy tabular-nums">
                        {appt.appointmentRef}
                      </span>
                      <span className={`rounded-pill border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}>
                        {meta.label}
                      </span>
                      <span className="font-mono text-xs text-cf-muted tabular-nums">
                        {appt.slotLabelWib}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-cf-ink">{appt.patientName}</p>
                    <p className="text-xs text-cf-muted">{appt.visitReason}</p>
                    {mounted &&
                    nowMs > 0 &&
                    appt.status === 'AWAITING_PAYMENT_24H' &&
                    appt.paymentExpiresAt ? (
                      <p className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-cf-umber tabular-nums">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        <span>{formatHoldCountdown(appt.paymentExpiresAt, nowMs)}</span>
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/appointments/${appt.id}`}
                      data-testid={`doctor-visit-detail-link-${appt.id}`}
                      className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60"
                    >
                      <span>View Details</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                    {appt.status === 'CONFIRMED_PAID' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleVisitStatus(appt.id, 'CHECKED_IN')}
                        className="rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                      >
                        Check In
                      </button>
                    ) : null}
                    {appt.status === 'CHECKED_IN' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleVisitStatus(appt.id, 'COMPLETED')}
                        className="rounded-pill bg-[#DCFCE7] px-3.5 py-1.5 text-xs font-semibold text-[#14532D] hover:opacity-90"
                      >
                        Mark Completed
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <CrudConfirmModal
        open={Boolean(decisionTarget)}
        mode={decisionTarget?.decision === 'DECLINE' ? 'destructive' : 'clinical'}
        title={
          decisionTarget?.decision === 'CONFIRM'
            ? 'Confirm Appointment Request'
            : 'Decline Appointment Request'
        }
        description={
          decisionTarget?.decision === 'CONFIRM'
            ? `Confirm ${decisionTarget.appt.appointmentRef} (${decisionTarget.appt.slotLabelWib})? This starts a 24-hour exclusive payment hold for the patient.`
            : `Decline ${decisionTarget?.appt.appointmentRef ?? ''} and release the 30-minute slot immediately?`
        }
        impactSummary={
          decisionTarget?.decision === 'DECLINE' && declineNote.trim()
            ? [`Note: ${declineNote.trim()}`]
            : undefined
        }
        confirmLabel={
          decisionTarget?.decision === 'CONFIRM' ? 'Confirm & Start 24h Hold' : 'Decline Request'
        }
        loading={busy}
        onConfirm={() => void handleDecision()}
        onCancel={() => setDecisionTarget(null)}
      />

      <CrudConfirmModal
        open={breakConfirmOpen}
        mode="routine"
        title="Toggle 11:30–13:00 WIB Break Window"
        description={
          data.breakBlocked
            ? 'Open the 11:30, 12:00, and 12:30 WIB slots for patient appointments and live chats?'
            : 'Block the 11:30–13:00 WIB break window from new bookings and live chats?'
        }
        confirmLabel={data.breakBlocked ? 'Open Break Window' : 'Block Break Window'}
        loading={busy}
        onConfirm={() => void handleToggleBreak()}
        onCancel={() => setBreakConfirmOpen(false)}
      />

      <CrudConfirmModal
        open={blockModalOpen}
        mode="routine"
        title="Confirm Schedule Block"
        description={`Block ${blockDate} ${blockSlot ? `${blockSlot} WIB` : '(full date)'}? Existing confirmed paid appointments cannot be overwritten.`}
        confirmLabel="Confirm Block"
        loading={busy}
        onConfirm={() => void handleCreateBlock()}
        onCancel={() => setBlockModalOpen(false)}
      />

      <CrudConfirmModal
        open={Boolean(deleteBlockId)}
        mode="destructive"
        title="Remove Schedule Block"
        description="Reopen this manually blocked date or 30-minute WIB slot for patient booking?"
        confirmLabel="Remove Block"
        loading={busy}
        onConfirm={() => void handleDeleteBlock()}
        onCancel={() => setDeleteBlockId(null)}
      />
    </div>
  );
}
