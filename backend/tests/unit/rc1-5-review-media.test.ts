import crypto from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MAX_REVIEW_VIDEO_BYTES } from '@clinic-fourteens/shared';
import {
  S3MediaStorage,
  isPublicObjectKey,
} from '../../src/adapters/media-storage.adapter.js';
import {
  parseHttpRangeHeader,
  sanitizeAndConvertToWebp,
  validateReviewVideo,
} from '../../src/security/media.js';

function makeMp4Header(brand = 'isom'): Buffer {
  const buf = Buffer.alloc(32);
  buf.writeUInt32BE(24, 0);
  buf.write('ftyp', 4, 'ascii');
  buf.write(brand, 8, 'ascii');
  buf.writeUInt32BE(512, 12);
  buf.write('isomiso2mp41', 16, 'ascii');
  return buf;
}

function makeWebmHeader(): Buffer {
  const head = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2,
    0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84,
  ]);
  return Buffer.concat([head, Buffer.from('webm', 'ascii'), Buffer.from([0x42, 0x87, 0x81, 0x04])]);
}

describe('Wave rc1-5 review media pipeline', () => {
  it('routes review-private keys strictly to the private bucket', () => {
    const storage = new S3MediaStorage({
      endpoint: 'http://127.0.0.1:9000',
      region: 'us-east-1',
      accessKeyId: 'testkey',
      secretAccessKey: 'testsecret',
      publicBucket: 'cf-public-media',
      privateBucket: 'cf-private-media',
    });

    const photoKey = storage.generatePrivateReviewMediaKey('webp');
    const videoKey = storage.generatePrivateReviewMediaKey('mp4');
    expect(photoKey).toMatch(/^review-private\/[0-9a-f-]+\.webp$/);
    expect(videoKey).toMatch(/^review-private\/[0-9a-f-]+\.mp4$/);
    expect(isPublicObjectKey(photoKey)).toBe(false);
    expect(isPublicObjectKey(videoKey)).toBe(false);
    expect(storage.resolveBucketForKey(photoKey)).toBe('cf-private-media');
    expect(storage.resolveBucketForKey(videoKey)).toBe('cf-private-media');
  });

  it('validates photo magic bytes, strips EXIF, converts to WebP, and rejects SVG/HTML', async () => {
    const jpegWithExif = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 200, g: 220, b: 255 } },
    })
      .withMetadata({ exif: { IFD0: { Artist: 'ClinicFourteensTestGPS' } } })
      .jpeg()
      .toBuffer();

    const webp = await sanitizeAndConvertToWebp(jpegWithExif);
    expect(webp.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(webp.subarray(8, 12).toString('ascii')).toBe('WEBP');
    expect(webp.toString('latin1')).not.toContain('ClinicFourteensTestGPS');

    await expect(
      sanitizeAndConvertToWebp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    ).rejects.toThrow(/INVALID_MEDIA/);
    await expect(
      sanitizeAndConvertToWebp(Buffer.from('<!doctype html><script>alert(1)</script>')),
    ).rejects.toThrow(/INVALID_MEDIA/);
  });

  it('accepts valid mp4, mov, and webm container headers', () => {
    const mp4 = validateReviewVideo({
      buffer: makeMp4Header('isom'),
      filename: 'unboxing.mp4',
      mimeType: 'video/mp4',
    });
    expect(mp4).toMatchObject({ format: 'mp4', ext: 'mp4', mimeType: 'video/mp4' });

    const mov = validateReviewVideo({
      buffer: makeMp4Header('qt  '),
      filename: 'clip.mov',
      mimeType: 'video/quicktime',
    });
    expect(mov).toMatchObject({ format: 'mov', ext: 'mov', mimeType: 'video/quicktime' });

    const webm = validateReviewVideo({
      buffer: makeWebmHeader(),
      filename: 'demo.webm',
      mimeType: 'video/webm',
    });
    expect(webm).toMatchObject({ format: 'webm', ext: 'webm', mimeType: 'video/webm' });
  });

  it('rejects spoofed videos, mismatched containers, executables, and >15 MB videos', () => {
    expect(() =>
      validateReviewVideo({
        buffer: Buffer.from('<!doctype html><html><body>fake video</body></html>'),
        filename: 'fake.mp4',
        mimeType: 'video/mp4',
      }),
    ).toThrow(/INVALID_MEDIA/);

    expect(() =>
      validateReviewVideo({
        buffer: Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(64)]),
        filename: 'trojan.mp4',
        mimeType: 'video/mp4',
      }),
    ).toThrow(/INVALID_MEDIA/);

    expect(() =>
      validateReviewVideo({
        buffer: makeWebmHeader(),
        filename: 'disguised.mp4',
        mimeType: 'video/mp4',
      }),
    ).toThrow(/INVALID_MEDIA/);

    const oversize = Buffer.concat([makeMp4Header('isom'), Buffer.alloc(MAX_REVIEW_VIDEO_BYTES)]);
    expect(() =>
      validateReviewVideo({
        buffer: oversize,
        filename: 'huge.mp4',
        mimeType: 'video/mp4',
      }),
    ).toThrow(/15 MB/);
  });

  it('parses HTTP Range headers safely for video scrubbing', () => {
    expect(parseHttpRangeHeader(undefined, 100)).toBeNull();
    expect(parseHttpRangeHeader('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseHttpRangeHeader('bytes=10-', 100)).toEqual({ start: 10, end: 99 });
    expect(parseHttpRangeHeader('bytes=-15', 100)).toEqual({ start: 85, end: 99 });
    expect(parseHttpRangeHeader('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
    expect(parseHttpRangeHeader('bytes=100-120', 100)).toBe('unsatisfiable');
    expect(parseHttpRangeHeader('bytes=20-10', 100)).toBe('unsatisfiable');
    expect(parseHttpRangeHeader('items=0-9', 100)).toBeNull();
  });
});
