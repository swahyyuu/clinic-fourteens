'use client';

import {
  isSafeRelativeRedirect,
  otpCodeSchema,
  pinSchema,
} from '@clinic-fourteens/shared';
import { ArrowLeft, CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';
import { LoadingSkeleton, ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';

type LoginStep = 'credentials' | 'pin' | 'forgot-pin-request' | 'forgot-pin-reset';

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawNext = searchParams.get('next');
  const safeNext = isSafeRelativeRedirect(rawNext) ? rawNext : '/account/profile';

  const [step, setStep] = useState<LoginStep>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [pinChallengeToken, setPinChallengeToken] = useState('');
  const [challengeRemaining, setChallengeRemaining] = useState(0);

  const [otpCode, setOtpCode] = useState('');
  const [newPin, setNewPin] = useState('');
  const [notice, setNotice] = useState('');

  const [error, setError] = useState('');
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then((user) => {
      if (!active || !user) return;
      if (user.role === 'CUSTOMER' || user.role === 'DOCTOR') {
        router.replace(safeNext);
      } else {
        router.replace('/');
      }
    });
    return () => {
      active = false;
    };
  }, [router, safeNext]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  useEffect(() => {
    if (step !== 'pin' || challengeRemaining <= 0) return;
    const timer = window.setInterval(() => {
      setChallengeRemaining((prev) => {
        if (prev <= 1) {
          setPinChallengeToken('');
          setPin('');
          setError('PIN verification expired. Sign in again with your email and password.');
          setStep('credentials');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step, challengeRemaining]);

  const clearChallengeAndReset = (nextStep: LoginStep = 'credentials') => {
    setPinChallengeToken('');
    setPin('');
    setChallengeRemaining(0);
    setOtpCode('');
    setNewPin('');
    setError('');
    setStep(nextStep);
  };

  const routeAfterLogin = (user: AuthUser) => {
    if (user.role === 'CUSTOMER' || user.role === 'DOCTOR') {
      router.push(safeNext);
    } else {
      router.push('/');
    }
    router.refresh();
  };

  const handleCredentialsSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (lockoutSeconds > 0) return;
    setError('');
    setNotice('');
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter your registered email address.');
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    const res = await apiRequest<{
      user?: AuthUser;
      requiresPin?: boolean;
      pinChallengeToken?: string;
      expiresInSeconds?: number;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: normalizedEmail, password }),
    });
    setSubmitting(false);

    if (res.status === 429 && res.retryAfterSeconds) {
      setLockoutSeconds(res.retryAfterSeconds);
      setError(res.message ?? 'Too many failed attempts. Please wait before trying again.');
      return;
    }

    if (!res.ok) {
      setError(res.message ?? 'Invalid email or password');
      return;
    }

    if (res.data?.requiresPin && res.data.pinChallengeToken) {
      setPinChallengeToken(res.data.pinChallengeToken);
      setChallengeRemaining(res.data.expiresInSeconds ?? 300);
      setPin('');
      setStep('pin');
      return;
    }

    if (res.data?.user) {
      routeAfterLogin(res.data.user);
    }
  };

  const handleVerifyPin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (lockoutSeconds > 0) return;
    setError('');

    const parsedPin = pinSchema.safeParse(pin);
    if (!parsedPin.success) {
      setError('PIN must be exactly 6 numeric digits.');
      return;
    }

    setSubmitting(true);
    const res = await apiRequest<{ user: AuthUser }>('/api/auth/login/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pinChallengeToken, pin }),
    });
    setSubmitting(false);

    if (res.status === 429 && res.retryAfterSeconds) {
      setLockoutSeconds(res.retryAfterSeconds);
      clearChallengeAndReset('credentials');
      setError(res.message ?? 'Too many failed PIN attempts. Please wait before trying again.');
      return;
    }

    if (!res.ok || !res.data?.user) {
      setError(res.message ?? 'Invalid or expired 6-digit PIN.');
      return;
    }

    setPinChallengeToken('');
    setPin('');
    routeAfterLogin(res.data.user);
  };

  const handleForgotPinRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setNotice('');
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter your registered email address.');
      return;
    }
    setSubmitting(true);
    const res = await apiRequest<{ message: string }>('/api/auth/forgot-pin', {
      method: 'POST',
      body: JSON.stringify({ email: normalizedEmail }),
    });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.message ?? 'Unable to send PIN reset code.');
      return;
    }
    setEmail(normalizedEmail);
    setNotice(res.data?.message ?? 'If an account matches that email, a 6-digit reset code has been sent.');
    setStep('forgot-pin-reset');
  };

  const handleResetPinSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const parsedCode = otpCodeSchema.safeParse(otpCode);
    if (!parsedCode.success) {
      setError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    const parsedPin = pinSchema.safeParse(newPin);
    if (!parsedPin.success) {
      setError('New PIN must be exactly 6 numeric digits.');
      return;
    }
    setSubmitting(true);
    const res = await apiRequest<{ message: string }>('/api/auth/reset-pin', {
      method: 'POST',
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        code: otpCode,
        newPin,
      }),
    });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.message ?? 'Unable to reset login PIN.');
      return;
    }
    setLockoutSeconds(0);
    setOtpCode('');
    setNewPin('');
    setNotice(res.data?.message ?? 'Login PIN updated. Sign in with your email, password, and new PIN.');
    setStep('credentials');
  };

  return (
    <div className="space-y-4">
      {notice ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-cf-border-strong bg-[#DCFCE7] px-3.5 py-2.5 text-xs text-[#14532D]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      {error ? <ValidationErrorBanner id="login-error" message={error} /> : null}

      {lockoutSeconds > 0 ? (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-md border border-[#F59E0B]/50 bg-[#FEF3C7] px-3.5 py-2.5 text-xs font-medium text-[#78350F]"
        >
          Sign-in temporarily locked. Try again in{' '}
          <span className="font-mono font-semibold tabular-nums">{formatCountdown(lockoutSeconds)}</span>.
        </div>
      ) : null}

      {step === 'credentials' ? (
        <form className="space-y-4" onSubmit={(e) => void handleCredentialsSubmit(e)} noValidate>
          <div>
            <label htmlFor="login-email" className="block text-xs font-semibold text-cf-ink">
              Email address
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className="block text-xs font-semibold text-cf-ink">
                Password
              </label>
              <Link href="/forgot-password" className="text-xs font-semibold text-cf-navy hover:underline">
                Forgot password?
              </Link>
            </div>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || lockoutSeconds > 0}
            className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>Sign In</span>
          </button>
        </form>
      ) : null}

      {step === 'pin' ? (
        <form
          className="space-y-4 rounded-lg border border-cf-border-strong bg-cf-cyan/30 p-5"
          onSubmit={(e) => void handleVerifyPin(e)}
          noValidate
        >
          <div className="flex items-center gap-2.5 text-cf-navy">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-cf-sky">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h3 className="font-display text-sm font-bold">Verify your 6-digit PIN</h3>
              <p className="text-[11px] text-cf-muted">
                Step 2 of 2 · Expires in{' '}
                <span className="font-mono font-semibold tabular-nums">
                  {formatCountdown(challengeRemaining)}
                </span>
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="login-pin" className="block text-xs font-semibold text-cf-ink">
              6-digit login PIN
            </label>
            <input
              id="login-pin"
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              required
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="000000"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.35em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || lockoutSeconds > 0}
            className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>Verify PIN &amp; Sign In</span>
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <button
              type="button"
              onClick={() => clearChallengeAndReset('credentials')}
              className="inline-flex items-center gap-1 font-semibold text-cf-muted hover:text-cf-navy"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              onClick={() => clearChallengeAndReset('forgot-pin-request')}
              className="font-semibold text-cf-navy hover:underline"
            >
              Forgot PIN? Reset via Email OTP
            </button>
          </div>
        </form>
      ) : null}

      {step === 'forgot-pin-request' ? (
        <form className="space-y-4" onSubmit={(e) => void handleForgotPinRequest(e)} noValidate>
          <p className="text-xs text-cf-muted">
            We will send a 6-digit recovery code to your email so you can set a new 6-digit PIN.
          </p>
          <div>
            <label htmlFor="pin-reset-email" className="block text-xs font-semibold text-cf-ink">
              Email address
            </label>
            <input
              id="pin-reset-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>Send PIN Reset Code</span>
          </button>
          <button
            type="button"
            onClick={() => clearChallengeAndReset('credentials')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-cf-muted hover:text-cf-navy"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to sign in</span>
          </button>
        </form>
      ) : null}

      {step === 'forgot-pin-reset' ? (
        <form className="space-y-4" onSubmit={(e) => void handleResetPinSubmit(e)} noValidate>
          <div>
            <label htmlFor="pin-reset-otp" className="block text-xs font-semibold text-cf-ink">
              6-digit email verification code
            </label>
            <input
              id="pin-reset-otp"
              type="text"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              placeholder="000000"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.35em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <div>
            <label htmlFor="pin-reset-new" className="block text-xs font-semibold text-cf-ink">
              New 6-digit PIN
            </label>
            <input
              id="pin-reset-new"
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoComplete="off"
              required
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="000000"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.35em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>Save New PIN</span>
          </button>
          <button
            type="button"
            onClick={() => clearChallengeAndReset('credentials')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-cf-muted hover:text-cf-navy"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to sign in</span>
          </button>
        </form>
      ) : null}
    </div>
  );
}

export default function LoginPage() {
  return (
    <AuthSplitShell
      title="Sign in to Clinic Fourteens"
      subtitle="Enter your registered email and password. Customers with an optional 6-digit PIN verify it in the next step."
    >
      <Suspense fallback={<LoadingSkeleton heightClass="h-60" label="Loading sign in form" />}>
        <LoginForm />
      </Suspense>
      <p className="mt-6 text-center text-xs text-cf-muted">
        New to Clinic Fourteens?{' '}
        <Link href="/register" className="font-semibold text-cf-navy hover:underline">
          Create an account
        </Link>
      </p>
    </AuthSplitShell>
  );
}
