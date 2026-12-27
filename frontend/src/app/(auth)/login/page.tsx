import Link from 'next/link';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';

export default function LoginPage() {
  return (
    <AuthSplitShell
      title="Sign in to Clinic Fourteens"
      subtitle="Use your registered email and password, or your optional 6-digit login PIN on a recognized device."
    >
      <form className="space-y-4">
        <div>
          <label htmlFor="login-email" className="block text-xs font-semibold text-cf-ink">
            Email address
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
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
            placeholder="Enter your password"
            className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>
        <button
          type="button"
          className="w-full rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
        >
          Sign In
        </button>
      </form>
      <p className="mt-6 text-center text-xs text-cf-muted">
        New to Clinic Fourteens?{' '}
        <Link href="/register" className="font-semibold text-cf-navy hover:underline">
          Create an account
        </Link>
      </p>
    </AuthSplitShell>
  );
}
