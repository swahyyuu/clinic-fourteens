'use client';

import {
  AlertTriangle,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import { adminApi } from './admin-ops-api';
import {
  fetchDeveloperStatus,
  type DeveloperInspectResponse,
  type DeveloperStatusResponse,
} from './admin-governance-api';

const REASON_CODES = [
  { value: 'SAFETY_INVESTIGATION', label: 'Safety Investigation' },
  { value: 'MISCONDUCT_REVIEW', label: 'Misconduct Review' },
  { value: 'SYSTEM_DEBUG', label: 'System Debug' },
  { value: 'COMPLIANCE_AUDIT', label: 'Compliance Audit' },
] as const;

export interface DeveloperInlineInspectModalProps {
  open: boolean;
  adminPrefix: string;
  targetType: 'LIVE_CHAT_SESSION' | 'CUSTOMER_PII_RECORD';
  targetId: string;
  targetLabel: string;
  onClose: () => void;
}

export function DeveloperInlineInspectModal({
  open,
  adminPrefix,
  targetType,
  targetId,
  targetLabel,
  onClose,
}: DeveloperInlineInspectModalProps) {
  const titleId = useId();
  const reasonSelectId = useId();
  const reasonNoteId = useId();
  const codeInputId = useId();

  const [checkingStatus, setCheckingStatus] = useState(false);
  const [status, setStatus] = useState<DeveloperStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Step-up form state
  const [method, setMethod] = useState<'OTP' | 'PIN'>('OTP');
  const [code, setCode] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [requestingOtp, setRequestingOtp] = useState(false);
  const [verifyingStepUp, setVerifyingStepUp] = useState(false);

  // Inline reason form state
  const [reasonCode, setReasonCode] = useState<(typeof REASON_CODES)[number]['value']>('SAFETY_INVESTIGATION');
  const [reasonNote, setReasonNote] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [inspecting, setInspecting] = useState(false);

  // Decrypted result state (strictly cleared on close)
  const [result, setResult] = useState<DeveloperInspectResponse | null>(null);

  const resetAndClose = useCallback(() => {
    setResult(null);
    setCode('');
    setReasonNote('');
    setError(null);
    setInfoMsg(null);
    setConfirmOpen(false);
    setOtpRequested(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open || !adminPrefix) return;
    let active = true;
    setCheckingStatus(true);
    setError(null);
    setResult(null);
    setInfoMsg(null);
    void fetchDeveloperStatus(adminPrefix).then((res) => {
      if (!active) return;
      setCheckingStatus(false);
      if (res.ok && res.data) {
        setStatus(res.data);
        setMethod(res.data.hasPin ? 'PIN' : 'OTP');
      } else {
        setError(res.message ?? 'Could not verify Developer step-up status.');
      }
    });
    return () => {
      active = false;
    };
  }, [open, adminPrefix, targetId]);

  useEffect(() => {
    if (!open || confirmOpen) return;
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        resetAndClose();
      }
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [open, confirmOpen, resetAndClose]);

  if (!open) return null;

  const handleRequestOtp = async () => {
    setRequestingOtp(true);
    setError(null);
    setInfoMsg(null);
    const res = await adminApi<{ sent: boolean; expiresInSeconds: number }>(
      adminPrefix,
      '/developer/step-up/request-otp',
      { method: 'POST', body: JSON.stringify({}) },
    );
    setRequestingOtp(false);
    if (res.ok) {
      setOtpRequested(true);
      setInfoMsg('A 6-digit step-up verification code was sent to your Developer email.');
    } else {
      setError(res.message ?? 'Could not send verification code.');
    }
  };

  const handleVerifyStepUp = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter a valid 6-digit verification code.');
      return;
    }
    setVerifyingStepUp(true);
    setError(null);
    setInfoMsg(null);
    const res = await adminApi<{ stepUpActive: boolean; stepUpExpiresAt: string }>(
      adminPrefix,
      '/developer/step-up',
      {
        method: 'POST',
        body: JSON.stringify({ method, code: code.trim() }),
      },
    );
    setVerifyingStepUp(false);
    if (res.ok && res.data) {
      setStatus((prev) => ({
        stepUpActive: true,
        stepUpExpiresAt: res.data!.stepUpExpiresAt,
        hasPin: prev?.hasPin ?? false,
      }));
      setCode('');
      setInfoMsg('Step-up verified for 15 minutes. Provide an inline audit reason below.');
    } else {
      setError(res.message ?? 'Step-up verification failed.');
    }
  };

  const handleReasonSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmed = reasonNote.trim();
    if (trimmed.length < 10 || trimmed.length > 200) {
      setError('Reason note must be 10–200 characters.');
      return;
    }
    setConfirmOpen(true);
  };

  const commitInspect = async () => {
    setInspecting(true);
    setError(null);
    const res = await adminApi<DeveloperInspectResponse>(adminPrefix, '/developer/inspect', {
      method: 'POST',
      body: JSON.stringify({
        targetType,
        targetId,
        reasonCode,
        reasonNote: reasonNote.trim(),
      }),
    });
    setInspecting(false);
    setConfirmOpen(false);
    if (res.ok && res.data) {
      setResult(res.data);
    } else {
      if (res.error === 'STEP_UP_REQUIRED') {
        setStatus((prev) => ({
          stepUpActive: false,
          stepUpExpiresAt: null,
          hasPin: prev?.hasPin ?? false,
        }));
      }
      setError(res.message ?? 'Unable to inspect encrypted record.');
    }
  };

  const stepUpActive = Boolean(status?.stepUpActive);
  const watermarkText = result
    ? `${result.watermark.viewerEmail} · ${result.watermark.timestampWib} · READ-ONLY AUDIT`
    : '';

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2942]/40 p-4 backdrop-blur-[2px]"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !inspecting) {
            resetAndClose();
          }
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-cf-border-strong bg-cf-surface shadow-modal"
        >
          <div className="flex items-start justify-between gap-3 border-b border-cf-border bg-cf-cyan/50 px-5 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 shrink-0 text-cf-navy" aria-hidden="true" />
                <h2 id={titleId} className="font-display text-base font-bold text-cf-ink">
                  Developer Inline Content Audit
                </h2>
              </div>
              <p className="mt-0.5 truncate text-xs text-cf-muted">
                Target: <span className="font-mono font-semibold text-cf-navy">{targetLabel}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={resetAndClose}
              aria-label="Close developer inspection modal"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-cf-navy hover:bg-cf-sky"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {error ? <ValidationErrorBanner message={error} /> : null}
            {infoMsg ? (
              <div className="flex items-start gap-2 rounded-md border border-cf-border-strong bg-cf-cyan/70 px-3 py-2 text-xs text-cf-navy">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{infoMsg}</span>
              </div>
            ) : null}

            {checkingStatus ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-cf-muted">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Checking step-up authentication status...</span>
              </div>
            ) : result ? (
              <div className="relative select-none space-y-4 overflow-hidden rounded-lg border border-cf-border-strong bg-white p-4">
                {/* Dynamic repeating diagonal watermark */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex flex-wrap items-center justify-around gap-6 overflow-hidden opacity-[0.14]"
                >
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <span
                      key={idx}
                      className="-rotate-12 whitespace-nowrap font-mono text-[10px] font-bold tracking-wider text-cf-navy"
                    >
                      {watermarkText}
                    </span>
                  ))}
                </div>

                <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-cf-border pb-3">
                  <div>
                    <p className="text-xs font-semibold text-cf-navy">
                      Read-Only Decrypted View (Zero Export)
                    </p>
                    <p className="font-mono text-[11px] text-cf-muted tabular-nums">
                      Audit Log ID: {result.auditLogId}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2.5 py-0.5 text-[11px] font-semibold text-cf-umber">
                    <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                    <span>Logged Immutably</span>
                  </span>
                </div>

                {result.chat ? (
                  <div className="relative z-10 space-y-3">
                    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                      <div>
                        <span className="text-cf-muted">Session:</span>{' '}
                        <span className="font-mono font-semibold text-cf-navy">
                          {result.chat.sessionRef}
                        </span>
                      </div>
                      <div>
                        <span className="text-cf-muted">Doctor:</span>{' '}
                        <span className="font-medium text-cf-ink">{result.chat.doctorName}</span>
                      </div>
                      <div>
                        <span className="text-cf-muted">Patient:</span>{' '}
                        <span className="font-medium text-cf-ink">{result.chat.patientLabel}</span>
                      </div>
                    </div>

                    {result.chat.messages.length === 0 ? (
                      <p className="rounded-md border border-cf-border bg-cf-cyan/30 px-3 py-4 text-center text-xs text-cf-muted">
                        No encrypted messages recorded in this session.
                      </p>
                    ) : (
                      <ul className="space-y-2.5">
                        {result.chat.messages.map((msg) => (
                          <li
                            key={msg.id}
                            className="rounded-md border border-cf-border bg-cf-surface p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cf-muted">
                              <span className="font-semibold text-cf-navy">
                                {msg.senderLabel} ({msg.senderRole})
                              </span>
                              <span className="font-mono tabular-nums">{msg.createdAtWib}</span>
                            </div>
                            {msg.text ? (
                              <p className="mt-1.5 whitespace-pre-wrap break-words text-cf-ink">
                                {msg.text}
                              </p>
                            ) : null}
                            {msg.attachmentUrl ? (
                              <div className="mt-2">
                                <img
                                  src={msg.attachmentUrl}
                                  alt="Protected symptom attachment preview"
                                  draggable={false}
                                  className="max-h-48 rounded-md border border-cf-border object-contain"
                                />
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : result.pii ? (
                  <div className="relative z-10 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2 text-xs">
                      <p className="text-cf-muted">Customer</p>
                      <p className="font-semibold text-cf-ink">{result.pii.targetLabel}</p>
                      <p className="pt-2 text-cf-muted">KTP NIK (Decrypted Read-Only)</p>
                      <p className="rounded-md border border-cf-border-strong bg-cf-cyan/40 px-3 py-2 font-mono text-sm font-bold tracking-widest text-cf-navy tabular-nums">
                        {result.pii.nik}
                      </p>
                      <p className="pt-1 text-[11px] text-cf-muted">
                        Bound: {result.pii.boundAtWib} · Face retention until{' '}
                        {result.pii.faceRetentionUntil}
                      </p>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      <p className="text-cf-muted">Face Confirmation Frame</p>
                      <img
                        src={result.pii.faceImageUrl}
                        alt="Protected KYC face confirmation preview"
                        draggable={false}
                        className="h-44 w-full rounded-md border border-cf-border object-cover"
                      />
                    </div>
                  </div>
                ) : null}

                <p className="relative z-10 text-center font-mono text-[11px] text-cf-muted">
                  Watermark: {watermarkText}
                </p>
              </div>
            ) : !stepUpActive ? (
              <form onSubmit={(e) => void handleVerifyStepUp(e)} className="space-y-4">
                <div className="rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs text-cf-umber">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong>Step-Up Authentication Required:</strong> Verify your identity via
                      email OTP{status?.hasPin ? ' or 6-digit PIN' : ''} before decrypting protected
                      clinical or identity records.
                    </span>
                  </div>
                </div>

                {status?.hasPin ? (
                  <div className="flex gap-2" role="tablist" aria-label="Step-up method">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={method === 'PIN'}
                      onClick={() => setMethod('PIN')}
                      className={`inline-flex items-center gap-1.5 rounded-pill border px-3.5 py-1.5 text-xs font-semibold ${
                        method === 'PIN'
                          ? 'border-cf-navy bg-cf-sky text-cf-navy'
                          : 'border-cf-border-strong bg-white text-cf-muted'
                      }`}
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>6-Digit PIN</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={method === 'OTP'}
                      onClick={() => setMethod('OTP')}
                      className={`inline-flex items-center gap-1.5 rounded-pill border px-3.5 py-1.5 text-xs font-semibold ${
                        method === 'OTP'
                          ? 'border-cf-navy bg-cf-sky text-cf-navy'
                          : 'border-cf-border-strong bg-white text-cf-muted'
                      }`}
                    >
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Email OTP</span>
                    </button>
                  </div>
                ) : null}

                {method === 'OTP' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-cf-border bg-white px-3.5 py-3">
                    <p className="text-xs text-cf-muted">
                      {otpRequested
                        ? 'Code dispatched. Enter the 6 digits from your Developer inbox.'
                        : 'Send a one-time 6-digit verification code to your Developer email.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleRequestOtp()}
                      disabled={requestingOtp}
                      className="inline-flex items-center gap-1.5 rounded-pill border border-cf-navy bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                    >
                      {requestingOtp ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                      <span>{otpRequested ? 'Resend Email OTP' : 'Request Email OTP'}</span>
                    </button>
                  </div>
                ) : null}

                <div>
                  <label htmlFor={codeInputId} className="block text-xs font-semibold text-cf-ink">
                    {method === 'PIN' ? 'Current 6-Digit Security PIN' : '6-Digit Email OTP Code'}
                  </label>
                  <input
                    id={codeInputId}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm tracking-[0.25em] text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={resetAndClose}
                    className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={verifyingStepUp || code.length !== 6}
                    className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                  >
                    {verifyingStepUp ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                    <span>Verify Step-Up</span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleReasonSubmit} className="space-y-4">
                <div className="rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs text-cf-umber">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong>Immutable developer_access_logs Warning:</strong> Submitting this
                      reason writes an append-only audit entry before any decryption occurs. Even
                      Developer accounts cannot modify or delete audit entries.
                    </span>
                  </div>
                </div>

                <div>
                  <label htmlFor={reasonSelectId} className="block text-xs font-semibold text-cf-ink">
                    Inspection Reason Code
                  </label>
                  <select
                    id={reasonSelectId}
                    value={reasonCode}
                    onChange={(e) =>
                      setReasonCode(e.target.value as (typeof REASON_CODES)[number]['value'])
                    }
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  >
                    {REASON_CODES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor={reasonNoteId} className="block text-xs font-semibold text-cf-ink">
                    Inline Reason Note (10–200 characters)
                  </label>
                  <textarea
                    id={reasonNoteId}
                    rows={3}
                    maxLength={200}
                    value={reasonNote}
                    onChange={(e) => setReasonNote(e.target.value)}
                    placeholder="Briefly explain the specific investigation or compliance purpose..."
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                  <p className="mt-1 text-right font-mono text-[11px] text-cf-muted tabular-nums">
                    {reasonNote.trim().length}/200
                  </p>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={resetAndClose}
                    className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-pill bg-cf-apricot px-5 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                  >
                    Continue to Audit Confirm
                  </button>
                </div>
              </form>
            )}
          </div>

          {result ? (
            <div className="flex items-center justify-between gap-2 border-t border-cf-border bg-cf-surface px-5 py-3">
              <p className="text-[11px] text-cf-muted">
                Closing immediately clears decrypted data from view.
              </p>
              <button
                type="button"
                onClick={resetAndClose}
                className="rounded-pill border border-cf-navy bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Close &amp; Clear View
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <CrudConfirmModal
        open={confirmOpen}
        title="Confirm Immutable Developer Inspection"
        description={`Write a permanent audit entry to developer_access_logs and open ${targetLabel} read-only.`}
        mode="pii"
        cautionNotice="This read is permanently recorded with your Developer identity, reason code, and timestamp. Zero download or export is allowed."
        requireTypedPhrase="INSPECT"
        confirmLabel="Log & Inspect"
        loading={inspecting}
        onConfirm={commitInspect}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
