import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { MediaStorageAdapter } from '../../src/adapters/media-storage.adapter.js';
import {
  buildPrescriptionPdfBuffer,
  buildPrescriptionPdfDisposition,
  getPrescriptionWatermarkLabel,
} from '../../src/modules/prescriptions-kyc/pdf-helper.js';

function createMemoryStorage(entries: Record<string, Buffer> = {}): MediaStorageAdapter {
  const store = new Map<string, Buffer>(Object.entries(entries));
  return {
    generateAvatarKey: () => 'avatars/test.webp',
    generateProductImageKey: () => 'products/test.webp',
    generateReviewPhotoKey: () => 'reviews/test.webp',
    generateReviewVideoKey: () => 'reviews/test.mp4',
    generateSymptomImageKey: () => 'symptoms/test.webp',
    generateCredentialPdfKey: () => 'credentials/test.pdf',
    generateSignatureWebpKey: () => 'signatures/test.webp',
    generateTicketAttachmentKey: () => 'tickets/test.webp',
    generateArticleCoverKey: () => 'articles/test.webp',
    putObject: async (key, bytes) => {
      store.set(key, bytes);
    },
    getObject: async (key) => store.get(key) ?? null,
    deleteObject: async (key) => {
      store.delete(key);
    },
    exists: async (key) => store.has(key),
    getPublicObjectUrl: (key) => `/media/${key}`,
  };
}

describe('Wave rc2-6 E-Prescription PDF helper', () => {
  it('maps statuses to expected watermark labels', () => {
    expect(getPrescriptionWatermarkLabel('ISSUED_SIGNED')).toBeNull();
    expect(getPrescriptionWatermarkLabel('ACTIVE_PICKUP')).toBeNull();
    expect(getPrescriptionWatermarkLabel('EXPIRED_7D')).toBe('EXPIRED');
    expect(getPrescriptionWatermarkLabel('CONSUMED_ONLINE')).toBe('REDEEMED');
    expect(getPrescriptionWatermarkLabel('REDEEMED_OFFLINE')).toBe('REDEEMED');
    expect(getPrescriptionWatermarkLabel('VOIDED')).toBe('VOIDED');
  });

  it('sanitizes Content-Disposition filename for inline and attachment modes', () => {
    expect(buildPrescriptionPdfDisposition('RX-AB12;evil\r\n', false)).toBe(
      'inline; filename="ClinicFourteens-Rx-RX-AB12evil.pdf"',
    );
    expect(buildPrescriptionPdfDisposition('RX-AB1234', true)).toBe(
      'attachment; filename="ClinicFourteens-Rx-RX-AB1234.pdf"',
    );
  });

  it('generates a valid PDF embedding a WebP signature converted to PNG and omitting raw NIK', async () => {
    const webpSig = await sharp({
      create: { width: 120, height: 40, channels: 4, background: { r: 15, g: 41, b: 66, alpha: 1 } },
    })
      .webp()
      .toBuffer();

    const buf = await buildPrescriptionPdfBuffer({
      pickupRefId: 'RX-UNIT001',
      status: 'EXPIRED_7D',
      issuedAt: '2026-12-01T02:00:00Z',
      expiresAt: '2026-12-08T02:00:00Z',
      signingKeyId: 'rx-v1',
      signatureEd25519: 'ZmFrZS1zaWduYXR1cmUtdGVzdC12YWx1ZQ==',
      signatureVerified: true,
      kycVerifiedAt: '2026-12-01T03:00:00Z',
      clinicalNotes: 'Take after meals.',
      patientName: 'Budi Santoso',
      doctor: {
        fullName: 'Dr. Clara Wijaya, Sp.PD',
        specialty: 'Internal Medicine',
        strNumber: '3111001122334455',
        sipNumber: 'SIP-CF-2026-001',
        sipExpiryDate: '2028-12-31',
        signatureWebpKey: 'signatures/clara.webp',
      },
      items: [
        {
          name: 'Amoxicillin 500mg',
          bpomNie: 'DKL2514000110A1',
          classLabel: 'Obat Keras',
          prescribedQty: 10,
          dosageInstructions: '3x1 daily after meals',
        },
      ],
      storage: createMemoryStorage({ 'signatures/clara.webp': webpSig }),
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const parsed = await PDFDocument.load(buf);
    expect(parsed.getPageCount()).toBe(1);
    expect(buf.toString('latin1')).not.toMatch(/3174[0-9]{12}/);
  });

  it('gracefully falls back when signature asset is missing', async () => {
    const buf = await buildPrescriptionPdfBuffer({
      pickupRefId: 'RX-UNIT002',
      status: 'ISSUED_SIGNED',
      issuedAt: '2026-12-01T02:00:00Z',
      expiresAt: '2026-12-08T02:00:00Z',
      signingKeyId: 'rx-v1',
      signatureEd25519: 'c2lnbmF0dXJlLXRlc3Q=',
      signatureVerified: true,
      kycVerifiedAt: null,
      clinicalNotes: null,
      patientName: 'Siti Rahma',
      doctor: {
        fullName: 'Dr. Andi Pratama',
        specialty: 'General Practitioner',
        strNumber: '3111001122334499',
        sipNumber: 'SIP-CF-2026-002',
        sipExpiryDate: '2028-12-31',
        signatureWebpKey: 'signatures/missing.webp',
      },
      items: [
        {
          name: 'Captopril 25mg',
          bpomNie: 'DKL2514000210A1',
          classLabel: 'Obat Keras',
          prescribedQty: 14,
          dosageInstructions: '2x1 daily before meals',
        },
      ],
      storage: createMemoryStorage(),
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });
});
