'use client';

import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { useCallback, useEffect, useId, useRef, type KeyboardEvent } from 'react';

gsap.registerPlugin(useGSAP);

export interface TabPillItem<T extends string = string> {
  id: T;
  label: string;
  badge?: string | number | null;
  testId?: string;
}

export interface TabPillGlideProps<T extends string = string> {
  items: readonly TabPillItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  variant?: 'pill' | 'underline';
  size?: 'sm' | 'md';
  idPrefix?: string;
  className?: string;
}

const BASE_INDICATOR_WIDTH = 100;
const BASE_INDICATOR_HEIGHT = 32;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function TabPillGlide<T extends string = string>({
  items,
  activeId,
  onChange,
  ariaLabel,
  variant = 'pill',
  size = 'md',
  idPrefix,
  className = '',
}: TabPillGlideProps<T>) {
  const autoId = useId();
  const prefix = idPrefix ?? autoId;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const tabRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const initializedRef = useRef(false);

  const syncIndicator = useCallback(
    (animate: boolean) => {
      const pill = pillRef.current;
      const activeBtn = tabRefs.current.get(activeId);
      if (!pill || !activeBtn) return;

      // Batch DOM reads before GSAP transform write (zero layout thrash)
      const left = activeBtn.offsetLeft;
      const top = activeBtn.offsetTop;
      const width = activeBtn.offsetWidth;
      const height = activeBtn.offsetHeight;

      const x = left;
      const y = variant === 'underline' ? top + Math.max(0, height - 2) : top;
      const scaleX = width > 0 ? width / BASE_INDICATOR_WIDTH : 1;
      const scaleY =
        variant === 'underline'
          ? 1
          : height > 0
            ? height / BASE_INDICATOR_HEIGHT
            : 1;

      const instant = !animate || prefersReducedMotion();
      const vars: gsap.TweenVars = {
        x,
        y,
        scaleX,
        scaleY,
        opacity: 1,
        transformOrigin: 'left top',
        overwrite: 'auto',
      };

      if (instant) {
        gsap.set(pill, vars);
      } else {
        gsap.to(pill, {
          ...vars,
          duration: 0.26,
          ease: 'power3.out',
        });
      }
    },
    [activeId, variant],
  );

  useGSAP(
    () => {
      const shouldAnimate = initializedRef.current;
      syncIndicator(shouldAnimate);
      initializedRef.current = true;
    },
    { scope: containerRef, dependencies: [activeId, items.length, syncIndicator] },
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      syncIndicator(false);
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [syncIndicator]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = items.length - 1;
    else return;

    event.preventDefault();
    const target = items[nextIndex];
    if (!target) return;
    onChange(target.id);
    tabRefs.current.get(target.id)?.focus();
  };

  const containerClasses =
    variant === 'underline'
      ? `relative flex flex-wrap gap-1 border-b border-cf-border ${className}`
      : `relative inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-cf-border bg-cf-cyan/40 p-1 ${className}`;

  const indicatorClasses =
    variant === 'underline'
      ? 'pointer-events-none absolute left-0 top-0 z-0 h-[2px] w-[100px] rounded-full bg-cf-navy opacity-0 will-change-transform'
      : 'pointer-events-none absolute left-0 top-0 z-0 h-[32px] w-[100px] rounded-lg bg-cf-navy opacity-0 shadow-sm will-change-transform';

  const padClass =
    size === 'sm'
      ? variant === 'underline'
        ? 'px-3 py-1.5 text-[11px]'
        : 'px-2.5 py-1 text-[11px]'
      : variant === 'underline'
        ? 'px-4 py-2.5 text-xs'
        : 'px-3.5 py-1.5 text-xs';

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      data-testid="tab-pill-glide"
      className={containerClasses}
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        data-testid="tab-pill-indicator"
        className={indicatorClasses}
      />
      {items.map((item, idx) => {
        const selected = item.id === activeId;
        const btnTone =
          variant === 'underline'
            ? selected
              ? 'text-cf-navy bg-cf-cyan/35'
              : 'text-cf-muted hover:text-cf-navy'
            : selected
              ? 'text-white'
              : 'text-cf-navy/80 hover:text-cf-navy';

        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current.set(item.id, el);
            }}
            id={`${prefix}-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={idPrefix ? `${idPrefix}-panel-${item.id}` : undefined}
            tabIndex={selected ? 0 : -1}
            data-testid={item.testId}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative z-10 inline-flex items-center gap-1.5 rounded-lg font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy ${padClass} ${btnTone}`}
          >
            <span>{item.label}</span>
            {item.badge !== undefined && item.badge !== null && item.badge !== '' ? (
              <span
                className={`font-mono text-[10px] font-bold tabular-nums ${
                  variant === 'pill' && selected ? 'text-cf-sky' : 'text-cf-navy/75'
                }`}
              >
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
