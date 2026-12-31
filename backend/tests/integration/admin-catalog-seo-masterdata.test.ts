import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

if (!process.env.RX_SIGNING_PRIVATE_KEY_V1 || !process.env.RX_SIGNING_PUBLIC_KEY_V1) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.RX_SIGNING_PRIVATE_KEY_V1 = privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString();
  process.env.RX_SIGNING_PUBLIC_KEY_V1 = publicKey
    .export({ type: 'spki', format: 'pem' })
    .toString();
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

function extractCookies(setCookieHeader: string | string[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!setCookieHeader) return map;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of list) {
    const first = raw.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0) map.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
  return map;
}

function cookieHeader(map: Map<string, string>): string {
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function mergeCookies(target: Map<string, string>, incoming: string | string[] | undefined): void {
  for (const [k, v] of extractCookies(incoming)) {
    if (!v) target.delete(k);
    else target.set(k, v);
  }
}

import { testHostForEmail, testInject } from './_test-host.js';

async function loginUser(app: FastifyInstance, email: string) {
  const host = testHostForEmail(email);
  const cookies = new Map<string, string>();
  const csrfRes = await testInject(app, { method: 'GET', url: '/api/auth/csrf', headers: { host } });
  mergeCookies(cookies, csrfRes.headers['set-cookie']);
  const csrf = cookies.get('cf_csrf') ?? '';

  const loginRes = await testInject(app, {
    method: 'POST',
    url: '/api/auth/login',
    headers: { host, origin: `http://${host}`, cookie: cookieHeader(cookies), 'x-csrf-token': csrf },
    payload: { email, password: 'ClinicFourteens#2026' },
  });
  expect(loginRes.statusCode).toBe(200);
  mergeCookies(cookies, loginRes.headers['set-cookie']);
  return {
    cookies,
    csrf: cookies.get('cf_csrf') ?? '',
    userId: (loginRes.json() as { user: { id: string } }).user.id,
  };
}

function buildMultipart(
  fields: Record<string, string>,
  file?: { fieldName: string; filename: string; contentType: string; data: Buffer },
) {
  const boundary = `----cf-wave110-${crypto.randomBytes(6).toString('hex')}`;
  const chunks: Buffer[] = [];
  for (const [key, val] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
        'utf8',
      ),
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(file.data);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('Wave 1.10 Admin Catalog, 2B SEO Editorial Gate, 5 Master Data Screens & OTC Coupons', () => {
  let app: FastifyInstance;
  let db: pg.Client;
  let adminPrefix: string;
  let pngBuffer: Buffer;
  const svgBuffer = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8');

  let customer: Awaited<ReturnType<typeof loginUser>>;
  let doctor: Awaited<ReturnType<typeof loginUser>>;
  let basicAdmin: Awaited<ReturnType<typeof loginUser>>;
  let manager: Awaited<ReturnType<typeof loginUser>>;

  let catId = '';
  let otcClassId = '';
  let formId = '';
  let seededMfgId = '';
  let newMfgId = '';
  let createdArticleId = '';
  const createdArticleSlug = `wave-110-seo-${crypto.randomBytes(3).toString('hex')}`;
  let createdProductId = '';
  const createdProductSlug = `wave-110-prod-${crypto.randomBytes(3).toString('hex')}`;
  const createdBpomNie = `DBL2699${String(Math.floor(1000 + Math.random() * 8999))}10A1`;
  let expiringBatchId = '';
  let expiringLotCode = '';
  let expiredBatchId = '';
  let createdCouponId = '';
  const createdCouponCode = `W110OTC${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const uploadedMediaKeys: string[] = [];

  beforeAll(async () => {
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();
    adminPrefix = '/api/ops';

    const adminUrl =
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@127.0.0.1:5432/clinic_fourteens';
    db = new Client({ connectionString: adminUrl });
    await db.connect();

    pngBuffer = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 198, g: 231, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();

    customer = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    doctor = await loginUser(app, 'dr.andi@clinicfourteens.local');
    basicAdmin = await loginUser(app, 'admin@clinicfourteens.local');
    manager = await loginUser(app, 'manager@clinicfourteens.local');

    const [catRes, clsRes, formRes, mfgRes] = await Promise.all([
      db.query<{ id: string }>(`SELECT id FROM medicine_categories WHERE is_active = true LIMIT 1`),
      db.query<{ id: string }>(`SELECT id FROM drug_classifications WHERE code = 'OBAT_BEBAS' LIMIT 1`),
      db.query<{ id: string }>(`SELECT id FROM dosage_forms WHERE is_active = true LIMIT 1`),
      db.query<{ id: string }>(
        `SELECT m.id FROM manufacturers m
         WHERE EXISTS (SELECT 1 FROM products p WHERE p.manufacturer_id = m.id)
         LIMIT 1`,
      ),
    ]);
    catId = catRes.rows[0]!.id;
    otcClassId = clsRes.rows[0]!.id;
    formId = formRes.rows[0]!.id;
    seededMfgId = mfgRes.rows[0]!.id;
  });

  afterAll(async () => {
    const { createMediaStorageAdapter } = await import('../../src/adapters/media-storage.adapter.js');
    const storage = createMediaStorageAdapter();
    for (const key of uploadedMediaKeys) {
      await storage.deleteObject(key);
    }

    if (db) {
      if (expiringLotCode) {
        await db.query(`DELETE FROM notifications WHERE category = 'Inventory Alerts' AND title LIKE $1`, [
          `%${expiringLotCode}%`,
        ]);
      }
      if (createdArticleId) {
        await db.query(`DELETE FROM notifications WHERE category = 'Approvals' AND title = 'SEO Article Pending Review'`);
        await db.query(`DELETE FROM seo_articles WHERE id = $1`, [createdArticleId]);
      }
      if (expiredBatchId) await db.query(`DELETE FROM product_batches WHERE id = $1`, [expiredBatchId]);
      if (expiringBatchId) await db.query(`DELETE FROM product_batches WHERE id = $1`, [expiringBatchId]);
      if (createdProductId) await db.query(`DELETE FROM products WHERE id = $1`, [createdProductId]);
      if (newMfgId) await db.query(`DELETE FROM manufacturers WHERE id = $1`, [newMfgId]);
      if (createdCouponId) await db.query(`DELETE FROM coupons WHERE id = $1`, [createdCouponId]);
      await db.end();
    }
    if (app) await app.close();
  });

  it('returns uniform 404 stealth parity to guest, CUSTOMER, and DOCTOR on all Wave 1.10 routes', async () => {
    const routes = [
      `${adminPrefix}/articles`,
      `${adminPrefix}/products`,
      `${adminPrefix}/master-data/manufacturers`,
      `${adminPrefix}/coupons`,
    ];

    for (const url of routes) {
      const guestRes = await testInject(app, { method: 'GET', url });
      expect(guestRes.statusCode).toBe(404);
      expect(guestRes.headers['cache-control']).toContain('no-store');
      expect(guestRes.headers['referrer-policy']).toBe('no-referrer');

      const custRes = await testInject(app, {
        method: 'GET',
        url,
        headers: { cookie: cookieHeader(customer.cookies) },
      });
      expect(custRes.statusCode).toBe(404);

      const docRes = await testInject(app, {
        method: 'GET',
        url,
        headers: { cookie: cookieHeader(doctor.cookies) },
      });
      expect(docRes.statusCode).toBe(404);
    }
  });

  it('enforces 2B SEO editorial workflow, BOPLA status blocking, SVG rejection, HTML XSS sanitization, public visibility & seo_articles_audit', async () => {
    // 1. BOPLA: BASIC_ADMIN cannot create article directly as PUBLISHED
    const boplaRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: {
        title: 'Unauthorized Direct Publish Test Article',
        slug: `${createdArticleSlug}-bopla`,
        category: 'Medication Safety',
        bodyHtml: '<p>Testing BOPLA enforcement for direct publish.</p>',
        status: 'PUBLISHED',
      },
    });
    expect(boplaRes.statusCode).toBe(403);

    // 2. Renamed SVG cover image rejects 422
    const svgMp = buildMultipart(
      {
        title: 'SVG Cover Reject Editorial Test',
        slug: `${createdArticleSlug}-svg`,
        category: 'Medication Safety',
        bodyHtml: '<p>Testing magic-byte SVG cover rejection.</p>',
      },
      { fieldName: 'cover', filename: 'evil.png', contentType: 'image/png', data: svgBuffer },
    );
    const svgRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
        'content-type': svgMp.contentType,
      },
      payload: svgMp.payload,
    });
    expect(svgRes.statusCode).toBe(422);

    // 3. BASIC_ADMIN creates valid DRAFT with PNG cover + XSS payloads stripped
    const validMp = buildMultipart(
      {
        title: 'Safe BPOM Storage Tips for Families',
        slug: createdArticleSlug,
        category: 'Pharmacy & BPOM',
        metaDescription: 'How to store medicines safely at home in Indonesia.',
        bodyHtml:
          '<h2>Storage</h2><p onclick="alert(1)">Keep below 30C.</p><script>alert(2)</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(3)">Bad</a>',
      },
      { fieldName: 'cover', filename: 'cover.png', contentType: 'image/png', data: pngBuffer },
    );
    const createRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles`,
      headers: {
        cookie: cookieHeader(basicAdmin.cookies),
        'x-csrf-token': basicAdmin.csrf,
        'content-type': validMp.contentType,
      },
      payload: validMp.payload,
    });
    expect(createRes.statusCode).toBe(201);
    const created = (createRes.json() as { article: { id: string; status: string; bodyHtml: string; coverImageUrl: string | null } }).article;
    createdArticleId = created.id;
    expect(created.status).toBe('DRAFT');
    expect(created.bodyHtml).not.toMatch(/<script|onclick|<iframe|javascript:/i);
    expect(created.coverImageUrl).toMatch(/^\/api\/public\/media\/articles\/[0-9a-f-]+\.webp$/);

    const artKeyRes = await db.query<{ cover_webp_key: string }>(
      `SELECT cover_webp_key FROM seo_articles WHERE id = $1`,
      [createdArticleId],
    );
    if (artKeyRes.rows[0]?.cover_webp_key) uploadedMediaKeys.push(artKeyRes.rows[0].cover_webp_key);

    // Draft is hidden publicly (404)
    const draftPublicRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/articles/${createdArticleSlug}`,
    });
    expect(draftPublicRes.statusCode).toBe(404);
    const draftImgRes = await testInject(app, { method: 'GET', url: created.coverImageUrl! });
    expect(draftImgRes.statusCode).toBe(404);

    // BASIC_ADMIN submits PENDING_REVIEW
    const submitRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles/${createdArticleId}/publish-action`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: { action: 'SUBMIT_FOR_REVIEW' },
    });
    expect(submitRes.statusCode).toBe(200);
    expect((submitRes.json() as { article: { status: string } }).article.status).toBe('PENDING_REVIEW');

    // BASIC_ADMIN gets 403 on PATCH status=PUBLISHED and on APPROVE_PUBLISH
    const patchPubRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/articles/${createdArticleId}`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: { status: 'PUBLISHED' },
    });
    expect(patchPubRes.statusCode).toBe(403);

    const selfApproveRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles/${createdArticleId}/publish-action`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: { action: 'APPROVE_PUBLISH' },
    });
    expect(selfApproveRes.statusCode).toBe(403);

    // ADMIN_MANAGER approves & publishes
    const publishRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles/${createdArticleId}/publish-action`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: { action: 'APPROVE_PUBLISH' },
    });
    expect(publishRes.statusCode).toBe(200);

    // Now visible publicly + in sitemap + cover streams as image/webp
    const pubRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/articles/${createdArticleSlug}`,
    });
    expect(pubRes.statusCode).toBe(200);
    const sitemapRes = await testInject(app, { method: 'GET', url: '/api/public/sitemap-data' });
    expect(sitemapRes.statusCode).toBe(200);
    expect(sitemapRes.body).toContain(createdArticleSlug);

    const imgRes = await testInject(app, { method: 'GET', url: created.coverImageUrl! });
    expect(imgRes.statusCode).toBe(200);
    expect(imgRes.headers['content-type']).toBe('image/webp');
    expect(imgRes.headers['x-content-type-options']).toBe('nosniff');

    // Audit trail check in seo_articles_audit
    const auditRes = await db.query<{ action: string; status: string }>(
      `SELECT action, status FROM seo_articles_audit WHERE entity_id = $1 ORDER BY created_at ASC`,
      [createdArticleId],
    );
    const actions = auditRes.rows.map((r) => r.action);
    expect(actions).toContain('ARTICLE_CREATED');
    expect(actions).toContain('ARTICLE_SUBMITTED_FOR_REVIEW');
    expect(actions).toContain('ARTICLE_PUBLISHED');
    expect(auditRes.rows.every((r) => r.status === 'SUCCESS')).toBe(true);

    // Unpublish hides back to 404
    const unpubRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles/${createdArticleId}/publish-action`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: { action: 'UNPUBLISH' },
    });
    expect(unpubRes.statusCode).toBe(200);
    const afterUnpubRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/articles/${createdArticleSlug}`,
    });
    expect(afterUnpubRes.statusCode).toBe(404);
  });

  it('enforces 5 Master Data screens RBAC, 409 In Use delete guard & system-locked Golongan Obat', async () => {
    // BASIC_ADMIN read-only 200, mutation 403
    const readRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/master-data/manufacturers`,
      headers: { cookie: cookieHeader(basicAdmin.cookies) },
    });
    expect(readRes.statusCode).toBe(200);

    const basicCreateRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/master-data/manufacturers`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: { companyName: 'PT Blocked Admin Pharma', city: 'Jakarta', country: 'Indonesia' },
    });
    expect(basicCreateRes.statusCode).toBe(403);

    // Unknown type 404
    const unknownRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/master-data/invalid-table`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(unknownRes.statusCode).toBe(404);

    // ADMIN_MANAGER creates and updates Manufacturer
    const createMfgRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/master-data/manufacturers`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        companyName: `PT Nusantara Test ${crypto.randomBytes(2).toString('hex')}`,
        city: 'Bandung',
        country: 'Indonesia',
        defaultCpobNotes: 'CPOB-2026',
      },
    });
    expect(createMfgRes.statusCode).toBe(201);
    newMfgId = (createMfgRes.json() as { record: { id: string } }).record.id;

    // Deleting referenced seeded Manufacturer returns 409 IN_USE
    const delRefRes = await testInject(app, {
      method: 'DELETE',
      url: `${adminPrefix}/master-data/manufacturers/${seededMfgId}`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
    });
    expect(delRefRes.statusCode).toBe(409);
    const delRefBody = delRefRes.json() as { error: string; linkedCount: number };
    expect(delRefBody.error).toBe('IN_USE');
    expect(delRefBody.linkedCount).toBeGreaterThan(0);

    // Deleting system-locked drug classification fails 403
    const delClassRes = await testInject(app, {
      method: 'DELETE',
      url: `${adminPrefix}/master-data/drug-classifications/${otcClassId}`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
    });
    expect(delClassRes.statusCode).toBe(403);
  });

  it('validates BPOM NIE, 7 clinical fields, product .webp upload, >=6m batch shelf-life, <=90d deduplicated alert, expired FEFO exclusion & products_audit', async () => {
    // 1. Malformed 12-char BPOM NIE rejects 422
    const badNieRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        name: 'Bad NIE Medicine',
        priceIdr: 15000,
        categoryId: catId,
        classificationId: otcClassId,
        dosageFormId: formId,
        manufacturerId: newMfgId,
        bpomNie: 'DBL123456789',
        bpomIssueDate: '2026-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-2026-01',
        status: 'DRAFT',
      },
    });
    expect(badNieRes.statusCode).toBe(422);

    // 2. Incomplete clinical fields block PUBLISHED (422)
    const missingClinicalRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        name: 'Incomplete Clinical Med',
        priceIdr: 15000,
        categoryId: catId,
        classificationId: otcClassId,
        dosageFormId: formId,
        manufacturerId: newMfgId,
        bpomNie: createdBpomNie,
        bpomIssueDate: '2026-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-2026-02',
        activeIngredients: 'Paracetamol 500mg',
        status: 'PUBLISHED',
      },
    });
    expect(missingClinicalRes.statusCode).toBe(422);

    // 3. Valid SVG product photo rejects 422
    const svgProdMp = buildMultipart(
      {
        name: 'SVG Product Photo Reject',
        priceIdr: '15000',
        categoryId: catId,
        classificationId: otcClassId,
        dosageFormId: formId,
        manufacturerId: newMfgId,
        bpomNie: createdBpomNie,
        bpomIssueDate: '2026-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-2026-03',
        status: 'DRAFT',
      },
      { fieldName: 'photos', filename: 'bad.png', contentType: 'image/png', data: svgBuffer },
    );
    const svgProdRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
        'content-type': svgProdMp.contentType,
      },
      payload: svgProdMp.payload,
    });
    expect(svgProdRes.statusCode).toBe(422);

    // 4. Valid published product with PNG photo -> .webp
    const prodMp = buildMultipart(
      {
        name: 'Wave 110 OTC Tablet',
        slug: createdProductSlug,
        priceIdr: '19000',
        categoryId: catId,
        classificationId: otcClassId,
        dosageFormId: formId,
        manufacturerId: newMfgId,
        bpomNie: createdBpomNie,
        bpomIssueDate: '2026-01-01',
        bpomValidUntil: '2030-01-01',
        cpobCertRef: 'CPOB-2026-110',
        activeIngredients: 'Ascorbic Acid 500mg',
        indications: 'Supports daily immune health.',
        targetSymptoms: 'Fatigue and mild nutritional deficiency.',
        dosageAdministration: '1 tablet daily after meal.',
        contraindications: 'Severe oxalate kidney stones.',
        sideEffects: 'Mild stomach upset.',
        storageConditions: 'Store below 30C in a dry place.',
        status: 'PUBLISHED',
      },
      { fieldName: 'photos', filename: 'prod.png', contentType: 'image/png', data: pngBuffer },
    );
    const prodRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products`,
      headers: {
        cookie: cookieHeader(manager.cookies),
        'x-csrf-token': manager.csrf,
        'content-type': prodMp.contentType,
      },
      payload: prodMp.payload,
    });
    expect(prodRes.statusCode).toBe(201);
    const createdProd = (prodRes.json() as { product: { id: string; imageUrls: string[] } }).product;
    createdProductId = createdProd.id;
    expect(createdProd.imageUrls[0]).toMatch(/^\/api\/public\/media\/products\/[0-9a-f-]+\.webp$/);

    const pKeyRes = await db.query<{ image_media_keys: string[] }>(
      `SELECT image_media_keys FROM products WHERE id = $1`,
      [createdProductId],
    );
    for (const k of pKeyRes.rows[0]?.image_media_keys ?? []) uploadedMediaKeys.push(k);

    const streamRes = await testInject(app, { method: 'GET', url: createdProd.imageUrls[0]! });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.headers['content-type']).toBe('image/webp');

    // 5. Batch with 4-month shelf life (< 6 months) rejects 422
    const shortBatchRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products/${createdProductId}/batches`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        batchLotCode: 'LOT-202601-9901',
        manufactureDate: '2026-01-01',
        expiryDate: '2026-05-01',
        quantity: 20,
      },
    });
    expect(shortBatchRes.statusCode).toBe(422);

    // 6. Batch <=90 days sets EXPIRING_90D / EXPIRING_SOON + deduplicated Inventory Alerts notification
    expiringLotCode = `LOT-202604-${String(Math.floor(1000 + Math.random() * 8999))}`;
    const soonBatchRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products/${createdProductId}/batches`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        batchLotCode: expiringLotCode,
        manufactureDate: addDaysIso(-220),
        expiryDate: addDaysIso(40),
        quantity: 15,
      },
    });
    expect(soonBatchRes.statusCode).toBe(201);
    const soonBatch = (soonBatchRes.json() as { batch: { id: string; alertStatus: string; alertLabel: string } }).batch;
    expiringBatchId = soonBatch.id;
    expect(soonBatch.alertStatus).toBe('EXPIRING_90D');
    expect(soonBatch.alertLabel).toBe('EXPIRING_SOON');

    // Repeat sweep must NOT duplicate Inventory Alerts notification for same batch
    const { sweepBatchExpiryStatuses } = await import('../../src/jobs/expiry-sweeps.js');
    await sweepBatchExpiryStatuses();
    const notifCountRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM notifications WHERE user_id = $1 AND category = 'Inventory Alerts' AND title = $2`,
      [manager.userId, `Batch Expiring <=90d: ${expiringLotCode}`],
    );
    expect(Number(notifCountRes.rows[0]?.cnt ?? 0)).toBe(1);

    // 7. Expired batch (<= today_wib) sets EXPIRED and is excluded from public FEFO stock
    const expLotCode = `LOT-202501-${String(Math.floor(1000 + Math.random() * 8999))}`;
    const expBatchRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/products/${createdProductId}/batches`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        batchLotCode: expLotCode,
        manufactureDate: addDaysIso(-360),
        expiryDate: addDaysIso(-2),
        quantity: 99,
      },
    });
    expect(expBatchRes.statusCode).toBe(201);
    expiredBatchId = (expBatchRes.json() as { batch: { id: string } }).batch.id;

    const pubProdRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/pharmacy/${createdProductSlug}`,
    });
    expect(pubProdRes.statusCode).toBe(200);
    expect((pubProdRes.json() as { availableStock: number }).availableStock).toBe(15);

    // Verify GET [ADMIN]/products list works cleanly with no filters & with expiringSoon=true
    const listAllRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/products`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(listAllRes.statusCode).toBe(200);
    const listAllBody = listAllRes.json() as { items: Array<{ id: string }>; kpis: { expiring90d: number } };
    expect(listAllBody.items.some((p) => p.id === createdProductId)).toBe(true);
    expect(listAllBody.kpis.expiring90d).toBeGreaterThanOrEqual(1);

    const listSoonRes = await testInject(app, {
      method: 'GET',
      url: `${adminPrefix}/products?expiringSoon=true`,
      headers: { cookie: cookieHeader(manager.cookies) },
    });
    expect(listSoonRes.statusCode).toBe(200);

    // products_audit entries exist
    const pAuditRes = await db.query<{ action: string; status: string }>(
      `SELECT action, status FROM products_audit WHERE entity_id = $1`,
      [createdProductId],
    );
    expect(pAuditRes.rows.map((r) => r.action)).toContain('PRODUCT_CREATED');
    expect(pAuditRes.rows.map((r) => r.action)).toContain('BATCH_CREATED');
    expect(pAuditRes.rows.every((r) => r.status === 'SUCCESS')).toBe(true);
  });

  it('enforces OTC_ONLY coupon scope, Manager CRUD & BASIC_ADMIN toggle-only RBAC with coupons_audit', async () => {
    // Non-OTC_ONLY scope rejected 422
    const badScopeRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/coupons`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        code: `${createdCouponCode}BAD`,
        scope: 'ALL_ORDERS',
        discountType: 'PERCENTAGE',
        discountValue: 10,
        maxUses: 10,
      },
    });
    expect(badScopeRes.statusCode).toBe(422);

    // BASIC_ADMIN cannot create coupon (403)
    const basicCreateCpn = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/coupons`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: {
        code: `${createdCouponCode}ADM`,
        scope: 'OTC_ONLY',
        discountType: 'PERCENTAGE',
        discountValue: 10,
        maxUses: 10,
      },
    });
    expect(basicCreateCpn.statusCode).toBe(403);

    // ADMIN_MANAGER creates OTC_ONLY coupon
    const createRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/coupons`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        code: createdCouponCode,
        scope: 'OTC_ONLY',
        discountType: 'PERCENTAGE',
        discountValue: 15,
        maxDiscountIdr: 30000,
        minOtcSpendIdr: 50000,
        maxUses: 50,
        perUserLimit: 1,
        isActive: true,
      },
    });
    expect(createRes.statusCode).toBe(201);
    createdCouponId = (createRes.json() as { coupon: { id: string; scope: string } }).coupon.id;
    expect((createRes.json() as { coupon: { scope: string } }).coupon.scope).toBe('OTC_ONLY');

    // BASIC_ADMIN cannot edit discountValue (403)
    const basicEditRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/coupons/${createdCouponId}`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: { discountValue: 50 },
    });
    expect(basicEditRes.statusCode).toBe(403);

    // BASIC_ADMIN CAN toggle isActive operationally
    const toggleRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/coupons/${createdCouponId}`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: { isActive: false },
    });
    expect(toggleRes.statusCode).toBe(200);
    expect((toggleRes.json() as { coupon: { isActive: boolean } }).coupon.isActive).toBe(false);

    const cAuditRes = await db.query<{ action: string; status: string }>(
      `SELECT action, status FROM coupons_audit WHERE entity_id = $1`,
      [createdCouponId],
    );
    expect(cAuditRes.rows.map((r) => r.action)).toContain('COUPON_CREATED');
    expect(cAuditRes.rows.map((r) => r.action)).toContain('COUPON_TOGGLED');
    expect(cAuditRes.rows.every((r) => r.status === 'SUCCESS')).toBe(true);
  });
});
