'use client';

import type { SearchSuggestionItem } from '@clinic-fourteens/shared';
import { AUTOCOMPLETE_MAX_QUERY_LEN } from '@clinic-fourteens/shared';
import { Loader2, Search } from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';

export interface SearchAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  endpoint: string;
  onSelectSuggestion?: (item: SearchSuggestionItem) => void;
  onEnter?: (query: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  name?: string;
  inputClassName?: string;
  containerClassName?: string;
  dropdownClassName?: string;
  minChars?: number;
  debounceMs?: number;
  showLeadingIcon?: boolean;
  rightSlot?: React.ReactNode;
}

export function SearchAutocomplete({
  value,
  onChange,
  endpoint,
  onSelectSuggestion,
  onEnter,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  id,
  name,
  inputClassName = '',
  containerClassName = '',
  dropdownClassName = '',
  minChars = 1,
  debounceMs = 250,
  showLeadingIcon = true,
  rightSlot,
}: SearchAutocompleteProps) {
  const autoId = useId();
  const listboxId = useId();
  const inputId = id ?? autoId;
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<SearchSuggestionItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [hasFetchedFor, setHasFetchedFor] = useState('');

  const trimmed = value.trim();
  const queryValid = trimmed.length >= minChars && trimmed.length <= AUTOCOMPLETE_MAX_QUERY_LEN;

  useEffect(() => {
    if (!open || !queryValid) {
      setItems([]);
      setLoading(false);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      const sep = endpoint.includes('?') ? '&' : '?';
      const url = `${endpoint}${sep}q=${encodeURIComponent(trimmed)}`;
      void fetch(url, { signal: controller.signal, cache: 'no-store', credentials: 'include' })
        .then((res) =>
          res.ok ? (res.json() as Promise<{ items?: SearchSuggestionItem[] }>) : null,
        )
        .then((data) => {
          if (controller.signal.aborted) return;
          setItems(Array.isArray(data?.items) ? data.items : []);
          setHasFetchedFor(trimmed);
          setActiveIndex(-1);
          setLoading(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setItems([]);
          setHasFetchedFor(trimmed);
          setLoading(false);
        });
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [debounceMs, endpoint, open, queryValid, trimmed]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const grouped = useMemo(() => {
    const groups: Array<{ name: string; entries: Array<{ item: SearchSuggestionItem; index: number }> }> = [];
    const seen = new Map<string, number>();
    items.forEach((item, index) => {
      const existingIdx = seen.get(item.group);
      if (existingIdx !== undefined) {
        groups[existingIdx]!.entries.push({ item, index });
      } else {
        seen.set(item.group, groups.length);
        groups.push({ name: item.group, entries: [{ item, index }] });
      }
    });
    return groups;
  }, [items]);

  const showMultipleGroups = grouped.length > 1;
  const showDropdown = open && queryValid;
  const listboxOpen = showDropdown && !loading && items.length > 0;
  const activeItem = activeIndex >= 0 ? items[activeIndex] : undefined;
  const activeDescendantId = listboxOpen && activeItem ? `${listboxId}-opt-${activeIndex}` : undefined;

  const commitSelection = (item: SearchSuggestionItem) => {
    setOpen(false);
    setActiveIndex(-1);
    if (onSelectSuggestion) {
      onSelectSuggestion(item);
    } else {
      onChange(item.value);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (!open && queryValid) setOpen(true);
      if (items.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => (prev + 1) % items.length);
      }
    } else if (event.key === 'ArrowUp') {
      if (items.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? items.length - 1 : prev - 1));
      }
    } else if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setActiveIndex(-1);
      }
    } else if (event.key === 'Enter') {
      if (showDropdown && activeItem) {
        event.preventDefault();
        commitSelection(activeItem);
      } else if (onEnter) {
        setOpen(false);
        setActiveIndex(-1);
        onEnter(trimmed);
      } else {
        setOpen(false);
      }
    }
  };

  return (
    <div ref={wrapperRef} className={`relative ${containerClassName}`}>
      <div className="relative flex items-center">
        {showLeadingIcon ? (
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
            aria-hidden="true"
          />
        ) : null}
        <input
          id={inputId}
          name={name}
          type="search"
          role="combobox"
          autoComplete="off"
          maxLength={AUTOCOMPLETE_MAX_QUERY_LEN}
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-autocomplete="list"
          aria-expanded={listboxOpen}
          aria-controls={listboxOpen ? listboxId : undefined}
          aria-activedescendant={listboxOpen ? activeDescendantId : undefined}
          className={
            inputClassName ||
            `w-full rounded-pill border border-cf-border-strong bg-white py-2 ${
              showLeadingIcon ? 'pl-9' : 'pl-3.5'
            } ${rightSlot ? 'pr-9' : 'pr-3.5'} text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky`
          }
        />
        {rightSlot}
      </div>

      {showDropdown ? (
        loading ? (
          <div
            role="status"
            aria-label={`${ariaLabel} suggestions loading`}
            className={`absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal ${dropdownClassName}`}
          >
            <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-cf-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Searching suggestions...</span>
            </div>
          </div>
        ) : items.length === 0 && hasFetchedFor === trimmed ? (
          <div
            role="status"
            aria-label={`${ariaLabel} no suggestions`}
            className={`absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal ${dropdownClassName}`}
          >
            <p className="px-3 py-2.5 text-xs text-cf-muted">
              No matching suggestions for &ldquo;{trimmed}&rdquo;.
            </p>
          </div>
        ) : items.length > 0 ? (
          <div
            id={listboxId}
            role="listbox"
            aria-label={`${ariaLabel} suggestions`}
            className={`absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-80 overflow-y-auto rounded-lg border border-cf-border-strong bg-cf-surface p-1.5 shadow-modal ${dropdownClassName}`}
          >
            {grouped.map((group) => (
              <div
                key={group.name}
                role={showMultipleGroups ? 'group' : undefined}
                aria-label={showMultipleGroups ? group.name : undefined}
                className={showMultipleGroups ? 'mb-1 last:mb-0' : ''}
              >
                {showMultipleGroups ? (
                  <p aria-hidden="true" className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-cf-muted">
                    {group.name}
                  </p>
                ) : null}
                {group.entries.map(({ item, index }) => {
                  const isActive = index === activeIndex;
                  return (
                    <button
                      key={item.id}
                      id={`${listboxId}-opt-${index}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => setActiveIndex(index)}
                      onMouseDown={(e) => {
                        // Prevent input blur before selection runs
                        e.preventDefault();
                        commitSelection(item);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors duration-micro ${
                        isActive
                          ? 'bg-cf-sky text-cf-navy'
                          : 'text-cf-ink hover:bg-cf-cyan/60'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                      {item.sublabel ? (
                        <span className="shrink-0 truncate max-w-[45%] text-[10px] text-cf-muted">
                          {item.sublabel}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        ) : null
      ) : null}
    </div>
  );
}
