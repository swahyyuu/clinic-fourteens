import dotenv from 'dotenv';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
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

describe('Wave rc1-3 nav taxonomy, public articles multi-filter, and admin drug-category tagging', () => {
  let app: FastifyInstance;
  let db: pg.Client;
  let adminPrefix: string;
  let customer: Awaited<ReturnType<typeof loginUser>>;
  let basicAdmin: Awaited<ReturnType<typeof loginUser>>;
  let manager: Awaited<ReturnType<typeof loginUser>>;
  let createdArticleId = '';
  const createdSlug = `rc1-3-test-article-${crypto.randomBytes(3).toString('hex')}`;
  let catDemamId = '';
  let catBatukId = '';
  let managerAuthorId = '';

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

    const cats = await db.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM medicine_categories WHERE slug IN ('demam-nyeri', 'batuk-flu')`,
    );
    catDemamId = cats.rows.find((r) => r.slug === 'demam-nyeri')?.id ?? '';
    catBatukId = cats.rows.find((r) => r.slug === 'batuk-flu')?.id ?? '';
    expect(catDemamId).toBeTruthy();
    expect(catBatukId).toBeTruthy();

    customer = await loginUser(app, 'budi.santoso@clinicfourteens.local');
    basicAdmin = await loginUser(app, 'admin@clinicfourteens.local');
    manager = await loginUser(app, 'manager@clinicfourteens.local');
    managerAuthorId = manager.userId;
  });

  afterAll(async () => {
    if (createdArticleId) {
      await db.query(`DELETE FROM seo_articles_audit WHERE entity_id = $1`, [createdArticleId]);
      await db.query(`DELETE FROM seo_articles WHERE id = $1`, [createdArticleId]);
    }
    await app.close();
    await db.end();
  });

  it('GET /api/public/nav-taxonomy returns live DB drug categories, specialties, article categories, and tags', async () => {
    const res = await testInject(app, { method: 'GET', url: '/api/public/nav-taxonomy' });
    expect(res.statusCode).toBe(200);
    const data = res.json();
    expect(data.drugCategories.length).toBeGreaterThanOrEqual(6);
    expect(data.doctorSpecialties.length).toBeGreaterThanOrEqual(5);
    expect(data.articleCategories.length).toBeGreaterThanOrEqual(1);
    expect(data.articleTags.map((t: { code: string }) => t.code)).toContain('FACT_CHECK');
    expect(data.articleTags.map((t: { code: string }) => t.code)).toContain('DISEASE_TOPIC');
  });

  it('GET /api/public/articles/writers searches distinct published article writers', async () => {
    const allRes = await testInject(app, { method: 'GET', url: '/api/public/articles/writers' });
    expect(allRes.statusCode).toBe(200);
    const allData = allRes.json();
    expect(allData.items.length).toBeGreaterThanOrEqual(1);

    const searchRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/articles/writers?q=Nadia',
    });
    expect(searchRes.statusCode).toBe(200);
    const searchData = searchRes.json();
    expect(searchData.items.length).toBeGreaterThanOrEqual(1);
    expect(
      searchData.items.every((w: { fullName: string }) => w.fullName.toLowerCase().includes('nadia')),
    ).toBe(true);
  });

  it('GET /api/public/articles supports multi-value drugCategory, tag, and writer filtering and rejects invalid Zod inputs', async () => {
    const multiRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/articles?drugCategory=demam-nyeri&drugCategory=batuk-flu&tag=FACT_CHECK',
    });
    expect(multiRes.statusCode).toBe(200);
    const multiData = multiRes.json();
    expect(multiData.drugCategories.length).toBeGreaterThanOrEqual(6);
    expect(multiData.tags.length).toBeGreaterThanOrEqual(2);
    expect(multiData.writers.length).toBeGreaterThanOrEqual(1);
    expect(multiData.items.length).toBeGreaterThanOrEqual(1);
    for (const item of multiData.items) {
      expect(
        item.drugCategories.some(
          (dc: { slug: string; tag: string }) =>
            (dc.slug === 'demam-nyeri' || dc.slug === 'batuk-flu') && dc.tag === 'FACT_CHECK',
        ),
      ).toBe(true);
    }

    const writerRes = await testInject(app, {
      method: 'GET',
      url: `/api/public/articles?writer=${encodeURIComponent(managerAuthorId)}`,
    });
    expect(writerRes.statusCode).toBe(200);
    const writerData = writerRes.json();
    expect(writerData.items.length).toBeGreaterThanOrEqual(1);

    const badSlugRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/articles?drugCategory=INVALID%20SLUG!!',
    });
    expect(badSlugRes.statusCode).toBe(422);

    const badTagRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/articles?tag=NOT_A_TAG',
    });
    expect(badTagRes.statusCode).toBe(422);

    const badWriterRes = await testInject(app, {
      method: 'GET',
      url: '/api/public/articles?writer=not-a-uuid',
    });
    expect(badWriterRes.statusCode).toBe(422);
  });

  it('Admin SEO Editorial POST/PATCH persists article_drug_categories and enforces RBAC & stealth 404 parity', async () => {
    // Stealth 404 parity for wrong prefix
    const stealthRes = await testInject(app, {
      method: 'POST',
      url: '/api/wrong-prefix-rc13/articles',
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: { title: 'Stealth test article title', category: 'Pharmacy & BPOM', bodyHtml: '<p>Stealth content body text.</p>' },
    });
    expect(stealthRes.statusCode).toBe(404);

    // Customer forbidden
    const custRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles`,
      headers: { cookie: cookieHeader(customer.cookies), 'x-csrf-token': customer.csrf },
      payload: {
        title: 'Customer should be blocked from editorial',
        category: 'Pharmacy & BPOM',
        bodyHtml: '<p>Customer forbidden editorial content.</p>',
      },
    });
    expect([403, 404]).toContain(custRes.statusCode);

    // Basic admin creates draft with drugCategoryIds + articleTag
    const createRes = await testInject(app, {
      method: 'POST',
      url: `${adminPrefix}/articles`,
      headers: { cookie: cookieHeader(basicAdmin.cookies), 'x-csrf-token': basicAdmin.csrf },
      payload: {
        title: 'Fact Check: Safe Fever Relief Guidance',
        slug: createdSlug,
        category: 'Pharmacy & BPOM',
        metaDescription: 'Short guide for fever relief fact checking.',
        bodyHtml: '<p>Always read BPOM labels carefully and check expiry dates before taking fever medicine.</p>',
        drugCategoryIds: [catDemamId],
        articleTag: 'FACT_CHECK',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().article;
    createdArticleId = created.id;
    expect(created.status).toBe('DRAFT');
    expect(created.drugCategories).toHaveLength(1);
    expect(created.drugCategories[0].categoryId).toBe(catDemamId);
    expect(created.drugCategories[0].articleTag).toBe('FACT_CHECK');

    // Patch replaces drug categories & tag
    const patchRes = await testInject(app, {
      method: 'PATCH',
      url: `${adminPrefix}/articles/${createdArticleId}`,
      headers: { cookie: cookieHeader(manager.cookies), 'x-csrf-token': manager.csrf },
      payload: {
        drugCategoryIds: [catDemamId, catBatukId],
        articleTag: 'DISEASE_TOPIC',
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = patchRes.json().article;
    expect(patched.drugCategories).toHaveLength(2);
    expect(
      patched.drugCategories.every((d: { articleTag: string }) => d.articleTag === 'DISEASE_TOPIC'),
    ).toBe(true);

    // Verify rows persisted directly in PostgreSQL
    const dbRows = await db.query<{ category_id: string; article_tag: string }>(
      `SELECT category_id, article_tag FROM article_drug_categories WHERE article_id = $1 ORDER BY category_id`,
      [createdArticleId],
    );
    expect(dbRows.rows).toHaveLength(2);
    expect(dbRows.rows.every((r) => r.article_tag === 'DISEASE_TOPIC')).toBe(true);
  });
});
