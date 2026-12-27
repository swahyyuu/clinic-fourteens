import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isMatchingAdminPrefix } from '@/lib/admin-prefix';
import { fetchServerAdminSession } from '@/lib/server-auth';
import { AdminShellLoader } from './_components/AdminShellLoader';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Store Dashboard — Clinic Fourteens',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function AdminPrefixLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ adminPrefix: string }>;
}) {
  const { adminPrefix } = await params;

  let valid = false;
  try {
    valid = isMatchingAdminPrefix(adminPrefix);
  } catch {
    valid = false;
  }

  if (!valid) {
    notFound();
  }

  // Real server-side session verification forwarding cookies to backend; uniform 404 for guests/non-staff
  const staffSession = await fetchServerAdminSession(adminPrefix);
  if (!staffSession) {
    notFound();
  }

  return (
    <AdminShellLoader
      adminPrefix={adminPrefix}
      role={staffSession.role}
      staffName={staffSession.fullName}
    >
      {children}
    </AdminShellLoader>
  );
}
