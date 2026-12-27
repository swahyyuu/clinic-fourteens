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
