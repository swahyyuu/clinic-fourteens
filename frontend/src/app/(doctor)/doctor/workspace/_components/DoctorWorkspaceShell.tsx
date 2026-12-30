'use client';

import {
  ArrowLeft,
  Bell,
  CalendarClock,
  FileSignature,
  LayoutDashboard,
  MessageSquareHeart,
  Stethoscope,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { LoadingSkeleton, PermissionGuardState } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';

export function DoctorWorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '';
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [activeChatCount, setActiveChatCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then(async (current) => {
      if (!active) return;
      setUser(current);
      setAuthChecked(true);
      if (current?.role === 'DOCTOR') {
        const res = await apiRequest<{ activeChatCount?: number }>('/api/doctor/availability');
        if (active && res.ok && typeof res.data?.activeChatCount === 'number') {
          setActiveChatCount(res.data.activeChatCount);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [pathname]);

  const navItems = [
    { href: '/doctor/workspace', label: 'Overview', icon: LayoutDashboard, exact: true, prefetch: true },
    {
      href: '/doctor/workspace/chats',
      label: `Live Consultation Queue ${activeChatCount}/5`,
      icon: MessageSquareHeart,
      exact: false,
      prefetch: true,
    },
    {
      href: '/doctor/workspace/prescriptions',
      label: 'E-Prescriptions',
      icon: FileSignature,
      exact: false,
      prefetch: true,
    },
    {
      href: '/doctor/workspace/calendar',
      label: 'Live Calendar',
      icon: CalendarClock,
      exact: false,
      prefetch: true,
    },
    {
      href: '/doctor/workspace/notifications',
      label: 'Notifications',
      icon: Bell,
      exact: false,
      prefetch: true,
    },
  ];

  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,#D4F6FF_0%,#FBFBFB_340px,#FBFBFB_100%)] text-cf-ink">
      <header className="sticky top-0 z-30 border-b border-cf-border bg-[rgba(251,251,251,0.92)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" href="/pharmacy" />
            <span className="hidden h-5 w-px bg-cf-border-strong sm:inline-block" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-3 py-1 text-xs font-semibold text-cf-umber">
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Doctor Workspace</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {user?.doctorBadge ? (
              <span className="rounded-pill bg-cf-cyan px-2.5 py-1 text-[11px] font-semibold text-cf-navy">
                Doctor
              </span>
            ) : null}
            <Link
              href="/pharmacy"
              className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Switch to Storefront</span>
            </Link>
          </div>
        </div>

        {authChecked && user?.role === 'DOCTOR' ? (
          <nav
            aria-label="Doctor workspace navigation"
            className="mx-auto flex max-w-[1280px] gap-1.5 overflow-x-auto px-4 pb-3 sm:px-6"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = item.exact
                ? pathname === item.href
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={item.prefetch ? undefined : false}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-pill px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors duration-micro ${
                    active
                      ? 'bg-cf-sky text-cf-navy'
                      : 'border border-cf-border bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        ) : null}
      </header>

      <main className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 sm:py-8">
        {!authChecked ? (
          <div className="space-y-4">
            <LoadingSkeleton heightClass="h-24" label="Checking doctor authorization" />
            <LoadingSkeleton heightClass="h-64" label="Loading doctor workspace" />
          </div>
        ) : !user || user.role !== 'DOCTOR' ? (
          <PermissionGuardState
            title="Doctor access required"
            description="The Doctor Workspace is restricted strictly to licensed Clinic Fourteens specialists."
            action={
              <Link
                href={user ? '/pharmacy' : '/login?next=/doctor/workspace'}
                className="rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                {user ? 'Return to Storefront' : 'Sign In as Doctor'}
              </Link>
            }
          />
        ) : (
          children
        )}
      </main>
    </div>
  );
}
