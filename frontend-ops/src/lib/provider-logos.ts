import {
  PUBLIC_MASTERCARD_LOGO_KEY,
  resolvePublicMediaUrl,
  type FulfillmentMode,
  type PaymentMethod,
} from '@clinic-fourteens/shared';

export type ProviderLogoKey =
  | PaymentMethod
  | FulfillmentMode
  | 'MASTERCARD'
  | 'GOSEND'
  | 'GRAB_EXPRESS'
  | 'JNE'
  | 'JNT'
  | 'SICEPAT'
  | 'ANTERAJA';

export interface ProviderLogoEntry {
  key: ProviderLogoKey;
  label: string;
  shortCode: string;
  objectKey?: string;
  assetPath: string;
  hasAsset?: boolean;
  kind: 'payment' | 'courier';
  accentClass: string;
}

function logoAssetPath(objectKey?: string): string {
  if (!objectKey) return '';
  return resolvePublicMediaUrl(objectKey) ?? '';
}

export const PROVIDER_LOGO_REGISTRY: Record<ProviderLogoKey, ProviderLogoEntry> = {
  OVO: {
    key: 'OVO',
    label: 'OVO',
    shortCode: 'OVO',
    objectKey: 'brand-logo/ovo.webp',
    assetPath: logoAssetPath('brand-logo/ovo.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#F3E8FF] text-[#4C1D95] border-[#DDD6FE]',
  },
  GOPAY: {
    key: 'GOPAY',
    label: 'GoPay',
    shortCode: 'GP',
    objectKey: 'brand-logo/gopay.webp',
    assetPath: logoAssetPath('brand-logo/gopay.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#E0F2FE] text-[#0C4A6E] border-[#BAE6FD]',
  },
  DANA: {
    key: 'DANA',
    label: 'DANA',
    shortCode: 'DANA',
    objectKey: 'brand-logo/dana.webp',
    assetPath: logoAssetPath('brand-logo/dana.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#DBEAFE] text-[#1E3A8A] border-[#BFDBFE]',
  },
  QRIS: {
    key: 'QRIS',
    label: 'QRIS',
    shortCode: 'QRIS',
    objectKey: 'brand-logo/qris.webp',
    assetPath: logoAssetPath('brand-logo/qris.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
  BCA_VA: {
    key: 'BCA_VA',
    label: 'BCA',
    shortCode: 'BCA',
    objectKey: 'brand-logo/bca.webp',
    assetPath: logoAssetPath('brand-logo/bca.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#DBEAFE] text-[#1E3A8A] border-[#BFDBFE]',
  },
  MANDIRI_VA: {
    key: 'MANDIRI_VA',
    label: 'Mandiri',
    shortCode: 'MDR',
    objectKey: 'brand-logo/mandiri.webp',
    assetPath: logoAssetPath('brand-logo/mandiri.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#FEF3C7] text-[#78350F] border-[#FDE68A]',
  },
  BNI_VA: {
    key: 'BNI_VA',
    label: 'BNI',
    shortCode: 'BNI',
    objectKey: 'brand-logo/bni.webp',
    assetPath: logoAssetPath('brand-logo/bni.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#FFEDD5] text-[#7C2D12] border-[#FED7AA]',
  },
  BRI_VA: {
    key: 'BRI_VA',
    label: 'BRI',
    shortCode: 'BRI',
    objectKey: 'brand-logo/bri.webp',
    assetPath: logoAssetPath('brand-logo/bri.webp'),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#E0E7FF] text-[#1E1B4B] border-[#C7D2FE]',
  },
  CARD: {
    key: 'CARD',
    label: 'Visa / Mastercard',
    shortCode: 'CARD',
    assetPath: '',
    hasAsset: false,
    kind: 'payment',
    accentClass: 'bg-[#F1F5F9] text-[#0F172A] border-[#CBD5E1]',
  },
  MASTERCARD: {
    key: 'MASTERCARD',
    label: 'Mastercard',
    shortCode: 'MC',
    objectKey: PUBLIC_MASTERCARD_LOGO_KEY,
    assetPath: logoAssetPath(PUBLIC_MASTERCARD_LOGO_KEY),
    hasAsset: true,
    kind: 'payment',
    accentClass: 'bg-[#FFF7ED] text-[#7C2D12] border-[#FED7AA]',
  },
  REGULAR: {
    key: 'REGULAR',
    label: 'Regular Courier',
    shortCode: 'REG',
    objectKey: 'brand-logo/jne.webp',
    assetPath: logoAssetPath('brand-logo/jne.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#F1F5F9] text-[#0F2942] border-[#CBD5E1]',
  },
  INSTANT: {
    key: 'INSTANT',
    label: 'Instant Delivery',
    shortCode: 'INST',
    objectKey: 'brand-logo/gosend.webp',
    assetPath: logoAssetPath('brand-logo/gosend.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
  SAME_DAY: {
    key: 'SAME_DAY',
    label: 'Same-Day Delivery',
    shortCode: 'SD',
    objectKey: 'brand-logo/grab-express.webp',
    assetPath: logoAssetPath('brand-logo/grab-express.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#E0F2FE] text-[#0C4A6E] border-[#BAE6FD]',
  },
  CLINIC_SELF_PICKUP: {
    key: 'CLINIC_SELF_PICKUP',
    label: 'Clinic Self-Pickup',
    shortCode: 'PICK',
    objectKey: 'clinic-logo/c14-logo.webp',
    assetPath: logoAssetPath('clinic-logo/c14-logo.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-cf-cyan text-cf-navy border-cf-border-strong',
  },
  GOSEND: {
    key: 'GOSEND',
    label: 'GoSend',
    shortCode: 'GO',
    objectKey: 'brand-logo/gosend.webp',
    assetPath: logoAssetPath('brand-logo/gosend.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
  GRAB_EXPRESS: {
    key: 'GRAB_EXPRESS',
    label: 'GrabExpress',
    shortCode: 'GRAB',
    objectKey: 'brand-logo/grab-express.webp',
    assetPath: logoAssetPath('brand-logo/grab-express.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
  JNE: {
    key: 'JNE',
    label: 'JNE',
    shortCode: 'JNE',
    objectKey: 'brand-logo/jne.webp',
    assetPath: logoAssetPath('brand-logo/jne.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#DBEAFE] text-[#1E3A8A] border-[#BFDBFE]',
  },
  JNT: {
    key: 'JNT',
    label: 'J&T Express',
    shortCode: 'J&T',
    objectKey: 'brand-logo/jnt.webp',
    assetPath: logoAssetPath('brand-logo/jnt.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
  SICEPAT: {
    key: 'SICEPAT',
    label: 'SiCepat',
    shortCode: 'SCP',
    objectKey: 'brand-logo/sicepat.webp',
    assetPath: logoAssetPath('brand-logo/sicepat.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
  ANTERAJA: {
    key: 'ANTERAJA',
    label: 'Anteraja',
    shortCode: 'ANT',
    objectKey: 'brand-logo/anteraja.webp',
    assetPath: logoAssetPath('brand-logo/anteraja.webp'),
    hasAsset: true,
    kind: 'courier',
    accentClass: 'bg-[#F3E8FF] text-[#4C1D95] border-[#DDD6FE]',
  },
};

export function getProviderLogo(key: ProviderLogoKey): ProviderLogoEntry {
  return PROVIDER_LOGO_REGISTRY[key];
}
