'use client';

import {
  emailChangeConfirmSchema,
  emailChangeRequestSchema,
  evaluatePasswordRules,
  indonesianPhoneSchema,
  otpCodeSchema,
  passwordChangeSchema,
  phoneChangeRequestSchema,
} from '@clinic-fourteens/shared';
import { Check, CheckCircle2, KeyRound, Mail, Phone, ShieldAlert, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, type AuthUser } from '@/lib/auth-api';

interface ProfileSecuritySectionsProps {
  profile: AuthUser;
  onProfileUpdated: (next: AuthUser) => void;
}

type PendingModalState =
  | null
  | { kind: 'email-request' }
  | { kind: 'email-confirm' }
  | { kind: 'phone-request' }
  | { kind: 'phone-confirm' }
  | { kind: 'password-change' };

function useCooldownTimer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (seconds <= 0) return;
    const id = window.setInterval(() => {
      setSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [seconds]);
  return [seconds, setSeconds] as const;
}

export function ProfileSecuritySections({
  profile,
  onProfileUpdated,
}: ProfileSecuritySectionsProps) {
  // Change Email state
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [emailPendingTarget, setEmailPendingTarget] = useState<string | null>(null);
  const [emailError, setEmailError] = useState('');
  const [emailSuccess, setEmailSuccess] = useState('');
  const [emailCooldown, setEmailCooldown] = useCooldownTimer();

  // Change Phone state
  const [phoneCurrentPassword, setPhoneCurrentPassword] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [phoneOtpCode, setPhoneOtpCode] = useState('');
  const [phonePendingTarget, setPhonePendingTarget] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState('');
  const [phoneSuccess, setPhoneSuccess] = useState('');
  const [phoneCooldown, setPhoneCooldown] = useCooldownTimer();

  // Change Password state
  const [pwCurrentPassword, setPwCurrentPassword] = useState('');
  const [pwNewPassword, setPwNewPassword] = useState('');
  const [pwConfirmPassword, setPwConfirmPassword] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwSuccess, setPwSuccess] = useState('');

  const [pendingModal, setPendingModal] = useState<PendingModalState>(null);
  const [busy, setBusy] = useState(false);

  const pwEvaluation = evaluatePasswordRules(pwNewPassword);
  const passwordsMatch = pwConfirmPassword.length > 0 && pwNewPassword === pwConfirmPassword;
  const strengthBarClass =
    pwEvaluation.score <= 2
      ? 'bg-cf-danger'
      : pwEvaluation.score <= 4
        ? 'bg-[#D97706]'
        : 'bg-cf-success';

  const extractRetryAfter = (res: {
    status: number;
    retryAfterSeconds?: number;
    data?: unknown;
  }): number => {
    if (typeof res.retryAfterSeconds === 'number' && res.retryAfterSeconds > 0) {
      return Math.ceil(res.retryAfterSeconds);
    }
    const body = res.data as { retryAfterSeconds?: unknown } | undefined;
    if (body && typeof body.retryAfterSeconds === 'number' && body.retryAfterSeconds > 0) {
      return Math.ceil(body.retryAfterSeconds);
    }
    return res.status === 429 ? 60 : 0;
  };

  // --- Email handlers ---
  const handlePrepareEmailRequest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEmailError('');
    setEmailSuccess('');
    const parsed = emailChangeRequestSchema.safeParse({
      currentPassword: emailCurrentPassword,
      newEmail,
    });
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message ?? 'Enter your current password and new email.');
      return;
    }
    if (parsed.data.newEmail === profile.email.toLowerCase()) {
      setEmailError('New email address must be different from your current email.');
      return;
    }
    setPendingModal({ kind: 'email-request' });
  };

  const handlePrepareEmailConfirm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEmailError('');
    setEmailSuccess('');
    const target = emailPendingTarget ?? newEmail.trim().toLowerCase();
    const parsed = emailChangeConfirmSchema.safeParse({
      newEmail: target,
      otpCode: emailOtpCode,
    });
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message ?? 'Enter the 6-digit numeric verification code.');
      return;
    }
    setPendingModal({ kind: 'email-confirm' });
  };

  // --- Phone handlers ---
  const handlePreparePhoneRequest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPhoneError('');
    setPhoneSuccess('');
    const parsed = phoneChangeRequestSchema.safeParse({
      currentPassword: phoneCurrentPassword,
      newPhone,
    });
    if (!parsed.success) {
      setPhoneError(parsed.error.issues[0]?.message ?? 'Enter your current password and valid phone number.');
      return;
    }
    const currentCheck = indonesianPhoneSchema.safeParse(profile.phone);
    if (currentCheck.success && parsed.data.newPhone === currentCheck.data) {
      setPhoneError('New phone number must be different from your current number.');
      return;
    }
    setPendingModal({ kind: 'phone-request' });
  };

  const handlePreparePhoneConfirm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPhoneError('');
    setPhoneSuccess('');
    const codeCheck = otpCodeSchema.safeParse(phoneOtpCode);
    if (!codeCheck.success) {
      setPhoneError(codeCheck.error.issues[0]?.message ?? 'Verification code must be exactly 6 digits.');
      return;
    }
    if (!phonePendingTarget) {
      setPhoneError('Request a phone verification code first.');
      return;
    }
    setPendingModal({ kind: 'phone-confirm' });
  };

  // --- Password handler ---
  const handlePreparePasswordChange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPwError('');
    setPwSuccess('');
    const parsed = passwordChangeSchema.safeParse({
      currentPassword: pwCurrentPassword,
      newPassword: pwNewPassword,
      confirmPassword: pwConfirmPassword,
    });
    if (!parsed.success) {
      setPwError(parsed.error.issues[0]?.message ?? 'Check your password requirements and try again.');
      return;
    }
    setPendingModal({ kind: 'password-change' });
  };

  const commitModalAction = async () => {
    if (!pendingModal) return;
    setBusy(true);

    if (pendingModal.kind === 'email-request') {
      const normalized = newEmail.trim().toLowerCase();
      const res = await apiRequest<{
        message: string;
        maskedNewEmail?: string;
        cooldownSeconds?: number;
        retryAfterSeconds?: number;
      }>('/api/account/profile/email/request-otp', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: emailCurrentPassword,
          newEmail: normalized,
        }),
      });
      setBusy(false);
      setPendingModal(null);
      if (!res.ok) {
        const retry = extractRetryAfter(res);
        if (retry > 0) setEmailCooldown(retry);
        setEmailError(res.message ?? 'Could not send email verification code.');
        return;
      }
      setEmailPendingTarget(normalized);
      setEmailCurrentPassword('');
      setEmailOtpCode('');
      setEmailCooldown(res.data?.cooldownSeconds ?? 60);
      setEmailSuccess(
        res.data?.message ??
          'Verification code sent to your new email. A security alert was sent to your current email.',
      );
      return;
    }

    if (pendingModal.kind === 'email-confirm') {
      const target = emailPendingTarget ?? newEmail.trim().toLowerCase();
      const res = await apiRequest<{ profile: AuthUser; message: string }>(
        '/api/account/profile/email/confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            newEmail: target,
            otpCode: emailOtpCode.trim(),
          }),
        },
      );
      setBusy(false);
      setPendingModal(null);
      if (!res.ok || !res.data?.profile) {
        setEmailError(res.message ?? 'Invalid or expired verification code.');
        return;
      }
      onProfileUpdated(res.data.profile);
      setEmailPendingTarget(null);
      setNewEmail('');
      setEmailOtpCode('');
      setEmailSuccess(res.data.message);
      return;
    }

    if (pendingModal.kind === 'phone-request') {
      const parsedPhone = indonesianPhoneSchema.safeParse(newPhone);
      const targetPhone = parsedPhone.success ? parsedPhone.data : newPhone.trim();
      const res = await apiRequest<{
        message: string;
        cooldownSeconds?: number;
        retryAfterSeconds?: number;
      }>('/api/account/profile/phone/request-otp', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: phoneCurrentPassword,
          newPhone: targetPhone,
        }),
      });
      setBusy(false);
      setPendingModal(null);
      if (!res.ok) {
        const retry = extractRetryAfter(res);
        if (retry > 0) setPhoneCooldown(retry);
        setPhoneError(res.message ?? 'Could not send phone verification code.');
        return;
      }
      setPhonePendingTarget(targetPhone);
      setPhoneCurrentPassword('');
      setPhoneOtpCode('');
      setPhoneCooldown(res.data?.cooldownSeconds ?? 60);
      setPhoneSuccess(res.data?.message ?? 'A 6-digit phone verification code has been dispatched.');
      return;
    }

    if (pendingModal.kind === 'phone-confirm') {
      const res = await apiRequest<{ profile: AuthUser; message: string }>(
        '/api/account/profile/phone/confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            newPhone: phonePendingTarget,
            otpCode: phoneOtpCode.trim(),
          }),
        },
      );
      setBusy(false);
      setPendingModal(null);
      if (!res.ok || !res.data?.profile) {
        setPhoneError(res.message ?? 'Invalid or expired verification code.');
        return;
      }
      onProfileUpdated(res.data.profile);
      setPhonePendingTarget(null);
      setNewPhone('');
      setPhoneOtpCode('');
      setPhoneSuccess(res.data.message);
      return;
    }

    // Password change
    const res = await apiRequest<{ ok: boolean; message: string }>(
      '/api/account/profile/password',
      {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: pwCurrentPassword,
          newPassword: pwNewPassword,
          confirmPassword: pwConfirmPassword,
        }),
      },
    );
    setBusy(false);
    setPendingModal(null);
    if (!res.ok) {
      setPwError(res.message ?? 'Unable to update password.');
      return;
    }
    setPwCurrentPassword('');
    setPwNewPassword('');
    setPwConfirmPassword('');
    setPwSuccess(
      res.data?.message ??
        'Password changed successfully. All other active devices have been signed out.',
    );
  };

  const modalCopy = (() => {
    if (!pendingModal) return null;
    if (pendingModal.kind === 'email-request') {
      return {
        title: 'Confirm Email Change Request',
        description:
          'We will send a 6-digit verification code to your new email address and a security alert to your current email.',
        impactSummary: [
          `Current email: ${profile.email}`,
          `New email: ${newEmail.trim().toLowerCase()}`,
          'Current email stays active until you confirm the 6-digit code.',
        ],
        confirmLabel: 'Send Verification Code',
      };
    }
    if (pendingModal.kind === 'email-confirm') {
      return {
        title: 'Confirm Email Address Update',
        description:
          'Updating your email replaces your sign-in address immediately and signs out all other active devices.',
        impactSummary: [
          `New email: ${emailPendingTarget ?? newEmail.trim().toLowerCase()}`,
          'All other active sessions will be signed out.',
        ],
        confirmLabel: 'Update Email',
      };
    }
    if (pendingModal.kind === 'phone-request') {
      return {
        title: 'Confirm Phone Change Request',
        description:
          'We will send a 6-digit verification code to confirm your new Indonesian phone number.',
        impactSummary: [
          `Current phone: ${profile.phone}`,
          `New phone: ${newPhone.trim()}`,
        ],
        confirmLabel: 'Send Verification Code',
      };
    }
    if (pendingModal.kind === 'phone-confirm') {
      return {
        title: 'Confirm Phone Number Update',
        description:
          'Saving your verified phone number will immediately sign out all other active devices.',
        impactSummary: [
          `New phone: ${phonePendingTarget ?? newPhone.trim()}`,
          'All other active sessions will be signed out.',
        ],
        confirmLabel: 'Update Phone Number',
      };
    }
    return {
      title: 'Confirm Password Change',
      description:
        'Your account password will be updated immediately and all other active devices will be signed out.',
      impactSummary: ['This device stays signed in; other devices are revoked.'],
      confirmLabel: 'Update Password',
    };
  })();

  return (
    <div className="space-y-6" data-testid="profile-security-sections">
      {/* 1. Change Email Card */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex items-start gap-2.5">
          <Mail className="mt-0.5 h-5 w-5 shrink-0 text-cf-navy" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-cf-ink">Change Email Address</h2>
            <p className="mt-0.5 text-xs text-cf-muted">
              Current email: <span className="font-mono font-medium text-cf-ink">{profile.email}</span>.
              Completing this change signs out all other active devices.
            </p>
          </div>
        </div>

        {emailSuccess ? (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-xs font-medium text-[#14532D]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{emailSuccess}</span>
          </div>
        ) : null}
        {emailError ? (
          <div className="mt-4">
            <ValidationErrorBanner message={emailError} />
          </div>
        ) : null}

        <form className="mt-4 space-y-4" onSubmit={handlePrepareEmailRequest} noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="email-current-password" className="block text-xs font-semibold text-cf-ink">
                Current password
              </label>
              <input
                id="email-current-password"
                type="password"
                autoComplete="current-password"
                value={emailCurrentPassword}
                onChange={(e) => setEmailCurrentPassword(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            <div>
              <label htmlFor="new-email-input" className="block text-xs font-semibold text-cf-ink">
                New email address
              </label>
              <input
                id="new-email-input"
                type="email"
                autoComplete="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="new.address@example.com"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-cf-muted">
              {emailCooldown > 0
                ? `Resend available in ${emailCooldown}s`
                : 'A 6-digit code will be sent to the new address.'}
            </span>
            <button
              type="submit"
              disabled={emailCooldown > 0}
              data-testid="request-email-otp-btn"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {emailCooldown > 0 ? `Wait ${emailCooldown}s` : 'Request Email Code'}
            </button>
          </div>
        </form>

        {emailPendingTarget ? (
          <form
            className="mt-5 rounded-md border border-cf-border-strong bg-white p-4 space-y-3"
            onSubmit={handlePrepareEmailConfirm}
            noValidate
          >
            <p className="text-xs font-semibold text-cf-ink">
              Enter the 6-digit verification code sent to{' '}
              <span className="font-mono text-cf-navy">{emailPendingTarget}</span>
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="email-otp-code" className="block text-xs font-semibold text-cf-ink">
                  6-digit verification code
                </label>
                <input
                  id="email-otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={emailOtpCode}
                  onChange={(e) => setEmailOtpCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm tracking-widest text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
              <button
                type="submit"
                data-testid="confirm-email-otp-btn"
                className="rounded-pill bg-cf-apricot px-5 py-2.5 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
              >
                Confirm Email Change
              </button>
            </div>
          </form>
        ) : null}
      </section>

      {/* 2. Change Phone Number Card */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex items-start gap-2.5">
          <Phone className="mt-0.5 h-5 w-5 shrink-0 text-cf-navy" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-cf-ink">Change Phone Number</h2>
            <p className="mt-0.5 text-xs text-cf-muted">
              Current number: <span className="font-mono font-medium text-cf-ink tabular-nums">{profile.phone}</span>.
              Completing this change signs out all other active devices.
            </p>
          </div>
        </div>

        {phoneSuccess ? (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-xs font-medium text-[#14532D]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{phoneSuccess}</span>
          </div>
        ) : null}
        {phoneError ? (
          <div className="mt-4">
            <ValidationErrorBanner message={phoneError} />
          </div>
        ) : null}

        <form className="mt-4 space-y-4" onSubmit={handlePreparePhoneRequest} noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="phone-current-password" className="block text-xs font-semibold text-cf-ink">
                Current password
              </label>
              <input
                id="phone-current-password"
                type="password"
                autoComplete="current-password"
                value={phoneCurrentPassword}
                onChange={(e) => setPhoneCurrentPassword(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            <div>
              <label htmlFor="new-phone-input" className="block text-xs font-semibold text-cf-ink">
                New Indonesian phone number
              </label>
              <input
                id="new-phone-input"
                type="text"
                inputMode="numeric"
                autoComplete="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value.replace(/[^0-9+]/g, ''))}
                placeholder="081234567890"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-cf-muted">
              {phoneCooldown > 0
                ? `Resend available in ${phoneCooldown}s`
                : 'A 6-digit verification code will be dispatched to confirm ownership.'}
            </span>
            <button
              type="submit"
              disabled={phoneCooldown > 0}
              data-testid="request-phone-otp-btn"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {phoneCooldown > 0 ? `Wait ${phoneCooldown}s` : 'Request Phone Code'}
            </button>
          </div>
        </form>

        {phonePendingTarget ? (
          <form
            className="mt-5 rounded-md border border-cf-border-strong bg-white p-4 space-y-3"
            onSubmit={handlePreparePhoneConfirm}
            noValidate
          >
            <p className="text-xs font-semibold text-cf-ink">
              Enter the 6-digit verification code for{' '}
              <span className="font-mono text-cf-navy tabular-nums">{phonePendingTarget}</span>
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="phone-otp-code" className="block text-xs font-semibold text-cf-ink">
                  6-digit verification code
                </label>
                <input
                  id="phone-otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={phoneOtpCode}
                  onChange={(e) => setPhoneOtpCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm tracking-widest text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
              <button
                type="submit"
                data-testid="confirm-phone-otp-btn"
                className="rounded-pill bg-cf-apricot px-5 py-2.5 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
              >
                Confirm Phone Change
              </button>
            </div>
          </form>
        ) : null}
      </section>

      {/* 3. Change Password Card */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex items-start gap-2.5">
          <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-cf-navy" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-cf-ink">Change Password</h2>
            <p className="mt-0.5 text-xs text-cf-muted">
              Update your account password. All other active devices will be signed out immediately.
            </p>
          </div>
        </div>

        {pwSuccess ? (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-xs font-medium text-[#14532D]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{pwSuccess}</span>
          </div>
        ) : null}
        {pwError ? (
          <div className="mt-4">
            <ValidationErrorBanner message={pwError} />
          </div>
        ) : null}

        <form className="mt-4 space-y-4" onSubmit={handlePreparePasswordChange} noValidate>
          <div>
            <label htmlFor="pw-current-password" className="block text-xs font-semibold text-cf-ink">
              Current password
            </label>
            <input
              id="pw-current-password"
              type="password"
              autoComplete="current-password"
              value={pwCurrentPassword}
              onChange={(e) => setPwCurrentPassword(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pw-new-password" className="block text-xs font-semibold text-cf-ink">
                New password
              </label>
              <input
                id="pw-new-password"
                type="password"
                autoComplete="new-password"
                value={pwNewPassword}
                onChange={(e) => setPwNewPassword(e.target.value)}
                placeholder="Min 10 chars"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            <div>
              <label htmlFor="pw-confirm-password" className="block text-xs font-semibold text-cf-ink">
                Confirm new password
              </label>
              <input
                id="pw-confirm-password"
                type="password"
                autoComplete="new-password"
                value={pwConfirmPassword}
                onChange={(e) => setPwConfirmPassword(e.target.value)}
                placeholder="Repeat new password"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
          </div>

          {/* Live password checklist & 5-segment strength bar (matches /register) */}
          <div className="rounded-md border border-cf-border bg-cf-cyan/30 p-3" data-testid="profile-password-checklist">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-cf-ink">Password strength</span>
              <span
                className={`font-semibold ${
                  pwEvaluation.score <= 2
                    ? 'text-cf-danger'
                    : pwEvaluation.score <= 4
                      ? 'text-[#B45309]'
                      : 'text-[#15803D]'
                }`}
              >
                {pwNewPassword.length === 0 ? 'Not entered' : pwEvaluation.label}
              </span>
            </div>
            <div className="mt-1.5 flex gap-1" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((step) => (
                <span
                  key={step}
                  className={`h-1.5 flex-1 rounded-pill transition-colors duration-micro ${
                    pwNewPassword.length > 0 && step <= pwEvaluation.score
                      ? strengthBarClass
                      : 'bg-cf-border-strong'
                  }`}
                />
              ))}
            </div>
            <ul className="mt-2.5 grid grid-cols-1 gap-1 text-[11px] sm:grid-cols-2">
              {pwEvaluation.rules.map((rule) => (
                <li
                  key={rule.id}
                  className={`flex items-center gap-1.5 ${
                    rule.passed ? 'font-medium text-[#15803D]' : 'text-cf-muted'
                  }`}
                >
                  {rule.passed ? (
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{rule.label}</span>
                </li>
              ))}
              <li
                className={`flex items-center gap-1.5 ${
                  passwordsMatch ? 'font-medium text-[#15803D]' : 'text-cf-muted'
                }`}
              >
                {passwordsMatch ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>Passwords match</span>
              </li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] text-cf-muted">
              <ShieldAlert className="h-3.5 w-3.5 text-cf-umber" aria-hidden="true" />
              Other active devices will be signed out on completion.
            </span>
            <button
              type="submit"
              data-testid="submit-password-change-btn"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
            >
              Change Password
            </button>
          </div>
        </form>
      </section>

      <CrudConfirmModal
        open={Boolean(pendingModal && modalCopy)}
        mode="customer"
        title={modalCopy?.title ?? 'Confirm Security Change'}
        description={modalCopy?.description ?? ''}
        impactSummary={modalCopy?.impactSummary}
        cautionNotice={
          pendingModal?.kind === 'email-confirm' ||
          pendingModal?.kind === 'phone-confirm' ||
          pendingModal?.kind === 'password-change'
            ? 'For your security, completing this change signs out all other active devices.'
            : undefined
        }
        confirmLabel={modalCopy?.confirmLabel ?? 'Confirm'}
        cancelLabel="Cancel"
        loading={busy}
        onConfirm={commitModalAction}
        onCancel={() => setPendingModal(null)}
      />
    </div>
  );
}
