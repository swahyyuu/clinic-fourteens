import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PAYMENT_METHODS, type PaymentMethod } from '@clinic-fourteens/shared';
import { z } from 'zod';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { createPaymentGatewayAdapter } from '../../adapters/payment-gateway.adapter.js';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import { sweepSingleChatIfDue, sweepSingleChatInTx } from '../../jobs/expiry-sweeps.js';
import { decryptAead, encryptAead } from '../../security/crypto.js';
import { requireIdempotencyKey } from '../../security/idempotency.js';
import { sanitizeAndConvertToWebp } from '../../security/media.js';
import {
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { resolveSingleConsultationFee } from '../public-seo/consultation-discounts.js';
import { computeDoctorAvailability, getWibClock } from '../public-seo/helpers.js';
import {
  ACTIVE_LIVE_CHAT_STATUSES,
  buildChatMessageAad,
  CHAT_DURATION_MS,
  CLOSEABLE_CHAT_STATUSES,
  computeChatFeeIdr,
  getPendingSymptomAttachmentOwner,
  isInBreakWindowWib,
  isRegularHoursWib,
  mapApiConsultTypeToDb,
  mapDbConsultTypeToApi,
  MAX_ACTIVE_CHATS_PER_DOCTOR,
  OPEN_CHAT_MESSAGING_STATUSES,
  publishChatEvent,
  registerPendingSymptomAttachment,
  sanitizeChatMessageText,
  subscribeChatEvent,
  toSymptomAttachmentUrl,
  UNPAID_CHAT_HOLD_MS,
} from './helpers.js';
import { formatSessionRef } from './settlement.js';

const uuidSchema = z.string().uuid();
const paymentMethodSchema = z.enum(PAYMENT_METHODS);

const initiateChatSchema = z
  .object({
    doctorId: uuidSchema,
    consultationType: z.enum(['GENERAL_SPECIALIST', 'OBAT_KERAS_PRODUCT']),
    triggerProductId: uuidSchema.optional(),
    paymentMethod: paymentMethodSchema,
  })
  .strict();

const sendMessageSchema = z
  .object({
    clientMessageId: uuidSchema,
    body: z.string().max(2000).optional(),
    symptomAttachmentKey: z
      .string()
      .regex(/^symptoms\/[0-9a-f-]{36}\.webp$/i)
      .optional(),
  })
  .strict();

const messagesQuerySchema = z.object({
  after: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const ATTACHMENT_FILENAME_RE = /^[0-9a-f-]{36}\.webp$/i;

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

interface SessionAccessRow {
  id: string;
  patient_id: string;
  doctor_id: string;
  status: string;
}

async function loadParticipantSession(
  sessionId: string,
  userId: string,
): Promise<SessionAccessRow | null> {
  const res = await pool.query<SessionAccessRow>(
    `SELECT id, patient_id, doctor_id, status
     FROM consultation_sessions
     WHERE id = $1
     LIMIT 1`,
    [sessionId],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (row.patient_id !== userId && row.doctor_id !== userId) return null;
  return row;
}

export async function liveChatRoutes(app: FastifyInstance) {
  const paymentGateway = createPaymentGatewayAdapter();
  const storage = createMediaStorageAdapter();

  // -------------------------------------------------------------------------
  // 1. POST /api/chats/initiate (FR-29, FR-30, FR-31)
  // -------------------------------------------------------------------------
  app.post(
    '/api/chats/initiate',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      if (ctx.role === 'DOCTOR') {
        return reply.code(403).send({
          error: 'DOCTOR_CANNOT_INTERACT_WITH_DOCTOR',
          message: 'Doctor accounts cannot initiate live consultations with other doctors.',
        });
      }

      // Reject ANY coupon or tampered fee/discount field explicitly with 422
      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      if (
        rawBody &&
        typeof rawBody === 'object' &&
        ('couponCode' in rawBody || 'coupon_code' in rawBody || 'couponId' in rawBody)
      ) {
        return reply.code(422).send({
          error: 'COUPON_NOT_ALLOWED',
          message: 'Coupons cannot be applied to live consultations.',
        });
      }
      if (
        rawBody &&
        typeof rawBody === 'object' &&
        ('feeIdr' in rawBody ||
          'fee_idr' in rawBody ||
          'originalFeeIdr' in rawBody ||
          'finalFeeIdr' in rawBody ||
          'discountPercent' in rawBody ||
          'discount_percent' in rawBody ||
          'discountSource' in rawBody)
      ) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Fee and discount fields are computed server-side and cannot be submitted.',
        });
      }

      const idemp = await requireIdempotencyKey(req, reply, ctx.userId);
      if (!idemp) return;

      const parsed = initiateChatSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid live chat initiation payload.',
        });
      }

      const { doctorId, consultationType, triggerProductId, paymentMethod } = parsed.data;
      if (doctorId === ctx.userId) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'You cannot start a live chat consultation with yourself.',
        });
      }
      if (consultationType === 'OBAT_KERAS_PRODUCT' && !triggerProductId) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'An Obat Keras product reference is required for the discounted consultation rate.',
        });
      }

      const now = new Date();
      const clock = getWibClock(now);
      const isRegularHours = isRegularHoursWib(now);
      const inBreakWindow = isInBreakWindowWib(now);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Validate triggerProductId when OBAT_KERAS_PRODUCT
        let triggerProduct: { id: string; slug: string; name: string } | null = null;
        if (consultationType === 'OBAT_KERAS_PRODUCT' && triggerProductId) {
          const prodRes = await client.query<{
            id: string;
            slug: string;
            name: string;
            status: string;
            class_code: string;
          }>(
            `SELECT p.id, p.slug, p.name, p.status, dc.code AS class_code
             FROM products p
             JOIN drug_classifications dc ON dc.id = p.classification_id
             WHERE p.id = $1
             LIMIT 1`,
            [triggerProductId],
          );
          const prod = prodRes.rows[0];
          if (!prod || prod.status !== 'PUBLISHED' || prod.class_code !== 'OBAT_KERAS') {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: 'Trigger product must be a published Obat Keras medicine.',
            });
          }
          triggerProduct = { id: prod.id, slug: prod.slug, name: prod.name };
        }

        // Transactional lock on doctor_profiles to serialize 5/5 Busy cap checks
        const docRes = await client.query<{
          user_id: string;
          full_name: string;
          user_status: string;
          user_role: string;
          specialization_id: string;
          specialty_name: string;
          general_chat_fee_idr: string;
          obat_keras_chat_fee_idr: string;
          availability_status: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
          break_blocked: boolean;
        }>(
          `SELECT dp.user_id, u.full_name, u.status AS user_status, u.role AS user_role,
                  dp.specialization_id,
                  ds.name AS specialty_name,
                  dp.general_chat_fee_idr::text, dp.obat_keras_chat_fee_idr::text,
                  dp.availability_status, dp.break_blocked
           FROM doctor_profiles dp
           JOIN users u ON u.id = dp.user_id
           JOIN doctor_specializations ds ON ds.id = dp.specialization_id
           WHERE dp.user_id = $1
           FOR UPDATE OF dp`,
          [doctorId],
        );
        const doc = docRes.rows[0];
        if (!doc || doc.user_status !== 'ACTIVE' || doc.user_role !== 'DOCTOR') {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        if (doc.availability_status === 'OFFLINE') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'DOCTOR_OFFLINE',
            message: 'This doctor is currently offline and not accepting new live chats.',
          });
        }

        if (inBreakWindow && doc.break_blocked) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'DOCTOR_ON_BREAK',
            message: 'New live chat initiations are paused during the 11:30-13:00 WIB break window.',
          });
        }

        const countRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM consultation_sessions
           WHERE doctor_id = $1 AND status = ANY($2::chat_status_enum[])`,
          [doctorId, [...ACTIVE_LIVE_CHAT_STATUSES]],
        );
        const activeCount = countRes.rows[0]?.cnt ?? 0;
        if (activeCount >= MAX_ACTIVE_CHATS_PER_DOCTOR) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'DOCTOR_BUSY_CAP_REACHED',
            message: 'Doctor is currently busy (5/5 active chats). Please try again shortly.',
          });
        }

        const baseFeeIdr = computeChatFeeIdr(
          {
            generalChatFeeIdr: BigInt(doc.general_chat_fee_idr),
            obatKerasChatFeeIdr: BigInt(doc.obat_keras_chat_fee_idr),
          },
          consultationType,
        );
        // Paid Finality snapshot: resolve single non-stackable discount server-side once at creation
        const resolvedDiscount = await resolveSingleConsultationFee(client, {
          doctorId,
          specialtyId: doc.specialization_id,
          consultationType:
            consultationType === 'OBAT_KERAS_PRODUCT'
              ? 'OBAT_KERAS_CONSULTATION'
              : 'LIVE_CONSULTATION',
          baseFeeIdr,
        });
        const feeIdr = resolvedDiscount.finalFeeIdr;
        const isLembur = doc.availability_status === 'LEMBUR' || !isRegularHours;
        const dbConsultType = mapApiConsultTypeToDb(consultationType);

        const sessRes = await client.query<{ id: string; created_at: string | Date }>(
          `INSERT INTO consultation_sessions (
             patient_id, doctor_id, consultation_type, trigger_product_id,
             fee_idr, original_fee_idr, discount_percent, final_fee_idr, discount_source, status
           ) VALUES ($1, $2, $3::consult_type_enum, $4, $5::bigint, $6::bigint, $7, $5::bigint, $8, 'PENDING_PAYMENT')
           RETURNING id, created_at`,
          [
            ctx.userId,
            doctorId,
            dbConsultType,
            triggerProduct?.id ?? null,
            feeIdr.toString(),
            resolvedDiscount.originalFeeIdr.toString(),
            resolvedDiscount.discountPercent,
            resolvedDiscount.discountSource,
          ],
        );
        const sessionId = sessRes.rows[0]!.id;
        const sessionRef = formatSessionRef(sessionId);
        const expiresAt = new Date(now.getTime() + UNPAID_CHAT_HOLD_MS);

        const payRes = await client.query<{ id: string }>(
          `INSERT INTO payment_transactions (target_type, target_id, user_id, method, amount_idr, status)
           VALUES ('LIVE_CHAT', $1, $2, $3::payment_method_enum, $4::bigint, 'PENDING')
           RETURNING id`,
          [sessionId, ctx.userId, paymentMethod, feeIdr.toString()],
        );
        const paymentId = payRes.rows[0]!.id;

        await client.query(
          `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, 'CHAT_INITIATED', 'SUCCESS', NULL, $4::jsonb, $5::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            sessionId,
            JSON.stringify({ status: 'PENDING_PAYMENT', consultationType, feeIdr: feeIdr.toString() }),
            JSON.stringify({
              sessionRef,
              initiatedByRole: ctx.role,
              doctorId,
              paymentId,
              paymentMethod,
              isLembur,
              wibTimestamp: clock.timestampLabel,
              hasEPrescription: false,
            }),
          ],
        );

        const paymentInstruction = await paymentGateway.createPaymentInstruction({
          paymentId,
          method: paymentMethod,
          amountIdr: feeIdr,
          orderRef: sessionRef,
        });

        const responseBody = {
          session: {
            id: sessionId,
            sessionRef,
            doctorId,
            doctorName: doc.full_name,
            specialtyName: doc.specialty_name,
            consultationType,
            triggerProduct,
            feeIdr: feeIdr.toString(),
            originalFeeIdr: resolvedDiscount.originalFeeIdr.toString(),
            discountPercent: resolvedDiscount.discountPercent,
            finalFeeIdr: resolvedDiscount.finalFeeIdr.toString(),
            discountSource: resolvedDiscount.discountSource,
            isLembur,
            status: 'PENDING_PAYMENT',
            paymentExpiresAt: expiresAt.toISOString(),
            createdAt: new Date(sessRes.rows[0]!.created_at).toISOString(),
          },
          payment: {
            id: paymentId,
            targetType: 'LIVE_CHAT',
            method: paymentMethod,
            amountIdr: feeIdr.toString(),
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
            expiresAt.toISOString(),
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
  // 2. GET /api/chats (assigned CUSTOMER or DOCTOR sessions)
  // -------------------------------------------------------------------------
  app.get('/api/chats', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const env = getEnv();
    const listRes = await pool.query<{
      id: string;
      patient_id: string;
      patient_name: string;
      doctor_id: string;
      doctor_name: string;
      specialty_name: string;
      consultation_type: string;
      fee_idr: string;
      original_fee_idr: string | null;
      discount_percent: number;
      final_fee_idr: string | null;
      discount_source: string;
      status: string;
      started_at: string | Date | null;
      consult_end_at: string | Date | null;
      wrap_up_at: string | Date | null;
      doctor_closed_at: string | Date | null;
      patient_closed_at: string | Date | null;
      closed_at: string | Date | null;
      closure_reason: string | null;
      has_e_prescription: boolean;
      created_at: string | Date;
      unread_count: number;
      last_msg_id: string | null;
      last_msg_sender_id: string | null;
      last_msg_ciphertext: string | null;
      last_msg_has_image: boolean | null;
      last_msg_created_at: string | Date | null;
      last_msg_read_at: string | Date | null;
    }>(
      `SELECT
         cs.id, cs.patient_id, pat.full_name AS patient_name,
         cs.doctor_id, doc.full_name AS doctor_name, ds.name AS specialty_name,
         cs.consultation_type, cs.fee_idr::text,
         cs.original_fee_idr::text, cs.discount_percent, cs.final_fee_idr::text, cs.discount_source,
         cs.status,
         cs.started_at, cs.consult_end_at, cs.wrap_up_at,
         cs.doctor_closed_at, cs.patient_closed_at, cs.closed_at,
         cs.closure_reason, cs.has_e_prescription, cs.created_at,
         (
           SELECT COUNT(*)::int
           FROM consultation_messages um
           WHERE um.session_id = cs.id AND um.sender_id <> $1 AND um.read_at IS NULL
         ) AS unread_count,
         lm.id AS last_msg_id,
         lm.sender_id AS last_msg_sender_id,
         lm.body_ciphertext AS last_msg_ciphertext,
         (lm.symptom_webp_key IS NOT NULL) AS last_msg_has_image,
         lm.created_at AS last_msg_created_at,
         lm.read_at AS last_msg_read_at
       FROM consultation_sessions cs
       JOIN users pat ON pat.id = cs.patient_id
       JOIN users doc ON doc.id = cs.doctor_id
       JOIN doctor_profiles dp ON dp.user_id = cs.doctor_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       LEFT JOIN LATERAL (
         SELECT id, sender_id, body_ciphertext, symptom_webp_key, created_at, read_at
         FROM consultation_messages
         WHERE session_id = cs.id
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       ) lm ON true
       WHERE cs.patient_id = $1 OR cs.doctor_id = $1
       ORDER BY COALESCE(lm.created_at, cs.created_at) DESC, cs.id DESC
       LIMIT 50`,
      [ctx.userId],
    );

    // Lazy lifecycle check per returned row
    const items = await Promise.all(
      listRes.rows.map(async (row) => {
        let status = row.status;
        if (['PENDING_PAYMENT', 'ACTIVE', 'DOCTOR_CLOSE_PENDING'].includes(status)) {
          const swept = await sweepSingleChatIfDue(row.id);
          if (swept.changed && swept.nextStatus) status = swept.nextStatus;
        }
        const viewerRole = row.doctor_id === ctx.userId ? 'DOCTOR' : 'PATIENT';
        const unreadCount = Number(row.unread_count ?? 0);
        let lastMessagePreview: string | null = null;
        if (row.last_msg_id && row.last_msg_sender_id) {
          if (row.last_msg_ciphertext) {
            try {
              const decrypted = decryptAead(
                row.last_msg_ciphertext,
                env.AEAD_MASTER_KEY_V1,
                buildChatMessageAad(row.id, row.last_msg_id, row.last_msg_sender_id),
              );
              const trimmed = decrypted.trim();
              lastMessagePreview =
                trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed || null;
            } catch {
              lastMessagePreview = 'Encrypted message';
            }
          }
          if (!lastMessagePreview && row.last_msg_has_image) {
            lastMessagePreview = 'Symptom photo';
          }
        }
        return {
          id: row.id,
          sessionRef: formatSessionRef(row.id),
          viewerRole,
          patientId: row.patient_id,
          patientName: row.patient_name,
          doctorId: row.doctor_id,
          doctorName: row.doctor_name,
          specialtyName: row.specialty_name,
          consultationType: mapDbConsultTypeToApi(row.consultation_type),
          feeIdr: row.fee_idr,
          originalFeeIdr: row.original_fee_idr ?? row.fee_idr,
          discountPercent: Number(row.discount_percent ?? 0),
          finalFeeIdr: row.final_fee_idr ?? row.fee_idr,
          discountSource: row.discount_source ?? 'NONE',
          status,
          unreadCount,
          readStatus: unreadCount > 0 ? 'UNREAD' : 'READ',
          lastMessageAt: row.last_msg_created_at
            ? new Date(row.last_msg_created_at).toISOString()
            : null,
          lastMessageReadAt: row.last_msg_read_at
            ? new Date(row.last_msg_read_at).toISOString()
            : null,
          lastMessagePreview,
          startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
          consultEndAt: row.consult_end_at ? new Date(row.consult_end_at).toISOString() : null,
          closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
          closureReason: row.closure_reason,
          hasEPrescription: row.has_e_prescription,
          createdAt: new Date(row.created_at).toISOString(),
          createdAtWib: getWibClock(new Date(row.created_at)).timestampLabel,
        };
      }),
    );

    return reply.code(200).send({ items, serverNow: new Date().toISOString() });
  });

  // -------------------------------------------------------------------------
  // 3. GET /api/chats/:id (strictly assigned participants, uniform 404 otherwise)
  // -------------------------------------------------------------------------
  app.get('/api/chats/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const access = await loadParticipantSession(parsedId.data, ctx.userId);
    if (!access) return sendUniformNotFound(reply);

    await sweepSingleChatIfDue(parsedId.data);
    const now = new Date();

    const detailRes = await pool.query<{
      id: string;
      patient_id: string;
      patient_name: string;
      doctor_id: string;
      doctor_name: string;
      specialty_name: string;
      availability_status: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
      show_online_indicator: boolean;
      break_blocked: boolean;
      active_chat_count: number;
      consultation_type: string;
      trigger_product_id: string | null;
      trigger_product_slug: string | null;
      trigger_product_name: string | null;
      fee_idr: string;
      original_fee_idr: string | null;
      discount_percent: number;
      final_fee_idr: string | null;
      discount_source: string;
      status: string;
      started_at: string | Date | null;
      consult_end_at: string | Date | null;
      wrap_up_at: string | Date | null;
      doctor_closed_at: string | Date | null;
      patient_closed_at: string | Date | null;
      closed_at: string | Date | null;
      closure_reason: string | null;
      has_e_prescription: boolean;
      created_at: string | Date;
    }>(
      `SELECT
         cs.id, cs.patient_id, pat.full_name AS patient_name,
         cs.doctor_id, doc.full_name AS doctor_name, ds.name AS specialty_name,
         dp.availability_status, dp.show_online_indicator, dp.break_blocked,
         (SELECT COUNT(*)::int FROM consultation_sessions s2 WHERE s2.doctor_id = cs.doctor_id AND s2.status = ANY($2::chat_status_enum[])) AS active_chat_count,
         cs.consultation_type, cs.trigger_product_id,
         p.slug AS trigger_product_slug, p.name AS trigger_product_name,
         cs.fee_idr::text, cs.original_fee_idr::text, cs.discount_percent, cs.final_fee_idr::text, cs.discount_source,
         cs.status,
         cs.started_at, cs.consult_end_at, cs.wrap_up_at,
         cs.doctor_closed_at, cs.patient_closed_at, cs.closed_at,
         cs.closure_reason, cs.has_e_prescription, cs.created_at
       FROM consultation_sessions cs
       JOIN users pat ON pat.id = cs.patient_id
       JOIN users doc ON doc.id = cs.doctor_id
       JOIN doctor_profiles dp ON dp.user_id = cs.doctor_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       LEFT JOIN products p ON p.id = cs.trigger_product_id
       WHERE cs.id = $1
       LIMIT 1`,
      [parsedId.data, [...ACTIVE_LIVE_CHAT_STATUSES]],
    );
    const row = detailRes.rows[0];
    if (!row) return sendUniformNotFound(reply);

    const payRes = await pool.query<{
      id: string;
      method: PaymentMethod;
      amount_idr: string;
      status: string;
      paid_at: string | Date | null;
    }>(
      `SELECT id, method, amount_idr::text, status, paid_at
       FROM payment_transactions
       WHERE target_type = 'LIVE_CHAT' AND target_id = $1
       ORDER BY created_at DESC LIMIT 1`,
      [row.id],
    );
    const payment = payRes.rows[0] ?? null;
    const sessionRef = formatSessionRef(row.id);

    const paymentInstruction =
      payment && row.status === 'PENDING_PAYMENT'
        ? await paymentGateway.createPaymentInstruction({
            paymentId: payment.id,
            method: payment.method,
            amountIdr: BigInt(payment.amount_idr),
            orderRef: sessionRef,
          })
        : null;

    const docAvail = computeDoctorAvailability({
      storedStatus: row.availability_status,
      activeChatCount: row.active_chat_count,
      breakBlocked: row.break_blocked,
      now,
    });
    const viewerRole = row.doctor_id === ctx.userId ? 'DOCTOR' : 'PATIENT';
    const revealDocOnline = viewerRole === 'DOCTOR' || Boolean(row.show_online_indicator);
    const paymentExpiresAt = new Date(
      new Date(row.created_at).getTime() + UNPAID_CHAT_HOLD_MS,
    ).toISOString();

    return reply.code(200).send({
      id: row.id,
      sessionRef,
      viewerRole,
      patientId: row.patient_id,
      patientName: row.patient_name,
      doctorId: row.doctor_id,
      doctorName: row.doctor_name,
      specialtyName: row.specialty_name,
      doctorAvailability: revealDocOnline ? docAvail.status : null,
      onlineBadgeVisible: revealDocOnline,
      doctorActiveChats: revealDocOnline ? row.active_chat_count : null,
      doctorMaxActiveChats: MAX_ACTIVE_CHATS_PER_DOCTOR,
      consultationType: mapDbConsultTypeToApi(row.consultation_type),
      triggerProduct:
        row.trigger_product_id && row.trigger_product_slug && row.trigger_product_name
          ? {
              id: row.trigger_product_id,
              slug: row.trigger_product_slug,
              name: row.trigger_product_name,
            }
          : null,
      feeIdr: row.fee_idr,
      originalFeeIdr: row.original_fee_idr ?? row.fee_idr,
      discountPercent: Number(row.discount_percent ?? 0),
      finalFeeIdr: row.final_fee_idr ?? row.fee_idr,
      discountSource: row.discount_source ?? 'NONE',
      status: row.status,
      startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
      consultEndAt: row.consult_end_at ? new Date(row.consult_end_at).toISOString() : null,
      wrapUpAt: row.wrap_up_at ? new Date(row.wrap_up_at).toISOString() : null,
      doctorClosedAt: row.doctor_closed_at ? new Date(row.doctor_closed_at).toISOString() : null,
      patientClosedAt: row.patient_closed_at ? new Date(row.patient_closed_at).toISOString() : null,
      closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
      closureReason: row.closure_reason,
      hasEPrescription: row.has_e_prescription,
      canCancelUnpaid: viewerRole === 'PATIENT' && row.status === 'PENDING_PAYMENT',
      canSendMessage: (OPEN_CHAT_MESSAGING_STATUSES as readonly string[]).includes(row.status),
      canConfirmClose:
        (CLOSEABLE_CHAT_STATUSES as readonly string[]).includes(row.status) &&
        !(viewerRole === 'DOCTOR' && row.doctor_closed_at) &&
        !(viewerRole === 'PATIENT' && row.patient_closed_at),
      paymentExpiresAt: row.status === 'PENDING_PAYMENT' ? paymentExpiresAt : null,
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
      createdAt: new Date(row.created_at).toISOString(),
      createdAtWib: getWibClock(new Date(row.created_at)).timestampLabel,
      serverNow: now.toISOString(),
    });
  });

  // -------------------------------------------------------------------------
  // 4. POST /api/chats/:id/cancel-unpaid (strictly patient owner on PENDING_PAYMENT)
  // -------------------------------------------------------------------------
  app.post(
    '/api/chats/:id/cancel-unpaid',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query<{
          id: string;
          patient_id: string;
          status: string;
          has_e_prescription: boolean;
        }>(
          `SELECT id, patient_id, status, has_e_prescription
           FROM consultation_sessions
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );
        const session = res.rows[0];
        if (!session || session.patient_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        if (session.status !== 'PENDING_PAYMENT') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'PAID_FINALITY_LOCKED',
            message: 'Only unpaid consultations awaiting payment can be cancelled.',
          });
        }

        await client.query(
          `UPDATE payment_transactions
           SET status = 'EXPIRED'
           WHERE target_type = 'LIVE_CHAT' AND target_id = $1 AND status IN ('INITIATED', 'PENDING')`,
          [session.id],
        );
        await client.query(
          `UPDATE consultation_sessions
           SET status = 'CANCELLED_UNPAID', updated_at = now()
           WHERE id = $1`,
          [session.id],
        );
        await client.query(
          `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, 'CHAT_CANCELLED_UNPAID', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            session.id,
            JSON.stringify({ status: session.status }),
            JSON.stringify({ status: 'CANCELLED_UNPAID' }),
            JSON.stringify({
              sessionRef: formatSessionRef(session.id),
              hasEPrescription: session.has_e_prescription,
            }),
          ],
        );
        await client.query('COMMIT');
        publishChatEvent(session.id, {
          type: 'state',
          data: { status: 'CANCELLED_UNPAID', serverNow: new Date().toISOString() },
        });
        return reply.code(200).send({
          id: session.id,
          sessionRef: formatSessionRef(session.id),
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

  // -------------------------------------------------------------------------
  // 5. GET /api/chats/:id/stream (SSE, auth participant ONLY, uniform 404 otherwise)
  // -------------------------------------------------------------------------
  app.get('/api/chats/:id/stream', async (req, reply) => {
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const access = await loadParticipantSession(parsedId.data, ctx.userId);
    if (!access) return sendUniformNotFound(reply);

    await sweepSingleChatIfDue(parsedId.data);

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });

    const writeEvent = (eventName: string, payload: unknown) => {
      if (raw.destroyed || raw.writableEnded) return;
      raw.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    raw.write(': connected\n\n');
    writeEvent('state', {
      status: access.status,
      serverNow: new Date().toISOString(),
    });

    const unsubscribe = subscribeChatEvent(parsedId.data, (evt) => {
      writeEvent(evt.type, evt.data);
    });

    const heartbeat = setInterval(() => {
      if (raw.destroyed || raw.writableEnded) {
        cleanup();
        return;
      }
      raw.write(': ping\n\n');
    }, 15_000);
    heartbeat.unref();

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      unsubscribe();
      if (!raw.writableEnded && !raw.destroyed) {
        raw.end();
      }
    };

    req.raw.on('close', cleanup);
    raw.on('close', cleanup);
    raw.on('error', cleanup);
  });

  // -------------------------------------------------------------------------
  // 6. GET /api/chats/:id/messages?after=<cursor> (decrypted strictly for participant)
  // -------------------------------------------------------------------------
  app.get('/api/chats/:id/messages', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const parsedQuery = messagesQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid cursor parameters.' });
    }

    const access = await loadParticipantSession(parsedId.data, ctx.userId);
    if (!access) return sendUniformNotFound(reply);

    await sweepSingleChatIfDue(parsedId.data);

    const env = getEnv();
    const { after, limit } = parsedQuery.data;

    let msgRes;
    if (after) {
      const cursorRes = await pool.query<{ created_at: string | Date; id: string }>(
        `SELECT created_at, id FROM consultation_messages WHERE id = $1 AND session_id = $2 LIMIT 1`,
        [after, parsedId.data],
      );
      const cursor = cursorRes.rows[0];
      if (!cursor) {
        return reply.code(200).send({ items: [], nextCursor: null });
      }
      msgRes = await pool.query<{
        id: string;
        session_id: string;
        sender_id: string;
        sender_name: string;
        client_message_id: string;
        body_ciphertext: string | null;
        symptom_webp_key: string | null;
        read_at: string | Date | null;
        created_at: string | Date;
      }>(
        `SELECT cm.id, cm.session_id, cm.sender_id, u.full_name AS sender_name,
                cm.client_message_id, cm.body_ciphertext, cm.symptom_webp_key, cm.read_at, cm.created_at
         FROM consultation_messages cm
         JOIN users u ON u.id = cm.sender_id
         WHERE cm.session_id = $1
           AND (cm.created_at > $2::timestamptz OR (cm.created_at = $2::timestamptz AND cm.id > $3::uuid))
         ORDER BY cm.created_at ASC, cm.id ASC
         LIMIT $4`,
        [parsedId.data, new Date(cursor.created_at).toISOString(), cursor.id, limit],
      );
    } else {
      msgRes = await pool.query<{
        id: string;
        session_id: string;
        sender_id: string;
        sender_name: string;
        client_message_id: string;
        body_ciphertext: string | null;
        symptom_webp_key: string | null;
        read_at: string | Date | null;
        created_at: string | Date;
      }>(
        `SELECT cm.id, cm.session_id, cm.sender_id, u.full_name AS sender_name,
                cm.client_message_id, cm.body_ciphertext, cm.symptom_webp_key, cm.read_at, cm.created_at
         FROM consultation_messages cm
         JOIN users u ON u.id = cm.sender_id
         WHERE cm.session_id = $1
         ORDER BY cm.created_at ASC, cm.id ASC
         LIMIT $2`,
        [parsedId.data, limit],
      );
    }

    const items = msgRes.rows.map((m) => {
      const body = m.body_ciphertext
        ? decryptAead(
            m.body_ciphertext,
            env.AEAD_MASTER_KEY_V1,
            buildChatMessageAad(m.session_id, m.id, m.sender_id),
          )
        : '';
      return {
        id: m.id,
        clientMessageId: m.client_message_id,
        senderId: m.sender_id,
        senderName: m.sender_name,
        senderRole: m.sender_id === access.doctor_id ? 'DOCTOR' : 'PATIENT',
        body,
        symptomImageUrl: toSymptomAttachmentUrl(m.session_id, m.symptom_webp_key),
        readAt: m.read_at ? new Date(m.read_at).toISOString() : null,
        createdAt: new Date(m.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(m.created_at)).timestampLabel,
      };
    });

    const last = items[items.length - 1];
    return reply.code(200).send({
      items,
      nextCursor: last ? last.id : null,
    });
  });

  // -------------------------------------------------------------------------
  // 6b. POST /api/chats/:id/messages/read (Mandatory non-disableable read receipts)
  // Strict participant-only (uniform 404 for third parties & admins per Privacy Wall)
  // -------------------------------------------------------------------------
  const handleMarkMessagesRead = async (req: FastifyRequest, reply: FastifyReply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const access = await loadParticipantSession(parsedId.data, ctx.userId);
    if (!access) return sendUniformNotFound(reply);

    // Intentionally ignore any disable flag/param/body — read receipts are mandatory
    const readRes = await pool.query<{ id: string; read_at: string | Date }>(
      `UPDATE consultation_messages
       SET read_at = now()
       WHERE session_id = $1
         AND sender_id <> $2
         AND read_at IS NULL
       RETURNING id, read_at`,
      [parsedId.data, ctx.userId],
    );

    const messageIds = readRes.rows.map((r) => r.id);
    const readAtIso =
      readRes.rows[0]?.read_at
        ? new Date(readRes.rows[0].read_at).toISOString()
        : new Date().toISOString();
    const readerRole = ctx.userId === access.doctor_id ? 'DOCTOR' : 'PATIENT';

    if (messageIds.length > 0) {
      publishChatEvent(parsedId.data, {
        type: 'read_receipt',
        data: {
          sessionId: parsedId.data,
          messageIds,
          readAt: readAtIso,
          readerRole,
        },
      });
    }

    return reply.code(200).send({
      updatedCount: messageIds.length,
      messageIds,
      readAt: messageIds.length > 0 ? readAtIso : null,
    });
  };

  app.post(
    '/api/chats/:id/messages/read',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handleMarkMessagesRead,
  );
  app.post(
    '/api/consultations/:id/messages/read',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handleMarkMessagesRead,
  );

  // -------------------------------------------------------------------------
  // 7. POST /api/chats/:id/messages (idempotent AEAD + doctor first-reply 15:00 timer)
  // -------------------------------------------------------------------------
  app.post(
    '/api/chats/:id/messages',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const parsedBody = sendMessageSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsedBody.error.issues[0]?.message ?? 'Invalid message payload.',
        });
      }

      const cleanText = sanitizeChatMessageText(parsedBody.data.body ?? '');
      const attachmentKey = parsedBody.data.symptomAttachmentKey ?? null;
      if (!cleanText && !attachmentKey) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Enter a message or attach a symptom photo.',
        });
      }
      if (cleanText.length > 2000) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Message text must be at most 2000 characters.',
        });
      }

      if (attachmentKey) {
        const pendingOwner = getPendingSymptomAttachmentOwner(attachmentKey);
        if (pendingOwner && pendingOwner !== parsedId.data) {
          return reply.code(403).send({
            error: 'FORBIDDEN',
            message: 'Attachment does not belong to this consultation session.',
          });
        }
        const existsObj = await storage.getObject(attachmentKey);
        if (!existsObj) {
          return reply.code(422).send({
            error: 'INVALID_MEDIA',
            message: 'Attached symptom image could not be found.',
          });
        }
      }

      const env = getEnv();
      const now = new Date();
      const nowIso = now.toISOString();

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const sessRes = await client.query<{
          id: string;
          patient_id: string;
          doctor_id: string;
          status: string;
          started_at: string | Date | null;
          consult_end_at: string | Date | null;
          doctor_closed_at: string | Date | null;
          patient_closed_at: string | Date | null;
          has_e_prescription: boolean;
          created_at: string | Date;
        }>(
          `SELECT id, patient_id, doctor_id, status, started_at, consult_end_at,
                  doctor_closed_at, patient_closed_at, has_e_prescription, created_at
           FROM consultation_sessions
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );
        const session = sessRes.rows[0];
        if (!session || (session.patient_id !== ctx.userId && session.doctor_id !== ctx.userId)) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        // Lazy lifecycle check before accepting message
        const swept = await sweepSingleChatInTx(client, session, now);
        if (swept.changed) session.status = swept.nextStatus;

        // Idempotent retry deduplication via (session_id, client_message_id)
        const existingRes = await client.query<{
          id: string;
          sender_id: string;
          client_message_id: string;
          body_ciphertext: string | null;
          symptom_webp_key: string | null;
          created_at: string | Date;
        }>(
          `SELECT id, sender_id, client_message_id, body_ciphertext, symptom_webp_key, created_at
           FROM consultation_messages
           WHERE session_id = $1 AND client_message_id = $2
           LIMIT 1`,
          [session.id, parsedBody.data.clientMessageId],
        );
        const existing = existingRes.rows[0];
        if (existing) {
          await client.query('COMMIT');
          const decrypted = existing.body_ciphertext
            ? decryptAead(
                existing.body_ciphertext,
                env.AEAD_MASTER_KEY_V1,
                buildChatMessageAad(session.id, existing.id, existing.sender_id),
              )
            : '';
          return reply.code(200).send({
            deduplicated: true,
            id: existing.id,
            clientMessageId: existing.client_message_id,
            senderId: existing.sender_id,
            senderName: ctx.user.full_name,
            senderRole: existing.sender_id === session.doctor_id ? 'DOCTOR' : 'PATIENT',
            body: decrypted,
            symptomImageUrl: toSymptomAttachmentUrl(session.id, existing.symptom_webp_key),
            createdAt: new Date(existing.created_at).toISOString(),
            createdAtWib: getWibClock(new Date(existing.created_at)).timestampLabel,
            sessionStatus: session.status,
            startedAt: session.started_at ? new Date(session.started_at).toISOString() : null,
            consultEndAt: session.consult_end_at ? new Date(session.consult_end_at).toISOString() : null,
          });
        }

        if (!(OPEN_CHAT_MESSAGING_STATUSES as readonly string[]).includes(session.status)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Messages cannot be sent while consultation status is ${session.status}.`,
          });
        }

        // Prevent cross-session attachment key reuse
        if (attachmentKey) {
          const crossRes = await client.query<{ session_id: string }>(
            `SELECT session_id FROM consultation_messages WHERE symptom_webp_key = $1 AND session_id <> $2 LIMIT 1`,
            [attachmentKey, session.id],
          );
          if (crossRes.rows[0]) {
            await client.query('ROLLBACK');
            return reply.code(403).send({
              error: 'FORBIDDEN',
              message: 'Attachment does not belong to this consultation session.',
            });
          }
        }

        const messageId = crypto.randomUUID();
        const envelope = cleanText
          ? encryptAead(
              cleanText,
              env.AEAD_MASTER_KEY_V1,
              buildChatMessageAad(session.id, messageId, ctx.userId),
              'v1',
            )
          : null;

        await client.query(
          `INSERT INTO consultation_messages (
             id, session_id, sender_id, client_message_id, body_ciphertext, symptom_webp_key, key_version, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)`,
          [
            messageId,
            session.id,
            ctx.userId,
            parsedBody.data.clientMessageId,
            envelope?.ciphertext ?? null,
            attachmentKey,
            envelope?.keyVersion ?? 'v1',
            nowIso,
          ],
        );

        // Doctor's FIRST reply atomically starts the 15:00 countdown
        let nextStatus = session.status;
        let startedAtIso = session.started_at ? new Date(session.started_at).toISOString() : null;
        let consultEndAtIso = session.consult_end_at
          ? new Date(session.consult_end_at).toISOString()
          : null;
        let timerStarted = false;

        if (ctx.userId === session.doctor_id && session.status === 'WAITING_DOCTOR') {
          timerStarted = true;
          nextStatus = 'ACTIVE';
          startedAtIso = nowIso;
          consultEndAtIso = new Date(now.getTime() + CHAT_DURATION_MS).toISOString();

          await client.query(
            `UPDATE consultation_sessions
             SET status = 'ACTIVE',
                 started_at = $2::timestamptz,
                 consult_end_at = $3::timestamptz,
                 updated_at = now()
             WHERE id = $1`,
            [session.id, startedAtIso, consultEndAtIso],
          );

          await client.query(
            `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
             VALUES ($1, $2, $3, 'CHAT_FIRST_DOCTOR_REPLY', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
            [
              ctx.userId,
              ctx.role,
              session.id,
              JSON.stringify({ status: 'WAITING_DOCTOR' }),
              JSON.stringify({ status: 'ACTIVE', startedAt: startedAtIso, consultEndAt: consultEndAtIso }),
              JSON.stringify({
                sessionRef: formatSessionRef(session.id),
                firstReplyAt: startedAtIso,
                consultEndAt: consultEndAtIso,
                hasEPrescription: session.has_e_prescription,
              }),
            ],
          );

          await client.query(
            `INSERT INTO notifications (user_id, category, title, body, target_url)
             VALUES ($1, 'LIVE_CHAT', $2, $3, $4)`,
            [
              session.patient_id,
              `Doctor Joined ${formatSessionRef(session.id)}`,
              'Your doctor has replied. Your 15-minute live consultation timer has started.',
              `/account/chats/${session.id}`,
            ],
          );
        }

        await client.query('COMMIT');

        const messageDto = {
          id: messageId,
          clientMessageId: parsedBody.data.clientMessageId,
          senderId: ctx.userId,
          senderName: ctx.user.full_name,
          senderRole: ctx.userId === session.doctor_id ? 'DOCTOR' : 'PATIENT',
          body: cleanText,
          symptomImageUrl: toSymptomAttachmentUrl(session.id, attachmentKey),
          readAt: null,
          createdAt: nowIso,
          createdAtWib: getWibClock(now).timestampLabel,
        };

        publishChatEvent(session.id, { type: 'message', data: messageDto });
        if (timerStarted || swept.changed) {
          publishChatEvent(session.id, {
            type: 'state',
            data: {
              status: nextStatus,
              startedAt: startedAtIso,
              consultEndAt: consultEndAtIso,
              serverNow: nowIso,
            },
          });
        }

        return reply.code(201).send({
          ...messageDto,
          deduplicated: false,
          sessionStatus: nextStatus,
          startedAt: startedAtIso,
          consultEndAt: consultEndAtIso,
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
  // 8. POST /api/chats/:id/attachments & GET /api/chats/:id/attachments/:key
  // -------------------------------------------------------------------------
  app.post(
    '/api/chats/:id/attachments',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const access = await loadParticipantSession(parsedId.data, ctx.userId);
      if (!access) return sendUniformNotFound(reply);

      await sweepSingleChatIfDue(parsedId.data);
      const freshAccess = await loadParticipantSession(parsedId.data, ctx.userId);
      if (!freshAccess) return sendUniformNotFound(reply);
      if (!(OPEN_CHAT_MESSAGING_STATUSES as readonly string[]).includes(freshAccess.status)) {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'Symptom photos can only be uploaded while the consultation is open.',
        });
      }

      if (!req.isMultipart()) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: 'Upload a JPEG, PNG, or WebP image file (maximum 5 MB).',
        });
      }

      let buf: Buffer | null = null;
      try {
        const part = await req.file({ limits: { files: 1, fileSize: 5 * 1024 * 1024 } });
        if (part) buf = await part.toBuffer();
      } catch {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: 'Image must be non-empty and at most 5 MB.',
        });
      }
      if (!buf) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: 'No image file provided.',
        });
      }

      let webp: Buffer;
      try {
        webp = await sanitizeAndConvertToWebp(buf);
      } catch (err) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: err instanceof Error ? err.message : 'Invalid symptom image file.',
        });
      }

      const key = storage.generateSymptomImageKey();
      await storage.putObject(key, webp);
      registerPendingSymptomAttachment(key, parsedId.data);

      return reply.code(201).send({
        key,
        url: toSymptomAttachmentUrl(parsedId.data, key),
      });
    },
  );

  app.get('/api/chats/:id/attachments/:key', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string; key?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    const filename = params.key ?? '';
    if (!parsedId.success || !ATTACHMENT_FILENAME_RE.test(filename)) {
      return sendUniformNotFound(reply);
    }

    const access = await loadParticipantSession(parsedId.data, ctx.userId);
    if (!access) return sendUniformNotFound(reply);

    const storageKey = `symptoms/${filename}`;
    const ownerRes = await pool.query<{ id: string }>(
      `SELECT id FROM consultation_messages WHERE session_id = $1 AND symptom_webp_key = $2 LIMIT 1`,
      [parsedId.data, storageKey],
    );
    const pendingOwner = getPendingSymptomAttachmentOwner(storageKey);
    if (!ownerRes.rows[0] && pendingOwner !== parsedId.data) {
      return sendUniformNotFound(reply);
    }

    const bytes = await storage.getObject(storageKey);
    if (!bytes) return sendUniformNotFound(reply);

    reply.header('Content-Type', 'image/webp');
    reply.header('Cache-Control', 'no-store, private');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    return reply.code(200).send(bytes);
  });

  // -------------------------------------------------------------------------
  // 9. POST /api/chats/:id/close-confirm (dual close + immediate slot release on DOCTOR_CLOSE_PENDING)
  // -------------------------------------------------------------------------
  app.post(
    '/api/chats/:id/close-confirm',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const now = new Date();
      const nowIso = now.toISOString();

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query<{
          id: string;
          patient_id: string;
          doctor_id: string;
          status: string;
          started_at: string | Date | null;
          consult_end_at: string | Date | null;
          wrap_up_at: string | Date | null;
          doctor_closed_at: string | Date | null;
          patient_closed_at: string | Date | null;
          closed_at: string | Date | null;
          closure_reason: string | null;
          has_e_prescription: boolean;
          created_at: string | Date;
        }>(
          `SELECT id, patient_id, doctor_id, status, started_at, consult_end_at, wrap_up_at,
                  doctor_closed_at, patient_closed_at, closed_at, closure_reason,
                  has_e_prescription, created_at
           FROM consultation_sessions
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );
        const session = res.rows[0];
        if (!session || (session.patient_id !== ctx.userId && session.doctor_id !== ctx.userId)) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        const swept = await sweepSingleChatInTx(client, session, now);
        if (swept.changed) session.status = swept.nextStatus;

        if (!(CLOSEABLE_CHAT_STATUSES as readonly string[]).includes(session.status)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Consultation cannot be closed from status ${session.status}.`,
          });
        }

        const isDoctor = ctx.userId === session.doctor_id;
        const beforeStatus = session.status;
        const doctorAlreadyClosed = Boolean(session.doctor_closed_at);
        const patientAlreadyClosed = Boolean(session.patient_closed_at);

        // Idempotent duplicate confirmation by same party
        if ((isDoctor && doctorAlreadyClosed) || (!isDoctor && patientAlreadyClosed)) {
          await client.query('COMMIT');
          return reply.code(200).send({
            id: session.id,
            status: session.status,
            doctorClosedAt: session.doctor_closed_at
              ? new Date(session.doctor_closed_at).toISOString()
              : null,
            patientClosedAt: session.patient_closed_at
              ? new Date(session.patient_closed_at).toISOString()
              : null,
            closedAt: session.closed_at ? new Date(session.closed_at).toISOString() : null,
            closureReason: session.closure_reason,
          });
        }

        let nextStatus: string;
        let nextDoctorClosedAt = session.doctor_closed_at
          ? new Date(session.doctor_closed_at).toISOString()
          : null;
        let nextPatientClosedAt = session.patient_closed_at
          ? new Date(session.patient_closed_at).toISOString()
          : null;
        let nextClosedAt: string | null = null;
        let nextClosureReason: string | null = null;
        let action: string;
        let firstClosedBy: 'DOCTOR' | 'PATIENT';

        if (isDoctor) {
          nextDoctorClosedAt = nowIso;
          if (patientAlreadyClosed) {
            nextStatus = 'CLOSED_DUAL';
            nextClosedAt = nowIso;
            nextClosureReason = 'CLOSED_DUAL';
            action = 'CHAT_CLOSED_DUAL';
            firstClosedBy = 'PATIENT';
          } else {
            // Immediately frees doctor's 5-chat active slot & starts 24h auto-close valve
            nextStatus = 'DOCTOR_CLOSE_PENDING';
            action = 'CHAT_DOCTOR_CLOSE_CONFIRMED';
            firstClosedBy = 'DOCTOR';
          }
        } else {
          nextPatientClosedAt = nowIso;
          if (doctorAlreadyClosed) {
            nextStatus = 'CLOSED_DUAL';
            nextClosedAt = nowIso;
            nextClosureReason = 'CLOSED_DUAL';
            action = 'CHAT_CLOSED_DUAL';
            firstClosedBy = 'DOCTOR';
          } else {
            // Patient cannot unilaterally trigger 24h auto-close or release doctor slot
            nextStatus = 'PATIENT_CLOSE_PENDING';
            action = 'CHAT_PATIENT_CLOSE_CONFIRMED';
            firstClosedBy = 'PATIENT';
          }
        }

        await client.query(
          `UPDATE consultation_sessions
           SET status = $2::chat_status_enum,
               doctor_closed_at = $3::timestamptz,
               patient_closed_at = $4::timestamptz,
               closed_at = $5::timestamptz,
               closure_reason = $6,
               updated_at = now()
           WHERE id = $1`,
          [
            session.id,
            nextStatus,
            nextDoctorClosedAt,
            nextPatientClosedAt,
            nextClosedAt,
            nextClosureReason,
          ],
        );

        await client.query(
          `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, $4, 'SUCCESS', $5::jsonb, $6::jsonb, $7::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            session.id,
            action,
            JSON.stringify({ status: beforeStatus }),
            JSON.stringify({ status: nextStatus, closureReason: nextClosureReason }),
            JSON.stringify({
              sessionRef: formatSessionRef(session.id),
              firstClosedBy,
              doctorClosedFirst: firstClosedBy === 'DOCTOR',
              firstReplyAt: session.started_at ? new Date(session.started_at).toISOString() : null,
              wrapUpAt: session.wrap_up_at ? new Date(session.wrap_up_at).toISOString() : null,
              doctorClosedAt: nextDoctorClosedAt,
              patientClosedAt: nextPatientClosedAt,
              closedAt: nextClosedAt,
              closureReason: nextClosureReason,
              hasEPrescription: session.has_e_prescription,
            }),
          ],
        );

        const recipientId = isDoctor ? session.patient_id : session.doctor_id;
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'LIVE_CHAT', $2, $3, $4)`,
          [
            recipientId,
            nextStatus === 'CLOSED_DUAL'
              ? `Live Chat ${formatSessionRef(session.id)} Closed`
              : `Closure Requested on ${formatSessionRef(session.id)}`,
            nextStatus === 'CLOSED_DUAL'
              ? 'Both participants have confirmed closure. This consultation is now read-only.'
              : isDoctor
                ? 'Your doctor marked this consultation finished. Please confirm closure within 24 hours.'
                : 'The patient confirmed closure. Please confirm when ready to close the session.',
            `/account/chats/${session.id}`,
          ],
        );

        await client.query('COMMIT');

        publishChatEvent(session.id, {
          type: 'state',
          data: {
            status: nextStatus,
            doctorClosedAt: nextDoctorClosedAt,
            patientClosedAt: nextPatientClosedAt,
            closedAt: nextClosedAt,
            closureReason: nextClosureReason,
            serverNow: nowIso,
          },
        });

        return reply.code(200).send({
          id: session.id,
          status: nextStatus,
          doctorClosedAt: nextDoctorClosedAt,
          patientClosedAt: nextPatientClosedAt,
          closedAt: nextClosedAt,
          closureReason: nextClosureReason,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );
}
