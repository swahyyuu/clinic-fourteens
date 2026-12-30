import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isMatchingAdminPrefix } from '@/lib/admin-prefix';
import { fetchServerAdminSession } from '@/lib/server-auth';
import { AdminShellLoader } from './_components/AdminShellLoader';

export const dynamic = 'force-dynamic';

function checkAdminPrefix(candidate: string): boolean {
  try {
    return isMatchingAdminPrefix(candidate);
  } catch {
    return false;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ adminPrefix: string }>;
}): Promise<Metadata> {
  const { adminPrefix } = await params;
  return {
    title: checkAdminPrefix(adminPrefix)
      ? 'Store Dashboard — Clinic Fourteens'
      : '404: This page could not be found.',
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

export default async function AdminPrefixLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ adminPrefix: string }>;
}) {
  const { adminPrefix } = await params;

  if (!checkAdminPrefix(adminPrefix)) {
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
