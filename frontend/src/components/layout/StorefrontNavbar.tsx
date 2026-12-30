'use client';

import {
  Bell,
  ChevronDown,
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
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import type { NotificationItem } from '@/lib/appointments-api';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';
import { isSafeRelativeUrl } from '@/lib/tickets-notifications-api';

type DropdownKey = 'pharmacy' | 'doctors' | 'articles';

interface NavTaxonomy {
  drugCategories: Array<{ slug: string; name: string }>;
  doctorSpecialties: Array<{ slug: string; name: string }>;
  articleCategories: string[];
  articleTags: Array<{ code: string; label: string }>;
}

interface SearchSuggestion {
  id: string;
  slug: string;
  name: string;
  categoryName?: string;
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
  const bellPanelId = useId();
  const accountMenuId = useId();
  const suggestionsId = useId();
  const pharmacyMenuId = useId();
  const doctorsMenuId = useId();
  const articlesMenuId = useId();

  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState<DropdownKey | null>(null);
  const [openDropdown, setOpenDropdown] = useState<DropdownKey | null>(null);
  const [taxonomy, setTaxonomy] = useState<NavTaxonomy>(EMPTY_TAXONOMY);

  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);

  const [bellOpen, setBellOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(null);
  const [liveCartCount, setLiveCartCount] = useState<number | null>(null);
  const [liveUnreadCount, setLiveUnreadCount] = useState<number | null>(null);
  const [countsByCategory, setCountsByCategory] = useState<Record<string, number>>({});
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loggingOut, setLoggingOut] = useState(false);

  const navRef = useRef<HTMLElement | null>(null);
  const bellRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Record<DropdownKey, HTMLButtonElement | null>>({
    pharmacy: null,
    doctors: null,
    articles: null,
  });

  const activeCartCount = liveCartCount !== null ? liveCartCount : cartCount;
  const activeUnreadCount = liveUnreadCount !== null ? liveUnreadCount : unreadNotifications;
  const activeIsDoctor = isDoctor || Boolean(sessionUser?.doctorBadge);
  const activeUserLabel =
    userLabel ??
    (sessionUser
      ? sessionUser.fullName.replace(/^dr\.\s+/i, '').split(' ')[0] || sessionUser.fullName
      : undefined);
  const isAuthenticated = Boolean(sessionUser || userLabel);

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
        // Keep static top links working even if taxonomy fetch fails transiently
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
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch(`/api/pharmacy/products?q=${encodeURIComponent(trimmed)}&pageSize=5`, {
        signal: controller.signal,
        cache: 'no-store',
      })
        .then((res) =>
          res.ok
            ? (res.json() as Promise<{
                items?: Array<{
                  id: string;
                  slug: string;
                  name: string;
                  category?: { name: string };
                }>;
              }>)
            : null,
        )
        .then((data) => {
          if (data?.items) {
            setSuggestions(
              data.items.map((p) => ({
                id: p.id,
                slug: p.slug,
                name: p.name,
                categoryName: p.category?.name,
              })),
            );
          }
        })
        .catch(() => {
          // Ignore aborted/transient suggestion failures
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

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
    setOpenDropdown(null);
    setSuggestionsOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!openDropdown) return;
    const activeKey = openDropdown;
    const onClickOutside = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenDropdown(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenDropdown(null);
        triggerRefs.current[activeKey]?.focus();
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openDropdown]);

  useEffect(() => {
    if (!suggestionsOpen) return;
    const onClickOutside = (event: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSuggestionsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSuggestionsOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [suggestionsOpen]);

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
    setSuggestionsOpen(false);
    setMobileOpen(false);
    router.push(trimmed ? `/pharmacy?q=${encodeURIComponent(trimmed)}` : '/pharmacy');
  };

  const handleMenuKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    key: DropdownKey,
  ) => {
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
      setOpenDropdown(null);
      triggerRefs.current[key]?.focus();
    }
  };

  const isPharmacyActive = pathname === '/pharmacy' || pathname?.startsWith('/pharmacy/');
  const isDoctorsActive = pathname === '/doctors' || pathname?.startsWith('/doctors/');
  const isAppointmentsActive =
    pathname === '/appointments' || pathname?.startsWith('/appointments/');
  const isArticlesActive = pathname === '/articles' || pathname?.startsWith('/articles/');

  return (
    <header className="sticky top-4 z-40 px-3 sm:px-6">
      <div className="mx-auto max-w-[1200px]">
        <nav
          ref={navRef}
          aria-label="Primary navigation"
          className={`rounded-3xl border border-cf-border bg-[rgba(251,251,251,0.88)] px-3 py-2 backdrop-blur-[14px] transition-shadow duration-base ease-clinical sm:px-5 lg:rounded-pill ${
            scrolled ? 'shadow-nav' : 'shadow-card'
          }`}
        >
          <div className="flex items-center gap-2 lg:gap-3">
            {/* Left: Brand Logo + Full Search Bar */}
            <div className="flex min-w-0 shrink-0 items-center gap-2.5 sm:gap-3">
              <BrandLogo size="sm" href="/" />

              <div ref={searchBoxRef} className="relative hidden md:block">
                <form onSubmit={handleSearchSubmit} className="flex items-center">
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onFocus={() => setSuggestionsOpen(true)}
                      onChange={(event) => {
                        setSearchQuery(event.target.value);
                        setSuggestionsOpen(true);
                      }}
                      placeholder="Search medicine or symptoms..."
                      aria-label="Search medicine or symptoms"
                      aria-autocomplete="list"
                      aria-controls={suggestionsOpen && suggestions.length > 0 ? suggestionsId : undefined}
                      className="w-48 rounded-pill border border-cf-border-strong bg-white py-2 pl-9 pr-3 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky xl:w-60"
                    />
                  </div>
                </form>

                {suggestionsOpen && searchQuery.trim().length >= 2 && suggestions.length > 0 ? (
                  <div
                    id={suggestionsId}
                    role="listbox"
                    aria-label="Search suggestions"
                    className="absolute left-0 top-11 z-50 w-72 rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal"
                  >
                    {suggestions.map((item) => (
                      <Link
                        key={item.id}
                        href={`/pharmacy/${item.slug}`}
                        role="option"
                        aria-selected={false}
                        onClick={() => setSuggestionsOpen(false)}
                        className="flex items-center justify-between gap-2 rounded-md px-3 py-2 text-xs text-cf-ink transition-colors duration-micro hover:bg-cf-cyan/60"
                      >
                        <span className="truncate font-medium">{item.name}</span>
                        {item.categoryName ? (
                          <span className="shrink-0 text-[10px] text-cf-muted">
                            {item.categoryName}
                          </span>
                        ) : null}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Right-aligned Nav Links + Utility Controls */}
            <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
              <div className="hidden items-center gap-0.5 lg:flex">
                {/* Pharmacy Drugs Dropdown */}
                <div className="relative">
                  <button
                    ref={(el) => {
                      triggerRefs.current.pharmacy = el;
                    }}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={openDropdown === 'pharmacy'}
                    aria-controls={pharmacyMenuId}
                    onClick={() =>
                      setOpenDropdown((prev) => (prev === 'pharmacy' ? null : 'pharmacy'))
                    }
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-pill px-3 py-2 text-[13px] font-medium transition-colors duration-micro xl:text-sm ${
                      isPharmacyActive || openDropdown === 'pharmacy'
                        ? 'bg-cf-sky font-semibold text-cf-navy'
                        : 'text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
                    }`}
                  >
                    <span>Pharmacy Drugs</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-micro ${
                        openDropdown === 'pharmacy' ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {openDropdown === 'pharmacy' ? (
                    <div
                      id={pharmacyMenuId}
                      role="menu"
                      aria-label="Pharmacy Drugs categories"
                      onKeyDown={(e) => handleMenuKeyDown(e, 'pharmacy')}
                      className="absolute right-0 top-11 z-50 w-60 rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal"
                    >
                      <Link
                        href="/pharmacy"
                        role="menuitem"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-md px-3 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky/60"
                      >
                        All Pharmacy Drugs
                      </Link>
                      {taxonomy.drugCategories.length > 0 ? (
                        <>
                          <div className="my-1 border-t border-cf-border" />
                          <div className="max-h-64 overflow-y-auto">
                            {taxonomy.drugCategories.map((cat) => (
                              <Link
                                key={cat.slug}
                                href={`/pharmacy?category=${encodeURIComponent(cat.slug)}`}
                                role="menuitem"
                                onClick={() => setOpenDropdown(null)}
                                className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                              >
                                {cat.name}
                              </Link>
                            ))}
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {/* Doctors Dropdown */}
                <div className="relative">
                  <button
                    ref={(el) => {
                      triggerRefs.current.doctors = el;
                    }}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={openDropdown === 'doctors'}
                    aria-controls={doctorsMenuId}
                    onClick={() =>
                      setOpenDropdown((prev) => (prev === 'doctors' ? null : 'doctors'))
                    }
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-pill px-3 py-2 text-[13px] font-medium transition-colors duration-micro xl:text-sm ${
                      isDoctorsActive || openDropdown === 'doctors'
                        ? 'bg-cf-sky font-semibold text-cf-navy'
                        : 'text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
                    }`}
                  >
                    <span>Doctors</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-micro ${
                        openDropdown === 'doctors' ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {openDropdown === 'doctors' ? (
                    <div
                      id={doctorsMenuId}
                      role="menu"
                      aria-label="Doctor specialties"
                      onKeyDown={(e) => handleMenuKeyDown(e, 'doctors')}
                      className="absolute right-0 top-11 z-50 w-56 rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal"
                    >
                      <Link
                        href="/doctors"
                        role="menuitem"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-md px-3 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky/60"
                      >
                        All Doctors
                      </Link>
                      {taxonomy.doctorSpecialties.length > 0 ? (
                        <>
                          <div className="my-1 border-t border-cf-border" />
                          <div className="max-h-64 overflow-y-auto">
                            {taxonomy.doctorSpecialties.map((spec) => (
                              <Link
                                key={spec.slug}
                                href={`/doctors?specialty=${encodeURIComponent(spec.slug)}`}
                                role="menuitem"
                                onClick={() => setOpenDropdown(null)}
                                className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                              >
                                {spec.name}
                              </Link>
                            ))}
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {/* Appointments Direct Link */}
                <Link
                  href="/appointments"
                  prefetch={false}
                  aria-current={isAppointmentsActive ? 'page' : undefined}
                  className={`whitespace-nowrap rounded-pill px-3 py-2 text-[13px] font-medium transition-colors duration-micro xl:text-sm ${
                    isAppointmentsActive
                      ? 'bg-cf-sky font-semibold text-cf-navy'
                      : 'text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
                  }`}
                >
                  Appointments
                </Link>

                {/* Health Articles Dropdown */}
                <div className="relative">
                  <button
                    ref={(el) => {
                      triggerRefs.current.articles = el;
                    }}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={openDropdown === 'articles'}
                    aria-controls={articlesMenuId}
                    onClick={() =>
                      setOpenDropdown((prev) => (prev === 'articles' ? null : 'articles'))
                    }
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-pill px-3 py-2 text-[13px] font-medium transition-colors duration-micro xl:text-sm ${
                      isArticlesActive || openDropdown === 'articles'
                        ? 'bg-cf-sky font-semibold text-cf-navy'
                        : 'text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
                    }`}
                  >
                    <span>Health Articles</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-micro ${
                        openDropdown === 'articles' ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {openDropdown === 'articles' ? (
                    <div
                      id={articlesMenuId}
                      role="menu"
                      aria-label="Health Articles topics and tags"
                      onKeyDown={(e) => handleMenuKeyDown(e, 'articles')}
                      className="absolute right-0 top-11 z-50 w-60 rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal"
                    >
                      <Link
                        href="/articles"
                        role="menuitem"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-md px-3 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky/60"
                      >
                        All Health Articles
                      </Link>
                      {taxonomy.articleCategories.length > 0 ? (
                        <>
                          <div className="my-1 border-t border-cf-border" />
                          <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-cf-muted">
                            Categories
                          </p>
                          {taxonomy.articleCategories.map((cat) => (
                            <Link
                              key={cat}
                              href={`/articles?category=${encodeURIComponent(cat)}`}
                              role="menuitem"
                              onClick={() => setOpenDropdown(null)}
                              className="block rounded-md px-3 py-1.5 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                            >
                              {cat}
                            </Link>
                          ))}
                        </>
                      ) : null}
                      {taxonomy.articleTags.length > 0 ? (
                        <>
                          <div className="my-1 border-t border-cf-border" />
                          <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-cf-muted">
                            Tags
                          </p>
                          {taxonomy.articleTags.map((tag) => (
                            <Link
                              key={tag.code}
                              href={`/articles?tag=${encodeURIComponent(tag.code)}`}
                              role="menuitem"
                              onClick={() => setOpenDropdown(null)}
                              className="block rounded-md px-3 py-1.5 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                            >
                              {tag.label}
                            </Link>
                          ))}
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Wishlist & Notifications: Authenticated users ONLY */}
              {isAuthenticated ? (
                <>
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
                              setLiveUnreadCount(
                                res.data.totalUnreadCount ?? res.data.unreadCount ?? 0,
                              );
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
                          <p className="font-display text-sm font-semibold text-cf-ink">
                            Notifications
                          </p>
                          {activeUnreadCount > 0 && sessionUser ? (
                            <span className="rounded-pill bg-cf-apricot px-2 py-0.5 font-mono text-[10px] font-bold text-cf-umber tabular-nums">
                              {activeUnreadCount > 99 ? '99+' : activeUnreadCount} unread
                            </span>
                          ) : null}
                        </div>
                        {sessionUser && Object.keys(countsByCategory).length > 0 ? (
                          <div
                            className="mt-2 flex flex-wrap gap-1"
                            aria-label="Unread counts by category"
                          >
                            {Object.entries(countsByCategory)
                              .filter(([, cnt]) => cnt > 0)
                              .map(([cat, cnt]) => (
                                <span
                                  key={cat}
                                  className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan/70 px-2 py-0.5 text-[10px] font-semibold text-cf-navy"
                                >
                                  <span>{cat}</span>
                                  <span className="font-mono tabular-nums">
                                    {cnt > 99 ? '99+' : cnt}
                                  </span>
                                </span>
                              ))}
                          </div>
                        ) : null}
                        {notifications.length === 0 ? (
                          <p className="mt-2 text-xs text-cf-muted">
                            All caught up. Orders, appointments, and Doctor Online alerts appear
                            here.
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
                                      <span className="font-semibold text-cf-navy">
                                        {n.category}
                                      </span>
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
                        )}
                        <Link
                          href={
                            activeIsDoctor
                              ? '/doctor/workspace/notifications'
                              : '/account/notifications'
                          }
                          data-testid="navbar-notifications-view-all"
                          className="mt-3 inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-3 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
                        >
                          View all notifications
                        </Link>
                      </div>
                    ) : null}
                  </div>
                </>
              ) : null}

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
                  className="hidden items-center gap-1.5 whitespace-nowrap rounded-pill bg-cf-apricot px-3 py-1.5 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover md:inline-flex"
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
                      <Link
                        href="/account/profile"
                        role="menuitem"
                        className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                      >
                        Profile
                      </Link>
                      <Link
                        href="/account/security"
                        role="menuitem"
                        className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                      >
                        Security &amp; PIN
                      </Link>
                      <Link
                        href="/account/addresses"
                        role="menuitem"
                        className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                      >
                        Addresses
                      </Link>
                      <Link
                        href="/account/wallets"
                        role="menuitem"
                        className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                      >
                        Linked Wallets
                      </Link>
                      <Link
                        href="/account/orders"
                        role="menuitem"
                        className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                      >
                        Orders
                      </Link>
                      <Link
                        href="/account/prescriptions"
                        role="menuitem"
                        className="block rounded-md px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/60"
                      >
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
                  className="hidden items-center gap-1.5 whitespace-nowrap rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky/50 sm:inline-flex"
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

          {/* Mobile left-aligned full search bar */}
          <form onSubmit={handleSearchSubmit} className="mt-2 flex items-center gap-2 md:hidden">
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
                className="w-full rounded-pill border border-cf-border-strong bg-white py-2 pl-9 pr-3 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            <button
              type="submit"
              className="shrink-0 rounded-pill bg-cf-sky px-3.5 py-2 text-xs font-semibold text-cf-navy"
            >
              Search
            </button>
          </form>
        </nav>

        {mobileOpen ? (
          <div
            id={drawerId}
            className="mt-2 rounded-lg border border-cf-border-strong bg-cf-surface p-4 shadow-modal lg:hidden"
          >
            <div className="flex flex-col gap-1">
              {/* Mobile Pharmacy Drugs expandable */}
              <button
                type="button"
                aria-expanded={mobileExpanded === 'pharmacy'}
                onClick={() =>
                  setMobileExpanded((prev) => (prev === 'pharmacy' ? null : 'pharmacy'))
                }
                className="flex items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium text-cf-ink hover:bg-cf-cyan/60"
              >
                <span>Pharmacy Drugs</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${
                    mobileExpanded === 'pharmacy' ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {mobileExpanded === 'pharmacy' ? (
                <div className="ml-3 flex flex-col gap-0.5 border-l border-cf-border pl-3">
                  <Link
                    href="/pharmacy"
                    className="rounded-md px-2 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                  >
                    All Pharmacy Drugs
                  </Link>
                  {taxonomy.drugCategories.map((cat) => (
                    <Link
                      key={cat.slug}
                      href={`/pharmacy?category=${encodeURIComponent(cat.slug)}`}
                      className="rounded-md px-2 py-1.5 text-xs text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy"
                    >
                      {cat.name}
                    </Link>
                  ))}
                </div>
              ) : null}

              {/* Mobile Doctors expandable */}
              <button
                type="button"
                aria-expanded={mobileExpanded === 'doctors'}
                onClick={() =>
                  setMobileExpanded((prev) => (prev === 'doctors' ? null : 'doctors'))
                }
                className="flex items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium text-cf-ink hover:bg-cf-cyan/60"
              >
                <span>Doctors</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${
                    mobileExpanded === 'doctors' ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {mobileExpanded === 'doctors' ? (
                <div className="ml-3 flex flex-col gap-0.5 border-l border-cf-border pl-3">
                  <Link
                    href="/doctors"
                    className="rounded-md px-2 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                  >
                    All Doctors
                  </Link>
                  {taxonomy.doctorSpecialties.map((spec) => (
                    <Link
                      key={spec.slug}
                      href={`/doctors?specialty=${encodeURIComponent(spec.slug)}`}
                      className="rounded-md px-2 py-1.5 text-xs text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy"
                    >
                      {spec.name}
                    </Link>
                  ))}
                </div>
              ) : null}

              <Link
                href="/appointments"
                prefetch={false}
                className={`rounded-md px-3 py-2.5 text-sm font-medium ${
                  isAppointmentsActive
                    ? 'bg-cf-sky font-semibold text-cf-navy'
                    : 'text-cf-ink hover:bg-cf-cyan/60'
                }`}
              >
                Appointments
              </Link>

              {/* Mobile Health Articles expandable */}
              <button
                type="button"
                aria-expanded={mobileExpanded === 'articles'}
                onClick={() =>
                  setMobileExpanded((prev) => (prev === 'articles' ? null : 'articles'))
                }
                className="flex items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium text-cf-ink hover:bg-cf-cyan/60"
              >
                <span>Health Articles</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${
                    mobileExpanded === 'articles' ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {mobileExpanded === 'articles' ? (
                <div className="ml-3 flex flex-col gap-0.5 border-l border-cf-border pl-3">
                  <Link
                    href="/articles"
                    className="rounded-md px-2 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                  >
                    All Health Articles
                  </Link>
                  {taxonomy.articleCategories.map((cat) => (
                    <Link
                      key={cat}
                      href={`/articles?category=${encodeURIComponent(cat)}`}
                      className="rounded-md px-2 py-1.5 text-xs text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy"
                    >
                      {cat}
                    </Link>
                  ))}
                  {taxonomy.articleTags.map((tag) => (
                    <Link
                      key={tag.code}
                      href={`/articles?tag=${encodeURIComponent(tag.code)}`}
                      className="rounded-md px-2 py-1.5 text-xs text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy"
                    >
                      {tag.label}
                    </Link>
                  ))}
                </div>
              ) : null}

              {isAuthenticated ? (
                <Link
                  href="/account/wishlist"
                  className="rounded-md px-3 py-2.5 text-sm font-medium text-cf-ink hover:bg-cf-cyan/60"
                >
                  Wishlist
                </Link>
              ) : null}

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
