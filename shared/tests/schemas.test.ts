import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  batchLotSchema,
  bpomNieSchema,
  couponScopeSchema,
  formatIdr,
  indonesiaCoordsSchema,
  indonesianPhoneSchema,
  isSafeRelativeRedirect,
  maskIndonesianPhone,
  nikSchema,
  normalizeIndonesianPhone,
  otpCodeSchema,
  parseIdrToBigInt,
  pinSchema,
  sipNumberSchema,
  strNumberSchema,
  strongPasswordSchema,
  evaluatePasswordRules,
  publicArticlesQuerySchema,
  ARTICLE_DRUG_TAGS,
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

  it('validates, normalizes, and masks Indonesian phone numbers (+62 / 08, 10-15 digits)', () => {
    expect(indonesianPhoneSchema.safeParse('+6281234567890').success).toBe(true);
    expect(indonesianPhoneSchema.safeParse('081234567890').success).toBe(true);
    expect(indonesianPhoneSchema.safeParse('0812-3456-7890').success).toBe(true);
    expect(indonesianPhoneSchema.safeParse('071234567890').success).toBe(false);
    expect(indonesianPhoneSchema.safeParse('08123').success).toBe(false);
    expect(normalizeIndonesianPhone('+62 812-3456-7890')).toBe('081234567890');
    expect(maskIndonesianPhone('+6281234567890')).toBe('0812****890');
  });

  it('validates strong passwords (incl. symbol, no trimming/mutation), 6-digit PINs, OTP codes, and safe relative redirects', () => {
    expect(strongPasswordSchema.safeParse('ClinicPass#2026').success).toBe(true);
    expect(strongPasswordSchema.safeParse('  ClinicPass#2026  ').data).toBe('  ClinicPass#2026  ');
    expect(strongPasswordSchema.safeParse('short1A!').success).toBe(false);
    expect(strongPasswordSchema.safeParse('alllowercase123!').success).toBe(false);
    expect(strongPasswordSchema.safeParse('ALLUPPERCASE123!').success).toBe(false);
    expect(strongPasswordSchema.safeParse('NoNumbersHere!').success).toBe(false);
    expect(strongPasswordSchema.safeParse('NoSymbolHere2026').success).toBe(false);

    const weak = evaluatePasswordRules('abc');
    expect(weak.allPassed).toBe(false);
    expect(weak.score).toBe(1);
    const strong = evaluatePasswordRules('ClinicPass#2026');
    expect(strong.allPassed).toBe(true);
    expect(strong.score).toBe(5);
    expect(strong.rules.every((r) => r.passed)).toBe(true);

    expect(pinSchema.safeParse('123456').success).toBe(true);
    expect(pinSchema.safeParse('12345').success).toBe(false);
    expect(otpCodeSchema.safeParse('009911').success).toBe(true);
    expect(otpCodeSchema.safeParse('12a456').success).toBe(false);

    expect(isSafeRelativeRedirect('/account/profile')).toBe(true);
    expect(isSafeRelativeRedirect('/pharmacy?q=paracetamol')).toBe(true);
    expect(isSafeRelativeRedirect('https://evil.example')).toBe(false);
    expect(isSafeRelativeRedirect('//evil.example/path')).toBe(false);
    expect(isSafeRelativeRedirect('/\\evil.example')).toBe(false);
    expect(isSafeRelativeRedirect('javascript:alert(1)')).toBe(false);
  });

  it('validates publicArticlesQuerySchema multi-value drugCategory, tag, writer, and writerQ params', () => {
    expect(ARTICLE_DRUG_TAGS).toContain('FACT_CHECK');
    expect(ARTICLE_DRUG_TAGS).toContain('DISEASE_TOPIC');

    const ok = publicArticlesQuerySchema.safeParse({
      drugCategory: ['demam-nyeri', 'batuk-flu'],
      tag: 'FACT_CHECK,disease_topic',
      writer: '11111111-1111-4111-8111-111111111111',
      writerQ: '  Nadia  ',
      q: '  BPOM NIE  ',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.drugCategory).toEqual(['demam-nyeri', 'batuk-flu']);
      expect(ok.data.tag).toEqual(['FACT_CHECK', 'DISEASE_TOPIC']);
      expect(ok.data.writer).toEqual(['11111111-1111-4111-8111-111111111111']);
      expect(ok.data.writerQ).toBe('Nadia');
      expect(ok.data.q).toBe('BPOM NIE');
    }

    expect(publicArticlesQuerySchema.safeParse({ drugCategory: 'BAD SLUG!' }).success).toBe(false);
    expect(publicArticlesQuerySchema.safeParse({ tag: 'INVALID_TAG' }).success).toBe(false);
    expect(publicArticlesQuerySchema.safeParse({ writer: 'not-a-uuid' }).success).toBe(false);
  });
});
