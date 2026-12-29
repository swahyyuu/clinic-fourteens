'use client';

import { Lock, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../_components/AdminShell';
import { DeveloperInlineInspectModal } from '../_components/DeveloperInlineInspectModal';
import {
  adminApi,
  type AdminAppointmentOpsItem,
  type AdminChatMetadataItem,
  type AdminClinicalOpsOverview,
} from '../_components/admin-ops-api';

export default function AdminClinicalOpsPage() {
  const adminPrefix = useAdminPrefix();
  const actorRole = useAdminRole();
  const isDeveloper = actorRole === 'DEVELOPER';
  const [tab, setTab] = useState<'appointments' | 'chats'>('appointments');
  const [devChatTarget, setDevChatTarget] = useState<{ id: string; label: string } | null>(null);
  const [overview, setOverview] = useState<AdminClinicalOpsOverview | null>(null);
  const [appointments, setAppointments] = useState<AdminAppointmentOpsItem[]>([]);
  const [chats, setChats] = useState<AdminChatMetadataItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [pendingAppt, setPendingAppt] = useState<{
    appt: AdminAppointmentOpsItem;
    nextStatus: 'CHECKED_IN' | 'COMPLETED' | 'NO_SHOW';
  } | null>(null);
  const [mutating, setMutating] = useState(false);

  const load = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const [ovRes, apptRes, chatRes] = await Promise.all([
      adminApi<AdminClinicalOpsOverview>(adminPrefix, '/clinical-ops/overview'),
      adminApi<{ items: AdminAppointmentOpsItem[] }>(adminPrefix, '/clinical-ops/appointments'),
      adminApi<{ items: AdminChatMetadataItem[] }>(adminPrefix, '/clinical-ops/chats'),
    ]);
    if (ovRes.ok && ovRes.data) setOverview(ovRes.data);
    if (apptRes.ok && apptRes.data) setAppointments(apptRes.data.items);
    if (chatRes.ok && chatRes.data) setChats(chatRes.data.items);
    if (!ovRes.ok || !apptRes.ok || !chatRes.ok) {
      setError('Unable to load all clinical operations data.');
    }
    setLoading(false);
  }, [adminPrefix]);

  useEffect(() => {
    void load();
  }, [load]);

  const commitAppointment = async () => {
    if (!pendingAppt) return;
    setMutating(true);
    setActionError(null);
    const res = await adminApi<{ appointment: { status: string } }>(
      adminPrefix,
      `/clinical-ops/appointments/${pendingAppt.appt.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: pendingAppt.nextStatus }),
      },
    );
    setMutating(false);
    setPendingAppt(null);
    if (res.ok) await load();
    else setActionError(res.message ?? 'Could not update appointment status.');
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'clin-pending-confirm',
      label: 'Pending Doctor Confirm',
      value: String(overview?.kpis.pendingDoctorConfirm ?? 0),
      trend: 'Awaiting specialist review',
      tooltip: '30-minute clinic appointment requests pending doctor confirmation.',
    },
    {
      id: 'clin-await-pay',
      label: 'Awaiting Payment 24h',
      value: String(overview?.kpis.awaitingPayment24h ?? 0),
      trend: 'Active 24-hour hold',
      tooltip: 'Doctor-confirmed clinic appointments waiting for patient payment settlement.',
    },
    {
      id: 'clin-active-chats',
      label: 'Live Chats Active',
      value: String(overview?.kpis.liveChatsActive ?? 0),
      trend: 'Metadata-only privacy wall',
      tooltip: 'Ongoing paid 15-minute live consultations across waiting, active, and wrap-up states.',
    },
    {
      id: 'clin-busy-docs',
      label: 'Doctors Busy 5/5',
      value: String(overview?.kpis.doctorsBusyCap ?? 0),
      trend: 'At concurrent chat cap',
      tooltip: 'Doctors currently holding 5 active live chat sessions.',
      tone: (overview?.kpis.doctorsBusyCap ?? 0) > 0 ? 'warning' : 'default',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-cf-ink">
          Appointments &amp; Consultations Ops
        </h1>
        <p className="text-xs text-cf-muted">
          Manage clinic counter check-ins and inspect live consultation lifecycle metadata under
          strict patient privacy walls.
        </p>
      </div>

      <AdminKpiStrip items={kpis} />

      <div
        role="note"
        className="flex items-start gap-2.5 rounded-lg border border-cf-border-strong bg-cf-cyan/70 px-4 py-3 text-xs text-cf-navy"
      >
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          <strong>Privacy Wall Enforced:</strong> Operational admins receive session metadata only.
          Encrypted chat transcripts and private symptom images are never loaded or exposed on this
          screen.
        </span>
      </div>

      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      <div className="flex gap-2" role="tablist" aria-label="Clinical ops sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'appointments'}
          onClick={() => setTab('appointments')}
          className={`rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
            tab === 'appointments'
              ? 'border-cf-navy bg-cf-sky text-cf-navy'
              : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50'
          }`}
        >
          Clinic Appointments ({appointments.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'chats'}
          onClick={() => setTab('chats')}
          className={`rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
            tab === 'chats'
              ? 'border-cf-navy bg-cf-sky text-cf-navy'
              : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50'
          }`}
        >
          Live Chat Metadata ({chats.length})
        </button>
      </div>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        {loading ? (
          <LoadingSkeleton heightClass="h-52" label="Loading clinical ops table" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void load()} />
        ) : tab === 'appointments' ? (
          appointments.length === 0 ? (
            <EmptyState
              title="No clinic appointments found"
              description="Booked 30-minute clinic slots will appear here for counter check-in."
            />
          ) : (
            <div tabIndex={0} role="region" aria-label="Clinic appointments ops table" className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-cf-border text-cf-muted">
                    <th className="py-2 pr-3">Ref</th>
                    <th className="py-2 pr-3">Patient</th>
                    <th className="py-2 pr-3">Doctor</th>
                    <th className="py-2 pr-3">Slot (WIB)</th>
                    <th className="py-2 pr-3 text-right">Fee</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Counter Action</th>
                  </tr>
                </thead>
                <tbody>
                  {appointments.map((a) => (
                    <tr key={a.id} className="border-b border-cf-border last:border-b-0">
                      <td className="py-2.5 pr-3 font-mono font-semibold text-cf-navy tabular-nums">
                        {a.appointmentRef}
                      </td>
                      <td className="py-2.5 pr-3 text-cf-ink">{a.patientLabel}</td>
                      <td className="py-2.5 pr-3 text-cf-muted">
                        {a.doctorName} ({a.specialty})
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">
                        {a.slotLabelWib}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold text-cf-ink tabular-nums">
                        {formatIdr(a.feeIdr)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="inline-block rounded-pill bg-cf-sky px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                          {a.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex gap-1.5">
                          {a.allowedNextStatuses.map((next) => (
                            <button
                              key={next}
                              type="button"
                              onClick={() =>
                                setPendingAppt({
                                  appt: a,
                                  nextStatus: next as 'CHECKED_IN' | 'COMPLETED' | 'NO_SHOW',
                                })
                              }
                              className="rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan/60"
                            >
                              {next.replace(/_/g, ' ')}
                            </button>
                          ))}
                          {a.allowedNextStatuses.length === 0 ? (
                            <span className="text-cf-muted">—</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : chats.length === 0 ? (
          <EmptyState
            title="No consultation metadata records"
            description="Paid live consultation lifecycle records will appear here without message text."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="Live chat metadata table" className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Session Ref</th>
                  <th className="py-2 pr-3">Patient</th>
                  <th className="py-2 pr-3">Doctor</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Load</th>
                  <th className="py-2 pr-3">Rx Issued</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Content Audit</th>
                </tr>
              </thead>
              <tbody>
                {chats.map((c) => (
                  <tr key={c.sessionId} className="border-b border-cf-border last:border-b-0">
                    <td className="py-2.5 pr-3 font-mono font-semibold text-cf-navy tabular-nums">
                      {c.sessionRef}
                    </td>
                    <td className="py-2.5 pr-3 text-cf-ink">{c.patientLabel}</td>
                    <td className="py-2.5 pr-3 text-cf-muted">
                      {c.doctorName} ({c.specialty})
                    </td>
                    <td className="py-2.5 pr-3 text-cf-muted">
                      {c.consultationType.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums">{c.doctorBusyLoad}</td>
                    <td className="py-2.5 pr-3">{c.hasEPrescription ? 'Yes' : 'No'}</td>
                    <td className="py-2.5 pr-3">
                      <span className="inline-block rounded-pill bg-cf-sky px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                        {c.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      {isDeveloper ? (
                        <button
                          type="button"
                          onClick={() =>
                            setDevChatTarget({
                              id: c.sessionId,
                              label: `${c.sessionRef} (${c.doctorName})`,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-pill border border-cf-navy bg-cf-apricot px-2.5 py-1 text-[11px] font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          <span>Inspect Chat Content</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          title="Available strictly to Developer role with step-up audit logging"
                          className="inline-flex cursor-not-allowed items-center gap-1 rounded-pill border border-cf-border bg-white/70 px-2.5 py-1 text-[11px] font-medium text-cf-muted"
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          <span>Locked</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CrudConfirmModal
        open={Boolean(pendingAppt)}
        title="Confirm Appointment Counter Update"
        description={`Transition ${pendingAppt?.appt.appointmentRef ?? ''} to ${
          pendingAppt?.nextStatus.replace(/_/g, ' ') ?? ''
        }.`}
        mode="clinical"
        cautionNotice="Recorded immutably in Live Chat / Clinical Audit and notifies the patient."
        requireTypedPhrase="CONFIRM"
        confirmLabel="Confirm Update"
        loading={mutating}
        onConfirm={commitAppointment}
        onCancel={() => setPendingAppt(null)}
      />

      {isDeveloper && devChatTarget ? (
        <DeveloperInlineInspectModal
          open={Boolean(devChatTarget)}
          adminPrefix={adminPrefix}
          targetType="LIVE_CHAT_SESSION"
          targetId={devChatTarget.id}
          targetLabel={devChatTarget.label}
          onClose={() => setDevChatTarget(null)}
        />
      ) : null}
    </div>
  );
}
