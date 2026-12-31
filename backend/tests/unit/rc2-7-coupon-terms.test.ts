import { describe, expect, it } from 'vitest';
import { buildCouponTermsList } from '../../src/modules/pharmacy-orders/helpers.js';

describe('buildCouponTermsList (Wave rc2-7 Item #37)', () => {
  it('derives structured OTC, single-coupon, cap, min-spend, per-user, WIB validity, and Paid Finality bullets for PERCENTAGE coupon', () => {
    const terms = buildCouponTermsList({
      code: 'SEHATOTC10',
      discountType: 'PERCENTAGE',
      discountValue: 10n,
      minOtcSpendIdr: 50000n,
      maxDiscountIdr: 50000n,
      perUserLimit: 1,
      startsAtWib: '01 Dec 2026, 00:00 WIB',
      endsAtWib: '31 Mar 2027, 23:59 WIB',
    });

    const joined = terms.join(' ');
    expect(joined).toContain('OTC');
    expect(joined).toContain('Obat Keras');
    expect(joined).toContain('1 coupon');
    expect(joined).toContain('10%');
    expect(joined).toContain('50.000');
    expect(joined).toContain('per account');
    expect(joined).toContain('01 Dec 2026, 00:00 WIB');
    expect(joined).toContain('31 Mar 2027, 23:59 WIB');
    expect(joined.toLowerCase()).toContain('final');
  });

  it('handles FIXED_IDR coupon with no min spend and no end date cleanly', () => {
    const terms = buildCouponTermsList({
      code: 'HEMAT25K',
      discountType: 'FIXED_IDR',
      discountValue: 25000n,
      minOtcSpendIdr: 0n,
      maxDiscountIdr: null,
      perUserLimit: 2,
      startsAtWib: null,
      endsAtWib: null,
    });

    const joined = terms.join(' ');
    expect(joined).toContain('25.000');
    expect(joined).toContain('2 time(s)');
    expect(joined.toLowerCase()).toContain('no minimum');
    expect(joined).not.toContain('null');
  });
});
