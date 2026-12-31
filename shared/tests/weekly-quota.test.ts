import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA,
  WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES,
  WEEKLY_QUOTA_WINDOW_DAYS,
  validateWeeklyQuotaForClassification,
  weeklyMaxQtyPerAccountSchema,
} from '../src/schemas/index.js';

describe('Wave rc2-3 Obat Bebas Terbatas weekly quota shared schemas', () => {
  it('exposes canonical window, default, and consuming order statuses', () => {
    expect(WEEKLY_QUOTA_WINDOW_DAYS).toBe(7);
    expect(DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA).toBe(2);
    expect(WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES).toContain('PENDING_PAYMENT');
    expect(WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES).toContain('PAID_PROCESSING');
    expect(WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES).toContain('COMPLETED');
    expect(WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES).not.toContain('PAYMENT_EXPIRED');
    expect(WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES).not.toContain('CANCELLED_UNPAID');
  });

  it('accepts positive integers as numbers or numeric strings', () => {
    expect(weeklyMaxQtyPerAccountSchema.parse(1)).toBe(1);
    expect(weeklyMaxQtyPerAccountSchema.parse(2)).toBe(2);
    expect(weeklyMaxQtyPerAccountSchema.parse('3')).toBe(3);
    expect(weeklyMaxQtyPerAccountSchema.parse(' 12 ')).toBe(12);
  });

  it('rejects 0, negative, decimal, blank, and non-numeric values', () => {
    for (const invalid of [0, -1, 1.5, '0', '-2', '2.5', 'abc', '', '   ', null, undefined, Number.NaN, Infinity]) {
      expect(
        weeklyMaxQtyPerAccountSchema.safeParse(invalid).success,
        `expected ${String(invalid)} to fail`,
      ).toBe(false);
    }
  });

  it('enforces classification-specific weekly quota rules', () => {
    // OBAT_BEBAS_TERBATAS accepts positive int or defaults when omitted
    expect(validateWeeklyQuotaForClassification('OBAT_BEBAS_TERBATAS', 3)).toEqual({
      ok: true,
      value: 3,
    });
    expect(validateWeeklyQuotaForClassification('OBAT_BEBAS_TERBATAS', null)).toEqual({
      ok: true,
      value: 2,
    });
    expect(validateWeeklyQuotaForClassification('OBAT_BEBAS_TERBATAS', undefined)).toEqual({
      ok: true,
      value: 2,
    });

    // OBAT_BEBAS and OBAT_KERAS allow null/undefined and reject non-null quota
    expect(validateWeeklyQuotaForClassification('OBAT_BEBAS', null)).toEqual({
      ok: true,
      value: null,
    });
    expect(validateWeeklyQuotaForClassification('OBAT_KERAS', undefined)).toEqual({
      ok: true,
      value: null,
    });
    expect(validateWeeklyQuotaForClassification('OBAT_BEBAS', 2).ok).toBe(false);
    expect(validateWeeklyQuotaForClassification('OBAT_KERAS', 2).ok).toBe(false);
  });
});
