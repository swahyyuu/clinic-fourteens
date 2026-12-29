'use client';

import { Database, Lock, Plus, Trash2, X } from 'lucide-react';
import { notFound, useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../../_components/AdminShell';
import {
  adminApi,
  type AdminMasterDataResponse,
  type MasterDataRecord,
  type MasterDataType,
} from '../../_components/admin-catalog-api';

const VALID_TYPES: Record<MasterDataType, { title: string; subtitle: string; linkedLabel: string }> = {
  categories: {
    title: 'Medicine Categories / Diseases',
    subtitle: 'Manage pharmacy disease and category taxonomy.',
    linkedLabel: 'Linked Products',
  },
  'drug-classifications': {
    title: 'Drug Classifications (Golongan Obat)',
    subtitle: 'Core regulatory classifications are system-locked.',
    linkedLabel: 'Linked Products',
  },
  'dosage-forms': {
    title: 'Dosage Forms',
    subtitle: 'BPOM 2-digit dosage form codes (tablet, capsule, syrup, topical).',
    linkedLabel: 'Linked Products',
  },
  manufacturers: {
    title: 'Manufacturers',
    subtitle: 'Pharmaceutical manufacturers with default CPOB reference notes.',
    linkedLabel: 'Linked Products',
  },
  specializations: {
    title: 'Doctor Specializations',
    subtitle: 'Clinical specialties linked to doctors and Obat Keras routing.',
    linkedLabel: 'Linked Doctors / SKUs',
  },
};

export default function AdminMasterDataPage() {
  const params = useParams<{ type?: string }>();
  const rawType = params?.type ?? '';
  if (!(rawType in VALID_TYPES)) {
    notFound();
  }
  const mdType = rawType as MasterDataType;
  const meta = VALID_TYPES[mdType];

  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const isManagerOrDev = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';
  const canCreate = isManagerOrDev && mdType !== 'drug-classifications';

  const [data, setData] = useState<AdminMasterDataResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MasterDataRecord | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [bpomCode, setBpomCode] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('Indonesia');
  const [defaultCpobNotes, setDefaultCpobNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MasterDataRecord | null>(null);
  const [mutating, setMutating] = useState(false);

  const loadData = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const res = await adminApi<AdminMasterDataResponse>(
      adminPrefix,
      `/master-data/${mdType}`,
    );
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load master data records.');
    setLoading(false);
  }, [adminPrefix, mdType]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setSlug('');
    setDescription('');
    setBpomCode('');
    setCity('');
    setCountry('Indonesia');
    setDefaultCpobNotes('');
    setIsActive(true);
    setFormError(null);
    setActionError(null);
    setModalOpen(true);
  };

  const openEdit = (rec: MasterDataRecord) => {
    setEditing(rec);
    setName(rec.companyName ?? rec.name);
    setSlug(rec.slug ?? '');
    setDescription(rec.description ?? '');
    setBpomCode(rec.bpomCode ?? '');
    setCity(rec.city ?? '');
    setCountry(rec.country ?? 'Indonesia');
    setDefaultCpobNotes(rec.defaultCpobNotes ?? '');
    setIsActive(rec.isActive);
    setFormError(null);
    setActionError(null);
    setModalOpen(true);
  };

  const buildPayload = () => {
    if (mdType === 'categories') {
      return { name: name.trim(), slug: slug.trim(), description: description.trim(), isActive };
    }
    if (mdType === 'dosage-forms') {
      return { bpomCode: bpomCode.trim(), name: name.trim(), isActive };
    }
    if (mdType === 'manufacturers') {
      return {
        companyName: name.trim(),
        city: city.trim(),
        country: country.trim(),
        defaultCpobNotes: defaultCpobNotes.trim(),
        isActive,
      };
    }
    return { name: name.trim(), slug: slug.trim(), isActive };
  };

  const commitSave = async () => {
    setMutating(true);
    setFormError(null);
    setSuccessMsg(null);
    const res = await adminApi<{ record: MasterDataRecord }>(
      adminPrefix,
      editing ? `/master-data/${mdType}/${editing.id}` : `/master-data/${mdType}`,
      {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify(buildPayload()),
      },
    );
    setMutating(false);
    setConfirmSaveOpen(false);
    if (res.ok) {
      setModalOpen(false);
      setSuccessMsg(editing ? 'Master data record updated.' : 'Master data record created.');
      await loadData();
    } else {
      setFormError(res.message ?? 'Unable to save record.');
    }
  };

  const commitDelete = async () => {
    if (!deleteTarget) return;
    setMutating(true);
    setActionError(null);
    setSuccessMsg(null);
    const res = await adminApi<{ deleted?: boolean }>(
      adminPrefix,
      `/master-data/${mdType}/${deleteTarget.id}`,
      { method: 'DELETE' },
    );
    setMutating(false);
    setDeleteTarget(null);
    if (res.ok) {
      setSuccessMsg('Master data record deleted.');
      await loadData();
    } else {
      setActionError(res.message ?? 'Cannot delete this record.');
    }
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'total-records',
      label: 'Total Records',
      value: String(data?.kpis.totalRecords ?? 0),
      trend: mdType.replace(/-/g, ' '),
      tooltip: 'Total entries registered in this master data table.',
    },
    {
      id: 'active-records',
      label: 'Active Records',
      value: String(data?.kpis.activeRecords ?? 0),
      trend: 'Selectable in forms',
      tooltip: 'Records enabled for new products or doctor profiles.',
      tone: 'success',
    },
    {
      id: 'linked-records',
      label: 'Linked Products / Doctors',
      value: String(data?.kpis.linkedRecords ?? 0),
      trend: 'Delete protected (409)',
      tooltip: 'Records actively referenced by products or doctors; deletion is blocked.',
    },
    {
      id: 'unassigned-records',
      label: 'Unassigned / Unused',
      value: String(data?.kpis.unassignedRecords ?? 0),
      trend: 'Zero active references',
      tooltip: 'Records not yet referenced by any product or doctor.',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-cf-ink">
            {meta.title}
          </h1>
          <p className="mt-1 text-sm text-cf-muted">
            {meta.subtitle}
            {!isManagerOrDev ? ' Read-only lookup mode for Basic Admin.' : ''}
          </p>
        </div>
        {canCreate ? (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Record</span>
          </button>
        ) : null}
      </div>

      <AdminKpiStrip items={kpis} />

      {actionError ? <ValidationErrorBanner message={actionError} /> : null}
      {successMsg ? (
        <div
          role="status"
          className="rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-xs font-medium text-[#14532D]"
        >
          {successMsg}
        </div>
      ) : null}

      <div className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
        {loading ? (
          <LoadingSkeleton heightClass="h-48" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void loadData()} />
        ) : !data || data.records.length === 0 ? (
          <EmptyState
            icon={<Database className="h-5 w-5" aria-hidden="true" />}
            title="No master data records"
            description="Add a record to populate dropdowns across Clinic Fourteens."
            action={
              canCreate ? (
                <button
                  type="button"
                  onClick={openCreate}
                  className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
                >
                  Add Record
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Details</th>
                  <th className="px-3 py-2.5">{meta.linkedLabel}</th>
                  <th className="px-3 py-2.5">Status</th>
                  {isManagerOrDev ? <th className="px-3 py-2.5 text-right">Actions</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-cf-border">
                {data.records.map((rec) => (
                  <tr key={rec.id} className="hover:bg-cf-cyan/25">
                    <td className="px-3 py-3 font-medium text-cf-ink">
                      {rec.companyName ?? rec.displayName ?? rec.name}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-cf-muted">
                      {mdType === 'manufacturers'
                        ? `${rec.city ?? ''}, ${rec.country ?? ''}`
                        : mdType === 'dosage-forms'
                          ? `BPOM Code: ${rec.bpomCode}`
                          : mdType === 'drug-classifications'
                            ? rec.code
                            : rec.slug}
                    </td>
                    <td className="px-3 py-3 font-mono font-semibold text-cf-ink tabular-nums">
                      {rec.linkedCount}
                    </td>
                    <td className="px-3 py-3">
                      {rec.isSystemLocked ? (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2.5 py-0.5 text-[10px] font-semibold text-cf-umber">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          System Locked
                        </span>
                      ) : rec.isActive ? (
                        <span className="inline-flex rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-[10px] font-semibold text-[#14532D]">
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex rounded-pill bg-[#E2E8F0] px-2.5 py-0.5 text-[10px] font-semibold text-[#334155]">
                          Inactive
                        </span>
                      )}
                    </td>
                    {isManagerOrDev ? (
                      <td className="px-3 py-3 text-right">
                        {rec.isSystemLocked ? (
                          <span className="text-[11px] text-cf-muted">Locked</span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(rec)}
                              className="rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${rec.companyName ?? rec.name}`}
                              onClick={() => {
                                setActionError(null);
                                setDeleteTarget(rec);
                              }}
                              className="inline-flex items-center gap-1 rounded-pill border border-cf-danger/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-danger hover:bg-[#FEE2E2]"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create/Edit Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !mutating) setModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal">
            <div className="flex items-start justify-between gap-2 border-b border-cf-border pb-3">
              <h2 className="font-display text-lg font-bold text-cf-ink">
                {editing ? 'Edit Record' : 'Add Record'}
              </h2>
              <button type="button" aria-label="Close modal" onClick={() => setModalOpen(false)} className="rounded-md p-1 text-cf-muted hover:bg-cf-cyan">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {formError ? (
              <div className="mt-3">
                <ValidationErrorBanner message={formError} />
              </div>
            ) : null}

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="md-name" className="block text-xs font-semibold text-cf-ink">
                  {mdType === 'manufacturers' ? 'Company Name' : 'Name'}
                </label>
                <input id="md-name" type="text" value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink" />
              </div>

              {(mdType === 'categories' || mdType === 'specializations') ? (
                <div>
                  <label htmlFor="md-slug" className="block text-xs font-semibold text-cf-ink">Slug</label>
                  <input id="md-slug" type="text" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink" />
                </div>
              ) : null}

              {mdType === 'categories' ? (
                <div>
                  <label htmlFor="md-desc" className="block text-xs font-semibold text-cf-ink">Description</label>
                  <textarea id="md-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink" />
                </div>
              ) : null}

              {mdType === 'dosage-forms' ? (
                <div>
                  <label htmlFor="md-bpom-code" className="block text-xs font-semibold text-cf-ink">BPOM 2-Digit Code</label>
                  <input id="md-bpom-code" type="text" maxLength={2} value={bpomCode} onChange={(e) => setBpomCode(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink" />
                </div>
              ) : null}

              {mdType === 'manufacturers' ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="md-city" className="block text-xs font-semibold text-cf-ink">City</label>
                      <input id="md-city" type="text" value={city} onChange={(e) => setCity(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink" />
                    </div>
                    <div>
                      <label htmlFor="md-country" className="block text-xs font-semibold text-cf-ink">Country</label>
                      <input id="md-country" type="text" value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink" />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="md-cpob" className="block text-xs font-semibold text-cf-ink">Default CPOB Notes</label>
                    <input id="md-cpob" type="text" value={defaultCpobNotes} onChange={(e) => setDefaultCpobNotes(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink" />
                  </div>
                </>
              ) : null}

              <label className="flex items-center gap-2 text-xs font-medium text-cf-ink">
                <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                Active record
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy">
                Cancel
              </button>
              <button type="button" onClick={() => setConfirmSaveOpen(true)} className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]">
                {editing ? 'Save Update' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={confirmSaveOpen}
        title={editing ? 'Confirm Update' : 'Confirm Create'}
        description={`Commit changes for "${name}" to master data and Products Audit log.`}
        mode="routine"
        requireTypedPhrase={editing ? 'UPDATE' : 'CREATE'}
        confirmLabel={editing ? 'Update Record' : 'Create Record'}
        loading={mutating}
        onConfirm={() => void commitSave()}
        onCancel={() => setConfirmSaveOpen(false)}
      />

      <CrudConfirmModal
        open={Boolean(deleteTarget)}
        title="Confirm Delete"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.companyName ?? deleteTarget.name}". Referenced records return 409 In Use and cannot be deleted.`
            : ''
        }
        mode="destructive"
        requireTypedPhrase="DELETE"
        confirmLabel="Delete Record"
        loading={mutating}
        onConfirm={() => void commitDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
