import type { ReactNode } from 'react';
import { DoctorWorkspaceShell } from './_components/DoctorWorkspaceShell';

export const dynamic = 'force-dynamic';

export default function DoctorWorkspaceLayout({ children }: { children: ReactNode }) {
  return <DoctorWorkspaceShell>{children}</DoctorWorkspaceShell>;
}
