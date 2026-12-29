'use client';

import { AlertTriangle, CheckCircle2, Clock, Plus, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import {
  fetchBreachIncidents,
  type BreachIncidentItem,
} from './admin-analytics-api';
import { adminApi } from './admin-ops-api';

function formatSlaRemaining(dueIso: string, nowMs: number): { label: string; overdue: boolean } {
  const diffMs = Date.parse(dueIso) - nowMs;
  if (diffMs <= 0) return { label: 'SLA Overdue', overdue: true };
  const hours = Math.floor(diffMs / 3_600_000);
  const mins = Math.floor((diffMs % 3_600_000) / 60_000);
  return { label: `${hours}h ${String(mins).padStart(2, '0')}m left`, overdue: false };
}

export function BreachIncidentsPanel({ adminPrefix }: { adminPrefix: string }) {
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [items, setItems] = useState<BreachIncidentItem[]>([]);
  const [kpis, setKpis] = useState({
    totalIncidents: 0,
    openIncidents: 0,
    notifiedIncidents: 0,
    overdueSlaCount: 0,
  });

  // Create form modal
  const [createOpen, setCreateOpen] = useState(false);
  const [exposedDataScope, setExposedDataScope] = useState('');
  const [incidentTimeAndCause, setIncidentTimeAndCause] = useState('');
  const [remediationSteps, setRemediationSteps] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmCreateOpen, setConfirmCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Transition modal
  const [transitionTarget, setTransitionTarget] = useState<{
    id: string;
    nextStatus: 'NOTIFIED' | 'RESOLVED';
  } | null>(null);

  const scopeId = useId();
  const causeId = useId();
  const remId = useId();
  const modalTitleId = useId();

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const res = await fetchBreachIncidents(adminPrefix);
    if (res.ok && res.data) {
      setItems(res.data.items);
      setKpis(res.data.kpis);
    } else {
      setError(res.message ?? 'Unable to load UU PDP Pasal 46 breach incident log.');
    }
    setLoading(false);
  }, [adminPrefix]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmitForm = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (
      exposedDataScope.trim().length < 10 ||
      incidentTimeAndCause.trim().length < 10 ||
      remediationSteps.trim().length < 10
    ) {
      setFormError('All 3 mandatory UU PDP Pasal 46 notice fields require 10–1000 characters.');
      return;
    }
    if (
      /(?<!\d)\d{16}(?!\d)/.test(
        `${exposedDataScope} ${incidentTimeAndCause} ${remediationSteps}`,
      )
    ) {
      setFormError('Do not paste raw 16-digit KTP NIK numbers into breach incident notes.');
      return;
    }
    setConfirmCreateOpen(true);
  };

  const commitCreate = async () => {
    setSubmitting(true);
    setFormError(null);
    setActionMsg(null);
    const res = await adminApi<{ incident: BreachIncidentItem }>(
      adminPrefix,
      '/breach-incidents',
      {
        method: 'POST',
        body: JSON.stringify({
          exposedDataScope: exposedDataScope.trim(),
          incidentTimeAndCause: incidentTimeAndCause.trim(),
          remediationSteps: remediationSteps.trim(),
        }),
      },
    );
    setSubmitting(false);
    setConfirmCreateOpen(false);
    if (res.ok) {
      setCreateOpen(false);
      setExposedDataScope('');
      setIncidentTimeAndCause('');
      setRemediationSteps('');
      setActionMsg('Breach incident recorded with an automatic 72-hour (3×24h) UU PDP notice SLA.');
      await load();
    } else {
      setFormError(res.message ?? 'Unable to record breach incident.');
    }
  };

  const commitTransition = async () => {
    if (!transitionTarget) return;
    setSubmitting(true);
    setError(null);
    setActionMsg(null);
    const res = await adminApi(adminPrefix, `/breach-incidents/${transitionTarget.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: transitionTarget.nextStatus }),
    });
    setSubmitting(false);
    const nextLabel = transitionTarget.nextStatus;
    setTransitionTarget(null);
    if (res.ok) {
      setActionMsg(`Incident status updated to ${nextLabel}.`);
      await load();
    } else {
      setError(res.message ?? 'Failed to update breach incident status.');
    }
  };

  return (
    <section
      aria-label="UU PDP Pasal 46 Breach Incident Readiness Log"
      className="space-y-4 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-cf-umber" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-cf-ink">
              UU PDP Pasal 46 Breach Incident Log (3×24h SLA)
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-cf-muted">
            Tracks the 3 mandatory statutory notice fields with an automatic 72-hour notification
            countdown. Records cannot be deleted. Do not paste raw KTP NIKs or chat content.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Log Breach Incident</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-md border border-cf-border bg-white p-3">
          <p className="text-[11px] text-cf-muted">Total Logged</p>
          <p className="font-mono text-lg font-semibold text-cf-ink tabular-nums">
            {kpis.totalIncidents}
          </p>
        </div>
        <div className="rounded-md border border-cf-border bg-white p-3">
          <p className="text-[11px] text-cf-muted">Open</p>
          <p className="font-mono text-lg font-semibold text-cf-umber tabular-nums">
            {kpis.openIncidents}
          </p>
        </div>
        <div className="rounded-md border border-cf-border bg-white p-3">
          <p className="text-[11px] text-cf-muted">Notified</p>
          <p className="font-mono text-lg font-semibold text-cf-navy tabular-nums">
            {kpis.notifiedIncidents}
          </p>
        </div>
        <div className="rounded-md border border-cf-border bg-white p-3">
          <p className="text-[11px] text-cf-muted">Overdue SLA</p>
          <p className="font-mono text-lg font-semibold text-[#7F1D1D] tabular-nums">
            {kpis.overdueSlaCount}
          </p>
        </div>
      </div>

      {actionMsg ? (
        <div className="flex items-center gap-2 rounded-md border border-cf-border bg-[#DCFCE7] px-3 py-2 text-xs font-medium text-[#14532D]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionMsg}</span>
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton heightClass="h-32" label="Loading UU PDP breach incidents" />
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void load()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No breach incidents recorded"
          description="Use Log Breach Incident only when documenting a personal data protection incident requiring 3×24h notification."
        />
      ) : (
        <div tabIndex={0} role="region" aria-label="Breach incidents table" className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-cf-border text-cf-muted">
                <th className="py-2 pr-3">Status &amp; 72h SLA</th>
                <th className="py-2 pr-3">Exposed Data Scope</th>
                <th className="py-2 pr-3">Time &amp; Cause</th>
                <th className="py-2 pr-3">Remediation Steps</th>
                <th className="py-2 text-right">Workflow</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const sla = mounted ? formatSlaRemaining(item.noticeSlaDueAt, nowMs) : { label: '72h SLA', overdue: false };
                return (
                  <tr key={item.id} className="border-b border-cf-border align-top last:border-b-0">
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-block rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                          item.status === 'OPEN'
                            ? 'bg-cf-apricot text-cf-umber'
                            : item.status === 'NOTIFIED'
                              ? 'bg-cf-sky text-cf-navy'
                              : 'bg-[#DCFCE7] text-[#14532D]'
                        }`}
                      >
                        {item.status}
                      </span>
                      <p
                        className={`mt-1.5 flex items-center gap-1 font-mono text-[11px] tabular-nums ${
                          item.status === 'OPEN' && sla.overdue ? 'font-bold text-[#7F1D1D]' : 'text-cf-muted'
                        }`}
                      >
                        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{item.status === 'OPEN' ? sla.label : item.noticeSlaDueAtWib}</span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-cf-muted">By {item.actorName}</p>
                    </td>
                    <td className="max-w-[200px] py-3 pr-3 text-cf-ink">{item.exposedDataScope}</td>
                    <td className="max-w-[200px] py-3 pr-3 text-cf-ink">{item.incidentTimeAndCause}</td>
                    <td className="max-w-[200px] py-3 pr-3 text-cf-ink">{item.remediationSteps}</td>
                    <td className="py-3 text-right">
                      {item.status === 'OPEN' ? (
                        <button
                          type="button"
                          onClick={() => setTransitionTarget({ id: item.id, nextStatus: 'NOTIFIED' })}
                          className="rounded-pill border border-cf-navy bg-cf-sky px-3 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-sky-hover"
                        >
                          Mark Notified
                        </button>
                      ) : item.status === 'NOTIFIED' ? (
                        <button
                          type="button"
                          onClick={() => setTransitionTarget({ id: item.id, nextStatus: 'RESOLVED' })}
                          className="rounded-pill border border-[#14532D] bg-[#DCFCE7] px-3 py-1 text-[11px] font-semibold text-[#14532D]"
                        >
                          Mark Resolved
                        </button>
                      ) : (
                        <span className="text-[11px] text-cf-muted">Closed</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {createOpen ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !submitting) setCreateOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={modalTitleId}
            className="w-full max-w-lg rounded-lg border border-cf-border-strong bg-cf-surface p-5 shadow-modal"
          >
            <div className="flex items-start justify-between gap-2">
              <h3 id={modalTitleId} className="font-display text-base font-bold text-cf-ink">
                Log UU PDP Pasal 46 Breach Incident
              </h3>
              <button
                type="button"
                aria-label="Close breach incident modal"
                onClick={() => setCreateOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-cf-navy hover:bg-cf-sky"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="mt-4 space-y-3.5">
              {formError ? <ValidationErrorBanner message={formError} /> : null}
              <div className="flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3 py-2 text-xs text-cf-umber">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Automatically starts a <strong>72-hour (3×24h)</strong> statutory notification
                  timer. Never paste raw KTP NIKs, phone numbers, or chat content.
                </span>
              </div>

              <div>
                <label htmlFor={scopeId} className="block text-xs font-semibold text-cf-ink">
                  1. Exposed Data Scope
                </label>
                <textarea
                  id={scopeId}
                  rows={2}
                  maxLength={1000}
                  value={exposedDataScope}
                  onChange={(e) => setExposedDataScope(e.target.value)}
                  placeholder="Describe categories and approximate count of affected records..."
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                />
              </div>

              <div>
                <label htmlFor={causeId} className="block text-xs font-semibold text-cf-ink">
                  2. Incident Time &amp; Cause
                </label>
                <textarea
                  id={causeId}
                  rows={2}
                  maxLength={1000}
                  value={incidentTimeAndCause}
                  onChange={(e) => setIncidentTimeAndCause(e.target.value)}
                  placeholder="When it was detected (WIB/UTC) and verified root cause..."
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                />
              </div>

              <div>
                <label htmlFor={remId} className="block text-xs font-semibold text-cf-ink">
                  3. Remediation Steps
                </label>
                <textarea
                  id={remId}
                  rows={2}
                  maxLength={1000}
                  value={remediationSteps}
                  onChange={(e) => setRemediationSteps(e.target.value)}
                  placeholder="Containment, credential rotation, notification actions taken..."
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-pill bg-cf-apricot px-5 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                >
                  Continue to Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={confirmCreateOpen}
        title="Confirm Breach Incident Record"
        description="Save this UU PDP Pasal 46 breach readiness entry and start the 72-hour notice SLA timer."
        mode="pii"
        cautionNotice="Breach incident logs are permanent and cannot be deleted. Verify zero raw PII was pasted."
        confirmLabel="Log Incident"
        loading={submitting}
        onConfirm={commitCreate}
        onCancel={() => setConfirmCreateOpen(false)}
      />

      <CrudConfirmModal
        open={Boolean(transitionTarget)}
        title={`Mark Incident as ${transitionTarget?.nextStatus ?? ''}`}
        description={`Transition this UU PDP breach record to ${transitionTarget?.nextStatus ?? ''}.`}
        mode="routine"
        confirmLabel="Confirm Status"
        loading={submitting}
        onConfirm={commitTransition}
        onCancel={() => setTransitionTarget(null)}
      />
    </section>
  );
}
