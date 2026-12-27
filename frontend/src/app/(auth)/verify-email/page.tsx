import Link from 'next/link';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';

export default function VerifyEmailPage() {
  return (
    <AuthSplitShell
      title="Verify your email"
      subtitle="Enter the 6-digit verification code sent to your inbox. Codes expire in 10 minutes."
    >
      <form className="space-y-4">
        <div>
          <label htmlFor="otp-code" className="block text-xs font-semibold text-cf-ink">
            6-digit verification code
          </label>
          <input
            id="otp-code"
            type="text"
            inputMode="numeric"
            maxLength={6}
            placeholder="000000"
            className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-center font-mono text-xl font-semibold tracking-[0.35em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>
        <button
          type="button"
          className="w-full rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
        >
          Verify &amp; Continue
        </button>
      </form>
      <p className="mt-6 text-center text-xs text-cf-muted">
        <Link href="/login" className="font-semibold text-cf-navy hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthSplitShell>
  );
}
