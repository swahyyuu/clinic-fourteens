'use client';

import { otpCodeSchema } from '@clinic-fourteens/shared';
import { Loader2, MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';
import { LoadingSkeleton, ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser } from '@/lib/auth-api';

function VerifyEmailForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(searchParams.get('email') ?? '');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(60);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then((user) => {
      if (active && user) router.replace('/account/profile');
    });
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setNotice('');

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter the email address used during registration.');
      return;
    }
    const parsedCode = otpCodeSchema.safeParse(code);
    if (!parsedCode.success) {
      setError('Enter the 6-digit numeric verification code.');
      return;
    }

    setSubmitting(true);
    const res = await apiRequest('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ email: normalizedEmail, code: parsedCode.data }),
    });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.message ?? 'Invalid or expired verification code.');
      return;
    }

    router.push('/account/profile');
    router.refresh();
  };

  const handleResend = async () => {
    if (cooldown > 0 || resending) return;
    setError('');
    setNotice('');
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter your email address before requesting a new code.');
      return;
    }
    setResending(true);
    const res = await apiRequest<{ message: string; cooldownSeconds?: number }>(
      '/api/auth/resend-otp',
      {
        method: 'POST',
        body: JSON.stringify({ email: normalizedEmail, purpose: 'REGISTER_VERIFY' }),
      },
    );
    setResending(false);
    if (!res.ok) {
      setError(res.message ?? 'Could not request a new code.');
      return;
    }
    setCooldown(res.data?.cooldownSeconds ?? 60);
    setNotice(res.data?.message ?? 'If an account requires verification, a new code has been sent.');
  };

  return (
    <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
      {error ? <ValidationErrorBanner id="verify-error" message={error} /> : null}
      {notice ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-cf-border-strong bg-cf-cyan/70 px-3.5 py-2.5 text-xs text-cf-navy"
        >
          <MailCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      <div>
        <label htmlFor="verify-email" className="block text-xs font-semibold text-cf-ink">
          Email address
        </label>
        <input
          id="verify-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@example.com"
          className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
        />
      </div>

      <div>
        <label htmlFor="otp-code" className="block text-xs font-semibold text-cf-ink">
          6-digit verification code
        </label>
        <input
          id="otp-code"
          type="text"
          inputMode="numeric"
          maxLength={6}
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
          placeholder="000000"
          className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.35em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-60"
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        <span>Verify &amp; Continue</span>
      </button>

      <div className="flex items-center justify-between pt-1 text-xs">
        <span className="text-cf-muted">Did not receive a code?</span>
        <button
          type="button"
          disabled={cooldown > 0 || resending}
          onClick={() => void handleResend()}
          className="font-semibold text-cf-navy hover:underline disabled:cursor-not-allowed disabled:text-cf-muted disabled:no-underline"
        >
          {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Code'}
        </button>
      </div>
    </form>
  );
}

export default function VerifyEmailPage() {
  return (
    <AuthSplitShell
      title="Verify your email"
      subtitle="Enter the 6-digit verification code sent to your inbox. Codes expire in 10 minutes and invalidate after 5 failed attempts."
    >
      <Suspense fallback={<LoadingSkeleton heightClass="h-48" label="Loading verification form" />}>
        <VerifyEmailForm />
      </Suspense>
      <p className="mt-6 text-center text-xs text-cf-muted">
        <Link href="/login" className="font-semibold text-cf-navy hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthSplitShell>
  );
}
