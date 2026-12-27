'use client';

import { isSafeRelativeRedirect, pinSchema } from '@clinic-fourteens/shared';
import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';
import { LoadingSkeleton, ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawNext = searchParams.get('next');
  const safeNext = isSafeRelativeRedirect(rawNext) ? rawNext : '/account/profile';

  const [mode, setMode] = useState<'password' | 'pin'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter your registered email address.');
      return;
    }

    if (mode === 'pin') {
      const parsedPin = pinSchema.safeParse(pin);
      if (!parsedPin.success) {
        setError('Enter your 6-digit numeric login PIN.');
        return;
      }
    } else if (!password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    const endpoint = mode === 'pin' ? '/api/auth/login-pin' : '/api/auth/login';
    const body =
      mode === 'pin'
        ? { email: normalizedEmail, pin: pin.trim() }
        : { email: normalizedEmail, password };

    const res = await apiRequest<{ user: AuthUser }>(endpoint, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    setSubmitting(false);

    if (!res.ok || !res.data?.user) {
      setError(res.message ?? 'Invalid email or password');
      return;
    }

    const role = res.data.user.role;
    if (role === 'CUSTOMER' || role === 'DOCTOR') {
      router.push(safeNext);
    } else {
      router.push('/');
    }
    router.refresh();
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label="Sign in method"
        className="mb-5 grid grid-cols-2 gap-1 rounded-pill border border-cf-border-strong bg-cf-cyan/40 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'password'}
          onClick={() => {
            setMode('password');
            setError('');
          }}
          className={`rounded-pill px-3 py-1.5 text-xs font-semibold transition-colors duration-micro ${
            mode === 'password' ? 'bg-cf-surface text-cf-navy shadow-card' : 'text-cf-muted hover:text-cf-navy'
          }`}
        >
          Email &amp; Password
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'pin'}
          onClick={() => {
            setMode('pin');
            setError('');
          }}
          className={`rounded-pill px-3 py-1.5 text-xs font-semibold transition-colors duration-micro ${
            mode === 'pin' ? 'bg-cf-surface text-cf-navy shadow-card' : 'text-cf-muted hover:text-cf-navy'
          }`}
        >
          6-Digit PIN
        </button>
      </div>

      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
        {error ? <ValidationErrorBanner id="login-error" message={error} /> : null}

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

        {mode === 'password' ? (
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
        ) : (
          <div>
            <label htmlFor="login-pin" className="block text-xs font-semibold text-cf-ink">
              6-digit login PIN
            </label>
            <input
              id="login-pin"
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoComplete="off"
              required
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
              placeholder="000000"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.35em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
            <p className="mt-1.5 text-[11px] text-cf-muted">
              PIN login locks for 30 minutes after 5 consecutive failed attempts.
            </p>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-60"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          <span>{mode === 'pin' ? 'Sign In with PIN' : 'Sign In'}</span>
        </button>
      </form>
    </div>
  );
}

export default function LoginPage() {
  return (
    <AuthSplitShell
      title="Sign in to Clinic Fourteens"
      subtitle="Use your registered email and password, or your optional 6-digit login PIN on a recognized device."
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
