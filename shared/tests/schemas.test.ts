import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  batchLotSchema,
  bpomNieSchema,
  couponScopeSchema,
  formatIdr,
  indonesiaCoordsSchema,
  nikSchema,
  parseIdrToBigInt,
  sipNumberSchema,
  strNumberSchema,
} from '../src/index.js';

describe('Shared Zod schemas and domain invariants', () => {
  it('validates 15-character BPOM NIE format', () => {
    expect(bpomNieSchema.safeParse('DBL2514000110A1').success).toBe(true);
    expect(bpomNieSchema.safeParse('DKL2414002801A1').success).toBe(true);
    expect(bpomNieSchema.safeParse('INVALID123').success).toBe(false);
    expect(bpomNieSchema.safeParse('DBL2514000110A0').success).toBe(false);
  });

  it('validates LOT-YYYYMM-XXXX batch lot format', () => {
    expect(batchLotSchema.safeParse('LOT-202604-1001').success).toBe(true);
    expect(batchLotSchema.safeParse('LOT-2604-01').success).toBe(false);
  });

  it('validates 16-digit Indonesian KTP NIK', () => {
    expect(nikSchema.safeParse('3171012345678901').success).toBe(true);
    expect(nikSchema.safeParse('31710123456789').success).toBe(false);
    expect(nikSchema.safeParse('317101234567890A').success).toBe(false);
  });

  it('validates STR and SIP formats', () => {
    expect(strNumberSchema.safeParse('3111100123456701').success).toBe(true);
    expect(strNumberSchema.safeParse('12345').success).toBe(false);
    expect(sipNumberSchema.safeParse('SIP/C14/DU/2026/001').success).toBe(true);
  });

  it('formats and parses exact IDR bigint values', () => {
    expect(formatIdr(48250000n)).toBe('Rp 48.250.000');
    expect(formatIdr(12000n)).toBe('Rp 12.000');
    expect(parseIdrToBigInt('Rp 48.250.000')).toBe(48250000n);
  });

  it('enforces Indonesia geographic coordinate bounds', () => {
    expect(indonesiaCoordsSchema.safeParse({ latitude: -6.2088, longitude: 106.8456 }).success).toBe(true);
    expect(indonesiaCoordsSchema.safeParse({ latitude: 35.6762, longitude: 139.6503 }).success).toBe(false);
  });

  it('enforces Strict Paid Finality (zero refund enum states) and OTC_ONLY coupons', () => {
    const joined = ORDER_STATUSES.join(',');
    expect(joined).not.toMatch(/REFUND/i);
    expect(couponScopeSchema.safeParse('OTC_ONLY').success).toBe(true);
    expect(couponScopeSchema.safeParse('ALL').success).toBe(false);
  });
});
