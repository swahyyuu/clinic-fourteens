import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: '404: This page could not be found.',
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-cf-surface px-4 py-16 text-center">
      <div className="max-w-sm space-y-3 rounded-lg border border-cf-border bg-white p-8 shadow-card">
        <p className="font-mono text-2xl font-bold text-cf-navy tabular-nums">404</p>
        <h1 className="font-display text-base font-semibold text-cf-ink">
          This page could not be found.
        </h1>
        <p className="text-xs text-cf-muted">
          The requested resource does not exist on this console.
        </p>
        <Link
          href="/login"
          className="mt-2 inline-flex rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
        >
          Back to Sign In
        </Link>
      </div>
    </main>
  );
}
