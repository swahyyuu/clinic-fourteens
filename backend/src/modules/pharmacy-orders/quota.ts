import {
  WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES,
  WEEKLY_QUOTA_WINDOW_DAYS,
} from '@clinic-fourteens/shared';
import type { Pool, PoolClient } from 'pg';

export const WEEKLY_QUOTA_WINDOW_MS = WEEKLY_QUOTA_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export const WEEKLY_QUOTA_EXCEEDED_CODE = 'WEEKLY_QUOTA_EXCEEDED';
export const E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS_CODE = 'E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS';

const PAID_CONSUMING_STATUSES = WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES.filter(
  (s) => s !== 'PENDING_PAYMENT',
);

export interface WeeklyQuotaSnapshot {
  limit: number;
  used: number;
  remaining: number;
  nextAvailableAt: string | null;
}

/**
 * Serializes concurrent cart/checkout quota checks for (userId, productId)
 * inside a DB transaction using users row lock + advisory xact lock.
 */
export async function lockUserForQuota(
  client: PoolClient,
  userId: string,
  productId: string,
): Promise<void> {
  await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
  await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
    `quota:${userId}:${productId}`,
  ]);
}

/**
 * Computes rolling 7-day unit usage for (userId, productId).
 * Counts paid/in-progress orders PLUS active unexpired PENDING_PAYMENT holds.
 * PAYMENT_EXPIRED and CANCELLED_UNPAID release quota automatically.
 * No limit on separate order count — strictly total unit quantity.
 */
export async function computeWeeklyQuotaUsage(
  db: Pick<Pool | PoolClient, 'query'>,
  params: {
    userId: string;
    productId: string;
    limit: number;
    now?: Date;
    requestedQty?: number;
  },
): Promise<WeeklyQuotaSnapshot> {
  const now = params.now ?? new Date();
  const windowStart = new Date(now.getTime() - WEEKLY_QUOTA_WINDOW_MS);

  const res = await db.query<{
    quantity: number;
    created_at: string | Date;
  }>(
    `SELECT oi.quantity, o.created_at
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.user_id = $1
       AND oi.product_id = $2
       AND o.created_at > $3::timestamptz
       AND (
         o.status = ANY($4::order_status_enum[])
         OR (
           o.status = 'PENDING_PAYMENT'
           AND (o.payment_expires_at IS NULL OR o.payment_expires_at > $5::timestamptz)
         )
       )
     ORDER BY o.created_at ASC, o.id ASC`,
    [
      params.userId,
      params.productId,
      windowStart.toISOString(),
      PAID_CONSUMING_STATUSES,
      now.toISOString(),
    ],
  );

  let used = 0;
  for (const row of res.rows) {
    used += Number(row.quantity);
  }

  const remaining = Math.max(0, params.limit - used);
  const requested = params.requestedQty ?? 0;

  let nextAvailableAt: string | null = null;
  if (used >= params.limit || (requested > 0 && used + requested > params.limit)) {
    // Walk oldest orders until enough units roll out of the 7-day window
    const deficit = Math.max(1, used + Math.max(1, requested) - params.limit);
    let freed = 0;
    for (const row of res.rows) {
      freed += Number(row.quantity);
      if (freed >= deficit) {
        const orderCreatedMs = new Date(row.created_at).getTime();
        nextAvailableAt = new Date(orderCreatedMs + WEEKLY_QUOTA_WINDOW_MS).toISOString();
        break;
      }
    }
    if (!nextAvailableAt && res.rows[0]) {
      const oldestMs = new Date(res.rows[0].created_at).getTime();
      nextAvailableAt = new Date(oldestMs + WEEKLY_QUOTA_WINDOW_MS).toISOString();
    }
  }

  return {
    limit: params.limit,
    used,
    remaining,
    nextAvailableAt,
  };
}

export function buildQuotaExceededPayload(
  productName: string,
  quota: WeeklyQuotaSnapshot,
) {
  return {
    error: WEEKLY_QUOTA_EXCEEDED_CODE,
    code: WEEKLY_QUOTA_EXCEEDED_CODE,
    limit: quota.limit,
    used: quota.used,
    remaining: quota.remaining,
    nextAvailableAt: quota.nextAvailableAt,
    message: `Weekly buying limit reached for ${productName} (${quota.used}/${quota.limit} units used in the last 7 days, ${quota.remaining} remaining). Need more? Please book a clinic visit with a licensed doctor.`,
  };
}

export function buildObatTerbatasERxBlockedPayload() {
  return {
    error: E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS_CODE,
    code: E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS_CODE,
    message:
      'E-Prescriptions cannot be attached to or issued for Obat Bebas Terbatas medicines. Weekly buying quota applies directly without E-Rx.',
  };
}

export function bodyAttemptsPrescriptionAttachment(rawBody: unknown): boolean {
  if (!rawBody || typeof rawBody !== 'object') return false;
  const rec = rawBody as Record<string, unknown>;
  const val = rec.prescriptionId ?? rec.prescription_id;
  return val !== undefined && val !== null && String(val).trim() !== '';
}
