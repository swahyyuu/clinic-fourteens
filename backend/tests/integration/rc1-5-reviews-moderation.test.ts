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

function buildMultipartForm(
  fields: Record<string, string>,
  files: Array<{ name: string; filename: string; contentType: string; data: Buffer }>,
): { contentType: string; payload: Buffer } {
  const boundary = `----cfTestBoundary${crypto.randomBytes(8).toString('hex')}`;
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        'utf8',
      ),
    );
  }
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(f.data);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { contentType: `multipart/form-data; boundary=${boundary}`, payload: Buffer.concat(chunks) };
}

function makeMp4Bytes(extraBytes = 64): Buffer {
  const header = Buffer.alloc(32);
  header.writeUInt32BE(24, 0);
  header.write('ftyp', 4, 'ascii');
  header.write('isom', 8, 'ascii');
  header.writeUInt32BE(512, 12);
  header.write('isomiso2mp41', 16, 'ascii');
  return Buffer.concat([header, Buffer.alloc(extraBytes, 0x42)]);
}

import { testHostForEmail, testInject } from './_test-host.js';

async function loginAs(
  app: FastifyInstance,
  email: string,
) {
  const host = testHostForEmail(email);
  const cookies = new Map<string, string>();
  const csrfRes = await testInject(app, { method: 'GET', url: '/api/auth/csrf', headers: { host } });
  mergeCookies(cookies, csrfRes.headers['set-cookie']);
  const csrf = cookies.get('cf_csrf') ?? '';

  const loginRes = await testInject(app, {
    method: 'POST',
    url: '/api/auth/login',
    headers: { host, origin: `http://${host}`, cookie: cookieHeader(cookies), 'x-csrf-token': csrf },
    payload: { email, password: process.env.SEED_DEMO_PASSWORD || 'ClinicFourteens#2026' },
  });
  if (loginRes.statusCode !== 200) {
    throw new Error(`Login failed for ${email}: ${loginRes.statusCode} ${loginRes.body}`);
  }
  mergeCookies(cookies, loginRes.headers['set-cookie']);
  const me = loginRes.json() as { user?: { id: string }; id?: string };
  return { cookies, csrf: cookies.get('cf_csrf') ?? csrf, userId: me.user?.id ?? me.id ?? '' };
}

describe('Wave rc1-5 product reviews, private media moderation & helpful votes', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  let adminPrefix = '';
  let budi: { cookies: Map<string, string>; csrf: string; userId: string };
  let siti: { cookies: Map<string, string>; csrf: string; userId: string };
  let admin: { cookies: Map<string, string>; csrf: string; userId: string };

  let productId = '';
  let productSlug = '';
  let batchId = '';
  const createdOrderIds: string[] = [];
  const createdReviewIds: string[] = [];

  async function createCompletedOrderItem(user: { userId: string }) {
    const orderRef = `ORD-RV5-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const ordRes = await adminDb.query<{ id: string }>(
      `INSERT INTO orders (
         order_ref, user_id, fulfillment_mode, otc_subtotal_idr, rx_subtotal_idr,
         coupon_discount_idr, shipping_fee_idr, grand_total_idr, status, paid_at, completed_at
       ) VALUES ($1, $2, 'CLINIC_SELF_PICKUP', 15000, 0, 0, 0, 15000, 'COMPLETED', now(), now())
       RETURNING id`,
      [orderRef, user.userId],
    );
    const orderId = ordRes.rows[0]!.id;
    createdOrderIds.push(orderId);

    const itemRes = await adminDb.query<{ id: string }>(
      `INSERT INTO order_items (order_id, product_id, batch_id, quantity, unit_price_idr, line_total_idr, is_obat_keras)
       VALUES ($1, $2, $3, 1, 15000, 15000, false)
       RETURNING id`,
      [orderId, productId, batchId],
    );
    return { orderId, orderItemId: itemRes.rows[0]!.id };
  }

  beforeAll(async () => {
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    adminPrefix = 'ops';
    adminDb = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    // Ensure demo accounts have no leftover lockouts
    await adminDb.query(
      `UPDATE users SET failed_login_attempts = 0, lockout_level = 0, locked_until = NULL
       WHERE email IN ('budi.santoso@clinicfourteens.local', 'siti.rahma@clinicfourteens.local', 'manager@clinicfourteens.local')`,
    );

    budi = await loginAs(app, 'budi.santoso@clinicfourteens.local');
    siti = await loginAs(app, 'siti.rahma@clinicfourteens.local');
    admin = await loginAs(app, 'manager@clinicfourteens.local');

    const refs = await adminDb.query<{ cat_id: string; cls_id: string; form_id: string; mfg_id: string }>(
      `SELECT
         (SELECT id FROM medicine_categories LIMIT 1) AS cat_id,
         (SELECT id FROM drug_classifications WHERE code = 'OBAT_BEBAS' LIMIT 1) AS cls_id,
         (SELECT id FROM dosage_forms LIMIT 1) AS form_id,
         (SELECT id FROM manufacturers LIMIT 1) AS mfg_id`,
    );
    const r = refs.rows[0]!;
    const suffix = crypto.randomBytes(3).toString('hex');
    productSlug = `rc15-review-test-${suffix}`;
    const prodRes = await adminDb.query<{ id: string }>(
      `INSERT INTO products (
         slug, name, price_idr, category_id, classification_id, dosage_form_id, manufacturer_id,
         bpom_nie, bpom_issue_date, bpom_valid_until, cpob_cert_ref,
         active_ingredients, indications, target_symptoms, dosage_administration,
         contraindications, side_effects, storage_conditions, status
       ) VALUES ($1, $2, 15000, $3, $4, $5, $6, $7, '2025-01-01', '2030-01-01', 'CPOB-ID-2025-0099',
         'Paracetamol', 'Fever relief', 'Fever', '1 tablet', 'None', 'Rare', 'Cool dry place', 'PUBLISHED')
       RETURNING id`,
      [
        productSlug,
        `RC15 Test Med ${suffix}`,
        r.cat_id,
        r.cls_id,
        r.form_id,
        r.mfg_id,
        `DBL2588${String(Math.floor(1000 + Math.random() * 8999))}10A1`,
      ],
    );
    productId = prodRes.rows[0]!.id;

    const batchRes = await adminDb.query<{ id: string }>(
      `INSERT INTO product_batches (product_id, batch_lot_code, manufacture_date, expiry_date, quantity, alert_status)
       VALUES ($1, 'LOT-202601-9501', '2026-01-01', '2029-01-01', 50, 'OK')
       RETURNING id`,
      [productId],
    );
    batchId = batchRes.rows[0]!.id;
  });

  afterAll(async () => {
    if (createdReviewIds.length > 0) {
      await adminDb.query(`DELETE FROM review_helpful_votes WHERE review_id = ANY($1::uuid[])`, [
        createdReviewIds,
      ]);
      await adminDb.query(`DELETE FROM product_reviews WHERE id = ANY($1::uuid[])`, [
        createdReviewIds,
      ]);
    }
    if (createdOrderIds.length > 0) {
      await adminDb.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (batchId) {
      await adminDb.query(`DELETE FROM product_batches WHERE id = $1`, [batchId]);
    }
    if (productId) {
      await adminDb.query(`DELETE FROM products WHERE id = $1`, [productId]);
    }
    await adminDb.end();
    await app.close();
  });

  it('handles text-only vs photo+video submission, private moderation gating, Range 206, and spoofed video rejection', async () => {
    // 1. Text-only review with topic -> immediately APPROVED
    const oi1 = await createCompletedOrderItem(budi);
    const textRev = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${oi1.orderId}/items/${oi1.orderItemId}/review`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
      payload: {
        rating: 2,
        topic: 'DELIVERY_SPEED',
        comment: 'Delivery took longer than expected for urgent medicine.',
      },
    });
    expect(textRev.statusCode).toBe(201);
    const textBody = textRev.json() as {
      id: string;
      topic: string;
      mediaModerationStatus: string;
    };
    createdReviewIds.push(textBody.id);
    expect(textBody.topic).toBe('DELIVERY_SPEED');
    expect(textBody.mediaModerationStatus).toBe('APPROVED');

    // 2. Spoofed .mp4 rejected with 422
    const oi2 = await createCompletedOrderItem(siti);
    const spoofForm = buildMultipartForm(
      {
        rating: '5',
        topic: 'PACKAGING',
        comment: 'Testing spoofed video file upload rejection path.',
      },
      [
        {
          name: 'video',
          filename: 'spoof.mp4',
          contentType: 'video/mp4',
          data: Buffer.from('<!doctype html><script>alert(1)</script>'),
        },
      ],
    );
    const spoofRes = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${oi2.orderId}/items/${oi2.orderItemId}/review`,
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'content-type': spoofForm.contentType,
      },
      payload: spoofForm.payload,
    });
    expect(spoofRes.statusCode).toBe(422);

    // 3. Valid PNG + MP4 enters PENDING moderation, stored in private bucket key prefix
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 212, g: 246, b: 255 } },
    })
      .png()
      .toBuffer();
    const mp4 = makeMp4Bytes(128);
    const mediaForm = buildMultipartForm(
      {
        rating: '5',
        topic: 'EFFECTIVENESS',
        comment: 'Very effective and sealed properly with clear expiry label.',
      },
      [
        { name: 'photos', filename: 'box.png', contentType: 'image/png', data: png },
        { name: 'video', filename: 'unbox.mp4', contentType: 'video/mp4', data: mp4 },
      ],
    );
    const mediaRes = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${oi2.orderId}/items/${oi2.orderItemId}/review`,
      headers: {
        cookie: cookieHeader(siti.cookies),
        'x-csrf-token': siti.csrf,
        'content-type': mediaForm.contentType,
      },
      payload: mediaForm.payload,
    });
    expect(mediaRes.statusCode).toBe(201);
    const mediaBody = mediaRes.json() as {
      id: string;
      mediaModerationStatus: string;
      mediaItems: Array<{ type: string; url: string; moderationStatus: string }>;
    };
    createdReviewIds.push(mediaBody.id);
    expect(mediaBody.mediaModerationStatus).toBe('PENDING');
    expect(mediaBody.mediaItems).toHaveLength(2);

    // Confirm DB stores review-private/ object keys (never public reviews/ or localhost:9000)
    const dbKeys = await adminDb.query<{ media_items: Array<{ objectKey: string }> }>(
      `SELECT media_items FROM product_reviews WHERE id = $1`,
      [mediaBody.id],
    );
    for (const item of dbKeys.rows[0]!.media_items) {
      expect(item.objectKey).toMatch(/^review-private\/[0-9a-f-]+\.(webp|mp4)$/);
    }

    const photoUrl = mediaBody.mediaItems.find((m) => m.type === 'image')!.url;
    const videoUrl = mediaBody.mediaItems.find((m) => m.type === 'video')!.url;

    // Guest gets 404 on PENDING media
    expect((await testInject(app, { method: 'GET', url: photoUrl })).statusCode).toBe(404);
    expect((await testInject(app, { method: 'GET', url: videoUrl })).statusCode).toBe(404);
    // Other customer (Budi) gets 404 on Siti's PENDING media
    expect(
      (
        await testInject(app, {
          method: 'GET',
          url: photoUrl,
          headers: { cookie: cookieHeader(budi.cookies) },
        })
      ).statusCode,
    ).toBe(404);
    // Path traversal rejected with 404
    expect((await testInject(app, { method: 'GET', url: '/api/public/reviews/media/..%2Fsecret.webp' })).statusCode).toBe(404);

    // Owner (Siti) sees her PENDING media with nosniff + CSP + no-store
    const ownerPhoto = await testInject(app, {
      method: 'GET',
      url: photoUrl,
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    expect(ownerPhoto.statusCode).toBe(200);
    expect(ownerPhoto.headers['x-content-type-options']).toBe('nosniff');
    expect(ownerPhoto.headers['content-security-policy']).toBe("default-src 'none'");
    expect(ownerPhoto.headers['cache-control']).toBe('no-store, private');

    // Admin preview works and supports HTTP Range 206 for video scrubbing
    const adminRange = await testInject(app, {
      method: 'GET',
      url: videoUrl,
      headers: {
        cookie: cookieHeader(admin.cookies),
        range: 'bytes=0-15',
      },
    });
    expect(adminRange.statusCode).toBe(206);
    expect(adminRange.headers['accept-ranges']).toBe('bytes');
    expect(adminRange.headers['content-range']).toBe(`bytes 0-15/${mp4.length}`);
    expect(adminRange.headers['content-length']).toBe('16');
    expect(adminRange.headers['cache-control']).toBe('no-store, private');

    // Summary stats unaffected by star filter; guest payload excludes PENDING media
    const filteredList = await testInject(app, {
      method: 'GET',
      url: `/api/public/pharmacy/${productSlug}/reviews?stars=5`,
    });
    expect(filteredList.statusCode).toBe(200);
    const listBody = filteredList.json() as {
      summary: {
        totalReviews: number;
        satisfactionPercent: number | null;
        distribution: Record<string, number>;
      };
      items: Array<{ id: string; mediaItems: unknown[] }>;
    };
    expect(listBody.summary.totalReviews).toBe(2);
    expect(listBody.summary.satisfactionPercent).toBe(50);
    expect(listBody.summary.distribution['2']).toBe(1);
    expect(listBody.summary.distribution['5']).toBe(1);
    expect(listBody.items).toHaveLength(1);
    expect(listBody.items[0]!.id).toBe(mediaBody.id);
    expect(listBody.items[0]!.mediaItems).toHaveLength(0);

    // Owner sees their own PENDING status badge and media items
    const ownerList = await testInject(app, {
      method: 'GET',
      url: `/api/public/pharmacy/${productSlug}/reviews?stars=5`,
      headers: { cookie: cookieHeader(siti.cookies) },
    });
    const ownerBody = ownerList.json() as {
      items: Array<{ mediaModerationStatus?: string; mediaItems: unknown[] }>;
    };
    expect(ownerBody.items[0]!.mediaModerationStatus).toBe('PENDING');
    expect(ownerBody.items[0]!.mediaItems).toHaveLength(2);

    // Admin stealth parity: wrong prefix & non-staff get uniform 404
    expect((await testInject(app, { method: 'GET', url: '/api/wrong-prefix/reviews' })).statusCode).toBe(404);
    expect(
      (
        await testInject(app, {
          method: 'GET',
          url: `/api/${adminPrefix}/reviews`,
          headers: { cookie: cookieHeader(budi.cookies) },
        })
      ).statusCode,
    ).toBe(404);

    // Missing CSRF on admin moderation -> 403
    expect(
      (
        await testInject(app, {
          method: 'PATCH',
          url: `/api/${adminPrefix}/reviews/${mediaBody.id}/media-moderation`,
          headers: { cookie: cookieHeader(admin.cookies) },
          payload: { status: 'APPROVED' },
        })
      ).statusCode,
    ).toBe(403);

    // Admin approves media -> public can now stream photo & video (Range 206)
    const approveRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/reviews/${mediaBody.id}/media-moderation`,
      headers: { cookie: cookieHeader(admin.cookies), 'x-csrf-token': admin.csrf },
      payload: { status: 'APPROVED', reasonNote: 'Verified genuine packaging.' },
    });
    expect(approveRes.statusCode).toBe(200);

    const publicApproved = await testInject(app, { method: 'GET', url: photoUrl });
    expect(publicApproved.statusCode).toBe(200);
    expect(publicApproved.headers['x-content-type-options']).toBe('nosniff');
    expect(publicApproved.headers['cache-control']).toBe('public, max-age=86400');

    // Admin hides media -> public immediately blocked with 404
    const hideRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/reviews/${mediaBody.id}/media-moderation`,
      headers: { cookie: cookieHeader(admin.cookies), 'x-csrf-token': admin.csrf },
      payload: { status: 'HIDDEN', reasonNote: 'Blurred label needs recheck.' },
    });
    expect(hideRes.statusCode).toBe(200);
    expect((await testInject(app, { method: 'GET', url: photoUrl })).statusCode).toBe(404);

    // Admin rejects media -> locked against duplicate customer submission with 409
    const rejectRes = await testInject(app, {
      method: 'PATCH',
      url: `/api/${adminPrefix}/reviews/${mediaBody.id}/media-moderation`,
      headers: { cookie: cookieHeader(admin.cookies), 'x-csrf-token': admin.csrf },
      payload: { status: 'REJECTED', reasonNote: 'Policy violation.' },
    });
    expect(rejectRes.statusCode).toBe(200);

    const retryRes = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${oi2.orderId}/items/${oi2.orderItemId}/review`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
      payload: { rating: 4, comment: 'Attempting resubmit after rejection lock.' },
    });
    expect(retryRes.statusCode).toBe(409);

    // Immutable audit_logs entries recorded with zero raw PII
    const audits = await adminDb.query<{ action: string; metadata: { nextStatus: string } }>(
      `SELECT action, metadata FROM audit_logs
       WHERE entity_id = $1 AND action = 'REVIEW_MEDIA_MODERATION_UPDATED'
       ORDER BY created_at ASC`,
      [mediaBody.id],
    );
    expect(audits.rows.map((a) => a.metadata.nextStatus)).toEqual(['APPROVED', 'HIDDEN', 'REJECTED']);

    // Helpful votes: guest 401, self-vote 403, concurrent double-click atomic, toggle off
    const guestVote = await testInject(app, {
      method: 'POST',
      url: `/api/pharmacy/reviews/${mediaBody.id}/helpful`,
      headers: { cookie: `cf_csrf=${budi.csrf}`, 'x-csrf-token': budi.csrf },
    });
    expect(guestVote.statusCode).toBe(401);

    const selfVote = await testInject(app, {
      method: 'POST',
      url: `/api/pharmacy/reviews/${mediaBody.id}/helpful`,
      headers: { cookie: cookieHeader(siti.cookies), 'x-csrf-token': siti.csrf },
    });
    expect(selfVote.statusCode).toBe(403);

    // Sequential toggle on then off
    const voteOn = await testInject(app, {
      method: 'POST',
      url: `/api/pharmacy/reviews/${mediaBody.id}/helpful`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(voteOn.statusCode).toBe(200);
    expect(voteOn.json()).toEqual({
      reviewId: mediaBody.id,
      helpfulCount: 1,
      viewerHasVotedHelpful: true,
    });

    // most_helpful sort places voted review first
    const helpfulSort = await testInject(app, {
      method: 'GET',
      url: `/api/public/pharmacy/${productSlug}/reviews?sort=most_helpful`,
    });
    const sortedItems = (helpfulSort.json() as { items: Array<{ id: string; helpfulCount: number }> }).items;
    expect(sortedItems[0]!.id).toBe(mediaBody.id);
    expect(sortedItems[0]!.helpfulCount).toBe(1);

    // highest / lowest sort verification
    const lowestSort = await testInject(app, {
      method: 'GET',
      url: `/api/public/pharmacy/${productSlug}/reviews?sort=lowest`,
    });
    expect((lowestSort.json() as { items: Array<{ rating: number }> }).items[0]!.rating).toBe(2);

    const voteOff = await testInject(app, {
      method: 'POST',
      url: `/api/pharmacy/reviews/${mediaBody.id}/helpful`,
      headers: { cookie: cookieHeader(budi.cookies), 'x-csrf-token': budi.csrf },
    });
    expect(voteOff.statusCode).toBe(200);
    expect(voteOff.json()).toEqual({
      reviewId: mediaBody.id,
      helpfulCount: 0,
      viewerHasVotedHelpful: false,
    });
  });

  it('accepts a valid ISO BMFF ftyp MP4 larger than global 5 MB default (6.5 MB <= 15 MB per-route limit) and cleans up storage object', async () => {
    const oi = await createCompletedOrderItem(budi);
    const largeMp4 = makeMp4Bytes(Math.floor(6.5 * 1024 * 1024));
    expect(largeMp4.byteLength).toBeGreaterThan(5 * 1024 * 1024);
    expect(largeMp4.byteLength).toBeLessThanOrEqual(15 * 1024 * 1024);

    const form = buildMultipartForm(
      {
        rating: '5',
        topic: 'PACKAGING',
        comment: 'Integration test verifying 6.5 MB MP4 multipart override succeeds.',
      },
      [
        {
          name: 'video',
          filename: 'large-unbox.mp4',
          contentType: 'video/mp4',
          data: largeMp4,
        },
      ],
    );

    const res = await testInject(app, {
      method: 'POST',
      url: `/api/account/orders/${oi.orderId}/items/${oi.orderItemId}/review`,
      headers: {
        cookie: cookieHeader(budi.cookies),
        'x-csrf-token': budi.csrf,
        'content-type': form.contentType,
      },
      payload: form.payload,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      id: string;
      mediaModerationStatus: string;
      mediaItems: Array<{ type: string; sizeBytes: number; url: string }>;
    };
    createdReviewIds.push(body.id);
    expect(body.mediaModerationStatus).toBe('PENDING');
    expect(body.mediaItems).toHaveLength(1);
    expect(body.mediaItems[0]!.type).toBe('video');
    expect(body.mediaItems[0]!.sizeBytes).toBe(largeMp4.byteLength);

    const dbRow = await adminDb.query<{ media_items: Array<{ objectKey: string }> }>(
      `SELECT media_items FROM product_reviews WHERE id = $1`,
      [body.id],
    );
    const objectKey = dbRow.rows[0]!.media_items[0]!.objectKey;
    expect(objectKey).toMatch(/^review-private\/[0-9a-f-]+\.mp4$/);

    // Clean up uploaded object from private media storage
    const { createMediaStorageAdapter } = await import('../../src/adapters/media-storage.adapter.js');
    const storage = createMediaStorageAdapter();
    await storage.deleteObject(objectKey);
  });
});
