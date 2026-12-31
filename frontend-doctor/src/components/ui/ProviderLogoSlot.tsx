'use client';

import { isValidPublicMediaKey, resolvePublicMediaUrl } from '@clinic-fourteens/shared';
import { useState } from 'react';
import { getProviderLogo, type ProviderLogoKey } from '@/lib/provider-logos';

interface ProviderLogoSlotProps {
  provider: ProviderLogoKey | string;
  width?: number;
  height?: number;
  showLabel?: boolean;
  hasAsset?: boolean;
  className?: string;
}

const OBJECT_KEY_FALLBACK_LABELS: Record<string, { label: string; shortCode: string; accentClass: string }> = {
  'brand-logo/gosend.webp': {
    label: 'GoSend',
    shortCode: 'GO',
    accentClass: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
  'brand-logo/grab-express.webp': {
    label: 'GrabExpress',
    shortCode: 'GRAB',
    accentClass: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
};

export function ProviderLogoSlot({
  provider,
  width = 56,
  height = 28,
  showLabel = false,
  hasAsset,
  className = '',
}: ProviderLogoSlotProps) {
  const [imageFailed, setImageFailed] = useState(false);

  const isMediaKey = typeof provider === 'string' && isValidPublicMediaKey(provider);
  const registryEntry = !isMediaKey
    ? getProviderLogo(provider as ProviderLogoKey)
    : undefined;
  const keyMeta = isMediaKey ? OBJECT_KEY_FALLBACK_LABELS[provider] : undefined;

  const entry = registryEntry ?? {
    key: provider,
    label: keyMeta?.label ?? provider.split('/').pop()?.replace(/\.webp$|\.svg$/i, '') ?? provider,
    shortCode: keyMeta?.shortCode ?? 'LOG',
    assetPath: isMediaKey ? (resolvePublicMediaUrl(provider) ?? '') : '',
    hasAsset: isMediaKey,
    accentClass: keyMeta?.accentClass ?? 'bg-[#F1F5F9] text-[#0F2942] border-[#CBD5E1]',
  };
  const renderImg = (hasAsset ?? entry.hasAsset ?? false) && Boolean(entry.assetPath) && !imageFailed;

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
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-contain p-0.5"
          />
        )}
      </span>
      {showLabel ? <span className="text-xs font-medium text-cf-ink">{entry.label}</span> : null}
    </span>
  );
}
