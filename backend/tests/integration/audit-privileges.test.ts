import dotenv from 'dotenv';
import crypto from 'node:crypto';
import pg from 'pg';
import { describe, expect, it } from 'vitest';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

describe('clinic_app INSERT-only audit table privileges', () => {
  it('allows INSERT and SELECT on orders_audit and blocks DELETE, UPDATE, and TRUNCATE', async () => {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      throw new Error('DATABASE_URL must be set for audit privilege integration test');
    }

    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      const entityId = crypto.randomUUID();
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO orders_audit (entity_id, action, status, metadata)
         VALUES ($1, 'WAVE_0B_VERIFY', 'SUCCESS', '{"source":"vitest"}'::jsonb)
         RETURNING id`,
        [entityId],
      );
      const auditId = inserted.rows[0]?.id;
      expect(auditId).toBeTruthy();

      const selected = await client.query('SELECT id, status FROM orders_audit WHERE id = $1', [auditId]);
      expect(selected.rows[0]?.status).toBe('SUCCESS');

      await expect(client.query('DELETE FROM orders_audit WHERE id = $1', [auditId])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        client.query(`UPDATE orders_audit SET action = 'TAMPERED' WHERE id = $1`, [auditId]),
      ).rejects.toThrow(/permission denied/i);
      await expect(client.query('TRUNCATE TABLE orders_audit')).rejects.toThrow(/permission denied/i);
    } finally {
      await client.end();
    }
  });
});
