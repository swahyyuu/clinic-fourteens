import dotenv from 'dotenv';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signCredentialToken } from '../../src/modules/public-seo/helpers.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

// Ensure required test secrets exist for buildServer() when running outside Docker
if (!process.env.RX_SIGNING_PRIVATE_KEY_V1 || !process.env.RX_SIGNING_PUBLIC_KEY_V1) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.RX_SIGNING_PRIVATE_KEY_V1 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RX_SIGNING_PUBLIC_KEY_V1 = publicKey.export({ type: 'spki', format: 'pem' }).toString();
}
process.env.SHOP_ORIGIN = 'http://shop.localhost';
process.env.DOCTOR_ORIGIN = 'http://doctor.localhost';
process.env.OPS_ORIGIN = 'http://ops.localhost';
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  process.env.SESSION_SECRET = crypto.randomBytes(32).toString('base64');
}
if (!process.env.AEAD_MASTER_KEY_V1 || process.env.AEAD_MASTER_KEY_V1.length < 32) {
  process.env.AEAD_MASTER_KEY_V1 = crypto.randomBytes(32).toString('base64');
}
if (!process.env.HMAC_PEPPER_KEY || process.env.HMAC_PEPPER_KEY.length < 32) {
  process.env.HMAC_PEPPER_KEY = crypto.randomBytes(32).toString('base64');
}

describe('public-seo API integration', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let testMediaDir: string;
  let busyDoctorId = '';
  let sampleDoctorId = '';
  const createdSessionIds: string[] = [];
  let createdArticleSlug = '';

  beforeAll(async () => {
    testMediaDir = path.resolve(process.cwd(), '../tmp/test-media-public-seo');
    await fs.mkdir(path.join(testMediaDir, 'credentials'), { recursive: true });
    process.env.MEDIA_LOCAL_DIR = testMediaDir;

    const adminUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!adminUrl) throw new Error('DATABASE_ADMIN_URL or DATABASE_URL must be set');
    adminDb = new Client({ connectionString: adminUrl });
    await adminDb.connect();

    // Ensure sample credential PDFs exist inside testMediaDir for all seeded doctors
    const docRows = await adminDb.query<{
      user_id: string;
      str_pdf_media_key: string;
      sip_pdf_media_key: string;
      availability_status: string;
    }>(
      `SELECT user_id, str_pdf_media_key, sip_pdf_media_key, availability_status
       FROM doctor_profiles ORDER BY str_number ASC`,
    );
    expect(docRows.rows.length).toBeGreaterThanOrEqual(2);
    sampleDoctorId = docRows.rows[0]!.user_id;
    busyDoctorId = docRows.rows[1]!.user_id;

    for (const row of docRows.rows) {
      for (const key of [row.str_pdf_media_key, row.sip_pdf_media_key]) {
        const dest = path.resolve(testMediaDir, key);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.writeFile(dest, '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
      }
    }

    // Bring busyDoctorId cleanly to exact 5/5 active sessions (accounting for any existing seeded active chats)
    const customerRes = await adminDb.query<{ id: string }>(
      `SELECT id FROM users WHERE role = 'CUSTOMER' AND status = 'ACTIVE' ORDER BY email ASC LIMIT 1`,
    );
    const patientId = customerRes.rows[0]!.id;
    const existingActiveRes = await adminDb.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM consultation_sessions
       WHERE doctor_id = $1 AND status IN ('WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP')`,
      [busyDoctorId],
    );
    const needed = Math.max(0, 5 - (existingActiveRes.rows[0]?.cnt ?? 0));
    const statuses = ['WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP', 'ACTIVE', 'WAITING_DOCTOR'] as const;
    for (let i = 0; i < needed; i++) {
      const status = statuses[i]!;
      const res = await adminDb.query<{ id: string }>(
        `INSERT INTO consultation_sessions (patient_id, doctor_id, consultation_type, fee_idr, status)
         VALUES ($1, $2, 'GENERAL', 50000, $3::chat_status_enum) RETURNING id`,
        [patientId, busyDoctorId, status],
      );
      createdSessionIds.push(res.rows[0]!.id);
    }

    // Insert a published article with unsafe HTML to verify server-side sanitization
    const authorRes = await adminDb.query<{ id: string }>(
      `SELECT id FROM users WHERE role = 'ADMIN_MANAGER' LIMIT 1`,
    );
    createdArticleSlug = `test-sanitized-${crypto.randomUUID().slice(0, 8)}`;
    await adminDb.query(
      `INSERT INTO seo_articles (slug, title, category, body_sanitized_html, status, author_id, published_at)
       VALUES ($1, 'Sanitization Test Article', 'Pharmacy & BPOM', $2, 'PUBLISHED', $3, now())`,
      [
        createdArticleSlug,
        '<p onclick="evil()">Clean paragraph</p><script>alert(1)</script><iframe src="https://evil.example"></iframe><a href="javascript:alert(2)">Bad</a>',
        authorRes.rows[0]!.id,
      ],
    );

    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();
  });

  afterAll(async () => {
    if (createdSessionIds.length > 0) {
      await adminDb.query(`DELETE FROM consultation_sessions WHERE id = ANY($1::uuid[])`, [
        createdSessionIds,
      ]);
    }
    if (createdArticleSlug) {
      await adminDb.query(`DELETE FROM seo_articles WHERE slug = $1`, [createdArticleSlug]);
    }
    await app.close();
    await adminDb.end();
    await fs.rm(testMediaDir, { recursive: true, force: true });
  });

  it('GET /api/public/landing returns published data only, accurate BUSY status, zero leaks', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/public/landing' });
    expect(res.statusCode).toBe(200);
    const bodyText = res.body;
    expect(BANNED_COPY_RE.test(bodyText)).toBe(false);
    expect(bodyText).not.toContain('/api/ops');
    expect(bodyText).not.toContain('/doctor/workspace');
    expect(bodyText).not.toContain('strPdfMediaKey');
    expect(bodyText).not.toContain('sipPdfMediaKey');
    expect(bodyText).not.toContain('draft-antibiotic-stewardship-guide');

    const data = res.json();
    expect(data.categories.length).toBeGreaterThan(0);
    expect(data.otcProducts.length).toBeGreaterThan(0);
    for (const p of data.otcProducts) {
      expect(['OBAT_BEBAS', 'OBAT_BEBAS_TERBATAS']).toContain(p.classification.code);
      expect(typeof p.availableStock).toBe('number');
    }
    expect(data.doctors.length).toBeGreaterThan(0);
    const busy = data.doctors.find((d: { id: string }) => d.id === busyDoctorId);
    if (busy) {
      // Wave rc1-6 Item #19: unauthenticated visitors never see doctor online/busy status
      expect(busy.availabilityStatus).toBeNull();
      expect(busy.activeChatCount).toBeNull();
    }
  });

  it('GET /api/public/faq filters by topic and keyword', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/public/faq?topic=' + encodeURIComponent('Obat Keras & E-Prescription'),
    });
    expect(res.statusCode).toBe(200);
    const data = res.json();
    expect(data.items.length).toBeGreaterThan(0);
    for (const item of data.items) {
      expect(item.topic).toBe('Obat Keras & E-Prescription');
    }

    const emptyRes = await app.inject({
      method: 'GET',
      url: '/api/public/faq?q=zzzznonexistentkeyword12345',
    });
    expect(emptyRes.statusCode).toBe(200);
    expect(emptyRes.json().items).toEqual([]);
  });

  it('GET /api/public/articles excludes drafts and /articles/:slug returns 404 for draft and sanitizes HTML', async () => {
    const listRes = await app.inject({ method: 'GET', url: '/api/public/articles?page=1&pageSize=24' });
    expect(listRes.statusCode).toBe(200);
    const slugs = listRes.json().items.map((a: { slug: string }) => a.slug);
    expect(slugs).toContain('how-to-verify-bpom-nie');
    expect(slugs).not.toContain('draft-antibiotic-stewardship-guide');

    const draftRes = await app.inject({
      method: 'GET',
      url: '/api/public/articles/draft-antibiotic-stewardship-guide',
    });
    expect(draftRes.statusCode).toBe(404);

    const sanitizedRes = await app.inject({
      method: 'GET',
      url: `/api/public/articles/${createdArticleSlug}`,
    });
    expect(sanitizedRes.statusCode).toBe(200);
    const html = sanitizedRes.json().bodyHtml as string;
    expect(html).toContain('Clean paragraph');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/onclick/i);
    expect(html).not.toMatch(/javascript:/i);
  });

  it('GET /api/public/doctors and /:id hide online status from visitors, hide storage keys, and 404 invalid IDs', async () => {
    const listRes = await app.inject({ method: 'GET', url: '/api/public/doctors' });
    expect(listRes.statusCode).toBe(200);
    const docs = listRes.json().items;
    const busy = docs.find((d: { id: string }) => d.id === busyDoctorId);
    expect(busy).toBeTruthy();
    expect(busy.availabilityStatus).toBeNull();
    expect(busy.activeChatCount).toBeNull();
    expect(busy.onlineBadgeVisible).toBe(false);
    expect(busy.notifyEnabled).toBe(false);

    const detailRes = await app.inject({ method: 'GET', url: `/api/public/doctors/${sampleDoctorId}` });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.body).not.toContain('credentials/');
    expect(detailRes.json().strValidityLabel).toBe('Valid Seumur Hidup');
    expect(detailRes.json().regularHoursWib).toContain('09:00');

    const badUuid = await app.inject({ method: 'GET', url: '/api/public/doctors/not-a-uuid' });
    expect(badUuid.statusCode).toBe(404);

    const unknownUuid = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${crypto.randomUUID()}`,
    });
    expect(unknownUuid.statusCode).toBe(404);
  });

  it('credential preview token + stream enforces inline PDF headers and rejects invalid/expired/mismatched tokens', async () => {
    const tokenRes = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${sampleDoctorId}/credentials/str/token`,
    });
    expect(tokenRes.statusCode).toBe(200);
    expect(tokenRes.headers['cache-control']).toBe('no-store, private');
    expect(tokenRes.headers['referrer-policy']).toBe('no-referrer');
    const { token } = tokenRes.json() as { token: string };
    expect(token).toBeTruthy();

    // Valid token streams %PDF- bytes
    const streamRes = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${sampleDoctorId}/credentials/str/stream?token=${encodeURIComponent(token)}`,
    });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.headers['content-type']).toBe('application/pdf');
    expect(streamRes.headers['content-disposition']).toBe('inline');
    expect(streamRes.headers['cache-control']).toBe('no-store, private');
    expect(streamRes.headers['x-content-type-options']).toBe('nosniff');
    expect(streamRes.headers['referrer-policy']).toBe('no-referrer');
    expect(streamRes.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Missing token -> 404
    const noToken = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${sampleDoctorId}/credentials/str/stream`,
    });
    expect(noToken.statusCode).toBe(404);

    // Tampered token -> 404
    const badToken = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${sampleDoctorId}/credentials/str/stream?token=${encodeURIComponent(token + 'tamper')}`,
    });
    expect(badToken.statusCode).toBe(404);

    // Cross-type token (str token used on sip) -> 404
    const wrongType = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${sampleDoctorId}/credentials/sip/stream?token=${encodeURIComponent(token)}`,
    });
    expect(wrongType.statusCode).toBe(404);

    // Cross-doctor token -> 404
    const wrongDoc = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${busyDoctorId}/credentials/str/stream?token=${encodeURIComponent(token)}`,
    });
    expect(wrongDoc.statusCode).toBe(404);

    // Expired token -> 404
    const expiredToken = signCredentialToken({
      doctorId: sampleDoctorId,
      type: 'str',
      pepperKey: process.env.HMAC_PEPPER_KEY!,
      ttlSeconds: -10,
    }).token;
    const expiredRes = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${sampleDoctorId}/credentials/str/stream?token=${encodeURIComponent(expiredToken)}`,
    });
    expect(expiredRes.statusCode).toBe(404);

    // Path traversal probe -> 404
    const traversal = await app.inject({
      method: 'GET',
      url: `/api/public/doctors/${sampleDoctorId}/credentials/..%2F..%2Fetc%2Fpasswd/stream?token=${encodeURIComponent(token)}`,
    });
    expect(traversal.statusCode).toBe(404);
  });

  it('GET /api/public/sitemap-data emits published slugs only and omits ops/doctor workspace paths', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/public/sitemap-data' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('/api/ops');
    expect(res.body).not.toContain('/doctor/workspace');
    const articleSlugs = res.json().articles.map((a: { slug: string }) => a.slug);
    expect(articleSlugs).toContain('how-to-verify-bpom-nie');
    expect(articleSlugs).not.toContain('draft-antibiotic-stewardship-guide');
  });
});
