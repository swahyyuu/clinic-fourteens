'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo } from 'react';

export interface PaginationBarProps {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
  ariaLabel?: string;
  className?: string;
}

function buildPageWindow(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push('ellipsis');
  for (let i = start; i <= end; i += 1) pages.push(i);
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export function PaginationBar({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  itemLabel = 'items',
  ariaLabel = 'Pagination',
  className = '',
}: PaginationBarProps) {
  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  const pageTokens = useMemo(
    () => buildPageWindow(safePage, safeTotalPages),
    [safePage, safeTotalPages],
  );

  if (totalItems <= 0) return null;

  return (
    <nav
      aria-label={ariaLabel}
      data-testid="pagination-bar"
      className={`flex flex-col gap-3 rounded-lg border border-cf-border bg-cf-surface px-4 py-3 text-xs shadow-card sm:flex-row sm:items-center sm:justify-between ${className}`}
    >
      <p
        data-testid="pagination-summary"
        className="font-mono text-xs text-cf-muted tabular-nums"
      >
        Showing <span className="font-semibold text-cf-ink">{startIdx}</span>–
        <span className="font-semibold text-cf-ink">{endIdx}</span> of{' '}
        <span className="font-semibold text-cf-ink">{totalItems}</span> {itemLabel} · Page{' '}
        <span className="font-semibold text-cf-ink">{safePage}</span> of{' '}
        <span className="font-semibold text-cf-ink">{safeTotalPages}</span>
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="pagination-prev"
          disabled={safePage <= 1}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy disabled:cursor-not-allowed disabled:opacity-45"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Prev</span>
        </button>

        {pageTokens.map((token, idx) =>
          token === 'ellipsis' ? (
            <span
              key={`ellipsis-${idx}`}
              aria-hidden="true"
              className="px-1.5 font-mono text-cf-muted select-none"
            >
              …
            </span>
          ) : (
            <button
              key={token}
              type="button"
              data-testid={`pagination-page-${token}`}
              aria-current={token === safePage ? 'page' : undefined}
              disabled={token === safePage}
              onClick={() => onPageChange(token)}
              className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-full border px-2 font-mono text-xs font-semibold tabular-nums transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy ${
                token === safePage
                  ? 'border-cf-navy bg-cf-navy text-white'
                  : 'border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60'
              }`}
            >
              {token}
            </button>
          ),
        )}

        <button
          type="button"
          data-testid="pagination-next"
          disabled={safePage >= safeTotalPages}
          onClick={() => onPageChange(Math.min(safeTotalPages, safePage + 1))}
          className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy disabled:cursor-not-allowed disabled:opacity-45"
        >
          <span>Next</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
