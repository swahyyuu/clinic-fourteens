import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  convertLogoToTransparentWebp,
  sanitizeAndConvertToWebp,
  sanitizeStaticLogoSvg,
} from '../../src/security/media.js';
import {
  discoverAssetDirectory,
  runStorageSeed,
} from '../../src/db/storage-seed.js';
import {
  isPublicObjectKey,
  S3MediaStorage,
} from '../../src/adapters/media-storage.adapter.js';

describe('Media pipeline, SVG sanitization, and storage:seed idempotency', () => {
  it('validates raster magic bytes, strips EXIF metadata, and converts PNG/JPEG to WebP', async () => {
    const withExifJpeg = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 198, g: 231, b: 255 } },
    })
      .withMetadata({ exif: { IFD0: { Artist: 'SensitiveGPSAuthor' } } })
      .jpeg()
      .toBuffer();

    const converted = await sanitizeAndConvertToWebp(withExifJpeg);
    expect(converted.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(converted.subarray(8, 12).toString('ascii')).toBe('WEBP');
    const meta = await sharp(converted).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();

    // Rejects spoofed HTML/SVG bytes disguised as .png
    await expect(
      sanitizeAndConvertToWebp(Buffer.from('<html><script>alert(1)</script></html>', 'utf8')),
    ).rejects.toThrow(/INVALID_MEDIA/);
    await expect(
      sanitizeAndConvertToWebp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')),
    ).rejects.toThrow(/INVALID_MEDIA/);
  });

  it('sanitizes static brand/clinic SVGs and strips scripts, foreignObject, events, and external hrefs', () => {
    const dirtySvg = `<?xml version="1.0"?>
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 40" onload="alert(1)">
        <script>alert('xss')</script>
        <foreignObject width="10" height="10"><div onclick="evil()">bad</div></foreignObject>
        <rect x="0" y="0" width="100" height="40" fill="#0F2942" onmouseover="steal()" />
        <a href="https://evil.example/phish"><circle cx="20" cy="20" r="10" fill="#C6E7FF"/></a>
        <image xlink:href="http://evil.example/track.png" href="javascript:alert(2)" width="5" height="5" />
      </svg>`;

    const clean = sanitizeStaticLogoSvg(dirtySvg);
    expect(clean).toContain('<svg');
    expect(clean).toContain('viewBox="0 0 100 40"');
    expect(clean).toContain('<rect');
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/foreignObject/i);
    expect(clean).not.toMatch(/\bonload\s*=/i);
    expect(clean).not.toMatch(/\bonmouseover\s*=/i);
    expect(clean).not.toMatch(/\bonclick\s*=/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/https:\/\/evil\.example/i);
    expect(clean).not.toMatch(/http:\/\/evil\.example/i);
  });

  it('rejects non-SVG payloads in static SVG sanitizer', () => {
    expect(() => sanitizeStaticLogoSvg('<html><body>not svg</body></html>')).toThrow(/INVALID_SVG/);
    expect(() => sanitizeStaticLogoSvg('')).toThrow(/INVALID_SVG/);
  });

  it('routes public storefront keys and private sensitive keys to distinct buckets', () => {
    expect(isPublicObjectKey('clinic-logo/c14-logo.webp')).toBe(true);
    expect(isPublicObjectKey('brand-logo/gosend.webp')).toBe(true);
    expect(isPublicObjectKey('landing-page/landing-image-1.webp')).toBe(true);
    expect(isPublicObjectKey('login-register/fourteens-1.webp')).toBe(true);
    expect(isPublicObjectKey('medicine-image/paracetamol-500mg.webp')).toBe(true);
    expect(isPublicObjectKey('products/00000000-0000-4000-8000-000000000001.webp')).toBe(true);

    expect(isPublicObjectKey('credentials/doc-str.pdf')).toBe(false);
    expect(isPublicObjectKey('symptoms/00000000-0000-4000-8000-000000000001.webp')).toBe(false);
    expect(isPublicObjectKey('signatures/00000000-0000-4000-8000-000000000001.webp')).toBe(false);
    expect(isPublicObjectKey('avatars/00000000-0000-4000-8000-000000000001.webp')).toBe(false);

    const storage = new S3MediaStorage({
      endpoint: 'http://127.0.0.1:9000',
      region: 'us-east-1',
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
      publicBucket: 'cf-public-media',
      privateBucket: 'cf-private-media',
    });
    expect(storage.resolveBucketForKey('medicine-image/paracetamol-500mg.webp')).toBe('cf-public-media');
    expect(storage.resolveBucketForKey('credentials/abc.pdf')).toBe('cf-private-media');
  });

  it('produces identical deterministic object keys and hashes across repeated dry runs', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-storage-seed-test-'));
    try {
      const folders = ['clinic-logo', 'brand-logo', 'landing-page', 'login-register', 'medicine-image'];
      for (const folder of folders) {
        await fs.mkdir(path.join(tmpRoot, folder), { recursive: true });
      }
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 15, g: 41, b: 66, alpha: 1 } },
      })
        .png()
        .toBuffer();

      await fs.writeFile(
        path.join(tmpRoot, 'clinic-logo', 'C14 Logo.svg'),
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script>bad()</script><circle cx="12" cy="12" r="10"/></svg>',
      );
      await fs.writeFile(path.join(tmpRoot, 'brand-logo', 'gosend.png'), pngBytes);
      await fs.writeFile(path.join(tmpRoot, 'brand-logo', 'grab express.png'), pngBytes);
      await fs.writeFile(path.join(tmpRoot, 'landing-page', 'hero 1.png'), pngBytes);
      await fs.writeFile(path.join(tmpRoot, 'login-register', 'auth 1.png'), pngBytes);
      await fs.writeFile(path.join(tmpRoot, 'medicine-image', 'Paracetamol 500mg.png'), pngBytes);

      const discovered = await discoverAssetDirectory(tmpRoot);
      expect(discovered).toBe(tmpRoot);

      const first = await runStorageSeed({ assetsDir: tmpRoot, dryRun: true, skipDb: true });
      const second = await runStorageSeed({ assetsDir: tmpRoot, dryRun: true, skipDb: true });

      expect(first.processedCount).toBe(6);
      expect(first.svgCount).toBe(1);
      expect(first.webpCount).toBe(5);
      expect(second.items.map((i) => ({ key: i.objectKey, sha256: i.sha256 }))).toEqual(
        first.items.map((i) => ({ key: i.objectKey, sha256: i.sha256 })),
      );
      expect(first.items.map((i) => i.objectKey)).toContain('brand-logo/gosend.webp');
      expect(first.items.map((i) => i.objectKey)).toContain('brand-logo/grab-express.webp');
      expect(first.items.map((i) => i.objectKey)).toContain('clinic-logo/c14-logo.svg');
      expect(first.items.map((i) => i.objectKey)).toContain('medicine-image/paracetamol-500mg.webp');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('strips opaque white outer background to alpha=0 while preserving interior white emblem details', async () => {
    // 40x40 image: solid white background, dark navy square [8..32), solid white inner dot [16..24)
    const width = 40;
    const height = 40;
    const raw = Buffer.alloc(width * height * 4, 255);
    for (let y = 8; y < 32; y += 1) {
      for (let x = 8; x < 32; x += 1) {
        const isInnerWhite = x >= 16 && x < 24 && y >= 16 && y < 24;
        const idx = (y * width + x) * 4;
        if (!isInnerWhite) {
          raw[idx] = 15;
          raw[idx + 1] = 41;
          raw[idx + 2] = 66;
          raw[idx + 3] = 255;
        }
      }
    }
    const pngWithWhiteBg = await sharp(raw, { raw: { width, height, channels: 4 } })
      .withMetadata({ exif: { IFD0: { Artist: 'StripMe' } } })
      .png()
      .toBuffer();

    const converted = await convertLogoToTransparentWebp(pngWithWhiteBg, { maxWidth: 512 });
    const meta = await sharp(converted).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
    // Trimmed outer padding so logo fills frame (~24x24, not 40x40)
    expect(meta.width!).toBeLessThan(36);
    expect(meta.height!).toBeLessThan(36);

    const decoded = await sharp(converted).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const cx = Math.floor(decoded.info.width / 2);
    const cy = Math.floor(decoded.info.height / 2);
    const centerIdx = (cy * decoded.info.width + cx) * 4;
    // Center white emblem detail MUST stay opaque white
    expect(decoded.data[centerIdx + 3]).toBeGreaterThanOrEqual(240);
    expect(decoded.data[centerIdx]).toBeGreaterThanOrEqual(240);

    // Verify a diagonal-corner white pixel outside a circle becomes alpha=0
    const circleSvg = Buffer.from(
      '<svg width="64" height="64" xmlns="http://www.w3.org/2000/svg"><rect width="64" height="64" fill="#ffffff"/><circle cx="32" cy="32" r="24" fill="#0f2942"/><circle cx="32" cy="32" r="8" fill="#ffffff"/></svg>',
    );
    const circlePng = await sharp(circleSvg).png().toBuffer();
    const circleWebp = await convertLogoToTransparentWebp(circlePng, { maxWidth: 512 });
    const circleMeta = await sharp(circleWebp).metadata();
    expect(circleMeta.hasAlpha).toBe(true);
    const circleRaw = await sharp(circleWebp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // Top-left corner of circle bounding box must be transparent (alpha=0)
    expect(circleRaw.data[3]).toBe(0);
    // Center white inner circle must remain opaque
    const ccIdx =
      (Math.floor(circleRaw.info.height / 2) * circleRaw.info.width +
        Math.floor(circleRaw.info.width / 2)) *
      4;
    expect(circleRaw.data[ccIdx + 3]).toBeGreaterThanOrEqual(240);
  });

  it('preserves existing alpha channel when corners are already transparent', async () => {
    const svg = Buffer.from(
      '<svg width="48" height="48" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="18" fill="#0f2942"/><circle cx="24" cy="24" r="6" fill="#ffffff"/></svg>',
    );
    const transparentPng = await sharp(svg).png().toBuffer();
    const out = await convertLogoToTransparentWebp(transparentPng, { maxWidth: 512 });
    const decoded = await sharp(out).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(decoded.data[3]).toBe(0);
    const cIdx =
      (Math.floor(decoded.info.height / 2) * decoded.info.width +
        Math.floor(decoded.info.width / 2)) *
      4;
    expect(decoded.data[cIdx + 3]).toBeGreaterThanOrEqual(240);
  });
});
