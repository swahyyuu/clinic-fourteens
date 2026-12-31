'use client';

import { ChevronRight, Download, Eye, FileSignature, QrCode, ShieldAlert, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { PrescriptionDetail } from '@/lib/pharmacy-api';

const RX_STATUS_BADGE: Record<string, string> = {
  ISSUED_SIGNED: 'bg-[#DCFCE7] text-[#14532D]',
  PENDING_KYC: 'bg-cf-apricot text-cf-umber',
  KYC_BLOCKED: 'bg-[#FEE2E2] text-[#7F1D1D]',
  PENDING_PAYMENT: 'bg-cf-apricot text-cf-umber',
  CONSUMED_ONLINE: 'bg-cf-sky text-cf-navy',
  ACTIVE_PICKUP: 'bg-[#DBEAFE] text-[#1E3A8A]',
  REDEEMED_OFFLINE: 'bg-cf-sky text-cf-navy',
  EXPIRED_7D: 'bg-slate-200 text-slate-700',
  VOIDED: 'bg-[#FEE2E2] text-[#7F1D1D]',
};

export default function PrescriptionsWalletPage() {
  const [items, setItems] = useState<PrescriptionDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const loadPrescriptions = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const res = await apiRequest<{ items: PrescriptionDetail[] }>('/api/account/prescriptions');
    setLoading(false);
    if (!res.ok || !res.data) {
      setApiError(res.message ?? 'Unable to load your E-Prescriptions.');
      return;
    }
    setItems(res.data.items);
  }, []);

  useEffect(() => {
    void loadPrescriptions();
  }, [loadPrescriptions]);

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <h2 className="font-display text-lg font-bold text-cf-ink">E-Prescription Wallet</h2>
        <p className="mt-1 text-sm text-cf-muted">
          Doctor-signed Ed25519 prescriptions issued after specialist consultations. Complete KTP
          NIK and Face Confirmation to fulfill once online (Path A) or via Clinic Pickup Slip
          (Path B).
        </p>
      </div>

      {apiError ? (
        <ApiErrorBanner message={apiError} onRetry={() => void loadPrescriptions()} />
      ) : loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading prescription" />
          <LoadingSkeleton heightClass="h-28" label="Loading prescription" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<FileSignature className="h-5 w-5" aria-hidden="true" />}
          title="No E-Prescriptions yet"
          description="Signed E-Prescriptions issued by Clinic Fourteens specialists will appear here for 7 days."
          action={
            <Link
              href="/doctors"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Browse Specialists
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3" aria-label="Your E-Prescriptions">
          {items.map((rx) => (
            <li
              key={rx.id}
              className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card transition-colors duration-micro hover:border-cf-border-strong"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <Link href={`/account/prescriptions/${rx.id}`} className="flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                      {rx.pickupRefId}
                    </span>
                    <span
                      className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                        RX_STATUS_BADGE[rx.status] ?? 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {rx.status.replaceAll('_', ' ')}
                    </span>
                    {rx.signatureVerified ? (
                      <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        <span>Ed25519 Verified</span>
                      </span>
                    ) : null}
                    {rx.kycRequired &&
                    (rx.status === 'ISSUED_SIGNED' || rx.status === 'KYC_BLOCKED') ? (
                      <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2 py-0.5 text-[10px] font-semibold text-cf-umber">
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        <span>KYC Required</span>
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs font-medium text-cf-ink">
                    {rx.doctor.fullName} · {rx.doctor.specialty}
                  </p>
                  <p className="text-xs text-cf-muted">
                    {rx.items.length} prescribed item(s) · Valid until {rx.expiresAtWib}
                  </p>
                </Link>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/account/prescriptions/${rx.id}/pdf`}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`rx-view-pdf-${rx.id}`}
                    className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60 hover:no-underline"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>View PDF</span>
                  </a>
                  <a
                    href={`/api/account/prescriptions/${rx.id}/pdf?download=1`}
                    data-testid={`rx-download-pdf-${rx.id}`}
                    className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download PDF</span>
                  </a>
                  {rx.status === 'ACTIVE_PICKUP' || rx.status === 'REDEEMED_OFFLINE' ? (
                    <Link
                      href={`/account/prescriptions/${rx.id}/slip`}
                      className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-3.5 py-1.5 text-xs font-semibold text-cf-umber no-underline hover:bg-cf-apricot-hover hover:no-underline"
                    >
                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>View Pickup Slip</span>
                    </Link>
                  ) : null}
                  <Link
                    href={`/account/prescriptions/${rx.id}`}
                    aria-label={`Open E-Prescription ${rx.pickupRefId}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-cf-muted no-underline hover:bg-cf-cyan hover:text-cf-navy hover:no-underline"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
