import sharp from 'sharp';
import { MAX_MEDIA_BYTES } from '@clinic-fourteens/shared';

export type AllowedImageFormat = 'jpeg' | 'png' | 'webp';

function detectImageMagicBytes(buf: Buffer): AllowedImageFormat | null {
  if (buf.length < 12) return null;

  // Reject SVG / HTML / XML polyglots immediately
  const headText = buf.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.includes('<script')
  ) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

/**
 * Validates magic bytes (JPEG/PNG/WebP only), strips EXIF/GPS metadata,
 * enforces <= 5 MB, and re-encodes to WebP via sharp.
 */
export async function sanitizeAndConvertToWebp(input: Buffer): Promise<Buffer> {
  if (input.length === 0 || input.length > MAX_MEDIA_BYTES) {
    throw new Error('Image must be non-empty and at most 5 MB');
  }

  const format = detectImageMagicBytes(input);
  if (!format) {
    throw new Error('INVALID_MEDIA: Only valid JPEG, PNG, or WebP images are permitted');
  }

  const output = await sharp(input, { failOn: 'error' })
    .rotate() // honors orientation before stripping metadata
    .webp({ quality: 82 })
    .toBuffer();

  if (output.length > MAX_MEDIA_BYTES) {
    throw new Error('Converted WebP exceeds 5 MB limit');
  }
  return output;
}

const FORBIDDEN_PDF_TOKENS = [
  /\/JavaScript\b/i,
  /\/JS\b/i,
  /\/Launch\b/i,
  /\/OpenAction\b/i,
  /\/EmbeddedFile\b/i,
  /\/AA\b/i,
];

export interface PdfValidationInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

/**
 * Validates doctor STR/SIP credential uploads:
 * .pdf extension + application/pdf MIME + <= 5 MB + %PDF- magic bytes
 * + rejects active scripts (/JavaScript, /Launch, /OpenAction, /EmbeddedFile).
 */
export function validateCredentialPdf(input: PdfValidationInput): void {
  const { buffer, filename, mimeType } = input;

  if (!filename.toLowerCase().endsWith('.pdf')) {
    throw new Error('INVALID_PDF: File extension must be .pdf');
  }
  if (mimeType.toLowerCase() !== 'application/pdf') {
    throw new Error('INVALID_PDF: MIME type must be application/pdf');
  }
  if (buffer.length === 0 || buffer.length > MAX_MEDIA_BYTES) {
    throw new Error('INVALID_PDF: File must be non-empty and at most 5 MB');
  }
  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('INVALID_PDF: Missing %PDF- magic header');
  }

  const rawLatin1 = buffer.toString('latin1');
  for (const pattern of FORBIDDEN_PDF_TOKENS) {
    if (pattern.test(rawLatin1)) {
      throw new Error(`INVALID_PDF: Forbidden active PDF token detected (${pattern.source})`);
    }
  }
}
