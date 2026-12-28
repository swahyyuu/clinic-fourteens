'use client';

import {
  ChevronLeft,
  Clock,
  MapPin,
  Printer,
  QrCode,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import { formatRxCountdown, type PickupSlipDetail } from '@/lib/prescriptions-api';

export function PickupSlipClient({ prescriptionId }: { prescriptionId: string }) {
  const [slip, setSlip] = useState<PickupSlipDetail | null>(null);
  const [notFoundState, setNotFoundState] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  // Hydration-safe countdown guard (prevents React #418 warnings)
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadSlip = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    setNotFoundState(false);
    const res = await apiRequest<PickupSlipDetail>(
      `/api/account/prescriptions/${prescriptionId}/slip`,
    );
    setLoading(false);
    if (!res.ok) {
      if (res.status === 404) {
        setNotFoundState(true);
        return;
      }
      setApiError(res.message ?? 'Unable to load offline pickup slip.');
      return;
    }
    if (res.data) setSlip(res.data);
  }, [prescriptionId]);

  useEffect(() => {
    void loadSlip();
  }, [loadSlip]);

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-32" label="Loading pickup slip header" />
        <LoadingSkeleton heightClass="h-72" label="Loading signed QR code" />
      </div>
    );
  }

  if (notFoundState || (!slip && !apiError)) {
    return (
      <EmptyState
        icon={<QrCode className="h-5 w-5" aria-hidden="true" />}
        title="Pickup slip not found"
        description="This pickup slip does not exist or belongs to another account."
        action={
          <Link
            href="/account/prescriptions"
            className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy"
          >
            Back to Prescriptions
          </Link>
        }
      />
    );
  }

  if (apiError || !slip) {
    return (
      <ApiErrorBanner
        message={apiError ?? 'Pickup slip is unavailable.'}
        onRetry={() => void loadSlip()}
      />
    );
  }

  const isActive = slip.status === 'ACTIVE_PICKUP';
  const isTerminal =
    slip.status === 'REDEEMED_OFFLINE' ||
    slip.status === 'EXPIRED_7D' ||
    slip.status === 'VOIDED';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link
          href={`/account/prescriptions/${slip.id}`}
          className="inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to E-Prescription</span>
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Print Verification Slip</span>
        </button>
      </div>

      {/* Terminal Banners */}
      {slip.status === 'REDEEMED_OFFLINE' ? (
        <div
          role="status"
          data-testid="slip-terminal-banner"
          className="rounded-lg border border-cf-border bg-cf-cyan px-4 py-3 text-sm font-semibold text-cf-navy"
        >
          This pickup slip has already been redeemed at the Clinic Fourteens counter.
        </div>
      ) : slip.status === 'EXPIRED_7D' ? (
        <div
          role="status"
          data-testid="slip-terminal-banner"
          className="rounded-lg border border-cf-border-strong bg-slate-200 px-4 py-3 text-sm font-semibold text-slate-800"
        >
          Expired (7-day window ended). Reserved FEFO stock has been restored with zero monetary
          refund flow.
        </div>
      ) : slip.status === 'VOIDED' ? (
        <div
          role="status"
          data-testid="slip-terminal-banner"
          className="rounded-lg border border-[#FECACA] bg-[#FEE2E2] px-4 py-3 text-sm font-semibold text-[#7F1D1D]"
        >
          Voided by clinic.{slip.voidReason ? ` Reason: ${slip.voidReason}` : ''} Reserved stock
          has been released with zero monetary refund flow.
        </div>
      ) : null}

      {/* Main Verification Slip Card */}
      <article className="rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cf-border pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
              Clinic Fourteens · Path B Offline Pharmacy Pickup Slip
            </p>
            <h2
              data-testid="slip-pickup-ref"
              className="mt-1 font-mono text-2xl font-bold text-cf-ink tabular-nums"
            >
              {slip.pickupRefId}
            </h2>
            <p className="mt-1 text-xs text-cf-muted">
              Issued {slip.issuedAtWib} · Expires {slip.expiresAtWib}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="slip-status-badge"
              className="rounded-pill bg-cf-sky px-3 py-1 text-xs font-semibold text-cf-navy"
            >
              {slip.status.replaceAll('_', ' ')}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-pill px-3 py-1 text-xs font-semibold ${
                slip.signatureVerified
                  ? 'bg-[#DCFCE7] text-[#14532D]'
                  : 'bg-[#FEE2E2] text-[#7F1D1D]'
              }`}
            >
              {slip.signatureVerified ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ed25519 Verified</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Invalid Signature</span>
                </>
              )}
            </span>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-[240px_1fr]">
          {/* Inline SVG QR Matrix (zero patient name / NIK in QR string) */}
          <div className="flex flex-col items-center rounded-lg border border-cf-border bg-white p-4">
            <svg
              role="img"
              data-testid="slip-qr-svg"
              aria-label={`Signed pickup verification QR for reference ${slip.pickupRefId}`}
              viewBox={`0 0 ${slip.qrMatrix.length + 2} ${slip.qrMatrix.length + 2}`}
              className={`h-48 w-48 rounded-sm border border-cf-border bg-white p-1 ${
                isTerminal ? 'opacity-35 grayscale' : ''
              }`}
            >
              <rect width="100%" height="100%" fill="#FFFFFF" />
              {slip.qrMatrix.map((row, r) =>
                row.map((cell, c) =>
                  cell === 1 ? (
                    <rect
                      key={`${r}-${c}`}
                      x={c + 1}
                      y={r + 1}
                      width="1"
                      height="1"
                      fill="#0F2942"
                    />
                  ) : null,
                ),
              )}
            </svg>
            <p
              data-testid="slip-qr-payload-text"
              className="mt-2 break-all text-center font-mono text-[10px] text-cf-muted tabular-nums"
            >
              {slip.qrPayload}
            </p>
            <p className="mt-1 text-center text-[10px] font-medium text-[#14532D]">
              Contains opaque Ref ID + HMAC tag only (zero NIK or name)
            </p>
          </div>

          <div className="space-y-4">
            {mounted && nowMs > 0 && isActive ? (
              <div className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-white px-3.5 py-1.5 font-mono text-xs font-semibold text-cf-navy tabular-nums">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatRxCountdown(slip.expiresAt, nowMs)}</span>
              </div>
            ) : null}

            <div className="rounded-md border border-cf-border bg-white p-3.5 text-xs">
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-cf-navy" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-cf-ink">{slip.clinicInfo.name}</p>
                  <p className="mt-0.5 text-cf-muted">{slip.clinicInfo.address}</p>
                  <p className="mt-0.5 font-medium text-cf-navy">{slip.clinicInfo.hours}</p>
                </div>
              </div>
            </div>

            <div className="rounded-md border border-cf-border bg-white p-3.5 text-xs">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                Issuing Specialist
              </p>
              <p className="mt-1 font-display text-sm font-bold text-cf-ink">
                {slip.doctor.fullName} · {slip.doctor.specialty}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-cf-ink tabular-nums">
                STR {slip.doctor.strNumber} ({slip.doctor.strValidityLabel})
              </p>
              <p className="font-mono text-[11px] text-cf-muted tabular-nums">
                SIP {slip.doctor.sipNumber} · Valid until {slip.doctor.sipExpiryDate}
              </p>
            </div>

            <div>
              <h3 className="font-display text-sm font-bold text-cf-ink">Reserved Medicines</h3>
              <ul className="mt-2 divide-y divide-cf-border rounded-md border border-cf-border bg-white">
                {slip.items.map((item) => (
                  <li key={item.id} className="px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <GolonganObatBadge classification={item.classification.code} compact />
                        <span className="font-semibold text-cf-ink">{item.name}</span>
                      </div>
                      <span className="font-mono font-bold text-cf-navy tabular-nums">
                        Qty: {item.prescribedQty}
                      </span>
                    </div>
                    <p className="mt-1 text-cf-muted">{item.dosageInstructions}</p>
                  </li>
                ))}
              </ul>
            </div>

            <p className="rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs text-cf-umber">
              Path B is active: Online Cart ordering (Path A) is permanently disabled for this
              E-Prescription.
            </p>
          </div>
        </div>
      </article>
    </div>
  );
}
