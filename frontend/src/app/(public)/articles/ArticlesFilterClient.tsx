'use client';

import { BookOpen, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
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
}

export function ArticlesFilterClient({
  initialData,
  initialError = false,
}: ArticlesFilterClientProps) {
  const [data, setData] = useState<ArticlesListResponse | null>(initialData);
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [validationError, setValidationError] = useState<string | null>(null);

  const loadArticles = useCallback(async (nextCategory: string, nextQuery: string, nextPage: number) => {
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
      const res = await fetch(`/api/public/articles?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load articles');
      const json = (await res.json()) as ArticlesListResponse;
      setData(json);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (category === 'All' && query === '' && page === 1 && !initialError) return;
    const handle = setTimeout(() => {
      void loadArticles(category, query, page);
    }, 180);
    return () => clearTimeout(handle);
  }, [category, query, page, loadArticles, initialError]);

  const categories = ['All', ...(data?.categories ?? [])];

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <label htmlFor="article-search" className="block text-sm font-semibold text-cf-ink">
          Search health articles
        </label>
        <div className="relative mt-2">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
            aria-hidden="true"
          />
          <input
            id="article-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search BPOM, medication safety, telemedicine..."
            aria-invalid={Boolean(validationError)}
            aria-describedby={validationError ? 'article-search-error' : undefined}
            className="w-full rounded-pill border border-cf-border-strong bg-white py-2.5 pl-10 pr-4 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>
        {validationError ? (
          <ValidationErrorBanner
            id="article-search-error"
            message={validationError}
            className="mt-3"
          />
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Filter articles by category">
          {categories.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setCategory(cat);
                  setPage(1);
                }}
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
          message="Please retry to fetch published health guides."
          onRetry={() => void loadArticles(category, query, page)}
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
          description="Only editorially approved articles are displayed publicly."
          action={
            <button
              type="button"
              onClick={() => {
                setCategory('All');
                setQuery('');
                setPage(1);
                void loadArticles('All', '', 1);
              }}
              className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Reset filters
            </button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {data.items.map((article) => (
              <article
                key={article.id}
                className="flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card transition-colors duration-micro hover:border-cf-border-strong"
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
                    className="hover:text-cf-navy hover:underline"
                  >
                    {article.title}
                  </Link>
                </h2>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-cf-muted">
                  {article.excerpt}
                </p>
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
                onClick={() => setPage((p) => Math.max(1, p - 1))}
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
                onClick={() => setPage((p) => Math.min(data.pagination.totalPages, p + 1))}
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
