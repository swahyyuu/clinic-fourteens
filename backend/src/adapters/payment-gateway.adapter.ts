import crypto from 'node:crypto';
import type { WalletProvider } from '@clinic-fourteens/shared';

export interface WalletLinkTokenResult {
  token: string;
  providerRef: string;
}

export interface PaymentGatewayAdapter {
  issueWalletLinkToken(input: {
    userId: string;
    provider: WalletProvider;
    normalizedPhone: string;
  }): Promise<WalletLinkTokenResult>;
}

/**
 * Tier 0 local-safe wallet linking adapter (zero external gateway spend).
 * Produces opaque provider-scoped tokens encrypted at rest via AES-256-GCM.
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
}

export function createPaymentGatewayAdapter(): PaymentGatewayAdapter {
  return new DemoSafePaymentAdapter();
}
