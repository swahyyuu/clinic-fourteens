import { formatIdr } from '@clinic-fourteens/shared';

export interface CartCalculationItem {
  unitPriceIdr: bigint;
  quantity: number;
  isObatKeras: boolean;
}

export interface CouponEvaluationInput {
  id: string;
  code: string;
  scope: string;
  discountType: 'PERCENTAGE' | 'FIXED_IDR';
  discountValue: bigint;
  maxDiscountIdr: bigint | null;
  minOtcSpendIdr: bigint;
  maxUses: number;
  usedCount: number;
  perUserLimit: number;
  userRedemptions: number;
  startsAt: Date | null;
  endsAt: Date | null;
  isActive: boolean;
}

export interface CartTotalsCalculation {
  otcSubtotalIdr: bigint;
  rxSubtotalIdr: bigint;
  couponDiscountIdr: bigint;
  grandSubtotalIdr: bigint;
  totalQuantity: number;
  couponValid: boolean;
  couponError: string | null;
}

export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/**
 * Pure exact-IDR bigint calculation for shopping carts and single OTC-only coupons.
 * Coupons NEVER discount OBAT_KERAS (prescription) line items.
 */
export function calculateCartTotalsAndCoupon(
  items: readonly CartCalculationItem[],
  coupon: CouponEvaluationInput | null,
  now: Date = new Date(),
): CartTotalsCalculation {
  let otcSubtotalIdr = 0n;
  let rxSubtotalIdr = 0n;
  let totalQuantity = 0;

  for (const item of items) {
    const qty = BigInt(Math.max(0, item.quantity));
    const lineTotal = item.unitPriceIdr * qty;
    totalQuantity += Math.max(0, item.quantity);
    if (item.isObatKeras) {
      rxSubtotalIdr += lineTotal;
    } else {
      otcSubtotalIdr += lineTotal;
    }
  }

  const baseResult = (couponValid: boolean, couponError: string | null): CartTotalsCalculation => ({
    otcSubtotalIdr,
    rxSubtotalIdr,
    couponDiscountIdr: 0n,
    grandSubtotalIdr: otcSubtotalIdr + rxSubtotalIdr,
    totalQuantity,
    couponValid,
    couponError,
  });

  if (!coupon) {
    return baseResult(true, null);
  }

  if (coupon.scope !== 'OTC_ONLY') {
    return baseResult(false, 'Coupons are strictly valid for OTC products only.');
  }

  if (!coupon.isActive) {
    return baseResult(false, 'This coupon is no longer active.');
  }

  const nowMs = now.getTime();
  if (coupon.startsAt && coupon.startsAt.getTime() > nowMs) {
    return baseResult(false, 'This coupon is not active yet.');
  }
  if (coupon.endsAt && coupon.endsAt.getTime() < nowMs) {
    return baseResult(false, 'This coupon has expired.');
  }

  if (coupon.usedCount >= coupon.maxUses) {
    return baseResult(false, 'This coupon has reached its global usage limit.');
  }

  if (coupon.userRedemptions >= coupon.perUserLimit) {
    return baseResult(false, 'You have already reached the usage limit for this coupon.');
  }

  if (otcSubtotalIdr <= 0n) {
    return baseResult(
      false,
      'Coupons apply to OTC products only and cannot be applied to an Obat Keras-only cart.',
    );
  }

  if (otcSubtotalIdr < coupon.minOtcSpendIdr) {
    return baseResult(
      false,
      `Minimum OTC spend of ${formatIdr(coupon.minOtcSpendIdr)} is required for coupon ${coupon.code}.`,
    );
  }

  let rawDiscount =
    coupon.discountType === 'PERCENTAGE'
      ? (otcSubtotalIdr * coupon.discountValue) / 100n
      : coupon.discountValue;

  if (rawDiscount < 0n) {
    rawDiscount = 0n;
  }
  if (coupon.maxDiscountIdr !== null && rawDiscount > coupon.maxDiscountIdr) {
    rawDiscount = coupon.maxDiscountIdr;
  }
  if (rawDiscount > otcSubtotalIdr) {
    rawDiscount = otcSubtotalIdr;
  }

  return {
    otcSubtotalIdr,
    rxSubtotalIdr,
    couponDiscountIdr: rawDiscount,
    grandSubtotalIdr: otcSubtotalIdr - rawDiscount + rxSubtotalIdr,
    totalQuantity,
    couponValid: true,
    couponError: null,
  };
}

export function formatDateOnly(value: string | Date): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

export function parseCsvParam(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .flatMap((entry) => entry.split(','))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export interface CouponTermsInput {
  code: string;
  discountType: 'PERCENTAGE' | 'FIXED_IDR';
  discountValue: bigint;
  minOtcSpendIdr: bigint;
  maxDiscountIdr: bigint | null;
  perUserLimit: number;
  startsAtWib: string | null;
  endsAtWib: string | null;
}

/**
 * Derives clear structured Terms & Conditions bullets directly from coupons columns.
 */
export function buildCouponTermsList(coupon: CouponTermsInput): string[] {
  const discountLine =
    coupon.discountType === 'PERCENTAGE'
      ? coupon.maxDiscountIdr !== null
        ? `Discount of ${coupon.discountValue.toString()}% off eligible OTC items, capped at ${formatIdr(coupon.maxDiscountIdr)}.`
        : `Discount of ${coupon.discountValue.toString()}% off eligible OTC items.`
      : `Fixed discount of ${formatIdr(coupon.discountValue)} off eligible OTC items.`;

  const minSpendLine =
    coupon.minOtcSpendIdr > 0n
      ? `Minimum OTC medicine spend of ${formatIdr(coupon.minOtcSpendIdr)} required (excluding shipping fees and Obat Keras items).`
      : 'No minimum OTC spend required (applies strictly to eligible OTC items).';

  const validityLine =
    coupon.startsAtWib && coupon.endsAtWib
      ? `Valid from ${coupon.startsAtWib} until ${coupon.endsAtWib}.`
      : coupon.endsAtWib
        ? `Valid until ${coupon.endsAtWib}.`
        : coupon.startsAtWib
          ? `Valid starting ${coupon.startsAtWib}.`
          : 'Valid while active and while global redemptions remain available.';

  return [
    'Valid for OTC medicines (Obat Bebas and Obat Bebas Terbatas) only; cannot be applied to Obat Keras (prescription), live consultations, or clinic appointments.',
    'Maximum 1 coupon per order. Coupons cannot be stacked or combined.',
    discountLine,
    minSpendLine,
    `Redemption limit: ${coupon.perUserLimit} time(s) per account.`,
    validityLine,
    'Paid Finality: Once payment is completed, orders are final and cannot be cancelled or refunded.',
  ];
}
