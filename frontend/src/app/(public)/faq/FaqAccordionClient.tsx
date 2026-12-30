'use client';

import { ChevronDown, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import type { FaqItem } from '@/lib/public-api';

interface FaqAccordionClientProps {
  initialItems: FaqItem[];
  topics: string[];
  initialError?: boolean;
}

export function FaqAccordionClient({
  initialItems,
  initialError = false,
}: FaqAccordionClientProps) {
  const [items, setItems] = useState<FaqItem[]>(initialItems);
  const [query, setQuery] = useState<string>('');
  const [expandedSlug, setExpandedSlug] = useState<string | null>(initialItems[0]?.slug ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<boolean>(initialError);
  const [validationError, setValidationError] = useState<string | null>(null);

  const fetchFaqs = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (trimmed.length > 100) {
      setValidationError('Search keyword must be at most 100 characters.');
      return;
    }
    setValidationError(null);
    setLoading(true);
    setError(false);

    try {
      const params = new URLSearchParams();
      if (trimmed) params.set('q', trimmed);
      const url = params.toString() ? `/api/public/faq?${params.toString()}` : '/api/public/faq';
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('FAQ request failed');
      const data = (await res.json()) as { items: FaqItem[] };
      setItems(data.items);
      setExpandedSlug(data.items[0]?.slug ?? null);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (query === '' && !initialError) return;
    const handle = setTimeout(() => {
      void fetchFaqs(query);
    }, 180);
    return () => clearTimeout(handle);
  }, [query, fetchFaqs, initialError]);

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <label htmlFor="faq-search" className="block text-sm font-semibold text-cf-ink">
          Search questions
        </label>
        <div className="relative mt-2">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
            aria-hidden="true"
          />
          <input
            id="faq-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search BPOM, Obat Keras, live consultation, Paid Finality, UU PDP..."
            aria-invalid={Boolean(validationError)}
            aria-describedby={validationError ? 'faq-search-error' : undefined}
            className="w-full rounded-pill border border-cf-border-strong bg-white py-2.5 pl-10 pr-4 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />
        </div>
        {validationError ? (
          <ValidationErrorBanner id="faq-search-error" message={validationError} className="mt-3" />
        ) : null}
      </div>

      {error ? (
        <ApiErrorBanner
          title="Could not load FAQ entries"
          message="Please retry to load the latest Clinic Fourteens guidance."
          onRetry={() => void fetchFaqs(query)}
        />
      ) : loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-16" label="Loading FAQ items" />
          <LoadingSkeleton heightClass="h-16" label="Loading FAQ items" />
          <LoadingSkeleton heightClass="h-16" label="Loading FAQ items" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No matching FAQ items"
          description="Try a shorter search term or reset your search."
          action={
            <button
              type="button"
              onClick={() => {
                setQuery('');
                void fetchFaqs('');
              }}
              className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Reset search
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const open = expandedSlug === item.slug;
            const panelId = `faq-panel-${item.slug}`;
            const buttonId = `faq-btn-${item.slug}`;
            return (
              <div
                key={item.id}
                className="overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card"
              >
                <h2 className="m-0">
                  <button
                    id={buttonId}
                    type="button"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => setExpandedSlug(open ? null : item.slug)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors duration-micro hover:bg-cf-cyan/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cf-navy"
                  >
                    <div>
                      <span className="inline-block rounded-pill bg-cf-cyan px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                        {item.topic}
                      </span>
                      <span className="mt-1.5 block font-display text-base font-semibold text-cf-ink">
                        {item.question}
                      </span>
                    </div>
                    <ChevronDown
                      aria-hidden="true"
                      className={`h-5 w-5 shrink-0 text-cf-navy transition-transform duration-base ${
                        open ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </h2>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={buttonId}
                  aria-hidden={!open}
                  className={`grid transition-[grid-template-rows,opacity] duration-panel ease-clinical ${
                    open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="border-t border-cf-border px-5 py-4 text-sm leading-relaxed text-cf-muted">
                      {item.answer}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
