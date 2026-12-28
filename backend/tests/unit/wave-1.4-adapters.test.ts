import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DemoSafeCourierAdapter,
  fromDbFulfillmentMode,
  isGreaterJakartaPostalCode,
  toDbFulfillmentMode,
} from '../../src/adapters/courier-fulfillment.adapter.js';
import {
  DemoSafePaymentAdapter,
  validateCardInput,
} from '../../src/adapters/payment-gateway.adapter.js';
import { Ed25519PrescriptionSigner } from '../../src/adapters/prescription-signer.adapter.js';

describe('Wave 1.4 DIP adapters', () => {
  it('computes shipping rates across REGULAR_COURIER, INSTANT_SAMEDAY, and CLINIC_SELF_PICKUP with zero banned copy', async () => {
    const courier = new DemoSafeCourierAdapter();

    expect(isGreaterJakartaPostalCode('12190')).toBe(true);
    expect(isGreaterJakartaPostalCode('16411')).toBe(true);
    expect(isGreaterJakartaPostalCode('60241')).toBe(false);
    expect(toDbFulfillmentMode('REGULAR_COURIER')).toBe('REGULAR');
    expect(toDbFulfillmentMode('INSTANT_SAMEDAY')).toBe('SAME_DAY');
    expect(toDbFulfillmentMode('CLINIC_SELF_PICKUP')).toBe('CLINIC_SELF_PICKUP');
    expect(fromDbFulfillmentMode('REGULAR')).toBe('REGULAR_COURIER');
    expect(fromDbFulfillmentMode('INSTANT')).toBe('INSTANT_SAMEDAY');
    expect(fromDbFulfillmentMode('SAME_DAY')).toBe('INSTANT_SAMEDAY');
    expect(fromDbFulfillmentMode('CLINIC_SELF_PICKUP')).toBe('CLINIC_SELF_PICKUP');

    const jktRates = await courier.computeRates({ postalCode: '12190' });
    expect(jktRates.find((r) => r.code === 'CLINIC_SELF_PICKUP')?.feeIdr).toBe(0n);
    expect(jktRates.find((r) => r.code === 'INSTANT_SAMEDAY')?.available).toBe(true);
    expect(jktRates.find((r) => r.code === 'REGULAR_COURIER')?.available).toBe(true);
    expect(JSON.stringify(jktRates.map((r) => ({ ...r, feeIdr: r.feeIdr.toString() })))).not.toMatch(
      /sandbox|mock|fake/i,
    );

    const surabayaRates = await courier.computeRates({ postalCode: '60241' });
    expect(surabayaRates.find((r) => r.code === 'INSTANT_SAMEDAY')?.available).toBe(false);
    expect(surabayaRates.find((r) => r.code === 'REGULAR_COURIER')?.available).toBe(true);
    expect(surabayaRates.find((r) => r.code === 'CLINIC_SELF_PICKUP')?.feeIdr).toBe(0n);

    const tracking = courier.generateTrackingNumber('REGULAR_COURIER');
    expect(tracking).toMatch(/^CF-REG-[A-Z0-9]{8}$/);
  });

  it('signs and verifies canonical Ed25519 prescription snapshots and rejects tampering', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    const signer = new Ed25519PrescriptionSigner({
      publicKeyPemOrBase64: pubPem,
      privateKeyPemOrBase64: privPem,
    });

    const snapshot = {
      patientId: '11111111-1111-4111-8111-111111111111',
      doctorId: '22222222-2222-4222-8222-222222222222',
      items: [{ productId: '33333333-3333-4333-8333-333333333333', prescribedQty: 1 }],
    };

    const signed = signer.sign(snapshot);
    expect(signer.verify(snapshot, signed.signatureBase64)).toBe(true);
    expect(
      signer.verify(
        { ...snapshot, items: [{ productId: '33333333-3333-4333-8333-333333333333', prescribedQty: 2 }] },
        signed.signatureBase64,
      ),
    ).toBe(false);
    expect(signer.verify(snapshot, 'corrupted-signature')).toBe(false);
  });

  it('generates QRIS matrix, Bank VA numbers, validates Card without leaking PAN/CVV, and enforces HMAC webhook replay window', async () => {
    const adapter = new DemoSafePaymentAdapter();
    const qris = await adapter.createPaymentInstruction({
      paymentId: 'aaaa1111-1111-4111-8111-111111111111',
      method: 'QRIS',
      amountIdr: 75000n,
      orderRef: 'ORD-TEST01',
    });
    expect(qris.kind).toBe('QRIS');
    expect(qris.qrMatrix?.length).toBe(21);
    expect(qris.qrPayload).toContain('ORD-TEST01');
    expect(JSON.stringify(qris)).not.toMatch(/sandbox|mock|fake/i);

    const va = await adapter.createPaymentInstruction({
      paymentId: 'bbbb2222-2222-4222-8222-222222222222',
      method: 'BCA_VA',
      amountIdr: 75000n,
      orderRef: 'ORD-TEST02',
    });
    expect(va.kind).toBe('BANK_VA');
    expect(va.vaNumber).toMatch(/^88014[0-9]{9,13}$/);

    // Card validation checks basic Luhn + expiry + CVV
    expect(validateCardInput('4111111111111111', '12/29', '123').valid).toBe(true);
    expect(validateCardInput('4111111111111112', '12/29', '123').valid).toBe(false);
    expect(validateCardInput('4111111111111111', '01/20', '123').valid).toBe(false);
    expect(validateCardInput('4111111111111111', '12/29', '12').valid).toBe(false);

    // Webhook HMAC verification with <= 5 min replay window
    const secret = crypto.randomBytes(32).toString('base64');
    const rawBody = JSON.stringify({ eventId: 'evt_001', paymentId: 'aaaa1111-1111-4111-8111-111111111111', status: 'PAID' });
    const now = new Date('2026-12-29T00:00:00.000Z');
    const validTs = String(Math.floor(now.getTime() / 1000) - 60);
    const sig = adapter.signWebhook(rawBody, validTs, secret);

    expect(
      adapter.verifyWebhookSignature({
        rawBody,
        signatureHeader: sig,
        timestampHeader: validTs,
        secret,
        now,
      }),
    ).toBe(true);

    // Invalid signature rejected
    expect(
      adapter.verifyWebhookSignature({
        rawBody,
        signatureHeader: '0'.repeat(64),
        timestampHeader: validTs,
        secret,
        now,
      }),
    ).toBe(false);

    // Stale > 5 minutes rejected
    const staleTs = String(Math.floor(now.getTime() / 1000) - 301);
    const staleSig = adapter.signWebhook(rawBody, staleTs, secret);
    expect(
      adapter.verifyWebhookSignature({
        rawBody,
        signatureHeader: staleSig,
        timestampHeader: staleTs,
        secret,
        now,
      }),
    ).toBe(false);
  });
});
