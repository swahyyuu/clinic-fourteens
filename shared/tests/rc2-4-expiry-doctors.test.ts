import { describe, expect, it } from 'vitest';
import { formatExpiryMonthYear, publicDoctorsQuerySchema } from '../src/index.js';

describe('Wave rc2-4 shared expiry formatter & multi-specialty doctor schema', () => {
  it('formatExpiryMonthYear formats YYYY-MM-DD deterministically and handles missing/invalid dates', () => {
    expect(formatExpiryMonthYear('2027-06-15')).toBe('Expiry: Jun 2027');
    expect(formatExpiryMonthYear('2028-01-01')).toBe('Expiry: Jan 2028');
    expect(formatExpiryMonthYear('2026-12-31')).toBe('Expiry: Dec 2026');
    expect(formatExpiryMonthYear(null)).toBe('Expiry unavailable');
    expect(formatExpiryMonthYear(undefined)).toBe('Expiry unavailable');
    expect(formatExpiryMonthYear('not-a-date')).toBe('Expiry unavailable');
    expect(formatExpiryMonthYear('2027-13-01')).toBe('Expiry unavailable');
  });

  it('publicDoctorsQuerySchema accepts multi-value specialty slugs and specialtyIds UUIDs', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    const multi = publicDoctorsQuerySchema.safeParse({
      specialty: 'dokter-umum,anak,all',
      specialtyIds: uuid,
    });
    expect(multi.success).toBe(true);
    if (multi.success) {
      expect(multi.data.specialty).toEqual(['dokter-umum', 'anak']);
      expect(multi.data.specialtyIds).toEqual([uuid]);
    }

    const arr = publicDoctorsQuerySchema.safeParse({
      specialty: ['penyakit-dalam', 'anak'],
    });
    expect(arr.success).toBe(true);
    if (arr.success) {
      expect(arr.data.specialty).toEqual(['penyakit-dalam', 'anak']);
    }

    const badUuid = publicDoctorsQuerySchema.safeParse({
      specialtyIds: 'invalid-uuid',
    });
    expect(badUuid.success).toBe(false);
  });
});
