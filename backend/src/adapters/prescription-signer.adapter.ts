import { getEnv } from '../config/env.js';
import {
  signPrescriptionEd25519,
  verifyPrescriptionEd25519,
  type SignedPrescriptionPayload,
} from '../security/crypto.js';

export interface PrescriptionSignerAdapter {
  sign(payload: Record<string, unknown>, keyId?: string): SignedPrescriptionPayload;
  verify(payload: Record<string, unknown>, signatureBase64: string): boolean;
}

export class Ed25519PrescriptionSigner implements PrescriptionSignerAdapter {
  private readonly publicKeyPemOrBase64: string;
  private readonly privateKeyPemOrBase64?: string;

  constructor(config: { publicKeyPemOrBase64: string; privateKeyPemOrBase64?: string }) {
    this.publicKeyPemOrBase64 = config.publicKeyPemOrBase64;
    this.privateKeyPemOrBase64 = config.privateKeyPemOrBase64;
  }

  sign(payload: Record<string, unknown>, keyId = 'rx-v1'): SignedPrescriptionPayload {
    if (!this.privateKeyPemOrBase64) {
      throw new Error('RX_SIGNING_PRIVATE_KEY_V1 is required to sign E-Prescriptions');
    }
    return signPrescriptionEd25519(payload, this.privateKeyPemOrBase64, keyId);
  }

  verify(payload: Record<string, unknown>, signatureBase64: string): boolean {
    return verifyPrescriptionEd25519(payload, signatureBase64, this.publicKeyPemOrBase64);
  }
}

export function createPrescriptionSignerAdapter(): PrescriptionSignerAdapter {
  const env = getEnv();
  return new Ed25519PrescriptionSigner({
    publicKeyPemOrBase64: env.RX_SIGNING_PUBLIC_KEY_V1,
    privateKeyPemOrBase64: env.RX_SIGNING_PRIVATE_KEY_V1,
  });
}
