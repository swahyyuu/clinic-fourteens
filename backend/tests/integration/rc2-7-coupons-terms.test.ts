import crypto from 'node:crypto';
import dotenv from 'dotenv';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetEnvCacheForTests } from '../../src/config/env.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

if (!process.env.RX_SIGNING_PRIVATE_KEY_V1 || !process.env.RX_SIGNING_PUBLIC_KEY_V1) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.RX_SIGNING_PRIVATE_KEY_V1 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RX_SIGNING_PUBLIC_KEY_V1 = publicKey.export({ type: 'spki', format: 'pem' }).toString();
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  process.env.SESSION_SECRET = crypto.randomBytes(32).toString('base64');
}
if (!process.env.AEAD_MASTER_KEY_V1 || process.env.AEAD_MASTER_KEY_V1.length < 32) {
  process.env.AEAD_MASTER_KEY_V1 = crypto.randomBytes(32).toString('base64');
}
if (!process.env.HMAC_PEPPER_KEY || process.env.HMAC_PEPPER_KEY.length < 32) {
  process.env.HMAC_PEPPER_KEY = crypto.randomBytes(32).toString('base64');
}
process.env.SHOP_ORIGIN = 'http://shop.localhost';
process.env.DOCTOR_ORIGIN = 'http://doctor.localhost';
process.env.OPS_ORIGIN = 'http://ops.localhost';

describe('Wave rc2-7 — Active Public OTC Coupons T&C Endpoint', () => {
  let app: FastifyInstance;
  let adminDb: pg.Client;
  const runId = crypto.randomUUID().slice(0, 8).toUpperCase();
  const codes = {
    active: `RC27ACT${runId}`,
    inactive: `RC27OFF${runId}`,
    expired: `RC27EXP${runId}`,
    future: `RC27FUT${runId}`,
    exhausted: `RC27MAX${runId}`,
  };

  beforeAll(async () => {
    resetEnvCacheForTests();
    const { buildServer } = await import('../../src/server.js');
    app = await buildServer();
    await app.ready();

    adminDb = new Client({
      connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
    });
    await adminDb.connect();

    await adminDb.query(
      `INSERT INTO coupons (code, scope, discount_type, discount_value, max_discount_idr, min_otc_spend_idr, max_uses, used_count, per_user_limit, starts_at, ends_at, is_active)
       VALUES
         ($1, 'OTC_ONLY', 'PERCENTAGE', 12, 30000, 60000, 100, 5, 1, now() - interval '1 day', now() + interval '10 days', true),
         ($2, 'OTC_ONLY', 'FIXED_IDR', 10000, 10000, 50000, 100, 0, 1, now() - interval '1 day', now() + interval '10 days', false),
         ($3, 'OTC_ONLY', 'FIXED_IDR', 10000, 10000, 50000, 100, 0, 1, now() - interval '10 days', now() - interval '1 day', true),
         ($4, 'OTC_ONLY', 'FIXED_IDR', 10000, 10000, 50000, 100, 0, 1, now() + interval '5 days', now() + interval '15 days', true),
         ($5, 'OTC_ONLY', 'FIXED_IDR', 10000, 10000, 50000, 10, 10, 1, now() - interval '1 day', now() + interval '10 days', true)`,
      [codes.active, codes.inactive, codes.expired, codes.future, codes.exhausted],
    );
  });

  afterAll(async () => {
    if (adminDb) {
      await adminDb.query(`DELETE FROM coupons WHERE code = ANY($1::text[])`, [Object.values(codes)]);
      await adminDb.end();
    }
    if (app) {
      await app.close();
    }
  });

  it('returns only active eligible OTC coupons with derived T&C and zero private redemption leakage on shop.localhost', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/public/coupons',
      headers: { host: 'shop.localhost' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: Array<Record<string, unknown>> };
    expect(Array.isArray(body.items)).toBe(true);

    const byCode = new Map(body.items.map((item) => [String(item.code), item]));
    const active = byCode.get(codes.active);
    expect(active).toBeDefined();
    expect(active?.scope).toBe('OTC_ONLY');
    expect(active?.discountType).toBe('PERCENTAGE');
    expect(active?.discountValue).toBe('12');
    expect(active?.minOtcSpendIdr).toBe('60000');
    expect(active?.maxDiscountIdr).toBe('30000');
    expect(active?.usageLimit).toBe(100);
    expect(active?.remainingCount).toBe(95);
    expect(active?.isAvailable).toBe(true);
    expect(active?.perUserLimit).toBe(1);
    expect(String(active?.startsAtWib)).toContain('WIB');
    expect(String(active?.endsAtWib)).toContain('WIB');
    expect(Array.isArray(active?.terms) && active.terms.length >= 4).toBe(true);

    // Must not expose private/internal columns
    expect(active).not.toHaveProperty('redemptions');
    expect(active).not.toHaveProperty('userId');
    expect(active).not.toHaveProperty('auditNotes');

    // Must exclude inactive, expired, future, and exhausted coupons
    expect(byCode.has(codes.inactive)).toBe(false);
    expect(byCode.has(codes.expired)).toBe(false);
    expect(byCode.has(codes.future)).toBe(false);
    expect(byCode.has(codes.exhausted)).toBe(false);
  });

  it('returns uniform 404 when queried on doctor.localhost or ops.localhost', async () => {
    const docRes = await app.inject({
      method: 'GET',
      url: '/api/public/coupons',
      headers: { host: 'doctor.localhost' },
    });
    expect(docRes.statusCode).toBe(404);

    const opsRes = await app.inject({
      method: 'GET',
      url: '/api/public/coupons',
      headers: { host: 'ops.localhost' },
    });
    expect(opsRes.statusCode).toBe(404);
  });
});
