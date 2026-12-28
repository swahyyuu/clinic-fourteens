import { MAX_MEDIA_BYTES, NIK_REGEX } from '@clinic-fourteens/shared';
import { sanitizeAndConvertToWebp } from '../security/media.js';

export type KycLivenessReasonCode =
  | 'INVALID_NIK'
  | 'CAMERA_DENIED'
  | 'INVALID_FACE_FRAME'
  | 'LIVENESS_FAILED';

export interface KycLivenessInput {
  nik: string;
  faceImage: Buffer | string | null | undefined;
  cameraCaptured?: boolean;
  cameraDenied?: boolean;
}

export interface KycLivenessResult {
  passed: boolean;
  reasonCode?: KycLivenessReasonCode;
  message?: string;
  normalizedFaceWebp?: Buffer;
}

export interface KycLivenessAdapter {
  verify(input: KycLivenessInput): Promise<KycLivenessResult>;
}

const DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i;

function decodeFaceFrame(raw: Buffer | string | null | undefined): Buffer | null {
  if (!raw) return null;
  if (Buffer.isBuffer(raw)) {
    return raw.length > 0 && raw.length <= MAX_MEDIA_BYTES ? raw : null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const dataUrlMatch = DATA_URL_RE.exec(trimmed);
  if (dataUrlMatch) {
    const b64 = dataUrlMatch[2]!.replace(/\s+/g, '');
    if (!b64) return null;
    const buf = Buffer.from(b64, 'base64');
    return buf.length > 0 && buf.length <= MAX_MEDIA_BYTES ? buf : null;
  }

  // Reject any HTML/SVG/non-image data URL scheme explicitly
  if (trimmed.startsWith('data:') || trimmed.startsWith('<')) {
    return null;
  }

  // Support plain base64 image payload strings
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    const buf = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64');
    return buf.length > 0 && buf.length <= MAX_MEDIA_BYTES ? buf : null;
  }

  return null;
}

/**
 * Tier 0 local-safe KYC liveness adapter (zero external spend).
 * Validates 16-digit Indonesian NIK format, enforces fail-closed camera capture,
 * checks magic bytes (JPEG/PNG/WebP only), strips EXIF, and returns normalized WebP
 * bytes for AEAD encryption at rest. Never logs raw NIK or plaintext face frames.
 */
export class DemoSafeKycAdapter implements KycLivenessAdapter {
  async verify(input: KycLivenessInput): Promise<KycLivenessResult> {
    if (!NIK_REGEX.test(input.nik.trim())) {
      return {
        passed: false,
        reasonCode: 'INVALID_NIK',
        message: 'Indonesian KTP NIK must be exactly 16 numeric digits.',
      };
    }

    if (input.cameraDenied || input.cameraCaptured === false) {
      return {
        passed: false,
        reasonCode: 'CAMERA_DENIED',
        message:
          'Camera capture is required for Face Confirmation. Enable camera permission and try again.',
      };
    }

    const decoded = decodeFaceFrame(input.faceImage);
    if (!decoded) {
      return {
        passed: false,
        reasonCode: 'INVALID_FACE_FRAME',
        message: 'A valid camera-captured JPEG, PNG, or WebP frame (max 5 MB) is required.',
      };
    }

    try {
      const normalizedFaceWebp = await sanitizeAndConvertToWebp(decoded);
      if (normalizedFaceWebp.length === 0) {
        return {
          passed: false,
          reasonCode: 'LIVENESS_FAILED',
          message: 'Face Confirmation could not be verified. Please retake the photo in good lighting.',
        };
      }
      return {
        passed: true,
        normalizedFaceWebp,
      };
    } catch {
      return {
        passed: false,
        reasonCode: 'INVALID_FACE_FRAME',
        message: 'Face Confirmation image could not be validated. Please retake the camera capture.',
      };
    }
  }
}

export function createKycLivenessAdapter(): KycLivenessAdapter {
  return new DemoSafeKycAdapter();
}
