'use client';

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { LoadingSkeleton, ValidationErrorBanner } from '@/components/ui/UiStates';
import { adminApi } from '../_components/admin-ops-api';

export interface AdminDoctorExperienceItem {
  id: string;
  institution: string;
  roleTitle: string;
  startYear: number;
  endYear: number | null;
  sortOrder: number;
}

interface DoctorExperiencesEditorProps {
  adminPrefix: string;
  doctorId: string;
}

interface ExpForm {
  institution: string;
  roleTitle: string;
  startYear: string;
  endYear: string;
  sortOrder: string;
}

const EMPTY_EXP_FORM: ExpForm = {
  institution: '',
  roleTitle: '',
  startYear: '',
  endYear: '',
  sortOrder: '0',
};

export function DoctorExperiencesEditor({
  adminPrefix,
  doctorId,
}: DoctorExperiencesEditorProps) {
  const [items, setItems] = useState<AdminDoctorExperienceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ExpForm>(EMPTY_EXP_FORM);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminDoctorExperienceItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminApi<{ items: AdminDoctorExperienceItem[] }>(
      adminPrefix,
      `/staff/${doctorId}/experiences`,
    );
    setLoading(false);
    if (res.ok && res.data) {
      setItems(res.data.items);
    } else {
      setError(res.message ?? 'Could not load work experience entries.');
    }
  }, [adminPrefix, doctorId]);

  useEffect(() => {
    void load();
  }, [load]);

  const startCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_EXP_FORM, sortOrder: String(items.length) });
    setError(null);
    setNotice(null);
    setFormOpen(true);
  };

  const startEdit = (item: AdminDoctorExperienceItem) => {
    setEditingId(item.id);
    setForm({
      institution: item.institution,
      roleTitle: item.roleTitle,
      startYear: String(item.startYear),
      endYear: item.endYear === null ? '' : String(item.endYear),
      sortOrder: String(item.sortOrder),
    });
    setError(null);
    setNotice(null);
    setFormOpen(true);
  };

  const handleSave = async () => {
    setError(null);
    setNotice(null);
    const institution = form.institution.trim();
    const roleTitle = form.roleTitle.trim();
    const startYearStr = form.startYear.trim();
    const endYearStr = form.endYear.trim();

    if (institution.length < 2 || /[<>]/.test(institution)) {
      setError('Institution must be at least 2 characters without angle brackets.');
      return;
    }
    if (roleTitle.length < 2 || /[<>]/.test(roleTitle)) {
      setError('Role title must be at least 2 characters without angle brackets.');
      return;
    }
    if (!/^[0-9]{4}$/.test(startYearStr)) {
      setError('Start year must be a 4-digit year.');
      return;
    }
    const startYear = Number(startYearStr);
    if (startYear < 1950 || startYear > 2100) {
      setError('Start year must be between 1950 and 2100.');
      return;
    }
    let endYear: number | null = null;
    if (endYearStr !== '') {
      if (!/^[0-9]{4}$/.test(endYearStr)) {
        setError('End year must be blank (Present) or a 4-digit year.');
        return;
      }
      endYear = Number(endYearStr);
      if (endYear < startYear || endYear > 2100) {
        setError('End year must be greater than or equal to start year.');
        return;
      }
    }
    const sortOrder = /^[0-9]+$/.test(form.sortOrder.trim()) ? Number(form.sortOrder.trim()) : 0;

    setSaving(true);
    const payload = { institution, roleTitle, startYear, endYear, sortOrder };
    const res = editingId
      ? await adminApi<{ experience: AdminDoctorExperienceItem }>(
          adminPrefix,
          `/staff/${doctorId}/experiences/${editingId}`,
          { method: 'PATCH', body: JSON.stringify(payload) },
        )
      : await adminApi<{ experience: AdminDoctorExperienceItem }>(
          adminPrefix,
          `/staff/${doctorId}/experiences`,
          { method: 'POST', body: JSON.stringify(payload) },
        );
    setSaving(false);

    if (!res.ok) {
      setError(res.message ?? 'Could not save experience entry.');
      return;
    }
    setFormOpen(false);
    setEditingId(null);
    setNotice(editingId ? 'Work experience updated.' : 'Work experience added.');
    await load();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    const res = await adminApi<{ deleted: boolean }>(
      adminPrefix,
      `/staff/${doctorId}/experiences/${deleteTarget.id}`,
      { method: 'DELETE' },
    );
    setDeleting(false);
    setDeleteTarget(null);
    if (!res.ok) {
      setError(res.message ?? 'Could not delete experience entry.');
      return;
    }
    setNotice('Work experience removed.');
    await load();
  };

  return (
    <div className="mt-5 border-t border-cf-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-cf-ink">
            Professional &amp; Work Experience
          </h3>
          <p className="text-[11px] text-cf-muted">
            Displayed on the doctor&apos;s public profile ordered by sort order.
          </p>
        </div>
        <button
          type="button"
          onClick={startCreate}
          className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add Experience</span>
        </button>
      </div>

      {notice ? (
        <p role="status" className="mt-2 text-xs font-semibold text-[#14532D]">
          {notice}
        </p>
      ) : null}
      {error ? <ValidationErrorBanner message={error} className="mt-2" /> : null}

      {formOpen ? (
        <div className="mt-3 space-y-3 rounded-md border border-cf-border-strong bg-white p-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="exp-institution" className="block text-[11px] font-semibold text-cf-ink">
                Institution
              </label>
              <input
                id="exp-institution"
                type="text"
                value={form.institution}
                onChange={(e) => setForm((p) => ({ ...p, institution: e.target.value }))}
                placeholder="e.g. Clinic Fourteens"
                className="mt-1 w-full rounded-md border border-cf-border-strong px-3 py-1.5 text-xs text-cf-ink"
              />
            </div>
            <div>
              <label htmlFor="exp-role" className="block text-[11px] font-semibold text-cf-ink">
                Role Title
              </label>
              <input
                id="exp-role"
                type="text"
                value={form.roleTitle}
                onChange={(e) => setForm((p) => ({ ...p, roleTitle: e.target.value }))}
                placeholder="e.g. Senior Specialist"
                className="mt-1 w-full rounded-md border border-cf-border-strong px-3 py-1.5 text-xs text-cf-ink"
              />
            </div>
            <div>
              <label htmlFor="exp-start" className="block text-[11px] font-semibold text-cf-ink">
                Start Year
              </label>
              <input
                id="exp-start"
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={form.startYear}
                onChange={(e) =>
                  setForm((p) => ({ ...p, startYear: e.target.value.replace(/[^0-9]/g, '') }))
                }
                placeholder="2020"
                className="mt-1 w-full rounded-md border border-cf-border-strong px-3 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="exp-end" className="block text-[11px] font-semibold text-cf-ink">
                End Year (blank = Present)
              </label>
              <input
                id="exp-end"
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={form.endYear}
                onChange={(e) =>
                  setForm((p) => ({ ...p, endYear: e.target.value.replace(/[^0-9]/g, '') }))
                }
                placeholder="Present"
                className="mt-1 w-full rounded-md border border-cf-border-strong px-3 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="exp-sort" className="block text-[11px] font-semibold text-cf-ink">
                Sort Order
              </label>
              <input
                id="exp-sort"
                type="text"
                inputMode="numeric"
                value={form.sortOrder}
                onChange={(e) =>
                  setForm((p) => ({ ...p, sortOrder: e.target.value.replace(/[^0-9]/g, '') }))
                }
                className="mt-1 w-full rounded-md border border-cf-border-strong px-3 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
              className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingId ? 'Update Entry' : 'Save Entry'}
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton heightClass="h-16" label="Loading experiences" className="mt-3" />
      ) : items.length === 0 ? (
        <p className="mt-3 text-xs text-cf-muted">No experience entries added yet.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {items.map((exp) => (
            <li
              key={exp.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-cf-border bg-white px-3 py-2 text-xs"
            >
              <div>
                <p className="font-semibold text-cf-ink">{exp.roleTitle}</p>
                <p className="text-cf-muted">
                  {exp.institution} ·{' '}
                  <span className="font-mono tabular-nums">
                    {exp.startYear}–{exp.endYear ?? 'Present'}
                  </span>{' '}
                  · Order {exp.sortOrder}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={`Edit ${exp.roleTitle}`}
                  onClick={() => startEdit(exp)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-cf-border-strong text-cf-navy hover:bg-cf-cyan/60"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${exp.roleTitle}`}
                  onClick={() => setDeleteTarget(exp)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-cf-danger/40 text-cf-danger hover:bg-[#FEE2E2]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <CrudConfirmModal
        open={Boolean(deleteTarget)}
        mode="destructive"
        title="Delete Work Experience Entry"
        description={`Remove "${deleteTarget?.roleTitle ?? ''} at ${deleteTarget?.institution ?? ''}" from this doctor's public profile?`}
        requireTypedPhrase="DELETE"
        confirmLabel="Delete Entry"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
