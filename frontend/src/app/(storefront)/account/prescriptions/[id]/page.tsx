'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  ChevronLeft,
  Clock,
  FileSignature,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Store,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import { emitCartUpdated, type PrescriptionDetail } from '@/lib/pharmacy-api';

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diffMs = new Date(expiresAtIso).getTime() - nowMs;
  if (diffMs <= 0) return 'Expired';
  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  return `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m remaining`;
}

export default function PrescriptionDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const rxId = params?.id ?? '';

  const [rx, setRx] = useState<PrescriptionDetail | null>(null);
  const [notFoundState, setNotFoundState] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [addingToCart, setAddingToCart] = useState(false);
  const [pickupNotice, setPickupNotice] = useState(false);

  // Hydration-safe countdown guard (prevents React #418 mismatch)
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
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

  const handleAddToCart = async () => {
    if (!rx) return;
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
    return <ApiErrorBanner message={apiError ?? 'Error loading prescription.'} onRetry={() => void loadRx()} />;
  }

  const isConsumedOnline = rx.status === 'CONSUMED_ONLINE';
  const isConsumedOffline = rx.status === 'ACTIVE_PICKUP' || rx.status === 'REDEEMED_OFFLINE';
  const pathADisabled = !rx.canOrderOnline || addingToCart;
  const pathBDisabled = !rx.canActivatePickup || isConsumedOnline;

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
                <span>{formatCountdown(rx.expiresAt, nowMs)}</span>
              </span>
            ) : null}
          </div>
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
          </div>
        </dl>

        {rx.clinicalNotes ? (
          <p className="mt-4 rounded-md border border-cf-border bg-white px-3.5 py-2.5 text-xs text-cf-muted">
            <span className="font-semibold text-cf-ink">Doctor Notes:</span> {rx.clinicalNotes}
          </p>
        ) : null}
      </section>

      {/* Prescribed Medicines */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h3 className="font-display text-base font-bold text-cf-ink">Prescribed Medicines</h3>
        <ul className="mt-3 divide-y divide-cf-border">
          {rx.items.map((item) => (
            <li key={item.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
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

        {rx.kycRequired && rx.status === 'ISSUED_SIGNED' ? (
          <div
            role="note"
            className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              KTP NIK re-entry and Face Confirmation are required before ordering Obat Keras online.
              Full self-service verification launches in the upcoming clinical verification wave.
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

        {isConsumedOffline ? (
          <div
            role="status"
            className="mt-4 rounded-md border border-cf-border bg-cf-cyan/60 px-3.5 py-2.5 text-xs font-medium text-cf-navy"
          >
            This E-Prescription is assigned to Offline Clinic Pickup. Online Cart ordering is
            permanently disabled.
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
            disabled={pathADisabled}
            onClick={() => void handleAddToCart()}
            className="inline-flex items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
          >
            {addingToCart ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ShoppingCart className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Order Online (Add to Cart)</span>
          </button>

          <button
            type="button"
            data-testid="path-b-pickup-slip"
            disabled={pathBDisabled}
            onClick={() => setPickupNotice(true)}
            className="inline-flex items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-white px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
          >
            <Store className="h-4 w-4" aria-hidden="true" />
            <span>Pickup at Clinic Fourteens (Offline Slip)</span>
          </button>
        </div>

        {pickupNotice && !isConsumedOnline ? (
          <div
            role="status"
            className="mt-3 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs text-cf-umber"
          >
            Offline QR pickup slip activation with KTP + Face Confirmation is scheduled for the
            clinical KYC release wave.
          </div>
        ) : null}
      </section>
    </div>
  );
}
