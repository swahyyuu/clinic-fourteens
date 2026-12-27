'use client';

import type { UserRole } from '@clinic-fourteens/shared';
import { Download, MoreHorizontal, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { buildReportFilename } from '@/lib/format';

export type ExportFormat = 'html' | 'pdf' | 'csv';

export interface ActiveFilterChip {
  key: string;
  label: string;
  value: string;
}

export interface AdminTableFilterExportPanelProps {
  moduleSlug: string;
  role: UserRole;
  isPiiTable?: boolean;
  activeFilters: ActiveFilterChip[];
  onRemoveFilter: (key: string) => void;
  onClearAllFilters: () => void;
  onExport?: (format: ExportFormat, filename: string) => void;
  children?: ReactNode;
  exportDate?: Date;
}

const EXPORT_FORMATS: readonly ExportFormat[] = ['html', 'pdf', 'csv'];

export function canRoleExportTable(role: UserRole, isPiiTable = false): boolean {
  if (isPiiTable) return false;
  return role === 'ADMIN_MANAGER' || role === 'DEVELOPER';
}

export function AdminTableFilterExportPanel({
  moduleSlug,
  role,
  isPiiTable = false,
  activeFilters,
  onRemoveFilter,
  onClearAllFilters,
  onExport,
  children,
  exportDate,
}: AdminTableFilterExportPanelProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const exportAllowed = canRoleExportTable(role, isPiiTable);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const filterCount = activeFilters.length;

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Filter and export"
        aria-expanded={open}
        aria-controls={panelId}
        title="Filter and export"
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-md border border-cf-border-strong bg-cf-surface text-cf-navy transition-colors duration-micro hover:bg-cf-cyan"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        {filterCount > 0 ? (
          <span
            data-testid="active-filter-count"
            className="absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-pill bg-cf-navy px-1 font-mono text-[10px] font-semibold leading-none text-white tabular-nums"
          >
            {filterCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <>
          <div
            className="fixed inset-0 z-40 bg-[#0F2942]/25 md:hidden"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <div
            id={panelId}
            role="region"
            aria-label="Table filters and report exports"
            className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-y-auto rounded-t-lg border border-cf-border-strong bg-cf-surface p-4 shadow-modal md:absolute md:inset-x-auto md:bottom-auto md:right-0 md:top-11 md:w-80 md:rounded-lg"
          >
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-cf-border pb-2.5">
              <span className="font-display text-sm font-semibold text-cf-ink">
                Filter &amp; Export
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close filter and export panel"
                className="rounded-md p-1 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {filterCount > 0 ? (
              <div className="mb-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-cf-muted">
                    Active Filters
                  </span>
                  <button
                    type="button"
                    onClick={onClearAllFilters}
                    className="text-xs font-semibold text-cf-navy hover:underline"
                  >
                    Clear all
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeFilters.map((chip) => (
                    <span
                      key={chip.key}
                      className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-cf-cyan/60 px-2.5 py-0.5 text-xs font-medium text-cf-navy"
                    >
                      <span>
                        {chip.label}: {chip.value}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveFilter(chip.key)}
                        aria-label={`Remove filter ${chip.label}`}
                        className="rounded-full p-0.5 hover:bg-cf-sky"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {children ? <div className="mb-3 space-y-3">{children}</div> : null}

            {exportAllowed ? (
              <div className="border-t border-cf-border pt-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-cf-muted">
                  Export Report (UTC)
                </p>
                <div className="space-y-1.5">
                  {EXPORT_FORMATS.map((fmt) => {
                    const filename = buildReportFilename(moduleSlug, fmt, exportDate);
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => onExport?.(fmt, filename)}
                        className="flex w-full items-center justify-between gap-2 rounded-md border border-cf-border bg-white px-3 py-2 text-left text-xs font-medium text-cf-ink transition-colors duration-micro hover:bg-cf-sky/50"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Download className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                          <span className="uppercase font-semibold">{`.${fmt}`}</span>
                        </span>
                        <span className="truncate font-mono text-[11px] text-cf-muted tabular-nums">
                          {filename}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
