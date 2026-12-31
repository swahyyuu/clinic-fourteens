'use client';

import { AlertTriangle, Clock, Eye, Lock, Plus, ShieldCheck, X } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole, useRefreshAdminBell } from '../_components/AdminShell';
import { DeveloperInlineInspectModal } from '../_components/DeveloperInlineInspectModal';
import {
  fetchAdminPiiRequests,
  type PiiCustomerOption,
  type PiiRequestItem,
  type UnmaskedPiiRecord,
} from '../_components/admin-governance-api';
import { adminApi } from '../_components/admin-ops-api';

const REASON_OPTIONS = [
  { value: 'IDENTITY_MISMATCH_REVIEW', label: 'Identity Mismatch Review' },
  { value: 'DISPUTED_VERIFICATION', label: 'Disputed Verification' },
  { value: 'COUNTER_PICKUP_ESCALATION', label: 'Counter Pickup Escalation' },
  { value: 'COMPLIANCE_AUDIT', label: 'Compliance Audit' },
] as const;

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export default function AdminPiiRequestsPage() {
  const adminPrefix = useAdminPrefix();
  const actorRole = useAdminRole();
  const refreshBell = useRefreshAdminBell();
  const allowed = actorRole === 'ADMIN_MANAGER' || actorRole === 'DEVELOPER';
  const isDeveloper = actorRole === 'DEVELOPER';

  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [kpis, setKpis] = useState({
    piiRequests30d: 0,
    activeUnmaskedSessions: 0,
    blockedKtpMismatches: 0,
    lastAccessLabelWib: 'No access yet',
  });
  const [requests, setRequests] = useState<PiiRequestItem[]>([]);
  const [customers, setCustomers] = useState<PiiCustomerOption[]>([]);

  // Request modal state
  const [requestOpen, setRequestOpen] = useState(false);
  const [targetUserId, setTargetUserId] = useState('');
  const [reasonCode, setReasonCode] =
    useState<(typeof REASON_OPTIONS)[number]['value']>('IDENTITY_MISMATCH_REVIEW');
  const [justificationNote, setJustificationNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmUnmaskOpen, setConfirmUnmaskOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Active 15-minute view-only unmasking panel state (strictly cleared on close/expiry)
  const [activeRecord, setActiveRecord] = useState<UnmaskedPiiRecord | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  // Developer inline inspect modal state (same page — zero standalone portal)
  const [devTarget, setDevTarget] = useState<{ id: string; label: string } | null>(null);

  const modalTitleId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  const load = useCallback(async () => {
    if (!adminPrefix || !allowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await fetchAdminPiiRequests(adminPrefix);
    if (res.ok && res.data) {
      setKpis(res.data.kpis);
      setRequests(res.data.requests);
      setCustomers(res.data.customers);
      if (!targetUserId && res.data.customers[0]) {
        setTargetUserId(res.data.customers[0].userId);
      }
    } else {
      setError(res.message ?? 'Unable to load PII request governance log.');
    }
    setLoading(false);
  }, [adminPrefix, allowed, targetUserId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Mounted-guarded 15:00 countdown auto-clearing DOM state at zero (no React #418)
  useEffect(() => {
    if (!mounted || !activeRecord) return;
    const tick = () => {
      const diff = Math.max(0, Math.floor((Date.parse(activeRecord.expiresAt) - Date.now()) / 1000));
      setRemainingSeconds(diff);
      if (diff <= 0) {
        setActiveRecord(null);
        setActionError('The 15-minute PII session expired and the record has been relocked.');
        void load();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [mounted, activeRecord, load]);

  const openViewSession = async (requestId: string) => {
    setActionError(null);
    const res = await adminApi<{ record: UnmaskedPiiRecord }>(
      adminPrefix,
      `/pii-requests/${requestId}/view`,
    );
    if (res.ok && res.data?.record) {
      setActiveRecord(res.data.record);
      setRemainingSeconds(res.data.record.remainingSeconds);
    } else {
      setActiveRecord(null);
      setActionError(res.message ?? 'This PII review session is locked or expired.');
      void load();
    }
  };

  const closeActiveSession = async () => {
    const reqId = activeRecord?.requestId;
    setActiveRecord(null);
    setRemainingSeconds(0);
    if (reqId) {
      await adminApi<{ closed: boolean }>(adminPrefix, `/pii-requests/${reqId}/close`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await load();
      void refreshBell();
    }
  };

  const handleRequestFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!targetUserId) {
      setFormError('Select a KYC-verified customer record.');
      return;
    }
    const trimmed = justificationNote.trim();
    if (trimmed.length < 15 || trimmed.length > 300) {
      setFormError('Justification note must be 15–300 characters.');
      return;
    }
    setConfirmUnmaskOpen(true);
  };

  const commitCreateRequest = async () => {
    setSubmitting(true);
    setFormError(null);
    setActionError(null);

    const res = await adminApi<{ request: { id: string } }>(adminPrefix, '/pii-requests', {
      method: 'POST',
      body: JSON.stringify({
        targetUserId,
        reasonCode,
        justificationNote: justificationNote.trim(),
      }),
    });
    setSubmitting(false);
    setConfirmUnmaskOpen(false);

    if (res.ok && res.data?.request) {
      setRequestOpen(false);
      setJustificationNote('');
      await load();
      void refreshBell();
      await openViewSession(res.data.request.id);
    } else {
      setFormError(res.message ?? 'Could not create PII review session.');
    }
  };

  if (!allowed) {
    return (
      <PermissionGuardState
        title="Admin Manager or Developer access required"
        description="Single-record PII review workflows are restricted to Admin Manager and Developer accounts."
      />
    );
  }

  const kpiCards: AdminKpiItem[] = [
    {
      id: 'pii-requests-30d',
      label: 'PII Requests (30d)',
      value: String(kpis.piiRequests30d),
      trend: 'Reason-coded single-record logs',
      tooltip: 'Total single-record identity unmasking sessions opened in the last 30 days.',
    },
    {
      id: 'pii-active-sessions',
      label: 'Active Unmasked Sessions',
      value: String(kpis.activeUnmaskedSessions),
      trend: 'Auto-relocks after 15 minutes',
      tooltip: 'Currently open view-only unmasking sessions that have not closed or expired.',
      tone: kpis.activeUnmaskedSessions > 0 ? 'warning' : 'default',
    },
    {
      id: 'pii-ktp-mismatches',
      label: 'Blocked KTP Mismatches',
      value: String(kpis.blockedKtpMismatches),
      trend: 'Account-bound HMAC rejections',
      tooltip: 'Total failed Obat Keras KTP NIK verification attempts recorded without storing raw NIK.',
      tone: kpis.blockedKtpMismatches > 0 ? 'danger' : 'default',
    },
    {
      id: 'pii-last-access',
      label: 'Last Access',
      value: mounted ? kpis.lastAccessLabelWib : '—',
      trend: 'Asia/Jakarta (WIB)',
      tooltip: 'Timestamp of the most recent logged single-record PII review session.',
    },
  ];

  const watermarkText = activeRecord
    ? `${activeRecord.watermark.viewerEmail} · ${activeRecord.watermark.timestampWib} · VIEW-ONLY`
    : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">
            PII Requests (15-Minute Vault)
          </h1>
          <p className="text-xs text-cf-muted">
            Reason-coded, single-record, view-only KTP &amp; Face Confirmation review under UU PDP.
            Zero bulk listing, download, or export endpoints exist.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setRequestOpen(true);
          }}
          disabled={customers.length === 0}
          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber shadow-card hover:bg-cf-apricot-hover disabled:opacity-50"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Request PII Access</span>
        </button>
      </div>

      <AdminKpiStrip items={kpiCards} />

      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {/* Active 15-Minute View-Only Unmasking Panel */}
      {activeRecord ? (
        <section
          aria-label="Active view-only PII review panel"
          className="relative select-none overflow-hidden rounded-lg border-2 border-cf-umber/35 bg-white p-5 shadow-modal"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex flex-wrap items-center justify-around gap-8 overflow-hidden opacity-[0.12]"
          >
            {Array.from({ length: 8 }).map((_, idx) => (
              <span
                key={idx}
                className="-rotate-12 whitespace-nowrap font-mono text-[11px] font-bold tracking-wider text-cf-navy"
              >
                {watermarkText}
              </span>
            ))}
          </div>

          <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-cf-border pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-cf-umber" aria-hidden="true" />
              <div>
                <h2 className="font-display text-sm font-bold text-cf-ink">
                  Active Unmasked Record (View-Only)
                </h2>
                <p className="text-[11px] text-cf-muted">
                  Reason: {activeRecord.reasonCode.replace(/_/g, ' ')} · Single record scope
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                data-testid="pii-countdown"
                className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-3 py-1 font-mono text-xs font-bold text-cf-umber tabular-nums"
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{mounted ? formatCountdown(remainingSeconds) : '15:00'}</span>
              </span>
              <button
                type="button"
                onClick={() => void closeActiveSession()}
                className="rounded-pill border border-cf-navy bg-cf-sky px-3.5 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Close &amp; Relock
              </button>
            </div>
          </div>

          <div className="relative z-10 mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div className="space-y-3 text-xs">
              <div>
                <p className="text-cf-muted">Customer Verification</p>
                <p className="font-semibold text-cf-ink">{activeRecord.targetLabel}</p>
              </div>
              <div>
                <p className="text-cf-muted">Account-Bound KTP NIK</p>
                <p
                  data-testid="unmasked-ktp-nik"
                  className="mt-1 rounded-md border border-cf-border-strong bg-cf-cyan/40 px-3 py-2 font-mono text-base font-bold tracking-widest text-cf-navy tabular-nums"
                >
                  {activeRecord.nik}
                </p>
              </div>
              <p className="text-[11px] text-cf-muted">
                Verified: {activeRecord.boundAtWib} · Face retention until{' '}
                {activeRecord.faceRetentionUntil}
              </p>
            </div>

            <div className="space-y-2 text-xs">
              <p className="text-cf-muted">Face Confirmation Frame (No Download)</p>
              <img
                src={activeRecord.faceImageUrl}
                alt="Protected customer face confirmation frame"
                draggable={false}
                className="h-44 w-full rounded-md border border-cf-border object-cover"
              />
            </div>
          </div>

          <p className="relative z-10 mt-4 text-center font-mono text-[11px] text-cf-muted">
            Watermark: {watermarkText}
          </p>
        </section>
      ) : null}

      {/* KYC-Verified Customer Lookup Table (Zero Raw NIK) */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h2 className="font-display text-sm font-bold text-cf-ink">
          Verified Customer Records (Masked Lookup)
        </h2>
        <p className="mb-3 text-xs text-cf-muted">
          Select a single opaque customer ID to open a reason-coded 15-minute review session. Raw
          KTP NIK values are never displayed in this table.
        </p>

        {loading ? (
          <LoadingSkeleton heightClass="h-40" label="Loading verified customer lookup" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void load()} />
        ) : customers.length === 0 ? (
          <EmptyState
            title="No KYC-verified customer records yet"
            description="Customers who complete Obat Keras KTP + Face Confirmation verification will appear here by opaque ID."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="Verified customer records" className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Opaque ID</th>
                  <th className="py-2 pr-3">Masked Customer</th>
                  <th className="py-2 pr-3">Verified (WIB)</th>
                  <th className="py-2 pr-3">Mismatches</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.userId} className="border-b border-cf-border last:border-b-0">
                    <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold text-cf-navy tabular-nums">
                      {c.userId.slice(0, 8)}...
                    </td>
                    <td className="py-2.5 pr-3 text-cf-ink">
                      {c.maskedLabel}{' '}
                      <span className="font-mono text-[11px] text-cf-muted">
                        ({c.maskedEmail})
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-cf-muted tabular-nums">
                      {c.boundAtWib}
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums">{c.mismatchCount}</td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setTargetUserId(c.userId);
                            setFormError(null);
                            setRequestOpen(true);
                          }}
                          className="rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan/60"
                        >
                          Request Unmask
                        </button>
                        {isDeveloper ? (
                          <button
                            type="button"
                            onClick={() =>
                              setDevTarget({ id: c.userId, label: `${c.maskedLabel} (${c.userId.slice(0, 8)})` })
                            }
                            className="inline-flex items-center gap-1 rounded-pill border border-cf-navy bg-cf-apricot px-2.5 py-1 text-[11px] font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                          >
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>Inspect (Dev)</span>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent PII Request Audit Log */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h2 className="font-display text-sm font-bold text-cf-ink">Recent PII Request History</h2>
        <p className="mb-3 text-xs text-cf-muted">
          Immutable log of every single-record review session with actor, reason code, and expiry.
        </p>
        {loading ? (
          <LoadingSkeleton heightClass="h-40" label="Loading PII request log" />
        ) : requests.length === 0 ? (
          <EmptyState
            title="No PII review requests recorded"
            description="Reason-coded 15-minute unmasking sessions will be logged here."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="PII request history" className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Reviewer</th>
                  <th className="py-2 pr-3">Target</th>
                  <th className="py-2 pr-3">Reason Code</th>
                  <th className="py-2 pr-3">Started (WIB)</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Session</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id} className="border-b border-cf-border last:border-b-0">
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-cf-ink">{r.actorName}</p>
                      <p className="font-mono text-[11px] text-cf-muted">{r.actorEmail}</p>
                    </td>
                    <td className="py-2.5 pr-3 text-cf-ink">{r.targetLabel}</td>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-cf-navy">
                        {r.reasonCode.replace(/_/g, ' ')}
                      </p>
                      <p className="max-w-xs truncate text-[11px] text-cf-muted">
                        {r.justificationNote}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-cf-muted tabular-nums">
                      {r.startedAtWib}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-block rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                          r.active
                            ? 'bg-cf-apricot text-cf-umber'
                            : 'bg-cf-cyan text-cf-navy'
                        }`}
                      >
                        {r.active ? 'Active' : 'Closed / Expired'}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      {r.canView ? (
                        <button
                          type="button"
                          onClick={() => void openViewSession(r.id)}
                          className="inline-flex items-center gap-1 rounded-pill border border-cf-navy bg-cf-sky px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-sky-hover"
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          <span>Open Panel</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-cf-muted">Relocked</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Request PII Access Modal */}
      {requestOpen ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !submitting) setRequestOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={modalTitleId}
            className="w-full max-w-md rounded-lg border border-cf-border-strong bg-cf-surface p-5 shadow-modal"
          >
            <div className="flex items-start justify-between gap-2">
              <h2 id={modalTitleId} className="font-display text-base font-bold text-cf-ink">
                Request 15-Minute Single-Record PII Access
              </h2>
              <button
                type="button"
                aria-label="Close PII request modal"
                onClick={() => setRequestOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-cf-navy hover:bg-cf-sky"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleRequestFormSubmit} className="mt-4 space-y-4">
              {formError ? <ValidationErrorBanner message={formError} /> : null}

              <div className="flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3 py-2 text-xs text-cf-umber">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  This request logs immutably and unlocks exactly <strong>1 customer record</strong>{' '}
                  view-only for 15 minutes with viewer watermarking and zero export.
                </span>
              </div>

              <div>
                <label htmlFor="pii-target" className="block text-xs font-semibold text-cf-ink">
                  Target Customer Verification
                </label>
                <select
                  id="pii-target"
                  value={targetUserId}
                  onChange={(e) => setTargetUserId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                >
                  {customers.map((c) => (
                    <option key={c.userId} value={c.userId}>
                      {c.maskedLabel} ({c.maskedEmail}) — {c.userId.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pii-reason" className="block text-xs font-semibold text-cf-ink">
                  Reason Code
                </label>
                <select
                  id="pii-reason"
                  value={reasonCode}
                  onChange={(e) =>
                    setReasonCode(e.target.value as (typeof REASON_OPTIONS)[number]['value'])
                  }
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                >
                  {REASON_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pii-note" className="block text-xs font-semibold text-cf-ink">
                  Justification Note (15–300 characters)
                </label>
                <textarea
                  id="pii-note"
                  rows={3}
                  maxLength={300}
                  value={justificationNote}
                  onChange={(e) => setJustificationNote(e.target.value)}
                  placeholder="Describe the specific verification dispute, mismatch, or compliance audit reference..."
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                />
                <p className="mt-1 text-right font-mono text-[11px] text-cf-muted tabular-nums">
                  {justificationNote.trim().length}/300
                </p>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRequestOpen(false)}
                  className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-pill bg-cf-apricot px-5 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                >
                  Continue to Confirmation
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={confirmUnmaskOpen}
        title="Confirm Single-Record PII Unmask"
        description="Open a 15-minute watermarked view-only session for this customer verification record."
        mode="pii"
        cautionNotice="Access is recorded immutably with your staff identity, reason code, and IP digest. Download or export of KTP/face records is disabled."
        requireTypedPhrase="UNMASK"
        confirmLabel="Open 15-Min Session"
        loading={submitting}
        onConfirm={commitCreateRequest}
        onCancel={() => setConfirmUnmaskOpen(false)}
      />

      {isDeveloper && devTarget ? (
        <DeveloperInlineInspectModal
          open={Boolean(devTarget)}
          adminPrefix={adminPrefix}
          targetType="CUSTOMER_PII_RECORD"
          targetId={devTarget.id}
          targetLabel={devTarget.label}
          onClose={() => setDevTarget(null)}
        />
      ) : null}
    </div>
  );
}
