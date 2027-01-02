'use client';

import {
  CalendarClock,
  CheckCircle2,
  Loader2,
  MessageSquareHeart,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  ApiErrorBanner,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import type { DoctorAvailabilityResponse } from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';

const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

export default function DoctorWorkspaceOverviewPage() {
  const toast = useToast();
  const [data, setData] = useState<DoctorAvailabilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [pendingStatus, setPendingStatus] = useState<'ONLINE' | 'LEMBUR' | 'OFFLINE' | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [updatingVisibility, setUpdatingVisibility] = useState(false);

  const [uploadingSig, setUploadingSig] = useState(false);
  const [sigError, setSigError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiRequest<DoctorAvailabilityResponse>('/api/doctor/availability');
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load Doctor Workspace overview.');
      return;
    }
    setData(res.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const applyAvailability = async (nextStatus: 'ONLINE' | 'LEMBUR' | 'OFFLINE') => {
    setUpdatingStatus(true);
    setActionError(null);
    setStatusNotice(null);
    const res = await apiRequest<{
      availabilityStatus: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
      alertSuppressedByCooldown: boolean;
      notificationsSent: number;
      note?: string | null;
    }>('/api/doctor/availability', {
      method: 'PATCH',
      body: JSON.stringify({ availabilityStatus: nextStatus }),
    });
    setUpdatingStatus(false);
    setPendingStatus(null);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not update availability status.';
      setActionError(msg);
      if (res.status === 429) {
        toast.warning('Availability cooldown active', msg);
      } else {
        toast.error('Availability update failed', msg);
      }
      return;
    }
    const details = res.data.alertSuppressedByCooldown
      ? 'Availability updated. Duplicate Doctor Online notifications were suppressed by the 4-hour cooldown.'
      : res.data.notificationsSent > 0
        ? `Availability updated. Sent ${res.data.notificationsSent} Doctor Online alert(s).`
        : res.data.note ?? `Availability updated to ${res.data.availabilityStatus}.`;
    setStatusNotice(details);
    if (res.data.alertSuppressedByCooldown) {
      toast.warning('Status updated (cooldown active)', details);
    } else {
      toast.success('Availability updated', details);
    }
    await load();
  };

  const handleStatusClick = (target: 'ONLINE' | 'LEMBUR' | 'OFFLINE') => {
    if (!data || updatingStatus || target === data.availabilityStatus) return;
    if (target === 'OFFLINE' && data.activeChatCount > 0) {
      setPendingStatus('OFFLINE');
      return;
    }
    void applyAvailability(target);
  };

  const handleToggleOnlineVisibility = async () => {
    if (!data || updatingVisibility) return;
    const nextValue = !(data.showOnlineIndicator ?? true);
    setUpdatingVisibility(true);
    setActionError(null);
    setStatusNotice(null);
    const res = await apiRequest<{ showOnlineIndicator: boolean }>(
      '/api/doctor/workspace/online-visibility',
      {
        method: 'PATCH',
        body: JSON.stringify({ showOnlineIndicator: nextValue }),
      },
    );
    setUpdatingVisibility(false);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not update online indicator visibility.';
      setActionError(msg);
      if (res.status === 429) {
        toast.warning('Rate limit reached', msg);
      } else {
        toast.error('Visibility update failed', msg);
      }
      return;
    }
    setData((prev) =>
      prev ? { ...prev, showOnlineIndicator: res.data!.showOnlineIndicator } : prev,
    );
    const visMessage = res.data.showOnlineIndicator
      ? 'Online badge and Notify alerts are now visible to signed-in patients.'
      : 'Online badge and Notify alerts are now hidden. Patients can still start Live Consultations while you are accepting sessions.';
    setStatusNotice(visMessage);
    toast.success('Visibility updated', visMessage);
  };

  const handleSignatureChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setSigError(null);
    setStatusNotice(null);

    if (!ALLOWED_MIME.has(file.type)) {
      setSigError('Upload a PNG, JPEG, or WebP signature image (SVG/HTML files are blocked).');
      return;
    }
    if (file.size > MAX_SIGNATURE_BYTES) {
      setSigError('Signature image must be 2 MB or smaller.');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    setUploadingSig(true);
    const res = await apiRequest<{ signatureUrl: string }>('/api/doctor/signature', {
      method: 'POST',
      body: formData,
    });
    setUploadingSig(false);
    if (!res.ok || !res.data) {
      setSigError(res.message ?? 'Signature upload failed validation.');
      return;
    }
    setStatusNotice('Handwritten signature updated as an EXIF-stripped .webp stamp.');
    await load();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-28" label="Loading overview cards" />
        <LoadingSkeleton heightClass="h-44" label="Loading availability controls" />
      </div>
    );
  }

  if (error || !data) {
    return <ApiErrorBanner message={error ?? 'Error loading overview.'} onRetry={() => void load()} />;
  }

  const loadPercent = Math.min(100, (data.activeChatCount / data.maxActiveChats) * 100);

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <DoctorStatusBadge
                status={data.effectiveStatus}
                activeChatCount={data.activeChatCount}
                maxActiveChats={data.maxActiveChats}
              />
            </div>
            <h1 className="mt-3 font-display text-2xl font-bold text-cf-ink">{data.fullName}</h1>
            <p className="mt-0.5 text-sm text-cf-muted">
              {data.specialtyName} ·{' '}
              <span className="font-mono text-xs tabular-nums">
                STR {data.strNumber} · SIP {data.sipNumber}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/chats"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
            >
              <MessageSquareHeart className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open 5-Chat Inbox</span>
            </Link>
            <Link
              href="/calendar"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Manage Calendar</span>
            </Link>
          </div>
        </div>
      </section>

      {statusNotice ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-4 py-3 text-xs font-semibold text-[#14532D]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      ) : null}
      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {/* Top KPI summary cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <p className="text-xs font-semibold text-cf-muted">Active Live Consultations</p>
          <p
            data-testid="doctor-active-load-meter"
            className="mt-2 font-mono text-2xl font-bold text-cf-ink tabular-nums"
          >
            {data.activeChatCount} / {data.maxActiveChats}
          </p>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-pill bg-slate-200">
            <div
              className={`h-full rounded-pill transition-all duration-base ${
                data.isBusy ? 'bg-[#DC2626]' : 'bg-[#0F2942]'
              }`}
              style={{ width: `${loadPercent}%` }}
            />
          </div>
          <p className="mt-2 text-[11px] text-cf-muted">
            Slot releases immediately when you confirm finished (DOCTOR_CLOSE_PENDING).
          </p>
        </div>

        <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <p className="text-xs font-semibold text-cf-muted">Pending Appointment Requests</p>
          <p className="mt-2 font-mono text-2xl font-bold text-cf-ink tabular-nums">
            {data.pendingAppointmentRequests}
          </p>
          <Link
            href="/calendar"
            className="mt-2 inline-block text-xs font-semibold text-cf-navy no-underline hover:text-cf-ink"
          >
            Review incoming queue
          </Link>
        </div>

        <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <p className="text-xs font-semibold text-cf-muted">11:30–13:00 WIB Break</p>
          <p className="mt-2 font-display text-xl font-bold text-cf-ink">
            {data.breakBlocked ? 'Blocked' : 'Open'}
          </p>
          <Link
            href="/calendar"
            className="mt-2 inline-block text-xs font-semibold text-cf-navy no-underline hover:text-cf-ink"
          >
            Toggle break window
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Availability controls */}
        <ScrollReveal3D index={0}>
        <section className="cf-card-interactive rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <h2 className="font-display text-base font-bold text-cf-ink">
            Live Consultation Availability Toggle
          </h2>
          <p className="mt-1 text-xs text-cf-muted">
            Switching from Offline to Online or After-Hours notifies opted-in followers (4-hour
            cooldown per doctor). After-hours mode always charges the normal fee and never opens
            clinic appointment slots outside 09:00–16:00 WIB.
          </p>

          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Doctor availability mode">
            {(
              [
                { key: 'ONLINE', label: 'Online' },
                { key: 'LEMBUR', label: 'Online (After-Hours)' },
                { key: 'OFFLINE', label: 'Offline' },
              ] as const
            ).map((opt) => {
              const active = data.availabilityStatus === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  disabled={updatingStatus}
                  aria-pressed={active}
                  data-testid={`doctor-avail-${opt.key}`}
                  onClick={() => handleStatusClick(opt.key)}
                  className={`rounded-pill border px-4 py-2 text-xs font-semibold transition-colors duration-micro disabled:opacity-60 ${
                    active
                      ? opt.key === 'LEMBUR'
                        ? 'border-[#F5C690] bg-cf-apricot text-cf-umber'
                        : opt.key === 'ONLINE'
                          ? 'border-[#86EFAC] bg-[#DCFCE7] text-[#14532D]'
                          : 'border-slate-400 bg-slate-200 text-slate-800'
                      : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-cf-border bg-white px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-cf-ink">
                Show Online status to patients
              </p>
              <p className="mt-0.5 text-[11px] text-cf-muted">
                When off, your Online badge and Notify button are hidden and online alerts are paused.
                Signed-in patients can still start a Live Consultation while you are accepting sessions.
              </p>
            </div>
            <ToggleSwitch
              checked={data.showOnlineIndicator ?? true}
              onChange={() => void handleToggleOnlineVisibility()}
              ariaLabel="Show Online status to patients"
              testId="doctor-online-visibility-toggle"
              disabled={updatingVisibility}
            />
          </div>

          {data.activeChatCount > 0 ? (
            <p className="mt-3 flex items-start gap-1.5 text-[11px] text-cf-umber">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                You currently have {data.activeChatCount} active chat(s). Switching Offline pauses
                new requests but existing paid consultations must still be completed.
              </span>
            </p>
          ) : null}
        </section>
        </ScrollReveal3D>

        {/* Handwritten signature .webp upload card */}
        <ScrollReveal3D index={1}>
        <section className="cf-card-interactive rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <h2 className="font-display text-base font-bold text-cf-ink">
            Handwritten Signature Stamp (.webp)
          </h2>
          <p className="mt-1 text-xs text-cf-muted">
            Optional PNG, JPEG, or WebP signature (max 2 MB, EXIF-stripped &amp; stored privately).
            Rendered alongside your STR/SIP snapshot on issued E-Prescriptions.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-4">
            <div className="flex h-20 w-44 items-center justify-center rounded-md border border-dashed border-cf-border-strong bg-white p-2">
              {data.signatureUrl ? (
                <img
                  src={data.signatureUrl}
                  alt="Uploaded doctor handwritten signature stamp"
                  className="max-h-16 max-w-full object-contain"
                />
              ) : (
                <span className="text-[11px] text-cf-muted">Typed STR/SIP stamp active</span>
              )}
            </div>

            <div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => void handleSignatureChange(e)}
              />
              <button
                type="button"
                disabled={uploadingSig}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-60"
              >
                {uploadingSig ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{data.signatureUrl ? 'Replace Signature' : 'Upload Signature'}</span>
              </button>
            </div>
          </div>

          {sigError ? (
            <div className="mt-3">
              <ValidationErrorBanner message={sigError} />
            </div>
          ) : null}
        </section>
        </ScrollReveal3D>
      </div>

      <CrudConfirmModal
        open={pendingStatus === 'OFFLINE'}
        mode="clinical"
        title="Switch Availability to Offline?"
        description={`You currently have ${data.activeChatCount} active live consultation(s). Switching Offline blocks new requests, but you must still finish all already-paid consultations.`}
        confirmLabel="Confirm Switch Offline"
        loading={updatingStatus}
        onConfirm={() => void applyAvailability('OFFLINE')}
        onCancel={() => setPendingStatus(null)}
      />
    </div>
  );
}
