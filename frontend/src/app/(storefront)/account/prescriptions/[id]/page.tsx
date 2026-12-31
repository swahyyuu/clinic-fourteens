'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  ChevronLeft,
  Clock,
  Download,
  Eye,
  FileSignature,
  Loader2,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Store,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import { emitCartUpdated, type PrescriptionDetail } from '@/lib/pharmacy-api';
import { formatRxCountdown } from '@/lib/prescriptions-api';

export default function PrescriptionDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const rxId = params?.id ?? '';
  const [kycJustPassed, setKycJustPassed] = useState(false);

  const [rx, setRx] = useState<PrescriptionDetail | null>(null);
  const [notFoundState, setNotFoundState] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [addingToCart, setAddingToCart] = useState(false);
  const [activatingPickup, setActivatingPickup] = useState(false);
  const [pickupConfirmOpen, setPickupConfirmOpen] = useState(false);

  // Hydration-safe countdown guard (prevents React #418 mismatch)
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    setKycJustPassed(new URLSearchParams(window.location.search).get('kyc') === 'passed');
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadRx = useCallback(async () => {
    if (!rxId) return;
    setLoading(true);
    setApiError(null);
    setNotFoundState(false);
    const res = await apiRequest<PrescriptionDetail>(`/api/account/prescriptions/${rxId}`);
    setLoading(false);
    if (!res.ok) {
      if (res.status === 404) {
        setNotFoundState(true);
        return;
      }
      setApiError(res.message ?? 'Unable to load E-Prescription.');
      return;
    }
    if (res.data) setRx(res.data);
  }, [rxId]);

  useEffect(() => {
    void loadRx();
  }, [loadRx]);

  const handleOrderOnline = async () => {
    if (!rx) return;
    if (rx.hasObatKeras && !rx.kycVerified) {
      router.push(`/account/prescriptions/${rx.id}/kyc?next=online`);
      return;
    }
    setAddingToCart(true);
    setActionError(null);
    const res = await apiRequest<{ added: boolean; totalQuantity: number }>(
      `/api/prescriptions/${rx.id}/add-to-cart`,
      { method: 'POST' },
    );
    setAddingToCart(false);
    if (!res.ok || !res.data) {
      setActionError(res.message ?? 'Could not add prescribed items to cart.');
      return;
    }
    emitCartUpdated(res.data.totalQuantity);
    router.push('/cart');
  };

  const handlePickupClick = () => {
    if (!rx) return;
    if (rx.hasObatKeras && !rx.kycVerified) {
      router.push(`/account/prescriptions/${rx.id}/kyc?next=pickup`);
      return;
    }
    setPickupConfirmOpen(true);
  };

  const handleConfirmActivatePickup = async () => {
    if (!rx) return;
    setActivatingPickup(true);
    setActionError(null);
    const res = await apiRequest<{ id: string }>(`/api/prescriptions/${rx.id}/activate-pickup`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': crypto.randomUUID(),
      },
    });
    setActivatingPickup(false);
    setPickupConfirmOpen(false);
    if (!res.ok || !res.data) {
      setActionError(res.message ?? 'Could not activate offline pickup slip.');
      return;
    }
    router.push(`/account/prescriptions/${rx.id}/slip`);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-32" label="Loading E-Prescription header" />
        <LoadingSkeleton heightClass="h-44" label="Loading prescribed items" />
      </div>
    );
  }

  if (notFoundState || (!rx && !apiError)) {
    return (
      <EmptyState
        icon={<FileSignature className="h-5 w-5" aria-hidden="true" />}
        title="E-Prescription not found"
        description="This prescription does not exist or belongs to another account."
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

  if (apiError || !rx) {
    return (
      <ApiErrorBanner
        message={apiError ?? 'Error loading prescription.'}
        onRetry={() => void loadRx()}
      />
    );
  }

  const isConsumedOnline = rx.status === 'CONSUMED_ONLINE';
  const isPickupAssigned = rx.status === 'ACTIVE_PICKUP' || rx.status === 'REDEEMED_OFFLINE';
  const isTerminalNoFulfill = rx.status === 'EXPIRED_7D' || rx.status === 'VOIDED';
  const isKycBlocked = rx.status === 'KYC_BLOCKED';
  const needsKyc = rx.hasObatKeras && !rx.kycVerified;

  const canStartPathA =
    (rx.status === 'ISSUED_SIGNED' || isKycBlocked) &&
    rx.signatureVerified &&
    !isConsumedOnline &&
    !isPickupAssigned &&
    !isTerminalNoFulfill;
  const canStartPathB =
    (rx.status === 'ISSUED_SIGNED' || isKycBlocked) &&
    rx.signatureVerified &&
    !isConsumedOnline &&
    !isPickupAssigned &&
    !isTerminalNoFulfill;

  return (
    <div className="space-y-5">
      <Link
        href="/account/prescriptions"
        className="inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
      >
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Prescriptions</span>
      </Link>

      {/* Header & Doctor STR/SIP Snapshot */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-xl font-bold text-cf-ink tabular-nums">
                {rx.pickupRefId}
              </h2>
              <span
                data-testid="rx-status-badge"
                className="rounded-pill bg-cf-cyan px-3 py-0.5 text-xs font-semibold text-cf-navy"
              >
                {rx.status.replaceAll('_', ' ')}
              </span>
            </div>
            <p className="mt-1 text-xs text-cf-muted">
              Issued {rx.issuedAtWib} · Valid until {rx.expiresAtWib}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="rx-signature-badge"
              className={`inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-semibold ${
                rx.signatureVerified
                  ? 'bg-[#DCFCE7] text-[#14532D]'
                  : 'bg-[#FEE2E2] text-[#7F1D1D]'
              }`}
            >
              {rx.signatureVerified ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ed25519 Signature Verified</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Signature Invalid</span>
                </>
              )}
            </span>

            {mounted && nowMs > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-white px-3 py-1 font-mono text-xs text-cf-ink tabular-nums">
                <Clock className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                <span>{formatRxCountdown(rx.expiresAt, nowMs)}</span>
              </span>
            ) : null}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <a
            href={`/api/account/prescriptions/${rx.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="rx-detail-view-pdf"
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60 hover:no-underline"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>View PDF</span>
          </a>
          <a
            href={`/api/account/prescriptions/${rx.id}/pdf?download=1`}
            data-testid="rx-detail-download-pdf"
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download PDF</span>
          </a>
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-3 border-t border-cf-border pt-4 sm:grid-cols-2">
          <div className="rounded-md border border-cf-border bg-white p-3">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
              Issuing Specialist
            </dt>
            <dd className="mt-1 font-display text-sm font-bold text-cf-ink">
              {rx.doctor.fullName}
            </dd>
            <dd className="text-xs text-cf-muted">{rx.doctor.specialty}</dd>
          </div>
          <div className="rounded-md border border-cf-border bg-white p-3">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
              STR &amp; Clinic Fourteens SIP
            </dt>
            <dd className="mt-1 font-mono text-xs text-cf-ink tabular-nums">
              STR {rx.doctor.strNumber} ({rx.doctor.strValidityLabel})
            </dd>
            <dd className="mt-0.5 font-mono text-xs text-cf-muted tabular-nums">
              SIP {rx.doctor.sipNumber} · Valid until {rx.doctor.sipExpiryDate}
            </dd>
            {rx.doctor.signatureUrl ? (
              <dd className="mt-2">
                <img
                  src={rx.doctor.signatureUrl}
                  alt={`Signature stamp of ${rx.doctor.fullName}`}
                  className="h-10 max-w-[160px] rounded border border-cf-border bg-cf-surface object-contain p-1"
                />
              </dd>
            ) : null}
          </div>
        </dl>

        {rx.clinicalNotes ? (
          <p className="mt-4 rounded-md border border-cf-border bg-white px-3.5 py-2.5 text-xs text-cf-muted">
            <span className="font-semibold text-cf-ink">Doctor Notes:</span> {rx.clinicalNotes}
          </p>
        ) : null}

        {rx.voidReason ? (
          <p className="mt-3 rounded-md border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-2.5 text-xs font-medium text-[#7F1D1D]">
            Voided reason: {rx.voidReason}
          </p>
        ) : null}
      </section>

      {/* Prescribed Medicines */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h3 className="font-display text-base font-bold text-cf-ink">Prescribed Medicines</h3>
        <ul className="mt-3 divide-y divide-cf-border">
          {rx.items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <GolonganObatBadge classification={item.classification.code} compact />
                  <Link
                    href={`/pharmacy/${item.slug}`}
                    className="font-display text-sm font-semibold text-cf-ink hover:text-cf-navy hover:underline"
                  >
                    {item.name}
                  </Link>
                </div>
                <p className="mt-1 text-xs text-cf-muted">{item.dosageInstructions}</p>
                <p className="mt-0.5 font-mono text-[11px] text-cf-muted tabular-nums">
                  {item.bpomNie} · Locked qty: {item.prescribedQty} · {item.availableStock} in stock
                </p>
              </div>
              <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                {formatIdr(item.priceIdr)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Mutually Exclusive Path A vs Path B */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h3 className="font-display text-base font-bold text-cf-ink">
          Choose Fulfillment Path (Single-Use)
        </h3>
        <p className="mt-1 text-xs text-cf-muted">
          Order online OR pick up at the clinic counter — activating one path permanently disables
          the other.
        </p>

        {kycJustPassed && rx.kycVerified && rx.status === 'ISSUED_SIGNED' ? (
          <div
            role="status"
            data-testid="kyc-passed-banner"
            className="mt-4 flex items-center gap-2 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-xs font-semibold text-[#14532D]"
          >
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              KTP NIK and Face Confirmation verified. Choose Order Online or Offline Clinic Pickup
              below.
            </span>
          </div>
        ) : null}

        {isKycBlocked ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-2.5 text-xs font-medium text-[#7F1D1D]"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Identity verification did not match this account. Re-try KTP NIK re-entry and Face
              Confirmation before Path A or Path B can unlock.
            </span>
          </div>
        ) : needsKyc && rx.status === 'ISSUED_SIGNED' ? (
          <div
            role="note"
            className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Fresh 16-digit KTP NIK re-entry and live camera Face Confirmation are required before
              activating Path A (Online Cart) or Path B (Offline Clinic Pickup).
            </span>
          </div>
        ) : null}

        {isConsumedOnline ? (
          <div
            role="status"
            className="mt-4 rounded-md border border-cf-border bg-cf-cyan/60 px-3.5 py-2.5 text-xs font-medium text-cf-navy"
          >
            This E-Prescription has been consumed online (CONSUMED ONLINE). Offline Clinic Pickup
            is permanently disabled.
          </div>
        ) : null}

        {isPickupAssigned ? (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-cf-border bg-cf-cyan/60 px-3.5 py-2.5 text-xs font-medium text-cf-navy"
          >
            <span>
              Assigned to Offline Clinic Pickup ({rx.status.replaceAll('_', ' ')}). Online Cart
              ordering is permanently disabled.
            </span>
            <Link
              href={`/account/prescriptions/${rx.id}/slip`}
              data-testid="view-pickup-slip-link"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-1.5 font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              <span>View Pickup Slip</span>
            </Link>
          </div>
        ) : null}

        {isTerminalNoFulfill ? (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-cf-border-strong bg-slate-100 px-3.5 py-2.5 text-xs font-medium text-slate-700"
          >
            <span>
              This E-Prescription is closed ({rx.status.replaceAll('_', ' ')}). Reserved clinic
              stock has been released with zero monetary refund flow.
            </span>
            <Link
              href={`/account/prescriptions/${rx.id}/slip`}
              className="font-semibold text-cf-navy hover:underline"
            >
              View Status Record
            </Link>
          </div>
        ) : null}

        {actionError ? (
          <div className="mt-3">
            <ValidationErrorBanner message={actionError} />
          </div>
        ) : null}

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            data-testid="path-a-order-online"
            disabled={!canStartPathA || addingToCart}
            onClick={() => void handleOrderOnline()}
            className="inline-flex items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
          >
            {addingToCart ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ShoppingCart className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {needsKyc && canStartPathA ? 'Verify KYC & Order Online' : 'Order Online (Add to Cart)'}
            </span>
          </button>

          <button
            type="button"
            data-testid="path-b-pickup-slip"
            disabled={!canStartPathB || activatingPickup}
            onClick={handlePickupClick}
            className="inline-flex items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-white px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
          >
            {activatingPickup ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Store className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {needsKyc && canStartPathB
                ? 'Verify KYC for Clinic Pickup'
                : 'Pickup at Clinic Fourteens (Offline Slip)'}
            </span>
          </button>
        </div>
      </section>

      <CrudConfirmModal
        open={pickupConfirmOpen}
        mode="clinical"
        title="Activate Offline Clinic Pickup Slip"
        description="Confirming Path B reserves unexpired FEFO pharmacy stock for this prescription and generates a signed QR Pickup Slip valid until the 7-day expiry."
        cautionNotice="Activating Path B (Offline Clinic Pickup) permanently disables Path A (Order Online Cart) for this E-Prescription."
        confirmLabel="Activate Pickup Slip"
        loading={activatingPickup}
        onConfirm={handleConfirmActivatePickup}
        onCancel={() => setPickupConfirmOpen(false)}
      />
    </div>
  );
}
