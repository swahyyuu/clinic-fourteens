import { describe, expect, it } from 'vitest';
import {
  calculateCartTotalsAndCoupon,
  normalizeCouponCode,
  type CouponEvaluationInput,
} from '../../src/modules/pharmacy-orders/helpers.js';

function makeCoupon(overrides: Partial<CouponEvaluationInput> = {}): CouponEvaluationInput {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    code: 'SEHATOTC10',
    scope: 'OTC_ONLY',
    discountType: 'PERCENTAGE',
    discountValue: 10n,
    maxDiscountIdr: 50000n,
    minOtcSpendIdr: 50000n,
    maxUses: 500,
    usedCount: 0,
    perUserLimit: 1,
    userRedemptions: 0,
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 86_400_000),
    isActive: true,
    ...overrides,
  };
}

describe('calculateCartTotalsAndCoupon (FR-21 OTC-only single coupon)', () => {
  it('applies 10% OTC coupon strictly to OTC subtotal on a mixed cart (Rp 10.000, never Rp 18.000)', () => {
    const result = calculateCartTotalsAndCoupon(
      [
        { unitPriceIdr: 50000n, quantity: 2, isObatKeras: false }, // Rp 100.000 OTC
        { unitPriceIdr: 80000n, quantity: 1, isObatKeras: true }, // Rp 80.000 OBAT_KERAS
      ],
      makeCoupon({ discountType: 'PERCENTAGE', discountValue: 10n, maxDiscountIdr: 50000n, minOtcSpendIdr: 50000n }),
    );

    expect(result.otcSubtotalIdr).toBe(100000n);
    expect(result.rxSubtotalIdr).toBe(80000n);
    expect(result.couponDiscountIdr).toBe(10000n);
    expect(result.couponDiscountIdr).not.toBe(18000n);
    expect(result.grandSubtotalIdr).toBe(170000n);
    expect(result.totalQuantity).toBe(3);
    expect(result.couponValid).toBe(true);
    expect(result.couponError).toBeNull();
  });

  it('rejects any coupon on a pure OBAT_KERAS cart', () => {
    const result = calculateCartTotalsAndCoupon(
      [{ unitPriceIdr: 80000n, quantity: 1, isObatKeras: true }],
      makeCoupon({ minOtcSpendIdr: 0n }),
    );

    expect(result.otcSubtotalIdr).toBe(0n);
    expect(result.rxSubtotalIdr).toBe(80000n);
    expect(result.couponDiscountIdr).toBe(0n);
    expect(result.grandSubtotalIdr).toBe(80000n);
    expect(result.couponValid).toBe(false);
    expect(result.couponError).toMatch(/OTC/i);
  });

  it('caps FIXED_IDR discount at OTC subtotal on mixed carts', () => {
    const result = calculateCartTotalsAndCoupon(
      [
        { unitPriceIdr: 30000n, quantity: 1, isObatKeras: false },
        { unitPriceIdr: 80000n, quantity: 1, isObatKeras: true },
      ],
      makeCoupon({ discountType: 'FIXED_IDR', discountValue: 50000n, maxDiscountIdr: null, minOtcSpendIdr: 0n }),
    );

    expect(result.couponValid).toBe(true);
    expect(result.couponDiscountIdr).toBe(30000n);
    expect(result.grandSubtotalIdr).toBe(80000n);
  });

  it('respects maxDiscountIdr cap for PERCENTAGE coupons', () => {
    const result = calculateCartTotalsAndCoupon(
      [{ unitPriceIdr: 200000n, quantity: 4, isObatKeras: false }], // Rp 800.000
      makeCoupon({ discountType: 'PERCENTAGE', discountValue: 10n, maxDiscountIdr: 50000n }),
    );

    expect(result.couponValid).toBe(true);
    expect(result.couponDiscountIdr).toBe(50000n);
    expect(result.grandSubtotalIdr).toBe(750000n);
  });

  it('rejects coupon below minOtcSpendIdr even when combined cart exceeds threshold', () => {
    const result = calculateCartTotalsAndCoupon(
      [
        { unitPriceIdr: 40000n, quantity: 1, isObatKeras: false },
        { unitPriceIdr: 80000n, quantity: 1, isObatKeras: true },
      ],
      makeCoupon({ minOtcSpendIdr: 50000n }),
    );

    expect(result.couponValid).toBe(false);
    expect(result.couponDiscountIdr).toBe(0n);
    expect(result.couponError).toMatch(/minimum OTC spend/i);
  });

  it('rejects inactive, expired, exhausted, or per-user limited coupons', () => {
    const otcItem = [{ unitPriceIdr: 100000n, quantity: 1, isObatKeras: false }];

    expect(calculateCartTotalsAndCoupon(otcItem, makeCoupon({ isActive: false })).couponValid).toBe(false);
    expect(
      calculateCartTotalsAndCoupon(
        otcItem,
        makeCoupon({ endsAt: new Date(Date.now() - 10_000) }),
      ).couponValid,
    ).toBe(false);
    expect(
      calculateCartTotalsAndCoupon(
        otcItem,
        makeCoupon({ startsAt: new Date(Date.now() + 60_000) }),
      ).couponValid,
    ).toBe(false);
    expect(
      calculateCartTotalsAndCoupon(otcItem, makeCoupon({ maxUses: 10, usedCount: 10 })).couponValid,
    ).toBe(false);
    expect(
      calculateCartTotalsAndCoupon(
        otcItem,
        makeCoupon({ perUserLimit: 1, userRedemptions: 1 }),
      ).couponValid,
    ).toBe(false);
    expect(
      calculateCartTotalsAndCoupon(otcItem, makeCoupon({ scope: 'ALL' })).couponValid,
    ).toBe(false);
  });

  it('normalizes coupon codes to trimmed uppercase', () => {
    expect(normalizeCouponCode('  sehatotc10  ')).toBe('SEHATOTC10');
  });
});
