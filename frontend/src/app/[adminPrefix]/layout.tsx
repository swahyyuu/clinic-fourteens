import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isMatchingAdminPrefix } from '@/lib/admin-prefix';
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

  return (
    // Temporary shell-only role wiring pending Wave 1.2/1.9 session authentication.
    <AdminShellLoader adminPrefix={adminPrefix} role="ADMIN_MANAGER" staffName="Manager">
      {children}
    </AdminShellLoader>
  );
}
