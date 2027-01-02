import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import {
  MAX_MEDIA_BYTES,
  MAX_REVIEW_PHOTOS,
  MAX_REVIEW_VIDEOS,
  MAX_REVIEW_VIDEO_BYTES,
  PAYMENT_METHODS,
  accountOrdersQuerySchema,
  reviewTopicSchema,
  type DrugClassification,
  type FulfillmentMode,
  type PaymentMethod,
  type ReviewMediaStatus,
  type ReviewTopic,
} from '@clinic-fourteens/shared';
import { z } from 'zod';
import {
  createCourierFulfillmentAdapter,
  fromDbFulfillmentMode,
  type CourierServiceOverride,
} from '../../adapters/courier-fulfillment.adapter.js';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import {
  createPaymentGatewayAdapter,
  validateCardInput,
} from '../../adapters/payment-gateway.adapter.js';
import { createPrescriptionSignerAdapter } from '../../adapters/prescription-signer.adapter.js';
import { pool } from '../../db/client.js';
import {
  expireOrderInTransaction,
  sweepExpiredUnpaidOrders,
  sweepSingleOrderIfExpired,
} from '../../jobs/expiry-sweeps.js';
import {
  requireIdempotencyKey,
  storeIdempotencyResponse,
} from '../../security/idempotency.js';
import {
  inferReviewMediaContentType,
  parseHttpRangeHeader,
  sanitizeAndConvertToWebp,
  validateReviewVideo,
} from '../../security/media.js';
import {
  isStaffRole,
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { getWibClock } from '../public-seo/helpers.js';
import { settleAppointmentPaymentInTx } from '../appointments/settlement.js';
import { settleLiveChatPaymentInTx } from '../live-chat/settlement.js';
import {
  calculateCartTotalsAndCoupon,
  formatDateOnly,
  type CouponEvaluationInput,
} from './helpers.js';
import {
  bodyAttemptsPrescriptionAttachment,
  buildObatTerbatasERxBlockedPayload,
  buildQuotaExceededPayload,
  computeWeeklyQuotaUsage,
  lockUserForQuota,
} from './quota.js';

const uuidSchema = z.string().uuid();
const fulfillmentOptionSchema = z.enum([
  'REGULAR_COURIER',
  'INSTANT_SAMEDAY',
  'GOSEND',
  'GRAB_EXPRESS',
  'CLINIC_SELF_PICKUP',
]);
const paymentMethodSchema = z.enum(PAYMENT_METHODS);

const shippingRatesBodySchema = z
  .object({
    addressId: uuidSchema.optional(),
  })
  .strict();

const createOrderBodySchema = z
  .object({
    fulfillmentMode: fulfillmentOptionSchema,
    addressId: uuidSchema.optional(),
    paymentMethod: paymentMethodSchema,
  })
  .strict();

const confirmPaymentBodySchema = z
  .object({
    cardNumber: z.string().max(32).optional(),
    cardExpiry: z.string().max(10).optional(),
    cardCvv: z.string().max(6).optional(),
  })
  .strict()
  .optional();

const webhookBodySchema = z
  .object({
    eventId: z.string().trim().min(3).max(128),
    paymentId: uuidSchema,
    status: z.enum(['PAID', 'FAILED']),
  })
  .strict();

const ORDER_HOLD_MS = 24 * 60 * 60 * 1000;
const REVIEW_MEDIA_KEY_RE = /^[0-9a-f-]+\.(webp|mp4|webm|mov)$/;

function checkCsrf(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!verifyRequestOriginAndCsrf(req)) {
    setNoStoreHeaders(reply);
    void reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'Security verification failed. Refresh the page and try again.',
    });
    return false;
  }
  return true;
}

async function requireAuth(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  const ctx = await loadSessionContext(req);
  if (!ctx) {
    setNoStoreHeaders(reply);
    void reply.code(401).send({
      error: 'UNAUTHENTICATED',
      message: 'Please sign in to continue',
    });
    return null;
  }
  return ctx;
}

function generateOrderRef(now: Date): string {
  const datePart = getWibClock(now).dateIso.replaceAll('-', '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ORD-${datePart}-${rand}`;
}

export function sanitizeReviewComment(raw: string): string {
  const noTags = raw.replace(/<[^>]*>/g, '');
  let out = '';
  for (let i = 0; i < noTags.length; i++) {
    const code = noTags.charCodeAt(i);
    const isUnsafeControl =
      (code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127;
    if (!isUnsafeControl) out += noTags[i];
  }
  return out.trim();
}

function maskRecipientAddress(addr: {
  label: string;
  recipient_name: string;
  recipient_phone: string;
  province: string | null;
  city: string | null;
  district: string | null;
  postal_code: string | null;
  street_address: string;
  courier_notes: string | null;
}) {
  const phone = addr.recipient_phone;
  const maskedPhone =
    phone.length > 7 ? `${phone.slice(0, 4)}****${phone.slice(-3)}` : '****';
  return {
    label: addr.label,
    recipientName: addr.recipient_name,
    maskedPhone,
    province: addr.province ?? '',
    city: addr.city ?? '',
    district: addr.district ?? '',
    postalCode: addr.postal_code?.trim() ?? '',
    streetSummary:
      addr.street_address.length > 40
        ? `${addr.street_address.slice(0, 32)}...`
        : addr.street_address,
    courierNotes: addr.courier_notes ?? null,
  };
}

export type SettlementOutcome =
  | { kind: 'SETTLED'; orderId: string; orderRef: string; orderStatus: string }
  | { kind: 'RECONCILIATION_ALERT'; orderId: string; orderRef: string; orderStatus: string }
  | { kind: 'ALREADY_PAID'; orderId: string; orderRef: string }
  | { kind: 'NOT_SETTLEABLE'; status: string; message: string };

/**
 * Shared atomic settlement helper used by both POST /api/payments/:id/confirm
 * and verified HMAC POST /api/webhooks/payments.
 */
export async function settleOrderPaymentInTx(
  client: PoolClient,
  params: {
    paymentTxId: string;
    actorId: string | null;
    actorRole: string;
    providerEventId?: string;
    source: 'USER_CONFIRM' | 'WEBHOOK';
    now?: Date;
  },
): Promise<SettlementOutcome> {
  const now = params.now ?? new Date();

  const payRes = await client.query<{
    id: string;
    target_type: string;
    target_id: string;
    user_id: string;
    method: PaymentMethod;
    amount_idr: string;
    status: string;
    provider_event_id: string | null;
  }>(
    `SELECT id, target_type, target_id, user_id, method, amount_idr::text, status, provider_event_id
     FROM payment_transactions
     WHERE id = $1
     FOR UPDATE`,
    [params.paymentTxId],
  );
  const pay = payRes.rows[0];
  if (!pay || pay.target_type !== 'ORDER') {
    return { kind: 'NOT_SETTLEABLE', status: 'NOT_FOUND', message: 'Payment not found.' };
  }

  const orderRes = await client.query<{
    id: string;
    order_ref: string;
    user_id: string;
    prescription_id: string | null;
    coupon_id: string | null;
    coupon_discount_idr: string;
    status: string;
    payment_expires_at: string | Date | null;
  }>(
    `SELECT id, order_ref, user_id, prescription_id, coupon_id, coupon_discount_idr::text,
            status, payment_expires_at
     FROM orders
     WHERE id = $1
     FOR UPDATE`,
    [pay.target_id],
  );
  const order = orderRes.rows[0];
  if (!order) {
    return { kind: 'NOT_SETTLEABLE', status: 'NOT_FOUND', message: 'Order not found.' };
  }

  if (pay.status === 'PAID' || ['PAID_PROCESSING', 'PACKING', 'SHIPPED', 'READY_FOR_PICKUP', 'DELIVERED', 'COLLECTED', 'COMPLETED'].includes(order.status)) {
    return { kind: 'ALREADY_PAID', orderId: order.id, orderRef: order.order_ref };
  }

  // Late callback reconciliation after unpaid expiry or cancellation (zero auto-refund)
  if (order.status === 'PAYMENT_EXPIRED' || order.status === 'CANCELLED_UNPAID') {
    if (params.source === 'WEBHOOK') {
      if (params.providerEventId && !pay.provider_event_id) {
        await client.query(
          `UPDATE payment_transactions SET provider_event_id = $2 WHERE id = $1`,
          [pay.id, params.providerEventId],
        );
      }
      await client.query(
        `INSERT INTO payment_reconciliation_alerts (payment_tx_id, target_type, target_id, reason, status)
         VALUES ($1, 'ORDER', $2, $3, 'OPEN')`,
        [
          pay.id,
          order.id,
          `Verified payment callback arrived after order transitioned to ${order.status}`,
        ],
      );
      await client.query(
        `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'LATE_PAYMENT_RECONCILIATION_ALERT', 'CONFLICT', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          params.actorId,
          params.actorRole,
          order.id,
          JSON.stringify({ orderStatus: order.status, paymentStatus: pay.status }),
          JSON.stringify({ alertCreated: true }),
          JSON.stringify({
            orderRef: order.order_ref,
            paymentTxId: pay.id,
            providerEventId: params.providerEventId ?? null,
          }),
        ],
      );
      const staffRes = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE role IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
      );
      for (const staff of staffRes.rows) {
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'RECONCILIATION', $2, $3, $4)`,
          [
            staff.id,
            'Late Payment Reconciliation Alert',
            `Verified payment arrived for ${order.order_ref} after status became ${order.status}. Review manually.`,
            null,
          ],
        );
      }
      return {
        kind: 'RECONCILIATION_ALERT',
        orderId: order.id,
        orderRef: order.order_ref,
        orderStatus: order.status,
      };
    }

    return {
      kind: 'NOT_SETTLEABLE',
      status: order.status,
      message: `This order is no longer awaiting payment (${order.status}).`,
    };
  }

  if (order.status !== 'PENDING_PAYMENT') {
    return {
      kind: 'NOT_SETTLEABLE',
      status: order.status,
      message: `Order cannot be paid in status ${order.status}.`,
    };
  }

  // On user confirm, enforce lazy 24h expiry before settling
  if (
    params.source === 'USER_CONFIRM' &&
    order.payment_expires_at &&
    new Date(order.payment_expires_at).getTime() <= now.getTime()
  ) {
    await expireOrderInTransaction(client, order, now);
    return {
      kind: 'NOT_SETTLEABLE',
      status: 'PAYMENT_EXPIRED',
      message: 'The 24-hour payment hold for this order has expired.',
    };
  }

  // 1. Deduct FEFO quantity & reserved_quantity in deterministic batch_id order
  const itemsRes = await client.query<{ batch_id: string; quantity: number }>(
    `SELECT batch_id, quantity FROM order_items WHERE order_id = $1 ORDER BY batch_id ASC`,
    [order.id],
  );
  const qtyByBatch = new Map<string, number>();
  for (const row of itemsRes.rows) {
    qtyByBatch.set(row.batch_id, (qtyByBatch.get(row.batch_id) ?? 0) + row.quantity);
  }
  const sortedBatchIds = [...qtyByBatch.keys()].sort();
  if (sortedBatchIds.length > 0) {
    const lockedBatches = await client.query<{
      id: string;
      quantity: number;
      reserved_quantity: number;
    }>(
      `SELECT id, quantity, reserved_quantity
       FROM product_batches
       WHERE id = ANY($1::uuid[])
       ORDER BY id ASC
       FOR UPDATE`,
      [sortedBatchIds],
    );
    for (const batch of lockedBatches.rows) {
      const deductQty = qtyByBatch.get(batch.id) ?? 0;
      if (batch.quantity < deductQty || batch.reserved_quantity < deductQty) {
        throw new Error(`FEFO_RESERVATION_MISMATCH:${batch.id}`);
      }
      await client.query(
        `UPDATE product_batches
         SET quantity = quantity - $2,
             reserved_quantity = reserved_quantity - $2,
             updated_at = now()
         WHERE id = $1`,
        [batch.id, deductQty],
      );
    }
  }

  // 2. Lock & redeem coupon (if used) + write coupons_audit
  if (order.coupon_id) {
    const cRes = await client.query<{
      id: string;
      code: string;
      used_count: number;
      max_uses: number;
    }>(`SELECT id, code, used_count, max_uses FROM coupons WHERE id = $1 FOR UPDATE`, [
      order.coupon_id,
    ]);
    const coupon = cRes.rows[0];
    if (!coupon || coupon.used_count >= coupon.max_uses) {
      return {
        kind: 'NOT_SETTLEABLE',
        status: 'COUPON_EXHAUSTED',
        message: 'Coupon usage limit was reached before payment settled.',
      };
    }
    await client.query(`UPDATE coupons SET used_count = used_count + 1 WHERE id = $1`, [
      coupon.id,
    ]);
    await client.query(
      `INSERT INTO coupon_redemptions (coupon_id, user_id, order_id, discount_idr)
       VALUES ($1, $2, $3, $4::bigint)`,
      [coupon.id, order.user_id, order.id, order.coupon_discount_idr],
    );
    await client.query(
      `INSERT INTO coupons_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
       VALUES ($1, $2, $3, 'COUPON_REDEEMED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
      [
        params.actorId,
        params.actorRole,
        coupon.id,
        JSON.stringify({ usedCount: coupon.used_count }),
        JSON.stringify({ usedCount: coupon.used_count + 1 }),
        JSON.stringify({ orderId: order.id, orderRef: order.order_ref, code: coupon.code }),
      ],
    );
  }

  // 3. Transition Path A E-Prescription permanently to CONSUMED_ONLINE (blocking Path B)
  if (order.prescription_id) {
    const rxRes = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM e_prescriptions WHERE id = $1 FOR UPDATE`,
      [order.prescription_id],
    );
    const rx = rxRes.rows[0];
    if (rx && ['PENDING_PAYMENT', 'ISSUED_SIGNED', 'IN_CART_HOLD'].includes(rx.status)) {
      await client.query(
        `UPDATE e_prescriptions
         SET status = 'CONSUMED_ONLINE', redeemed_at = $2::timestamptz, redeemed_by = $3
         WHERE id = $1`,
        [rx.id, now.toISOString(), order.user_id],
      );
    }
  }

  // 4. Transition payment & order -> PAID / PAID_PROCESSING
  await client.query(
    `UPDATE payment_transactions
     SET status = 'PAID',
         paid_at = $2::timestamptz,
         provider_event_id = COALESCE($3, provider_event_id)
     WHERE id = $1`,
    [pay.id, now.toISOString(), params.providerEventId ?? null],
  );
  await client.query(
    `UPDATE orders
     SET status = 'PAID_PROCESSING',
         paid_at = $2::timestamptz,
         updated_at = now()
     WHERE id = $1`,
    [order.id, now.toISOString()],
  );

  // 5. Write orders_audit & customer notification atomically
  await client.query(
    `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
     VALUES ($1, $2, $3, $4, 'SUCCESS', $5::jsonb, $6::jsonb, $7::jsonb)`,
    [
      params.actorId,
      params.actorRole,
      order.id,
      params.source === 'WEBHOOK' ? 'ORDER_PAID_WEBHOOK' : 'ORDER_PAID_CONFIRMED',
      JSON.stringify({ status: order.status, paymentStatus: pay.status }),
      JSON.stringify({ status: 'PAID_PROCESSING', paymentStatus: 'PAID' }),
      JSON.stringify({
        orderRef: order.order_ref,
        paymentTxId: pay.id,
        method: pay.method,
        providerEventId: params.providerEventId ?? null,
      }),
    ],
  );

  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'ORDERS', $2, $3, $4)`,
    [
      order.user_id,
      `Order ${order.order_ref} Paid`,
      'Your payment is confirmed and your pharmacy order is now being processed.',
      `/account/orders/${order.id}`,
    ],
  );

  return {
    kind: 'SETTLED',
    orderId: order.id,
    orderRef: order.order_ref,
    orderStatus: 'PAID_PROCESSING',
  };
}

export async function checkoutOrdersRoutes(app: FastifyInstance) {
  const courier = createCourierFulfillmentAdapter();
  const paymentGateway = createPaymentGatewayAdapter();
  const signer = createPrescriptionSignerAdapter();
  const storage = createMediaStorageAdapter();

  async function loadCourierOverrides(db: Pick<PoolClient, 'query'>): Promise<CourierServiceOverride[]> {
    const res = await db.query<{
      code: string;
      display_name: string;
      fulfillment_mode: FulfillmentMode;
      base_rate_idr: string;
      eta_label: string;
      logo_slot: string;
      is_active: boolean;
    }>(
      `SELECT code, display_name, fulfillment_mode, base_rate_idr::text, eta_label, logo_slot, is_active
       FROM courier_services
       WHERE code IN ('GOSEND', 'GRAB_EXPRESS')`,
    );
    return res.rows.map((r) => ({
      code: r.code,
      displayName: r.display_name,
      fulfillmentMode: r.fulfillment_mode,
      baseRateIdr: BigInt(r.base_rate_idr),
      etaLabel: r.eta_label,
      logoSlot: r.logo_slot,
      isActive: r.is_active,
    }));
  }

  // -------------------------------------------------------------------------
  // 1. Shipping Rates Calculator (FR-22)
  // -------------------------------------------------------------------------
  app.post('/api/checkout/shipping-rates', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = shippingRatesBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Invalid shipping rate request.',
      });
    }

    let postalCode: string | null = null;
    if (parsed.data.addressId) {
      const addrRes = await pool.query<{ postal_code: string | null }>(
        `SELECT postal_code FROM user_addresses WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [parsed.data.addressId, ctx.userId],
      );
      const addr = addrRes.rows[0];
      if (!addr) return sendUniformNotFound(reply);
      postalCode = addr.postal_code?.trim() ?? null;
    }

    const courierOverrides = await loadCourierOverrides(pool);
    const rates = await courier.computeRates({ postalCode, courierOverrides });
    return reply.code(200).send({
      postalCode,
      options: rates.map((r) => ({
        code: r.code,
        providerSlot: r.providerSlot,
        courierCode: r.courierCode,
        logoObjectKey: r.logoObjectKey ?? null,
        label: r.label,
        description: r.description,
        etaLabel: r.etaLabel,
        feeIdr: r.feeIdr.toString(),
        available: r.available,
        unavailableReason: r.unavailableReason,
      })),
    });
  });

  // -------------------------------------------------------------------------
  // 2. Deterministic FEFO Order Creation (FR-23, Idempotency-Key required)
  // -------------------------------------------------------------------------
  app.post(
    '/api/checkout/orders',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const idemp = await requireIdempotencyKey(req, reply, ctx.userId);
      if (!idemp) return;

      const attemptsRx = bodyAttemptsPrescriptionAttachment(req.body);
      const parsed = createOrderBodySchema.safeParse(req.body);
      if (!parsed.success && !attemptsRx) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid checkout payload.',
        });
      }

      // If caller tried passing prescriptionId in checkout body and cart has Obat Bebas Terbatas, return 422 anti-bypass
      if (attemptsRx) {
        const hasTerbatasRes = await pool.query<{ id: string }>(
          `SELECT ci.id
           FROM cart_items ci
           JOIN carts c ON c.id = ci.cart_id
           JOIN products p ON p.id = ci.product_id
           JOIN drug_classifications dc ON dc.id = p.classification_id
           WHERE c.user_id = $1 AND dc.code = 'OBAT_BEBAS_TERBATAS'
           LIMIT 1`,
          [ctx.userId],
        );
        if (hasTerbatasRes.rows.length > 0) {
          return reply.code(422).send(buildObatTerbatasERxBlockedPayload());
        }
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error?.issues[0]?.message ?? 'Invalid checkout payload.',
        });
      }

      const { fulfillmentMode, addressId, paymentMethod } = parsed.data!;
      if (fulfillmentMode !== 'CLINIC_SELF_PICKUP' && !addressId) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Select a saved delivery address for courier delivery.',
        });
      }

      const now = new Date();
      const todayWib = getWibClock(now).dateIso;
      const expiresAt = new Date(now.getTime() + ORDER_HOLD_MS);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Verify shipping address ownership & compute server-side shipping fee
        let shippingSnapshot: Record<string, unknown> | null = null;
        let postalCode: string | null = null;
        if (fulfillmentMode !== 'CLINIC_SELF_PICKUP' && addressId) {
          const addrRes = await client.query<{
            id: string;
            label: string;
            recipient_name: string;
            recipient_phone: string;
            province: string | null;
            city: string | null;
            district: string | null;
            postal_code: string | null;
            street_address: string;
            courier_notes: string | null;
          }>(
            `SELECT id, label, recipient_name, recipient_phone, province, city, district,
                    postal_code, street_address, courier_notes
             FROM user_addresses
             WHERE id = $1 AND user_id = $2
             LIMIT 1`,
            [addressId, ctx.userId],
          );
          const addr = addrRes.rows[0];
          if (!addr) {
            await client.query('ROLLBACK');
            return sendUniformNotFound(reply);
          }
          postalCode = addr.postal_code?.trim() ?? null;
          shippingSnapshot = maskRecipientAddress(addr);
        } else {
          shippingSnapshot = {
            label: 'Clinic Fourteens Counter',
            streetSummary: 'Jl. Sudirman No. 14, Jakarta Selatan (08:00-20:00 WIB)',
          };
        }

        const courierOverrides = await loadCourierOverrides(client);
        const rates = await courier.computeRates({ postalCode, courierOverrides });
        const chosenRate = rates.find((r) => r.code === fulfillmentMode);
        if (!chosenRate || !chosenRate.available) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message:
              chosenRate?.unavailableReason ??
              'Selected fulfillment option is not available for this address.',
          });
        }

        // Lock user's cart
        const cartRes = await client.query<{ id: string; coupon_id: string | null }>(
          `SELECT id, coupon_id FROM carts WHERE user_id = $1 FOR UPDATE`,
          [ctx.userId],
        );
        const cart = cartRes.rows[0];
        if (!cart) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Your shopping cart is empty.',
          });
        }

        const cartItemsRes = await client.query<{
          id: string;
          product_id: string;
          product_name: string;
          price_idr: string;
          quantity: number;
          prescription_id: string | null;
          is_rx_locked: boolean;
          product_status: string;
          class_code: DrugClassification;
          weekly_max_qty_per_account: number | null;
        }>(
          `SELECT
             ci.id, ci.product_id, p.name AS product_name, p.price_idr::text, ci.quantity,
             ci.prescription_id, ci.is_rx_locked, p.status AS product_status,
             dc.code AS class_code, p.weekly_max_qty_per_account
           FROM cart_items ci
           JOIN products p ON p.id = ci.product_id
           JOIN drug_classifications dc ON dc.id = p.classification_id
           WHERE ci.cart_id = $1
           ORDER BY ci.product_id ASC, ci.id ASC`,
          [cart.id],
        );
        if (cartItemsRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Your shopping cart is empty.',
          });
        }

        // Verify products & attached Path A E-Prescription
        const rxIds = new Set<string>();
        for (const row of cartItemsRes.rows) {
          if (row.product_status !== 'PUBLISHED') {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: `${row.product_name} is no longer available.`,
            });
          }
          if (row.class_code === 'OBAT_BEBAS_TERBATAS' && row.prescription_id) {
            await client.query('ROLLBACK');
            return reply.code(422).send(buildObatTerbatasERxBlockedPayload());
          }
          if (row.class_code === 'OBAT_KERAS' && !row.prescription_id) {
            await client.query('ROLLBACK');
            return reply.code(403).send({
              error: 'OBAT_KERAS_REQUIRES_RX',
              message:
                'Obat Keras requires a valid doctor-signed E-Prescription before checkout.',
            });
          }
          if (row.prescription_id) rxIds.add(row.prescription_id);
        }

        if (rxIds.size > 1) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Checkout supports at most 1 signed E-Prescription per order.',
          });
        }

        const linkedRxId = [...rxIds][0] ?? null;
        if (linkedRxId) {
          const rxRes = await client.query<{
            id: string;
            patient_id: string;
            has_obat_keras: boolean;
            canonical_snapshot: Record<string, unknown>;
            signature_ed25519: string;
            status: string;
            expires_at: string | Date;
            kyc_verified_at: string | Date | null;
          }>(
            `SELECT id, patient_id, has_obat_keras, canonical_snapshot, signature_ed25519,
                    status, expires_at, kyc_verified_at
             FROM e_prescriptions
             WHERE id = $1
             FOR UPDATE`,
            [linkedRxId],
          );
          const rx = rxRes.rows[0];
          if (!rx || rx.patient_id !== ctx.userId) {
            await client.query('ROLLBACK');
            return sendUniformNotFound(reply);
          }
          if (new Date(rx.expires_at).getTime() <= now.getTime()) {
            await client.query(`UPDATE e_prescriptions SET status = 'EXPIRED_7D' WHERE id = $1`, [
              rx.id,
            ]);
            await client.query('COMMIT');
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: 'The linked E-Prescription has expired after 7 days.',
            });
          }
          if (rx.status !== 'ISSUED_SIGNED') {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: `Linked E-Prescription cannot be checked out (status: ${rx.status}).`,
            });
          }
          if (!signer.verify(rx.canonical_snapshot, rx.signature_ed25519)) {
            await client.query('ROLLBACK');
            return reply.code(403).send({
              error: 'INVALID_SIGNATURE',
              message: 'E-Prescription digital signature verification failed.',
            });
          }
          if (rx.has_obat_keras && !rx.kyc_verified_at) {
            await client.query('ROLLBACK');
            return reply.code(403).send({
              error: 'KYC_REQUIRED',
              message:
                'Fresh 16-digit KTP NIK re-entry and Face Confirmation are required before Obat Keras checkout.',
            });
          }
          const rxTerbatasRes = await client.query<{ id: string }>(
            `SELECT epi.id
             FROM e_prescription_items epi
             JOIN products p ON p.id = epi.product_id
             JOIN drug_classifications dc ON dc.id = p.classification_id
             WHERE epi.prescription_id = $1 AND dc.code = 'OBAT_BEBAS_TERBATAS'
             LIMIT 1`,
            [rx.id],
          );
          if (rxTerbatasRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return reply.code(422).send(buildObatTerbatasERxBlockedPayload());
          }
        }

        // Re-verify linked coupon strictly against OTC subtotal (FOR UPDATE)
        let couponInput: CouponEvaluationInput | null = null;
        if (cart.coupon_id) {
          const cRes = await client.query<{
            id: string;
            code: string;
            scope: string;
            discount_type: 'PERCENTAGE' | 'FIXED_IDR';
            discount_value: string;
            max_discount_idr: string | null;
            min_otc_spend_idr: string;
            max_uses: number;
            used_count: number;
            per_user_limit: number;
            starts_at: string | Date | null;
            ends_at: string | Date | null;
            is_active: boolean;
          }>(
            `SELECT id, code, scope, discount_type, discount_value::text,
                    max_discount_idr::text, min_otc_spend_idr::text,
                    max_uses, used_count, per_user_limit, starts_at, ends_at, is_active
             FROM coupons WHERE id = $1 FOR UPDATE`,
            [cart.coupon_id],
          );
          const c = cRes.rows[0];
          if (c) {
            const redRes = await client.query<{ cnt: string }>(
              `SELECT COUNT(*)::text AS cnt FROM coupon_redemptions WHERE coupon_id = $1 AND user_id = $2`,
              [c.id, ctx.userId],
            );
            couponInput = {
              id: c.id,
              code: c.code,
              scope: c.scope,
              discountType: c.discount_type,
              discountValue: BigInt(c.discount_value),
              maxDiscountIdr: c.max_discount_idr !== null ? BigInt(c.max_discount_idr) : null,
              minOtcSpendIdr: BigInt(c.min_otc_spend_idr),
              maxUses: c.max_uses,
              usedCount: c.used_count,
              perUserLimit: c.per_user_limit,
              userRedemptions: Number(redRes.rows[0]?.cnt ?? 0),
              startsAt: c.starts_at ? new Date(c.starts_at) : null,
              endsAt: c.ends_at ? new Date(c.ends_at) : null,
              isActive: c.is_active,
            };
          }
        }

        const totals = calculateCartTotalsAndCoupon(
          cartItemsRes.rows.map((r) => ({
            unitPriceIdr: BigInt(r.price_idr),
            quantity: r.quantity,
            isObatKeras: r.class_code === 'OBAT_KERAS',
          })),
          couponInput,
          now,
        );
        if (couponInput && !totals.couponValid) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: totals.couponError ?? 'Applied coupon is no longer valid.',
          });
        }

        // Deterministic FEFO stock reservation across earliest valid batch(es)
        // Sort by product_id ASC to prevent deadlocks across concurrent checkouts
        const requestedByProduct = new Map<string, number>();
        for (const row of cartItemsRes.rows) {
          requestedByProduct.set(
            row.product_id,
            (requestedByProduct.get(row.product_id) ?? 0) + row.quantity,
          );
        }

        const productMeta = new Map(cartItemsRes.rows.map((r) => [r.product_id, r]));
        const orderItemAllocations: Array<{
          productId: string;
          batchId: string;
          quantity: number;
          unitPriceIdr: bigint;
          lineTotalIdr: bigint;
          isObatKeras: boolean;
        }> = [];

        const sortedProductIds = [...requestedByProduct.keys()].sort();
        for (const productId of sortedProductIds) {
          const needed = requestedByProduct.get(productId)!;
          const meta = productMeta.get(productId)!;

          // Enforce rolling 7-day per-account unit quota for OBAT_BEBAS_TERBATAS under FOR UPDATE lock
          if (meta.class_code === 'OBAT_BEBAS_TERBATAS' && meta.weekly_max_qty_per_account !== null) {
            await lockUserForQuota(client, ctx.userId, productId);
            const quota = await computeWeeklyQuotaUsage(client, {
              userId: ctx.userId,
              productId,
              limit: meta.weekly_max_qty_per_account,
              now,
              requestedQty: needed,
            });
            if (quota.used + needed > quota.limit) {
              await client.query('ROLLBACK');
              return reply.code(409).send(buildQuotaExceededPayload(meta.product_name, quota));
            }
          }

          const batchesRes = await client.query<{
            id: string;
            quantity: number;
            reserved_quantity: number;
          }>(
            `SELECT id, quantity, reserved_quantity
             FROM product_batches
             WHERE product_id = $1
               AND expiry_date > $2::date
               AND (quantity - reserved_quantity) > 0
             ORDER BY expiry_date ASC, id ASC
             FOR UPDATE`,
            [productId, todayWib],
          );

          let remaining = needed;
          const unitPrice = BigInt(meta.price_idr);
          const isObatKeras = meta.class_code === 'OBAT_KERAS';

          for (const batch of batchesRes.rows) {
            if (remaining <= 0) break;
            const avail = batch.quantity - batch.reserved_quantity;
            if (avail <= 0) continue;
            const take = Math.min(avail, remaining);
            await client.query(
              `UPDATE product_batches
               SET reserved_quantity = reserved_quantity + $2,
                   updated_at = now()
               WHERE id = $1`,
              [batch.id, take],
            );
            orderItemAllocations.push({
              productId,
              batchId: batch.id,
              quantity: take,
              unitPriceIdr: unitPrice,
              lineTotalIdr: unitPrice * BigInt(take),
              isObatKeras,
            });
            remaining -= take;
          }

          if (remaining > 0) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'OUT_OF_STOCK',
              message: `Insufficient unexpired stock for ${meta.product_name}.`,
            });
          }
        }

        // Transition linked Path A E-Prescription -> PENDING_PAYMENT
        if (linkedRxId) {
          await client.query(
            `UPDATE e_prescriptions SET status = 'PENDING_PAYMENT' WHERE id = $1`,
            [linkedRxId],
          );
        }

        const shippingFeeIdr = chosenRate.feeIdr;
        const grandTotalIdr = totals.grandSubtotalIdr + shippingFeeIdr;
        const orderRef = generateOrderRef(now);
        const trackingNumber = courier.generateTrackingNumber(fulfillmentMode);

        const placedByRole = ctx.role === 'DOCTOR' ? 'DOCTOR' : 'CUSTOMER';
        const orderRes = await client.query<{ id: string }>(
          `INSERT INTO orders (
             order_ref, user_id, prescription_id, fulfillment_mode, courier_code, tracking_number,
             shipping_address_snapshot, otc_subtotal_idr, rx_subtotal_idr, coupon_id,
             coupon_discount_idr, shipping_fee_idr, grand_total_idr, status, payment_expires_at,
             placed_by_role
           ) VALUES ($1,$2,$3,$4::fulfillment_enum,$5,$6,$7::jsonb,$8::bigint,$9::bigint,$10,$11::bigint,$12::bigint,$13::bigint,'PENDING_PAYMENT',$14::timestamptz,$15::user_role_enum)
           RETURNING id`,
          [
            orderRef,
            ctx.userId,
            linkedRxId,
            chosenRate.dbMode,
            chosenRate.courierCode,
            trackingNumber,
            JSON.stringify(shippingSnapshot),
            totals.otcSubtotalIdr.toString(),
            totals.rxSubtotalIdr.toString(),
            couponInput && totals.couponDiscountIdr > 0n ? couponInput.id : null,
            totals.couponDiscountIdr.toString(),
            shippingFeeIdr.toString(),
            grandTotalIdr.toString(),
            expiresAt.toISOString(),
            placedByRole,
          ],
        );
        const orderId = orderRes.rows[0]!.id;

        for (const alloc of orderItemAllocations) {
          await client.query(
            `INSERT INTO order_items (order_id, product_id, batch_id, quantity, unit_price_idr, line_total_idr, is_obat_keras)
             VALUES ($1,$2,$3,$4,$5::bigint,$6::bigint,$7)`,
            [
              orderId,
              alloc.productId,
              alloc.batchId,
              alloc.quantity,
              alloc.unitPriceIdr.toString(),
              alloc.lineTotalIdr.toString(),
              alloc.isObatKeras,
            ],
          );
        }

        const payRes = await client.query<{ id: string }>(
          `INSERT INTO payment_transactions (target_type, target_id, user_id, method, amount_idr, status)
           VALUES ('ORDER', $1, $2, $3::payment_method_enum, $4::bigint, 'PENDING')
           RETURNING id`,
          [orderId, ctx.userId, paymentMethod, grandTotalIdr.toString()],
        );
        const paymentId = payRes.rows[0]!.id;

        await client.query(
          `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, 'ORDER_CREATED', 'SUCCESS', NULL, $4::jsonb, $5::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            orderId,
            JSON.stringify({
              status: 'PENDING_PAYMENT',
              grandTotalIdr: grandTotalIdr.toString(),
              fulfillmentMode,
              paymentMethod,
            }),
            JSON.stringify({ orderRef, paymentId, prescriptionId: linkedRxId }),
          ],
        );

        // Clear cart items & attached coupon inside the same transaction
        await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cart.id]);
        await client.query(`UPDATE carts SET coupon_id = NULL, updated_at = now() WHERE id = $1`, [
          cart.id,
        ]);

        const paymentInstruction = await paymentGateway.createPaymentInstruction({
          paymentId,
          method: paymentMethod,
          amountIdr: grandTotalIdr,
          orderRef,
        });

        const responseBody = {
          order: {
            id: orderId,
            orderRef,
            status: 'PENDING_PAYMENT',
            fulfillmentMode,
            courierCode: chosenRate.courierCode,
            trackingNumber,
            prescriptionId: linkedRxId,
            otcSubtotalIdr: totals.otcSubtotalIdr.toString(),
            rxSubtotalIdr: totals.rxSubtotalIdr.toString(),
            couponDiscountIdr: totals.couponDiscountIdr.toString(),
            shippingFeeIdr: shippingFeeIdr.toString(),
            grandTotalIdr: grandTotalIdr.toString(),
            paymentExpiresAt: expiresAt.toISOString(),
            shippingAddress: shippingSnapshot,
          },
          payment: {
            id: paymentId,
            method: paymentMethod,
            amountIdr: grandTotalIdr.toString(),
            status: 'PENDING',
          },
          paymentInstruction,
        };

        await client.query(
          `INSERT INTO idempotency_keys (actor_id, http_method, route_template, idempotency_key, body_sha256, response_status, response_body, expires_at)
           VALUES ($1, $2, $3, $4::uuid, $5, 201, $6::jsonb, $7::timestamptz)
           ON CONFLICT (actor_id, http_method, route_template, idempotency_key) DO NOTHING`,
          [
            ctx.userId,
            req.method,
            req.routeOptions?.url ?? req.url,
            idemp.key,
            idemp.bodyHash,
            JSON.stringify(responseBody),
            new Date(now.getTime() + ORDER_HOLD_MS).toISOString(),
          ],
        );

        await client.query('COMMIT');
        return reply.code(201).send(responseBody);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // -------------------------------------------------------------------------
  // 3. Payment Confirmation (FR-23, owner + CSRF + Idempotency-Key)
  // -------------------------------------------------------------------------
  app.post(
    '/api/payments/:paymentId/confirm',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { paymentId?: string };
      const parsedId = uuidSchema.safeParse(params.paymentId);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const idemp = await requireIdempotencyKey(req, reply, ctx.userId);
      if (!idemp) return;

      const parsedBody = confirmPaymentBodySchema.safeParse(req.body ?? undefined);
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Invalid payment confirmation payload.',
        });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const ownerRes = await client.query<{
          id: string;
          user_id: string;
          method: PaymentMethod;
          target_type: string;
          target_id: string;
        }>(
          `SELECT id, user_id, method, target_type, target_id FROM payment_transactions WHERE id = $1 LIMIT 1`,
          [parsedId.data],
        );
        const ownerRow = ownerRes.rows[0];
        if (!ownerRow || ownerRow.user_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        // Validate card PAN/expiry/CVV strictly in memory; never persist or log
        if (ownerRow.method === 'CARD') {
          const cardCheck = validateCardInput(
            parsedBody.data?.cardNumber ?? '',
            parsedBody.data?.cardExpiry ?? '',
            parsedBody.data?.cardCvv ?? '',
          );
          if (!cardCheck.valid) {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: cardCheck.reason ?? 'Invalid card details.',
            });
          }
        }

        if (ownerRow.target_type === 'LIVE_CHAT') {
          const chatOutcome = await settleLiveChatPaymentInTx(client, {
            paymentTxId: ownerRow.id,
            actorId: ctx.userId,
            actorRole: ctx.role,
            source: 'USER_CONFIRM',
          });

          if (chatOutcome.kind === 'DOCTOR_BUSY') {
            await client.query('COMMIT');
            return reply.code(409).send({
              error: 'DOCTOR_BUSY_CAP_REACHED',
              message: chatOutcome.message,
              status: 'PAYMENT_FAILED',
            });
          }

          if (chatOutcome.kind === 'NOT_SETTLEABLE') {
            await client.query('COMMIT');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: chatOutcome.message,
              status: chatOutcome.status,
            });
          }

          const chatResponse = {
            confirmed: true,
            targetType: 'LIVE_CHAT',
            outcome: chatOutcome.kind,
            sessionId: chatOutcome.sessionId,
            sessionRef: chatOutcome.sessionRef,
            sessionStatus:
              chatOutcome.kind === 'SETTLED' ? chatOutcome.sessionStatus : 'WAITING_DOCTOR',
          };

          await client.query('COMMIT');
          await storeIdempotencyResponse({
            actorId: ctx.userId,
            httpMethod: req.method,
            routeTemplate: req.routeOptions?.url ?? req.url,
            key: idemp.key,
            bodyHash: idemp.bodyHash,
            responseStatus: 200,
            responseBody: chatResponse,
          });
          return reply.code(200).send(chatResponse);
        }

        if (ownerRow.target_type === 'APPOINTMENT') {
          const apptOutcome = await settleAppointmentPaymentInTx(client, {
            paymentTxId: ownerRow.id,
            actorId: ctx.userId,
            actorRole: ctx.role,
            source: 'USER_CONFIRM',
          });

          if (apptOutcome.kind === 'NOT_SETTLEABLE') {
            await client.query('COMMIT');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: apptOutcome.message,
              status: apptOutcome.status,
            });
          }

          const apptResponse = {
            confirmed: true,
            targetType: 'APPOINTMENT',
            outcome: apptOutcome.kind,
            appointmentId: apptOutcome.appointmentId,
            appointmentRef: apptOutcome.appointmentRef,
            appointmentStatus:
              apptOutcome.kind === 'SETTLED' ? apptOutcome.appointmentStatus : 'CONFIRMED_PAID',
          };

          await client.query('COMMIT');
          await storeIdempotencyResponse({
            actorId: ctx.userId,
            httpMethod: req.method,
            routeTemplate: req.routeOptions?.url ?? req.url,
            key: idemp.key,
            bodyHash: idemp.bodyHash,
            responseStatus: 200,
            responseBody: apptResponse,
          });
          return reply.code(200).send(apptResponse);
        }

        const outcome = await settleOrderPaymentInTx(client, {
          paymentTxId: ownerRow.id,
          actorId: ctx.userId,
          actorRole: ctx.role,
          source: 'USER_CONFIRM',
        });

        if (outcome.kind === 'NOT_SETTLEABLE') {
          await client.query('COMMIT');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: outcome.message,
            status: outcome.status,
          });
        }

        const responseBody = {
          confirmed: true,
          outcome: outcome.kind,
          orderId: outcome.orderId,
          orderRef: outcome.orderRef,
          orderStatus: outcome.kind === 'SETTLED' ? outcome.orderStatus : 'PAID_PROCESSING',
        };

        await client.query('COMMIT');
        await storeIdempotencyResponse({
          actorId: ctx.userId,
          httpMethod: req.method,
          routeTemplate: req.routeOptions?.url ?? req.url,
          key: idemp.key,
          bodyHash: idemp.bodyHash,
          responseStatus: 200,
          responseBody,
        });

        return reply.code(200).send(responseBody);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // -------------------------------------------------------------------------
  // 4. HMAC-SHA256 Payment Webhook & Late-Callback Reconciliation (FR-25)
  // -------------------------------------------------------------------------
  await app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      (_req, body, done) => {
        done(null, body);
      },
    );

    webhookScope.post('/api/webhooks/payments', async (req, reply) => {
      setNoStoreHeaders(reply);
      const rawBody = typeof req.body === 'string' ? req.body : '';
      const signatureHeader =
        typeof req.headers['x-cf-signature'] === 'string'
          ? req.headers['x-cf-signature']
          : undefined;
      const timestampHeader =
        typeof req.headers['x-cf-timestamp'] === 'string'
          ? req.headers['x-cf-timestamp']
          : undefined;

      const validSig = paymentGateway.verifyWebhookSignature({
        rawBody,
        signatureHeader,
        timestampHeader,
      });
      if (!validSig) {
        return reply.code(401).send({
          error: 'UNAUTHORIZED',
          message: 'Invalid or expired webhook signature.',
        });
      }

      let jsonPayload: unknown;
      try {
        jsonPayload = JSON.parse(rawBody);
      } catch {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Malformed webhook JSON payload.',
        });
      }

      const parsed = webhookBodySchema.safeParse(jsonPayload);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Invalid webhook payload fields.',
        });
      }

      const { eventId, paymentId, status } = parsed.data;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const payRes = await client.query<{
          id: string;
          target_type: string;
          method: PaymentMethod;
          provider_event_id: string | null;
        }>(
          `SELECT id, target_type, method, provider_event_id FROM payment_transactions WHERE id = $1 LIMIT 1`,
          [paymentId],
        );
        const pay = payRes.rows[0];
        if (!pay) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Payment not found.' });
        }

        // Deduplicate uniquely by (method, provider_event_id)
        const dupRes = await client.query<{ id: string }>(
          `SELECT id FROM payment_transactions WHERE method = $1::payment_method_enum AND provider_event_id = $2 LIMIT 1`,
          [pay.method, eventId],
        );
        if (dupRes.rows[0]) {
          await client.query('COMMIT');
          return reply.code(200).send({ received: true, deduplicated: true });
        }

        if (status === 'FAILED') {
          await client.query(
            `UPDATE payment_transactions SET status = 'FAILED', provider_event_id = $2 WHERE id = $1 AND status IN ('INITIATED','PENDING')`,
            [pay.id, eventId],
          );
          await client.query('COMMIT');
          return reply.code(200).send({ received: true, outcome: 'FAILED_RECORDED' });
        }

        const outcome =
          pay.target_type === 'LIVE_CHAT'
            ? await settleLiveChatPaymentInTx(client, {
                paymentTxId: pay.id,
                actorId: null,
                actorRole: 'WEBHOOK',
                providerEventId: eventId,
                source: 'WEBHOOK',
              })
            : pay.target_type === 'APPOINTMENT'
              ? await settleAppointmentPaymentInTx(client, {
                  paymentTxId: pay.id,
                  actorId: null,
                  actorRole: 'WEBHOOK',
                  providerEventId: eventId,
                  source: 'WEBHOOK',
                })
              : await settleOrderPaymentInTx(client, {
                  paymentTxId: pay.id,
                  actorId: null,
                  actorRole: 'WEBHOOK',
                  providerEventId: eventId,
                  source: 'WEBHOOK',
                });

        await client.query('COMMIT');
        return reply.code(200).send({
          received: true,
          deduplicated: false,
          outcome: outcome.kind,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    });
  });

  // -------------------------------------------------------------------------
  // 5. Order History, Detail, Unpaid-Only Cancel & Confirm Received (FR-24, FR-26)
  // -------------------------------------------------------------------------
  app.get('/api/account/orders', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = accountOrdersQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid query filters.',
      });
    }

    // Lazy-on-read unpaid expiry sweep
    await sweepExpiredUnpaidOrders();

    const { status, classification, page, pageSize } = parsed.data;
    const conditions = ['o.user_id = $1'];
    const values: unknown[] = [ctx.userId];
    if (status && status.length > 0) {
      values.push(status);
      conditions.push(`o.status::text = ANY($${values.length}::text[])`);
    }
    if (classification && classification.length > 0) {
      values.push(classification);
      conditions.push(
        `EXISTS (
           SELECT 1
           FROM order_items oi_f
           JOIN products p_f ON p_f.id = oi_f.product_id
           JOIN drug_classifications dc_f ON dc_f.id = p_f.classification_id
           WHERE oi_f.order_id = o.id AND dc_f.code::text = ANY($${values.length}::text[])
         )`,
      );
    }

    const whereClause = conditions.join(' AND ');
    const countRes = await pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM orders o WHERE ${whereClause}`,
      values,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);
    const offset = (page - 1) * pageSize;

    const listRes = await pool.query<{
      id: string;
      order_ref: string;
      fulfillment_mode: FulfillmentMode;
      tracking_number: string | null;
      grand_total_idr: string;
      status: string;
      prescription_id: string | null;
      payment_expires_at: string | Date | null;
      paid_at: string | Date | null;
      completed_at: string | Date | null;
      created_at: string | Date;
      item_count: string;
      payment_method: PaymentMethod | null;
    }>(
      `SELECT
         o.id, o.order_ref, o.fulfillment_mode, o.tracking_number, o.grand_total_idr::text,
         o.status, o.prescription_id, o.payment_expires_at, o.paid_at, o.completed_at, o.created_at,
         (SELECT COALESCE(SUM(oi.quantity), 0)::text FROM order_items oi WHERE oi.order_id = o.id) AS item_count,
         (SELECT pt.method FROM payment_transactions pt WHERE pt.target_type = 'ORDER' AND pt.target_id = o.id ORDER BY pt.created_at DESC LIMIT 1) AS payment_method
       FROM orders o
       WHERE ${whereClause}
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, offset],
    );

    return reply.code(200).send({
      items: listRes.rows.map((o) => ({
        id: o.id,
        orderRef: o.order_ref,
        fulfillmentMode: fromDbFulfillmentMode(o.fulfillment_mode),
        trackingNumber: o.tracking_number,
        grandTotalIdr: o.grand_total_idr,
        status: o.status,
        hasPrescription: Boolean(o.prescription_id),
        itemCount: Number(o.item_count ?? 0),
        paymentMethod: o.payment_method,
        paymentExpiresAt: o.payment_expires_at ? new Date(o.payment_expires_at).toISOString() : null,
        paidAt: o.paid_at ? new Date(o.paid_at).toISOString() : null,
        completedAt: o.completed_at ? new Date(o.completed_at).toISOString() : null,
        createdAt: new Date(o.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(o.created_at)).timestampLabel,
      })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  });

  app.get('/api/account/orders/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await sweepSingleOrderIfExpired(client, parsedId.data);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const orderRes = await pool.query<{
      id: string;
      order_ref: string;
      user_id: string;
      prescription_id: string | null;
      fulfillment_mode: FulfillmentMode;
      courier_code: string | null;
      tracking_number: string | null;
      shipping_address_snapshot: Record<string, unknown> | null;
      otc_subtotal_idr: string;
      rx_subtotal_idr: string;
      coupon_discount_idr: string;
      shipping_fee_idr: string;
      grand_total_idr: string;
      status: string;
      payment_expires_at: string | Date | null;
      paid_at: string | Date | null;
      completed_at: string | Date | null;
      created_at: string | Date;
    }>(
      `SELECT id, order_ref, user_id, prescription_id, fulfillment_mode, courier_code,
              tracking_number, shipping_address_snapshot, otc_subtotal_idr::text,
              rx_subtotal_idr::text, coupon_discount_idr::text, shipping_fee_idr::text,
              grand_total_idr::text, status, payment_expires_at, paid_at, completed_at, created_at
       FROM orders
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [parsedId.data, ctx.userId],
    );
    const order = orderRes.rows[0];
    if (!order) return sendUniformNotFound(reply);

    const [itemsRes, payRes] = await Promise.all([
      pool.query<{
        id: string;
        product_id: string;
        slug: string;
        name: string;
        bpom_nie: string;
        batch_lot_code: string;
        expiry_date: string | Date;
        quantity: number;
        unit_price_idr: string;
        line_total_idr: string;
        is_obat_keras: boolean;
        class_code: DrugClassification;
        review_id: string | null;
        review_rating: number | null;
      }>(
        `SELECT
           oi.id, oi.product_id, p.slug, p.name, p.bpom_nie,
           pb.batch_lot_code, pb.expiry_date,
           oi.quantity, oi.unit_price_idr::text, oi.line_total_idr::text, oi.is_obat_keras,
           dc.code AS class_code,
           pr.id AS review_id, pr.rating AS review_rating
         FROM order_items oi
         JOIN products p ON p.id = oi.product_id
         JOIN drug_classifications dc ON dc.id = p.classification_id
         JOIN product_batches pb ON pb.id = oi.batch_id
         LEFT JOIN product_reviews pr ON pr.order_item_id = oi.id
         WHERE oi.order_id = $1
         ORDER BY oi.id ASC`,
        [order.id],
      ),
      pool.query<{
        id: string;
        method: PaymentMethod;
        amount_idr: string;
        status: string;
        paid_at: string | Date | null;
      }>(
        `SELECT id, method, amount_idr::text, status, paid_at
         FROM payment_transactions
         WHERE target_type = 'ORDER' AND target_id = $1
         ORDER BY created_at DESC LIMIT 1`,
        [order.id],
      ),
    ]);

    const payment = payRes.rows[0] ?? null;
    const paymentInstruction =
      payment && order.status === 'PENDING_PAYMENT'
        ? await paymentGateway.createPaymentInstruction({
            paymentId: payment.id,
            method: payment.method,
            amountIdr: BigInt(payment.amount_idr),
            orderRef: order.order_ref,
          })
        : null;

    return reply.code(200).send({
      id: order.id,
      orderRef: order.order_ref,
      prescriptionId: order.prescription_id,
      fulfillmentMode: fromDbFulfillmentMode(order.fulfillment_mode),
      courierCode: order.courier_code,
      trackingNumber: order.tracking_number,
      shippingAddress: order.shipping_address_snapshot,
      otcSubtotalIdr: order.otc_subtotal_idr,
      rxSubtotalIdr: order.rx_subtotal_idr,
      couponDiscountIdr: order.coupon_discount_idr,
      shippingFeeIdr: order.shipping_fee_idr,
      grandTotalIdr: order.grand_total_idr,
      status: order.status,
      canCancelUnpaid: order.status === 'PENDING_PAYMENT',
      canConfirmReceived: order.status === 'DELIVERED' || order.status === 'COLLECTED',
      canReview: order.status === 'COMPLETED',
      paymentExpiresAt: order.payment_expires_at ? new Date(order.payment_expires_at).toISOString() : null,
      paidAt: order.paid_at ? new Date(order.paid_at).toISOString() : null,
      paidAtWib: order.paid_at ? getWibClock(new Date(order.paid_at)).timestampLabel : null,
      completedAt: order.completed_at ? new Date(order.completed_at).toISOString() : null,
      completedAtWib: order.completed_at ? getWibClock(new Date(order.completed_at)).timestampLabel : null,
      createdAt: new Date(order.created_at).toISOString(),
      createdAtWib: getWibClock(new Date(order.created_at)).timestampLabel,
      payment: payment
        ? {
            id: payment.id,
            method: payment.method,
            amountIdr: payment.amount_idr,
            status: payment.status,
            paidAt: payment.paid_at ? new Date(payment.paid_at).toISOString() : null,
          }
        : null,
      paymentInstruction,
      items: itemsRes.rows.map((i) => ({
        id: i.id,
        productId: i.product_id,
        slug: i.slug,
        name: i.name,
        bpomNie: i.bpom_nie.trim(),
        batchLotCode: i.batch_lot_code,
        batchExpiryDate: formatDateOnly(i.expiry_date),
        quantity: i.quantity,
        unitPriceIdr: i.unit_price_idr,
        lineTotalIdr: i.line_total_idr,
        isObatKeras: i.is_obat_keras,
        classificationCode: i.class_code,
        reviewed: Boolean(i.review_id),
        reviewRating: i.review_rating,
      })),
    });
  });

  app.post(
    '/api/account/orders/:id/cancel-unpaid',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query<{
          id: string;
          user_id: string;
          prescription_id: string | null;
          status: string;
          order_ref: string;
          payment_expires_at: string | Date | null;
        }>(
          `SELECT id, user_id, prescription_id, status, order_ref, payment_expires_at
           FROM orders
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );
        const order = res.rows[0];
        if (!order || order.user_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        if (order.status !== 'PENDING_PAYMENT') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'PAID_FINALITY_LOCKED',
            message: 'Only unpaid orders awaiting payment can be cancelled.',
          });
        }

        await expireOrderInTransaction(
          client,
          order,
          new Date(),
          'ORDER_CANCELLED_UNPAID',
          'CANCELLED_UNPAID',
          ctx.userId,
          ctx.role,
        );
        await client.query('COMMIT');
        return reply.code(200).send({
          id: order.id,
          orderRef: order.order_ref,
          status: 'CANCELLED_UNPAID',
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );

  app.post(
    '/api/account/orders/:id/confirm-received',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query<{
          id: string;
          user_id: string;
          order_ref: string;
          status: string;
        }>(`SELECT id, user_id, order_ref, status FROM orders WHERE id = $1 FOR UPDATE`, [
          parsedId.data,
        ]);
        const order = res.rows[0];
        if (!order || order.user_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        if (order.status !== 'DELIVERED' && order.status !== 'COLLECTED') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'Order can only be confirmed received once delivered or collected.',
          });
        }

        const nowIso = new Date().toISOString();
        await client.query(
          `UPDATE orders SET status = 'COMPLETED', completed_at = $2::timestamptz, updated_at = now() WHERE id = $1`,
          [order.id, nowIso],
        );
        await client.query(
          `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, 'ORDER_COMPLETED_CONFIRMED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            order.id,
            JSON.stringify({ status: order.status }),
            JSON.stringify({ status: 'COMPLETED' }),
            JSON.stringify({ orderRef: order.order_ref }),
          ],
        );

        await client.query('COMMIT');
        return reply.code(200).send({
          id: order.id,
          orderRef: order.order_ref,
          status: 'COMPLETED',
          completedAt: nowIso,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // -------------------------------------------------------------------------
  // 6. Verified Product Reviews + Private Photo/Video Moderation Pipeline
  // -------------------------------------------------------------------------
  app.post(
    '/api/account/orders/:id/items/:itemId/review',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string; itemId?: string };
      const parsedOrderId = uuidSchema.safeParse(params.id);
      const parsedItemId = uuidSchema.safeParse(params.itemId);
      if (!parsedOrderId.success || !parsedItemId.success) return sendUniformNotFound(reply);

      let ratingRaw: unknown;
      let commentRaw: unknown;
      let topicRaw: unknown;
      const uploadedPhotos: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
      const uploadedVideos: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];

      if (req.isMultipart()) {
        try {
          for await (const part of req.parts({
            limits: { files: MAX_REVIEW_PHOTOS + MAX_REVIEW_VIDEOS, fileSize: MAX_REVIEW_VIDEO_BYTES },
          })) {
            if (part.type === 'file') {
              const lowerName = (part.filename ?? '').toLowerCase();
              const lowerMime = (part.mimetype ?? '').toLowerCase();
              const isVideoPart =
                part.fieldname === 'video' ||
                part.fieldname === 'videos' ||
                lowerMime.startsWith('video/') ||
                /\.(mp4|webm|mov)$/.test(lowerName);

              const buf = await part.toBuffer();
              if (part.file.truncated) {
                return reply.code(422).send({
                  error: 'INVALID_MEDIA',
                  message: isVideoPart
                    ? 'Video exceeds the 15 MB maximum file size.'
                    : 'Image exceeds the 5 MB maximum file size.',
                });
              }

              if (isVideoPart) {
                if (uploadedVideos.length >= MAX_REVIEW_VIDEOS) {
                  return reply.code(422).send({
                    error: 'VALIDATION_ERROR',
                    message: 'At most 1 video may be attached to a review.',
                  });
                }
                uploadedVideos.push({
                  buffer: buf,
                  filename: part.filename ?? 'video.mp4',
                  mimeType: lowerMime,
                });
              } else {
                if (uploadedPhotos.length >= MAX_REVIEW_PHOTOS) {
                  return reply.code(422).send({
                    error: 'VALIDATION_ERROR',
                    message: 'At most 3 photos may be attached to a review.',
                  });
                }
                uploadedPhotos.push({
                  buffer: buf,
                  filename: part.filename ?? 'photo.jpg',
                  mimeType: lowerMime,
                });
              }
            } else if (part.fieldname === 'rating') {
              ratingRaw = part.value;
            } else if (part.fieldname === 'comment') {
              commentRaw = part.value;
            } else if (part.fieldname === 'topic') {
              topicRaw = part.value;
            }
          }
        } catch {
          return reply.code(422).send({
            error: 'INVALID_MEDIA',
            message: 'Upload at most 3 photos (5 MB each) and 1 video (15 MB max).',
          });
        }
      } else {
        const body = (req.body ?? {}) as Record<string, unknown>;
        ratingRaw = body.rating;
        commentRaw = body.comment;
        topicRaw = body.topic;
      }

      const rating = Number(ratingRaw);
      const comment = sanitizeReviewComment(typeof commentRaw === 'string' ? commentRaw : '');
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Rating must be a whole number between 1 and 5.',
        });
      }
      if (comment.length < 10 || comment.length > 500) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Review comment must be between 10 and 500 characters.',
        });
      }

      let topic: ReviewTopic | null = null;
      if (typeof topicRaw === 'string' && topicRaw.trim().length > 0) {
        const parsedTopic = reviewTopicSchema.safeParse(topicRaw.trim().toUpperCase());
        if (!parsedTopic.success) {
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Invalid review topic.',
          });
        }
        topic = parsedTopic.data;
      }

      // Check ownership, COMPLETED status, and duplicate/locked review BEFORE storing objects
      const preCheck = await pool.query<{
        order_status: string;
        user_id: string;
        existing_review_id: string | null;
        existing_mod_status: ReviewMediaStatus | null;
      }>(
        `SELECT
           o.status AS order_status,
           o.user_id,
           pr.id AS existing_review_id,
           pr.media_moderation_status AS existing_mod_status
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         LEFT JOIN product_reviews pr ON pr.order_item_id = oi.id
         WHERE o.id = $1 AND oi.id = $2
         LIMIT 1`,
        [parsedOrderId.data, parsedItemId.data],
      );
      const pre = preCheck.rows[0];
      if (!pre || pre.user_id !== ctx.userId) {
        return sendUniformNotFound(reply);
      }
      if (pre.order_status !== 'COMPLETED') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'Reviews can only be submitted after the order is marked COMPLETED.',
        });
      }
      if (pre.existing_review_id) {
        const msg =
          pre.existing_mod_status === 'REJECTED'
            ? 'This review was rejected during moderation and is locked. Contact support if needed.'
            : 'A review has already been submitted for this order item.';
        return reply.code(409).send({ error: 'CONFLICT', message: msg });
      }

      // Validate and process uploaded media before starting DB transaction
      const photoMediaKeys: string[] = [];
      const storedObjectKeys: string[] = [];
      const mediaItems: Array<{
        type: 'image' | 'video';
        objectKey: string;
        mimeType: string;
        sizeBytes: number;
        moderationStatus: ReviewMediaStatus;
      }> = [];

      try {
        for (const photo of uploadedPhotos) {
          if (photo.buffer.length > MAX_MEDIA_BYTES) {
            throw new Error('Image exceeds the 5 MB maximum file size.');
          }
          const webp = await sanitizeAndConvertToWebp(photo.buffer, {
            maxInputBytes: MAX_MEDIA_BYTES,
          });
          const key = storage.generatePrivateReviewMediaKey('webp');
          await storage.putObject(key, webp, 'image/webp');
          storedObjectKeys.push(key);
          photoMediaKeys.push(key);
          mediaItems.push({
            type: 'image',
            objectKey: key,
            mimeType: 'image/webp',
            sizeBytes: webp.length,
            moderationStatus: 'PENDING',
          });
        }

        for (const video of uploadedVideos) {
          const validated = validateReviewVideo(video);
          const key = storage.generatePrivateReviewMediaKey(validated.ext);
          await storage.putObject(key, video.buffer, validated.mimeType);
          storedObjectKeys.push(key);
          mediaItems.push({
            type: 'video',
            objectKey: key,
            mimeType: validated.mimeType,
            sizeBytes: validated.sizeBytes,
            moderationStatus: 'PENDING',
          });
        }
      } catch (err) {
        for (const key of storedObjectKeys) await storage.deleteObject(key);
        const msg = err instanceof Error ? err.message : 'Invalid media file';
        return reply.code(422).send({ error: 'INVALID_MEDIA', message: msg });
      }

      const initialModerationStatus: ReviewMediaStatus =
        mediaItems.length > 0 ? 'PENDING' : 'APPROVED';

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const checkRes = await client.query<{
          order_status: string;
          user_id: string;
          product_id: string;
          existing_review_id: string | null;
          existing_mod_status: ReviewMediaStatus | null;
        }>(
          `SELECT
             o.status AS order_status,
             o.user_id,
             oi.product_id,
             pr.id AS existing_review_id,
             pr.media_moderation_status AS existing_mod_status
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           LEFT JOIN product_reviews pr ON pr.order_item_id = oi.id
           WHERE o.id = $1 AND oi.id = $2
           FOR UPDATE OF oi`,
          [parsedOrderId.data, parsedItemId.data],
        );
        const row = checkRes.rows[0];
        if (!row || row.user_id !== ctx.userId) {
          await client.query('ROLLBACK');
          for (const key of storedObjectKeys) await storage.deleteObject(key);
          return sendUniformNotFound(reply);
        }
        if (row.order_status !== 'COMPLETED') {
          await client.query('ROLLBACK');
          for (const key of storedObjectKeys) await storage.deleteObject(key);
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'Reviews can only be submitted after the order is marked COMPLETED.',
          });
        }
        if (row.existing_review_id) {
          await client.query('ROLLBACK');
          for (const key of storedObjectKeys) await storage.deleteObject(key);
          const msg =
            row.existing_mod_status === 'REJECTED'
              ? 'This review was rejected during moderation and is locked. Contact support if needed.'
              : 'A review has already been submitted for this order item.';
          return reply.code(409).send({ error: 'CONFLICT', message: msg });
        }

        const insertRes = await client.query<{ id: string; created_at: string | Date }>(
          `INSERT INTO product_reviews (
             order_item_id, product_id, user_id, rating, comment, topic,
             photo_media_keys, media_items, media_moderation_status
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
           RETURNING id, created_at`,
          [
            parsedItemId.data,
            row.product_id,
            ctx.userId,
            rating,
            comment,
            topic,
            JSON.stringify(photoMediaKeys),
            JSON.stringify(mediaItems),
            initialModerationStatus,
          ],
        );

        await client.query(
          `UPDATE products
           SET avg_rating = COALESCE((SELECT ROUND(AVG(rating)::numeric, 2) FROM product_reviews WHERE product_id = $1), 0),
               review_count = (SELECT COUNT(*)::int FROM product_reviews WHERE product_id = $1),
               updated_at = now()
           WHERE id = $1`,
          [row.product_id],
        );

        await client.query('COMMIT');
        return reply.code(201).send({
          id: insertRes.rows[0]!.id,
          productId: row.product_id,
          rating,
          comment,
          topic,
          mediaModerationStatus: initialModerationStatus,
          mediaItems: mediaItems.map((m) => ({
            type: m.type,
            url: `/api/public/reviews/media/${m.objectKey.split('/').pop()}`,
            mimeType: m.mimeType,
            sizeBytes: m.sizeBytes,
            moderationStatus: m.moderationStatus,
          })),
          photoUrls: photoMediaKeys.map((k) => `/api/public/reviews/media/${k.split('/').pop()}`),
          createdAt: new Date(insertRes.rows[0]!.created_at).toISOString(),
        });
      } catch (err) {
        await client.query('ROLLBACK');
        for (const key of storedObjectKeys) await storage.deleteObject(key);
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // Safe gated review media streaming (private bucket + moderation status + Range 206)
  app.get('/api/public/reviews/media/:key', async (req, reply) => {
    const rawKey = (req.params as { key?: string }).key ?? '';
    if (!REVIEW_MEDIA_KEY_RE.test(rawKey)) {
      return sendUniformNotFound(reply);
    }

    const privateKey = `review-private/${rawKey}`;
    const legacyKey = `reviews/${rawKey}`;

    const metaRes = await pool.query<{
      id: string;
      user_id: string;
      media_moderation_status: ReviewMediaStatus;
      matched_key: string;
      item_status: ReviewMediaStatus | null;
    }>(
      `SELECT
         pr.id,
         pr.user_id,
         pr.media_moderation_status,
         CASE
           WHEN EXISTS (
             SELECT 1 FROM jsonb_array_elements(pr.media_items) AS elem
             WHERE elem->>'objectKey' = $1
           ) THEN $1
           ELSE $2
         END AS matched_key,
         (
           SELECT elem->>'moderationStatus'
           FROM jsonb_array_elements(pr.media_items) AS elem
           WHERE elem->>'objectKey' = $1
           LIMIT 1
         ) AS item_status
       FROM product_reviews pr
       WHERE EXISTS (
         SELECT 1 FROM jsonb_array_elements(pr.media_items) AS elem
         WHERE elem->>'objectKey' = $1
       )
       OR pr.photo_media_keys ? $2
       LIMIT 1`,
      [privateKey, legacyKey],
    );

    const row = metaRes.rows[0];
    if (!row) {
      return sendUniformNotFound(reply);
    }

    const effectiveStatus = row.item_status ?? row.media_moderation_status;
    const isApproved =
      row.media_moderation_status === 'APPROVED' && effectiveStatus === 'APPROVED';

    if (!isApproved) {
      const ctx = await loadSessionContext(req);
      const isAllowed = Boolean(ctx && (ctx.userId === row.user_id || isStaffRole(ctx.role)));
      if (!isAllowed) {
        return sendUniformNotFound(reply);
      }
    }

    const bytes = await storage.getObject(row.matched_key);
    if (!bytes) {
      return sendUniformNotFound(reply);
    }

    const contentType = inferReviewMediaContentType(rawKey);
    reply.header('Content-Type', contentType);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'");
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Accept-Ranges', 'bytes');
    reply.header(
      'Cache-Control',
      isApproved ? 'public, max-age=86400' : 'no-store, private',
    );

    const rangeResult = parseHttpRangeHeader(req.headers.range, bytes.length);
    if (rangeResult === 'unsatisfiable') {
      reply.header('Content-Range', `bytes */${bytes.length}`);
      return reply.code(416).send();
    }
    if (rangeResult) {
      const chunk = bytes.subarray(rangeResult.start, rangeResult.end + 1);
      reply.header('Content-Range', `bytes ${rangeResult.start}-${rangeResult.end}/${bytes.length}`);
      reply.header('Content-Length', String(chunk.length));
      return reply.code(206).send(chunk);
    }

    reply.header('Content-Length', String(bytes.length));
    return reply.code(200).send(bytes);
  });
}
