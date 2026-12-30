'use client';

import { otpCodeSchema, strongPasswordSchema } from '@clinic-fourteens/shared';
import { CheckCircle2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleRequestOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter your registered email address.');
      return;
    }

    setSubmitting(true);
    const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: normalizedEmail }),
    });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.message ?? 'Unable to send reset code.');
      return;
    }

    setEmail(normalizedEmail);
    setNotice(
      res.data?.message ??
        'If an active account matches that email, a 6-digit reset code has been sent.',
    );
    setStep('reset');
  };

  const handlePrepareReset = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const parsedCode = otpCodeSchema.safeParse(code);
    if (!parsedCode.success) {
      setError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    const parsedPw = strongPasswordSchema.safeParse(newPassword);
    if (!parsedPw.success) {
      setError(parsedPw.error.issues[0]?.message ?? 'Choose a stronger password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password confirmation does not match.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleCommitReset = async () => {
    setSubmitting(true);
    const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        code: code.trim(),
        newPassword,
      }),
    });
    setSubmitting(false);
    setConfirmOpen(false);

    if (!res.ok) {
      setError(res.message ?? 'Could not reset password.');
      return;
    }

    setNotice(res.data?.message ?? 'Password updated. All other active device sessions were signed out.');
    setStep('done');
  };

  return (
    <AuthSplitShell
      title="Reset your password"
      subtitle="We will send a 6-digit verification code if the email matches an active Clinic Fourteens account."
    >
      {step === 'done' ? (
        <div className="space-y-4 rounded-lg border border-cf-border-strong bg-cf-cyan/50 p-5">
          <div className="flex items-start gap-2.5 text-cf-navy">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-cf-success" aria-hidden="true" />
            <div>
              <p className="font-display text-sm font-bold">Password reset complete</p>
              <p className="mt-1 text-xs text-cf-muted">{notice}</p>
            </div>
          </div>
          <Link
            href="/login"
            className="inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            Continue to Sign In
          </Link>
        </div>
      ) : step === 'request' ? (
        <form className="space-y-4" onSubmit={(e) => void handleRequestOtp(e)} noValidate>
          {error ? <ValidationErrorBanner id="forgot-error" message={error} /> : null}
          <div>
            <label htmlFor="reset-email" className="block text-xs font-semibold text-cf-ink">
              Registered email address
            </label>
            <input
              id="reset-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>Send Reset Code</span>
          </button>
        </form>
      ) : (
        <form className="space-y-4" onSubmit={handlePrepareReset} noValidate>
          {error ? <ValidationErrorBanner id="reset-error" message={error} /> : null}
          {notice ? (
            <div role="status" className="rounded-md border border-cf-border bg-cf-cyan/60 px-3.5 py-2.5 text-xs text-cf-navy">
              {notice}
            </div>
          ) : null}

          <div>
            <label htmlFor="reset-code" className="block text-xs font-semibold text-cf-ink">
              6-digit verification code
            </label>
            <input
              id="reset-code"
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
              placeholder="000000"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.35em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <div>
            <label htmlFor="reset-new-password" className="block text-xs font-semibold text-cf-ink">
              New password
            </label>
            <input
              id="reset-new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 10 chars, upper, lower, number, symbol"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <div>
            <label htmlFor="reset-confirm-password" className="block text-xs font-semibold text-cf-ink">
              Confirm new password
            </label>
            <input
              id="reset-confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat new password"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <button
            type="submit"
            className="w-full rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
          >
            Update Password
          </button>
        </form>
      )}

      <CrudConfirmModal
        open={confirmOpen}
        mode="routine"
        title="Confirm password reset"
        description="Saving your new password will immediately sign out all other tracked device sessions."
        impactSummary={[
          `Account: ${email}`,
          'All other active login devices will be revoked immediately',
        ]}
        confirmLabel="Confirm Reset"
        loading={submitting}
        onConfirm={handleCommitReset}
        onCancel={() => setConfirmOpen(false)}
      />

      <p className="mt-6 text-center text-xs text-cf-muted">
        Remembered your password?{' '}
        <Link href="/login" className="font-semibold text-cf-navy hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthSplitShell>
  );
}
