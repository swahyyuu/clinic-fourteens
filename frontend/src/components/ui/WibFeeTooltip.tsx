'use client';

import { Info } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

export function WibFeeTooltip() {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const containerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span
      ref={containerRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label="About WIB timezone (GMT+7)"
        aria-describedby={open ? tooltipId : undefined}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-cf-muted transition-colors hover:bg-cf-cyan hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-sky"
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </button>
      {open ? (
        <span
          id={tooltipId}
          role="tooltip"
          className="absolute bottom-full left-1/2 z-30 mb-2 w-60 -translate-x-1/2 rounded-md border border-cf-border-strong bg-cf-navy px-3 py-2 text-left text-[11px] font-normal leading-relaxed text-[#FBFBFB] shadow-modal"
        >
          All fees and schedules follow WIB — Western Indonesian Time (GMT+7).
        </span>
      ) : null}
    </span>
  );
}
