export const PUBLIC_MEDIA_FOLDERS = [
  'clinic-logo',
  'brand-logo',
  'landing-page',
  'login-register',
  'medicine-image',
  'review-media',
  'products',
  'articles',
] as const;

export type PublicMediaFolder = (typeof PUBLIC_MEDIA_FOLDERS)[number];

const SVG_ALLOWED_FOLDERS = new Set<string>(['clinic-logo', 'brand-logo']);
const PUBLIC_MEDIA_FOLDER_SET = new Set<string>(PUBLIC_MEDIA_FOLDERS);

const SAFE_SEGMENT_RE = /^[a-z0-9][a-z0-9-]*\.(webp|svg|mp4|webm|mov)$/;

/**
 * Validates that a stored object key belongs to an allowed public bucket folder
 * with zero path traversal, filesystem prefixes, protocols, or hostnames.
 */
export function isValidPublicMediaKey(key: string): boolean {
  if (!key || key.length > 256) return false;
  if (key.startsWith('/') || key.includes('..') || key.includes('\\') || key.includes('\0')) {
    return false;
  }
  if (key.includes('://') || key.toLowerCase().startsWith('javascript:') || key.toLowerCase().startsWith('data:')) {
    return false;
  }
  const parts = key.split('/');
  if (parts.length !== 2) return false;
  const folder = parts[0] ?? '';
  const filename = parts[1] ?? '';
  if (!PUBLIC_MEDIA_FOLDER_SET.has(folder)) return false;
  if (!SAFE_SEGMENT_RE.test(filename)) return false;
  if (filename.endsWith('.svg') && !SVG_ALLOWED_FOLDERS.has(folder)) return false;
  return true;
}

/**
 * Converts a local asset filename (e.g. "grab express.png", "J&T.png") into
 * a deterministic lowercase URL-safe object key stem.
 */
export function toMediaSlug(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  return withoutExt
    .toLowerCase()
    .replaceAll('&', 'n')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Resolves a validated public object key to a URL using S3_PUBLIC_BASE_URL
 * (or NEXT_PUBLIC_S3_PUBLIC_BASE_URL in browser bundles), defaulting to the
 * app's runtime `/media` proxy route.
 */
export function resolvePublicMediaUrl(objectKey: string, explicitBaseUrl?: string): string | null {
  if (!isValidPublicMediaKey(objectKey)) return null;
  const envBase =
    typeof process !== 'undefined' && process.env
      ? process.env.S3_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_S3_PUBLIC_BASE_URL
      : undefined;
  const rawBase = (explicitBaseUrl ?? envBase ?? '/media').trim();
  const base = rawBase.replace(/\/+$/, '') || '/media';
  return `${base}/${objectKey}`;
}

export const PUBLIC_CLINIC_LOGO_KEY = 'clinic-logo/c14-logo.webp';
export const PUBLIC_HERO_BANNER_KEY = 'landing-page/landing-image-1.webp';
export const PUBLIC_LANDING_BANNER_KEYS = [
  'landing-page/landing-image-1.webp',
  'landing-page/landing-image-2.webp',
  'landing-page/landing-page-3.webp',
] as const;
export const PUBLIC_AUTH_VISUAL_KEY = 'login-register/fourteens-1.webp';
export const PUBLIC_MASTERCARD_LOGO_KEY = 'brand-logo/mastercard.webp';
export const PUBLIC_BRAND_LOGO_KEYS = {
  MASTERCARD: PUBLIC_MASTERCARD_LOGO_KEY,
} as const;
