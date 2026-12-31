'use client';

import { SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useId, type ReactNode } from 'react';

export interface FilterChipItem {
  key: string;
  label: string;
  onRemove: () => void;
}

export interface FilterGroupOption {
  value: string;
  label: string;
}

export interface FilterGroupConfig {
  id: string;
  legend: string;
  options: readonly FilterGroupOption[];
  selected: readonly string[];
  onToggle: (value: string) => void;
}

export interface CompactFilterPanelProps {
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onApply: () => void;
  onClearAll: () => void;
  activeCount: number;
  chips: readonly FilterChipItem[];
  groups: readonly FilterGroupConfig[];
  extraContent?: ReactNode;
  ariaLabel?: string;
}

export function CompactFilterPanel({
  open,
  onToggleOpen,
  onClose,
  onApply,
  onClearAll,
  activeCount,
  chips,
  groups,
  extraContent,
  ariaLabel = 'Filter options',
}: CompactFilterPanelProps) {
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const panelBody = (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-cf-border pb-3">
        <span className="font-display text-sm font-bold text-cf-ink">Filters</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close filters"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div
        className={`mt-4 grid grid-cols-1 gap-4 ${
          groups.length >= 3
            ? 'sm:grid-cols-2 lg:grid-cols-3'
            : groups.length === 2
              ? 'sm:grid-cols-2'
              : ''
        }`}
      >
        {groups.map((group) => (
          <fieldset key={group.id} className="min-w-0">
            <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
              {group.legend}
            </legend>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              {group.options.map((opt) => {
                const checked = group.selected.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors duration-micro ${
                      checked
                        ? 'border-cf-navy/40 bg-cf-cyan/70 text-cf-navy'
                        : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => group.onToggle(opt.value)}
                      className="h-4 w-4 shrink-0 rounded border-cf-border-strong accent-[#0F2942]"
                    />
                    <span className="min-w-0 break-words leading-snug">{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
        {extraContent ? <div className="min-w-0">{extraContent}</div> : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-cf-border pt-3">
        <button
          type="button"
          onClick={onClearAll}
          className="rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-muted hover:text-cf-navy"
        >
          Clear all
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-ink hover:bg-cf-cyan/40"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="filter-apply-btn"
          onClick={onApply}
          className="rounded-pill bg-cf-sky px-5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
        >
          Apply
        </button>
      </div>
    </>
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          data-testid="filter-toggle-btn"
          onClick={onToggleOpen}
          className={`inline-flex items-center gap-2 rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
            open || activeCount > 0
              ? 'border-cf-navy bg-cf-cyan text-cf-navy'
              : 'border-cf-border-strong bg-white text-cf-ink hover:bg-cf-cyan/50 hover:text-cf-navy'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Filters</span>
          {activeCount > 0 ? (
            <span
              data-testid="filter-active-count"
              className="inline-flex h-4 min-w-[1.1rem] items-center justify-center rounded-pill bg-cf-navy px-1 font-mono text-[10px] font-bold leading-none text-white tabular-nums"
            >
              {activeCount}
            </span>
          ) : null}
        </button>

        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={chip.onRemove}
            className="inline-flex items-center gap-1 rounded-pill border border-cf-navy/20 bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-sky"
          >
            <span>{chip.label}</span>
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        ))}

        {chips.length > 0 ? (
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-semibold text-cf-muted hover:text-cf-navy"
          >
            Clear all
          </button>
        ) : null}
      </div>

      {open ? (
        <>
          {/* Mobile backdrop + bottom sheet */}
          <div
            className="fixed inset-0 z-40 bg-slate-900/35 sm:hidden"
            aria-hidden="true"
            onClick={onClose}
          />
          <div
            id={panelId}
            role="region"
            aria-label={ariaLabel}
            className="fixed inset-x-0 bottom-0 z-50 max-h-[82vh] overflow-y-auto rounded-t-2xl border border-cf-border-strong bg-cf-surface p-4 shadow-modal sm:static sm:z-auto sm:max-h-none sm:overflow-visible sm:rounded-lg sm:shadow-card"
          >
            {panelBody}
          </div>
        </>
      ) : null}
    </div>
  );
}
