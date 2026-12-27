import type { ReactNode } from 'react';
import { StorefrontFooter } from '@/components/layout/StorefrontFooter';
import { StorefrontNavbar } from '@/components/layout/StorefrontNavbar';
import { BackToTop } from '@/components/ui/BackToTop';

export function StorefrontShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      <StorefrontNavbar />
      <main className="flex-1">{children}</main>
      <StorefrontFooter />
      <BackToTop />
    </div>
  );
}
