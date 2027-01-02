'use client';

import { pinSchema } from '@clinic-fourteens/shared';
import { CheckCircle2, KeyRound, Laptop, LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { PasswordInput } from '@/components/ui/PasswordInput';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest, type AuthUser, type DeviceSessionItem } from '@/lib/auth-api';

export default function AccountSecurityPage() {
  const router = useRouter();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [apiError, setApiError] = useState('');
  const [validationError, setValidationError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [profile, setProfile] = useState<AuthUser | null>(null);
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [pin, setPin] = useState('');
  const [pinModalAction, setPinModalAction] = useState<'save' | 'disable' | null>(null);
  const [submittingPin, setSubmittingPin] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState<DeviceSessionItem | 'others' | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setApiError('');
    setUnauthorized(false);
    const [meRes, devRes] = await Promise.all([
      apiRequest<{ user: AuthUser }>('/api/auth/me'),
      apiRequest<{ items: DeviceSessionItem[] }>('/api/account/devices'),
    ]);

    if (meRes.status === 401 || devRes.status === 401) {
      setUnauthorized(true);
      setLoading(false);
      return;
    }
    if (!meRes.ok || !devRes.ok || !meRes.data?.user || !devRes.data?.items) {
      setApiError(meRes.message ?? devRes.message ?? 'Unable to load security settings.');
      setLoading(false);
      return;
    }
    setProfile(meRes.data.user);
    setDevices(devRes.data.items);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handlePrepareSavePin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError('');
    setSuccessMsg('');
    if (!currentPassword) {
      setValidationError('Enter your current password to modify your login PIN.');
      return;
    }
    if (!pinSchema.safeParse(pin).success) {
      setValidationError('Login PIN must be exactly 6 numeric digits.');
      return;
    }
    setPinModalAction('save');
  };

  const handlePrepareDisablePin = () => {
    setValidationError('');
    setSuccessMsg('');
    if (!currentPassword) {
      setValidationError('Enter your current password to disable your login PIN.');
      return;
    }
    setPinModalAction('disable');
  };

  const handleCommitPinAction = async () => {
    if (!pinModalAction) return;
    setSubmittingPin(true);
    const res =
      pinModalAction === 'save'
        ? await apiRequest<{ hasPin: boolean; message: string }>('/api/account/pin', {
            method: 'POST',
            body: JSON.stringify({ currentPassword, pin }),
          })
        : await apiRequest<{ hasPin: boolean; message: string }>('/api/account/pin', {
            method: 'DELETE',
            body: JSON.stringify({ currentPassword }),
          });
    setSubmittingPin(false);
    setPinModalAction(null);

    if (!res.ok) {
      const msg = res.message ?? 'Could not update login PIN.';
      setValidationError(msg);
      toast.error('PIN update failed', msg);
      return;
    }

    const okMsg = res.data?.message ?? 'Security preferences updated.';
    setCurrentPassword('');
    setPin('');
    setSuccessMsg(okMsg);
    toast.success(
      pinModalAction === 'disable' ? 'Login PIN disabled' : 'Login PIN updated',
      okMsg,
    );
    await loadData();
  };

  const handleCommitRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    const isAllOthers = revokeTarget === 'others';
    const revokedCount = isAllOthers ? devices.filter((d) => !d.isCurrentDevice).length : 1;
    const deviceLabel = !isAllOthers ? revokeTarget.deviceLabel : '';
    const res = isAllOthers
      ? await apiRequest<{ ok: boolean }>('/api/account/devices', { method: 'DELETE' })
      : await apiRequest<{ ok: boolean; revokedCurrent: boolean }>(
          `/api/account/devices/${revokeTarget.id}`,
          { method: 'DELETE' },
        );
    setRevoking(false);
    const targetWasCurrent = !isAllOthers && revokeTarget.isCurrentDevice;
    setRevokeTarget(null);

    if (!res.ok) {
      const msg = res.message ?? 'Could not sign out the selected device.';
      setValidationError(msg);
      toast.error('Session revocation failed', msg);
      return;
    }

    if (targetWasCurrent) {
      toast.info('Signed out', 'This device session has been revoked.');
      router.replace('/login');
      router.refresh();
      return;
    }

    const okMsg = isAllOthers
      ? `Signed out ${revokedCount} other active device session${revokedCount === 1 ? '' : 's'}.`
      : `Revoked session on ${deviceLabel || 'selected device'}.`;
    setSuccessMsg(okMsg);
    toast.success(isAllOthers ? 'Other devices signed out' : 'Device session revoked', okMsg);
    await loadData();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-56" label="Loading PIN security settings" />
        <LoadingSkeleton heightClass="h-64" label="Loading active login devices" />
      </div>
    );
  }

  if (unauthorized) {
    return (
      <PermissionGuardState
        action={
          <Link
            href="/login?next=/account/security"
            className="inline-flex rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy"
          >
            Sign In
          </Link>
        }
      />
    );
  }

  if (apiError || !profile) {
    return <ApiErrorBanner message={apiError || 'Unable to load security settings.'} onRetry={() => void loadData()} />;
  }

  const otherDeviceCount = devices.filter((d) => !d.isCurrentDevice).length;

  return (
    <div className="space-y-6">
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

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-cf-cyan text-cf-navy">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-cf-ink">
                Optional 6-Digit Login PIN
              </h2>
              <p className="text-xs text-cf-muted">
                Hashed separately with Argon2id. Locks for 30 minutes after 5 consecutive failures.
              </p>
            </div>
          </div>
          <span
            className={`rounded-pill px-2.5 py-0.5 text-xs font-semibold ${
              profile.hasPin ? 'bg-[#DCFCE7] text-[#14532D]' : 'bg-cf-cyan text-cf-navy'
            }`}
          >
            {profile.hasPin ? 'PIN Enabled' : 'PIN Disabled'}
          </span>
        </div>

        <form className="mt-4 space-y-4" onSubmit={handlePrepareSavePin} noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pin-current-password" className="block text-xs font-semibold text-cf-ink">
                Current password
              </label>
              <PasswordInput
                id="pin-current-password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Verify current password"
              />
            </div>
            <div>
              <label htmlFor="pin-new-value" className="block text-xs font-semibold text-cf-ink">
                {profile.hasPin ? 'New 6-digit PIN' : 'Set 6-digit PIN'}
              </label>
              <input
                id="pin-new-value"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="off"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                placeholder="000000"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm tracking-[0.25em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            {profile.hasPin ? (
              <button
                type="button"
                onClick={handlePrepareDisablePin}
                className="rounded-pill border border-cf-danger/40 bg-white px-4 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]/60"
              >
                Disable PIN
              </button>
            ) : null}
            <button
              type="submit"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              {profile.hasPin ? 'Update Login PIN' : 'Enable Login PIN'}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-cf-cyan text-cf-navy">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-cf-ink">
                Active Login Devices
              </h2>
              <p className="text-xs text-cf-muted">
                Review every active browser session and revoke unfamiliar devices immediately.
              </p>
            </div>
          </div>
          {otherDeviceCount > 0 ? (
            <button
              type="button"
              onClick={() => setRevokeTarget('others')}
              className="inline-flex items-center gap-1.5 rounded-pill border border-cf-danger/40 bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]/60"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out All Other Devices</span>
            </button>
          ) : null}
        </div>

        {devices.length === 0 ? (
          <EmptyState
            icon={<Laptop className="h-5 w-5" aria-hidden="true" />}
            title="No active device sessions"
            description="Your signed-in browsers will appear here."
          />
        ) : (
          <ul className="space-y-3">
            {devices.map((device) => (
              <li
                key={device.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-cf-border bg-white p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Laptop className="h-4 w-4 shrink-0 text-cf-navy" aria-hidden="true" />
                    <span className="text-sm font-semibold text-cf-ink">{device.deviceLabel}</span>
                    {device.isCurrentDevice ? (
                      <span className="rounded-pill bg-cf-sky px-2 py-0.5 text-[11px] font-semibold text-cf-navy">
                        Current Device
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 font-mono text-xs text-cf-muted tabular-nums">
                    IP {device.maskedIp} · Signed in {device.loginAtWib}
                  </p>
                  <p className="font-mono text-[11px] text-cf-muted tabular-nums">
                    Last active {device.lastActiveAtWib}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setRevokeTarget(device)}
                  className="shrink-0 self-start rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-danger transition-colors duration-micro hover:bg-[#FEE2E2]/60 sm:self-center"
                >
                  Sign Out This Device
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <CrudConfirmModal
        open={pinModalAction !== null}
        mode={pinModalAction === 'disable' ? 'destructive' : 'routine'}
        title={pinModalAction === 'disable' ? 'Disable login PIN?' : 'Save optional login PIN?'}
        description={
          pinModalAction === 'disable'
            ? 'You will need your full email and password for every sign-in until a PIN is enabled again.'
            : 'Your 6-digit PIN will be hashed separately with Argon2id for quick device sign-in.'
        }
        impactSummary={[
          'Protected by 5-attempt 30-minute lockout policy',
          'Password remains required for security changes',
        ]}
        confirmLabel={pinModalAction === 'disable' ? 'Disable PIN' : 'Confirm PIN'}
        loading={submittingPin}
        onConfirm={handleCommitPinAction}
        onCancel={() => setPinModalAction(null)}
      />

      <CrudConfirmModal
        open={revokeTarget !== null}
        mode="destructive"
        title={
          revokeTarget === 'others'
            ? 'Sign out all other devices?'
            : 'Revoke this device session?'
        }
        description={
          revokeTarget === 'others'
            ? `This will immediately revoke ${otherDeviceCount} other active session(s).`
            : `Subsequent requests from "${revokeTarget?.deviceLabel ?? ''}" will fail immediately with 401 Unauthorized.`
        }
        confirmLabel="Revoke Session"
        loading={revoking}
        onConfirm={handleCommitRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
