'use client';

import { Info } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';

export interface AdminKpiItem {
  id: string;
  label: string;
  value: string;
  trend: string;
  tooltip: string;
  tone?: 'default' | 'warning' | 'danger' | 'success';
  onFilter?: () => void;
}

const TONE_CLASS: Record<NonNullable<AdminKpiItem['tone']>, string> = {
  default: 'text-cf-muted',
  warning: 'text-cf-umber',
  danger: 'text-[#7F1D1D]',
  success: 'text-[#14532D]',
};

const TREND_PILL: Record<NonNullable<AdminKpiItem['tone']>, string> = {
  default: '',
  warning: 'inline-block rounded-pill bg-cf-apricot px-2 py-0.5 font-medium',
  danger: 'inline-block rounded-pill bg-[#FEE2E2] px-2 py-0.5 font-medium',
  success: 'inline-block rounded-pill bg-[#DCFCE7] px-2 py-0.5 font-medium',
};

export function AdminKpiStrip({ items }: { items: readonly AdminKpiItem[] }) {
  const [openTooltipId, setOpenTooltipId] = useState<string | null>(null);

  useEffect(() => {
    if (!openTooltipId) return;
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenTooltipId(null);
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [openTooltipId]);

  const gridCols =
    items.length <= 3 ? 'sm:grid-cols-2 xl:grid-cols-3' : 'sm:grid-cols-2 xl:grid-cols-4';

  return (
    <section
      aria-label="Key operational metrics"
      className={`grid grid-cols-1 gap-4 ${gridCols}`}
    >
      {items.map((item, idx) => {
        const tone = item.tone ?? 'default';
        const tooltipOpen = openTooltipId === item.id;
        const tooltipId = `kpi-tip-${item.id}`;

        return (
          <ScrollReveal3D key={item.id} index={idx}>
          <div
            className={`cf-card-interactive relative h-full rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card ${
              item.onFilter
                ? 'cursor-pointer hover:border-cf-border-strong'
                : ''
            }`}
            onClick={item.onFilter}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium text-cf-muted">{item.label}</p>
              <div
                className="relative"
                onMouseEnter={() => setOpenTooltipId(item.id)}
                onMouseLeave={() => setOpenTooltipId((prev) => (prev === item.id ? null : prev))}
              >
                <button
                  type="button"
                  aria-label={`About ${item.label}`}
                  aria-expanded={tooltipOpen}
                  aria-describedby={tooltipOpen ? tooltipId : undefined}
                  onFocus={() => setOpenTooltipId(item.id)}
                  onBlur={() => setOpenTooltipId((prev) => (prev === item.id ? null : prev))}
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpenTooltipId((prev) => (prev === item.id ? null : item.id));
                  }}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-cf-muted transition-colors duration-micro hover:bg-cf-cyan hover:text-cf-navy"
                >
                  <Info className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {tooltipOpen ? (
                  <div
                    id={tooltipId}
                    role="tooltip"
                    className="absolute right-0 top-7 z-30 w-56 max-w-[calc(100vw-3rem)] rounded-md border border-cf-border-strong bg-cf-navy px-3 py-2 text-xs leading-relaxed text-white shadow-nav"
                  >
                    {item.tooltip}
                  </div>
                ) : null}
              </div>
            </div>

            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-cf-ink tabular-nums">
              {item.value}
            </p>
            <p className={`mt-2 text-xs ${TONE_CLASS[tone]} ${TREND_PILL[tone]}`}>{item.trend}</p>
          </div>
          </ScrollReveal3D>
        );
      })}
    </section>
  );
}
