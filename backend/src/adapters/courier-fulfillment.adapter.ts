import crypto from 'node:crypto';
import type { FulfillmentMode } from '@clinic-fourteens/shared';

export type FulfillmentOptionCode =
  | 'REGULAR_COURIER'
  | 'INSTANT_SAMEDAY'
  | 'GOSEND'
  | 'GRAB_EXPRESS'
  | 'CLINIC_SELF_PICKUP';

export interface CourierServiceOverride {
  code: string;
  displayName: string;
  fulfillmentMode: FulfillmentMode;
  baseRateIdr: bigint;
  etaLabel: string;
  logoSlot: string;
  isActive: boolean;
}

export interface ShippingRateOption {
  code: FulfillmentOptionCode;
  dbMode: FulfillmentMode;
  providerSlot: string;
  courierCode: string;
  logoObjectKey?: string;
  label: string;
  description: string;
  etaLabel: string;
  feeIdr: bigint;
  available: boolean;
  unavailableReason: string | null;
}

export interface CourierFulfillmentAdapter {
  computeRates(input: {
    postalCode: string | null;
    courierOverrides?: CourierServiceOverride[];
  }): Promise<ShippingRateOption[]>;
  generateTrackingNumber(code: FulfillmentOptionCode): string;
}

export function toDbFulfillmentMode(code: FulfillmentOptionCode): FulfillmentMode {
  switch (code) {
    case 'REGULAR_COURIER':
      return 'REGULAR';
    case 'GOSEND':
      return 'INSTANT';
    case 'GRAB_EXPRESS':
    case 'INSTANT_SAMEDAY':
      return 'SAME_DAY';
    case 'CLINIC_SELF_PICKUP':
      return 'CLINIC_SELF_PICKUP';
  }
}

export function fromDbFulfillmentMode(mode: FulfillmentMode): FulfillmentOptionCode {
  switch (mode) {
    case 'REGULAR':
      return 'REGULAR_COURIER';
    case 'INSTANT':
    case 'SAME_DAY':
      return 'INSTANT_SAMEDAY';
    case 'CLINIC_SELF_PICKUP':
      return 'CLINIC_SELF_PICKUP';
  }
}

/**
 * Greater Jakarta / clinic radius postal codes (Jabodetabek prefixes 10xxx-17xxx).
 */
export function isGreaterJakartaPostalCode(postalCode: string | null | undefined): boolean {
  if (!postalCode) return false;
  const trimmed = postalCode.trim();
  if (!/^[0-9]{5}$/.test(trimmed)) return false;
  const prefix = Number(trimmed.slice(0, 2));
  return prefix >= 10 && prefix <= 17;
}

function regularRateForPostalCode(postalCode: string | null | undefined): {
  feeIdr: bigint;
  etaLabel: string;
} {
  if (!postalCode || !/^[0-9]{5}$/.test(postalCode.trim())) {
    return { feeIdr: 18_000n, etaLabel: '2-4 business days' };
  }
  const firstDigit = postalCode.trim()[0];
  if (isGreaterJakartaPostalCode(postalCode)) {
    return { feeIdr: 12_000n, etaLabel: '1-2 business days' };
  }
  if (firstDigit === '1' || firstDigit === '2' || firstDigit === '3' || firstDigit === '4' || firstDigit === '5' || firstDigit === '6' || firstDigit === '8') {
    return { feeIdr: 18_000n, etaLabel: '2-4 business days' };
  }
  return { feeIdr: 28_000n, etaLabel: '4-7 business days' };
}

/**
 * Tier 0 local-safe courier rate & tracking adapter (zero paid external API dependency).
 */
export class DemoSafeCourierAdapter implements CourierFulfillmentAdapter {
  async computeRates(input: {
    postalCode: string | null;
    courierOverrides?: CourierServiceOverride[];
  }): Promise<ShippingRateOption[]> {
    const postal = input.postalCode?.trim() ?? null;
    const regular = regularRateForPostalCode(postal);
    const jabodetabekEligible = isGreaterJakartaPostalCode(postal);
    const overrides = new Map((input.courierOverrides ?? []).map((o) => [o.code, o]));
    const radiusReason = postal
      ? 'Available for Greater Jakarta postal codes (10xxx-17xxx).'
      : 'Select a saved Greater Jakarta address to check eligibility.';

    const gosendDb = overrides.get('GOSEND');
    const grabDb = overrides.get('GRAB_EXPRESS');
    const gosendActive = gosendDb ? gosendDb.isActive : true;
    const grabActive = grabDb ? grabDb.isActive : true;

    return [
      {
        code: 'REGULAR_COURIER',
        dbMode: 'REGULAR',
        providerSlot: 'REGULAR',
        courierCode: 'CF-REG',
        logoObjectKey: 'brand-logo/jne.webp',
        label: 'Regular Courier (Nationwide)',
        description: 'Insured nationwide parcel delivery across all Indonesian postal codes.',
        etaLabel: regular.etaLabel,
        feeIdr: regular.feeIdr,
        available: true,
        unavailableReason: null,
      },
      {
        code: 'GOSEND',
        dbMode: gosendDb?.fulfillmentMode ?? 'INSTANT',
        providerSlot: 'GOSEND',
        courierCode: 'GOSEND',
        logoObjectKey: gosendDb?.logoSlot?.includes('/') ? gosendDb.logoSlot : 'brand-logo/gosend.webp',
        label: gosendDb?.displayName ?? 'GoSend Instant',
        description: 'Rapid bike dispatch for Greater Jakarta (Jabodetabek) pharmacy orders.',
        etaLabel: gosendDb?.etaLabel ?? '1-2 hours (Jabodetabek)',
        feeIdr: gosendDb?.baseRateIdr ?? 20_000n,
        available: gosendActive && jabodetabekEligible,
        unavailableReason: !gosendActive
          ? 'Temporarily paused by clinic operations.'
          : jabodetabekEligible
            ? null
            : radiusReason,
      },
      {
        code: 'GRAB_EXPRESS',
        dbMode: grabDb?.fulfillmentMode ?? 'SAME_DAY',
        providerSlot: 'GRAB_EXPRESS',
        courierCode: 'GRAB_EXPRESS',
        logoObjectKey: grabDb?.logoSlot?.includes('/') ? grabDb.logoSlot : 'brand-logo/grab-express.webp',
        label: grabDb?.displayName ?? 'GrabExpress Same-Day',
        description: 'Tracked same-day courier across Greater Jakarta (Jabodetabek).',
        etaLabel: grabDb?.etaLabel ?? '2-4 hours (Jabodetabek)',
        feeIdr: grabDb?.baseRateIdr ?? 18_000n,
        available: grabActive && jabodetabekEligible,
        unavailableReason: !grabActive
          ? 'Temporarily paused by clinic operations.'
          : jabodetabekEligible
            ? null
            : radiusReason,
      },
      {
        code: 'INSTANT_SAMEDAY',
        dbMode: 'SAME_DAY',
        providerSlot: 'SAME_DAY',
        courierCode: 'CF-SD',
        logoObjectKey: 'brand-logo/grab-express.webp',
        label: 'Instant / Same-Day Delivery',
        description: 'Priority dispatch for Greater Jakarta (Jabodetabek) clinic delivery radius.',
        etaLabel: 'Same-day (2-6 hours)',
        feeIdr: 22_000n,
        available: jabodetabekEligible,
        unavailableReason: jabodetabekEligible ? null : radiusReason,
      },
      {
        code: 'CLINIC_SELF_PICKUP',
        dbMode: 'CLINIC_SELF_PICKUP',
        providerSlot: 'CLINIC_SELF_PICKUP',
        courierCode: 'CF-PICKUP',
        logoObjectKey: 'clinic-logo/c14-logo.webp',
        label: 'Clinic Fourteens Self-Pickup',
        description:
          'Collect at Clinic Fourteens Pharmacy Counter, Jl. Sudirman No. 14, Jakarta Selatan (08:00-20:00 WIB).',
        etaLabel: 'Ready in 1-2 hours after payment',
        feeIdr: 0n,
        available: true,
        unavailableReason: null,
      },
    ];
  }

  generateTrackingNumber(code: FulfillmentOptionCode): string {
    const prefix =
      code === 'CLINIC_SELF_PICKUP'
        ? 'CF-PU'
        : code === 'GOSEND'
          ? 'GS'
          : code === 'GRAB_EXPRESS'
            ? 'GE'
            : code === 'INSTANT_SAMEDAY'
              ? 'CF-SD'
              : 'CF-REG';
    const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
    return `${prefix}-${suffix}`;
  }
}

export function createCourierFulfillmentAdapter(): CourierFulfillmentAdapter {
  return new DemoSafeCourierAdapter();
}
