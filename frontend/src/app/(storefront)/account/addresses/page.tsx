'use client';

import {
  INDONESIA_BOUNDS,
  addressStep1Schema,
  addressStep2Schema,
  addressStep3Schema,
  recipientPhoneStrictSchema,
} from '@clinic-fourteens/shared';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  MapPin,
  Pencil,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest, type UserAddressItem } from '@/lib/auth-api';
import type { ReverseGeocodeResult } from './_components/AddressLeafletMap';

const AddressLeafletMap = dynamic(() => import('./_components/AddressLeafletMap'), {
  ssr: false,
  loading: () => <LoadingSkeleton heightClass="h-56 sm:h-64" label="Loading Indonesia map" />,
});

const ADDRESS_STEPS = [
  { number: 1, title: 'Recipient', subtitle: 'Label, name & phone' },
  { number: 2, title: 'Area', subtitle: 'Province to postal code' },
  { number: 3, title: 'Pinpoint', subtitle: 'Map, street & notes' },
] as const;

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
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [apiError, setApiError] = useState('');
  const [validationError, setValidationError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [addresses, setAddresses] = useState<UserAddressItem[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AddressFormState>(DEFAULT_FORM);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settingDefaultId, setSettingDefaultId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserAddressItem | null>(null);
  const [deleting, setDeleting] = useState(false);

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
    setStep(1);
    setForm({ ...DEFAULT_FORM, isPrimary: addresses.length === 0 });
    setValidationError('');
    setSuccessMsg('');
    setFormOpen(true);
  };

  const openEditForm = (addr: UserAddressItem) => {
    setEditingId(addr.id);
    setStep(1);
    setForm({
      label: addr.label,
      recipientName: addr.recipientName,
      recipientPhone: addr.recipientPhone.replace(/[^0-9]/g, ''),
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

  const validateCurrentStep = (targetStep: 1 | 2 | 3): boolean => {
    setValidationError('');
    if (targetStep === 1) {
      const check = addressStep1Schema.safeParse({
        label: form.label,
        recipientName: form.recipientName,
        recipientPhone: form.recipientPhone,
      });
      if (!check.success) {
        setValidationError(check.error.issues[0]?.message ?? 'Check recipient details.');
        return false;
      }
      return true;
    }
    if (targetStep === 2) {
      const check = addressStep2Schema.safeParse({
        province: form.province,
        city: form.city,
        district: form.district,
        postalCode: form.postalCode,
      });
      if (!check.success) {
        setValidationError(check.error.issues[0]?.message ?? 'Check area details.');
        return false;
      }
      return true;
    }
    const check = addressStep3Schema.safeParse({
      streetAddress: form.streetAddress,
      latitude: Number(form.latitude),
      longitude: Number(form.longitude),
      courierNotes: form.courierNotes,
    });
    if (!check.success) {
      setValidationError(
        check.error.issues[0]?.message ??
          `Coordinates must fall within Indonesia bounds (${INDONESIA_BOUNDS.LAT_MIN}..${INDONESIA_BOUNDS.LAT_MAX}, ${INDONESIA_BOUNDS.LNG_MIN}..${INDONESIA_BOUNDS.LNG_MAX}).`,
      );
      return false;
    }
    return true;
  };

  const handleNextStep = () => {
    if (!validateCurrentStep(step)) return;
    setStep((prev) => (prev < 3 ? ((prev + 1) as 1 | 2 | 3) : 3));
  };

  const handleBackStep = () => {
    setValidationError('');
    setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3) : 1));
  };

  const handlePrepareSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (step < 3) {
      handleNextStep();
      return;
    }
    setSuccessMsg('');
    if (!validateCurrentStep(1)) {
      setStep(1);
      return;
    }
    if (!validateCurrentStep(2)) {
      setStep(2);
      return;
    }
    if (!validateCurrentStep(3)) return;
    setConfirmSaveOpen(true);
  };

  const handleCommitSave = async () => {
    setSaving(true);
    const phoneParsed = recipientPhoneStrictSchema.safeParse(form.recipientPhone);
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
      const msg = res.message ?? 'Could not save address.';
      setValidationError(msg);
      toast.error('Address save failed', msg);
      return;
    }

    const okMsg = editingId ? 'Address updated.' : 'Address saved.';
    setFormOpen(false);
    setEditingId(null);
    setStep(1);
    setSuccessMsg(okMsg);
    toast.success(okMsg);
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
      const msg = res.message ?? 'Could not delete address.';
      setValidationError(msg);
      toast.error('Address delete failed', msg);
      return;
    }
    setSuccessMsg('Address deleted.');
    toast.success('Address deleted');
    await loadAddresses();
  };

  const handleSetDefault = async (addr: UserAddressItem) => {
    setSettingDefaultId(addr.id);
    setValidationError('');
    setSuccessMsg('');
    const res = await apiRequest<{ address: UserAddressItem }>(
      `/api/account/addresses/${addr.id}/default`,
      { method: 'PATCH' },
    );
    setSettingDefaultId(null);
    if (!res.ok) {
      const msg = res.message ?? 'Could not update default address.';
      setValidationError(msg);
      toast.error('Default address update failed', msg);
      return;
    }
    setAddresses((prev) =>
      prev.map((item) => ({ ...item, isPrimary: item.id === addr.id })),
    );
    const okMsg = `"${addr.label}" is now your default delivery address.`;
    setSuccessMsg(okMsg);
    toast.success('Default address updated', okMsg);
  };

  const handleReverseGeocode = (result: ReverseGeocodeResult) => {
    setForm((prev) => ({
      ...prev,
      province: result.province ?? prev.province,
      city: result.city ?? prev.city,
      district: result.district ?? prev.district,
      postalCode: result.postalCode ?? prev.postalCode,
      streetAddress: result.streetAddress ?? prev.streetAddress,
    }));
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
            Save Indonesian delivery addresses with real OpenStreetMap pinpoints and quick default
            switching.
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-cf-ink">
              {editingId ? 'Edit Address' : 'New Delivery Address'}
            </h3>
            <span className="font-mono text-xs font-semibold text-cf-muted tabular-nums">
              Step {step} of 3
            </span>
          </div>

          {/* 3-stage accessible progress bar */}
          <ol
            aria-label="Address form steps"
            data-testid="address-progress-bar"
            className="mt-4 grid grid-cols-3 gap-2"
          >
            {ADDRESS_STEPS.map((s) => {
              const done = s.number < step;
              const current = s.number === step;
              return (
                <li
                  key={s.number}
                  aria-current={current ? 'step' : undefined}
                  data-testid={`address-step-${s.number}`}
                  data-state={current ? 'current' : done ? 'done' : 'upcoming'}
                  className={`flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors duration-micro sm:px-3 ${
                    current
                      ? 'border-cf-navy bg-cf-sky text-cf-navy font-semibold'
                      : done
                        ? 'border-[#86EFAC] bg-[#DCFCE7] text-[#14532D] font-semibold'
                        : 'border-cf-border bg-white text-cf-muted'
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                      current
                        ? 'bg-cf-navy text-white'
                        : done
                          ? 'bg-[#15803D] text-white'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {done ? <Check className="h-3 w-3" aria-hidden="true" /> : s.number}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate leading-tight">{s.title}</p>
                    <p className="hidden truncate text-[10px] font-normal opacity-80 sm:block">
                      {s.subtitle}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>

          <form className="mt-5 space-y-4" onSubmit={handlePrepareSave} noValidate>
            {step === 1 ? (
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
                    maxLength={100}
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
                    type="text"
                    inputMode="numeric"
                    maxLength={16}
                    value={form.recipientPhone}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        recipientPhone: e.target.value.replace(/[^0-9]/g, ''),
                      }))
                    }
                    placeholder="081234567890"
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                </div>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="addr-province" className="block text-xs font-semibold text-cf-ink">
                    Province
                  </label>
                  <input
                    id="addr-province"
                    type="text"
                    maxLength={80}
                    value={form.province}
                    onChange={(e) => setForm((f) => ({ ...f, province: e.target.value }))}
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                </div>
                <div>
                  <label htmlFor="addr-city" className="block text-xs font-semibold text-cf-ink">
                    City / Regency
                  </label>
                  <input
                    id="addr-city"
                    type="text"
                    maxLength={80}
                    value={form.city}
                    onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                </div>
                <div>
                  <label htmlFor="addr-district" className="block text-xs font-semibold text-cf-ink">
                    District
                  </label>
                  <input
                    id="addr-district"
                    type="text"
                    maxLength={80}
                    value={form.district}
                    onChange={(e) => setForm((f) => ({ ...f, district: e.target.value }))}
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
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
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className="space-y-4">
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
                    onReverseGeocode={handleReverseGeocode}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="addr-lat" className="block text-xs font-semibold text-cf-ink">
                      Latitude (-11.0 to 6.2)
                    </label>
                    <input
                      id="addr-lat"
                      type="text"
                      inputMode="decimal"
                      value={String(form.latitude)}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9.-]/g, '');
                        const parsed = Number(raw);
                        if (Number.isFinite(parsed)) {
                          setForm((f) => ({ ...f, latitude: parsed }));
                        }
                      }}
                      className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />
                  </div>
                  <div>
                    <label htmlFor="addr-lng" className="block text-xs font-semibold text-cf-ink">
                      Longitude (95.0 to 141.0)
                    </label>
                    <input
                      id="addr-lng"
                      type="text"
                      inputMode="decimal"
                      value={String(form.longitude)}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9.-]/g, '');
                        const parsed = Number(raw);
                        if (Number.isFinite(parsed)) {
                          setForm((f) => ({ ...f, longitude: parsed }));
                        }
                      }}
                      className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="addr-street" className="block text-xs font-semibold text-cf-ink">
                    Full street address
                  </label>
                  <textarea
                    id="addr-street"
                    rows={3}
                    maxLength={300}
                    value={form.streetAddress}
                    onChange={(e) => setForm((f) => ({ ...f, streetAddress: e.target.value }))}
                    placeholder="Street name, house/building number, RT/RW"
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                </div>

                <div>
                  <label htmlFor="addr-notes" className="block text-xs font-semibold text-cf-ink">
                    Courier notes <span className="font-normal text-cf-muted">(optional)</span>
                  </label>
                  <input
                    id="addr-notes"
                    type="text"
                    maxLength={200}
                    value={form.courierNotes}
                    onChange={(e) => setForm((f) => ({ ...f, courierNotes: e.target.value }))}
                    placeholder="White gate beside the corner bakery"
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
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
                  <span>Set as default delivery address</span>
                </label>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-cf-border pt-3">
              <div className="flex items-center gap-2">
                {step > 1 ? (
                  <button
                    type="button"
                    onClick={handleBackStep}
                    className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink hover:bg-cf-cyan/40"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingId(null);
                    setStep(1);
                    setValidationError('');
                  }}
                  className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-muted hover:text-cf-ink"
                >
                  Cancel
                </button>
              </div>

              {step < 3 ? (
                <button
                  type="button"
                  data-testid="address-next-btn"
                  onClick={handleNextStep}
                  className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  <span>Next</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  {editingId ? 'Update Address' : 'Save Address'}
                </button>
              )}
            </div>
          </form>
        </section>
      ) : null}

      {addresses.length === 0 && !formOpen ? (
        <EmptyState
          icon={<MapPin className="h-5 w-5" aria-hidden="true" />}
          title="No saved addresses yet"
          description="Add a default Indonesian delivery address with a map pinpoint for fast pharmacy checkout."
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
              data-testid={`address-card-${addr.id}`}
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
                    <span
                      data-testid="address-default-badge"
                      className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-2 py-0.5 text-[11px] font-semibold text-cf-navy"
                    >
                      <Star className="h-3 w-3" aria-hidden="true" />
                      Default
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
                  disabled={settingDefaultId === addr.id}
                  onClick={() => void handleSetDefault(addr)}
                  className="mt-3 rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-sky/50 disabled:opacity-60"
                >
                  {settingDefaultId === addr.id ? 'Updating...' : 'Set as default'}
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
          ...(form.isPrimary ? ['Will become your default delivery address'] : []),
        ]}
        confirmLabel={editingId ? 'Update Address' : 'Save Address'}
        loading={saving}
        onConfirm={handleCommitSave}
        onCancel={() => setConfirmSaveOpen(false)}
      />

      <CrudConfirmModal
        open={deleteTarget !== null}
        mode="destructive"
        title="Delete this address?"
        description={
          deleteTarget?.isPrimary
            ? `"${deleteTarget.label}" is your default address. If deleted, your next saved address will be promoted automatically.`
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
