'use client';

import {
  CONSULTATION_DISCOUNT_TYPES,
  CONSULTATION_DISCOUNT_TYPE_LABELS,
  formatIdr,
  type ConsultationDiscountType,
} from '@clinic-fourteens/shared';
import { MoreVertical, Percent, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../_components/AdminShell';
import { adminApi } from '../_components/admin-ops-api';

interface RuleValue {
  discountPercent: number;
  isActive: boolean;
  updatedAt: string | null;
}

interface SpecialtyDiscountRow {
  id: string;
  slug: string;
  name: string;
  discounts: Record<ConsultationDiscountType, RuleValue>;
}

interface FeeQuote {
  originalFeeIdr: string;
  discountPercent: number;
  finalFeeIdr: string;
  discountSource: string;
}

interface DoctorDiscountRow {
  id: string;
  fullName: string;
  status: string;
  specialty: { id: string; slug: string; name: string };
  overrides: Record<ConsultationDiscountType, RuleValue | null>;
  effectivePricing: {
    appointment: FeeQuote;
    obatKerasConsultation: FeeQuote;
    liveConsultation: FeeQuote;
  };
  hasDiscount: boolean;
}

interface DiscountsResponse {
  ruleSummary: string;
  kpis: {
    activeSpecialtyDiscounts: number;
    activeDoctorOverrides: number;
    doctorsWithDiscount: number;
    highestActivePercent: number;
  };
  specialties: SpecialtyDiscountRow[];
  doctors: DoctorDiscountRow[];
}

export default function AdminConsultationDiscountsPage() {
  const adminPrefix = useAdminPrefix();
  const actorRole = useAdminRole();
  const allowed = actorRole === 'ADMIN_MANAGER' || actorRole === 'DEVELOPER';

  const [data, setData] = useState<DiscountsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [tab, setTab] = useState<'specialty' | 'doctor'>('specialty');
  const [search, setSearch] = useState('');
  const [draftPercents, setDraftPercents] = useState<Record<string, string>>({});
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const [confirmState, setConfirmState] = useState<{
    kind: 'SAVE_SPEC' | 'DELETE_SPEC' | 'SAVE_DOC' | 'DELETE_DOC';
    targetId: string;
    targetName: string;
    consultationType: ConsultationDiscountType;
    percent?: number;
  } | null>(null);
  const [mutating, setMutating] = useState(false);

  const load = useCallback(async () => {
    if (!adminPrefix || !allowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await adminApi<DiscountsResponse>(adminPrefix, '/discounts');
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load consultation discounts.');
      return;
    }
    setData(res.data);

    const nextDrafts: Record<string, string> = {};
    for (const s of res.data.specialties) {
      for (const type of CONSULTATION_DISCOUNT_TYPES) {
        nextDrafts[`spec:${s.id}:${type}`] = String(s.discounts[type]?.discountPercent ?? 0);
      }
    }
    for (const d of res.data.doctors) {
      for (const type of CONSULTATION_DISCOUNT_TYPES) {
        nextDrafts[`doc:${d.id}:${type}`] = d.overrides[type]
          ? String(d.overrides[type]!.discountPercent)
          : '';
      }
    }
    setDraftPercents(nextDrafts);
  }, [adminPrefix, allowed]);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredDoctors = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = data?.doctors ?? [];
    if (!q) return list;
    return list.filter(
      (d) =>
        d.fullName.toLowerCase().includes(q) || d.specialty.name.toLowerCase().includes(q),
    );
  }, [data?.doctors, search]);

  const kpiItems: AdminKpiItem[] = [
    {
      id: 'spec-active',
      label: 'Specialty Defaults',
      value: String(data?.kpis.activeSpecialtyDiscounts ?? 0),
      trend: 'Active category rules',
      tooltip: 'Active non-zero default discounts applied across specialty categories.',
    },
    {
      id: 'doc-overrides',
      label: 'Doctor Overrides',
      value: String(data?.kpis.activeDoctorOverrides ?? 0),
      trend: 'Replaces default',
      tone: 'warning',
      tooltip: 'Per-doctor discount overrides that replace specialty defaults without stacking.',
    },
    {
      id: 'docs-discounted',
      label: 'Discounted Doctors',
      value: String(data?.kpis.doctorsWithDiscount ?? 0),
      trend: 'Across 3 services',
      tone: 'success',
      tooltip: 'Doctors with at least one active consultation discount across the 3 service types.',
    },
    {
      id: 'max-pct',
      label: 'Highest Active %',
      value: `${data?.kpis.highestActivePercent ?? 0}%`,
      trend: 'Max cap 90%',
      tooltip: 'Maximum single active percentage discount configured (capped strictly at 0–90%).',
    },
  ];

  const promptSave = (
    scope: 'spec' | 'doc',
    targetId: string,
    targetName: string,
    consultationType: ConsultationDiscountType,
  ) => {
    setValidationError(null);
    setNotice(null);
    const raw = (draftPercents[`${scope}:${targetId}:${consultationType}`] ?? '').trim();
    if (!/^[0-9]+$/.test(raw)) {
      setValidationError('Discount percent must be a whole number between 0 and 90.');
      return;
    }
    const pct = Number(raw);
    if (!Number.isInteger(pct) || pct < 0 || pct > 90) {
      setValidationError('Discount percent must be between 0 and 90.');
      return;
    }
    setConfirmState({
      kind: scope === 'spec' ? 'SAVE_SPEC' : 'SAVE_DOC',
      targetId,
      targetName,
      consultationType,
      percent: pct,
    });
  };

  const commitConfirm = async () => {
    if (!confirmState) return;
    setMutating(true);
    setValidationError(null);
    setNotice(null);

    let res;
    if (confirmState.kind === 'SAVE_SPEC') {
      res = await adminApi(adminPrefix, `/discounts/specialty/${confirmState.targetId}`, {
        method: 'PUT',
        body: JSON.stringify({
          consultationType: confirmState.consultationType,
          discountPercent: confirmState.percent ?? 0,
          isActive: (confirmState.percent ?? 0) > 0,
        }),
      });
    } else if (confirmState.kind === 'SAVE_DOC') {
      res = await adminApi(adminPrefix, `/discounts/doctor/${confirmState.targetId}`, {
        method: 'PUT',
        body: JSON.stringify({
          consultationType: confirmState.consultationType,
          discountPercent: confirmState.percent ?? 0,
          isActive: (confirmState.percent ?? 0) > 0,
        }),
      });
    } else if (confirmState.kind === 'DELETE_SPEC') {
      res = await adminApi(
        adminPrefix,
        `/discounts/specialty/${confirmState.targetId}/${confirmState.consultationType}`,
        { method: 'DELETE' },
      );
    } else {
      res = await adminApi(
        adminPrefix,
        `/discounts/doctor/${confirmState.targetId}/${confirmState.consultationType}`,
        { method: 'DELETE' },
      );
    }

    setMutating(false);
    setOpenMenuKey(null);
    setConfirmState(null);

    if (!res.ok) {
      setValidationError(res.message ?? 'Could not update consultation discount.');
      return;
    }
    setNotice('Consultation discount saved and recorded in audit logs.');
    await load();
  };

  if (!allowed) {
    return (
      <PermissionGuardState
        title="Admin Manager or Developer required"
        description="Consultation discount governance is restricted to Admin Manager and Developer roles."
      />
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-cf-ink">Consultation Discounts</h1>
          <p className="mt-1 text-sm text-cf-muted">
            Configure single non-stackable percentage discounts (0–90%) for Appointment, Obat Keras
            Consultation, and Live Consultation.
          </p>
        </div>
      </header>

      <div
        role="note"
        className="flex items-start gap-2.5 rounded-lg border border-[#F5C690] bg-cf-apricot/60 px-4 py-3 text-xs font-semibold text-cf-umber"
      >
        <Percent className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          One discount applies (no stacking): Per-Doctor override replaces Specialty default.
          Existing appointments and consultation sessions keep their snapshotted fee permanently
          (Paid Finality).
        </span>
      </div>

      <AdminKpiStrip items={kpiItems} />

      {notice ? (
        <p
          role="status"
          className="rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-4 py-2.5 text-xs font-semibold text-[#14532D]"
        >
          {notice}
        </p>
      ) : null}
      {validationError ? <ValidationErrorBanner message={validationError} /> : null}
      {error ? <ApiErrorBanner message={error} onRetry={() => void load()} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2" role="tablist" aria-label="Discount scope tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'specialty'}
            onClick={() => setTab('specialty')}
            className={`rounded-pill border px-4 py-1.5 text-xs font-semibold ${
              tab === 'specialty'
                ? 'border-cf-navy bg-cf-sky text-cf-navy'
                : 'border-cf-border-strong bg-white text-cf-muted hover:text-cf-navy'
            }`}
          >
            Specialty Defaults
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'doctor'}
            onClick={() => setTab('doctor')}
            className={`rounded-pill border px-4 py-1.5 text-xs font-semibold ${
              tab === 'doctor'
                ? 'border-cf-navy bg-cf-sky text-cf-navy'
                : 'border-cf-border-strong bg-white text-cf-muted hover:text-cf-navy'
            }`}
          >
            Per-Doctor Overrides
          </button>
        </div>

        {tab === 'doctor' ? (
          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cf-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter doctor or specialty..."
              className="w-full rounded-pill border border-cf-border-strong bg-white py-1.5 pl-9 pr-3 text-xs text-cf-ink"
            />
          </div>
        ) : null}
      </div>

      {loading ? (
        <LoadingSkeleton heightClass="h-64" label="Loading consultation discounts" />
      ) : tab === 'specialty' ? (
        <div className="overflow-x-auto rounded-lg border border-cf-border bg-cf-surface shadow-card">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-cf-border bg-cf-cyan/40 text-[11px] font-bold uppercase tracking-wide text-cf-navy">
              <tr>
                <th className="px-4 py-3">Specialty</th>
                {CONSULTATION_DISCOUNT_TYPES.map((type) => (
                  <th key={type} className="px-4 py-3">
                    {CONSULTATION_DISCOUNT_TYPE_LABELS[type]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-cf-border">
              {(data?.specialties ?? []).map((spec) => (
                <tr key={spec.id}>
                  <td className="px-4 py-3 font-display text-sm font-semibold text-cf-ink">
                    {spec.name}
                  </td>
                  {CONSULTATION_DISCOUNT_TYPES.map((type) => {
                    const key = `spec:${spec.id}:${type}`;
                    const current = spec.discounts[type];
                    return (
                      <td key={type} className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={2}
                            aria-label={`${spec.name} ${CONSULTATION_DISCOUNT_TYPE_LABELS[type]} discount percent`}
                            value={draftPercents[key] ?? '0'}
                            onChange={(e) =>
                              setDraftPercents((prev) => ({
                                ...prev,
                                [key]: e.target.value.replace(/[^0-9]/g, ''),
                              }))
                            }
                            className="w-16 rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
                          />
                          <span className="text-cf-muted">%</span>
                          <button
                            type="button"
                            onClick={() => promptSave('spec', spec.id, spec.name, type)}
                            className="rounded-pill bg-cf-sky px-3 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-sky-hover"
                          >
                            Save
                          </button>
                          {current && current.discountPercent > 0 ? (
                            <div className="relative">
                              <button
                                type="button"
                                aria-label={`More actions for ${spec.name} ${CONSULTATION_DISCOUNT_TYPE_LABELS[type]}`}
                                onClick={() => setOpenMenuKey(openMenuKey === key ? null : key)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-cf-border-strong bg-white text-cf-muted hover:text-cf-navy"
                              >
                                <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              {openMenuKey === key ? (
                                <div className="absolute right-0 z-20 mt-1 w-36 rounded-md border border-cf-border-strong bg-white p-1 shadow-modal">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({
                                        kind: 'DELETE_SPEC',
                                        targetId: spec.id,
                                        targetName: spec.name,
                                        consultationType: type,
                                      })
                                    }
                                    className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-[11px] font-semibold text-cf-danger hover:bg-[#FEE2E2]"
                                  >
                                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                                    Clear Discount
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-cf-border bg-cf-surface shadow-card">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="border-b border-cf-border bg-cf-cyan/40 text-[11px] font-bold uppercase tracking-wide text-cf-navy">
              <tr>
                <th className="px-4 py-3">Doctor</th>
                {CONSULTATION_DISCOUNT_TYPES.map((type) => (
                  <th key={type} className="px-4 py-3">
                    {CONSULTATION_DISCOUNT_TYPE_LABELS[type]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-cf-border">
              {filteredDoctors.map((doc) => (
                <tr key={doc.id}>
                  <td className="px-4 py-3">
                    <p className="font-display text-sm font-semibold text-cf-ink">{doc.fullName}</p>
                    <p className="text-[11px] text-cf-muted">{doc.specialty.name}</p>
                  </td>
                  {CONSULTATION_DISCOUNT_TYPES.map((type) => {
                    const key = `doc:${doc.id}:${type}`;
                    const override = doc.overrides[type];
                    const effective =
                      type === 'APPOINTMENT'
                        ? doc.effectivePricing.appointment
                        : type === 'OBAT_KERAS_CONSULTATION'
                          ? doc.effectivePricing.obatKerasConsultation
                          : doc.effectivePricing.liveConsultation;
                    return (
                      <td key={type} className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={2}
                            placeholder="Spec"
                            aria-label={`${doc.fullName} ${CONSULTATION_DISCOUNT_TYPE_LABELS[type]} override percent`}
                            value={draftPercents[key] ?? ''}
                            onChange={(e) =>
                              setDraftPercents((prev) => ({
                                ...prev,
                                [key]: e.target.value.replace(/[^0-9]/g, ''),
                              }))
                            }
                            className="w-16 rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
                          />
                          <span className="text-cf-muted">%</span>
                          <button
                            type="button"
                            onClick={() => promptSave('doc', doc.id, doc.fullName, type)}
                            className="rounded-pill bg-cf-sky px-3 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-sky-hover"
                          >
                            Save
                          </button>
                          {override ? (
                            <div className="relative">
                              <button
                                type="button"
                                aria-label={`More actions for ${doc.fullName} ${CONSULTATION_DISCOUNT_TYPE_LABELS[type]}`}
                                onClick={() => setOpenMenuKey(openMenuKey === key ? null : key)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-cf-border-strong bg-white text-cf-muted hover:text-cf-navy"
                              >
                                <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              {openMenuKey === key ? (
                                <div className="absolute right-0 z-20 mt-1 w-40 rounded-md border border-cf-border-strong bg-white p-1 shadow-modal">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({
                                        kind: 'DELETE_DOC',
                                        targetId: doc.id,
                                        targetName: doc.fullName,
                                        consultationType: type,
                                      })
                                    }
                                    className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-[11px] font-semibold text-cf-danger hover:bg-[#FEE2E2]"
                                  >
                                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                                    Remove Override
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <p className="mt-1 font-mono text-[10px] text-cf-muted tabular-nums">
                          Eff: {formatIdr(effective.finalFeeIdr)} ({effective.discountPercent}%{' '}
                          {effective.discountSource === 'DOCTOR_OVERRIDE'
                            ? 'override'
                            : effective.discountSource === 'SPECIALTY_DEFAULT'
                              ? 'specialty'
                              : 'base'}
                          )
                        </p>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CrudConfirmModal
        open={Boolean(confirmState)}
        mode={
          confirmState?.kind === 'DELETE_SPEC' || confirmState?.kind === 'DELETE_DOC'
            ? 'destructive'
            : 'routine'
        }
        title={
          confirmState?.kind === 'DELETE_SPEC' || confirmState?.kind === 'DELETE_DOC'
            ? 'Confirm Discount Removal'
            : 'Confirm Consultation Discount Update'
        }
        description={
          confirmState
            ? confirmState.kind === 'DELETE_SPEC' || confirmState.kind === 'DELETE_DOC'
              ? `Remove the ${CONSULTATION_DISCOUNT_TYPE_LABELS[confirmState.consultationType]} discount for ${confirmState.targetName}? Existing paid or pending snapshots stay immutable.`
              : `Set ${CONSULTATION_DISCOUNT_TYPE_LABELS[confirmState.consultationType]} discount to ${confirmState.percent ?? 0}% for ${confirmState.targetName}? Non-stackable: per-doctor override replaces specialty default.`
            : ''
        }
        requireTypedPhrase={
          confirmState?.kind === 'DELETE_SPEC' || confirmState?.kind === 'DELETE_DOC'
            ? 'DELETE'
            : 'CONFIRM'
        }
        confirmLabel={
          confirmState?.kind === 'DELETE_SPEC' || confirmState?.kind === 'DELETE_DOC'
            ? 'Remove Discount'
            : 'Save Discount'
        }
        loading={mutating}
        onConfirm={() => void commitConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
