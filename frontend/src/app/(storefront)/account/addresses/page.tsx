'use client';

import { INDONESIA_BOUNDS, indonesianPhoneSchema } from '@clinic-fourteens/shared';
import { CheckCircle2, MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest, type UserAddressItem } from '@/lib/auth-api';

const AddressLeafletMap = dynamic(() => import('./_components/AddressLeafletMap'), {
  ssr: false,
  loading: () => <LoadingSkeleton heightClass="h-56 sm:h-64" label="Loading Indonesia map" />,
});

interface AddressFormState {
  label: string;
  recipientName: string;
  recipientPhone: string;
  province: string;
  city: string;
  district: string;
  postalCode: string;
  streetAddress: string;
  latitude: number;
  longitude: number;
  courierNotes: string;
  isPrimary: boolean;
}

const DEFAULT_FORM: AddressFormState = {
  label: 'Home',
  recipientName: '',
  recipientPhone: '',
  province: 'DKI Jakarta',
  city: 'Jakarta Selatan',
  district: 'Kebayoran Baru',
  postalCode: '12110',
  streetAddress: '',
  latitude: -6.2088,
  longitude: 106.8456,
  courierNotes: '',
  isPrimary: true,
};

export default function AccountAddressesPage() {
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [apiError, setApiError] = useState('');
  const [validationError, setValidationError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [addresses, setAddresses] = useState<UserAddressItem[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AddressFormState>(DEFAULT_FORM);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserAddressItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [promoteTarget, setPromoteTarget] = useState<UserAddressItem | null>(null);

  const loadAddresses = useCallback(async () => {
    setLoading(true);
    setApiError('');
    setUnauthorized(false);
    const res = await apiRequest<{ items: UserAddressItem[] }>('/api/account/addresses');
    if (res.status === 401) {
      setUnauthorized(true);
      setLoading(false);
      return;
    }
    if (!res.ok || !res.data?.items) {
      setApiError(res.message ?? 'Unable to load addresses.');
      setLoading(false);
      return;
    }
    setAddresses(res.data.items);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAddresses();
  }, [loadAddresses]);

  const openCreateForm = () => {
    setEditingId(null);
    setForm({ ...DEFAULT_FORM, isPrimary: addresses.length === 0 });
    setValidationError('');
    setSuccessMsg('');
    setFormOpen(true);
  };

  const openEditForm = (addr: UserAddressItem) => {
    setEditingId(addr.id);
    setForm({
      label: addr.label,
      recipientName: addr.recipientName,
      recipientPhone: addr.recipientPhone,
      province: addr.province,
      city: addr.city,
      district: addr.district,
      postalCode: addr.postalCode,
      streetAddress: addr.streetAddress,
      latitude: addr.latitude ?? -6.2088,
      longitude: addr.longitude ?? 106.8456,
      courierNotes: addr.courierNotes,
      isPrimary: addr.isPrimary,
    });
    setValidationError('');
    setSuccessMsg('');
    setFormOpen(true);
  };

  const handlePrepareSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError('');
    setSuccessMsg('');

    if (!form.label.trim() || form.label.trim().length > 40) {
      setValidationError('Address label must be between 1 and 40 characters.');
      return;
    }
    if (form.recipientName.trim().length < 2) {
      setValidationError('Recipient name must be at least 2 characters.');
      return;
    }
    if (!indonesianPhoneSchema.safeParse(form.recipientPhone).success) {
      setValidationError('Enter a valid Indonesian recipient phone number (+62 or 08).');
      return;
    }
    if (!/^[0-9]{5}$/.test(form.postalCode.trim())) {
      setValidationError('Postal code must be exactly 5 digits.');
      return;
    }
    if (form.streetAddress.trim().length < 10 || form.streetAddress.trim().length > 300) {
      setValidationError('Street address must be between 10 and 300 characters.');
      return;
    }
    if (
      form.latitude < INDONESIA_BOUNDS.LAT_MIN ||
      form.latitude > INDONESIA_BOUNDS.LAT_MAX ||
      form.longitude < INDONESIA_BOUNDS.LNG_MIN ||
      form.longitude > INDONESIA_BOUNDS.LNG_MAX
    ) {
      setValidationError('Coordinates must fall within Indonesia bounds (-11.0..6.2, 95.0..141.0).');
      return;
    }
    if (form.courierNotes.length > 200) {
      setValidationError('Courier notes must be 200 characters or fewer.');
      return;
    }

    setConfirmSaveOpen(true);
  };

  const handleCommitSave = async () => {
    setSaving(true);
    const phoneParsed = indonesianPhoneSchema.safeParse(form.recipientPhone);
    const payload = {
      label: form.label.trim(),
      recipientName: form.recipientName.trim(),
      recipientPhone: phoneParsed.success ? phoneParsed.data : form.recipientPhone.trim(),
      province: form.province.trim(),
      city: form.city.trim(),
      district: form.district.trim(),
      postalCode: form.postalCode.trim(),
      streetAddress: form.streetAddress.trim(),
      latitude: Number(form.latitude),
      longitude: Number(form.longitude),
      courierNotes: form.courierNotes.trim(),
      isPrimary: form.isPrimary,
    };

    const res = editingId
      ? await apiRequest<{ address: UserAddressItem }>(`/api/account/addresses/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
      : await apiRequest<{ address: UserAddressItem }>('/api/account/addresses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

    setSaving(false);
    setConfirmSaveOpen(false);
    if (!res.ok) {
      setValidationError(res.message ?? 'Could not save address.');
      return;
    }

    setFormOpen(false);
    setEditingId(null);
    setSuccessMsg(editingId ? 'Address updated.' : 'Address saved.');
    await loadAddresses();
  };

  const handleCommitDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const res = await apiRequest(`/api/account/addresses/${deleteTarget.id}`, {
      method: 'DELETE',
    });
    setDeleting(false);
    setDeleteTarget(null);
    if (!res.ok) {
      setValidationError(res.message ?? 'Could not delete address.');
      return;
    }
    setSuccessMsg('Address deleted.');
    await loadAddresses();
  };

  const handleCommitPromote = async () => {
    if (!promoteTarget) return;
    setSaving(true);
    const res = await apiRequest(`/api/account/addresses/${promoteTarget.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isPrimary: true }),
    });
    setSaving(false);
    setPromoteTarget(null);
    if (!res.ok) {
      setValidationError(res.message ?? 'Could not set primary address.');
      return;
    }
    setSuccessMsg('Primary delivery address updated.');
    await loadAddresses();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-28" label="Loading saved addresses" />
        <LoadingSkeleton heightClass="h-28" label="Loading saved addresses" />
      </div>
    );
  }

  if (unauthorized) {
    return (
      <PermissionGuardState
        action={
          <Link
            href="/login?next=/account/addresses"
            className="inline-flex rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy"
          >
            Sign In
          </Link>
        }
      />
    );
  }

  if (apiError) {
    return <ApiErrorBanner message={apiError} onRetry={() => void loadAddresses()} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-cf-ink">Delivery Addresses</h2>
          <p className="text-xs text-cf-muted">
            Save primary and secondary Indonesian addresses with map pinpoints and courier notes.
          </p>
        </div>
        {!formOpen ? (
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Address</span>
          </button>
        ) : null}
      </div>

      {successMsg ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-cf-border-strong bg-[#DCFCE7] px-4 py-2.5 text-sm font-medium text-[#14532D]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      ) : null}

      {validationError ? <ValidationErrorBanner message={validationError} /> : null}

      {formOpen ? (
        <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
          <h3 className="font-display text-base font-semibold text-cf-ink">
            {editingId ? 'Edit Address' : 'New Delivery Address'}
          </h3>
          <form className="mt-4 space-y-4" onSubmit={handlePrepareSave} noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="addr-label" className="block text-xs font-semibold text-cf-ink">
                  Label
                </label>
                <input
                  id="addr-label"
                  type="text"
                  maxLength={40}
                  value={form.label}
                  onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                  placeholder="Home / Office"
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
              <div>
                <label htmlFor="addr-recipient" className="block text-xs font-semibold text-cf-ink">
                  Recipient name
                </label>
                <input
                  id="addr-recipient"
                  type="text"
                  value={form.recipientName}
                  onChange={(e) => setForm((f) => ({ ...f, recipientName: e.target.value }))}
                  placeholder="Full name"
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
              <div>
                <label htmlFor="addr-phone" className="block text-xs font-semibold text-cf-ink">
                  Recipient phone
                </label>
                <input
                  id="addr-phone"
                  type="tel"
                  value={form.recipientPhone}
                  onChange={(e) => setForm((f) => ({ ...f, recipientPhone: e.target.value }))}
                  placeholder="081234567890"
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="addr-province" className="block text-xs font-semibold text-cf-ink">
                  Province
                </label>
                <input
                  id="addr-province"
                  type="text"
                  value={form.province}
                  onChange={(e) => setForm((f) => ({ ...f, province: e.target.value }))}
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="addr-city" className="block text-xs font-semibold text-cf-ink">
                  City / Regency
                </label>
                <input
                  id="addr-city"
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="addr-district" className="block text-xs font-semibold text-cf-ink">
                  District
                </label>
                <input
                  id="addr-district"
                  type="text"
                  value={form.district}
                  onChange={(e) => setForm((f) => ({ ...f, district: e.target.value }))}
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="addr-postal" className="block text-xs font-semibold text-cf-ink">
                  Postal code
                </label>
                <input
                  id="addr-postal"
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  value={form.postalCode}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      postalCode: e.target.value.replace(/[^0-9]/g, '').slice(0, 5),
                    }))
                  }
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="addr-street" className="block text-xs font-semibold text-cf-ink">
                Full street address
              </label>
              <textarea
                id="addr-street"
                rows={2}
                maxLength={300}
                value={form.streetAddress}
                onChange={(e) => setForm((f) => ({ ...f, streetAddress: e.target.value }))}
                placeholder="Street name, house/building number, RT/RW"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-cf-ink">
                Delivery Pinpoint (OpenStreetMap)
              </p>
              <AddressLeafletMap
                latitude={form.latitude}
                longitude={form.longitude}
                onChange={({ latitude, longitude }) =>
                  setForm((f) => ({ ...f, latitude, longitude }))
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="addr-lat" className="block text-xs font-semibold text-cf-ink">
                  Latitude (-11.0 to 6.2)
                </label>
                <input
                  id="addr-lat"
                  type="number"
                  step="0.000001"
                  value={form.latitude}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, latitude: Number(e.target.value) || 0 }))
                  }
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="addr-lng" className="block text-xs font-semibold text-cf-ink">
                  Longitude (95.0 to 141.0)
                </label>
                <input
                  id="addr-lng"
                  type="number"
                  step="0.000001"
                  value={form.longitude}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, longitude: Number(e.target.value) || 0 }))
                  }
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="addr-notes" className="block text-xs font-semibold text-cf-ink">
                Courier notes (gate color, landmark)
              </label>
              <input
                id="addr-notes"
                type="text"
                maxLength={200}
                value={form.courierNotes}
                onChange={(e) => setForm((f) => ({ ...f, courierNotes: e.target.value }))}
                placeholder="White gate beside the corner bakery"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-cf-ink">
              <input
                id="addr-primary"
                type="checkbox"
                checked={form.isPrimary}
                onChange={(e) => setForm((f) => ({ ...f, isPrimary: e.target.checked }))}
                className="h-4 w-4 accent-[#0F2942]"
              />
              <span>Set as primary delivery address</span>
            </label>

            <div className="flex flex-wrap justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                  setValidationError('');
                }}
                className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink hover:bg-cf-cyan/40"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                {editingId ? 'Update Address' : 'Save Address'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {addresses.length === 0 && !formOpen ? (
        <EmptyState
          icon={<MapPin className="h-5 w-5" aria-hidden="true" />}
          title="No saved addresses yet"
          description="Add a primary Indonesian delivery address with a map pinpoint for fast pharmacy checkout."
          action={
            <button
              type="button"
              onClick={openCreateForm}
              className="rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Add First Address
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {addresses.map((addr) => (
            <article
              key={addr.id}
              className={`rounded-lg border p-5 shadow-card ${
                addr.isPrimary
                  ? 'border-cf-navy/30 bg-cf-cyan/30'
                  : 'border-cf-border bg-cf-surface'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-sm font-bold text-cf-ink">{addr.label}</h3>
                  {addr.isPrimary ? (
                    <span className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-2 py-0.5 text-[11px] font-semibold text-cf-navy">
                      <Star className="h-3 w-3" aria-hidden="true" />
                      Primary
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditForm(addr)}
                    aria-label={`Edit address ${addr.label}`}
                    className="rounded-md p-1.5 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(addr)}
                    aria-label={`Delete address ${addr.label}`}
                    className="rounded-md p-1.5 text-cf-muted hover:bg-[#FEE2E2] hover:text-cf-danger"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <p className="mt-2 text-xs font-semibold text-cf-ink">
                {addr.recipientName} · <span className="font-mono tabular-nums">{addr.recipientPhone}</span>
              </p>
              <p className="mt-1 text-xs leading-relaxed text-cf-muted">
                {addr.streetAddress}, {addr.district}, {addr.city}, {addr.province}{' '}
                <span className="font-mono tabular-nums">{addr.postalCode}</span>
              </p>
              {addr.courierNotes ? (
                <p className="mt-1.5 text-[11px] text-cf-navy">Notes: {addr.courierNotes}</p>
              ) : null}
              {addr.latitude !== null && addr.longitude !== null ? (
                <p className="mt-1 font-mono text-[11px] text-cf-muted tabular-nums">
                  {addr.latitude.toFixed(5)}, {addr.longitude.toFixed(5)}
                </p>
              ) : null}

              {!addr.isPrimary ? (
                <button
                  type="button"
                  onClick={() => setPromoteTarget(addr)}
                  className="mt-3 rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-sky/50"
                >
                  Set as Primary
                </button>
              ) : null}
            </article>
          ))}
        </div>
      )}

      <CrudConfirmModal
        open={confirmSaveOpen}
        mode="routine"
        title={editingId ? 'Confirm address update' : 'Confirm new address'}
        description="Review the address summary before saving to your account."
        impactSummary={[
          `Label: ${form.label.trim()}`,
          `Recipient: ${form.recipientName.trim()} (${form.recipientPhone.trim()})`,
          `Coordinates: ${Number(form.latitude).toFixed(5)}, ${Number(form.longitude).toFixed(5)}`,
          ...(form.isPrimary ? ['Will become your primary delivery address'] : []),
        ]}
        confirmLabel={editingId ? 'Update Address' : 'Save Address'}
        loading={saving}
        onConfirm={handleCommitSave}
        onCancel={() => setConfirmSaveOpen(false)}
      />

      <CrudConfirmModal
        open={promoteTarget !== null}
        mode="routine"
        title="Change primary address?"
        description={`"${promoteTarget?.label ?? ''}" will become your primary delivery address and replace the current primary selection.`}
        confirmLabel="Set Primary"
        loading={saving}
        onConfirm={handleCommitPromote}
        onCancel={() => setPromoteTarget(null)}
      />

      <CrudConfirmModal
        open={deleteTarget !== null}
        mode="destructive"
        title="Delete this address?"
        description={
          deleteTarget?.isPrimary
            ? `"${deleteTarget.label}" is your primary address. If deleted, your next saved address will be promoted automatically.`
            : `Are you sure you want to remove "${deleteTarget?.label ?? ''}"?`
        }
        confirmLabel="Delete Address"
        loading={deleting}
        onConfirm={handleCommitDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
