'use client';

import { formatIdr, type DrugClassification } from '@clinic-fourteens/shared';
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Loader2,
  Pill,
  Search,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Stethoscope,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { ScrollReveal } from '@/components/ui/ScrollReveal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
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

export function PharmacyCatalogClient({
  initialData,
  initialQuery,
}: PharmacyCatalogClientProps) {
  const router = useRouter();

  const [data, setData] = useState<PharmacyCatalogResponse | null>(initialData);
  const [loading, setLoading] = useState(initialData === null);
  const [apiError, setApiError] = useState<string | null>(
    initialData === null ? 'Unable to load the pharmacy catalog right now.' : null,
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState(initialQuery.q);
  const [q, setQ] = useState(initialQuery.q);
  const [category, setCategory] = useState(initialQuery.category);
  const [selectedClasses, setSelectedClasses] = useState<DrugClassification[]>(
    initialQuery.classification as DrugClassification[],
  );
  const [selectedForms, setSelectedForms] = useState<string[]>(initialQuery.dosageForm);
  const [inStock, setInStock] = useState(initialQuery.inStock);
  const [minPrice, setMinPrice] = useState(initialQuery.minPriceIdr);
  const [maxPrice, setMaxPrice] = useState(initialQuery.maxPriceIdr);
  const [sort, setSort] = useState(initialQuery.sort);
  const [page, setPage] = useState(initialQuery.page);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [wishlistedIds, setWishlistedIds] = useState<Set<string>>(new Set());
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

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
      if (params.minPriceIdr && params.maxPriceIdr) {
        const minVal = Number(params.minPriceIdr);
        const maxVal = Number(params.maxPriceIdr);
        if (Number.isFinite(minVal) && Number.isFinite(maxVal) && minVal > maxVal) {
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

  const applyFilterChange = (
    patch: Partial<{
      q: string;
      category: string;
      classification: DrugClassification[];
      dosageForm: string[];
      inStock: boolean;
      minPriceIdr: string;
      maxPriceIdr: string;
      sort: 'relevance' | 'price_asc' | 'price_desc' | 'top_rated';
      page: number;
    }>,
  ) => {
    const next = {
      q: patch.q ?? q,
      category: patch.category !== undefined ? patch.category : category,
      classification: patch.classification ?? selectedClasses,
      dosageForm: patch.dosageForm ?? selectedForms,
      inStock: patch.inStock ?? inStock,
      minPriceIdr: patch.minPriceIdr ?? minPrice,
      maxPriceIdr: patch.maxPriceIdr ?? maxPrice,
      sort: patch.sort ?? sort,
      page: patch.page ?? 1,
    };
    setQ(next.q);
    setCategory(next.category);
    setSelectedClasses(next.classification);
    setSelectedForms(next.dosageForm);
    setInStock(next.inStock);
    setMinPrice(next.minPriceIdr);
    setMaxPrice(next.maxPriceIdr);
    setSort(next.sort);
    setPage(next.page);
    void fetchCatalog(next);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    applyFilterChange({ q: searchInput.trim().slice(0, 100), page: 1 });
  };

  const toggleClass = (val: DrugClassification) => {
    const next = selectedClasses.includes(val)
      ? selectedClasses.filter((item) => item !== val)
      : [...selectedClasses, val];
    applyFilterChange({ classification: next, page: 1 });
  };

  const toggleForm = (bpomCode: string) => {
    const next = selectedForms.includes(bpomCode)
      ? selectedForms.filter((item) => item !== bpomCode)
      : [...selectedForms, bpomCode];
    applyFilterChange({ dosageForm: next, page: 1 });
  };

  const resetAll = () => {
    setSearchInput('');
    applyFilterChange({
      q: '',
      category: '',
      classification: [],
      dosageForm: [],
      inStock: false,
      minPriceIdr: '',
      maxPriceIdr: '',
      sort: 'relevance',
      page: 1,
    });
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
    setFeedback(alreadySaved ? `${name} removed from wishlist.` : `${name} saved to wishlist.`);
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
  };

  const facets = data?.facets ?? { categories: [], classifications: [], dosageForms: [] };
  const items = data?.items ?? [];
  const pagination = data?.pagination ?? { page: 1, pageSize: 12, total: 0, totalPages: 1 };
  const isAllQuickActive = !category && selectedClasses.length === 0;
  const isObatBebasQuickActive =
    !category && selectedClasses.length === 1 && selectedClasses[0] === 'OBAT_BEBAS';
  const isObatKerasQuickActive =
    !category && selectedClasses.length === 1 && selectedClasses[0] === 'OBAT_KERAS';

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-12 pt-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-cf-muted">
        <Link href="/" className="hover:text-cf-navy">
          Home
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-medium text-cf-ink">Pharmacy Catalog</span>
      </nav>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-cf-ink">
            Pharmacy Catalog
          </h1>
          <p className="mt-1 text-sm text-cf-muted">
            BPOM-verified medicines with live unexpired FEFO batch availability.
          </p>
        </div>
        <p className="font-mono text-xs text-cf-muted tabular-nums">
          {pagination.total} {pagination.total === 1 ? 'product' : 'products'} found
        </p>
      </div>

      {/* Search & Sort Bar */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <form onSubmit={handleSearchSubmit} className="flex flex-1 items-center gap-2 sm:max-w-lg">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              maxLength={100}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search medicine, symptom, or BPOM NIE..."
              aria-label="Search medicine, active ingredient, symptom, or BPOM NIE"
              className="w-full rounded-pill border border-cf-border-strong bg-cf-surface py-2.5 pl-10 pr-9 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput('');
                  applyFilterChange({ q: '', page: 1 });
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-cf-muted hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <button
            type="submit"
            className="shrink-0 rounded-pill bg-cf-sky px-5 py-2.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
          >
            Search
          </button>
        </form>

        <div className="flex items-center gap-2">
          <label htmlFor="catalog-sort" className="text-xs font-medium text-cf-muted">
            Sort by
          </label>
          <select
            id="catalog-sort"
            value={sort}
            onChange={(event) =>
              applyFilterChange({
                sort: event.target.value as 'relevance' | 'price_asc' | 'price_desc' | 'top_rated',
                page: 1,
              })
            }
            className="rounded-pill border border-cf-border-strong bg-cf-surface px-3.5 py-2 text-xs font-medium text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          >
            <option value="relevance">Relevance</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="top_rated">Top Rated</option>
          </select>
        </div>
      </div>

      {/* Quick Filter Chips */}
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Quick category filters">
        <button
          type="button"
          aria-pressed={isAllQuickActive}
          onClick={() => applyFilterChange({ category: '', classification: [], page: 1 })}
          className={`rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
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
              onClick={() =>
                applyFilterChange({
                  category: active ? '' : cat.slug,
                  page: 1,
                })
              }
              className={`rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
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
          onClick={() =>
            applyFilterChange({
              category: '',
              classification: isObatBebasQuickActive ? [] : ['OBAT_BEBAS'],
              page: 1,
            })
          }
          className={`rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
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
          onClick={() =>
            applyFilterChange({
              category: '',
              classification: isObatKerasQuickActive ? [] : ['OBAT_KERAS'],
              page: 1,
            })
          }
          className={`rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
            isObatKerasQuickActive
              ? 'border-cf-navy bg-cf-apricot text-cf-umber'
              : 'border-cf-border-strong bg-cf-surface text-cf-muted hover:bg-cf-apricot/40 hover:text-cf-umber'
          }`}
        >
          Obat Keras
        </button>
      </div>

      {validationError ? <ValidationErrorBanner className="mt-4" message={validationError} /> : null}
      {actionError ? <ValidationErrorBanner className="mt-4" message={actionError} /> : null}
      {feedback ? (
        <div
          role="status"
          className="mt-4 flex items-center justify-between gap-3 rounded-md border border-cf-border bg-cf-cyan/60 px-4 py-2.5 text-xs font-medium text-cf-navy"
        >
          <span>{feedback}</span>
          <Link href="/cart" className="font-semibold underline hover:text-cf-ink">
            View Cart
          </Link>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <button
            type="button"
            aria-expanded={mobileFiltersOpen}
            aria-controls="catalog-filters-panel"
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            className="mb-3 inline-flex w-full items-center justify-between rounded-lg border border-cf-border-strong bg-cf-surface px-4 py-2.5 text-sm font-semibold text-cf-navy shadow-card lg:hidden"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              <span>Filters</span>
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
              </h2>
              <button
                type="button"
                onClick={resetAll}
                className="text-xs font-semibold text-cf-navy hover:underline"
              >
                Reset All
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
                      checked={selectedClasses.includes(cls.code)}
                      onChange={() => toggleClass(cls.code)}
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
                      checked={selectedForms.includes(form.bpomCode)}
                      onChange={() => toggleForm(form.bpomCode)}
                      className="h-4 w-4 rounded border-cf-border-strong accent-[#0F2942]"
                    />
                    <span>{form.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-5 border-t border-cf-border pt-4">
              <span className="block text-xs font-semibold text-cf-ink">Price Range (Rp)</span>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="min-price" className="sr-only">
                    Minimum price IDR
                  </label>
                  <input
                    id="min-price"
                    type="number"
                    min={0}
                    step={1000}
                    placeholder="Min"
                    value={minPrice}
                    onChange={(event) => setMinPrice(event.target.value)}
                    className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="max-price" className="sr-only">
                    Maximum price IDR
                  </label>
                  <input
                    id="max-price"
                    type="number"
                    min={0}
                    step={1000}
                    placeholder="Max"
                    value={maxPrice}
                    onChange={(event) => setMaxPrice(event.target.value)}
                    className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => applyFilterChange({ minPriceIdr: minPrice, maxPriceIdr: maxPrice, page: 1 })}
                className="mt-2 w-full rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60"
              >
                Apply Price
              </button>
            </div>

            <div className="mt-5 border-t border-cf-border pt-4">
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-cf-ink">
                <span>In-Stock Only (Unexpired)</span>
                <input
                  type="checkbox"
                  checked={inStock}
                  onChange={(event) => applyFilterChange({ inStock: event.target.checked, page: 1 })}
                  className="h-4 w-4 accent-[#0F2942]"
                />
              </label>
            </div>
          </div>
        </aside>

        <section aria-label="Pharmacy products" className="lg:col-span-9">
          {apiError ? (
            <ApiErrorBanner
              message={apiError}
              onRetry={() =>
                void fetchCatalog({
                  q,
                  category,
                  classification: selectedClasses,
                  dosageForm: selectedForms,
                  inStock,
                  minPriceIdr: minPrice,
                  maxPriceIdr: maxPrice,
                  sort,
                  page,
                })
              }
            />
          ) : loading ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <LoadingSkeleton key={idx} heightClass="h-80" label="Loading medicine card" />
              ))}
            </div>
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
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((item, idx) => {
                  const saved = wishlistedIds.has(item.id);
                  const isBusy = busyProductId === item.id;
                  return (
                    <ScrollReveal key={item.id} index={idx}>
                      <article className="flex h-full flex-col overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card transition-colors duration-micro hover:border-cf-border-strong">
                        <div className="relative flex h-44 flex-col justify-between bg-gradient-to-br from-cf-cyan/70 to-white p-4">
                          <div className="flex items-start justify-between gap-2">
                            <GolonganObatBadge classification={item.classification.code} />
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
                              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-cf-border bg-white/90 transition-colors duration-micro disabled:opacity-50 ${
                                saved
                                  ? 'text-cf-danger'
                                  : 'text-cf-muted hover:text-cf-navy'
                              }`}
                            >
                              <Heart
                                className={`h-4 w-4 ${saved ? 'fill-current' : ''}`}
                                aria-hidden="true"
                              />
                            </button>
                          </div>

                          <Link
                            href={`/pharmacy/${item.slug}`}
                            className="flex items-center justify-center py-2 focus:outline-none"
                            aria-label={`View clinical specifications for ${item.name}`}
                          >
                            {item.imageUrls?.[0] ? (
                              <span className="inline-flex h-24 w-24 items-center justify-center overflow-hidden rounded-lg border border-cf-border bg-white p-1 shadow-card">
                                <img
                                  src={item.imageUrls[0]}
                                  alt={`${item.name} product photo`}
                                  className="h-full w-full object-contain"
                                />
                              </span>
                            ) : (
                              <span className="inline-flex h-16 w-16 items-center justify-center rounded-lg border border-cf-border bg-cf-surface text-cf-navy shadow-card">
                                <Pill className="h-7 w-7" aria-hidden="true" />
                              </span>
                            )}
                          </Link>

                          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-cf-muted">
                            <span className="inline-flex items-center gap-1 text-[#15803D]">
                              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>BPOM Verified</span>
                            </span>
                            <span className="font-mono tabular-nums">{item.bpomNie}</span>
                          </div>
                        </div>

                        <div className="flex flex-1 flex-col p-4">
                          <div className="flex items-start justify-between gap-2">
                            <Link
                              href={`/pharmacy/${item.slug}`}
                              className="font-display text-base font-semibold text-cf-ink hover:text-cf-navy hover:underline"
                            >
                              {item.name}
                            </Link>
                            {item.reviewCount > 0 ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-cf-muted tabular-nums">
                                <Star className="h-3.5 w-3.5 text-cf-umber" aria-hidden="true" />
                                <span>{item.avgRating.toFixed(1)}</span>
                              </span>
                            ) : null}
                          </div>

                          <p className="mt-0.5 text-xs text-cf-muted">
                            {item.manufacturer.companyName} · {item.dosageForm.name}
                          </p>
                          <p className="mt-1.5 font-mono text-[11px] tabular-nums text-cf-muted">
                            {item.inStock
                              ? `${item.availableStock} unexpired unit${item.availableStock === 1 ? '' : 's'} available`
                              : 'Out of unexpired stock'}
                          </p>

                          <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                            <span className="font-mono text-base font-semibold text-cf-ink tabular-nums">
                              {formatIdr(item.priceIdr)}
                            </span>
                            {item.isObatKeras ? (
                              <Link
                                href={`/pharmacy/${item.slug}#consult-specialist`}
                                className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-3.5 py-2 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
                              >
                                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Consult Doctor</span>
                              </Link>
                            ) : item.inStock ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleAddToCart(item.id, item.name)}
                                className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>Add to Cart</span>
                              </button>
                            ) : (
                              <span className="rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-medium text-cf-muted">
                                Out of Stock
                              </span>
                            )}
                          </div>
                        </div>
                      </article>
                    </ScrollReveal>
                  );
                })}
              </div>

              {pagination.totalPages > 1 ? (
                <nav
                  aria-label="Catalog pagination"
                  className="mt-8 flex items-center justify-center gap-2"
                >
                  <button
                    type="button"
                    disabled={pagination.page <= 1}
                    onClick={() => applyFilterChange({ page: pagination.page - 1 })}
                    className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Previous</span>
                  </button>
                  <span className="px-3 font-mono text-xs text-cf-muted tabular-nums">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => applyFilterChange({ page: pagination.page + 1 })}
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
    </div>
  );
}
