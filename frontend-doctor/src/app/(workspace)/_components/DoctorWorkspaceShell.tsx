'use client';

import {
  Bell,
  CalendarClock,
  ExternalLink,
  FileSignature,
  LayoutDashboard,
  LogOut,
  MessageSquareHeart,
  Stethoscope,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { DoctorGroupedNotificationBell } from '@/components/notifications/GroupedNotificationBell';
import { LoadingSkeleton, PermissionGuardState } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';

const SHOP_ORIGIN = process.env.NEXT_PUBLIC_SHOP_ORIGIN ?? 'http://shop.localhost';

export function DoctorWorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [activeChatCount, setActiveChatCount] = useState<number>(0);
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await apiRequest('/api/auth/logout', { method: 'POST' });
    setUser(null);
    router.replace('/login');
    router.refresh();
  };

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
    { href: '/', label: 'Overview', icon: LayoutDashboard, exact: true, prefetch: true },
    {
      href: '/chats',
      label: `Live Consultation Queue ${activeChatCount}/5`,
      icon: MessageSquareHeart,
      exact: false,
      prefetch: true,
    },
    {
      href: '/prescriptions',
      label: 'E-Prescriptions',
      icon: FileSignature,
      exact: false,
      prefetch: true,
    },
    {
      href: '/calendar',
      label: 'Live Calendar',
      icon: CalendarClock,
      exact: false,
      prefetch: true,
    },
    {
      href: '/notifications',
      label: 'Notifications',
      icon: Bell,
      exact: false,
      prefetch: true,
    },
    {
      href: '/profile',
      label: 'Profile',
      icon: UserRound,
      exact: false,
      prefetch: true,
    },
  ];

  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,#D4F6FF_0%,#FBFBFB_340px,#FBFBFB_100%)] text-cf-ink">
      <header className="sticky top-0 z-30 border-b border-cf-border bg-[rgba(251,251,251,0.92)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" href="/" />
            <span className="hidden h-5 w-px bg-cf-border-strong sm:inline-block" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-3 py-1 text-xs font-semibold text-cf-umber">
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Doctor Workspace</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {authChecked && user?.role === 'DOCTOR' ? (
              <a
                href={SHOP_ORIGIN}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="doctor-browse-storefront-link"
                className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline transition-colors duration-micro hover:bg-cf-cyan/60"
              >
                <span>Browse Storefront</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}
            {authChecked && user?.role === 'DOCTOR' ? <DoctorGroupedNotificationBell /> : null}
            {user?.doctorBadge ? (
              <span className="rounded-pill bg-cf-cyan px-2.5 py-1 text-[11px] font-semibold text-cf-navy">
                Doctor
              </span>
            ) : null}
            {user ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            ) : (
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
              >
                <span>Sign In</span>
              </Link>
            )}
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
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-pill px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap no-underline transition-colors duration-micro ${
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
                href="/login"
                className="rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Sign In as Doctor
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
