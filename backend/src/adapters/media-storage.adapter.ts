import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PUBLIC_MEDIA_FOLDERS } from '@clinic-fourteens/shared';
import { getEnv } from '../config/env.js';
import { MinimalS3Client } from './s3-client.js';

export interface MediaStorageAdapter {
  generateAvatarKey(): string;
  generateReviewPhotoKey(): string;
  generatePrivateReviewMediaKey(ext: 'webp' | 'mp4' | 'webm' | 'mov'): string;
  generateSymptomImageKey(): string;
  generateDoctorSignatureKey(): string;
  generateTicketEvidenceKey(): string;
  generateProductImageKey(): string;
  generateArticleCoverKey(): string;
  generateCredentialPdfKey(): string;
  putObject(key: string, data: Buffer, contentType?: string): Promise<void>;
  getObject(key: string): Promise<Buffer | null>;
  deleteObject(key: string): Promise<void>;
}

const SAFE_KEY_PATTERN = /^[a-z0-9-]+\/[a-z0-9-]+\.(webp|pdf|svg|mp4|webm|mov)$/;
const PUBLIC_PREFIX_SET = new Set<string>([...PUBLIC_MEDIA_FOLDERS, 'reviews']);

export function isPublicObjectKey(key: string): boolean {
  const folder = key.split('/')[0] ?? '';
  return PUBLIC_PREFIX_SET.has(folder);
}

function inferContentType(key: string): string {
  if (key.endsWith('.pdf')) return 'application/pdf';
  if (key.endsWith('.svg')) return 'image/svg+xml';
  if (key.endsWith('.mp4')) return 'video/mp4';
  if (key.endsWith('.webm')) return 'video/webm';
  if (key.endsWith('.mov')) return 'video/quicktime';
  return 'image/webp';
}

export class LocalDiskStorage implements MediaStorageAdapter {
  private readonly resolvedRoot: string;

  constructor(rootDir: string) {
    this.resolvedRoot = path.resolve(rootDir);
  }

  private resolveSafePath(key: string): string | null {
    if (!key || key.includes('\0') || key.includes('..') || key.includes('\\')) return null;
    if (!SAFE_KEY_PATTERN.test(key)) return null;
    const full = path.resolve(this.resolvedRoot, key);
    if (!full.startsWith(`${this.resolvedRoot}${path.sep}`)) return null;
    return full;
  }

  generateAvatarKey(): string {
    return `avatars/${crypto.randomUUID()}.webp`;
  }

  generateReviewPhotoKey(): string {
    return `reviews/${crypto.randomUUID()}.webp`;
  }

  generatePrivateReviewMediaKey(ext: 'webp' | 'mp4' | 'webm' | 'mov'): string {
    return `review-private/${crypto.randomUUID()}.${ext}`;
  }

  generateSymptomImageKey(): string {
    return `symptoms/${crypto.randomUUID()}.webp`;
  }

  generateDoctorSignatureKey(): string {
    return `signatures/${crypto.randomUUID()}.webp`;
  }

  generateTicketEvidenceKey(): string {
    return `tickets/${crypto.randomUUID()}.webp`;
  }

  generateProductImageKey(): string {
    return `products/${crypto.randomUUID()}.webp`;
  }

  generateArticleCoverKey(): string {
    return `articles/${crypto.randomUUID()}.webp`;
  }

  generateCredentialPdfKey(): string {
    return `credentials/${crypto.randomUUID()}.pdf`;
  }

  async putObject(key: string, data: Buffer): Promise<void> {
    const safePath = this.resolveSafePath(key);
    if (!safePath) {
      throw new Error('INVALID_MEDIA_KEY: Rejected unsafe storage key');
    }
    await fs.mkdir(path.dirname(safePath), { recursive: true });
    await fs.writeFile(safePath, data);
  }

  async getObject(key: string): Promise<Buffer | null> {
    const safePath = this.resolveSafePath(key);
    if (!safePath) return null;
    try {
      return await fs.readFile(safePath);
    } catch {
      return null;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const safePath = this.resolveSafePath(key);
    if (!safePath) return;
    try {
      await fs.unlink(safePath);
    } catch {
      // Missing object is already deleted
    }
  }
}

export interface S3MediaStorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBucket: string;
  privateBucket: string;
}

export class S3MediaStorage implements MediaStorageAdapter {
  private readonly client: MinimalS3Client;
  private readonly publicBucket: string;
  private readonly privateBucket: string;

  constructor(config: S3MediaStorageConfig) {
    this.client = new MinimalS3Client({
      endpoint: config.endpoint,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    });
    this.publicBucket = config.publicBucket;
    this.privateBucket = config.privateBucket;
  }

  private assertSafeKey(key: string): void {
    if (!key || key.includes('\0') || key.includes('..') || key.includes('\\') || !SAFE_KEY_PATTERN.test(key)) {
      throw new Error('INVALID_MEDIA_KEY: Rejected unsafe storage key');
    }
  }

  resolveBucketForKey(key: string): string {
    this.assertSafeKey(key);
    return isPublicObjectKey(key) ? this.publicBucket : this.privateBucket;
  }

  generateAvatarKey(): string {
    return `avatars/${crypto.randomUUID()}.webp`;
  }

  generateReviewPhotoKey(): string {
    return `reviews/${crypto.randomUUID()}.webp`;
  }

  generatePrivateReviewMediaKey(ext: 'webp' | 'mp4' | 'webm' | 'mov'): string {
    return `review-private/${crypto.randomUUID()}.${ext}`;
  }

  generateSymptomImageKey(): string {
    return `symptoms/${crypto.randomUUID()}.webp`;
  }

  generateDoctorSignatureKey(): string {
    return `signatures/${crypto.randomUUID()}.webp`;
  }

  generateTicketEvidenceKey(): string {
    return `tickets/${crypto.randomUUID()}.webp`;
  }

  generateProductImageKey(): string {
    return `products/${crypto.randomUUID()}.webp`;
  }

  generateArticleCoverKey(): string {
    return `articles/${crypto.randomUUID()}.webp`;
  }

  generateCredentialPdfKey(): string {
    return `credentials/${crypto.randomUUID()}.pdf`;
  }

  async putObject(key: string, data: Buffer, contentType?: string): Promise<void> {
    const bucket = this.resolveBucketForKey(key);
    const isPublic = bucket === this.publicBucket;
    await this.client.putObject(bucket, key, data, {
      contentType: contentType ?? inferContentType(key),
      cacheControl: isPublic ? 'public, max-age=86400' : 'no-store, private',
    });
  }

  async getObject(key: string): Promise<Buffer | null> {
    const bucket = this.resolveBucketForKey(key);
    return this.client.getObject(bucket, key);
  }

  async deleteObject(key: string): Promise<void> {
    const bucket = this.resolveBucketForKey(key);
    await this.client.deleteObject(bucket, key);
  }
}

export function createMediaStorageAdapter(): MediaStorageAdapter {
  const env = getEnv();
  if (env.MEDIA_STORAGE_DRIVER === 's3') {
    if (!env.S3_ENDPOINT || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error('S3_ENDPOINT, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY are required when MEDIA_STORAGE_DRIVER=s3');
    }
    return new S3MediaStorage({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      publicBucket: env.S3_PUBLIC_BUCKET,
      privateBucket: env.S3_PRIVATE_BUCKET,
    });
  }
  return new LocalDiskStorage(env.MEDIA_LOCAL_DIR);
}
