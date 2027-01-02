import { describe, expect, it } from 'vitest';
import {
  isValidPublicMediaKey,
  PUBLIC_BRAND_LOGO_KEYS,
  PUBLIC_MASTERCARD_LOGO_KEY,
  resolvePublicMediaUrl,
  toMediaSlug,
} from '../src/index.js';

describe('Public object-key media URL resolver', () => {
  it('resolves valid object keys against default /media proxy base when env is unset', () => {
    const prev = process.env.S3_PUBLIC_BASE_URL;
    const prevNext = process.env.NEXT_PUBLIC_S3_PUBLIC_BASE_URL;
    delete process.env.S3_PUBLIC_BASE_URL;
    delete process.env.NEXT_PUBLIC_S3_PUBLIC_BASE_URL;
    try {
      expect(resolvePublicMediaUrl('clinic-logo/c14-logo.webp')).toBe(
        '/media/clinic-logo/c14-logo.webp',
      );
      expect(resolvePublicMediaUrl('brand-logo/gosend.webp')).toBe(
        '/media/brand-logo/gosend.webp',
      );
      expect(PUBLIC_MASTERCARD_LOGO_KEY).toBe('brand-logo/mastercard.webp');
      expect(PUBLIC_BRAND_LOGO_KEYS.MASTERCARD).toBe('brand-logo/mastercard.webp');
      expect(resolvePublicMediaUrl(PUBLIC_MASTERCARD_LOGO_KEY)).toBe(
        '/media/brand-logo/mastercard.webp',
      );
      expect(resolvePublicMediaUrl('medicine-image/paracetamol-500mg.webp')).toBe(
        '/media/medicine-image/paracetamol-500mg.webp',
      );
    } finally {
      if (prev !== undefined) process.env.S3_PUBLIC_BASE_URL = prev;
      if (prevNext !== undefined) process.env.NEXT_PUBLIC_S3_PUBLIC_BASE_URL = prevNext;
    }
  });

  it('resolves valid object keys against explicit S3_PUBLIC_BASE_URL without double slashes', () => {
    expect(
      resolvePublicMediaUrl(
        'landing-page/landing-image-1.webp',
        'https://cdn.clinicfourteens.id/public/',
      ),
    ).toBe('https://cdn.clinicfourteens.id/public/landing-page/landing-image-1.webp');
    expect(
      resolvePublicMediaUrl('clinic-logo/logo.svg', '/media/'),
    ).toBe('/media/clinic-logo/logo.svg');
  });

  it('rejects unsafe paths, filesystem prefixes, protocols, and hardcoded host URLs', () => {
    expect(isValidPublicMediaKey('../secret.webp')).toBe(false);
    expect(isValidPublicMediaKey('docs/assets/clinic-logo/c14.webp')).toBe(false);
    expect(isValidPublicMediaKey('assets/brand-logo/ovo.webp')).toBe(false);
    expect(isValidPublicMediaKey('/clinic-logo/c14.webp')).toBe(false);
    expect(isValidPublicMediaKey('clinic-logo\\c14.webp')).toBe(false);
    expect(isValidPublicMediaKey('http://localhost:9000/cf-public-media/a.webp')).toBe(false);
    expect(isValidPublicMediaKey('javascript:alert(1)')).toBe(false);
    expect(isValidPublicMediaKey('private-bucket/secret.webp')).toBe(false);
    expect(isValidPublicMediaKey('medicine-image/bad.html')).toBe(false);
    expect(isValidPublicMediaKey('medicine-image/vector.svg')).toBe(false);
    expect(isValidPublicMediaKey('brand-logo/brand.svg')).toBe(true);
    expect(isValidPublicMediaKey('clinic-logo/brand.svg')).toBe(true);
    expect(resolvePublicMediaUrl('docs/assets/foo.webp')).toBeNull();
    expect(resolvePublicMediaUrl('http://localhost:9000/foo.webp')).toBeNull();
  });

  it('slugifies asset filenames deterministically including & and spaces', () => {
    expect(toMediaSlug('C14 logo.png')).toBe('c14-logo');
    expect(toMediaSlug('grab express.png')).toBe('grab-express');
    expect(toMediaSlug('J&T.png')).toBe('jnt');
    expect(toMediaSlug('Paracetamol 500mg.png')).toBe('paracetamol-500mg');
    expect(toMediaSlug('Mometasone Furoate Cream 10g.png')).toBe('mometasone-furoate-cream-10g');
  });
});
