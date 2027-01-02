'use client';

import type { SearchSuggestionItem } from '@clinic-fourteens/shared';
import {
  ChevronDown,
  Heart,
  LogOut,
  Menu,
  ShoppingCart,
  User,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { GroupedNotificationBell } from '@/components/notifications/GroupedNotificationBell';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { SearchAutocomplete } from '@/components/ui/SearchAutocomplete';
import type { NotificationItem } from '@/lib/appointments-api';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';

type MobileSectionKey = 'pharmacy' | 'doctors' | 'appointments' | 'articles';

interface NavTaxonomy {
  drugCategories: Array<{ slug: string; name: string }>;
  doctorSpecialties: Array<{ slug: string; name: string }>;
  articleCategories: string[];
  articleTags: Array<{ code: string; label: string }>;
}

const EMPTY_TAXONOMY: NavTaxonomy = {
  drugCategories: [],
  doctorSpecialties: [],
  articleCategories: [],
  articleTags: [],
};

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
  const megaMenuId = useId();
  const accountMenuId = useId();

  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState<MobileSectionKey | null>('pharmacy');
  const [megaOpen, setMegaOpen] = useState(false);
  const [taxonomy, setTaxonomy] = useState<NavTaxonomy>(EMPTY_TAXONOMY);

  const [searchQuery, setSearchQuery] = useState('');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(null);
  const [liveCartCount, setLiveCartCount] = useState<number | null>(null);
  const [liveUnreadCount, setLiveUnreadCount] = useState<number | null>(null);
  const [countsByCategory, setCountsByCategory] = useState<Record<string, number>>({});
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loggingOut, setLoggingOut] = useState(false);

  const navRef = useRef<HTMLElement | null>(null);
  const megaTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);

  const activeCartCount = liveCartCount !== null ? liveCartCount : cartCount;
  const activeUnreadCount = liveUnreadCount !== null ? liveUnreadCount : unreadNotifications;
  const activeIsDoctor = isDoctor || Boolean(sessionUser?.doctorBadge);
  const activeUserLabel =
    userLabel ??
    (sessionUser
      ? sessionUser.fullName.replace(/^dr\.\s+/i, '').split(' ')[0] || sessionUser.fullName
      : undefined);
  const isAuthenticated = Boolean(sessionUser || userLabel);

  const refreshNotifications = useCallback(async () => {
    const notifRes = await apiRequest<{
      unreadCount?: number;
      totalUnreadCount?: number;
      countsByCategory?: Record<string, number>;
      items?: NotificationItem[];
    }>('/api/notifications?limit=24');
    if (notifRes.ok && notifRes.data) {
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
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/public/nav-taxonomy', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<NavTaxonomy>) : null))
      .then((data) => {
        if (!cancelled && data) {
          setTaxonomy({
            drugCategories: Array.isArray(data.drugCategories) ? data.drugCategories : [],
            doctorSpecialties: Array.isArray(data.doctorSpecialties) ? data.doctorSpecialties : [],
            articleCategories: Array.isArray(data.articleCategories) ? data.articleCategories : [],
            articleTags: Array.isArray(data.articleTags) ? data.articleTags : [],
          });
        }
      })
      .catch(() => {
        // Keep static menu links working if taxonomy request fails transiently
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
        }>('/api/notifications?limit=24'),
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
    setAccountMenuOpen(false);
    setMegaOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!megaOpen) return;
    const onClickOutside = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setMegaOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMegaOpen(false);
        megaTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [megaOpen]);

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

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    await apiRequest('/api/auth/logout', { method: 'POST' });
    setSessionUser(null);
    setLiveCartCount(0);
    setLiveUnreadCount(0);
    setNotifications([]);
    setAccountMenuOpen(false);
    setMobileOpen(false);
    setLoggingOut(false);
    router.push('/login');
    router.refresh();
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = searchQuery.trim();
    setMobileOpen(false);
    router.push(trimmed ? `/pharmacy?q=${encodeURIComponent(trimmed)}` : '/pharmacy');
  };

  const handleSuggestionSelect = (item: SearchSuggestionItem) => {
    setSearchQuery(item.value);
    setMobileOpen(false);
    if (item.href) {
      router.push(item.href);
    } else {
      router.push(`/pharmacy?q=${encodeURIComponent(item.value)}`);
    }
  };

  const handleMegaKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]'),
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLAnchorElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setMegaOpen(false);
      megaTriggerRef.current?.focus();
    }
  };

  const isMenuRouteActive =
    pathname?.startsWith('/pharmacy') ||
    pathname?.startsWith('/doctors') ||
    pathname?.startsWith('/appointments') ||
    pathname?.startsWith('/articles');

  const handleMarkNotificationRead = (id: string) => {
    const target = notifications.find((n) => n.id === id);
    if (!target || target.readAt) return;
    setNotifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, readAt: new Date().toISOString() } : item)),
    );
    setLiveUnreadCount((prev) => Math.max(0, (prev ?? activeUnreadCount) - 1));
    setCountsByCategory((prev) => ({
      ...prev,
      [target.category]: Math.max(0, (prev[target.category] ?? 0) - 1),
    }));
  };

  return (
    <header className="sticky top-4 z-40 px-3 sm:px-6">
      <div className="mx-auto max-w-[1200px]">
        <nav
          ref={navRef}
          aria-label="Primary navigation"
          className={`relative rounded-3xl border border-cf-border bg-[rgba(251,251,251,0.9)] px-3 py-2 backdrop-blur-[14px] transition-shadow duration-base ease-clinical sm:px-5 lg:rounded-pill ${
            scrolled ? 'shadow-nav' : 'shadow-card'
          }`}
        >
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Left: Brand Logo */}
            <div className="shrink-0">
              <BrandLogo size="sm" href="/" />
            </div>

            {/* Desktop Center: Single Mega-Menu Trigger + Full Available Width Search Bar */}
            <div className="hidden min-w-0 flex-1 items-center gap-2.5 lg:flex">
              <button
                ref={megaTriggerRef}
                type="button"
                data-testid="navbar-mega-menu-trigger"
                aria-haspopup="menu"
                aria-expanded={megaOpen}
                aria-controls={megaMenuId}
                onClick={() => setMegaOpen((prev) => !prev)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3.5 py-2 text-sm font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy ${
                  megaOpen || isMenuRouteActive
                    ? 'bg-cf-sky text-cf-navy'
                    : 'border border-cf-border-strong bg-white/80 text-cf-navy hover:bg-cf-cyan/70'
                }`}
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
                <span>Browse Menu</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-micro ${
                    megaOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <form onSubmit={handleSearchSubmit} className="min-w-0 flex-1">
                <SearchAutocomplete
                  value={searchQuery}
                  onChange={setSearchQuery}
                  endpoint="/api/public/search/suggest?scope=all"
                  placeholder="Search medicines, symptoms, doctors, or health articles..."
                  ariaLabel="Search medicines, symptoms, doctors, or health articles"
                  onSelectSuggestion={handleSuggestionSelect}
                  containerClassName="w-full"
                  inputClassName="w-full rounded-pill border border-cf-border-strong bg-white py-2.5 pl-9 pr-4 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </form>
            </div>

            {/* Right: Auth-only Wishlist & Bell + Cart + Account/Sign In + Mobile Menu */}
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
              {isAuthenticated ? (
                <>
                  <Link
                    href="/account/wishlist"
                    aria-label="Wishlist"
                    className="hidden h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy sm:inline-flex"
                  >
                    <Heart className="h-4 w-4" aria-hidden="true" />
                  </Link>

                  <GroupedNotificationBell
                    unreadCount={activeUnreadCount}
                    countsByCategory={countsByCategory}
                    notifications={notifications}
                    onRefresh={() => void refreshNotifications()}
                    onMarkRead={handleMarkNotificationRead}
                  />
                </>
              ) : null}

              <Link
                href="/cart"
                aria-label={`Shopping cart (${activeCartCount} items)`}
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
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

              {activeUserLabel ? (
                <div ref={accountRef} className="relative hidden sm:block">
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((prev) => !prev)}
                    aria-expanded={accountMenuOpen}
                    aria-controls={accountMenuId}
                    aria-label={`Account menu (${activeUserLabel})`}
                    className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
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
                      {activeIsDoctor ? (
                        <div
                          data-testid="navbar-shopping-as-doctor"
                          className="mb-1 rounded-md border border-cf-border bg-cf-cyan/70 px-3 py-1.5 text-[11px] font-semibold text-cf-navy"
                        >
                          Shopping as Doctor
                        </div>
                      ) : null}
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
                  className="hidden items-center gap-1.5 whitespace-nowrap rounded-pill border border-cf-border-strong bg-white px-3.5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy sm:inline-flex"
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
          </div>

          {/* Mobile full-row search bar */}
          <form onSubmit={handleSearchSubmit} className="mt-2 flex items-center gap-2 lg:hidden">
            <SearchAutocomplete
              value={searchQuery}
              onChange={setSearchQuery}
              endpoint="/api/public/search/suggest?scope=all"
              placeholder="Search medicines, doctors, or articles..."
              ariaLabel="Search medicines, doctors, or articles"
              onSelectSuggestion={handleSuggestionSelect}
              containerClassName="min-w-0 flex-1"
            />
            <button
              type="submit"
              className="shrink-0 rounded-pill bg-cf-sky px-3.5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Search
            </button>
          </form>

          {/* Single Desktop 4-Column Mega-Dropdown Panel */}
          {megaOpen ? (
            <div
              id={megaMenuId}
              role="menu"
              data-testid="navbar-mega-menu-panel"
              aria-label="Browse Clinic Fourteens"
              onKeyDown={handleMegaKeyDown}
              className="absolute left-0 right-0 top-[calc(100%+10px)] z-50 hidden rounded-2xl border border-cf-border-strong bg-cf-surface p-5 shadow-modal lg:block"
            >
              <div className="grid grid-cols-4 gap-6">
                {/* Column 1: Pharmacy Drugs */}
                <section aria-label="Pharmacy Drugs" className="min-w-0 space-y-2">
                  <p className="font-display text-xs font-bold uppercase tracking-wide text-cf-navy">
                    Pharmacy Drugs
                  </p>
                  <div className="flex flex-col gap-0.5">
                    <Link
                      href="/pharmacy"
                      role="menuitem"
                      onClick={() => setMegaOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-cf-navy transition-colors hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                    >
                      All Pharmacy Drugs
                    </Link>
                    {taxonomy.drugCategories.map((cat) => (
                      <Link
                        key={cat.slug}
                        href={`/pharmacy?category=${encodeURIComponent(cat.slug)}`}
                        role="menuitem"
                        onClick={() => setMegaOpen(false)}
                        className="truncate rounded-md px-2.5 py-1.5 text-xs font-medium text-cf-muted transition-colors hover:bg-cf-cyan/60 hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                      >
                        {cat.name}
                      </Link>
                    ))}
                  </div>
                </section>

                {/* Column 2: Doctors */}
                <section aria-label="Doctors" className="min-w-0 space-y-2">
                  <p className="font-display text-xs font-bold uppercase tracking-wide text-cf-navy">
                    Doctors
                  </p>
                  <div className="flex flex-col gap-0.5">
                    <Link
                      href="/doctors"
                      role="menuitem"
                      onClick={() => setMegaOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-cf-navy transition-colors hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                    >
                      All Doctors
                    </Link>
                    {taxonomy.doctorSpecialties.map((spec) => (
                      <Link
                        key={spec.slug}
                        href={`/doctors?specialty=${encodeURIComponent(spec.slug)}`}
                        role="menuitem"
                        onClick={() => setMegaOpen(false)}
                        className="truncate rounded-md px-2.5 py-1.5 text-xs font-medium text-cf-muted transition-colors hover:bg-cf-cyan/60 hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                      >
                        {spec.name}
                      </Link>
                    ))}
                  </div>
                </section>

                {/* Column 3: Appointments */}
                <section aria-label="Appointments" className="min-w-0 space-y-2">
                  <p className="font-display text-xs font-bold uppercase tracking-wide text-cf-navy">
                    Appointments
                  </p>
                  <div className="flex flex-col gap-0.5">
                    <Link
                      href="/doctors"
                      role="menuitem"
                      onClick={() => setMegaOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-cf-navy transition-colors hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                    >
                      Book Clinic Visit
                    </Link>
                    <Link
                      href="/appointments"
                      prefetch={false}
                      role="menuitem"
                      onClick={() => setMegaOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-medium text-cf-muted transition-colors hover:bg-cf-cyan/60 hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                    >
                      My Appointments
                    </Link>
                    <Link
                      href="/faq"
                      role="menuitem"
                      onClick={() => setMegaOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-medium text-cf-muted transition-colors hover:bg-cf-cyan/60 hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                    >
                      Visit FAQ
                    </Link>
                    <Link
                      href="/guide"
                      role="menuitem"
                      onClick={() => setMegaOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-medium text-cf-muted transition-colors hover:bg-cf-cyan/60 hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                    >
                      User Guide
                    </Link>
                  </div>
                </section>

                {/* Column 4: Health Articles */}
                <section aria-label="Health Articles" className="min-w-0 space-y-2">
                  <p className="font-display text-xs font-bold uppercase tracking-wide text-cf-navy">
                    Health Articles
                  </p>
                  <div className="flex flex-col gap-0.5">
                    <Link
                      href="/articles"
                      role="menuitem"
                      onClick={() => setMegaOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-cf-navy transition-colors hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                    >
                      All Health Articles
                    </Link>
                    {taxonomy.articleCategories.map((cat) => (
                      <Link
                        key={cat}
                        href={`/articles?category=${encodeURIComponent(cat)}`}
                        role="menuitem"
                        onClick={() => setMegaOpen(false)}
                        className="truncate rounded-md px-2.5 py-1.5 text-xs font-medium text-cf-muted transition-colors hover:bg-cf-cyan/60 hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                      >
                        {cat}
                      </Link>
                    ))}
                    {taxonomy.articleTags.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1 px-2 pt-1 border-t border-cf-border">
                        {taxonomy.articleTags.map((tag) => (
                          <Link
                            key={tag.code}
                            href={`/articles?tag=${encodeURIComponent(tag.code)}`}
                            role="menuitem"
                            onClick={() => setMegaOpen(false)}
                            className="rounded-pill bg-cf-cyan/70 px-2 py-0.5 text-[10px] font-semibold text-cf-navy hover:bg-cf-sky"
                          >
                            {tag.label}
                          </Link>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </section>
              </div>
            </div>
          ) : null}
        </nav>

        {/* Mobile Drawer Accordion (4 matching sections) */}
        {mobileOpen ? (
          <div
            id={drawerId}
            className="mt-2 rounded-xl border border-cf-border-strong bg-cf-surface p-4 shadow-modal lg:hidden"
          >
            <div className="flex flex-col gap-1">
              {(
                [
                  {
                    key: 'pharmacy' as const,
                    label: 'Pharmacy Drugs',
                    allHref: '/pharmacy',
                    allLabel: 'All Pharmacy Drugs',
                    links: taxonomy.drugCategories.map((c) => ({
                      href: `/pharmacy?category=${encodeURIComponent(c.slug)}`,
                      label: c.name,
                    })),
                  },
                  {
                    key: 'doctors' as const,
                    label: 'Doctors',
                    allHref: '/doctors',
                    allLabel: 'All Doctors',
                    links: taxonomy.doctorSpecialties.map((s) => ({
                      href: `/doctors?specialty=${encodeURIComponent(s.slug)}`,
                      label: s.name,
                    })),
                  },
                  {
                    key: 'appointments' as const,
                    label: 'Appointments',
                    allHref: '/doctors',
                    allLabel: 'Book Clinic Visit',
                    links: [
                      { href: '/appointments', label: 'My Appointments' },
                      { href: '/faq', label: 'Visit FAQ' },
                      { href: '/guide', label: 'User Guide' },
                    ],
                  },
                  {
                    key: 'articles' as const,
                    label: 'Health Articles',
                    allHref: '/articles',
                    allLabel: 'All Health Articles',
                    links: [
                      ...taxonomy.articleCategories.map((cat) => ({
                        href: `/articles?category=${encodeURIComponent(cat)}`,
                        label: cat,
                      })),
                      ...taxonomy.articleTags.map((tag) => ({
                        href: `/articles?tag=${encodeURIComponent(tag.code)}`,
                        label: tag.label,
                      })),
                    ],
                  },
                ] satisfies Array<{
                  key: MobileSectionKey;
                  label: string;
                  allHref: string;
                  allLabel: string;
                  links: Array<{ href: string; label: string }>;
                }>
              ).map((section) => {
                const expanded = mobileExpanded === section.key;
                return (
                  <div key={section.key}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setMobileExpanded(expanded ? null : section.key)}
                      className="flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium text-cf-ink hover:bg-cf-cyan/60"
                    >
                      <span>{section.label}</span>
                      <ChevronDown
                        className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    {expanded ? (
                      <div className="ml-3 flex flex-col gap-0.5 border-l border-cf-border pl-3 pb-1">
                        <Link
                          href={section.allHref}
                          prefetch={false}
                          className="rounded-md px-2 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                        >
                          {section.allLabel}
                        </Link>
                        {section.links.map((item) => (
                          <Link
                            key={`${section.key}-${item.href}`}
                            href={item.href}
                            prefetch={false}
                            className="rounded-md px-2 py-1.5 text-xs text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy"
                          >
                            {item.label}
                          </Link>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {isAuthenticated ? (
                <Link
                  href="/account/wishlist"
                  className="rounded-md px-3 py-2.5 text-sm font-medium text-cf-ink hover:bg-cf-cyan/60"
                >
                  Wishlist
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
