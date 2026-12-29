import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getEnv } from '../config/env.js';

export interface MediaStorageAdapter {
  generateAvatarKey(): string;
  generateReviewPhotoKey(): string;
  generateSymptomImageKey(): string;
  generateDoctorSignatureKey(): string;
  generateTicketEvidenceKey(): string;
  generateProductImageKey(): string;
  generateArticleCoverKey(): string;
  generateCredentialPdfKey(): string;
  putObject(key: string, data: Buffer): Promise<void>;
  getObject(key: string): Promise<Buffer | null>;
  deleteObject(key: string): Promise<void>;
}

const SAFE_KEY_PATTERN = /^[a-z0-9-]+\/[a-z0-9-]+\.(webp|pdf)$/;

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

export function createMediaStorageAdapter(): MediaStorageAdapter {
  const env = getEnv();
  return new LocalDiskStorage(env.MEDIA_LOCAL_DIR);
}
