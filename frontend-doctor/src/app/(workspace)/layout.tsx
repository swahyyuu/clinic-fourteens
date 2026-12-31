import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DoctorWorkspaceShell } from './_components/DoctorWorkspaceShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Doctor Workspace — Clinic Fourteens',
};

export default function DoctorWorkspaceLayout({ children }: { children: ReactNode }) {
  return <DoctorWorkspaceShell>{children}</DoctorWorkspaceShell>;
}
