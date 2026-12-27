'use client';

import { useState } from 'react';
import { getProviderLogo, type ProviderLogoKey } from '@/lib/provider-logos';

interface ProviderLogoSlotProps {
  provider: ProviderLogoKey;
  width?: number;
  height?: number;
  showLabel?: boolean;
  hasAsset?: boolean;
  className?: string;
}

export function ProviderLogoSlot({
  provider,
  width = 56,
  height = 28,
  showLabel = false,
  hasAsset,
  className = '',
}: ProviderLogoSlotProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const entry = getProviderLogo(provider);
  const renderImg = (hasAsset ?? entry.hasAsset ?? false) && !imageFailed;

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span
        style={{ width, height }}
        className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-sm border font-mono text-[10px] font-semibold tracking-wide ${entry.accentClass}`}
        data-provider-slot={entry.key}
        aria-label={entry.label}
        title={entry.label}
      >
        {!renderImg ? (
          <span>{entry.shortCode}</span>
        ) : (
          <img
            src={entry.assetPath}
            alt={entry.label}
            width={width}
            height={height}
            onError={() => setImageFailed(true)}
            className="h-full w-full object-contain p-0.5"
          />
        )}
      </span>
      {showLabel ? <span className="text-xs font-medium text-cf-ink">{entry.label}</span> : null}
    </span>
  );
}
