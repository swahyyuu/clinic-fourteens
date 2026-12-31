import sharp from 'sharp';
import { MAX_MEDIA_BYTES, MAX_REVIEW_VIDEO_BYTES } from '@clinic-fourteens/shared';

export type AllowedImageFormat = 'jpeg' | 'png' | 'webp';
export type AllowedVideoFormat = 'mp4' | 'webm' | 'mov';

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

export interface WebpConvertOptions {
  maxInputBytes?: number;
  maxWidth?: number;
  quality?: number;
}

/**
 * Validates magic bytes (JPEG/PNG/WebP only), strips EXIF/GPS metadata,
 * enforces <= 5 MB output (and input by default), and re-encodes to WebP via sharp.
 */
export async function sanitizeAndConvertToWebp(
  input: Buffer,
  options: WebpConvertOptions = {},
): Promise<Buffer> {
  const maxInputBytes = options.maxInputBytes ?? MAX_MEDIA_BYTES;
  if (input.length === 0 || input.length > maxInputBytes) {
    throw new Error(`Image must be non-empty and at most ${Math.round(maxInputBytes / (1024 * 1024))} MB`);
  }

  const format = detectImageMagicBytes(input);
  if (!format) {
    throw new Error('INVALID_MEDIA: Only valid JPEG, PNG, or WebP images are permitted');
  }

  let pipeline = sharp(input, { failOn: 'error' }).rotate(); // honors orientation before stripping metadata
  if (options.maxWidth) {
    pipeline = pipeline.resize({ width: options.maxWidth, withoutEnlargement: true });
  }
  const output = await pipeline.webp({ quality: options.quality ?? 82 }).toBuffer();

  if (output.length > MAX_MEDIA_BYTES) {
    throw new Error('Converted WebP exceeds 5 MB limit');
  }
  return output;
}

const NEAR_WHITE_THRESHOLD = 242;

function isNearWhitePixel(data: Buffer, idx: number): boolean {
  const r = data[idx] ?? 0;
  const g = data[idx + 1] ?? 0;
  const b = data[idx + 2] ?? 0;
  const a = data[idx + 3] ?? 0;
  return a >= 200 && r >= NEAR_WHITE_THRESHOLD && g >= NEAR_WHITE_THRESHOLD && b >= NEAR_WHITE_THRESHOLD;
}

/**
 * Converts a clinic/brand/courier logo raster image into an alpha-transparent,
 * edge-trimmed, EXIF-free WebP object.
 * - If outer corners are already transparent, preserves existing alpha.
 * - If outer corners are opaque near-white (RGB >= 242), applies an outer-border
 *   BFS floodfill so interior white emblem/text pixels remain untouched.
 */
export async function convertLogoToTransparentWebp(
  input: Buffer,
  options: WebpConvertOptions = {},
): Promise<Buffer> {
  const maxInputBytes = options.maxInputBytes ?? MAX_MEDIA_BYTES;
  if (input.length === 0 || input.length > maxInputBytes) {
    throw new Error(`Image must be non-empty and at most ${Math.round(maxInputBytes / (1024 * 1024))} MB`);
  }

  const format = detectImageMagicBytes(input);
  if (!format) {
    throw new Error('INVALID_MEDIA: Only valid JPEG, PNG, or WebP images are permitted');
  }

  let pipeline = sharp(input, { failOn: 'error' }).rotate();
  if (options.maxWidth) {
    pipeline = pipeline.resize({ width: options.maxWidth, withoutEnlargement: true });
  }
  const { data, info } = await pipeline
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const channels = info.channels; // 4 (RGBA)

  const cornerCoords: Array<[number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  const cornerPixels = cornerCoords.map(([cx, cy]) => (cy * width + cx) * channels);
  const hasTransparentCorners = cornerPixels.every((idx) => (data[idx + 3] ?? 255) < 25);
  const opaqueCornerPixels = cornerPixels.filter((idx) => (data[idx + 3] ?? 255) >= 200);
  const shouldStripWhiteBg =
    !hasTransparentCorners &&
    opaqueCornerPixels.length > 0 &&
    opaqueCornerPixels.every((idx) => isNearWhitePixel(data, idx));

  if (shouldStripWhiteBg && width > 0 && height > 0) {
    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    let head = 0;
    let tail = 0;

    const tryEnqueue = (x: number, y: number) => {
      const pos = y * width + x;
      if (visited[pos]) return;
      const idx = pos * channels;
      const a = data[idx + 3] ?? 255;
      if (a < 25 || isNearWhitePixel(data, idx)) {
        visited[pos] = 1;
        queue[tail] = pos;
        tail += 1;
      }
    };

    for (let x = 0; x < width; x += 1) {
      tryEnqueue(x, 0);
      tryEnqueue(x, height - 1);
    }
    for (let y = 1; y < height - 1; y += 1) {
      tryEnqueue(0, y);
      tryEnqueue(width - 1, y);
    }

    while (head < tail) {
      const pos = queue[head]!;
      head += 1;
      const x = pos % width;
      const y = (pos - x) / width;
      data[pos * channels + 3] = 0;

      if (x > 0) tryEnqueue(x - 1, y);
      if (x < width - 1) tryEnqueue(x + 1, y);
      if (y > 0) tryEnqueue(x, y - 1);
      if (y < height - 1) tryEnqueue(x, y + 1);
    }

    // Soften 1px anti-aliased neutral near-white fringe adjacent to stripped border pixels
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const pos = y * width + x;
        if (visited[pos]) continue;
        const touchesRemoved =
          (x > 0 && visited[pos - 1] === 1) ||
          (x < width - 1 && visited[pos + 1] === 1) ||
          (y > 0 && visited[pos - width] === 1) ||
          (y < height - 1 && visited[pos + width] === 1);
        if (!touchesRemoved) continue;
        const idx = pos * channels;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;
        const a = data[idx + 3] ?? 255;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        if (a > 0 && minC >= 225 && maxC - minC <= 18) {
          const factor = Math.max(0, Math.min(1, (245 - minC) / 25));
          data[idx + 3] = Math.round(a * factor);
        }
      }
    }
  }

  let outPipeline = sharp(data, { raw: { width, height, channels } });
  try {
    const trimmed = await outPipeline
      .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 10 })
      .webp({ alphaQuality: 95, quality: options.quality ?? 92 })
      .toBuffer();
    if (trimmed.length > 0 && trimmed.length <= MAX_MEDIA_BYTES) {
      return trimmed;
    }
  } catch {
    // Fallback without trim when image is uniform or empty after trim
    outPipeline = sharp(data, { raw: { width, height, channels } });
  }

  const output = await outPipeline
    .webp({ alphaQuality: 95, quality: options.quality ?? 92 })
    .toBuffer();

  if (output.length > MAX_MEDIA_BYTES) {
    throw new Error('Converted logo WebP exceeds 5 MB limit');
  }
  return output;
}

const MAX_STATIC_SVG_BYTES = 512 * 1024;

/**
 * Sanitizes trusted static clinic/brand logo SVGs ONLY.
 * Never call this on untrusted user uploads. Strips active elements,
 * event handlers, javascript:/data: URIs, and external href references.
 */
export function sanitizeStaticLogoSvg(input: Buffer | string): string {
  const raw = (typeof input === 'string' ? input : input.toString('utf8')).trim();
  if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_STATIC_SVG_BYTES) {
    throw new Error('INVALID_SVG: Static SVG must be non-empty and at most 512 KB');
  }

  // Drop XML declaration and comments before root verification
  let svg = raw
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  if (!/^<svg\b/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) {
    throw new Error('INVALID_SVG: Root element must be <svg>');
  }

  // Strip dangerous paired and self-closing elements
  const forbiddenTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'link', 'meta', 'style'];
  for (const tag of forbiddenTags) {
    svg = svg.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), '');
    svg = svg.replace(new RegExp(`<${tag}\\b[^>]*\\/>`, 'gi'), '');
  }

  // Strip inline event handler attributes (on*)
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip dangerous/external href, xlink:href, and src attributes
  svg = svg.replace(
    /\s+(?:xlink:href|href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match, dq: string | undefined, sq: string | undefined, uq: string | undefined) => {
      const value = (dq ?? sq ?? uq ?? '').trim().toLowerCase();
      if (value.startsWith('#')) return match;
      return '';
    },
  );

  // Guard style attributes against javascript:/expression()/url(http...)
  svg = svg.replace(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (match, dq: string | undefined, sq: string | undefined) => {
    const val = (dq ?? sq ?? '').toLowerCase();
    if (
      val.includes('javascript:') ||
      val.includes('vbscript:') ||
      val.includes('expression(') ||
      /url\s*\(\s*['"]?(?:https?:|\/\/|data:)/i.test(val)
    ) {
      return '';
    }
    return match;
  });

  if (!/\bxmlns\s*=/i.test(svg)) {
    svg = svg.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  return svg.trim();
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

const ISO_MP4_BRANDS = new Set<string>([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'avc1',
  'mp41',
  'mp42',
  'M4V ',
  'M4A ',
  'MSNV',
  'dash',
  'cmfc',
  '3gp4',
  '3gp5',
  '3gp6',
  'f4v ',
]);

const ALLOWED_VIDEO_MIME: Record<AllowedVideoFormat, readonly string[]> = {
  mp4: ['video/mp4', 'application/octet-stream'],
  mov: ['video/quicktime', 'video/mp4', 'application/octet-stream'],
  webm: ['video/webm', 'application/octet-stream'],
};

const CANONICAL_VIDEO_MIME: Record<AllowedVideoFormat, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

export function detectVideoMagicBytes(buf: Buffer): AllowedVideoFormat | null {
  if (buf.length < 16) return null;

  // Reject HTML/SVG/XML/executable/PDF/ZIP polyglots immediately
  const headText = buf.subarray(0, 128).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.includes('<script') ||
    (buf[0] === 0x4d && buf[1] === 0x5a) || // PE MZ
    (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) || // ELF
    (buf[0] === 0x50 && buf[1] === 0x4b) || // ZIP
    buf.subarray(0, 5).toString('ascii') === '%PDF-'
  ) {
    return null;
  }

  // WebM: EBML header (1A 45 DF A3) with 'webm' DocType in initial header window
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const ebmlWindow = buf.subarray(4, Math.min(buf.length, 64)).toString('ascii').toLowerCase();
    return ebmlWindow.includes('webm') ? 'webm' : null;
  }

  // ISO BMFF (MP4 / MOV): box size (bytes 0..3) + 'ftyp' (bytes 4..7) + major brand (bytes 8..11)
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const boxSize = buf.readUInt32BE(0);
    if (boxSize !== 0 && boxSize !== 1 && boxSize < 16) return null;
    const majorBrand = buf.subarray(8, 12).toString('ascii');
    if (majorBrand === 'qt  ') return 'mov';
    if (ISO_MP4_BRANDS.has(majorBrand)) return 'mp4';
    // Check compatible brands if major brand is uncommon ISO BMFF variant
    const compatEnd = boxSize >= 16 ? Math.min(buf.length, boxSize) : Math.min(buf.length, 64);
    for (let offset = 16; offset + 4 <= compatEnd; offset += 4) {
      const brand = buf.subarray(offset, offset + 4).toString('ascii');
      if (brand === 'qt  ') return 'mov';
      if (ISO_MP4_BRANDS.has(brand)) return 'mp4';
    }
  }

  return null;
}

export interface VideoValidationInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

export interface ValidatedVideoMeta {
  format: AllowedVideoFormat;
  ext: AllowedVideoFormat;
  mimeType: string;
  sizeBytes: number;
}

export function validateReviewVideo(input: VideoValidationInput): ValidatedVideoMeta {
  const { buffer, filename, mimeType } = input;
  if (buffer.length === 0 || buffer.length > MAX_REVIEW_VIDEO_BYTES) {
    throw new Error('INVALID_MEDIA: Video must be non-empty and at most 15 MB');
  }

  const lowerName = filename.toLowerCase();
  let expectedExt: AllowedVideoFormat | null = null;
  if (lowerName.endsWith('.mp4')) expectedExt = 'mp4';
  else if (lowerName.endsWith('.mov')) expectedExt = 'mov';
  else if (lowerName.endsWith('.webm')) expectedExt = 'webm';

  if (!expectedExt) {
    throw new Error('INVALID_MEDIA: Video must be .mp4, .webm, or .mov');
  }

  const detected = detectVideoMagicBytes(buffer);
  if (!detected) {
    throw new Error('INVALID_MEDIA: Only valid MP4, WebM, or MOV video containers are permitted');
  }

  const sameFamily =
    (expectedExt === 'webm' && detected === 'webm') ||
    ((expectedExt === 'mp4' || expectedExt === 'mov') && (detected === 'mp4' || detected === 'mov'));
  if (!sameFamily) {
    throw new Error('INVALID_MEDIA: Video container does not match its file extension');
  }

  const cleanMime = mimeType.toLowerCase().split(';')[0]?.trim() ?? '';
  if (cleanMime && !ALLOWED_VIDEO_MIME[expectedExt].includes(cleanMime)) {
    throw new Error('INVALID_MEDIA: Unsupported video MIME type');
  }

  return {
    format: detected,
    ext: expectedExt,
    mimeType: CANONICAL_VIDEO_MIME[expectedExt],
    sizeBytes: buffer.length,
  };
}

export function inferReviewMediaContentType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return 'image/webp';
}

export interface HttpByteRange {
  start: number;
  end: number;
}

/**
 * Parses single-range HTTP `Range: bytes=...` headers for safe video scrubbing.
 * Returns null when absent/ignored, or 'unsatisfiable' for out-of-bounds ranges (416).
 */
export function parseHttpRangeHeader(
  rawHeader: string | undefined,
  totalLength: number,
): HttpByteRange | 'unsatisfiable' | null {
  if (!rawHeader || totalLength <= 0) return null;
  const trimmed = rawHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) return null;
  const spec = trimmed.slice(6).trim();
  // Multiple ranges not needed for HTML5 video scrubbing
  if (!spec || spec.includes(',')) return null;

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return 'unsatisfiable';
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (!startRaw && !endRaw) return 'unsatisfiable';

  if (!startRaw) {
    const suffixLength = Number.parseInt(endRaw, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return 'unsatisfiable';
    const start = Math.max(0, totalLength - suffixLength);
    return { start, end: totalLength - 1 };
  }

  const start = Number.parseInt(startRaw, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalLength) return 'unsatisfiable';

  if (!endRaw) {
    return { start, end: totalLength - 1 };
  }

  const requestedEnd = Number.parseInt(endRaw, 10);
  if (!Number.isFinite(requestedEnd) || requestedEnd < start) return 'unsatisfiable';
  return { start, end: Math.min(requestedEnd, totalLength - 1) };
}
