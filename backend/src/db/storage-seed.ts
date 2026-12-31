import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import { toMediaSlug } from '@clinic-fourteens/shared';
import { MinimalS3Client } from '../adapters/s3-client.js';
import {
  convertLogoToTransparentWebp,
  sanitizeAndConvertToWebp,
  sanitizeStaticLogoSvg,
} from '../security/media.js';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const REQUIRED_FOLDERS = [
  'clinic-logo',
  'brand-logo',
  'landing-page',
  'login-register',
  'medicine-image',
] as const;

type AssetFolder = (typeof REQUIRED_FOLDERS)[number];

const SVG_ALLOWED = new Set<AssetFolder>(['clinic-logo', 'brand-logo']);
const RASTER_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MAX_SEED_RASTER_INPUT_BYTES = 20 * 1024 * 1024;

// Map deterministic medicine asset stems to DB product slugs when filenames include strength/packaging
const MEDICINE_SLUG_MAP: Record<string, string> = {
  'amoxicillin-500mg': 'amoxicillin-500mg',
  'antacid-mint-chewable': 'antacid-mint-chewable',
  'azithromycin-500mg': 'azithromycin-500mg',
  'cetirizine-10mg': 'cetirizine-10mg',
  'cough-relief-syrup-60ml': 'cough-relief-syrup',
  'ibuprofen-200mg': 'ibuprofen-200mg',
  'mometasone-furoate-cream-10g': 'mometasone-cream',
  'omeprazole-20mg': 'omeprazole-20mg',
  'oral-rehydration-salt': 'oral-rehydration-salt',
  'paracetamol-500mg': 'paracetamol-500mg',
  'vitamin-c-500mg': 'vitamin-c-500mg',
  'zinc-sulfate-20mg': 'zinc-sulfate-20mg',
};

const FOLDER_MAX_WIDTH: Record<AssetFolder, number> = {
  'clinic-logo': 512,
  'brand-logo': 512,
  'landing-page': 1600,
  'login-register': 1200,
  'medicine-image': 900,
};

export interface SeedAssetItem {
  folder: AssetFolder;
  sourceName: string;
  objectKey: string;
  contentType: 'image/webp' | 'image/svg+xml';
  sizeBytes: number;
  sha256: string;
  status: 'uploaded' | 'skipped' | 'dry-run';
}

export interface StorageSeedResult {
  assetsDir: string;
  bucket: string;
  processedCount: number;
  webpCount: number;
  svgCount: number;
  uploadedCount: number;
  skippedCount: number;
  dbProductsUpdated: number;
  items: SeedAssetItem[];
}

export interface StorageSeedOptions {
  assetsDir?: string;
  dryRun?: boolean;
  skipDb?: boolean;
}

export async function discoverAssetDirectory(explicitDir?: string): Promise<string> {
  const candidates = explicitDir
    ? [path.resolve(explicitDir)]
    : [
        path.resolve(process.cwd(), 'assets'),
        path.resolve(process.cwd(), 'docs/assets'),
        path.resolve(process.cwd(), '../assets'),
        path.resolve(process.cwd(), '../docs/assets'),
      ];

  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isDirectory()) {
        for (const folder of REQUIRED_FOLDERS) {
          const folderPath = path.join(candidate, folder);
          const fStat = await fs.stat(folderPath).catch(() => null);
          if (!fStat || !fStat.isDirectory()) {
            throw new Error(`MISSING_ASSET_FOLDER: Required folder not found at ${folderPath}`);
          }
        }
        return candidate;
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('MISSING_ASSET_FOLDER:')) {
        throw err;
      }
    }
  }

  throw new Error(
    `MISSING_ASSETS_DIR: Neither assets/ nor docs/assets/ was found (checked: ${candidates.join(', ')})`,
  );
}

export async function runStorageSeed(options: StorageSeedOptions = {}): Promise<StorageSeedResult> {
  const dryRun = options.dryRun ?? false;
  const skipDb = options.skipDb ?? false;
  const assetsDir = await discoverAssetDirectory(options.assetsDir);
  const bucket = process.env.S3_PUBLIC_BUCKET ?? 'cf-public-media';

  let s3: MinimalS3Client | null = null;
  if (!dryRun) {
    const endpoint = process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9000';
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
    if (!accessKeyId || !secretAccessKey) {
      throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for storage:seed');
    }
    s3 = new MinimalS3Client({
      endpoint,
      region: process.env.S3_REGION ?? 'us-east-1',
      accessKeyId,
      secretAccessKey,
    });
  }

  const items: SeedAssetItem[] = [];
  const productKeyMap = new Map<string, string>();
  let webpCount = 0;
  let svgCount = 0;
  let uploadedCount = 0;
  let skippedCount = 0;

  for (const folder of REQUIRED_FOLDERS) {
    const dirPath = path.join(assetsDir, folder);
    const entries = (await fs.readdir(dirPath, { withFileTypes: true }))
      .filter((e) => e.isFile())
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const ext = path.extname(entry.name).toLowerCase();
      const stem = toMediaSlug(entry.name);
      if (!stem) continue;

      const raw = await fs.readFile(path.join(dirPath, entry.name));
      let payload: Buffer;
      let outExt: 'webp' | 'svg';
      let contentType: 'image/webp' | 'image/svg+xml';

      if (ext === '.svg') {
        if (!SVG_ALLOWED.has(folder)) {
          throw new Error(`INVALID_SVG_FOLDER: SVG not allowed in ${folder}/${entry.name}`);
        }
        payload = Buffer.from(sanitizeStaticLogoSvg(raw), 'utf8');
        outExt = 'svg';
        contentType = 'image/svg+xml';
        svgCount += 1;
      } else if (RASTER_EXTS.has(ext)) {
        const isTransparentLogo = folder === 'clinic-logo' || folder === 'brand-logo';
        payload = isTransparentLogo
          ? await convertLogoToTransparentWebp(raw, {
              maxInputBytes: MAX_SEED_RASTER_INPUT_BYTES,
              maxWidth: FOLDER_MAX_WIDTH[folder],
              quality: 92,
            })
          : await sanitizeAndConvertToWebp(raw, {
              maxInputBytes: MAX_SEED_RASTER_INPUT_BYTES,
              maxWidth: FOLDER_MAX_WIDTH[folder],
              quality: folder === 'landing-page' ? 84 : 82,
            });
        outExt = 'webp';
        contentType = 'image/webp';
        webpCount += 1;
      } else {
        continue;
      }

      const objectKey = `${folder}/${stem}.${outExt}`;
      const sha256 = crypto.createHash('sha256').update(payload).digest('hex');

      let status: SeedAssetItem['status'] = 'dry-run';
      if (s3) {
        const existing = await s3.headObject(bucket, objectKey);
        if (existing.exists && existing.metaSha256 === sha256) {
          status = 'skipped';
          skippedCount += 1;
        } else {
          await s3.putObject(bucket, objectKey, payload, {
            contentType,
            metaSha256: sha256,
            cacheControl: 'public, max-age=86400',
          });
          status = 'uploaded';
          uploadedCount += 1;
        }
      }

      if (folder === 'medicine-image') {
        const productSlug = MEDICINE_SLUG_MAP[stem] ?? stem;
        productKeyMap.set(productSlug, objectKey);
      }

      items.push({
        folder,
        sourceName: entry.name,
        objectKey,
        contentType,
        sizeBytes: payload.length,
        sha256,
        status,
      });
    }
  }

  let dbProductsUpdated = 0;
  if (!dryRun && !skipDb && productKeyMap.size > 0) {
    const connectionString = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_ADMIN_URL or DATABASE_URL is required to update product image keys');
    }
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      await client.query('BEGIN');
      for (const [slug, objectKey] of productKeyMap.entries()) {
        const res = await client.query(
          `UPDATE products
           SET image_media_keys = $2::jsonb, updated_at = now()
           WHERE slug = $1 AND image_media_keys IS DISTINCT FROM $2::jsonb`,
          [slug, JSON.stringify([objectKey])],
        );
        dbProductsUpdated += res.rowCount ?? 0;
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      await client.end();
    }
  }

  return {
    assetsDir,
    bucket,
    processedCount: items.length,
    webpCount,
    svgCount,
    uploadedCount,
    skippedCount,
    dbProductsUpdated,
    items,
  };
}

const isCli =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const skipDb = args.has('--skip-db');
  runStorageSeed({ dryRun, skipDb })
    .then((result) => {
      console.log(
        JSON.stringify(
          {
            bucket: result.bucket,
            processedCount: result.processedCount,
            webpCount: result.webpCount,
            svgCount: result.svgCount,
            uploadedCount: result.uploadedCount,
            skippedCount: result.skippedCount,
            dbProductsUpdated: result.dbProductsUpdated,
            keys: result.items.map((i) => `${i.objectKey} (${i.status}, ${i.sizeBytes}B)`),
          },
          null,
          2,
        ),
      );
    })
    .catch((err) => {
      console.error('storage:seed failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
