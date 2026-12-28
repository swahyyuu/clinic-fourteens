'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  FileSignature,
  Loader2,
  Plus,
  ShieldCheck,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';
import type { PharmacyCatalogItem, PharmacyCatalogResponse } from '@/lib/pharmacy-api';
import type {
  DoctorIssuedPrescriptionItem,
  DoctorStampInfo,
  EligibleConsultationItem,
} from '@/lib/prescriptions-api';

interface DraftLine {
  key: string;
  productId: string;
  prescribedQty: number;
  dosageInstructions: string;
}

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

function createEmptyLine(): DraftLine {
  return {
    key: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    productId: '',
    prescribedQty: 1,
    dosageInstructions: '',
  };
}

export function DoctorRxIssuanceClient({
  initialConsultationId,
}: {
  initialConsultationId: string;
}) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [doctorInfo, setDoctorInfo] = useState<DoctorStampInfo | null>(null);
  const [consultations, setConsultations] = useState<EligibleConsultationItem[]>([]);
  const [catalog, setCatalog] = useState<PharmacyCatalogItem[]>([]);
  const [issuedList, setIssuedList] = useState<DoctorIssuedPrescriptionItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [lowStockNotice, setLowStockNotice] = useState<string[]>([]);

  // Issue form state
  const [selectedConsultationId, setSelectedConsultationId] = useState(initialConsultationId);
  const [lines, setLines] = useState<DraftLine[]>([createEmptyLine()]);
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmIssueOpen, setConfirmIssueOpen] = useState(false);
  const [issuing, setIssuing] = useState(false);

  // Void state (inline reason entry inside row -> opens focus-trapped CrudConfirmModal)
  const [voidTarget, setVoidTarget] = useState<DoctorIssuedPrescriptionItem | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voidModalOpen, setVoidModalOpen] = useState(false);
  const [voidBusy, setVoidBusy] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const [eligRes, rxRes, catRes] = await Promise.all([
      apiRequest<{ doctor: DoctorStampInfo; items: EligibleConsultationItem[] }>(
        '/api/doctor/prescriptions/eligible-consultations',
      ),
      apiRequest<{ items: DoctorIssuedPrescriptionItem[] }>('/api/doctor/prescriptions'),
      apiRequest<PharmacyCatalogResponse>('/api/public/pharmacy?pageSize=24'),
    ]);
    setLoading(false);

    if (!eligRes.ok || !rxRes.ok) {
      setApiError(
        eligRes.message ?? rxRes.message ?? 'Unable to load Doctor Workspace E-Prescriptions.',
      );
      return;
    }

    setDoctorInfo(eligRes.data?.doctor ?? null);
    const nextConsults = eligRes.data?.items ?? [];
    setConsultations(nextConsults);
    setIssuedList(rxRes.data?.items ?? []);
    setCatalog(catRes.data?.items ?? []);

    if (initialConsultationId && nextConsults.some((c) => c.id === initialConsultationId)) {
      setSelectedConsultationId(initialConsultationId);
    } else if (!selectedConsultationId && nextConsults.length > 0) {
      setSelectedConsultationId(nextConsults[0]!.id);
    }
  }, [initialConsultationId, selectedConsultationId]);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then((current) => {
      if (!active) return;
      setUser(current);
      setAuthChecked(true);
      if (current?.role === 'DOCTOR') {
        void loadWorkspace();
      } else {
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [loadWorkspace]);

  const productById = new Map(catalog.map((item) => [item.id, item]));

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const addLine = () => {
    if (lines.length >= 10) return;
    setLines((prev) => [...prev, createEmptyLine()]);
  };

  const removeLine = (key: string) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const validateBeforeConfirm = (): boolean => {
    setFormError(null);
    setSuccessBanner(null);

    if (!selectedConsultationId) {
      setFormError('Select one of your owned consultations before issuing a prescription.');
      return false;
    }
    const seen = new Set<string>();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!line.productId) {
        setFormError(`Item #${i + 1}: Choose a medicine from the catalog.`);
        return false;
      }
      if (seen.has(line.productId)) {
        setFormError(`Item #${i + 1}: Duplicate medicine selected. Combine quantities into one line.`);
        return false;
      }
      seen.add(line.productId);
      if (!Number.isInteger(line.prescribedQty) || line.prescribedQty < 1 || line.prescribedQty > 100) {
        setFormError(`Item #${i + 1}: Quantity must be an integer between 1 and 100.`);
        return false;
      }
      const trimmedDosage = line.dosageInstructions.trim();
      if (trimmedDosage.length < 5 || trimmedDosage.length > 300) {
        setFormError(`Item #${i + 1}: Dosage instructions must be 5 to 300 characters.`);
        return false;
      }
    }
    if (clinicalNotes.trim().length > 500) {
      setFormError('Clinical notes must be at most 500 characters.');
      return false;
    }
    return true;
  };

  const handleConfirmIssue = async () => {
    setIssuing(true);
    setFormError(null);
    const res = await apiRequest<{
      id: string;
      pickupRefId: string;
      lowStockWarnings?: Array<{ message: string }>;
    }>('/api/doctor/prescriptions', {
      method: 'POST',
      headers: {
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        consultationSessionId: selectedConsultationId,
        items: lines.map((l) => ({
          productId: l.productId,
          prescribedQty: l.prescribedQty,
          dosageInstructions: l.dosageInstructions.trim(),
        })),
        clinicalNotes: clinicalNotes.trim() || undefined,
      }),
    });
    setIssuing(false);
    setConfirmIssueOpen(false);

    if (!res.ok || !res.data) {
      setFormError(res.message ?? 'Could not issue signed E-Prescription.');
      return;
    }

    setSuccessBanner(
      `Issued Ed25519-signed E-Prescription ${res.data.pickupRefId} (valid for 7 calendar days). The patient has been notified.`,
    );
    setLowStockNotice((res.data.lowStockWarnings ?? []).map((w) => w.message));
    setLines([createEmptyLine()]);
    setClinicalNotes('');
    await loadWorkspace();
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget) return;
    setVoidError(null);
    const trimmed = voidReason.trim();
    if (trimmed.length < 10 || trimmed.length > 300) {
      setVoidError('Enter a void reason between 10 and 300 characters.');
      return;
    }
    setVoidBusy(true);
    const res = await apiRequest<{ status: string; releasedUnits: number }>(
      `/api/doctor/prescriptions/${voidTarget.id}/void`,
      {
        method: 'POST',
        body: JSON.stringify({ voidReason: trimmed }),
      },
    );
    setVoidBusy(false);
    if (!res.ok) {
      setVoidError(res.message ?? 'Could not void this E-Prescription.');
      return;
    }
    setVoidTarget(null);
    setVoidModalOpen(false);
    setVoidReason('');
    setSuccessBanner(
      `E-Prescription ${voidTarget.pickupRefId} voided.${
        res.data && res.data.releasedUnits > 0
          ? ` Restored ${res.data.releasedUnits} reserved unit(s) to pharmacy stock.`
          : ''
      }`,
    );
    await loadWorkspace();
  };

  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,#D4F6FF_0%,#FBFBFB_360px,#FBFBFB_100%)] text-cf-ink">
      {/* Focused Doctor Workspace Header (ready to plug into Wave 1.7 shell) */}
      <header className="sticky top-0 z-30 border-b border-cf-border bg-[rgba(251,251,251,0.92)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" href="/pharmacy" />
            <span className="hidden h-5 w-px bg-cf-border-strong sm:inline-block" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-3 py-1 text-xs font-semibold text-cf-umber">
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Doctor Workspace · E-Prescriptions</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {user?.doctorBadge ? (
              <span className="rounded-pill bg-cf-cyan px-2.5 py-1 text-[11px] font-semibold text-cf-navy">
                Doctor
              </span>
            ) : null}
            <Link
              href="/pharmacy"
              className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Switch to Storefront</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {!authChecked ? (
          <div className="space-y-4">
            <LoadingSkeleton heightClass="h-24" label="Checking doctor authorization" />
            <LoadingSkeleton heightClass="h-64" label="Loading prescription workspace" />
          </div>
        ) : !user || user.role !== 'DOCTOR' ? (
          <PermissionGuardState
            title="Doctor access required"
            description="Outside-chat E-Prescription issuance is restricted strictly to licensed Clinic Fourteens specialists."
            action={
              <Link
                href={user ? '/pharmacy' : '/login?next=/doctor/workspace/prescriptions'}
                className="rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                {user ? 'Return to Storefront' : 'Sign In as Doctor'}
              </Link>
            }
          />
        ) : apiError ? (
          <ApiErrorBanner message={apiError} onRetry={() => void loadWorkspace()} />
        ) : loading ? (
          <div className="space-y-4">
            <LoadingSkeleton heightClass="h-28" label="Loading doctor credentials" />
            <LoadingSkeleton heightClass="h-80" label="Loading issuance form" />
            <LoadingSkeleton heightClass="h-48" label="Loading issued prescriptions" />
          </div>
        ) : (
          <>
            <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-cf-ink">
                    Outside-Chat E-Prescription Issuance
                  </h1>
                  <p className="mt-1 text-sm text-cf-muted">
                    Issue cryptographically signed (Ed25519) multi-item E-Prescriptions linked to
                    your assigned consultations. Prescriptions remain valid for 7 calendar days.
                  </p>
                </div>
                {doctorInfo ? (
                  <div className="rounded-md border border-cf-border bg-white p-3 text-xs">
                    <p className="font-display font-bold text-cf-ink">{doctorInfo.fullName}</p>
                    <p className="text-cf-muted">{doctorInfo.specialty}</p>
                    <p className="mt-1 font-mono text-[11px] text-cf-ink tabular-nums">
                      STR {doctorInfo.strNumber} ({doctorInfo.strValidityLabel})
                    </p>
                    <p className="font-mono text-[11px] text-cf-muted tabular-nums">
                      SIP {doctorInfo.sipNumber} · Exp {doctorInfo.sipExpiryDate}
                    </p>
                    <p className="mt-1 inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {doctorInfo.hasSignatureStamp
                          ? 'Signature Stamp Attached'
                          : 'Typed STR/SIP Credential Stamp'}
                      </span>
                    </p>
                  </div>
                ) : null}
              </div>
            </section>

            {successBanner ? (
              <div
                role="status"
                data-testid="doctor-rx-success-banner"
                className="flex items-start gap-2 rounded-lg border border-[#86EFAC] bg-[#DCFCE7] px-4 py-3 text-sm font-medium text-[#14532D]"
              >
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{successBanner}</span>
              </div>
            ) : null}

            {lowStockNotice.length > 0 ? (
              <div
                role="note"
                className="space-y-1 rounded-lg border border-[#F5C690] bg-cf-apricot px-4 py-3 text-xs text-cf-umber"
              >
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Live Stock Warning</span>
                </p>
                {lowStockNotice.map((msg) => (
                  <p key={msg}>{msg}</p>
                ))}
              </div>
            ) : null}

            {/* Issue Form */}
            <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
              <h2 className="font-display text-lg font-bold text-cf-ink">
                Issue Signed E-Prescription
              </h2>

              {consultations.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    icon={<FileSignature className="h-5 w-5" aria-hidden="true" />}
                    title="No eligible consultations yet"
                    description="Consultations assigned to you (active, wrap-up, or closed) will appear here for outside-chat E-Prescription issuance."
                    action={
                      <Link
                        href="/account/chats"
                        className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy"
                      >
                        View Assigned Chats
                      </Link>
                    }
                  />
                </div>
              ) : (
                <form
                  className="mt-4 space-y-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (validateBeforeConfirm()) setConfirmIssueOpen(true);
                  }}
                >
                  <div>
                    <label
                      htmlFor="rx-consultation-select"
                      className="block text-xs font-semibold text-cf-ink"
                    >
                      Linked Consultation (Outside Chat)
                    </label>
                    <select
                      id="rx-consultation-select"
                      value={selectedConsultationId}
                      onChange={(e) => setSelectedConsultationId(e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    >
                      {consultations.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.sessionRef} — {c.patientName} ({c.status.replaceAll('_', ' ')}) ·{' '}
                          {c.createdAtWib}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cf-ink">
                        Prescribed Items ({lines.length}/10 — Obat Keras &amp; optional OTC)
                      </span>
                      <button
                        type="button"
                        disabled={lines.length >= 10}
                        onClick={addLine}
                        className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Medicine</span>
                      </button>
                    </div>

                    {lines.map((line, index) => {
                      const prod = line.productId ? productById.get(line.productId) : undefined;
                      const stockLow = prod && prod.availableStock < line.prescribedQty;
                      return (
                        <div
                          key={line.key}
                          className="grid grid-cols-1 gap-3 rounded-md border border-cf-border bg-white p-3.5 lg:grid-cols-[1.6fr_110px_1.6fr_auto]"
                        >
                          <div>
                            <label
                              htmlFor={`rx-product-${index}`}
                              className="block text-[11px] font-semibold text-cf-muted"
                            >
                              Medicine #{index + 1}
                            </label>
                            <select
                              id={`rx-product-${index}`}
                              value={line.productId}
                              onChange={(e) => updateLine(line.key, { productId: e.target.value })}
                              className="mt-1 w-full rounded-md border border-cf-border-strong bg-cf-surface px-2.5 py-2 text-xs text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                            >
                              <option value="">Select medicine...</option>
                              {catalog.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.classification.label}) · {p.availableStock} in stock
                                </option>
                              ))}
                            </select>
                            {prod ? (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-cf-muted">
                                <GolonganObatBadge classification={prod.classification.code} compact />
                                <span className="font-mono tabular-nums">
                                  {formatIdr(prod.priceIdr)} · Stock {prod.availableStock}
                                </span>
                                {stockLow ? (
                                  <span className="font-semibold text-cf-umber">
                                    Low stock warning
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </div>

                          <div>
                            <label
                              htmlFor={`rx-qty-${index}`}
                              className="block text-[11px] font-semibold text-cf-muted"
                            >
                              Quantity
                            </label>
                            <input
                              id={`rx-qty-${index}`}
                              type="number"
                              min={1}
                              max={100}
                              value={line.prescribedQty}
                              onChange={(e) =>
                                updateLine(line.key, {
                                  prescribedQty: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="mt-1 w-full rounded-md border border-cf-border-strong bg-cf-surface px-2.5 py-2 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`rx-dosage-${index}`}
                              className="block text-[11px] font-semibold text-cf-muted"
                            >
                              Dosage Instructions (5–300 chars)
                            </label>
                            <input
                              id={`rx-dosage-${index}`}
                              type="text"
                              maxLength={300}
                              value={line.dosageInstructions}
                              onChange={(e) =>
                                updateLine(line.key, { dosageInstructions: e.target.value })
                              }
                              placeholder="Take 1 capsule 3x daily after meals"
                              className="mt-1 w-full rounded-md border border-cf-border-strong bg-cf-surface px-2.5 py-2 text-xs text-cf-ink placeholder:text-cf-muted/70 focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                            />
                          </div>

                          <div className="flex items-end">
                            <button
                              type="button"
                              disabled={lines.length <= 1}
                              onClick={() => removeLine(line.key)}
                              aria-label={`Remove item ${index + 1}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-cf-border text-cf-muted hover:border-cf-danger/40 hover:text-cf-danger disabled:opacity-40"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div>
                    <label
                      htmlFor="rx-clinical-notes"
                      className="block text-xs font-semibold text-cf-ink"
                    >
                      Clinical Notes (Optional, max 500 chars)
                    </label>
                    <textarea
                      id="rx-clinical-notes"
                      rows={3}
                      maxLength={500}
                      value={clinicalNotes}
                      onChange={(e) => setClinicalNotes(e.target.value)}
                      placeholder="Complete the full course and hydrate well."
                      className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink placeholder:text-cf-muted/70 focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />
                  </div>

                  {formError ? <ValidationErrorBanner message={formError} /> : null}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      data-testid="doctor-issue-rx-submit"
                      disabled={issuing}
                      className="inline-flex items-center gap-2 rounded-pill bg-cf-sky px-6 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                    >
                      {issuing ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <FileSignature className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>Sign &amp; Issue E-Prescription</span>
                    </button>
                  </div>
                </form>
              )}
            </section>

            {/* Issued Prescriptions List */}
            <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
              <h2 className="font-display text-lg font-bold text-cf-ink">
                Your Issued E-Prescriptions
              </h2>

              {issuedList.length === 0 ? (
                <p className="mt-3 text-sm text-cf-muted">
                  You have not issued any E-Prescriptions yet.
                </p>
              ) : (
                <ul className="mt-4 space-y-3" aria-label="Issued E-Prescriptions">
                  {issuedList.map((rx) => (
                    <li
                      key={rx.id}
                      data-testid={`doctor-rx-row-${rx.pickupRefId}`}
                      className="rounded-lg border border-cf-border bg-white p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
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
                          </div>
                          <p className="text-xs text-cf-muted">
                            Patient: <span className="font-semibold text-cf-ink">{rx.patientName}</span> ·
                            Issued {rx.issuedAtWib} · Expires {rx.expiresAtWib}
                          </p>
                          <p className="text-xs text-cf-muted">
                            {rx.items.map((i) => `${i.prescribedQty}x ${i.name}`).join(', ')}
                          </p>
                          {rx.voidReason ? (
                            <p className="text-xs font-medium text-[#7F1D1D]">
                              Void reason: {rx.voidReason}
                            </p>
                          ) : null}
                        </div>

                        {rx.canVoid && voidTarget?.id !== rx.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget(rx);
                              setVoidReason('');
                              setVoidError(null);
                              setVoidModalOpen(false);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-danger/40 bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]"
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Void Prescription</span>
                          </button>
                        ) : null}
                      </div>

                      {voidTarget?.id === rx.id ? (
                        <div className="mt-3 rounded-md border border-[#FECACA] bg-[#FEE2E2]/40 p-3.5">
                          <label
                            htmlFor={`void-reason-${rx.id}`}
                            className="block text-xs font-semibold text-[#7F1D1D]"
                          >
                            Mandatory Void Reason (10–300 chars)
                          </label>
                          <textarea
                            id={`void-reason-${rx.id}`}
                            rows={2}
                            maxLength={300}
                            value={voidReason}
                            onChange={(e) => {
                              setVoidReason(e.target.value);
                              setVoidError(null);
                            }}
                            placeholder="Explain why this prescription or slip is being voided..."
                            className="mt-1.5 w-full rounded-md border border-[#FECACA] bg-white px-3 py-2 text-xs text-cf-ink focus:border-cf-danger focus:outline-none focus:ring-2 focus:ring-[#FCA5A5]"
                          />
                          {voidError ? (
                            <p className="mt-1 text-xs font-medium text-[#7F1D1D]">{voidError}</p>
                          ) : null}
                          <div className="mt-2.5 flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setVoidTarget(null);
                                setVoidReason('');
                                setVoidError(null);
                                setVoidModalOpen(false);
                              }}
                              className="rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-medium text-cf-ink"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const trimmed = voidReason.trim();
                                if (trimmed.length < 10 || trimmed.length > 300) {
                                  setVoidError('Enter a void reason between 10 and 300 characters.');
                                  return;
                                }
                                setVoidModalOpen(true);
                              }}
                              className="rounded-pill bg-cf-danger px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B91C1C]"
                            >
                              Continue to Void
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>

      <CrudConfirmModal
        open={confirmIssueOpen}
        mode="clinical"
        title="Sign & Issue E-Prescription"
        description="Confirm issuing this Ed25519-signed E-Prescription outside chat. Once signed, items and quantities are immutable for 7 calendar days."
        impactSummary={lines.map((l) => {
          const p = productById.get(l.productId);
          return `${l.prescribedQty}x ${p?.name ?? 'Medicine'} — ${l.dosageInstructions.trim()}`;
        })}
        confirmLabel="Sign & Issue"
        loading={issuing}
        onConfirm={handleConfirmIssue}
        onCancel={() => setConfirmIssueOpen(false)}
      />

      <CrudConfirmModal
        open={voidModalOpen && Boolean(voidTarget)}
        mode="destructive"
        title={`Void ${voidTarget?.pickupRefId ?? 'Prescription'}`}
        description="Voiding permanently cancels this prescription or active clinic pickup slip and restores any reserved FEFO stock with zero monetary refund."
        impactSummary={[`Reason: ${voidReason.trim()}`]}
        confirmLabel="Confirm Void"
        loading={voidBusy}
        onConfirm={handleConfirmVoid}
        onCancel={() => setVoidModalOpen(false)}
      />
    </div>
  );
}
