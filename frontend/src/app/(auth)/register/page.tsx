'use client';

import {
  evaluatePasswordRules,
  indonesianPhoneSchema,
  strongPasswordSchema,
} from '@clinic-fourteens/shared';
import { Check, Loader2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser } from '@/lib/auth-api';

export default function RegisterPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const pwEvaluation = evaluatePasswordRules(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const strengthBarClass =
    pwEvaluation.score <= 2
      ? 'bg-cf-danger'
      : pwEvaluation.score <= 4
        ? 'bg-[#D97706]'
        : 'bg-cf-success';

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then((user) => {
      if (active && user) router.replace('/account/profile');
    });
    return () => {
      active = false;
    };
  }, [router]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      setError('Full name must be between 2 and 100 characters.');
      return;
    }
    const phoneCheck = indonesianPhoneSchema.safeParse(phone);
    if (!phoneCheck.success) {
      setError(phoneCheck.error.issues[0]?.message ?? 'Enter a valid Indonesian phone number.');
      return;
    }
    const pwCheck = strongPasswordSchema.safeParse(password);
    if (!pwCheck.success) {
      setError(pwCheck.error.issues[0]?.message ?? 'Password does not meet security requirements.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password confirmation does not match.');
      return;
    }
    if (!consentAccepted || !adultConfirmed) {
      setError('Please accept the UU PDP privacy consent and adult/guardian confirmation.');
      return;
    }

    setSubmitting(true);
    const normalizedEmail = email.trim().toLowerCase();
    const res = await apiRequest<{ message: string; email: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: trimmedName,
        email: normalizedEmail,
        phone: phoneCheck.data,
        password,
        consentAccepted: true,
        adultOrGuardianConfirmed: true,
      }),
    });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.message ?? 'Unable to complete registration.');
      return;
    }

    router.push(`/verify-email?email=${encodeURIComponent(normalizedEmail)}`);
  };

  return (
    <AuthSplitShell
      title="Create your patient account"
      subtitle="Registration verifies your email with a 6-digit code and records UU PDP privacy consent."
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
        {error ? <ValidationErrorBanner id="register-error" message={error} /> : null}

        <div>
          <label htmlFor="reg-name" className="block text-xs font-semibold text-cf-ink">
            Full name
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Full legal name"
            className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>

        <div>
          <label htmlFor="reg-email" className="block text-xs font-semibold text-cf-ink">
            Email address
          </label>
          <input
            id="reg-email"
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
          <label htmlFor="reg-phone" className="block text-xs font-semibold text-cf-ink">
            Indonesian phone number
          </label>
          <input
            id="reg-phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+62 81234567890"
            className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="reg-password" className="block text-xs font-semibold text-cf-ink">
              Password
            </label>
            <input
              id="reg-password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 10 chars"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <div>
            <label htmlFor="reg-confirm-password" className="block text-xs font-semibold text-cf-ink">
              Confirm password
            </label>
            <input
              id="reg-confirm-password"
              type="password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat password"
              className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
        </div>
        <div className="rounded-md border border-cf-border bg-cf-cyan/30 p-3">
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
              {password.length === 0 ? 'Not entered' : pwEvaluation.label}
            </span>
          </div>
          <div className="mt-1.5 flex gap-1" aria-hidden="true">
            {[1, 2, 3, 4, 5].map((step) => (
              <span
                key={step}
                className={`h-1.5 flex-1 rounded-pill transition-colors duration-micro ${
                  password.length > 0 && step <= pwEvaluation.score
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

        <div className="space-y-2.5 pt-1">
          <label className="flex items-start gap-2.5 text-xs text-cf-muted">
            <input
              id="reg-consent"
              type="checkbox"
              checked={consentAccepted}
              onChange={(e) => setConsentAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#0F2942]"
            />
            <span>
              I accept the UU PDP Privacy Policy, Terms of Service, and Paid Finality Policy (paid
              orders and consultations cannot be cancelled or refunded).
            </span>
          </label>
          <label className="flex items-start gap-2.5 text-xs text-cf-muted">
            <input
              id="reg-adult"
              type="checkbox"
              checked={adultConfirmed}
              onChange={(e) => setAdultConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#0F2942]"
            />
            <span>
              I confirm I am an adult (18+) or acting with parent/guardian authorization per UU PDP
              Pasal 25.
            </span>
          </label>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-60"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          <span>Send Verification Code</span>
        </button>
      </form>
      <p className="mt-6 text-center text-xs text-cf-muted">
        Already registered?{' '}
        <Link href="/login" className="font-semibold text-cf-navy hover:underline">
          Sign in
        </Link>
      </p>
    </AuthSplitShell>
  );
}
