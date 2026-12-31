import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { fetchServerAdminSession } from '@/lib/server-auth';
import { AdminShellLoader } from './_components/AdminShellLoader';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Store Dashboard — Clinic Fourteens',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function OpsConsoleLayout({ children }: { children: ReactNode }) {
  const staffSession = await fetchServerAdminSession();
  if (!staffSession) {
    redirect('/login');
  }

  return (
    <AdminShellLoader
      adminPrefix="ops"
      role={staffSession.role}
      staffName={staffSession.fullName}
    >
      {children}
    </AdminShellLoader>
  );
}
