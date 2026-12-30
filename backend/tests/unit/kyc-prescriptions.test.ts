import crypto from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { DemoSafeKycAdapter } from '../../src/adapters/kyc-liveness.adapter.js';
import {
  buildPickupQrPayload,
  computeNikBindingHmac,
  verifyPickupQrPayload,
} from '../../src/modules/prescriptions-kyc/helpers.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const PEPPER = crypto.randomBytes(32).toString('base64');

describe('Wave 1.6 Unit: KYC Liveness Adapter, NIK HMAC & Pickup Slip QR', () => {
  const adapter = new DemoSafeKycAdapter();

  it('rejects malformed KTP NIK formats', async () => {
    const res = await adapter.verify({
      nik: '320123456789012', // 15 digits
      faceImage: TINY_PNG,
      cameraCaptured: true,
    });
    expect(res.passed).toBe(false);
    expect(res.reasonCode).toBe('INVALID_NIK');
  });

  it('fails closed when camera is denied or frame was not captured', async () => {
    const denied = await adapter.verify({
      nik: '3201234567890123',
      faceImage: TINY_PNG,
      cameraCaptured: false,
      cameraDenied: true,
    });
    expect(denied.passed).toBe(false);
    expect(denied.reasonCode).toBe('CAMERA_DENIED');
  });

  it('rejects SVG/HTML payloads disguised as face frames', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const res = await adapter.verify({
      nik: '3201234567890123',
      faceImage: `data:image/png;base64,${svg.toString('base64')}`,
      cameraCaptured: true,
    });
    expect(res.passed).toBe(false);
    expect(res.reasonCode).toBe('INVALID_FACE_FRAME');
  });

  it('rejects corrupted non-image bytes and oversized (> 5 MB) payloads', async () => {
    const corrupted = await adapter.verify({
      nik: '3201234567890123',
      faceImage: Buffer.from('not-an-image-at-all'),
      cameraCaptured: true,
    });
    expect(corrupted.passed).toBe(false);
    expect(corrupted.reasonCode).toBe('INVALID_FACE_FRAME');

    const oversized = await adapter.verify({
      nik: '3201234567890123',
      faceImage: Buffer.alloc(5 * 1024 * 1024 + 16, 0xff),
      cameraCaptured: true,
    });
    expect(oversized.passed).toBe(false);
    expect(oversized.reasonCode).toBe('INVALID_FACE_FRAME');
  });

  it('accepts valid JPEG/PNG data URL and normalizes face artifact to EXIF-stripped WebP', async () => {
    const jpeg = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 198, g: 231, b: 255 } },
    })
      .jpeg()
      .toBuffer();

    const res = await adapter.verify({
      nik: '3201234567890123',
      faceImage: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
      cameraCaptured: true,
    });
    expect(res.passed).toBe(true);
    expect(res.normalizedFaceWebp).toBeDefined();
    expect(res.normalizedFaceWebp!.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(res.normalizedFaceWebp!.subarray(8, 12).toString('ascii')).toBe('WEBP');
  });

  it('produces domain-separated NIK binding HMAC distinct from raw value', () => {
    const nik = '3201234567890123';
    const h1 = computeNikBindingHmac(nik, PEPPER);
    const h2 = computeNikBindingHmac('3201234567890124', PEPPER);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).not.toBe(h2);
    expect(h1).not.toContain(nik);
  });

  it('builds verifiable pickup QR payload containing zero NIK or patient name', () => {
    const rxId = '11111111-2222-4333-8444-555555555555';
    const refId = 'RX-ABCDEF123456';
    const payload = buildPickupQrPayload(rxId, refId, PEPPER);
    expect(payload.startsWith(`C14RX:${refId}:`)).toBe(true);
    expect(payload).not.toContain('3201234567890123');
    expect(payload).not.toContain('Budi');
    expect(verifyPickupQrPayload(payload, rxId, refId, PEPPER)).toBe(true);
    const tamperedChar = payload.endsWith('0') ? '1' : '0';
    expect(verifyPickupQrPayload(`${payload.slice(0, -1)}${tamperedChar}`, rxId, refId, PEPPER)).toBe(false);
    expect(verifyPickupQrPayload(payload, rxId, 'RX-OTHER0000000', PEPPER)).toBe(false);
  });
});
