import crypto from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

describe('Wave rc1-2 additive schema migration and idempotent seeds', () => {
  let adminDb: pg.Client;
  let appDb: pg.Client;
  const runId = crypto.randomUUID().slice(0, 8);

  beforeAll(async () => {
    const adminUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    const appUrl = process.env.DATABASE_URL;
    if (!adminUrl || !appUrl) throw new Error('DATABASE_ADMIN_URL and DATABASE_URL are required');
    adminDb = new Client({ connectionString: adminUrl });
    appDb = new Client({ connectionString: appUrl });
    await adminDb.connect();
    await appDb.connect();
  });

  afterAll(async () => {
    await adminDb.end();
    await appDb.end();
  });

  it('creates all Iteration 2 additive tables and columns without dropping Iteration 1 columns', async () => {
    const tables = await adminDb.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const tableSet = new Set(tables.rows.map((r) => r.table_name));
    for (const required of [
      'doctor_experiences',
      'product_specialties',
      'article_drug_categories',
      'specialty_consultation_discounts',
      'doctor_consultation_discounts',
      'review_helpful_votes',
      'pin_login_challenges',
      'audit_logs',
    ]) {
      expect(tableSet.has(required), `missing table ${required}`).toBe(true);
    }

    const colRes = await adminDb.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN ('doctor_profiles','consultation_messages','appointments','consultation_sessions','product_reviews','users')`,
    );
    const hasCol = (table: string, col: string) =>
      colRes.rows.some((r) => r.table_name === table && r.column_name === col);

    expect(hasCol('doctor_profiles', 'show_online_indicator')).toBe(true);
    expect(hasCol('consultation_messages', 'read_at')).toBe(true);
    expect(hasCol('appointments', 'original_fee_idr')).toBe(true);
    expect(hasCol('appointments', 'discount_percent')).toBe(true);
    expect(hasCol('appointments', 'final_fee_idr')).toBe(true);
    expect(hasCol('appointments', 'discount_source')).toBe(true);
    expect(hasCol('consultation_sessions', 'original_fee_idr')).toBe(true);
    expect(hasCol('consultation_sessions', 'discount_percent')).toBe(true);
    expect(hasCol('consultation_sessions', 'final_fee_idr')).toBe(true);
    expect(hasCol('consultation_sessions', 'discount_source')).toBe(true);
    expect(hasCol('product_reviews', 'topic')).toBe(true);
    expect(hasCol('product_reviews', 'media_items')).toBe(true);
    expect(hasCol('product_reviews', 'media_moderation_status')).toBe(true);
    expect(hasCol('product_reviews', 'helpful_count')).toBe(true);
    // Iteration 1 column preserved
    expect(hasCol('product_reviews', 'photo_media_keys')).toBe(true);
    expect(hasCol('users', 'failed_login_attempts')).toBe(true);
    expect(hasCol('users', 'lockout_level')).toBe(true);
    expect(hasCol('users', 'locked_until')).toBe(true);
    expect(hasCol('users', 'last_failed_login_at')).toBe(true);
  });

  it('enforces 0-90 discount CHECK bounds and composite PK uniqueness on join/discount tables', async () => {
    const spec = await adminDb.query<{ id: string }>(`SELECT id FROM doctor_specializations LIMIT 1`);
    const doc = await adminDb.query<{ user_id: string }>(`SELECT user_id FROM doctor_profiles LIMIT 1`);
    const prod = await adminDb.query<{ id: string }>(`SELECT id FROM products LIMIT 1`);
    const specId = spec.rows[0]!.id;
    const docId = doc.rows[0]!.user_id;
    const prodId = prod.rows[0]!.id;

    await expect(
      adminDb.query(
        `INSERT INTO specialty_consultation_discounts (specialty_id, consultation_type, discount_percent)
         VALUES ($1, 'APPOINTMENT', -1)`,
        [specId],
      ),
    ).rejects.toThrow(/check/i);

    await expect(
      adminDb.query(
        `INSERT INTO specialty_consultation_discounts (specialty_id, consultation_type, discount_percent)
         VALUES ($1, 'LIVE_CONSULTATION', 91)`,
        [specId],
      ),
    ).rejects.toThrow(/check/i);

    await expect(
      adminDb.query(
        `INSERT INTO doctor_consultation_discounts (doctor_id, consultation_type, discount_percent)
         VALUES ($1, 'OBAT_KERAS_CONSULTATION', 95)`,
        [docId],
      ),
    ).rejects.toThrow(/check/i);

    await adminDb.query('BEGIN');
    try {
      await adminDb.query(
        `INSERT INTO specialty_consultation_discounts (specialty_id, consultation_type, discount_percent)
         VALUES ($1, 'APPOINTMENT', 90)
         ON CONFLICT (specialty_id, consultation_type) DO UPDATE SET discount_percent = 90`,
        [specId],
      );
      await expect(
        adminDb.query(
          `INSERT INTO specialty_consultation_discounts (specialty_id, consultation_type, discount_percent)
           VALUES ($1, 'APPOINTMENT', 10)`,
          [specId],
        ),
      ).rejects.toThrow(/duplicate|unique/i);
    } finally {
      await adminDb.query('ROLLBACK');
    }

    await adminDb.query('BEGIN');
    try {
      await adminDb.query(
        `INSERT INTO product_specialties (product_id, specialty_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [prodId, specId],
      );
      await expect(
        adminDb.query(`INSERT INTO product_specialties (product_id, specialty_id) VALUES ($1, $2)`, [
          prodId,
          specId,
        ]),
      ).rejects.toThrow(/duplicate|unique/i);
    } finally {
      await adminDb.query('ROLLBACK');
    }

    await expect(
      adminDb.query(
        `INSERT INTO doctor_experiences (doctor_id, institution, role_title, start_year, end_year)
         VALUES ($1, 'RS Uji', 'Doctor', 2022, 2020)`,
        [docId],
      ),
    ).rejects.toThrow(/check/i);
  });

  it('enforces INSERT-only audit_logs privileges for clinic_app', async () => {
    const entityId = crypto.randomUUID();
    const inserted = await appDb.query<{ id: string }>(
      `INSERT INTO audit_logs (entity_id, actor_role, action, status, metadata)
       VALUES ($1, 'CUSTOMER', 'AUTH_LOGIN_LOCKOUT', 'DENIED', $2::jsonb)
       RETURNING id`,
      [entityId, JSON.stringify({ runId, maskedEmail: 't***@example.com' })],
    );
    const id = inserted.rows[0]?.id;
    expect(id).toBeTruthy();

    await expect(appDb.query(`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = $1`, [id])).rejects.toThrow(
      /permission denied/i,
    );
    await expect(appDb.query(`DELETE FROM audit_logs WHERE id = $1`, [id])).rejects.toThrow(
      /permission denied/i,
    );
    await expect(appDb.query(`TRUNCATE TABLE audit_logs`)).rejects.toThrow(/permission denied/i);
  });

  it('seeds GOSEND, GRAB_EXPRESS with MinIO object keys and realistic doctor_experiences idempotently', async () => {
    const couriers = await adminDb.query<{ code: string; logo_slot: string; is_active: boolean }>(
      `SELECT code, logo_slot, is_active FROM courier_services WHERE code IN ('GOSEND', 'GRAB_EXPRESS') ORDER BY code`,
    );
    expect(couriers.rows).toEqual([
      { code: 'GOSEND', logo_slot: 'brand-logo/gosend.webp', is_active: true },
      { code: 'GRAB_EXPRESS', logo_slot: 'brand-logo/grab-express.webp', is_active: true },
    ]);

    const docExp = await adminDb.query<{ doctor_id: string; cnt: string }>(
      `SELECT doctor_id, count(*)::text AS cnt FROM doctor_experiences GROUP BY doctor_id`,
    );
    expect(docExp.rows.length).toBeGreaterThanOrEqual(5);
    for (const row of docExp.rows) {
      expect(Number(row.cnt)).toBeGreaterThanOrEqual(2);
    }

    const dupes = await adminDb.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM (
         SELECT doctor_id, institution, role_title, start_year
         FROM doctor_experiences
         GROUP BY doctor_id, institution, role_title, start_year
         HAVING count(*) > 1
       ) d`,
    );
    expect(Number(dupes.rows[0]?.cnt)).toBe(0);
  });
});
