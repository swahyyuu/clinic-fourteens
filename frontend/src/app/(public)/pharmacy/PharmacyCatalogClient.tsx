'use client';

import {
  formatIdr,
  pharmacyPriceStringSchema,
  type DrugClassification,
} from '@clinic-fourteens/shared';
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Loader2,
  Pill,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Stethoscope,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SearchAutocomplete } from '@/components/ui/SearchAutocomplete';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from 'react';
import { FeedbackPopupModal, type FeedbackPopupModalProps } from '@/components/ui/FeedbackPopupModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import {
  ApiErrorBanner,
  EmptyState,
  SkeletonCardGrid,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { useHorizontalScrollArrows } from '@/hooks/useHorizontalScrollArrows';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';
import {
  emitCartUpdated,
  type CartResponse,
  type PharmacyCatalogResponse,
  type WishlistResponse,
} from '@/lib/pharmacy-api';

interface PharmacyCatalogClientProps {
  initialData: PharmacyCatalogResponse | null;
  initialQuery: {
    q: string;
    category: string;
    classification: string[];
    dosageForm: string[];
    inStock: boolean;
    minPriceIdr: string;
    maxPriceIdr: string;
    sort: 'relevance' | 'price_asc' | 'price_desc' | 'top_rated';
    page: number;
  };
}

const SLIDER_STEP = 1000;

interface FilterFacetsState {
  classification: DrugClassification[];
  dosageForm: string[];
  inStock: boolean;
  minPriceIdr: string;
  maxPriceIdr: string;
}

export function PharmacyCatalogClient({
  initialData,
  initialQuery,
}: PharmacyCatalogClientProps) {
  const router = useRouter();
  const gridTopRef = useRef<HTMLDivElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });

  const [data, setData] = useState<PharmacyCatalogResponse | null>(initialData);
  const [loading, setLoading] = useState(initialData === null);
  const [apiError, setApiError] = useState<string | null>(
    initialData === null ? 'Unable to load the pharmacy catalog right now.' : null,
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [popup, setPopup] = useState<Omit<FeedbackPopupModalProps, 'open' | 'onClose'> | null>(null);

  // Immediate controls (Search, Category tabs, Sort, Page)
  const [searchInput, setSearchInput] = useState(initialQuery.q);
  const [q, setQ] = useState(initialQuery.q);
  const [category, setCategory] = useState(initialQuery.category);
  const [sort, setSort] = useState(initialQuery.sort);
  const [page, setPage] = useState(initialQuery.page);

  // Applied filter card facets
  const [appliedFacets, setAppliedFacets] = useState<FilterFacetsState>({
    classification: initialQuery.classification as DrugClassification[],
    dosageForm: initialQuery.dosageForm,
    inStock: initialQuery.inStock,
    minPriceIdr: initialQuery.minPriceIdr,
    maxPriceIdr: initialQuery.maxPriceIdr,
  });

  // Staged local filter card facets (applied only when user clicks "Apply")
  const [draftFacets, setDraftFacets] = useState<FilterFacetsState>({
    classification: initialQuery.classification as DrugClassification[],
    dosageForm: initialQuery.dosageForm,
    inStock: initialQuery.inStock,
    minPriceIdr: initialQuery.minPriceIdr,
    maxPriceIdr: initialQuery.maxPriceIdr,
  });

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [wishlistedIds, setWishlistedIds] = useState<Set<string>>(new Set());
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

  // Dynamic slider ceiling derived from published catalog bounds
  const sliderMax = useMemo(() => {
    const rawMax = Number(data?.facets.priceBounds?.maxIdr ?? 100000);
    if (!Number.isFinite(rawMax) || rawMax <= 0) return 100000;
    return Math.max(100000, Math.ceil(rawMax / 10000) * 10000);
  }, [data?.facets.priceBounds?.maxIdr]);

  const draftMinSlider = useMemo(() => {
    const parsed = Number(draftFacets.minPriceIdr);
    if (!draftFacets.minPriceIdr || !Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.min(sliderMax, Math.floor(parsed / SLIDER_STEP) * SLIDER_STEP);
  }, [draftFacets.minPriceIdr, sliderMax]);

  const draftMaxSlider = useMemo(() => {
    const parsed = Number(draftFacets.maxPriceIdr);
    if (!draftFacets.maxPriceIdr || !Number.isFinite(parsed)) return sliderMax;
    return Math.max(0, Math.min(sliderMax, Math.ceil(parsed / SLIDER_STEP) * SLIDER_STEP));
  }, [draftFacets.maxPriceIdr, sliderMax]);

  const rangeTrackStyle = useMemo(() => {
    const lo = Math.min(draftMinSlider, draftMaxSlider);
    const hi = Math.max(draftMinSlider, draftMaxSlider);
    const leftPct = (lo / sliderMax) * 100;
    const widthPct = ((hi - lo) / sliderMax) * 100;
    return { left: `${leftPct}%`, width: `${widthPct}%` };
  }, [draftMinSlider, draftMaxSlider, sliderMax]);

  const ensureAuthenticatedUser = async (): Promise<AuthUser | null> => {
    if (user) return user;
    const resolved = await fetchCurrentUser();
    if (resolved) setUser(resolved);
    return resolved;
  };

  useEffect(() => {
    let cancelled = false;
    void fetchCurrentUser().then(async (sessionUser) => {
      if (cancelled) return;
      setUser(sessionUser);
      if (!sessionUser) return;
      const wl = await apiRequest<WishlistResponse>('/api/account/wishlist');
      if (!cancelled && wl.ok && wl.data) {
        setWishlistedIds(new Set(wl.data.items.map((item) => item.productId)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchCatalog = useCallback(
    async (params: {
      q: string;
      category: string;
      classification: DrugClassification[];
      dosageForm: string[];
      inStock: boolean;
      minPriceIdr: string;
      maxPriceIdr: string;
      sort: 'relevance' | 'price_asc' | 'price_desc' | 'top_rated';
      page: number;
    }) => {
      setValidationError(null);
      if (!pharmacyPriceStringSchema.safeParse(params.minPriceIdr).success) {
        setValidationError('Minimum price must be a non-negative whole number.');
        return;
      }
      if (!pharmacyPriceStringSchema.safeParse(params.maxPriceIdr).success) {
        setValidationError('Maximum price must be a non-negative whole number.');
        return;
      }
      if (params.minPriceIdr && params.maxPriceIdr) {
        if (BigInt(params.minPriceIdr) > BigInt(params.maxPriceIdr)) {
          setValidationError('Minimum price cannot exceed maximum price.');
          return;
        }
      }

      const qs = new URLSearchParams();
      if (params.q.trim()) qs.set('q', params.q.trim().slice(0, 100));
      if (params.category) qs.set('category', params.category);
      if (params.classification.length > 0) qs.set('classification', params.classification.join(','));
      if (params.dosageForm.length > 0) qs.set('dosageForm', params.dosageForm.join(','));
      if (params.inStock) qs.set('inStock', 'true');
      if (params.minPriceIdr.trim()) qs.set('minPriceIdr', params.minPriceIdr.trim());
      if (params.maxPriceIdr.trim()) qs.set('maxPriceIdr', params.maxPriceIdr.trim());
      if (params.sort !== 'relevance') qs.set('sort', params.sort);
      qs.set('page', String(params.page));
      qs.set('pageSize', '12');

      setLoading(true);
      setApiError(null);
      const res = await apiRequest<PharmacyCatalogResponse>(`/api/public/pharmacy?${qs.toString()}`);
      setLoading(false);
      if (!res.ok || !res.data) {
        if (res.status === 422) {
          setValidationError(res.message ?? 'Invalid filter parameters.');
        } else {
          setApiError(res.message ?? 'Unable to load medicines right now.');
        }
        return;
      }
      setData(res.data);

      const urlQs = new URLSearchParams(qs);
      urlQs.delete('pageSize');
      if (params.page === 1) urlQs.delete('page');
      const nextUrl = urlQs.toString() ? `/pharmacy?${urlQs.toString()}` : '/pharmacy';
      window.history.replaceState(null, '', nextUrl);
    },
    [],
  );

  const commitQuery = (
    next: {
      q?: string;
      category?: string;
      sort?: 'relevance' | 'price_asc' | 'price_desc' | 'top_rated';
      page?: number;
      facets?: FilterFacetsState;
    },
    scrollToTop = false,
  ) => {
    const resolvedQ = next.q !== undefined ? next.q : q;
    const resolvedCat = next.category !== undefined ? next.category : category;
    const resolvedSort = next.sort ?? sort;
    const resolvedPage = next.page ?? 1;
    const resolvedFacets = next.facets ?? appliedFacets;

    setQ(resolvedQ);
    setCategory(resolvedCat);
    setSort(resolvedSort);
    setPage(resolvedPage);
    setAppliedFacets(resolvedFacets);

    void fetchCatalog({
      q: resolvedQ,
      category: resolvedCat,
      sort: resolvedSort,
      page: resolvedPage,
      ...resolvedFacets,
    });

    if (scrollToTop && typeof gridTopRef.current?.scrollIntoView === 'function') {
      gridTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    commitQuery({ q: searchInput.trim().slice(0, 100), page: 1 });
  };

  const handleApplyFilters = () => {
    commitQuery({ facets: { ...draftFacets }, page: 1 }, true);
    setMobileFiltersOpen(false);
  };

  const resetAll = () => {
    const cleared: FilterFacetsState = {
      classification: [],
      dosageForm: [],
      inStock: false,
      minPriceIdr: '',
      maxPriceIdr: '',
    };
    setSearchInput('');
    setDraftFacets(cleared);
    commitQuery({ q: '', category: '', sort: 'relevance', page: 1, facets: cleared });
  };

  const handleToggleDraftClass = (val: DrugClassification) => {
    setDraftFacets((prev) => ({
      ...prev,
      classification: prev.classification.includes(val)
        ? prev.classification.filter((item) => item !== val)
        : [...prev.classification, val],
    }));
  };

  const handleToggleDraftForm = (bpomCode: string) => {
    setDraftFacets((prev) => ({
      ...prev,
      dosageForm: prev.dosageForm.includes(bpomCode)
        ? prev.dosageForm.filter((item) => item !== bpomCode)
        : [...prev.dosageForm, bpomCode],
    }));
  };

  const handlePriceTextChange = (bound: 'minPriceIdr' | 'maxPriceIdr', raw: string) => {
    setValidationError(null);
    const cleaned = raw.replace(/[^0-9]/g, '');
    setDraftFacets((prev) => ({ ...prev, [bound]: cleaned }));
  };

  const handleSliderMinChange = (rawVal: number) => {
    const clamped = Math.min(rawVal, draftMaxSlider);
    setValidationError(null);
    setDraftFacets((prev) => ({
      ...prev,
      minPriceIdr: clamped <= 0 ? '' : String(clamped),
    }));
  };

  const handleSliderMaxChange = (rawVal: number) => {
    const clamped = Math.max(rawVal, draftMinSlider);
    setValidationError(null);
    setDraftFacets((prev) => ({
      ...prev,
      maxPriceIdr: clamped >= sliderMax ? '' : String(clamped),
    }));
  };

  // Cursor-swipeable horizontal category tabs without accidental clicks
  const handleTabsPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const el = tabsScrollRef.current;
    if (!el || event.button !== 0) return;
    dragStateRef.current = {
      active: true,
      startX: event.clientX,
      scrollLeft: el.scrollLeft,
      moved: false,
    };
  };

  const handleTabsPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const el = tabsScrollRef.current;
    const state = dragStateRef.current;
    if (!el || !state.active) return;
    const delta = event.clientX - state.startX;
    if (Math.abs(delta) > 5) state.moved = true;
    el.scrollLeft = state.scrollLeft - delta;
  };

  const handleTabsPointerUp = () => {
    dragStateRef.current.active = false;
  };

  const handleQuickCategoryClick = (nextCat: string) => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      return;
    }
    commitQuery({ category: nextCat, page: 1 });
  };

  const handleQuickClassTab = (cls: DrugClassification) => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      return;
    }
    const isAlreadyActive =
      !category && appliedFacets.classification.length === 1 && appliedFacets.classification[0] === cls;
    const nextClass = isAlreadyActive ? [] : [cls];
    const nextFacets = { ...appliedFacets, classification: nextClass };
    setDraftFacets(nextFacets);
    commitQuery({ category: '', facets: nextFacets, page: 1 });
  };

  const handleToggleWishlist = async (productId: string, name: string) => {
    setFeedback(null);
    setActionError(null);
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) {
      router.push('/login?next=/pharmacy');
      return;
    }
    setBusyProductId(productId);
    const alreadySaved = wishlistedIds.has(productId);
    const res = alreadySaved
      ? await apiRequest(`/api/account/wishlist/${productId}`, { method: 'DELETE' })
      : await apiRequest('/api/account/wishlist', {
          method: 'POST',
          body: JSON.stringify({ productId }),
        });
    setBusyProductId(null);

    if (!res.ok) {
      setActionError(res.message ?? 'Could not update your wishlist.');
      return;
    }
    setWishlistedIds((prev) => {
      const next = new Set(prev);
      if (alreadySaved) next.delete(productId);
      else next.add(productId);
      return next;
    });
    const nextAdded = !alreadySaved;
    setFeedback(nextAdded ? `${name} saved to wishlist.` : `${name} removed from wishlist.`);
    setPopup({
      variant: 'success',
      title: 'Success',
      description: nextAdded
        ? `${name} has been added to your Wishlist.`
        : `${name} has been removed from your Wishlist.`,
      details: [
        { label: 'Medicine', value: name },
        { label: 'Wishlist Status', value: nextAdded ? 'Added' : 'Removed' },
      ],
      secondaryAction: { label: 'Continue Shopping' },
      primaryAction: { label: 'View Wishlist', href: '/account/wishlist' },
    });
  };

  const handleAddToCart = async (productId: string, name: string) => {
    setFeedback(null);
    setActionError(null);
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) {
      router.push('/login?next=/pharmacy');
      return;
    }
    setBusyProductId(productId);
    const res = await apiRequest<CartResponse>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId, quantity: 1 }),
    });
    setBusyProductId(null);

    if (!res.ok || !res.data) {
      setActionError(res.message ?? 'Unable to add medicine to cart.');
      return;
    }
    emitCartUpdated(res.data.totalQuantity);
    setFeedback(`Added ${name} to your cart.`);
    setPopup({
      variant: 'thank-you',
      title: 'Thank you!',
      description: `${name} has been added to your shopping cart.`,
      details: [
        { label: 'Medicine', value: name },
        { label: 'Quantity Added', value: '1', mono: true },
        { label: 'Cart Total Items', value: `${res.data.totalQuantity}`, mono: true },
      ],
      secondaryAction: { label: 'Continue Shopping' },
      primaryAction: { label: 'View Cart', href: '/cart' },
    });
  };

  const facets = data?.facets ?? { categories: [], classifications: [], dosageForms: [] };
  const items = data?.items ?? [];
  const pagination = data?.pagination ?? { page: 1, pageSize: 12, total: 0, totalItems: 0, totalPages: 1 };
  const isAllQuickActive = !category && appliedFacets.classification.length === 0;
  const isObatBebasQuickActive =
    !category && appliedFacets.classification.length === 1 && appliedFacets.classification[0] === 'OBAT_BEBAS';
  const isObatKerasQuickActive =
    !category && appliedFacets.classification.length === 1 && appliedFacets.classification[0] === 'OBAT_KERAS';

  const {
    canScrollLeft: canScrollTabsLeft,
    canScrollRight: canScrollTabsRight,
    scrollBy: scrollTabsBy,
  } = useHorizontalScrollArrows(tabsScrollRef, facets.categories.length);

  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    const start = Math.max(1, pagination.page - 2);
    const end = Math.min(pagination.totalPages, pagination.page + 2);
    for (let i = start; i <= end; i++) pages.push(i);
    return pages;
  }, [pagination.page, pagination.totalPages]);

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-14 pt-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-cf-muted">
        <Link href="/" className="hover:text-cf-navy">
          Home
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-medium text-cf-ink">Pharmacy Catalog</span>
      </nav>

      <div className="mt-3">
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-cf-ink">
          Pharmacy Catalog
        </h1>
        <p className="mt-1 text-sm text-cf-muted">
          BPOM-verified medicines with live pharmacy availability.
        </p>
      </div>

      {/* Full-width Search Bar spanning cleanly up to Sort by */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <form onSubmit={handleSearchSubmit} className="flex flex-1 items-center gap-2 min-w-0">
          <SearchAutocomplete
            value={searchInput}
            onChange={setSearchInput}
            endpoint="/api/public/search/suggest?scope=drugs"
            placeholder="Search medicine, symptom, or BPOM NIE..."
            ariaLabel="Search medicine, active ingredient, symptom, or BPOM NIE"
            containerClassName="flex-1 min-w-0"
            inputClassName="w-full rounded-pill border border-cf-border-strong bg-cf-surface py-2.5 pl-10 pr-9 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            onSelectSuggestion={(item) => {
              setSearchInput(item.value);
              commitQuery({ q: item.value, page: 1 });
            }}
            rightSlot={
              searchInput ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchInput('');
                    commitQuery({ q: '', page: 1 });
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-cf-muted hover:text-cf-navy"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null
            }
          />
          <button
            type="submit"
            className="shrink-0 rounded-pill bg-cf-sky px-5 py-2.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
          >
            Search
          </button>
        </form>

        <div className="flex shrink-0 items-center gap-2">
          <label htmlFor="catalog-sort" className="text-xs font-medium text-cf-muted whitespace-nowrap">
            Sort by
          </label>
          <select
            id="catalog-sort"
            value={sort}
            onChange={(event) =>
              commitQuery({
                sort: event.target.value as 'relevance' | 'price_asc' | 'price_desc' | 'top_rated',
                page: 1,
              })
            }
            className="rounded-pill border border-cf-border-strong bg-cf-surface px-3.5 py-2.5 text-xs font-medium text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          >
            <option value="relevance">Relevance</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="top_rated">Top Rated</option>
          </select>
        </div>
      </div>

      {/* Swipeable + Conditional Arrow-Scrollable Quick Category Tabs */}
      <div className="mt-4 flex items-center gap-2">
        {canScrollTabsLeft ? (
          <button
            type="button"
            aria-label="Scroll categories left"
            onClick={() => scrollTabsBy(-220)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-cf-border-strong bg-cf-surface text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/70"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}

        <div
          ref={tabsScrollRef}
          role="group"
          aria-label="Quick category filters"
          onPointerDown={handleTabsPointerDown}
          onPointerMove={handleTabsPointerMove}
          onPointerUp={handleTabsPointerUp}
          onPointerCancel={handleTabsPointerUp}
          onPointerLeave={handleTabsPointerUp}
          className="cf-no-scrollbar flex flex-1 cursor-grab select-none items-center gap-2 overflow-x-auto py-1 active:cursor-grabbing"
        >
          <button
            type="button"
            aria-pressed={isAllQuickActive}
            onClick={() => {
              if (dragStateRef.current.moved) {
                dragStateRef.current.moved = false;
                return;
              }
              const nextFacets = { ...appliedFacets, classification: [] };
              setDraftFacets(nextFacets);
              commitQuery({ category: '', facets: nextFacets, page: 1 });
            }}
            className={`shrink-0 rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
              isAllQuickActive
                ? 'border-cf-navy bg-cf-sky text-cf-navy'
                : 'border-cf-border-strong bg-cf-surface text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
            }`}
          >
            All
          </button>
          {facets.categories.map((cat) => {
            const active = category === cat.slug;
            return (
              <button
                key={cat.slug}
                type="button"
                aria-pressed={active}
                onClick={() => handleQuickCategoryClick(active ? '' : cat.slug)}
                className={`shrink-0 rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
                  active
                    ? 'border-cf-navy bg-cf-sky text-cf-navy'
                    : 'border-cf-border-strong bg-cf-surface text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
                }`}
              >
                {cat.name}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={isObatBebasQuickActive}
            onClick={() => handleQuickClassTab('OBAT_BEBAS')}
            className={`shrink-0 rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
              isObatBebasQuickActive
                ? 'border-cf-navy bg-cf-sky text-cf-navy'
                : 'border-cf-border-strong bg-cf-surface text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
            }`}
          >
            Obat Bebas
          </button>
          <button
            type="button"
            aria-pressed={isObatKerasQuickActive}
            onClick={() => handleQuickClassTab('OBAT_KERAS')}
            className={`shrink-0 rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
              isObatKerasQuickActive
                ? 'border-cf-navy bg-cf-apricot text-cf-umber'
                : 'border-cf-border-strong bg-cf-surface text-cf-muted hover:bg-cf-apricot/40 hover:text-cf-umber'
            }`}
          >
            Obat Keras
          </button>
        </div>

        {canScrollTabsRight ? (
          <button
            type="button"
            aria-label="Scroll categories right"
            onClick={() => scrollTabsBy(220)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-cf-border-strong bg-cf-surface text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/70"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {validationError ? <ValidationErrorBanner className="mt-4" message={validationError} /> : null}
      {actionError ? <ValidationErrorBanner className="mt-4" message={actionError} /> : null}
      {feedback ? (
        <div
          role="status"
          className="mt-4 flex items-center justify-between gap-3 rounded-md border border-cf-border bg-cf-cyan/60 px-4 py-2.5 text-xs font-medium text-cf-navy"
        >
          <span>{feedback}</span>
          <Link href="/cart" className="font-semibold text-cf-navy hover:text-cf-ink">
            View Cart
          </Link>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          {(() => {
            const activeFilterCount =
              appliedFacets.classification.length +
              appliedFacets.dosageForm.length +
              (appliedFacets.inStock ? 1 : 0) +
              (appliedFacets.minPriceIdr || appliedFacets.maxPriceIdr ? 1 : 0);
            return (
              <>
          <button
            type="button"
            aria-expanded={mobileFiltersOpen}
            aria-controls="catalog-filters-panel"
            data-testid="pharmacy-filters-toggle"
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            className="mb-3 inline-flex w-full items-center justify-between rounded-lg border border-cf-border-strong bg-cf-surface px-4 py-2.5 text-sm font-semibold text-cf-navy shadow-card lg:hidden"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              <span>Filters</span>
              {activeFilterCount > 0 ? (
                <span
                  data-testid="pharmacy-filters-count"
                  className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-pill bg-cf-navy px-1.5 font-mono text-[10px] font-bold leading-none text-white tabular-nums"
                >
                  {activeFilterCount}
                </span>
              ) : null}
            </span>
            <span className="text-xs font-medium text-cf-muted">
              {mobileFiltersOpen ? 'Hide' : 'Show'}
            </span>
          </button>

          <div
            id="catalog-filters-panel"
            className={`${mobileFiltersOpen ? 'block' : 'hidden'} rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card lg:block`}
          >
            <div className="flex items-center justify-between border-b border-cf-border pb-3">
              <h2 className="inline-flex items-center gap-2 font-display text-sm font-semibold text-cf-ink">
                <SlidersHorizontal className="h-4 w-4 text-cf-navy" aria-hidden="true" />
                <span>Filters</span>
                {activeFilterCount > 0 ? (
                  <span
                    data-testid="pharmacy-sidebar-filters-count"
                    className="inline-flex h-4 min-w-[1rem] items-center justify-center rounded-pill bg-cf-navy px-1 font-mono text-[10px] font-bold leading-none text-white tabular-nums"
                  >
                    {activeFilterCount}
                  </span>
                ) : null}
              </h2>
              <button
                type="button"
                onClick={resetAll}
                className="text-xs font-semibold text-cf-navy hover:text-cf-ink"
              >
                Reset
              </button>
            </div>

            <fieldset className="mt-4">
              <legend className="text-xs font-semibold text-cf-ink">Drug Classification</legend>
              <div className="mt-2.5 space-y-2">
                {facets.classifications.map((cls) => (
                  <label
                    key={cls.code}
                    className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                  >
                    <input
                      type="checkbox"
                      checked={draftFacets.classification.includes(cls.code)}
                      onChange={() => handleToggleDraftClass(cls.code)}
                      className="h-4 w-4 rounded border-cf-border-strong accent-[#0F2942]"
                    />
                    <GolonganObatBadge classification={cls.code} compact />
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="mt-5 border-t border-cf-border pt-4">
              <legend className="text-xs font-semibold text-cf-ink">Dosage Form</legend>
              <div className="mt-2.5 space-y-2">
                {facets.dosageForms.map((form) => (
                  <label
                    key={form.bpomCode}
                    className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                  >
                    <input
                      type="checkbox"
                      checked={draftFacets.dosageForm.includes(form.bpomCode)}
                      onChange={() => handleToggleDraftForm(form.bpomCode)}
                      className="h-4 w-4 rounded border-cf-border-strong accent-[#0F2942]"
                    />
                    <span>{form.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {/* Dual-Handle Price Range Slider + string inputMode="numeric" inputs */}
            <div className="mt-5 border-t border-cf-border pt-4">
              <span className="block text-xs font-semibold text-cf-ink">Price Range (Rp)</span>

              <div className="relative mt-4 h-6" aria-label="Price range slider">
                <div className="absolute left-0 right-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-slate-200" />
                <div
                  className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-cf-navy"
                  style={rangeTrackStyle}
                />
                <input
                  type="range"
                  aria-label="Minimum price slider"
                  min={0}
                  max={sliderMax}
                  step={SLIDER_STEP}
                  value={draftMinSlider}
                  onChange={(e) => handleSliderMinChange(Number(e.target.value))}
                  className="cf-dual-range absolute inset-0 h-full w-full"
                />
                <input
                  type="range"
                  aria-label="Maximum price slider"
                  min={0}
                  max={sliderMax}
                  step={SLIDER_STEP}
                  value={draftMaxSlider}
                  onChange={(e) => handleSliderMaxChange(Number(e.target.value))}
                  className="cf-dual-range absolute inset-0 h-full w-full"
                />
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="min-price" className="block text-[11px] text-cf-muted">
                    Min (Rp)
                  </label>
                  <input
                    id="min-price"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="0"
                    value={draftFacets.minPriceIdr}
                    onChange={(event) => handlePriceTextChange('minPriceIdr', event.target.value)}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="max-price" className="block text-[11px] text-cf-muted">
                    Max (Rp)
                  </label>
                  <input
                    id="max-price"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder={String(sliderMax)}
                    value={draftFacets.maxPriceIdr}
                    onChange={(event) => handlePriceTextChange('maxPriceIdr', event.target.value)}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* In-stock checkbox aligned cleanly on the left with all other checkboxes */}
            <div className="mt-5 border-t border-cf-border pt-4">
              <label
                htmlFor="filter-in-stock"
                className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-cf-ink"
              >
                <input
                  id="filter-in-stock"
                  type="checkbox"
                  checked={draftFacets.inStock}
                  onChange={(event) =>
                    setDraftFacets((prev) => ({ ...prev, inStock: event.target.checked }))
                  }
                  className="h-4 w-4 rounded border-cf-border-strong accent-[#0F2942]"
                />
                <span>In-stock only</span>
              </label>
            </div>

            {/* Explicit Apply & Clear buttons */}
            <div className="mt-5 flex items-center gap-2 border-t border-cf-border pt-4">
              <button
                type="button"
                onClick={handleApplyFilters}
                className="flex-1 rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white transition-colors duration-micro hover:bg-[#163A5C]"
              >
                Apply
              </button>
              <button
                type="button"
                onClick={resetAll}
                className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60"
              >
                Clear
              </button>
            </div>
          </div>
              </>
            );
          })()}
        </aside>

        <section aria-label="Pharmacy products" className="lg:col-span-9">
          <div ref={gridTopRef} className="scroll-mt-24" />
          {apiError ? (
            <ApiErrorBanner
              message={apiError}
              onRetry={() =>
                void fetchCatalog({
                  q,
                  category,
                  sort,
                  page,
                  ...appliedFacets,
                })
              }
            />
          ) : loading ? (
            <SkeletonCardGrid
              count={6}
              colsClass="grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3"
              cardHeightClass="h-96"
              label="Loading medicine cards"
            />
          ) : items.length === 0 ? (
            <EmptyState
              title="No matching medicines"
              description="Try clearing your search term, category, classification, or price filter to browse verified medicines."
              action={
                <button
                  type="button"
                  onClick={resetAll}
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  Reset Filters
                </button>
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((item, idx) => {
                  const saved = wishlistedIds.has(item.id);
                  const isBusy = busyProductId === item.id;
                  const stockOk = item.stockAvailable ?? item.inStock;
                  return (
                    <ScrollReveal3D key={item.id} index={idx} className="h-full">
                      <article className="cf-card-interactive flex h-full flex-col justify-between overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card hover:border-cf-border-strong hover:shadow-nav">
                        {/* Clean breathable fixed aspect-ratio image zone */}
                        <div className="relative flex aspect-[4/3] w-full shrink-0 items-center justify-center bg-gradient-to-br from-cf-cyan/55 to-white p-6">
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-pressed={saved}
                            aria-label={
                              saved
                                ? `Remove ${item.name} from wishlist`
                                : `Save ${item.name} to wishlist`
                            }
                            onClick={() => void handleToggleWishlist(item.id, item.name)}
                            className={`absolute right-3 top-3 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-cf-border bg-white/95 transition-colors duration-micro disabled:opacity-50 ${
                              saved ? 'text-cf-danger' : 'text-cf-muted hover:text-cf-navy'
                            }`}
                          >
                            <Heart
                              className={`h-4 w-4 ${saved ? 'fill-current' : ''}`}
                              aria-hidden="true"
                            />
                          </button>

                          <Link
                            href={`/pharmacy/${item.slug}`}
                            className="flex h-full w-full items-center justify-center focus:outline-none"
                            aria-label={`View clinical details for ${item.name}`}
                          >
                            {item.imageUrls?.[0] ? (
                              <img
                                src={item.imageUrls[0]}
                                alt={`${item.name} product photo`}
                                loading="lazy"
                                decoding="async"
                                className="max-h-36 max-w-full rounded-md object-contain"
                              />
                            ) : (
                              <span className="inline-flex h-20 w-20 items-center justify-center rounded-lg border border-cf-border bg-cf-surface text-cf-navy shadow-card">
                                <Pill className="h-8 w-8" aria-hidden="true" />
                              </span>
                            )}
                          </Link>
                        </div>

                        {/* Spacious symmetrical card body with aligned slots */}
                        <div className="flex flex-1 flex-col p-5">
                          <div className="flex min-h-[2.75rem] items-start justify-between gap-2">
                            <Link
                              href={`/pharmacy/${item.slug}`}
                              className="line-clamp-2 font-display text-base font-semibold leading-snug text-cf-ink hover:text-cf-navy"
                            >
                              {item.name}
                            </Link>
                            {item.reviewCount > 0 ? (
                              <span className="inline-flex shrink-0 items-center gap-1 pt-0.5 text-xs font-medium text-cf-muted tabular-nums">
                                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" aria-hidden="true" />
                                <span>{item.avgRating.toFixed(1)}</span>
                              </span>
                            ) : null}
                          </div>

                          <p className="mt-1 min-h-[2rem] line-clamp-2 text-xs leading-relaxed text-cf-muted">
                            {item.manufacturer.companyName} · {item.dosageForm.name}
                          </p>

                          {/* Classification & BPOM marks cleanly UNDER manufacturer title */}
                          <div className="mt-3 flex min-h-[1.75rem] flex-wrap items-center gap-2">
                            <GolonganObatBadge classification={item.classification.code} compact />
                            <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#14532D]">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              <span>BPOM</span>
                            </span>
                          </div>

                          {/* Clean stock availability status — zero raw unit counts */}
                          <div className="mt-3 flex min-h-[1.5rem] items-center">
                            <span
                              className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                                stockOk
                                  ? 'bg-[#DCFCE7] text-[#14532D]'
                                  : 'bg-[#FEE2E2] text-[#7F1D1D]'
                              }`}
                            >
                              {stockOk ? 'Stock Available' : 'Stock Unavailable'}
                            </span>
                          </div>

                          <div className="mt-auto flex items-center justify-between gap-2 border-t border-cf-border pt-4">
                            <span className="font-mono text-base font-bold text-cf-ink tabular-nums">
                              {formatIdr(item.priceIdr)}
                            </span>
                            {item.isObatKeras ? (
                              <Link
                                href={`/pharmacy/${item.slug}#consult-specialist`}
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-pill bg-cf-apricot px-3.5 py-2 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
                              >
                                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Consult Doctor</span>
                              </Link>
                            ) : stockOk ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleAddToCart(item.id, item.name)}
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>Add to Cart</span>
                              </button>
                            ) : (
                              <span className="shrink-0 rounded-pill border border-cf-border-strong bg-white px-3 py-2 text-xs font-medium text-cf-muted">
                                Unavailable
                              </span>
                            )}
                          </div>
                        </div>
                      </article>
                    </ScrollReveal3D>
                  );
                })}
              </div>

              {pagination.totalPages > 1 ? (
                <nav
                  aria-label="Catalog pagination"
                  className="mt-8 flex flex-wrap items-center justify-center gap-2"
                >
                  <button
                    type="button"
                    disabled={pagination.page <= 1}
                    onClick={() => commitQuery({ page: pagination.page - 1 }, true)}
                    className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Previous</span>
                  </button>

                  {pageNumbers.map((num) => {
                    const active = num === pagination.page;
                    return (
                      <button
                        key={num}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => commitQuery({ page: num }, true)}
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-full border font-mono text-xs font-semibold tabular-nums transition-colors duration-micro ${
                          active
                            ? 'border-cf-navy bg-cf-navy text-white'
                            : 'border-cf-border-strong bg-cf-surface text-cf-navy hover:bg-cf-cyan/60'
                        }`}
                      >
                        {num}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => commitQuery({ page: pagination.page + 1 }, true)}
                    className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </nav>
              ) : null}
            </>
          )}
        </section>
      </div>

      <FeedbackPopupModal
        open={Boolean(popup)}
        variant={popup?.variant}
        title={popup?.title ?? ''}
        description={popup?.description ?? ''}
        details={popup?.details}
        primaryAction={popup?.primaryAction}
        secondaryAction={popup?.secondaryAction}
        onClose={() => setPopup(null)}
      />
    </div>
  );
}
