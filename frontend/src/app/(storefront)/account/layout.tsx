import { isSafeRelativeRedirect } from '@clinic-fourteens/shared';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { StorefrontShell } from '@/components/layout/StorefrontShell';
import { fetchServerSessionUser } from '@/lib/server-auth';
import { AccountNavSidebar } from './_components/AccountNavSidebar';

export const dynamic = 'force-dynamic';

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const user = await fetchServerSessionUser();
  if (!user) {
    const reqHeaders = await headers();
    const rawNext = reqHeaders.get('x-cf-next-path');
    const safeNext =
      isSafeRelativeRedirect(rawNext) && rawNext.startsWith('/account')
        ? rawNext
        : '/account/profile';
    redirect(`/login?next=${encodeURIComponent(safeNext)}`);
  }

  return (
    <StorefrontShell>
      <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 sm:py-10">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-cf-ink sm:text-[28px]">
              Account Settings
            </h1>
            <p className="mt-1 text-sm text-cf-muted">
              Manage your profile, security preferences, active login devices, delivery addresses, and
              linked Indonesian e-wallets.
            </p>
          </div>
          {user.doctorBadge ? (
            <span className="inline-flex items-center gap-1.5 rounded-pill bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
              Doctor
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[240px_1fr]">
          <AccountNavSidebar isDoctor={user.doctorBadge} />
          <div className="min-w-0">{children}</div>
        </div>
      </div>
    </StorefrontShell>
  );
}
