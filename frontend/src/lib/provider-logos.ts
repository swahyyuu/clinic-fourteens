import type { FulfillmentMode, PaymentMethod } from '@clinic-fourteens/shared';

export type ProviderLogoKey = PaymentMethod | FulfillmentMode;

export interface ProviderLogoEntry {
  key: ProviderLogoKey;
  label: string;
  shortCode: string;
  assetPath: string;
  hasAsset?: boolean;
  kind: 'payment' | 'courier';
  accentClass: string;
}

export const PROVIDER_LOGO_REGISTRY: Record<ProviderLogoKey, ProviderLogoEntry> = {
  OVO: {
    key: 'OVO',
    label: 'OVO',
    shortCode: 'OVO',
    assetPath: '/assets/providers/ovo.webp',
    kind: 'payment',
    accentClass: 'bg-[#F3E8FF] text-[#4C1D95] border-[#DDD6FE]',
  },
  GOPAY: {
    key: 'GOPAY',
    label: 'GoPay',
    shortCode: 'GP',
    assetPath: '/assets/providers/gopay.webp',
    kind: 'payment',
    accentClass: 'bg-[#E0F2FE] text-[#0C4A6E] border-[#BAE6FD]',
  },
  DANA: {
    key: 'DANA',
    label: 'DANA',
    shortCode: 'DANA',
    assetPath: '/assets/providers/dana.webp',
    kind: 'payment',
    accentClass: 'bg-[#DBEAFE] text-[#1E3A8A] border-[#BFDBFE]',
  },
  QRIS: {
    key: 'QRIS',
    label: 'QRIS',
    shortCode: 'QRIS',
    assetPath: '/assets/providers/qris.webp',
    kind: 'payment',
    accentClass: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
  BCA_VA: {
    key: 'BCA_VA',
    label: 'BCA',
    shortCode: 'BCA',
    assetPath: '/assets/providers/bca.webp',
    kind: 'payment',
    accentClass: 'bg-[#DBEAFE] text-[#1E3A8A] border-[#BFDBFE]',
  },
  MANDIRI_VA: {
    key: 'MANDIRI_VA',
    label: 'Mandiri',
    shortCode: 'MDR',
    assetPath: '/assets/providers/mandiri.webp',
    kind: 'payment',
    accentClass: 'bg-[#FEF3C7] text-[#78350F] border-[#FDE68A]',
  },
  BNI_VA: {
    key: 'BNI_VA',
    label: 'BNI',
    shortCode: 'BNI',
    assetPath: '/assets/providers/bni.webp',
    kind: 'payment',
    accentClass: 'bg-[#FFEDD5] text-[#7C2D12] border-[#FED7AA]',
  },
  BRI_VA: {
    key: 'BRI_VA',
    label: 'BRI',
    shortCode: 'BRI',
    assetPath: '/assets/providers/bri.webp',
    kind: 'payment',
    accentClass: 'bg-[#E0E7FF] text-[#1E1B4B] border-[#C7D2FE]',
  },
  CARD: {
    key: 'CARD',
    label: 'Visa / Mastercard',
    shortCode: 'CARD',
    assetPath: '/assets/providers/card.webp',
    kind: 'payment',
    accentClass: 'bg-[#F1F5F9] text-[#0F172A] border-[#CBD5E1]',
  },
  REGULAR: {
    key: 'REGULAR',
    label: 'Regular Courier',
    shortCode: 'REG',
    assetPath: '/assets/providers/courier-regular.webp',
    kind: 'courier',
    accentClass: 'bg-[#F1F5F9] text-[#0F2942] border-[#CBD5E1]',
  },
  INSTANT: {
    key: 'INSTANT',
    label: 'Instant Delivery',
    shortCode: 'INST',
    assetPath: '/assets/providers/courier-instant.webp',
    kind: 'courier',
    accentClass: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
  SAME_DAY: {
    key: 'SAME_DAY',
    label: 'Same-Day Delivery',
    shortCode: 'SD',
    assetPath: '/assets/providers/courier-sameday.webp',
    kind: 'courier',
    accentClass: 'bg-[#E0F2FE] text-[#0C4A6E] border-[#BAE6FD]',
  },
  CLINIC_SELF_PICKUP: {
    key: 'CLINIC_SELF_PICKUP',
    label: 'Clinic Self-Pickup',
    shortCode: 'PICK',
    assetPath: '/assets/providers/clinic-pickup.webp',
    kind: 'courier',
    accentClass: 'bg-cf-cyan text-cf-navy border-cf-border-strong',
  },
};

export function getProviderLogo(key: ProviderLogoKey): ProviderLogoEntry {
  return PROVIDER_LOGO_REGISTRY[key];
}
