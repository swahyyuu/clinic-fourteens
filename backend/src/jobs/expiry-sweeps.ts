import type { Pool, PoolClient } from 'pg';
import { pool } from '../db/client.js';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

/**
 * Releases reserved_quantity on allocated FEFO batches for an unpaid order,
 * reverts any linked still-valid (< 7d) Path A E-Prescription to ISSUED_SIGNED
 * (or EXPIRED_7D if past expiry), marks PENDING payments EXPIRED, and writes orders_audit.
 * Must be called inside an active transaction that already holds FOR UPDATE on the order row.
 */
export async function expireOrderInTransaction(
  client: PoolClient,
  order: {
    id: string;
    prescription_id: string | null;
    status: string;
    order_ref: string;
  },
  now: Date = new Date(),
  action = 'ORDER_EXPIRED_UNPAID',
  targetStatus: 'PAYMENT_EXPIRED' | 'CANCELLED_UNPAID' = 'PAYMENT_EXPIRED',
  actorId: string | null = null,
  actorRole = 'SYSTEM',
): Promise<boolean> {
  if (order.status !== 'PENDING_PAYMENT') return false;

  const itemsRes = await client.query<{ batch_id: string; quantity: number }>(
    `SELECT batch_id, quantity FROM order_items WHERE order_id = $1 ORDER BY batch_id ASC`,
    [order.id],
  );

  // Release reserved_quantity in deterministic batch_id order to prevent deadlocks
  const qtyByBatch = new Map<string, number>();
  for (const row of itemsRes.rows) {
    qtyByBatch.set(row.batch_id, (qtyByBatch.get(row.batch_id) ?? 0) + row.quantity);
  }
  const sortedBatchIds = [...qtyByBatch.keys()].sort();
  if (sortedBatchIds.length > 0) {
    await client.query(
      `SELECT id FROM product_batches WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
      [sortedBatchIds],
    );
    for (const batchId of sortedBatchIds) {
      const releaseQty = qtyByBatch.get(batchId)!;
      await client.query(
        `UPDATE product_batches
         SET reserved_quantity = GREATEST(reserved_quantity - $2, 0),
             updated_at = now()
         WHERE id = $1`,
        [batchId, releaseQty],
      );
    }
  }

  // Revert linked Path A E-Prescription if still holding for this order
  let rxAfterStatus: string | null = null;
  if (order.prescription_id) {
    const rxRes = await client.query<{ id: string; status: string; expires_at: string | Date }>(
      `SELECT id, status, expires_at FROM e_prescriptions WHERE id = $1 FOR UPDATE`,
      [order.prescription_id],
    );
    const rx = rxRes.rows[0];
    if (rx && (rx.status === 'PENDING_PAYMENT' || rx.status === 'IN_CART_HOLD')) {
      const stillValid = new Date(rx.expires_at).getTime() > now.getTime();
      rxAfterStatus = stillValid ? 'ISSUED_SIGNED' : 'EXPIRED_7D';
      await client.query(`UPDATE e_prescriptions SET status = $2::rx_status_enum WHERE id = $1`, [
        rx.id,
        rxAfterStatus,
      ]);
    }
  }

  await client.query(
    `UPDATE payment_transactions
     SET status = 'EXPIRED'
     WHERE target_type = 'ORDER' AND target_id = $1 AND status IN ('INITIATED', 'PENDING')`,
    [order.id],
  );

  await client.query(
    `UPDATE orders SET status = $2::order_status_enum, updated_at = now() WHERE id = $1`,
    [order.id, targetStatus],
  );

  await client.query(
    `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
     VALUES ($1, $2, $3, $4, 'SUCCESS', $5::jsonb, $6::jsonb, $7::jsonb)`,
    [
      actorId,
      actorRole,
      order.id,
      action,
      JSON.stringify({ status: order.status }),
      JSON.stringify({ status: targetStatus, prescriptionStatus: rxAfterStatus }),
      JSON.stringify({ orderRef: order.order_ref }),
    ],
  );

  return true;
}

/**
 * Lazy-on-read check for a single order inside an active transaction.
 */
export async function sweepSingleOrderIfExpired(
  client: PoolClient,
  orderId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const res = await client.query<{
    id: string;
    prescription_id: string | null;
    status: string;
    order_ref: string;
    payment_expires_at: string | Date | null;
  }>(
    `SELECT id, prescription_id, status, order_ref, payment_expires_at
     FROM orders
     WHERE id = $1
     FOR UPDATE`,
    [orderId],
  );
  const order = res.rows[0];
  if (!order || order.status !== 'PENDING_PAYMENT' || !order.payment_expires_at) {
    return false;
  }
  if (new Date(order.payment_expires_at).getTime() > now.getTime()) {
    return false;
  }
  return expireOrderInTransaction(client, order, now);
}

/**
 * Lazy-on-read check for a single E-Prescription (7-day expiry).
 */
export async function sweepSinglePrescriptionIfExpired(
  db: Queryable,
  prescriptionId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    `UPDATE e_prescriptions
     SET status = 'EXPIRED_7D'
     WHERE id = $1
       AND status IN ('ISSUED_SIGNED', 'PENDING_KYC', 'KYC_BLOCKED', 'IN_CART_HOLD')
       AND expires_at <= $2::timestamptz
     RETURNING id`,
    [prescriptionId, now.toISOString()],
  );
  return res.rows.length > 0;
}

/**
 * Idempotent periodic sweep for all unpaid orders past 24h hold.
 */
export async function sweepExpiredUnpaidOrders(now: Date = new Date()): Promise<number> {
  const client = await pool.connect();
  let expiredCount = 0;
  try {
    await client.query('BEGIN');
    const candidates = await client.query<{
      id: string;
      prescription_id: string | null;
      status: string;
      order_ref: string;
    }>(
      `SELECT id, prescription_id, status, order_ref
       FROM orders
       WHERE status = 'PENDING_PAYMENT'
         AND payment_expires_at IS NOT NULL
         AND payment_expires_at <= $1::timestamptz
       ORDER BY id ASC
       LIMIT 50
       FOR UPDATE SKIP LOCKED`,
      [now.toISOString()],
    );

    for (const order of candidates.rows) {
      const flipped = await expireOrderInTransaction(client, order, now);
      if (flipped) expiredCount++;
    }
    await client.query('COMMIT');
    return expiredCount;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Idempotent periodic sweep for 7-day E-Prescription expiry.
 */
export async function sweepExpiredPrescriptions(now: Date = new Date()): Promise<number> {
  const res = await pool.query<{ id: string }>(
    `UPDATE e_prescriptions
     SET status = 'EXPIRED_7D'
     WHERE status IN ('ISSUED_SIGNED', 'PENDING_KYC', 'KYC_BLOCKED', 'IN_CART_HOLD')
       AND expires_at <= $1::timestamptz
     RETURNING id`,
    [now.toISOString()],
  );
  return res.rows.length;
}

export interface SweepHandle {
  stop: () => void;
}

export function startPeriodicExpirySweeps(options?: {
  intervalMs?: number;
  onError?: (err: unknown) => void;
}): SweepHandle {
  const intervalMs = options?.intervalMs ?? 60_000;
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sweepExpiredUnpaidOrders();
      await sweepExpiredPrescriptions();
    } catch (err) {
      options?.onError?.(err);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref();

  return {
    stop: () => clearInterval(timer),
  };
}
