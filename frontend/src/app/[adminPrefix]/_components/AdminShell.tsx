'use client';

import type { UserRole } from '@clinic-fourteens/shared';
import { Bell, ChevronDown, LogOut, Menu, Search, UserCheck, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { apiRequest } from '@/lib/auth-api';
import {
  ADMIN_BELL_CATEGORIES_BY_ROLE,
  filterAdminNavByRole,
  findActiveGroupId,
  formatRoleLabel,
  getGroupAlertTone,
} from './admin-nav-config';

const AdminRoleContext = createContext<UserRole>('BASIC_ADMIN');

export function useAdminRole(): UserRole {
  return useContext(AdminRoleContext);
}

export interface AdminShellProps {
  adminPrefix: string;
  role: UserRole;
  staffName?: string;
  isFirstLogin?: boolean;
  children: ReactNode;
}

export function AdminShell({
  adminPrefix,
  role,
  staffName = 'Operations Staff',
  isFirstLogin = true,
  children,
}: AdminShellProps) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const bellId = useId();
  const menuId = useId();
  const bellRef = useRef<HTMLDivElement | null>(null);
  const staffMenuRef = useRef<HTMLDivElement | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await apiRequest('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  };

  const navGroups = useMemo(() => filterAdminNavByRole(role), [role]);
  const bellCategories = ADMIN_BELL_CATEGORIES_BY_ROLE[role];
  const activeGroupId = useMemo(
    () => findActiveGroupId(navGroups, pathname, adminPrefix),
    [navGroups, pathname, adminPrefix],
  );

  const [expandedGroups, setExpandedGroups] = useState<string[]>(() => {
    const initial = navGroups.filter((g) => g.defaultExpanded).map((g) => g.id);
    if (activeGroupId && !initial.includes(activeGroupId)) initial.push(activeGroupId);
    return initial;
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [staffMenuOpen, setStaffMenuOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(isFirstLogin);

  useEffect(() => {
    if (activeGroupId) {
      setExpandedGroups((prev) => (prev.includes(activeGroupId) ? prev : [...prev, activeGroupId]));
    }
    setMobileOpen(false);
  }, [activeGroupId, pathname]);

  useEffect(() => {
    if (!bellOpen) return;
    const onOutside = (event: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(event.target as Node)) {
        setBellOpen(false);
      }
    };
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBellOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [bellOpen]);

  useEffect(() => {
    if (!staffMenuOpen) return;
    const onOutside = (event: MouseEvent) => {
      if (staffMenuRef.current && !staffMenuRef.current.contains(event.target as Node)) {
        setStaffMenuOpen(false);
      }
    };
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setStaffMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [staffMenuOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [mobileOpen]);

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const roleLabel = formatRoleLabel(role);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-cf-surface bg-gradient-to-b from-cf-cyan via-cf-sky/80 to-cf-sky/60 p-4">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-3.5 shadow-card">
        <BrandLogo size="sm" href={`/${adminPrefix}/overview`} />
      </div>

      <nav aria-label="Store Dashboard navigation" className="mt-4 flex-1 space-y-1.5 overflow-y-auto pr-1">
        {navGroups.map((group) => {
          const isExpanded = expandedGroups.includes(group.id);
          const alertTone = getGroupAlertTone(group);
          const regionId = `admin-group-${group.id}`;

          return (
            <div key={group.id} className="rounded-md bg-cf-surface/40">
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={regionId}
                onClick={() => toggleGroup(group.id)}
                className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-surface/80"
              >
                <span className="truncate">{group.label}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {!isExpanded && alertTone ? (
                    <span
                      className={`h-2 w-2 rounded-full ${
                        alertTone === 'danger' ? 'bg-[#DC2626]' : 'bg-[#D97706]'
                      }`}
                    >
                      <span className="sr-only">
                        {alertTone === 'danger' ? 'Urgent queue alert' : 'Queue warning'}
                      </span>
                    </span>
                  ) : null}
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-panel ease-clinical ${
                      isExpanded ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </span>
              </button>

              {isExpanded ? (
                <ul id={regionId} className="space-y-0.5 px-2 pb-2 pt-1">
                  {group.items.map((item) => {
                    const href = `/${adminPrefix}/${item.slug}`;
                    const active = pathname === href || pathname.startsWith(`${href}/`);
                    return (
                      <li key={item.id}>
                        <Link
                          href={href}
                          prefetch={item.slug === 'overview' ? undefined : false}
                          aria-current={active ? 'page' : undefined}
                          className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs font-medium transition-colors duration-micro ${
                            active
                              ? 'bg-cf-surface text-cf-navy font-semibold shadow-card'
                              : 'text-cf-navy/85 hover:bg-cf-surface/70'
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          {item.alertDot ? (
                            <span
                              aria-hidden="true"
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                item.alertDot === 'danger' ? 'bg-[#DC2626]' : 'bg-[#D97706]'
                              }`}
                            />
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </nav>

      <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-cf-border bg-cf-surface px-3 py-2.5 shadow-card">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-cf-ink">{staffName}</p>
          <p className="truncate text-[11px] text-cf-muted">{roleLabel}</p>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          aria-label="Sign out of Store Dashboard"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-cf-muted transition-colors duration-micro hover:bg-cf-cyan hover:text-cf-navy disabled:opacity-50"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  return (
    <AdminRoleContext.Provider value={role}>
      <div className="flex min-h-screen bg-gradient-to-b from-cf-cyan/70 to-cf-surface overflow-x-clip">
      <aside className="hidden w-[260px] shrink-0 border-r border-cf-border lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#0F2942]/35"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Store Dashboard navigation drawer"
            className="relative z-10 h-full w-[260px] max-w-[85vw] bg-cf-surface shadow-modal"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation drawer"
              className="absolute right-2 top-2 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full bg-cf-surface text-cf-navy shadow-card"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-cf-border bg-cf-surface/90 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation drawer"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-cf-border-strong bg-white text-cf-navy lg:hidden"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="min-w-0">
                <p className="truncate font-display text-base font-bold text-cf-ink sm:text-lg">
                  Good day, {staffName}
                </p>
                <span className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-2 py-0.5 text-[11px] font-semibold text-cf-navy">
                  <UserCheck className="h-3 w-3" aria-hidden="true" />
                  <span>{roleLabel}</span>
                </span>
              </div>
            </div>

            <div className="hidden max-w-sm flex-1 md:block">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  placeholder="Search orders, appointments, products..."
                  aria-label="Search operational records"
                  className="w-full rounded-pill border border-cf-border-strong bg-white py-2 pl-9 pr-3 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div ref={bellRef} className="relative">
                <button
                  type="button"
                  onClick={() => setBellOpen((prev) => !prev)}
                  aria-label="Operational notifications"
                  aria-expanded={bellOpen}
                  aria-controls={bellId}
                  className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-cf-border bg-white text-cf-navy transition-colors duration-micro hover:bg-cf-cyan"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  <span
                    aria-hidden="true"
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D97706]"
                  />
                </button>

                {bellOpen ? (
                  <div
                    id={bellId}
                    role="region"
                    aria-label="Categorized admin notifications"
                    className="absolute right-0 top-11 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-cf-border-strong bg-cf-surface p-4 shadow-modal"
                  >
                    <p className="font-display text-sm font-semibold text-cf-ink">
                      Admin Notification Categories
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {bellCategories.map((category) => (
                        <span
                          key={category}
                          className="rounded-pill border border-cf-border bg-cf-cyan/60 px-2.5 py-0.5 text-[11px] font-medium text-cf-navy"
                        >
                          {category}
                        </span>
                      ))}
                    </div>
                    <p className="mt-3 text-xs text-cf-muted">
                      Batch expiry alerts, support SLAs, and approval queues appear here as live
                      operations connect.
                    </p>
                  </div>
                ) : null}
              </div>

              <div ref={staffMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setStaffMenuOpen((prev) => !prev)}
                  aria-label={`Account menu (${roleLabel})`}
                  aria-expanded={staffMenuOpen}
                  aria-controls={menuId}
                  className="inline-flex items-center gap-2 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                >
                  <span className="hidden sm:inline">{roleLabel}</span>
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {staffMenuOpen ? (
                  <div
                    id={menuId}
                    role="menu"
                    className="absolute right-0 top-10 z-40 w-48 rounded-md border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal"
                  >
                    <Link
                      href={`/${adminPrefix}/overview`}
                      role="menuitem"
                      onClick={() => setStaffMenuOpen(false)}
                      className="block rounded-sm px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                    >
                      Dashboard Overview
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      onClick={() => {
                        setStaffMenuOpen(false);
                        void handleSignOut();
                      }}
                      className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-xs font-medium text-cf-ink hover:bg-cf-cyan/60 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          {showOnboarding ? (
            <div className="mb-5 flex flex-col items-start justify-between gap-3 rounded-lg border border-cf-border-strong bg-cf-cyan/60 px-4 py-3 sm:flex-row sm:items-center">
              <div>
                <p className="font-display text-sm font-semibold text-cf-navy">
                  Welcome to Clinic Fourteens Store Dashboard
                </p>
                <p className="text-xs text-cf-muted">
                  Signed in as {roleLabel}. Use the collapsible left rail to navigate your authorized
                  queues and check KPI tooltip icons for calculation details.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOnboarding(false)}
                className="shrink-0 rounded-pill border border-cf-border-strong bg-cf-surface px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {children}
        </main>
      </div>
    </div>
    </AdminRoleContext.Provider>
  );
}
