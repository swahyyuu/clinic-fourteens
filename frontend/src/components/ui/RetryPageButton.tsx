'use client';

import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';

export function RetryPageButton({ label = 'Try Again' }: { label?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.refresh()}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-pill border border-cf-umber/25 bg-cf-surface px-3.5 py-1.5 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
    >
      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
