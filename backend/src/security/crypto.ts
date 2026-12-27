import crypto from 'node:crypto';

export interface AeadEnvelope {
  ciphertext: string;
  keyVersion: string;
}

function decodeKey32(base64Key: string, label: string): Buffer {
  const buf = Buffer.from(base64Key, 'base64');
  if (buf.length !== 32) {
    throw new Error(`${label} must decode to exactly 32 bytes`);
  }
  return buf;
}

/**
 * AES-256-GCM AEAD encryption with per-record 96-bit random IV, AAD, and key_version.
 * Format: <keyVersion>.<ivB64>.<authTagB64>.<ciphertextB64>
 */
export function encryptAead(
  plaintext: string,
  masterKeyBase64: string,
  aad: string,
  keyVersion = 'v1',
): AeadEnvelope {
  const key = decodeKey32(masterKeyBase64, 'AEAD master key');
  const iv = crypto.randomBytes(12); // 96-bit random IV
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    keyVersion,
    ciphertext: `${keyVersion}.${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`,
  };
}

export function decryptAead(
  envelopeCiphertext: string,
  masterKeyBase64: string,
  aad: string,
): string {
  const parts = envelopeCiphertext.split('.');
  if (parts.length !== 4) {
    throw new Error('Malformed AEAD ciphertext envelope');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Incomplete AEAD ciphertext envelope');
  }

  const key = decodeKey32(masterKeyBase64, 'AEAD master key');
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const data = Buffer.from(dataB64, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/**
 * Keyed HMAC-SHA256 helper for OTP digests, KTP NIK binding hash, and pickup slip QR tags.
 */
export function computeHmacSha256(value: string, pepperKeyBase64: string): string {
  const key = Buffer.from(pepperKeyBase64, 'base64');
  if (key.length < 16) {
    throw new Error('HMAC pepper key is too short');
  }
  return crypto.createHmac('sha256', key).update(value, 'utf8').digest('hex');
}

export function verifyHmacSha256(value: string, expectedHex: string, pepperKeyBase64: string): boolean {
  const actual = computeHmacSha256(value, pepperKeyBase64);
  const a = Buffer.from(actual, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Deterministic canonical JSON serializer (sorted object keys recursively) for Ed25519 signing.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(record[k])}`).join(',')}}`;
}

export interface SignedPrescriptionPayload {
  keyId: string;
  signatureBase64: string;
  canonicalJson: string;
}

export function signPrescriptionEd25519(
  payload: Record<string, unknown>,
  privateKeyPemOrBase64: string,
  keyId = 'rx-v1',
): SignedPrescriptionPayload {
  const pem = privateKeyPemOrBase64.includes('BEGIN PRIVATE KEY')
    ? privateKeyPemOrBase64
    : Buffer.from(privateKeyPemOrBase64, 'base64').toString('utf8');
  const canonicalJson = canonicalJsonStringify(payload);
  const privateKey = crypto.createPrivateKey(pem);
  const signature = crypto.sign(null, Buffer.from(canonicalJson, 'utf8'), privateKey);

  return {
    keyId,
    signatureBase64: signature.toString('base64'),
    canonicalJson,
  };
}

export function verifyPrescriptionEd25519(
  payload: Record<string, unknown>,
  signatureBase64: string,
  publicKeyPemOrBase64: string,
): boolean {
  try {
    const pem = publicKeyPemOrBase64.includes('BEGIN PUBLIC KEY')
      ? publicKeyPemOrBase64
      : Buffer.from(publicKeyPemOrBase64, 'base64').toString('utf8');
    const canonicalJson = canonicalJsonStringify(payload);
    const publicKey = crypto.createPublicKey(pem);
    const signature = Buffer.from(signatureBase64, 'base64');
    return crypto.verify(null, Buffer.from(canonicalJson, 'utf8'), publicKey, signature);
  } catch {
    return false;
  }
}
