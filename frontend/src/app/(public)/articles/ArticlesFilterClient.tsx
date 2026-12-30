'use client';

import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { formatWibDate, type ArticlesListResponse } from '@/lib/public-api';

interface ArticlesFilterClientProps {
  initialData: ArticlesListResponse | null;
  initialError?: boolean;
  initialCategory?: string;
  initialQuery?: string;
  initialDrugCategories?: string[];
  initialTags?: string[];
  initialWriters?: string[];
}

interface FilterFacets {
  drugCategories: string[];
  tags: string[];
  writers: string[];
}

const EMPTY_FACETS: FilterFacets = { drugCategories: [], tags: [], writers: [] };

export function ArticlesFilterClient({
  initialData,
  initialError = false,
  initialCategory = 'All',
  initialQuery = '',
  initialDrugCategories = [],
  initialTags = [],
  initialWriters = [],
}: ArticlesFilterClientProps) {
  const filterPanelId = useId();
  const filterContainerRef = useRef<HTMLDivElement | null>(null);

  const [data, setData] = useState<ArticlesListResponse | null>(initialData);
  const [category, setCategory] = useState(initialCategory);
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState(1);

  // Applied multi-checkbox facets (trigger API fetch on Apply / chip removal / Clear all)
  const [appliedFacets, setAppliedFacets] = useState<FilterFacets>({
    drugCategories: initialDrugCategories,
    tags: initialTags,
    writers: initialWriters,
  });

  // Staged local checkbox selections (MUST NOT fire fetches until Apply is clicked)
  const [draftFacets, setDraftFacets] = useState<FilterFacets>({
    drugCategories: initialDrugCategories,
    tags: initialTags,
    writers: initialWriters,
  });

  const [filterOpen, setFilterOpen] = useState(false);
  const [writerSearch, setWriterSearch] = useState('');
  const [writerOptions, setWriterOptions] = useState<Array<{ id: string; fullName: string }>>(
    initialData?.writers ?? [],
  );

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [validationError, setValidationError] = useState<string | null>(null);

  const loadArticles = useCallback(
    async (
      nextCategory: string,
      nextQuery: string,
      nextFacets: FilterFacets,
      nextPage: number,
    ) => {
      const trimmed = nextQuery.trim();
      if (trimmed.length > 100) {
        setValidationError('Search query must be at most 100 characters.');
        return;
      }
      setValidationError(null);
      setLoading(true);
      setError(false);

      try {
        const params = new URLSearchParams({
          page: String(nextPage),
          pageSize: '12',
        });
        if (nextCategory !== 'All') params.set('category', nextCategory);
        if (trimmed) params.set('q', trimmed);
        for (const dc of nextFacets.drugCategories) params.append('drugCategory', dc);
        for (const tg of nextFacets.tags) params.append('tag', tg);
        for (const wr of nextFacets.writers) params.append('writer', wr);

        const res = await fetch(`/api/public/articles?${params.toString()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error('Failed to load articles');
        const json = (await res.json()) as ArticlesListResponse;
        setData(json);
        if (json.writers && writerSearch.trim() === '') {
          setWriterOptions(json.writers);
        }
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [writerSearch],
  );

  useEffect(() => {
    if (!filterOpen) return;
    const onOutside = (event: MouseEvent) => {
      if (
        filterContainerRef.current &&
        !filterContainerRef.current.contains(event.target as Node)
      ) {
        setFilterOpen(false);
      }
    };
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFilterOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [filterOpen]);

  // Filter writers locally immediately and refresh from backend writer facet when open
  const filteredWriters = writerOptions.filter((w) => {
    const needle = writerSearch.trim().toLowerCase();
    if (!needle) return true;
    return w.fullName.toLowerCase().includes(needle);
  });

  const handleToggleFilter = () => {
    if (!filterOpen) {
      setDraftFacets(appliedFacets);
    }
    setFilterOpen((prev) => !prev);
  };

  const toggleDraftValue = (group: keyof FilterFacets, value: string) => {
    setDraftFacets((prev) => {
      const exists = prev[group].includes(value);
      return {
        ...prev,
        [group]: exists ? prev[group].filter((v) => v !== value) : [...prev[group], value],
      };
    });
  };

  const handleApplyFacets = () => {
    setAppliedFacets(draftFacets);
    setPage(1);
    setFilterOpen(false);
    void loadArticles(category, query, draftFacets, 1);
  };

  const handleClearAll = () => {
    setDraftFacets(EMPTY_FACETS);
    setAppliedFacets(EMPTY_FACETS);
    setWriterSearch('');
    setPage(1);
    void loadArticles(category, query, EMPTY_FACETS, 1);
  };

  const handleRemoveChip = (group: keyof FilterFacets, value: string) => {
    const next: FilterFacets = {
      ...appliedFacets,
      [group]: appliedFacets[group].filter((v) => v !== value),
    };
    setAppliedFacets(next);
    setDraftFacets(next);
    setPage(1);
    void loadArticles(category, query, next, 1);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    void loadArticles(category, query, appliedFacets, 1);
  };

  const handleQuickCategory = (cat: string) => {
    setCategory(cat);
    setPage(1);
    void loadArticles(cat, query, appliedFacets, 1);
  };

  const categories = ['All', ...(data?.categories ?? [])];
  const drugCategories = data?.drugCategories ?? [];
  const tags = data?.tags ?? [];
  const tagLabelMap = new Map(tags.map((t) => [t.code, t.label]));
  const drugNameMap = new Map(drugCategories.map((d) => [d.slug, d.name]));
  const writerNameMap = new Map((data?.writers ?? writerOptions).map((w) => [w.id, w.fullName]));

  const activeCount =
    appliedFacets.drugCategories.length +
    appliedFacets.tags.length +
    appliedFacets.writers.length;

  const hasAnyFilter = activeCount > 0 || category !== 'All' || query.trim() !== '';

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <form onSubmit={handleSearchSubmit} className="flex-1">
            <label htmlFor="article-search" className="block text-sm font-semibold text-cf-ink">
              Search health articles
            </label>
            <div className="mt-2 flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
                  aria-hidden="true"
                />
                <input
                  id="article-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search BPOM, medication safety, telemedicine..."
                  aria-invalid={Boolean(validationError)}
                  aria-describedby={validationError ? 'article-search-error' : undefined}
                  className="w-full rounded-pill border border-cf-border-strong bg-white py-2.5 pl-10 pr-4 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
              <button
                type="submit"
                className="shrink-0 rounded-pill bg-cf-sky px-4 py-2.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
              >
                Search
              </button>
            </div>
          </form>

          {/* Compact Filters Trigger + Popover (Desktop grid / Mobile bottom sheet) */}
          <div ref={filterContainerRef} className="relative shrink-0">
            <button
              type="button"
              onClick={handleToggleFilter}
              aria-expanded={filterOpen}
              aria-controls={filterPanelId}
              className="inline-flex w-full items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-white px-4 py-2.5 text-xs font-semibold text-cf-navy shadow-card transition-colors duration-micro hover:border-cf-navy hover:bg-cf-cyan/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy sm:w-auto"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Filters</span>
              {activeCount > 0 ? (
                <span
                  data-testid="articles-filter-count"
                  className="inline-flex h-4 min-w-[1rem] items-center justify-center rounded-pill bg-cf-navy px-1 font-mono text-[10px] font-bold leading-none text-white tabular-nums"
                >
                  {activeCount}
                </span>
              ) : null}
            </button>

            {filterOpen ? (
              <>
                <div
                  className="fixed inset-0 z-40 bg-[#0F2942]/30 md:hidden"
                  aria-hidden="true"
                  onClick={() => setFilterOpen(false)}
                />
                <div
                  id={filterPanelId}
                  role="region"
                  aria-label="Article multi-select filters"
                  className="fixed inset-x-0 bottom-0 z-50 max-h-[82vh] overflow-y-auto rounded-t-2xl border border-cf-border-strong bg-cf-surface p-5 shadow-modal md:absolute md:inset-x-auto md:bottom-auto md:right-0 md:top-12 md:w-[34rem] md:rounded-lg"
                >
                  <div className="mb-4 flex items-center justify-between gap-2 border-b border-cf-border pb-3">
                    <div>
                      <p className="font-display text-sm font-bold text-cf-ink">Filter Articles</p>
                      <p className="text-[11px] text-cf-muted">
                        Select options below, then click Apply to update results.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFilterOpen(false)}
                      aria-label="Close filters panel"
                      className="rounded-md p-1 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="space-y-4">
                    {/* Drug Categories */}
                    {drugCategories.length > 0 ? (
                      <fieldset>
                        <legend className="mb-2 text-xs font-semibold text-cf-ink">
                          Drug Categories
                        </legend>
                        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                          {drugCategories.map((dc) => {
                            const checked = draftFacets.drugCategories.includes(dc.slug);
                            return (
                              <label
                                key={dc.slug}
                                className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors duration-micro ${
                                  checked
                                    ? 'border-cf-navy bg-cf-sky/50 font-semibold text-cf-navy'
                                    : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleDraftValue('drugCategories', dc.slug)}
                                  className="h-3.5 w-3.5 rounded border-cf-border-strong accent-cf-navy"
                                />
                                <span className="truncate">{dc.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    ) : null}

                    {/* Article Tag / Topic */}
                    {tags.length > 0 ? (
                      <fieldset>
                        <legend className="mb-2 text-xs font-semibold text-cf-ink">
                          Article Tag / Topic
                        </legend>
                        <div className="grid grid-cols-2 gap-2">
                          {tags.map((tg) => {
                            const checked = draftFacets.tags.includes(tg.code);
                            return (
                              <label
                                key={tg.code}
                                className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors duration-micro ${
                                  checked
                                    ? 'border-cf-navy bg-cf-sky/50 font-semibold text-cf-navy'
                                    : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleDraftValue('tags', tg.code)}
                                  className="h-3.5 w-3.5 rounded border-cf-border-strong accent-cf-navy"
                                />
                                <span className="truncate">{tg.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    ) : null}

                    {/* Article Writers with live search */}
                    <fieldset>
                      <legend className="mb-2 text-xs font-semibold text-cf-ink">
                        Article Writers
                      </legend>
                      <div className="relative mb-2">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cf-muted"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={writerSearch}
                          onChange={(e) => setWriterSearch(e.target.value)}
                          placeholder="Search writers..."
                          aria-label="Search writers"
                          className="w-full rounded-pill border border-cf-border-strong bg-white py-1.5 pl-8 pr-3 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none"
                        />
                      </div>
                      {filteredWriters.length === 0 ? (
                        <p className="text-xs text-cf-muted">No writers match your search.</p>
                      ) : (
                        <div className="grid max-h-36 grid-cols-2 gap-2 overflow-y-auto pr-1">
                          {filteredWriters.map((w) => {
                            const checked = draftFacets.writers.includes(w.id);
                            return (
                              <label
                                key={w.id}
                                className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors duration-micro ${
                                  checked
                                    ? 'border-cf-navy bg-cf-sky/50 font-semibold text-cf-navy'
                                    : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleDraftValue('writers', w.id)}
                                  className="h-3.5 w-3.5 rounded border-cf-border-strong accent-cf-navy"
                                />
                                <span className="truncate">{w.fullName}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </fieldset>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2 border-t border-cf-border pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftFacets(EMPTY_FACETS);
                        setWriterSearch('');
                      }}
                      className="rounded-pill px-3 py-2 text-xs font-semibold text-cf-muted transition-colors hover:bg-cf-cyan/40 hover:text-cf-navy"
                    >
                      Clear selection
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyFacets}
                      className="rounded-pill bg-cf-navy px-5 py-2 text-xs font-semibold text-white transition-colors duration-micro hover:bg-[#163A5C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-sky"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </div>

        {validationError ? (
          <ValidationErrorBanner
            id="article-search-error"
            message={validationError}
            className="mt-3"
          />
        ) : null}

        {/* Active Filter Chips */}
        {activeCount > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {appliedFacets.drugCategories.map((slug) => (
              <span
                key={`dc-${slug}`}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-cf-cyan/60 px-2.5 py-1 text-xs font-medium text-cf-navy"
              >
                <span>{drugNameMap.get(slug) ?? slug}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveChip('drugCategories', slug)}
                  aria-label={`Remove ${drugNameMap.get(slug) ?? slug}`}
                  className="rounded-full p-0.5 hover:bg-cf-sky"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            {appliedFacets.tags.map((code) => (
              <span
                key={`tg-${code}`}
                className="inline-flex items-center gap-1 rounded-pill border border-[#F5C690] bg-cf-apricot/40 px-2.5 py-1 text-xs font-medium text-cf-umber"
              >
                <span>{tagLabelMap.get(code) ?? code}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveChip('tags', code)}
                  aria-label={`Remove ${tagLabelMap.get(code) ?? code}`}
                  className="rounded-full p-0.5 hover:bg-cf-apricot"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            {appliedFacets.writers.map((id) => (
              <span
                key={`wr-${id}`}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-cf-sky/50 px-2.5 py-1 text-xs font-medium text-cf-navy"
              >
                <span>{writerNameMap.get(id) ?? 'Writer'}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveChip('writers', id)}
                  aria-label={`Remove writer ${writerNameMap.get(id) ?? id}`}
                  className="rounded-full p-0.5 hover:bg-cf-sky"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={handleClearAll}
              className="rounded-pill px-2.5 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/40"
            >
              Clear all
            </button>
          </div>
        ) : null}

        {/* Quick Category Tabs (apply immediately) */}
        <div
          className="mt-4 flex flex-wrap gap-2"
          role="group"
          aria-label="Filter articles by category"
        >
          {categories.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => handleQuickCategory(cat)}
                className={`rounded-pill border px-3.5 py-1.5 text-xs font-semibold transition-colors duration-micro ${
                  active
                    ? 'border-cf-navy bg-cf-sky text-cf-navy'
                    : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/60 hover:text-cf-navy'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {error ? (
        <ApiErrorBanner
          title="Unable to load articles"
          message="Please retry to fetch published health articles."
          onRetry={() => void loadArticles(category, query, appliedFacets, page)}
        />
      ) : loading ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          <LoadingSkeleton heightClass="h-52" label="Loading health article" />
          <LoadingSkeleton heightClass="h-52" label="Loading health article" />
          <LoadingSkeleton heightClass="h-52" label="Loading health article" />
        </div>
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title="No published articles match your filter"
          description="Try clearing some filters or searching with a broader keyword."
          action={
            hasAnyFilter ? (
              <button
                type="button"
                onClick={() => {
                  setCategory('All');
                  setQuery('');
                  setAppliedFacets(EMPTY_FACETS);
                  setDraftFacets(EMPTY_FACETS);
                  setWriterSearch('');
                  setPage(1);
                  void loadArticles('All', '', EMPTY_FACETS, 1);
                }}
                className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Reset filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {data.items.map((article) => (
              <article
                key={article.id}
                className="flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card transition-all duration-micro hover:border-cf-border-strong hover:shadow-nav"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-cf-muted">
                  <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2.5 py-0.5 font-semibold text-cf-navy">
                    <BookOpen className="h-3 w-3" aria-hidden="true" />
                    {article.category}
                  </span>
                  <span className="font-mono tabular-nums">
                    {article.readingTimeMinutes} min read
                  </span>
                </div>
                <h2 className="mt-3 font-display text-lg font-semibold leading-snug text-cf-ink">
                  <Link
                    href={`/articles/${article.slug}`}
                    className="rounded-sm transition-colors duration-micro hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
                  >
                    {article.title}
                  </Link>
                </h2>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-cf-muted">
                  {article.excerpt}
                </p>
                {article.drugCategories && article.drugCategories.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {article.drugCategories.map((dc) => (
                      <span
                        key={`${article.id}-${dc.slug}`}
                        className="rounded-pill border border-cf-border bg-white px-2 py-0.5 text-[11px] font-medium text-cf-navy"
                      >
                        {dc.name}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="mt-4 flex items-center justify-between border-t border-cf-border pt-3 text-xs text-cf-muted">
                  <span>{article.authorName}</span>
                  <span>{formatWibDate(article.publishedAt)}</span>
                </div>
              </article>
            ))}
          </div>

          {data.pagination.totalPages > 1 ? (
            <nav
              aria-label="Articles pagination"
              className="flex items-center justify-center gap-3 pt-2"
            >
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => {
                  const nextPage = Math.max(1, page - 1);
                  setPage(nextPage);
                  void loadArticles(category, query, appliedFacets, nextPage);
                }}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Previous
              </button>
              <span className="font-mono text-xs text-cf-muted tabular-nums">
                Page {data.pagination.page} of {data.pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= data.pagination.totalPages}
                onClick={() => {
                  const nextPage = Math.min(data.pagination.totalPages, page + 1);
                  setPage(nextPage);
                  void loadArticles(category, query, appliedFacets, nextPage);
                }}
                className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
