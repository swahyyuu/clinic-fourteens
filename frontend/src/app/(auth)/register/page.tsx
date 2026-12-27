import Link from 'next/link';
import { AuthSplitShell } from '@/components/layout/AuthSplitShell';

export default function RegisterPage() {
  return (
    <AuthSplitShell
      title="Create your patient account"
      subtitle="Registration verifies your email with a 6-digit code and records UU PDP privacy consent."
    >
      <form className="space-y-4">
        <div>
          <label htmlFor="reg-name" className="block text-xs font-semibold text-cf-ink">
            Full name
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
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
            autoComplete="tel"
            placeholder="+62 812..."
            className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>
        <label className="flex items-start gap-2 text-xs text-cf-muted">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#0F2942]" />
          <span>I accept the UU PDP Privacy Policy, Terms of Service, and Paid Finality Policy.</span>
        </label>
        <button
          type="button"
          className="w-full rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
        >
          Send Verification Code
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
