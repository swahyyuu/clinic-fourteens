import crypto from 'node:crypto';

export interface S3ClientConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface S3HeadResult {
  exists: boolean;
  contentType: string | null;
  etag: string | null;
  metaSha256: string | null;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Minimal zero-dependency S3 SigV4 path-style HTTP client (compatible with MinIO, R2, and AWS S3).
 */
export class MinimalS3Client {
  private readonly endpointUrl: URL;
  private readonly region: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;

  constructor(config: S3ClientConfig) {
    this.endpointUrl = new URL(config.endpoint.replace(/\/+$/, ''));
    this.region = config.region;
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
  }

  private buildObjectUrl(bucket: string, key: string): { url: string; canonicalUri: string } {
    const cleanKey = key.replace(/^\/+/, '');
    const encodedPath = [bucket, ...cleanKey.split('/')].map(encodeRfc3986).join('/');
    const canonicalUri = `/${encodedPath}`;
    return {
      url: `${this.endpointUrl.origin}${canonicalUri}`,
      canonicalUri,
    };
  }

  private signHeaders(
    method: string,
    canonicalUri: string,
    payloadHash: string,
    extraHeaders: Record<string, string> = {},
  ): Record<string, string> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);

    const headers: Record<string, string> = {
      host: this.endpointUrl.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers[k.toLowerCase()] = v.trim();
    }

    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    delete headers.host;
    return headers;
  }

  async headObject(bucket: string, key: string): Promise<S3HeadResult> {
    const { url, canonicalUri } = this.buildObjectUrl(bucket, key);
    const headers = this.signHeaders('HEAD', canonicalUri, sha256Hex(''));
    const res = await fetch(url, { method: 'HEAD', headers });
    if (res.status === 404) {
      return { exists: false, contentType: null, etag: null, metaSha256: null };
    }
    if (!res.ok) {
      throw new Error(`S3 HEAD failed for ${bucket}/${key}: HTTP ${res.status}`);
    }
    return {
      exists: true,
      contentType: res.headers.get('content-type'),
      etag: res.headers.get('etag'),
      metaSha256: res.headers.get('x-amz-meta-sha256'),
    };
  }

  async putObject(
    bucket: string,
    key: string,
    data: Buffer,
    options: { contentType: string; metaSha256?: string; cacheControl?: string },
  ): Promise<void> {
    const { url, canonicalUri } = this.buildObjectUrl(bucket, key);
    const extra: Record<string, string> = {
      'content-type': options.contentType,
    };
    if (options.metaSha256) {
      extra['x-amz-meta-sha256'] = options.metaSha256;
    }
    if (options.cacheControl) {
      extra['cache-control'] = options.cacheControl;
    }
    const headers = this.signHeaders('PUT', canonicalUri, sha256Hex(data), extra);
    const res = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(data) });
    if (!res.ok) {
      throw new Error(`S3 PUT failed for ${bucket}/${key}: HTTP ${res.status}`);
    }
  }

  async getObject(bucket: string, key: string): Promise<Buffer | null> {
    const { url, canonicalUri } = this.buildObjectUrl(bucket, key);
    const headers = this.signHeaders('GET', canonicalUri, sha256Hex(''));
    const res = await fetch(url, { method: 'GET', headers });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`S3 GET failed for ${bucket}/${key}: HTTP ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteObject(bucket: string, key: string): Promise<void> {
    const { url, canonicalUri } = this.buildObjectUrl(bucket, key);
    const headers = this.signHeaders('DELETE', canonicalUri, sha256Hex(''));
    const res = await fetch(url, { method: 'DELETE', headers });
    if (!res.ok && res.status !== 404) {
      throw new Error(`S3 DELETE failed for ${bucket}/${key}: HTTP ${res.status}`);
    }
  }
}
