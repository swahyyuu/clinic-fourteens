const SENSITIVE_KEY_PATTERN =
  /password|pin|nik|ktp|token|secret|authorization|cookie|signature|otp|chat_?text|body_ciphertext|face_?payload/i;

export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  '*.password',
  '*.passwordHash',
  '*.pin',
  '*.pinHash',
  '*.nik',
  '*.nikCiphertext',
  '*.nikHmac',
  '*.token',
  '*.tokenCiphertext',
  '*.otp',
  '*.bodyCiphertext',
  '*.facePayloadCiphertext',
  '*.messageBody',
];

export function sanitizeLogPayload<T extends Record<string, unknown>>(payload: T): T {
  const clone: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clone[key] = '[REDACTED]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      clone[key] = sanitizeLogPayload(value as Record<string, unknown>);
    } else {
      clone[key] = value;
    }
  }
  return clone as T;
}
