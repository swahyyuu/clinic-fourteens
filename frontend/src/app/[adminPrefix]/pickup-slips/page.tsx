'use client';

import { CheckCircle2, QrCode, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole, useRefreshAdminBell } from '../_components/AdminShell';
import {
  adminApi,
  type AdminPickupSlipLookup,
  type AdminPickupSlipsResponse,
} from '../_components/admin-ops-api';

export default function AdminPickupSlipsPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const refreshBell = useRefreshAdminBell();
  const canVoid = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  const [data, setData] = useState<AdminPickupSlipsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [lookupInput, setLookupInput] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [activeSlip, setActiveSlip] = useState<AdminPickupSlipLookup | null>(null);

  const [handoverNote, setHandoverNote] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const [modalMode, setModalMode] = useState<'redeem' | 'void' | null>(null);
  const [mutating, setMutating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const res = await adminApi<AdminPickupSlipsResponse>(adminPrefix, '/pickup-slips');
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load pickup slips queue.');
    setLoading(false);
  }, [adminPrefix]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const handleLookup = async (queryOverride?: string, keepFeedback = false) => {
    const q = (queryOverride ?? lookupInput).trim();
    if (!q) {
      setLookupError('Enter a Pickup Ref ID (RX-...) or signed QR payload (C14RX:...).');
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    if (!keepFeedback) setFeedback(null);
    const res = await adminApi<{ slip: AdminPickupSlipLookup }>(
      adminPrefix,
      `/pickup-slips/lookup?q=${encodeURIComponent(q)}`,
    );
    setLookupLoading(false);
    if (res.ok && res.data) {
      setActiveSlip(res.data.slip);
    } else {
      setActiveSlip(null);
      setLookupError(res.message ?? 'Pickup slip verification failed.');
    }
  };

  const commitRedeem = async () => {
    if (!activeSlip) return;
    setMutating(true);
    setLookupError(null);
    const res = await adminApi<{ slip: { status: string } }>(
      adminPrefix,
      `/pickup-slips/${activeSlip.id}/redeem`,
      {
        method: 'POST',
        body: JSON.stringify(
          handoverNote.trim() ? { handoverNote: handoverNote.trim() } : {},
        ),
      },
    );
    setMutating(false);
    setModalMode(null);
    if (res.ok) {
      setFeedback(`Pickup slip ${activeSlip.pickupRefId} marked as REDEEMED_OFFLINE.`);
      setHandoverNote('');
      await Promise.all([loadList(), handleLookup(activeSlip.pickupRefId, true), refreshBell()]);
    } else {
      setLookupError(res.message ?? 'Could not redeem pickup slip.');
    }
  };

  const commitVoid = async () => {
    if (!activeSlip) return;
    setMutating(true);
    setLookupError(null);
    const res = await adminApi<{ slip: { status: string } }>(
      adminPrefix,
      `/pickup-slips/${activeSlip.id}/void`,
      {
        method: 'POST',
        body: JSON.stringify({ voidReason: voidReason.trim() }),
      },
    );
    setMutating(false);
    setModalMode(null);
    if (res.ok) {
      setFeedback(`Pickup slip ${activeSlip.pickupRefId} voided and reserved stock restored.`);
      setVoidReason('');
      await Promise.all([loadList(), handleLookup(activeSlip.pickupRefId, true), refreshBell()]);
    } else {
      setLookupError(res.message ?? 'Could not void pickup slip.');
    }
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'slips-active',
      label: 'Active Unredeemed Slips',
      value: String(data?.kpis.activeUnredeemed ?? 0),
      trend: 'FEFO stock reserved for counter',
      tooltip: 'Verified Path B offline pickup slips within their 7-day validity window.',
    },
    {
      id: 'slips-redeemed-today',
      label: 'Redeemed Today',
      value: String(data?.kpis.redeemedToday ?? 0),
      trend: 'Completed counter handovers',
      tooltip: 'Offline pickup slips transitioned to REDEEMED_OFFLINE since midnight UTC.',
      tone: 'success',
    },
    {
      id: 'slips-expiring-48h',
      label: 'Expiring <= 48h',
      value: String(data?.kpis.expiring48h ?? 0),
      trend: 'Auto-restores FEFO on expiry',
      tooltip: 'Active pickup slips approaching the 7-day expiry cutoff.',
      tone: (data?.kpis.expiring48h ?? 0) > 0 ? 'warning' : 'default',
    },
    {
      id: 'slips-void-exp-7d',
      label: 'Voided / Expired 7d',
      value: String(data?.kpis.voidedExpired7d ?? 0),
      trend: 'Stock released with zero refund',
      tooltip: 'Unredeemed slips voided by management or expired after 7 days in the past week.',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-cf-ink">Pickup Slips Counter</h1>
        <p className="text-xs text-cf-muted">
          Scan or paste a signed QR payload (C14RX:...) or opaque reference (RX-...). Compatible
          with standard USB barcode/QR scanners; raw KTP NIK and face photos are never displayed.
        </p>
      </div>

      <AdminKpiStrip items={kpis} />

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleLookup();
          }}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <label htmlFor="pickup-lookup-input" className="block text-xs font-semibold text-cf-ink">
              Lookup Pickup Ref ID or Signed QR Payload
            </label>
            <div className="relative mt-1">
              <QrCode
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
                aria-hidden="true"
              />
              <input
                id="pickup-lookup-input"
                type="text"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="RX-XXXXXX or C14RX:RX-XXXXXX:..."
                className="w-full rounded-pill border border-cf-border-strong bg-white py-2 pl-9 pr-4 font-mono text-xs text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={lookupLoading}
            className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
          >
            {lookupLoading ? 'Verifying...' : 'Lookup Slip'}
          </button>
        </form>

        {lookupError ? <ValidationErrorBanner className="mt-4" message={lookupError} /> : null}
        {feedback ? (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-xs font-semibold text-[#14532D]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback}</span>
          </div>
        ) : null}

        {activeSlip ? (
          <div className="mt-5 rounded-lg border border-cf-border-strong bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cf-border pb-3">
              <div>
                <p className="font-mono text-base font-bold text-cf-navy tabular-nums">
                  {activeSlip.pickupRefId}
                </p>
                <p className="text-xs text-cf-muted">
                  Patient: {activeSlip.patientLabel} · Prescriber: {activeSlip.doctorName}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-cf-muted tabular-nums">
                  STR: {activeSlip.strNumber} ({activeSlip.strValidityLabel}) · SIP:{' '}
                  {activeSlip.sipNumber}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1 text-xs font-semibold text-cf-navy">
                  {activeSlip.status}
                </span>
                <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-3 py-1 text-xs font-semibold text-[#14532D]">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{activeSlip.kycVerified ? 'KYC Verified' : 'KYC Pending'}</span>
                </span>
              </div>
            </div>

            <div className="mt-3 text-xs text-cf-muted">
              Valid until: <span className="font-mono font-semibold text-cf-ink">{activeSlip.expiresAtWib}</span>
            </div>

            <ul className="mt-3 space-y-2">
              {activeSlip.items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-cf-border bg-cf-cyan/25 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-cf-ink">{item.productName}</p>
                    <p className="text-cf-muted">{item.dosageInstructions}</p>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <p className="font-semibold text-cf-navy">Qty: {item.prescribedQty}</p>
                    <p className="text-[11px] text-cf-muted">{item.bpomNie}</p>
                  </div>
                </li>
              ))}
            </ul>

            {activeSlip.status === 'ACTIVE_PICKUP' ? (
              <div className="mt-5 grid grid-cols-1 gap-4 border-t border-cf-border pt-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label htmlFor="handover-note" className="block text-xs font-semibold text-cf-ink">
                    Counter Handover Note (Optional, max 200 chars)
                  </label>
                  <input
                    id="handover-note"
                    type="text"
                    maxLength={200}
                    value={handoverNote}
                    onChange={(e) => setHandoverNote(e.target.value)}
                    placeholder="e.g. Verified packaging and dosage instructions"
                    className="w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setModalMode('redeem')}
                    className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                  >
                    Mark as Redeemed / Picked Up
                  </button>
                </div>

                {canVoid ? (
                  <div className="space-y-2">
                    <label htmlFor="void-reason" className="block text-xs font-semibold text-[#7F1D1D]">
                      Void Reason (Manager/Developer only, 10–300 chars)
                    </label>
                    <input
                      id="void-reason"
                      type="text"
                      maxLength={300}
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      placeholder="Explain why unredeemed slip is being voided"
                      className="w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={voidReason.trim().length < 10}
                      onClick={() => setModalMode('void')}
                      className="rounded-pill bg-[#DC2626] px-5 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
                    >
                      Void Slip
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h2 className="mb-3 font-display text-base font-semibold text-cf-ink">Recent Pickup Slips</h2>
        {loading ? (
          <LoadingSkeleton heightClass="h-44" label="Loading pickup slips" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void loadList()} />
        ) : (data?.items ?? []).length === 0 ? (
          <EmptyState
            title="No offline pickup slips yet"
            description="Path B pickup slips activated by patients will appear here."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="Pickup slips table" className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Ref ID</th>
                  <th className="py-2 pr-3">Patient</th>
                  <th className="py-2 pr-3">Doctor</th>
                  <th className="py-2 pr-3">Expires (WIB)</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.items ?? []).map((row) => (
                  <tr key={row.id} className="border-b border-cf-border last:border-b-0">
                    <td className="py-2.5 pr-3 font-mono font-semibold text-cf-navy tabular-nums">
                      {row.pickupRefId}
                    </td>
                    <td className="py-2.5 pr-3 text-cf-ink">{row.patientLabel}</td>
                    <td className="py-2.5 pr-3 text-cf-muted">{row.doctorName}</td>
                    <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">
                      {row.expiresAtWib}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="inline-block rounded-pill bg-cf-sky px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                        {row.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setLookupInput(row.pickupRefId);
                          void handleLookup(row.pickupRefId);
                        }}
                        className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 font-semibold text-cf-navy hover:bg-cf-cyan/60"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CrudConfirmModal
        open={modalMode === 'redeem'}
        title="Confirm Counter Pickup Redemption"
        description={`Finalize offline handover for ${activeSlip?.pickupRefId ?? ''}. FEFO batch inventory will be deducted permanently.`}
        mode="clinical"
        cautionNotice="Double redemption is blocked atomically. This action logs permanently to Orders Audit."
        requireTypedPhrase="REDEEM"
        confirmLabel="Mark as Redeemed"
        loading={mutating}
        onConfirm={commitRedeem}
        onCancel={() => setModalMode(null)}
      />

      <CrudConfirmModal
        open={modalMode === 'void'}
        title="Confirm Pickup Slip Void"
        description={`Void unredeemed pickup slip ${activeSlip?.pickupRefId ?? ''} and release reserved FEFO stock.`}
        mode="destructive"
        cautionNotice="Zero monetary refund is issued. Reserved batch stock returns to available inventory."
        requireTypedPhrase="VOID"
        confirmLabel="Void Slip"
        loading={mutating}
        onConfirm={commitVoid}
        onCancel={() => setModalMode(null)}
      />
    </div>
  );
}
