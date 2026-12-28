import crypto from 'node:crypto';
import type { PaymentMethod, WalletProvider } from '@clinic-fourteens/shared';
import { getEnv } from '../config/env.js';

export const WEBHOOK_REPLAY_WINDOW_SECONDS = 5 * 60; // 5 minutes

export interface WalletLinkTokenResult {
  token: string;
  providerRef: string;
}

export interface PaymentInstruction {
  kind: 'LINKED_EWALLET' | 'QRIS' | 'BANK_VA' | 'CARD';
  method: PaymentMethod;
  amountIdr: string;
  orderRef: string;
  providerLabel: string;
  qrPayload?: string;
  qrMatrix?: number[][];
  vaNumber?: string;
  instructions: string;
}

export interface CardValidationResult {
  valid: boolean;
  last4?: string;
  reason?: string;
}

export interface PaymentGatewayAdapter {
  issueWalletLinkToken(input: {
    userId: string;
    provider: WalletProvider;
    normalizedPhone: string;
  }): Promise<WalletLinkTokenResult>;
  createPaymentInstruction(input: {
    paymentId: string;
    method: PaymentMethod;
    amountIdr: bigint;
    orderRef: string;
  }): Promise<PaymentInstruction>;
  deriveWebhookSecret(): string;
  signWebhook(rawBody: string, timestampHeader: string, secret?: string): string;
  verifyWebhookSignature(input: {
    rawBody: string;
    signatureHeader: string | undefined;
    timestampHeader: string | undefined;
    secret?: string;
    now?: Date;
  }): boolean;
}

const BANK_VA_PREFIX: Record<string, { label: string; prefix: string }> = {
  BCA_VA: { label: 'BCA Virtual Account', prefix: '88014' },
  MANDIRI_VA: { label: 'Mandiri Virtual Account', prefix: '88014' },
  BNI_VA: { label: 'BNI Virtual Account', prefix: '88014' },
  BRI_VA: { label: 'BRI Virtual Account', prefix: '88014' },
};

export function buildDeterministicQrMatrix(seedText: string): number[][] {
  const size = 21;
  const grid: number[][] = Array.from({ length: size }, () => Array<number>(size).fill(0));

  const drawFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r]![c0 + c] = isBorder || isCore ? 1 : 0;
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  const hash = crypto.createHash('sha256').update(seedText, 'utf8').digest();
  let bitIdx = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inTopLeft = r < 8 && c < 8;
      const inTopRight = r < 8 && c >= size - 8;
      const inBottomLeft = r >= size - 8 && c < 8;
      if (inTopLeft || inTopRight || inBottomLeft) continue;
      const byte = hash[Math.floor(bitIdx / 8) % hash.length]!;
      grid[r]![c] = (byte >> (bitIdx % 8)) & 1;
      bitIdx++;
    }
  }
  return grid;
}

function buildDeterministicVaNumber(prefix: string, seed: string): string {
  const digest = crypto.createHash('sha256').update(seed, 'utf8').digest();
  let digits = '';
  for (let i = 0; i < 11; i++) {
    digits += String(digest[i]! % 10);
  }
  return `${prefix}${digits}`;
}

/**
 * Validates card PAN (Luhn), MM/YY expiry, and 3-4 digit CVV in memory only.
 * PAN and CVV are never persisted, logged, or echoed back.
 */
export function validateCardInput(
  rawNumber: string,
  rawExpiry: string,
  rawCvv: string,
  now: Date = new Date(),
): CardValidationResult {
  const digits = rawNumber.replace(/[\s-]/g, '');
  if (!/^[0-9]{13,19}$/.test(digits)) {
    return { valid: false, reason: 'Enter a valid 13-19 digit card number.' };
  }

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]!);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  if (sum % 10 !== 0) {
    return { valid: false, reason: 'Card number failed validation check.' };
  }

  const expiryMatch = /^([0-9]{2})\/([0-9]{2})$/.exec(rawExpiry.trim());
  if (!expiryMatch) {
    return { valid: false, reason: 'Enter card expiry as MM/YY.' };
  }
  const month = Number(expiryMatch[1]);
  const year = 2000 + Number(expiryMatch[2]);
  if (month < 1 || month > 12) {
    return { valid: false, reason: 'Card expiry month must be between 01 and 12.' };
  }
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  if (year < currentYear || (year === currentYear && month < currentMonth)) {
    return { valid: false, reason: 'Card has expired.' };
  }

  if (!/^[0-9]{3,4}$/.test(rawCvv.trim())) {
    return { valid: false, reason: 'Enter a valid 3 or 4 digit security code.' };
  }

  return { valid: true, last4: digits.slice(-4) };
}

/**
 * Tier 0 local-safe payment adapter (zero external gateway spend).
 * Enforces constant-time HMAC-SHA256 webhook verification and <= 5 minute replay protection.
 */
export class DemoSafePaymentAdapter implements PaymentGatewayAdapter {
  async issueWalletLinkToken(input: {
    userId: string;
    provider: WalletProvider;
    normalizedPhone: string;
  }): Promise<WalletLinkTokenResult> {
    const code = input.provider.toLowerCase();
    const secret = crypto.randomBytes(24).toString('base64url');
    const ref = crypto.randomBytes(8).toString('hex').toUpperCase();
    return {
      token: `cfw_${code}_${secret}`,
      providerRef: `${input.provider}-${ref}`,
    };
  }

  async createPaymentInstruction(input: {
    paymentId: string;
    method: PaymentMethod;
    amountIdr: bigint;
    orderRef: string;
  }): Promise<PaymentInstruction> {
    const amountStr = input.amountIdr.toString();

    if (input.method === 'OVO' || input.method === 'GOPAY' || input.method === 'DANA') {
      return {
        kind: 'LINKED_EWALLET',
        method: input.method,
        amountIdr: amountStr,
        orderRef: input.orderRef,
        providerLabel: input.method === 'GOPAY' ? 'GoPay' : input.method,
        instructions: `Confirm payment using your linked ${input.method === 'GOPAY' ? 'GoPay' : input.method} e-wallet.`,
      };
    }

    if (input.method === 'QRIS') {
      const qrPayload = `00020101021226590014ID.CLINICFOURTEENS520480995303360540${amountStr}5802ID5915CLINICFOURTEENS6007JAKARTA62140110${input.orderRef}`;
      return {
        kind: 'QRIS',
        method: 'QRIS',
        amountIdr: amountStr,
        orderRef: input.orderRef,
        providerLabel: 'QRIS',
        qrPayload,
        qrMatrix: buildDeterministicQrMatrix(`${input.paymentId}:${qrPayload}`),
        instructions: 'Scan this QRIS code with your banking or e-wallet app, then confirm settlement.',
      };
    }

    if (input.method in BANK_VA_PREFIX) {
      const bank = BANK_VA_PREFIX[input.method]!;
      return {
        kind: 'BANK_VA',
        method: input.method,
        amountIdr: amountStr,
        orderRef: input.orderRef,
        providerLabel: bank.label,
        vaNumber: buildDeterministicVaNumber(bank.prefix, `${input.method}:${input.paymentId}:${input.orderRef}`),
        instructions: `Transfer the exact amount to this ${bank.label} number before the 24-hour hold expires.`,
      };
    }

    return {
      kind: 'CARD',
      method: 'CARD',
      amountIdr: amountStr,
      orderRef: input.orderRef,
      providerLabel: 'Credit / Debit Card',
      instructions: 'Enter your card details to complete payment. Card numbers and CVV are never stored.',
    };
  }

  deriveWebhookSecret(): string {
    const env = getEnv();
    return crypto
      .createHmac('sha256', Buffer.from(env.HMAC_PEPPER_KEY, 'base64'))
      .update('cf-payment-webhook-v1', 'utf8')
      .digest('base64');
  }

  signWebhook(rawBody: string, timestampHeader: string, secret?: string): string {
    const key = Buffer.from(secret ?? this.deriveWebhookSecret(), 'base64');
    return crypto
      .createHmac('sha256', key)
      .update(`${timestampHeader}.${rawBody}`, 'utf8')
      .digest('hex');
  }

  verifyWebhookSignature(input: {
    rawBody: string;
    signatureHeader: string | undefined;
    timestampHeader: string | undefined;
    secret?: string;
    now?: Date;
  }): boolean {
    const { rawBody, signatureHeader, timestampHeader } = input;
    if (!signatureHeader || !timestampHeader) return false;
    if (!/^[0-9]{10,13}$/.test(timestampHeader.trim())) return false;
    if (!/^[a-f0-9]{64}$/i.test(signatureHeader.trim())) return false;

    const tsNum = Number(timestampHeader.trim());
    const tsMs = timestampHeader.trim().length > 10 ? tsNum : tsNum * 1000;
    const nowMs = (input.now ?? new Date()).getTime();
    if (Math.abs(nowMs - tsMs) > WEBHOOK_REPLAY_WINDOW_SECONDS * 1000) {
      return false;
    }

    const expectedHex = this.signWebhook(rawBody, timestampHeader.trim(), input.secret);
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(signatureHeader.trim().toLowerCase(), 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
}

export function createPaymentGatewayAdapter(): PaymentGatewayAdapter {
  return new DemoSafePaymentAdapter();
}
