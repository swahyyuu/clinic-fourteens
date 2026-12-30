import { NextResponse } from 'next/server';
import { isValidPublicMediaKey } from '@clinic-fourteens/shared';

export const dynamic = 'force-dynamic';

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

/**
 * Runtime proxy for public MinIO objects so client bundles never hardcode
 * S3 hostnames (e.g. localhost:9000) and static logo SVGs always carry nosniff.
 */
export async function GET(
  _req: Request,
  context: { params: Promise<{ key: string[] }> },
) {
  const { key: segments } = await context.params;
  if (!Array.isArray(segments) || segments.length !== 2) {
    return NextResponse.json({ error: 'NOT_FOUND', message: 'Resource not found' }, { status: 404 });
  }

  const objectKey = segments.join('/');
  if (!isValidPublicMediaKey(objectKey)) {
    return NextResponse.json({ error: 'NOT_FOUND', message: 'Resource not found' }, { status: 404 });
  }

  const endpoint = (process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9000').replace(/\/+$/, '');
  const bucket = process.env.S3_PUBLIC_BUCKET ?? 'cf-public-media';
  const upstreamUrl = `${endpoint}/${encodeURIComponent(bucket)}/${segments.map(encodeURIComponent).join('/')}`;

  try {
    const upstream = await fetch(upstreamUrl, { method: 'GET', cache: 'no-store' });
    if (!upstream.ok) {
      return NextResponse.json(
        { error: 'NOT_FOUND', message: 'Resource not found' },
        { status: upstream.status === 404 ? 404 : 502 },
      );
    }

    const ext = objectKey.slice(objectKey.lastIndexOf('.')).toLowerCase();
    const contentType = CONTENT_TYPE_BY_EXT[ext] ?? 'application/octet-stream';
    const body = await upstream.arrayBuffer();

    const headers = new Headers({
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'public, max-age=86400',
    });
    if (ext === '.svg') {
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    }

    return new NextResponse(body, { status: 200, headers });
  } catch {
    return NextResponse.json(
      { error: 'BAD_GATEWAY', message: 'Media service temporarily unavailable' },
      { status: 502 },
    );
  }
}
