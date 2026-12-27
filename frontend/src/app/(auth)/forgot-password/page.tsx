import Link from 'next/link';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';

export default function ForgotPasswordPage() {
  return (
    <AuthSplitShell
      title="Reset your password"
      subtitle="We will send a 6-digit verification code if the email matches an active Clinic Fourteens account."
    >
      <form className="space-y-4">
        <div>
          <label htmlFor="reset-email" className="block text-xs font-semibold text-cf-ink">
            Registered email address
          </label>
          <input
            id="reset-email"
            type="email"
            autoComplete="email"
            placeholder="name@example.com"
            className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>
        <button
          type="button"
          className="w-full rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
        >
          Send Reset Code
        </button>
      </form>
      <p className="mt-6 text-center text-xs text-cf-muted">
        Remembered your password?{' '}
        <Link href="/login" className="font-semibold text-cf-navy hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthSplitShell>
  );
}
