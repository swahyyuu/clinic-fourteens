import { z } from 'zod';
import {
  AUDIT_STATUSES,
  DRUG_CLASSIFICATIONS,
  INDONESIA_BOUNDS,
  ORDER_STATUSES,
  USER_ROLES,
} from '../constants/enums.js';

// BPOM NIE 15-character registration code: e.g., DBL2514000110A1
export const BPOM_NIE_REGEX = /^[DG][BTK][LI][0-9]{2}[0-9]{3}[0-9]{3}[0-9]{2}[A-Z][1-9]$/;
export const bpomNieSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(BPOM_NIE_REGEX, 'Invalid 15-character BPOM NIE format');

// Pharmacy batch lot code: LOT-YYYYMM-XXXX
export const BATCH_LOT_REGEX = /^LOT-[0-9]{6}-[0-9]{4}$/;
export const batchLotSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(BATCH_LOT_REGEX, 'Invalid batch lot format (expected LOT-YYYYMM-XXXX)');

// 16-digit Indonesian KTP NIK
export const NIK_REGEX = /^[0-9]{16}$/;
export const nikSchema = z.string().trim().regex(NIK_REGEX, 'Indonesian KTP NIK must be exactly 16 digits');

// Doctor STR (16 digits, lifetime) & SIP (Clinic Fourteens formatted reference)
export const STR_REGEX = /^[0-9]{16}$/;
export const strNumberSchema = z.string().trim().regex(STR_REGEX, 'STR number must be exactly 16 digits');

export const SIP_REGEX = /^[A-Z0-9./-]{8,40}$/;
export const sipNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(SIP_REGEX, 'Invalid SIP number format');

// Exact IDR bigint helpers (never floating point)
export const idrBigIntSchema = z.union([
  z.bigint().nonnegative(),
  z
    .string()
    .regex(/^[0-9]+$/, 'IDR amount must be a non-negative integer string')
    .transform((v) => BigInt(v)),
  z
    .number()
    .int()
    .safe()
    .nonnegative()
    .transform((v) => BigInt(v)),
]);

export function formatIdr(amount: bigint | number | string): string {
  const value = typeof amount === 'bigint' ? amount : BigInt(amount);
  const abs = value < 0n ? -value : value;
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return value < 0n ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

export function parseIdrToBigInt(raw: string): bigint {
  const cleaned = raw.replace(/[^0-9-]/g, '');
  if (!/^-?[0-9]+$/.test(cleaned)) {
    throw new Error(`Invalid IDR integer string: ${raw}`);
  }
  return BigInt(cleaned);
}

// Indonesia geographic coordinate bounds
export const indonesiaCoordsSchema = z.object({
  latitude: z.number().min(INDONESIA_BOUNDS.LAT_MIN).max(INDONESIA_BOUNDS.LAT_MAX),
  longitude: z.number().min(INDONESIA_BOUNDS.LNG_MIN).max(INDONESIA_BOUNDS.LNG_MAX),
});

export const uuidV4OrV7Schema = z.string().uuid();

export const userRoleSchema = z.enum(USER_ROLES);
export const drugClassificationSchema = z.enum(DRUG_CLASSIFICATIONS);
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export const auditStatusSchema = z.enum(AUDIT_STATUSES);
export const couponScopeSchema = z.literal('OTC_ONLY');
export const idempotencyKeySchema = z.string().uuid('Idempotency-Key must be a valid UUID');

export const wibDateOnlySchema = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);

// Indonesian phone number (+62 or 08, 10-15 digits after normalization)
export function normalizeIndonesianPhone(raw: string): string {
  const compact = raw.replace(/[\s\-()]/g, '');
  if (compact.startsWith('+62')) return `0${compact.slice(3)}`;
  if (compact.startsWith('62')) return `0${compact.slice(2)}`;
  return compact;
}

export const indonesianPhoneSchema = z
  .string()
  .trim()
  .transform(normalizeIndonesianPhone)
  .refine(
    (val) => /^08[0-9]{8,13}$/.test(val),
    'Enter a valid Indonesian phone number (+62 or 08, 10-15 digits)',
  );

export function maskIndonesianPhone(raw: string): string {
  const normalized = normalizeIndonesianPhone(raw);
  if (normalized.length <= 7) return `${normalized.slice(0, 2)}****`;
  return `${normalized.slice(0, 4)}****${normalized.slice(-3)}`;
}

// Strong password (>= 10 chars, uppercase, lowercase, number)
export const strongPasswordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/[0-9]/, 'Password must include a number');

// 6-digit numeric PIN & OTP code
export const pinSchema = z.string().trim().regex(/^[0-9]{6}$/, 'PIN must be exactly 6 numeric digits');
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{6}$/, 'Verification code must be exactly 6 digits');

// Reject external, protocol-relative, backslash, or non-path redirects
export function isSafeRelativeRedirect(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return false;
  if (/[\r\n\0]/.test(raw)) return false;
  return true;
}

export const POLICY_VERSION_UUPDP = '2026-01-v1';
export const WALLET_PROVIDERS = ['OVO', 'GOPAY', 'DANA'] as const;
export type WalletProvider = (typeof WALLET_PROVIDERS)[number];
