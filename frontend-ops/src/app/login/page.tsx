'use client';

import { Loader2, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';

const STAFF_ROLES = new Set(['BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER']);

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function OpsLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then((user) => {
      if (active && user && STAFF_ROLES.has(user.role)) {
        router.replace('/overview');
      }
    });
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (lockoutSeconds > 0) return;
    setError('');

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter your registered staff email address.');
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    const res = await apiRequest<{ user?: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: normalizedEmail, password }),
    });
    setSubmitting(false);

    if (res.status === 429 && res.retryAfterSeconds) {
      setLockoutSeconds(res.retryAfterSeconds);
      setError(res.message ?? 'Too many failed attempts. Please wait before trying again.');
      return;
    }

    if (!res.ok || !res.data?.user || !STAFF_ROLES.has(res.data.user.role)) {
      setError(res.message ?? 'Invalid email or password');
      return;
    }

    router.push('/overview');
    router.refresh();
  };

  return (
    <AuthSplitShell
      title="Operations Console Sign In"
      subtitle="Authorized access for Basic Admin, Admin Manager, and Developer roles. Provisioned staff sign in with email and password only."
    >
      <div className="space-y-4">
        <div className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3 py-1 text-xs font-semibold text-cf-navy">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Internal Operations</span>
        </div>

        {error ? <ValidationErrorBanner id="ops-login-error" message={error} /> : null}

        {lockoutSeconds > 0 ? (
          <div
            role="alert"
            aria-live="polite"
            className="rounded-md border border-[#F59E0B]/50 bg-[#FEF3C7] px-3.5 py-2.5 text-xs font-medium text-[#78350F]"
          >
            Sign-in temporarily locked. Try again in{' '}
            <span className="font-mono font-semibold tabular-nums">
              {formatCountdown(lockoutSeconds)}
            </span>
            .
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div>
            <label htmlFor="ops-email" className="block text-xs font-semibold text-cf-ink">
              Work email address
            </label>
            <input
              id="ops-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@clinicfourteens.local"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>

          <div>
            <label htmlFor="ops-password" className="block text-xs font-semibold text-cf-ink">
              Password
            </label>
            <input
              id="ops-password"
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
            <span>Sign In to Console</span>
          </button>
        </form>
      </div>
    </AuthSplitShell>
  );
}
