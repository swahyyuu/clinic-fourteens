import type { DrugClassification } from '@clinic-fourteens/shared';

interface GolonganObatBadgeProps {
  classification: DrugClassification;
  compact?: boolean;
  className?: string;
}

const BADGE_META: Record<
  DrugClassification,
  { label: string; shortLabel: string; bg: string; text: string; dot: string; letter?: string }
> = {
  OBAT_BEBAS: {
    label: 'Obat Bebas',
    shortLabel: 'Bebas',
    bg: 'bg-[#DCFCE7]',
    text: 'text-[#14532D]',
    dot: 'bg-[#16A34A]',
  },
  OBAT_BEBAS_TERBATAS: {
    label: 'Obat Bebas Terbatas',
    shortLabel: 'Terbatas',
    bg: 'bg-[#DBEAFE]',
    text: 'text-[#1E3A8A]',
    dot: 'bg-[#2563EB]',
  },
  OBAT_KERAS: {
    label: 'Obat Keras',
    shortLabel: 'Obat Keras',
    bg: 'bg-[#FEE2E2]',
    text: 'text-[#7F1D1D]',
    dot: 'bg-[#DC2626]',
    letter: 'K',
  },
};

export function GolonganObatBadge({
  classification,
  compact = false,
  className = '',
}: GolonganObatBadgeProps) {
  const meta = BADGE_META[classification];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-0.5 text-xs font-semibold leading-5 ${meta.bg} ${meta.text} ${className}`}
      data-classification={classification}
    >
      <span
        aria-hidden="true"
        className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-black/15 ${meta.dot} text-[9px] font-bold leading-none text-white`}
      >
        {meta.letter ?? ''}
      </span>
      <span className="whitespace-nowrap">{compact ? meta.shortLabel : meta.label}</span>
    </span>
  );
}
