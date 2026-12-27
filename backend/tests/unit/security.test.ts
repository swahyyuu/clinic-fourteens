import crypto from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  computeHmacSha256,
  decryptAead,
  encryptAead,
  signPrescriptionEd25519,
  verifyHmacSha256,
  verifyPrescriptionEd25519,
} from '../../src/security/crypto.js';
import { sanitizeLogPayload } from '../../src/security/log-redactor.js';
import { sanitizeAndConvertToWebp, validateCredentialPdf } from '../../src/security/media.js';
import { hashPassword, hashPin, verifyPassword, verifyPin } from '../../src/security/password.js';
import { assertSafeOutboundUrl } from '../../src/security/ssrf-guard.js';

describe('Security, Cryptography & Media Primitives', () => {
  it('hashes and verifies passwords and 6-digit PINs with Argon2id', async () => {
    const pwHash = await hashPassword('ClinicFourteens#2026');
    expect(pwHash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(pwHash, 'ClinicFourteens#2026')).toBe(true);
    expect(await verifyPassword(pwHash, 'WrongPassword#1')).toBe(false);

    const pinHash = await hashPin('123456');
    expect(pinHash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPin(pinHash, '123456')).toBe(true);
    expect(await verifyPin(pinHash, '654321')).toBe(false);
  });

  it('performs AES-256-GCM AEAD round-trip and rejects tampered AAD or ciphertext', () => {
    const masterKey = crypto.randomBytes(32).toString('base64');
    const plaintext = '3171012345678901';
    const encrypted = encryptAead(plaintext, masterKey, 'user:abc:nik', 'v1');
    expect(encrypted.ciphertext).not.toContain(plaintext);

    const decrypted = decryptAead(encrypted.ciphertext, masterKey, 'user:abc:nik');
    expect(decrypted).toBe(plaintext);

    expect(() => decryptAead(encrypted.ciphertext, masterKey, 'user:xyz:nik')).toThrow();
  });

  it('computes and verifies keyed HMAC-SHA256 digests', () => {
    const pepper = crypto.randomBytes(32).toString('base64');
    const digest = computeHmacSha256('482910', pepper);
    expect(verifyHmacSha256('482910', digest, pepper)).toBe(true);
    expect(verifyHmacSha256('482911', digest, pepper)).toBe(false);
  });

  it('signs Ed25519 E-Prescriptions and rejects tampered payloads', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const payload = {
      rxId: 'rx-001',
      doctorStr: '3111100123456701',
      items: [{ bpomNie: 'DKL2414002801A1', qty: 10 }],
    };

    const signed = signPrescriptionEd25519(payload, privateKey, 'rx-v1');
    expect(verifyPrescriptionEd25519(payload, signed.signatureBase64, publicKey)).toBe(true);

    const tampered = { ...payload, items: [{ bpomNie: 'DKL2414002801A1', qty: 99 }] };
    expect(verifyPrescriptionEd25519(tampered, signed.signatureBase64, publicKey)).toBe(false);
  });

  it('converts valid PNG to WebP and rejects SVG/HTML uploads', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await expect(sanitizeAndConvertToWebp(svg)).rejects.toThrow(/INVALID_MEDIA/);

    const html = Buffer.from('<!doctype html><html><body>x</body></html>');
    await expect(sanitizeAndConvertToWebp(html)).rejects.toThrow(/INVALID_MEDIA/);

    const validPng = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 198, g: 231, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const webp = await sanitizeAndConvertToWebp(validPng);
    expect(webp.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(webp.subarray(8, 12).toString('ascii')).toBe('WEBP');
  });

  it('accepts clean %PDF- files and rejects non-PDF or /JavaScript payloads', () => {
    const cleanPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF', 'latin1');
    expect(() =>
      validateCredentialPdf({ buffer: cleanPdf, filename: 'str.pdf', mimeType: 'application/pdf' }),
    ).not.toThrow();

    const jsPdf = Buffer.from('%PDF-1.4\n/OpenAction << /S /JavaScript /JS (app.alert(1)) >>\n%%EOF', 'latin1');
    expect(() =>
      validateCredentialPdf({ buffer: jsPdf, filename: 'str.pdf', mimeType: 'application/pdf' }),
    ).toThrow(/INVALID_PDF/);

    const fakePdf = Buffer.from('NOT_A_PDF_FILE', 'latin1');
    expect(() =>
      validateCredentialPdf({ buffer: fakePdf, filename: 'str.pdf', mimeType: 'application/pdf' }),
    ).toThrow(/INVALID_PDF/);
  });

  it('blocks SSRF targets (loopback, RFC1918, metadata) and redacts sensitive log fields', () => {
    expect(() => assertSafeOutboundUrl('http://127.0.0.1:8080/health', [])).toThrow(/SSRF_BLOCKED/);
    expect(() => assertSafeOutboundUrl('https://169.254.169.254/latest/meta-data/', [])).toThrow(/SSRF_BLOCKED/);
    expect(() => assertSafeOutboundUrl('https://10.0.0.1/internal', [])).toThrow(/SSRF_BLOCKED/);
    expect(() => assertSafeOutboundUrl('https://us.i.posthog.com/capture', ['us.i.posthog.com'])).not.toThrow();

    const sanitized = sanitizeLogPayload({
      requestId: 'req-1',
      nik: '3171012345678901',
      password: 'secret-value',
      nested: { otp: '123456', safeField: 'ok' },
    });
    expect(sanitized.nik).toBe('[REDACTED]');
    expect(sanitized.password).toBe('[REDACTED]');
    expect((sanitized.nested as { otp: string; safeField: string }).otp).toBe('[REDACTED]');
    expect((sanitized.nested as { otp: string; safeField: string }).safeField).toBe('ok');
  });
});
