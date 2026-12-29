'use client';

import {
  Bell,
  Heart,
  LogOut,
  Menu,
  Search,
  ShoppingCart,
  Stethoscope,
  User,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import type { NotificationItem } from '@/lib/appointments-api';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';
import { isSafeRelativeUrl } from '@/lib/tickets-notifications-api';

const NAV_LINKS = [
  { href: '/pharmacy', label: 'Catalog' },
  { href: '/doctors', label: 'Doctors' },
  { href: '/appointments', label: 'Appointments' },
  { href: '/articles', label: 'Health Guide' },
] as const;

export interface StorefrontNavbarProps {
  cartCount?: number;
  unreadNotifications?: number;
  isDoctor?: boolean;
  userLabel?: string;
}

export function StorefrontNavbar({
  cartCount = 0,
  unreadNotifications = 0,
  isDoctor = false,
  userLabel,
}: StorefrontNavbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const drawerId = useId();
  const bellPanelId = useId();
  const accountMenuId = useId();

  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [bellOpen, setBellOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(null);
  const [liveCartCount, setLiveCartCount] = useState<number | null>(null);
  const [liveUnreadCount, setLiveUnreadCount] = useState<number | null>(null);
  const [countsByCategory, setCountsByCategory] = useState<Record<string, number>>({});
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loggingOut, setLoggingOut] = useState(false);

  const bellRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const activeCartCount = liveCartCount !== null ? liveCartCount : cartCount;
  const activeUnreadCount = liveUnreadCount !== null ? liveUnreadCount : unreadNotifications;
  const activeIsDoctor = isDoctor || Boolean(sessionUser?.doctorBadge);
  const activeUserLabel =
    userLabel ??
    (sessionUser
      ? sessionUser.fullName.replace(/^dr\.\s+/i, '').split(' ')[0] || sessionUser.fullName
      : undefined);

  useEffect(() => {
    let cancelled = false;
    void fetchCurrentUser().then(async (user) => {
      if (cancelled) return;
      setSessionUser(user);
      if (!user) {
        setLiveCartCount(0);
        setLiveUnreadCount(0);
        setNotifications([]);
        return;
      }
      const [cartRes, notifRes] = await Promise.all([
        apiRequest<{ totalQuantity?: number }>('/api/cart'),
        apiRequest<{
          unreadCount?: number;
          totalUnreadCount?: number;
          countsByCategory?: Record<string, number>;
          items?: NotificationItem[];
        }>('/api/notifications?limit=10'),
      ]);
      if (!cancelled && cartRes.ok && typeof cartRes.data?.totalQuantity === 'number') {
        setLiveCartCount(cartRes.data.totalQuantity);
      }
      if (!cancelled && notifRes.ok && notifRes.data) {
        setLiveUnreadCount(
          typeof notifRes.data.totalUnreadCount === 'number'
            ? notifRes.data.totalUnreadCount
            : typeof notifRes.data.unreadCount === 'number'
              ? notifRes.data.unreadCount
              : 0,
        );
        setCountsByCategory(notifRes.data.countsByCategory ?? {});
        setNotifications(notifRes.data.items ?? []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  useEffect(() => {
    const onCartUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ totalQuantity?: number }>;
      if (typeof custom.detail?.totalQuantity === 'number') {
        setLiveCartCount(custom.detail.totalQuantity);
      }
    };
    const onNotifUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ totalUnreadCount?: number }>;
      if (typeof custom.detail?.totalUnreadCount === 'number') {
        setLiveUnreadCount(custom.detail.totalUnreadCount);
      }
    };
    window.addEventListener('cf:cart-updated', onCartUpdated);
    window.addEventListener('cf:notifications-updated', onNotifUpdated);
    return () => {
      window.removeEventListener('cf:cart-updated', onCartUpdated);
      window.removeEventListener('cf:notifications-updated', onNotifUpdated);
    };
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    setBellOpen(false);
    setAccountMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onClickOutside = (event: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [accountMenuOpen]);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    await apiRequest('/api/auth/logout', { method: 'POST' });
    setSessionUser(null);
    setLiveCartCount(0);
    setAccountMenuOpen(false);
    setMobileOpen(false);
    setLoggingOut(false);
    router.push('/login');
    router.refresh();
  };

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!bellOpen) return;
    const onClickOutside = (event: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(event.target as Node)) {
        setBellOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBellOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [bellOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = searchQuery.trim();
    setSearchOpen(false);
    setMobileOpen(false);
    router.push(trimmed ? `/pharmacy?q=${encodeURIComponent(trimmed)}` : '/pharmacy');
  };

  return (
    <header className="sticky top-4 z-40 px-3 sm:px-6">
      <div className="mx-auto max-w-[1200px]">
        <nav
          aria-label="Primary navigation"
          className={`flex items-center justify-between gap-2 rounded-pill border border-cf-border bg-[rgba(251,251,251,0.86)] px-3 py-2 backdrop-blur-[14px] transition-shadow duration-base ease-clinical sm:px-5 ${
            scrolled ? 'shadow-nav' : 'shadow-card'
          }`}
        >
          <div className="flex shrink-0 items-center">
            <BrandLogo size="sm" href="/" />
          </div>

          <div className="hidden items-center gap-1 lg:flex">
            {NAV_LINKS.map((item) => {
              const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={item.href === '/appointments' ? false : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-pill px-3.5 py-2 text-sm font-medium transition-colors duration-micro ${
                    active
                      ? 'bg-cf-sky text-cf-navy font-semibold'
                      : 'text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5">
            <div className="hidden items-center sm:flex">
              {searchOpen ? (
                <form onSubmit={handleSearchSubmit} className="flex items-center gap-1">
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search medicine..."
                    aria-label="Search medicine or symptoms"
                    className="w-40 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    aria-label="Close search"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Open catalog search"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <Link
              href="/account/wishlist"
              aria-label="Wishlist"
              className="hidden h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan sm:inline-flex"
            >
              <Heart className="h-4 w-4" aria-hidden="true" />
            </Link>

            <div ref={bellRef} className="relative">
              <button
                type="button"
                data-testid="navbar-notification-bell"
                onClick={() => {
                  const next = !bellOpen;
                  setBellOpen(next);
                  if (next && sessionUser) {
                    void apiRequest<{
                      unreadCount?: number;
                      totalUnreadCount?: number;
                      countsByCategory?: Record<string, number>;
                      items?: NotificationItem[];
                    }>('/api/notifications?limit=10').then((res) => {
                      if (res.ok && res.data) {
                        setLiveUnreadCount(res.data.totalUnreadCount ?? res.data.unreadCount ?? 0);
                        setCountsByCategory(res.data.countsByCategory ?? {});
                        setNotifications(res.data.items ?? []);
                      }
                    });
                  }
                }}
                aria-label="Notifications"
                aria-expanded={bellOpen}
                aria-controls={bellPanelId}
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {activeUnreadCount > 0 ? (
                  <span
                    data-testid="navbar-notification-count"
                    className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-[1rem] max-w-[2.25rem] items-center justify-center rounded-pill bg-cf-apricot px-1 font-mono text-[9px] font-bold leading-none text-cf-umber tabular-nums"
                  >
                    {activeUnreadCount > 99 ? '99+' : activeUnreadCount}
                  </span>
                ) : null}
              </button>

              {bellOpen ? (
                <div
                  id={bellPanelId}
                  role="region"
                  aria-label="Notification summary"
                  data-testid="navbar-notification-popover"
                  className="absolute right-0 top-11 z-50 w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-cf-border-strong bg-cf-surface p-4 shadow-modal"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-display text-sm font-semibold text-cf-ink">Notifications</p>
                    {activeUnreadCount > 0 && sessionUser ? (
                      <span className="rounded-pill bg-cf-apricot px-2 py-0.5 font-mono text-[10px] font-bold text-cf-umber tabular-nums">
                        {activeUnreadCount > 99 ? '99+' : activeUnreadCount} unread
                      </span>
                    ) : null}
                  </div>
                  {sessionUser && Object.keys(countsByCategory).length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1" aria-label="Unread counts by category">
                      {Object.entries(countsByCategory)
                        .filter(([, cnt]) => cnt > 0)
                        .map(([cat, cnt]) => (
                          <span
                            key={cat}
                            className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan/70 px-2 py-0.5 text-[10px] font-semibold text-cf-navy"
                          >
                            <span>{cat}</span>
                            <span className="font-mono tabular-nums">{cnt > 99 ? '99+' : cnt}</span>
                          </span>
                        ))}
                    </div>
                  ) : null}
                  {sessionUser ? (
                    notifications.length === 0 ? (
                      <p className="mt-2 text-xs text-cf-muted">
                        All caught up. Orders, appointments, and Doctor Online alerts appear here.
                      </p>
                    ) : (
                      <ul className="mt-2.5 max-h-64 space-y-2 overflow-y-auto">
                        {notifications.map((n) => {
                          const defaultCenterHref = activeIsDoctor
                            ? '/doctor/workspace/notifications'
                            : '/account/notifications';
                          const safeTarget = isSafeRelativeUrl(n.targetUrl)
                            ? n.targetUrl
                            : defaultCenterHref;
                          return (
                            <li key={n.id}>
                              <Link
                                href={safeTarget}
                                onClick={() => {
                                  if (!n.readAt) {
                                    void apiRequest<{
                                      unreadCount?: number;
                                      totalUnreadCount?: number;
                                      countsByCategory?: Record<string, number>;
                                    }>('/api/notifications/read', {
                                      method: 'PATCH',
                                      body: JSON.stringify({ notificationId: n.id }),
                                    }).then((res) => {
                                      if (res.ok && res.data) {
                                        const nextUnread =
                                          res.data.totalUnreadCount ?? res.data.unreadCount;
                                        if (typeof nextUnread === 'number') {
                                          setLiveUnreadCount(nextUnread);
                                        }
                                        if (res.data.countsByCategory) {
                                          setCountsByCategory(res.data.countsByCategory);
                                        }
                                      }
                                      setNotifications((prev) =>
                                        prev.map((item) =>
                                          item.id === n.id
                                            ? { ...item, readAt: new Date().toISOString() }
                                            : item,
                                        ),
                                      );
                                    });
                                  }
                                  setBellOpen(false);
                                }}
                                className={`block rounded-md border p-2.5 text-xs transition-colors duration-micro hover:border-cf-navy ${
                                  n.readAt
                                    ? 'border-cf-border bg-white text-cf-muted'
                                    : 'border-[#F5C690] bg-cf-apricot/25 text-cf-ink'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-cf-navy">{n.category}</span>
                                  <span className="font-mono text-[10px] text-cf-muted tabular-nums">
                                    {n.createdAtWib.slice(11, 16)}
                                  </span>
                                </div>
                                <p className="mt-0.5 font-semibold text-cf-ink">{n.title}</p>
                                <p className="mt-0.5 line-clamp-2 text-[11px] text-cf-muted">
                                  {n.body}
                                </p>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )
                  ) : (
                    <p className="mt-1 text-xs text-cf-muted">
                      Orders, prescriptions, appointments, and doctor availability alerts appear
                      here once you sign in.
                    </p>
                  )}
                  {activeUserLabel ? (
                    <Link
                      href={
                        activeIsDoctor ? '/doctor/workspace/notifications' : '/account/notifications'
                      }
                      data-testid="navbar-notifications-view-all"
                      className="mt-3 inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-3 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
                    >
                      View all notifications
                    </Link>
                  ) : (
                    <Link
                      href="/login"
                      className="mt-3 inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-3 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
                    >
                      Sign in to view alerts
                    </Link>
                  )}
                </div>
              ) : null}
            </div>

            <Link
              href="/cart"
              aria-label={`Shopping cart (${activeCartCount} items)`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan"
            >
              <ShoppingCart className="h-4 w-4" aria-hidden="true" />
              {activeCartCount > 0 ? (
                <span
                  data-testid="navbar-cart-count"
                  className="absolute right-0.5 top-0.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-pill bg-cf-navy px-1 font-mono text-[10px] font-semibold leading-none text-white tabular-nums"
                >
                  {activeCartCount}
                </span>
              ) : null}
            </Link>

            {activeIsDoctor ? (
              <Link
                href="/doctor/workspace"
                className="hidden items-center gap-1.5 rounded-pill bg-cf-apricot px-3 py-1.5 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover md:inline-flex"
              >
                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Doctor Workspace</span>
              </Link>
            ) : null}

            {activeUserLabel ? (
              <div ref={accountRef} className="relative hidden sm:block">
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((prev) => !prev)}
                  aria-expanded={accountMenuOpen}
                  aria-controls={accountMenuId}
                  aria-label={`Account menu (${activeUserLabel})`}
                  className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky/50"
                >
                  <User className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{activeUserLabel}</span>
                  {activeIsDoctor ? (
                    <span className="rounded-pill bg-cf-cyan px-1.5 py-0.5 text-[10px] font-semibold text-cf-navy">
                      Doctor
                    </span>
                  ) : null}
                </button>
                {accountMenuOpen ? (
                  <div
                    id={accountMenuId}
                    role="menu"
                    className="absolute right-0 top-10 z-50 w-52 rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal"
                  >
                    <Link href="/account/profile" role="menuitem" className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60">
                      Profile
                    </Link>
                    <Link href="/account/security" role="menuitem" className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60">
                      Security &amp; PIN
                    </Link>
                    <Link href="/account/addresses" role="menuitem" className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60">
                      Addresses
                    </Link>
                    <Link href="/account/wallets" role="menuitem" className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60">
                      Linked Wallets
                    </Link>
                    <Link href="/account/orders" role="menuitem" className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60">
                      Orders
                    </Link>
                    <Link href="/account/prescriptions" role="menuitem" className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60">
                      Prescriptions
                    </Link>
                    <div className="my-1 border-t border-cf-border" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={loggingOut}
                      onClick={() => void handleLogout()}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-medium text-cf-danger hover:bg-[#FEE2E2]/60 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <Link
                href="/login"
                className="hidden items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky/50 sm:inline-flex"
              >
                <User className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign In</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileOpen}
              aria-controls={drawerId}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan lg:hidden"
            >
              {mobileOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </nav>

        {mobileOpen ? (
          <div
            id={drawerId}
            className="mt-2 rounded-lg border border-cf-border-strong bg-cf-surface p-4 shadow-modal lg:hidden"
          >
            <form onSubmit={handleSearchSubmit} className="mb-3 flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search medicine or symptoms..."
                  aria-label="Search medicine or symptoms"
                  className="w-full rounded-pill border border-cf-border-strong bg-white py-2 pl-9 pr-3 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy"
              >
                Go
              </button>
            </form>

            <div className="flex flex-col gap-1">
              {NAV_LINKS.map((item) => {
                const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={item.href === '/appointments' ? false : undefined}
                    className={`rounded-md px-3 py-2.5 text-sm font-medium ${
                      active ? 'bg-cf-sky text-cf-navy font-semibold' : 'text-cf-ink hover:bg-cf-cyan/60'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <Link
                href="/account/wishlist"
                className="rounded-md px-3 py-2.5 text-sm font-medium text-cf-ink hover:bg-cf-cyan/60"
              >
                Wishlist
              </Link>
              {activeIsDoctor ? (
                <Link
                  href="/doctor/workspace"
                  className="mt-1 inline-flex items-center gap-2 rounded-md bg-cf-apricot px-3 py-2.5 text-sm font-semibold text-cf-umber"
                >
                  <Stethoscope className="h-4 w-4" aria-hidden="true" />
                  <span>Doctor Workspace</span>
                </Link>
              ) : null}
              {activeUserLabel ? (
                <>
                  <Link
                    href="/account/profile"
                    className="mt-2 inline-flex items-center justify-center gap-2 rounded-pill bg-cf-sky px-4 py-2.5 text-sm font-semibold text-cf-navy"
                  >
                    <span>{activeUserLabel} · Account</span>
                    {activeIsDoctor ? (
                      <span className="rounded-pill bg-cf-surface px-1.5 py-0.5 text-[10px] font-semibold text-cf-navy">
                        Doctor
                      </span>
                    ) : null}
                  </Link>
                  <button
                    type="button"
                    disabled={loggingOut}
                    onClick={() => void handleLogout()}
                    className="mt-1 inline-flex items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-sm font-medium text-cf-danger"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>Sign Out</span>
                  </button>
                </>
              ) : (
                <Link
                  href="/login"
                  className="mt-2 inline-flex items-center justify-center rounded-pill bg-cf-sky px-4 py-2.5 text-sm font-semibold text-cf-navy"
                >
                  Sign In / Register
                </Link>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </header>
  );
}
