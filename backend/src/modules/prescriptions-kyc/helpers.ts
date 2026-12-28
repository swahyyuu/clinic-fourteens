import crypto from 'node:crypto';
import { buildDeterministicQrMatrix } from '../../adapters/payment-gateway.adapter.js';
import { computeHmacSha256, verifyHmacSha256 } from '../../security/crypto.js';

export const CLINIC_COUNTER_INFO = {
  name: 'Clinic Fourteens Main Pharmacy Counter',
  address: 'Jl. Kesehatan No. 14, Kebayoran Baru, Jakarta Selatan 12120',
  hours: '09:00–16:00 WIB (Monday–Saturday)',
  note: 'Bring this digital or printed pickup slip. Do not share your KTP number in chat.',
} as const;

export const ELIGIBLE_CONSULTATION_STATUSES = [
  'WAITING_DOCTOR',
  'ACTIVE',
  'WRAP_UP',
  'DOCTOR_CLOSE_PENDING',
  'PATIENT_CLOSE_PENDING',
  'CLOSED_DUAL',
  'CLOSED_AUTO_24H',
] as const;

export const VOIDABLE_RX_STATUSES = [
  'ISSUED_SIGNED',
  'PENDING_KYC',
  'KYC_BLOCKED',
  'ACTIVE_PICKUP',
] as const;

export const KYC_ELIGIBLE_RX_STATUSES = [
  'ISSUED_SIGNED',
  'PENDING_KYC',
  'KYC_BLOCKED',
] as const;

export const EXPIREABLE_RX_STATUSES = [
  'ISSUED_SIGNED',
  'PENDING_KYC',
  'KYC_BLOCKED',
  'IN_CART_HOLD',
  'ACTIVE_PICKUP',
] as const;

export const SLIP_VIEWABLE_RX_STATUSES = [
  'ACTIVE_PICKUP',
  'REDEEMED_OFFLINE',
  'EXPIRED_7D',
  'VOIDED',
] as const;

export const RX_VALIDITY_DAYS = 7;

export function generateOpaquePickupRefId(): string {
  return `RX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

/**
 * Domain-separated keyed HMAC-SHA256 for account-bound KTP NIK matching.
 * Never collides with OTP, session, or pickup slip QR HMAC digests.
 */
export function computeNikBindingHmac(nik: string, pepperKeyBase64: string): string {
  return computeHmacSha256(`ktp-nik-binding-v1:${nik.trim()}`, pepperKeyBase64);
}

export function buildNikBindingAad(userId: string): string {
  return `user-kyc-nik-v1:${userId}`;
}

export function buildFaceArtifactAad(userId: string): string {
  return `user-kyc-face-v1:${userId}`;
}

/**
 * Domain-separated signed QR payload containing ONLY opaque pickup_ref_id + HMAC-SHA256 tag.
 * Strictly zero KTP NIK, zero patient name, zero email, and zero phone number.
 */
export function buildPickupQrPayload(
  prescriptionId: string,
  pickupRefId: string,
  pepperKeyBase64: string,
): string {
  const tag = computeHmacSha256(
    `rx-pickup-qr-v1:${pickupRefId}:${prescriptionId}`,
    pepperKeyBase64,
  ).slice(0, 32);
  return `C14RX:${pickupRefId}:${tag}`;
}

export function verifyPickupQrPayload(
  qrPayload: string,
  prescriptionId: string,
  pickupRefId: string,
  pepperKeyBase64: string,
): boolean {
  const parts = qrPayload.split(':');
  if (parts.length !== 3 || parts[0] !== 'C14RX' || parts[1] !== pickupRefId) return false;
  const fullExpected = computeHmacSha256(
    `rx-pickup-qr-v1:${pickupRefId}:${prescriptionId}`,
    pepperKeyBase64,
  ).slice(0, 32);
  const incoming = parts[2] ?? '';
  if (!/^[a-f0-9]{32}$/.test(incoming)) return false;
  return crypto.timingSafeEqual(Buffer.from(incoming, 'hex'), Buffer.from(fullExpected, 'hex'));
}

export function verifyHmacDigestTimingSafe(
  actualHex: string,
  expectedHex: string,
): boolean {
  if (!/^[a-f0-9]{64}$/.test(actualHex) || !/^[a-f0-9]{64}$/.test(expectedHex)) return false;
  return crypto.timingSafeEqual(Buffer.from(actualHex, 'hex'), Buffer.from(expectedHex, 'hex'));
}

export function buildPickupQrMatrix(qrPayload: string): number[][] {
  return buildDeterministicQrMatrix(qrPayload);
}

export function verifyValueHmacForTest(
  value: string,
  expectedHex: string,
  pepperKeyBase64: string,
): boolean {
  return verifyHmacSha256(value, expectedHex, pepperKeyBase64);
}
