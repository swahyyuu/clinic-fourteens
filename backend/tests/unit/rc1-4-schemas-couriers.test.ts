import { describe, expect, it } from 'vitest';
import {
  pharmacyPriceStringSchema,
  publicPharmacyQuerySchema,
} from '@clinic-fourteens/shared';
import { DemoSafeCourierAdapter } from '../../src/adapters/courier-fulfillment.adapter.js';

describe('Wave rc1-4 shared pharmacy query schemas and courier adapter', () => {
  it('validates pharmacy price strings and rejects decimals or negatives', () => {
    expect(pharmacyPriceStringSchema.safeParse('').success).toBe(true);
    expect(pharmacyPriceStringSchema.safeParse('15000').success).toBe(true);
    expect(pharmacyPriceStringSchema.safeParse('0').success).toBe(true);
    expect(pharmacyPriceStringSchema.safeParse('-100').success).toBe(false);
    expect(pharmacyPriceStringSchema.safeParse('12.5').success).toBe(false);
    expect(pharmacyPriceStringSchema.safeParse('abc').success).toBe(false);
  });

  it('validates publicPharmacyQuerySchema bounds, inStock coercion, and min > max rejection', () => {
    const ok = publicPharmacyQuerySchema.safeParse({
      minPriceIdr: '1000',
      maxPriceIdr: '50000',
      inStock: 'true',
      page: '2',
      pageSize: '12',
      sort: 'price_asc',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.minPriceIdr).toBe(1000n);
      expect(ok.data.maxPriceIdr).toBe(50000n);
      expect(ok.data.inStock).toBe(true);
      expect(ok.data.page).toBe(2);
      expect(ok.data.pageSize).toBe(12);
    }

    const minGtMax = publicPharmacyQuerySchema.safeParse({
      minPriceIdr: '60000',
      maxPriceIdr: '20000',
    });
    expect(minGtMax.success).toBe(false);

    const overCap = publicPharmacyQuerySchema.safeParse({ pageSize: '50' });
    expect(overCap.success).toBe(false);

    const badInt = publicPharmacyQuerySchema.safeParse({ minPriceIdr: '12.34' });
    expect(badInt.success).toBe(false);
  });

  it('returns GOSEND and GRAB_EXPRESS courier options with MinIO object keys', async () => {
    const adapter = new DemoSafeCourierAdapter();
    const jktRates = await adapter.computeRates({ postalCode: '12190' });
    const gosend = jktRates.find((r) => r.code === 'GOSEND');
    const grab = jktRates.find((r) => r.code === 'GRAB_EXPRESS');

    expect(gosend).toBeDefined();
    expect(gosend?.available).toBe(true);
    expect(gosend?.courierCode).toBe('GOSEND');
    expect(gosend?.logoObjectKey).toBe('brand-logo/gosend.webp');
    expect(gosend?.feeIdr).toBeGreaterThan(0n);

    expect(grab).toBeDefined();
    expect(grab?.available).toBe(true);
    expect(grab?.courierCode).toBe('GRAB_EXPRESS');
    expect(grab?.logoObjectKey).toBe('brand-logo/grab-express.webp');
    expect(grab?.feeIdr).toBeGreaterThan(0n);

    const outsideRates = await adapter.computeRates({ postalCode: '60111' });
    expect(outsideRates.find((r) => r.code === 'GOSEND')?.available).toBe(false);
    expect(outsideRates.find((r) => r.code === 'GRAB_EXPRESS')?.available).toBe(false);
    expect(outsideRates.find((r) => r.code === 'REGULAR_COURIER')?.available).toBe(true);
  });
});
