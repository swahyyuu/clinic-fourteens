import { describe, expect, it } from 'vitest';
import {
  CONSULTATION_DISCOUNT_SOURCES,
  CONSULTATION_DISCOUNT_TYPES,
  discountPercentInputSchema,
  discountUpsertSchema,
  doctorExperienceInputSchema,
  publicDoctorsQuerySchema,
  resolveEffectiveConsultationDiscount,
} from '../src/index.js';

describe('Wave rc1-6 shared consultation discount & doctor schemas', () => {
  it('exposes the 3 consultation discount types and 3 discount sources', () => {
    expect(CONSULTATION_DISCOUNT_TYPES).toEqual([
      'APPOINTMENT',
      'OBAT_KERAS_CONSULTATION',
      'LIVE_CONSULTATION',
    ]);
    expect(CONSULTATION_DISCOUNT_SOURCES).toEqual([
      'NONE',
      'SPECIALTY_DEFAULT',
      'DOCTOR_OVERRIDE',
    ]);
  });

  it('resolveEffectiveConsultationDiscount prefers DOCTOR_OVERRIDE over SPECIALTY_DEFAULT and never stacks', () => {
    const overridden = resolveEffectiveConsultationDiscount(100_000n, 20, 35);
    expect(overridden).toEqual({
      originalFeeIdr: 100_000n,
      discountPercent: 35,
      finalFeeIdr: 65_000n,
      discountSource: 'DOCTOR_OVERRIDE',
    });

    const specialtyOnly = resolveEffectiveConsultationDiscount(100_000n, 20, 0);
    expect(specialtyOnly).toEqual({
      originalFeeIdr: 100_000n,
      discountPercent: 20,
      finalFeeIdr: 80_000n,
      discountSource: 'SPECIALTY_DEFAULT',
    });

    const specialtyNullDoc = resolveEffectiveConsultationDiscount(150_000n, 15, null);
    expect(specialtyNullDoc).toEqual({
      originalFeeIdr: 150_000n,
      discountPercent: 15,
      finalFeeIdr: 127_500n,
      discountSource: 'SPECIALTY_DEFAULT',
    });

    const none = resolveEffectiveConsultationDiscount(120_000n, 0, null);
    expect(none).toEqual({
      originalFeeIdr: 120_000n,
      discountPercent: 0,
      finalFeeIdr: 120_000n,
      discountSource: 'NONE',
    });
  });

  it('resolveEffectiveConsultationDiscount rounds cleanly to integer IDR and floors at 0', () => {
    // 99_999 * (100 - 33) / 100 = 66999.33 -> 66999
    expect(resolveEffectiveConsultationDiscount(99_999n, 33, null).finalFeeIdr).toBe(66_999n);
    // 10_005 * (100 - 15) / 100 = 8504.25 -> 8504
    expect(resolveEffectiveConsultationDiscount(10_005n, 15, null).finalFeeIdr).toBe(8_504n);
    // 10_005 * (100 - 90) / 100 = 1000.5 -> 1001 (half-up)
    expect(resolveEffectiveConsultationDiscount(10_005n, 90, null).finalFeeIdr).toBe(1_001n);
    expect(resolveEffectiveConsultationDiscount(0n, 50, null).finalFeeIdr).toBe(0n);
  });

  it('validates discountPercent strictly as integer 0..90 (string or number)', () => {
    expect(discountPercentInputSchema.parse('0')).toBe(0);
    expect(discountPercentInputSchema.parse('90')).toBe(90);
    expect(discountPercentInputSchema.parse(45)).toBe(45);
    expect(discountPercentInputSchema.safeParse('91').success).toBe(false);
    expect(discountPercentInputSchema.safeParse('-5').success).toBe(false);
    expect(discountPercentInputSchema.safeParse('12.5').success).toBe(false);
    expect(discountPercentInputSchema.safeParse('abc').success).toBe(false);
    expect(
      discountUpsertSchema.safeParse({
        consultationType: 'LIVE_CONSULTATION',
        discountPercent: '25',
        isActive: true,
      }).success,
    ).toBe(true);
  });

  it('validates doctorExperienceInputSchema bounds and endYear >= startYear', () => {
    expect(
      doctorExperienceInputSchema.safeParse({
        institution: 'RSUPN Dr. Cipto Mangunkusumo',
        roleTitle: 'Resident Physician',
        startYear: '2018',
        endYear: '2022',
        sortOrder: 1,
      }).success,
    ).toBe(true);

    expect(
      doctorExperienceInputSchema.safeParse({
        institution: 'Clinic Fourteens',
        roleTitle: 'Senior Specialist',
        startYear: 2022,
        endYear: null,
        sortOrder: 0,
      }).success,
    ).toBe(true);

    expect(
      doctorExperienceInputSchema.safeParse({
        institution: 'Clinic Fourteens',
        roleTitle: 'Specialist',
        startYear: 2023,
        endYear: 2020,
      }).success,
    ).toBe(false);

    expect(
      doctorExperienceInputSchema.safeParse({
        institution: '<script>alert(1)</script>',
        roleTitle: 'Doctor',
        startYear: 2020,
      }).success,
    ).toBe(false);
  });

  it('validates publicDoctorsQuerySchema and rejects minFeeIdr > maxFeeIdr', () => {
    const ok = publicDoctorsQuerySchema.safeParse({
      specialty: 'dokter-umum',
      consultationTypes: 'APPOINTMENT,LIVE_CONSULTATION',
      hasDiscount: 'true',
      onlineNow: 'true',
      minFeeIdr: '50000',
      maxFeeIdr: '200000',
      page: '1',
      pageSize: '12',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.consultationTypes).toEqual(['APPOINTMENT', 'LIVE_CONSULTATION']);
      expect(ok.data.hasDiscount).toBe(true);
      expect(ok.data.onlineNow).toBe(true);
      expect(ok.data.minFeeIdr).toBe(50_000n);
      expect(ok.data.maxFeeIdr).toBe(200_000n);
    }

    const bad = publicDoctorsQuerySchema.safeParse({
      minFeeIdr: '200000',
      maxFeeIdr: '50000',
    });
    expect(bad.success).toBe(false);
  });
});
