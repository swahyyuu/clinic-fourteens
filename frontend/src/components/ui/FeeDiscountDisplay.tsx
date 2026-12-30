import { formatIdr } from '@clinic-fourteens/shared';
import type { DoctorConsultationFeeQuote } from '@/lib/public-api';

export function FeeDiscountDisplay({
  quote,
  fallbackFeeIdr,
  emphasize = false,
  testId,
}: {
  quote?: DoctorConsultationFeeQuote | null;
  fallbackFeeIdr: string;
  emphasize?: boolean;
  testId?: string;
}) {
  const hasDiscount = Boolean(quote && quote.discountPercent > 0);
  const finalFee = quote?.finalFeeIdr ?? fallbackFeeIdr;
  const originalFee = quote?.originalFeeIdr ?? fallbackFeeIdr;

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5" data-testid={testId}>
      {hasDiscount && quote ? (
        <>
          <span className="rounded-pill bg-[#DCFCE7] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#14532D] tabular-nums">
            -{quote.discountPercent}%
          </span>
          <span className="font-mono text-[11px] text-cf-muted line-through tabular-nums">
            {formatIdr(originalFee)}
          </span>
        </>
      ) : null}
      <span
        className={`font-mono font-semibold tabular-nums ${
          emphasize ? 'text-cf-navy' : 'text-cf-ink'
        }`}
      >
        {formatIdr(finalFee)}
      </span>
    </span>
  );
}
