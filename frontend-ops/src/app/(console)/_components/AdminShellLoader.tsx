'use client';

import type { UserRole } from '@clinic-fourteens/shared';
import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';
import { LoadingSkeleton } from '@/components/ui/UiStates';

const DynamicAdminShell = dynamic(
  () => import('./AdminShell').then((mod) => mod.AdminShell),
  {
    loading: () => (
      <div className="min-h-screen bg-cf-cyan/40 p-6">
        <LoadingSkeleton heightClass="h-16" label="Loading Store Dashboard header" />
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <LoadingSkeleton heightClass="h-28" label="Loading metrics" />
          <LoadingSkeleton heightClass="h-28" label="Loading metrics" />
          <LoadingSkeleton heightClass="h-28" label="Loading metrics" />
          <LoadingSkeleton heightClass="h-28" label="Loading metrics" />
        </div>
      </div>
    ),
  },
);

export function AdminShellLoader({
  adminPrefix,
  role,
  staffName,
  children,
}: {
  adminPrefix: string;
  role: UserRole;
  staffName?: string;
  children: ReactNode;
}) {
  return (
    <DynamicAdminShell adminPrefix={adminPrefix} role={role} staffName={staffName}>
      {children}
    </DynamicAdminShell>
  );
}
