import type { Pool, PoolClient } from 'pg';
import { getEnv } from '../config/env.js';
import { pool } from '../db/client.js';
import { getWibClock } from '../modules/public-seo/helpers.js';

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

interface RxReservationItemRow {
  id: string;
  prescribed_qty: number;
  reserved_batch_id: string | null;
  reserved_allocations: Array<{ batchId?: string; quantity?: number }> | null;
}

/**
 * Releases reserved_quantity on every allocated FEFO batch for an E-Prescription
 * (supporting single or multi-batch split allocations cleanly so zero stock leaks!).
 * Must be called inside an active transaction holding FOR UPDATE on the e_prescriptions row.
 */
export async function releasePrescriptionReservationsInTx(
  client: PoolClient,
  prescriptionId: string,
): Promise<number> {
  const itemsRes = await client.query<RxReservationItemRow>(
    `SELECT id, prescribed_qty, reserved_batch_id, reserved_allocations
     FROM e_prescription_items
     WHERE prescription_id = $1
     ORDER BY id ASC`,
    [prescriptionId],
  );

  const qtyByBatch = new Map<string, number>();
  for (const item of itemsRes.rows) {
    const allocations = Array.isArray(item.reserved_allocations)
      ? item.reserved_allocations.filter(
          (a): a is { batchId: string; quantity: number } =>
            typeof a?.batchId === 'string' &&
            typeof a?.quantity === 'number' &&
            a.quantity > 0,
        )
      : [];

    if (allocations.length > 0) {
      for (const alloc of allocations) {
        qtyByBatch.set(alloc.batchId, (qtyByBatch.get(alloc.batchId) ?? 0) + alloc.quantity);
      }
    } else if (item.reserved_batch_id) {
      // Legacy single-batch fallback
      qtyByBatch.set(
        item.reserved_batch_id,
        (qtyByBatch.get(item.reserved_batch_id) ?? 0) + item.prescribed_qty,
      );
    }
  }

  let totalReleased = 0;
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
      totalReleased += releaseQty;
    }
  }

  await client.query(
    `UPDATE e_prescription_items
     SET reserved_batch_id = NULL,
         reserved_allocations = '[]'::jsonb
     WHERE prescription_id = $1`,
    [prescriptionId],
  );

  return totalReleased;
}

const RX_EXPIREABLE_STATUSES = [
  'ISSUED_SIGNED',
  'PENDING_KYC',
  'KYC_BLOCKED',
  'IN_CART_HOLD',
  'ACTIVE_PICKUP',
];

async function expirePrescriptionInTx(
  client: PoolClient,
  rx: { id: string; patient_id: string; pickup_ref_id: string; status: string; expires_at: string | Date },
  now: Date,
): Promise<boolean> {
  if (!RX_EXPIREABLE_STATUSES.includes(rx.status)) return false;
  if (new Date(rx.expires_at).getTime() > now.getTime()) return false;

  const releasedUnits =
    rx.status === 'ACTIVE_PICKUP' ? await releasePrescriptionReservationsInTx(client, rx.id) : 0;

  // Clear any lingering unconsumed online cart lines tied to this expired prescription
  await client.query(`DELETE FROM cart_items WHERE prescription_id = $1`, [rx.id]);

  await client.query(
    `UPDATE e_prescriptions SET status = 'EXPIRED_7D' WHERE id = $1`,
    [rx.id],
  );

  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'Orders', 'E-Prescription expired (7 days)', $2, $3)`,
    [
      rx.patient_id,
      rx.status === 'ACTIVE_PICKUP'
        ? `Pickup slip ${rx.pickup_ref_id} expired after 7 days. Reserved clinic stock has been released with no refund applicable.`
        : `E-Prescription ${rx.pickup_ref_id} expired after 7 days and can no longer be fulfilled.`,
      `/account/prescriptions/${rx.id}`,
    ],
  );

  await client.query(
    `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
     VALUES (NULL, 'SYSTEM', $1, 'E_PRESCRIPTION_EXPIRED_7D', 'SUCCESS', $2::jsonb, $3::jsonb, $4::jsonb)`,
    [
      rx.id,
      JSON.stringify({ status: rx.status }),
      JSON.stringify({ status: 'EXPIRED_7D' }),
      JSON.stringify({
        pickupRefId: rx.pickup_ref_id,
        releasedUnits,
      }),
    ],
  );

  return true;
}

/**
 * Lazy-on-read check for a single E-Prescription (7-day expiry).
 * Acquires FOR UPDATE on e_prescriptions, restores FEFO reservations on ACTIVE_PICKUP,
 * transitions status to EXPIRED_7D, and emits a patient notification atomically.
 */
export async function sweepSinglePrescriptionIfExpired(
  dbOrClient: Queryable,
  prescriptionId: string,
  now: Date = new Date(),
): Promise<boolean> {
  // If caller passed a Pool (no release method), manage our own transaction.
  const isPool =
    typeof (dbOrClient as Pool).connect === 'function' &&
    typeof (dbOrClient as PoolClient).release !== 'function';
  if (isPool) {
    const client = await (dbOrClient as Pool).connect();
    try {
      await client.query('BEGIN');
      const res = await client.query<{
        id: string;
        patient_id: string;
        pickup_ref_id: string;
        status: string;
        expires_at: string | Date;
      }>(
        `SELECT id, patient_id, pickup_ref_id, status, expires_at
         FROM e_prescriptions
         WHERE id = $1
         FOR UPDATE`,
        [prescriptionId],
      );
      const rx = res.rows[0];
      const expired = rx ? await expirePrescriptionInTx(client, rx, now) : false;
      await client.query('COMMIT');
      return expired;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const client = dbOrClient as PoolClient;
  const res = await client.query<{
    id: string;
    patient_id: string;
    pickup_ref_id: string;
    status: string;
    expires_at: string | Date;
  }>(
    `SELECT id, patient_id, pickup_ref_id, status, expires_at
     FROM e_prescriptions
     WHERE id = $1
     FOR UPDATE`,
    [prescriptionId],
  );
  const rx = res.rows[0];
  return rx ? expirePrescriptionInTx(client, rx, now) : false;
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
 * Idempotent periodic sweep for 7-day E-Prescription expiry (including ACTIVE_PICKUP stock release).
 */
export async function sweepExpiredPrescriptions(now: Date = new Date()): Promise<number> {
  const client = await pool.connect();
  let expiredCount = 0;
  try {
    await client.query('BEGIN');
    const candidates = await client.query<{
      id: string;
      patient_id: string;
      pickup_ref_id: string;
      status: string;
      expires_at: string | Date;
    }>(
      `SELECT id, patient_id, pickup_ref_id, status, expires_at
       FROM e_prescriptions
       WHERE status = ANY($1::rx_status_enum[])
         AND expires_at <= $2::timestamptz
       ORDER BY id ASC
       LIMIT 50
       FOR UPDATE SKIP LOCKED`,
      [RX_EXPIREABLE_STATUSES, now.toISOString()],
    );

    for (const rx of candidates.rows) {
      const flipped = await expirePrescriptionInTx(client, rx, now);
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

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ChatLifecycleRow {
  id: string;
  status: string;
  created_at: string | Date;
  consult_end_at: string | Date | null;
  doctor_closed_at: string | Date | null;
  patient_closed_at: string | Date | null;
  has_e_prescription: boolean;
}

/**
 * Evaluates all 3 live-chat time-driven transitions inside an active transaction
 * that already holds FOR UPDATE on the consultation_sessions row:
 *  a) PENDING_PAYMENT > 24h -> EXPIRED_UNPAID (+ expires pending LIVE_CHAT payment_transactions)
 *  b) ACTIVE where now >= consult_end_at -> WRAP_UP (sets wrap_up_at = consult_end_at)
 *  c) DOCTOR_CLOSE_PENDING where now >= doctor_closed_at + 24h -> CLOSED_AUTO_24H
 * Writes immutable metadata-only row to live_chat_audit (zero message text or symptom URLs).
 */
export async function sweepSingleChatInTx(
  client: PoolClient,
  session: ChatLifecycleRow,
  now: Date = new Date(),
): Promise<{ changed: boolean; nextStatus: string }> {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  if (
    session.status === 'PENDING_PAYMENT' &&
    new Date(session.created_at).getTime() + DAY_MS <= nowMs
  ) {
    await client.query(
      `UPDATE payment_transactions
       SET status = 'EXPIRED'
       WHERE target_type = 'LIVE_CHAT' AND target_id = $1 AND status IN ('INITIATED', 'PENDING')`,
      [session.id],
    );
    await client.query(
      `UPDATE consultation_sessions
       SET status = 'EXPIRED_UNPAID', updated_at = now()
       WHERE id = $1`,
      [session.id],
    );
    await client.query(
      `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
       VALUES (NULL, 'SYSTEM', $1, 'CHAT_EXPIRED_UNPAID', 'SUCCESS', $2::jsonb, $3::jsonb, $4::jsonb)`,
      [
        session.id,
        JSON.stringify({ status: session.status }),
        JSON.stringify({ status: 'EXPIRED_UNPAID' }),
        JSON.stringify({ hasEPrescription: session.has_e_prescription }),
      ],
    );
    return { changed: true, nextStatus: 'EXPIRED_UNPAID' };
  }

  if (
    session.status === 'ACTIVE' &&
    session.consult_end_at &&
    new Date(session.consult_end_at).getTime() <= nowMs
  ) {
    const wrapAtIso = new Date(session.consult_end_at).toISOString();
    await client.query(
      `UPDATE consultation_sessions
       SET status = 'WRAP_UP', wrap_up_at = $2::timestamptz, updated_at = now()
       WHERE id = $1`,
      [session.id, wrapAtIso],
    );
    await client.query(
      `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
       VALUES (NULL, 'SYSTEM', $1, 'CHAT_ENTERED_WRAP_UP', 'SUCCESS', $2::jsonb, $3::jsonb, $4::jsonb)`,
      [
        session.id,
        JSON.stringify({ status: session.status }),
        JSON.stringify({ status: 'WRAP_UP', wrapUpAt: wrapAtIso }),
        JSON.stringify({ wrapUpAt: wrapAtIso, hasEPrescription: session.has_e_prescription }),
      ],
    );
    return { changed: true, nextStatus: 'WRAP_UP' };
  }

  if (
    session.status === 'DOCTOR_CLOSE_PENDING' &&
    session.doctor_closed_at &&
    new Date(session.doctor_closed_at).getTime() + DAY_MS <= nowMs
  ) {
    await client.query(
      `UPDATE consultation_sessions
       SET status = 'CLOSED_AUTO_24H',
           closed_at = $2::timestamptz,
           closure_reason = 'CLOSED_AUTO_24H',
           updated_at = now()
       WHERE id = $1`,
      [session.id, nowIso],
    );
    await client.query(
      `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
       VALUES (NULL, 'SYSTEM', $1, 'CHAT_CLOSED_AUTO_24H', 'SUCCESS', $2::jsonb, $3::jsonb, $4::jsonb)`,
      [
        session.id,
        JSON.stringify({ status: session.status }),
        JSON.stringify({ status: 'CLOSED_AUTO_24H', closureReason: 'CLOSED_AUTO_24H' }),
        JSON.stringify({
          doctorClosedFirst: true,
          firstClosedBy: 'DOCTOR',
          doctorClosedAt: new Date(session.doctor_closed_at).toISOString(),
          closedAt: nowIso,
          closureReason: 'CLOSED_AUTO_24H',
          hasEPrescription: session.has_e_prescription,
        }),
      ],
    );
    return { changed: true, nextStatus: 'CLOSED_AUTO_24H' };
  }

  return { changed: false, nextStatus: session.status };
}

/**
 * Lazy-on-read lifecycle check for a single live chat session.
 */
export async function sweepSingleChatIfDue(
  sessionId: string,
  now: Date = new Date(),
): Promise<{ changed: boolean; nextStatus: string | null }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query<ChatLifecycleRow>(
      `SELECT id, status, created_at, consult_end_at, doctor_closed_at, patient_closed_at, has_e_prescription
       FROM consultation_sessions
       WHERE id = $1
       FOR UPDATE`,
      [sessionId],
    );
    const row = res.rows[0];
    if (!row) {
      await client.query('COMMIT');
      return { changed: false, nextStatus: null };
    }
    const result = await sweepSingleChatInTx(client, row, now);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Idempotent periodic sweep for all due live-chat lifecycle transitions.
 */
export async function sweepLiveChatLifecycles(now: Date = new Date()): Promise<number> {
  const client = await pool.connect();
  let changedCount = 0;
  try {
    await client.query('BEGIN');
    const candidates = await client.query<ChatLifecycleRow>(
      `SELECT id, status, created_at, consult_end_at, doctor_closed_at, patient_closed_at, has_e_prescription
       FROM consultation_sessions
       WHERE (status = 'PENDING_PAYMENT' AND created_at <= $1::timestamptz - INTERVAL '24 hours')
          OR (status = 'ACTIVE' AND consult_end_at IS NOT NULL AND consult_end_at <= $1::timestamptz)
          OR (status = 'DOCTOR_CLOSE_PENDING' AND doctor_closed_at IS NOT NULL AND doctor_closed_at <= $1::timestamptz - INTERVAL '24 hours')
       ORDER BY id ASC
       LIMIT 100
       FOR UPDATE SKIP LOCKED`,
      [now.toISOString()],
    );
    for (const row of candidates.rows) {
      const outcome = await sweepSingleChatInTx(client, row, now);
      if (outcome.changed) changedCount++;
    }
    await client.query('COMMIT');
    return changedCount;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface SweepHandle {
  stop: () => void;
}

/**
 * Transitions an AWAITING_PAYMENT_24H appointment past payment_expires_at to EXPIRED_UNPAID
 * (freeing the 30-min slot automatically via partial unique index), marks pending payment_transactions
 * EXPIRED, and notifies both patient and doctor under Appointments category.
 * Caller must hold an open transaction.
 */
export async function sweepSingleAppointmentIfExpiredInTx(
  client: PoolClient,
  appointmentId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const res = await client.query<{
    id: string;
    appointment_ref: string;
    patient_id: string;
    doctor_id: string;
    status: string;
    payment_expires_at: string | Date | null;
  }>(
    `SELECT id, appointment_ref, patient_id, doctor_id, status, payment_expires_at
     FROM appointments
     WHERE id = $1
     FOR UPDATE`,
    [appointmentId],
  );
  const appt = res.rows[0];
  if (!appt || appt.status !== 'AWAITING_PAYMENT_24H' || !appt.payment_expires_at) {
    return false;
  }
  if (new Date(appt.payment_expires_at).getTime() > now.getTime()) {
    return false;
  }

  await client.query(
    `UPDATE appointments
     SET status = 'EXPIRED_UNPAID', updated_at = now()
     WHERE id = $1`,
    [appt.id],
  );

  await client.query(
    `UPDATE payment_transactions
     SET status = 'EXPIRED'
     WHERE target_type = 'APPOINTMENT' AND target_id = $1 AND status IN ('INITIATED', 'PENDING')`,
    [appt.id],
  );

  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'Appointments', $2, $3, $4)`,
    [
      appt.patient_id,
      `Appointment Hold Expired (${appt.appointment_ref})`,
      'Your 24-hour payment window expired and the 30-minute clinic slot has been released.',
      `/account/appointments/${appt.id}`,
    ],
  );
  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'Appointments', $2, $3, $4)`,
    [
      appt.doctor_id,
      `Appointment Hold Released (${appt.appointment_ref})`,
      'The patient did not complete payment within 24 hours. The 30-minute slot is bookable again.',
      '/doctor/workspace/calendar',
    ],
  );

  return true;
}

/**
 * Idempotent periodic sweep for all AWAITING_PAYMENT_24H appointments past payment_expires_at.
 */
export async function sweepExpiredAppointments(now: Date = new Date()): Promise<number> {
  const client = await pool.connect();
  let expiredCount = 0;
  try {
    await client.query('BEGIN');
    const candidates = await client.query<{ id: string }>(
      `SELECT id
       FROM appointments
       WHERE status = 'AWAITING_PAYMENT_24H'
         AND payment_expires_at IS NOT NULL
         AND payment_expires_at <= $1::timestamptz
       ORDER BY id ASC
       LIMIT 50
       FOR UPDATE SKIP LOCKED`,
      [now.toISOString()],
    );
    for (const row of candidates.rows) {
      const flipped = await sweepSingleAppointmentIfExpiredInTx(client, row.id, now);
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
 * Idempotent batch expiry & <=90d alert sweep.
 * - Marks batches with expiry_date <= today_wib as EXPIRED (excluded from FEFO stock)
 * - Flags batches with today_wib < expiry_date <= today_wib + 90 days as EXPIRING_90D
 * - Resets batches beyond 90 days back to OK
 * - Inserts deduplicated Inventory Alerts notifications for active staff
 */
export async function sweepBatchExpiryStatuses(now: Date = new Date()): Promise<{
  expiredUpdated: number;
  expiringSoonUpdated: number;
  alertsInserted: number;
}> {
  const todayWib = getWibClock(now).dateIso;
  const soonDate = new Date(`${todayWib}T00:00:00.000Z`);
  soonDate.setUTCDate(soonDate.getUTCDate() + 90);
  const soonCutoff = soonDate.toISOString().slice(0, 10);

  const [expiredRes, soonRes] = await Promise.all([
    pool.query<{ id: string }>(
      `UPDATE product_batches
       SET alert_status = 'EXPIRED', updated_at = now()
       WHERE expiry_date <= $1::date
         AND alert_status <> 'EXPIRED'
       RETURNING id`,
      [todayWib],
    ),
    pool.query<{ id: string }>(
      `UPDATE product_batches
       SET alert_status = 'EXPIRING_90D', updated_at = now()
       WHERE expiry_date > $1::date
         AND expiry_date <= $2::date
         AND alert_status <> 'EXPIRING_90D'
       RETURNING id`,
      [todayWib, soonCutoff],
    ),
  ]);

  await pool.query(
    `UPDATE product_batches
     SET alert_status = 'OK', updated_at = now()
     WHERE expiry_date > $1::date
       AND alert_status <> 'OK'`,
    [soonCutoff],
  );

  // Deduplicated Inventory Alerts notifications for stocked <=90d batches
  const flaggedRes = await pool.query<{
    id: string;
    batch_lot_code: string;
    expiry_date: string | Date;
    quantity: number;
    product_name: string;
  }>(
    `SELECT b.id, b.batch_lot_code, b.expiry_date, b.quantity, p.name AS product_name
     FROM product_batches b
     JOIN products p ON p.id = b.product_id
     WHERE b.quantity > 0
       AND b.expiry_date > $1::date
       AND b.expiry_date <= $2::date`,
    [todayWib, soonCutoff],
  );

  let alertsInserted = 0;
  if (flaggedRes.rows.length > 0) {
    const staffRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE role IN ('BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
    );
    const adminPrefix = getEnv().ADMIN_ROUTE_PREFIX;
    const targetUrl = `/${adminPrefix}/products?expiringSoon=true`;

    for (const batch of flaggedRes.rows) {
      const expStr =
        typeof batch.expiry_date === 'string'
          ? batch.expiry_date.slice(0, 10)
          : batch.expiry_date.toISOString().slice(0, 10);
      const title = `Batch Expiring <=90d: ${batch.batch_lot_code}`;
      const body = `${batch.product_name} (${batch.batch_lot_code}) expires on ${expStr} (${batch.quantity} units remaining). Prioritize FEFO fulfillment.`;
      for (const staff of staffRes.rows) {
        const insRes = await pool.query<{ id: string }>(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           SELECT $1, 'Inventory Alerts', $2, $3, $4
           WHERE NOT EXISTS (
             SELECT 1 FROM notifications
             WHERE user_id = $1
               AND category = 'Inventory Alerts'
               AND title = $2
           )
           RETURNING id`,
          [staff.id, title, body, targetUrl],
        );
        if (insRes.rows[0]) alertsInserted++;
      }
    }
  }

  return {
    expiredUpdated: expiredRes.rowCount ?? 0,
    expiringSoonUpdated: soonRes.rowCount ?? 0,
    alertsInserted,
  };
}

/**
 * Idempotent doctor SIP <= 90d expiry alert sweep (FR-72).
 * Emits deduplicated 'Staff & SIP' notifications to active ADMIN_MANAGER/DEVELOPER staff
 * and a deduplicated 'System' notification to the affected doctor.
 */
export async function sweepDoctorSipExpiryAlerts(now: Date = new Date()): Promise<{
  flaggedDoctors: number;
  alertsInserted: number;
}> {
  const todayWib = getWibClock(now).dateIso;
  const soonDate = new Date(`${todayWib}T00:00:00.000Z`);
  soonDate.setUTCDate(soonDate.getUTCDate() + 90);
  const soonCutoff = soonDate.toISOString().slice(0, 10);

  const flaggedRes = await pool.query<{
    user_id: string;
    full_name: string;
    sip_number: string;
    sip_expiry_date: string | Date;
  }>(
    `SELECT dp.user_id, u.full_name, dp.sip_number, dp.sip_expiry_date
     FROM doctor_profiles dp
     JOIN users u ON u.id = dp.user_id
     WHERE u.role = 'DOCTOR'
       AND u.status = 'ACTIVE'
       AND dp.sip_expiry_date <= $1::date`,
    [soonCutoff],
  );

  let alertsInserted = 0;
  if (flaggedRes.rows.length > 0) {
    const staffRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE role IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
    );
    const adminPrefix = getEnv().ADMIN_ROUTE_PREFIX;
    const staffTargetUrl = `/${adminPrefix}/staff?sipExpiringSoon=true`;

    for (const doc of flaggedRes.rows) {
      const expStr =
        typeof doc.sip_expiry_date === 'string'
          ? doc.sip_expiry_date.slice(0, 10)
          : doc.sip_expiry_date.toISOString().slice(0, 10);
      const staffTitle = `Doctor SIP Expiring <=90d: ${doc.sip_number}`;
      const staffBody = `${doc.full_name} (SIP ${doc.sip_number}) expires on ${expStr}. Upload a renewed .pdf SIP credential promptly.`;
      for (const staff of staffRes.rows) {
        const insRes = await pool.query<{ id: string }>(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           SELECT $1, 'Staff & SIP', $2, $3, $4
           WHERE NOT EXISTS (
             SELECT 1 FROM notifications
             WHERE user_id = $1
               AND category = 'Staff & SIP'
               AND title = $2
           )
           RETURNING id`,
          [staff.id, staffTitle, staffBody, staffTargetUrl],
        );
        if (insRes.rows[0]) alertsInserted++;
      }

      const docTitle = `SIP Credential Expiring Soon (${doc.sip_number})`;
      const docBody = `Your Clinic Fourteens SIP (${doc.sip_number}) expires on ${expStr}. Please submit your renewed .pdf SIP to Clinic Management.`;
      const docIns = await pool.query<{ id: string }>(
        `INSERT INTO notifications (user_id, category, title, body, target_url)
         SELECT $1, 'System', $2, $3, '/doctor/workspace/notifications'
         WHERE NOT EXISTS (
           SELECT 1 FROM notifications
           WHERE user_id = $1
             AND category = 'System'
             AND title = $2
         )
         RETURNING id`,
        [doc.user_id, docTitle, docBody],
      );
      if (docIns.rows[0]) alertsInserted++;
    }
  }

  return {
    flaggedDoctors: flaggedRes.rows.length,
    alertsInserted,
  };
}

/**
 * Idempotent sweep closing expired 15-minute PII Request sessions (FR-73).
 * Lazy read guards also enforce hard 403 whenever expires_at <= now().
 */
export async function sweepExpiredPiiRequests(now: Date = new Date()): Promise<number> {
  const res = await pool.query<{ id: string }>(
    `UPDATE pii_requests
     SET closed_at = expires_at
     WHERE closed_at IS NULL
       AND expires_at <= $1::timestamptz
     RETURNING id`,
    [now.toISOString()],
  );
  return res.rowCount ?? 0;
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
      await sweepLiveChatLifecycles();
      await sweepExpiredAppointments();
      await sweepBatchExpiryStatuses();
      await sweepDoctorSipExpiryAlerts();
      await sweepExpiredPiiRequests();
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
