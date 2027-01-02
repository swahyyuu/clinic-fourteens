import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import {
  releasePrescriptionReservationsInTx,
  sweepSinglePrescriptionIfExpired,
} from '../../jobs/expiry-sweeps.js';
import { ACTIVE_LIVE_CHAT_STATUSES, MAX_ACTIVE_CHATS_PER_DOCTOR } from '../live-chat/helpers.js';
import { getWibClock } from '../public-seo/helpers.js';
import { verifyPickupQrPayload } from '../prescriptions-kyc/helpers.js';
import {
  normalizeTicketCategory,
  normalizeTicketStatus,
  sanitizePlainText,
  toTicketAttachmentUrl,
} from '../tickets-notifications/helpers.js';
import {
  ALLOWED_APPT_OPS_TRANSITIONS,
  checkAdminCsrf,
  maskPatientLabel,
  parseDateRange,
  parsePagination,
  parsePickupLookupQuery,
  requireManagerOrDev,
  requireStaff,
  toIsoOrNull,
} from './helpers.js';

const uuidSchema = z.string().uuid();

const redeemSlipSchema = z
  .object({
    handoverNote: z.string().trim().max(200).optional(),
  })
  .strict();

const voidSlipSchema = z
  .object({
    voidReason: z.string().trim().min(10, 'Void reason must be 10–300 characters.').max(300),
  })
  .strict();

const updateApptOpsSchema = z
  .object({
    status: z.enum(['CHECKED_IN', 'COMPLETED', 'NO_SHOW']),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

const updateTicketSchema = z
  .object({
    status: z.enum(['OPEN', 'IN_REVIEW', 'AWAITING_CUSTOMER', 'RESOLVED', 'CLOSED']).optional(),
    priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
  })
  .strict()
  .refine((v) => v.status !== undefined || v.priority !== undefined, 'Provide status or priority.');

const staffTicketReplySchema = z
  .object({
    body: z.string().trim().min(1, 'Reply message cannot be empty.').max(2000),
    isInternal: z.boolean().optional().default(false),
    setAwaitingCustomer: z.boolean().optional().default(false),
  })
  .strict();

const resolveReconSchema = z
  .object({
    resolutionNote: z
      .string()
      .trim()
      .min(10, 'Resolution note must be 10–500 characters.')
      .max(500),
  })
  .strict();

export async function adminClinicalTicketsRoutes(app: FastifyInstance) {
  const prefix = '/api/ops';

  // -------------------------------------------------------------------------
  // FR-60: Clinic Counter Offline Pickup Slip Lookup, Redemption & Void
  // -------------------------------------------------------------------------
  app.get(`${prefix}/pickup-slips`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as {
      status?: string;
      from?: string;
      to?: string;
      page?: string;
      pageSize?: string;
    };
    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const { fromIso, toExclusiveIso } = parseDateRange(query.from, query.to);

    const where: string[] = [
      `ep.status IN ('ACTIVE_PICKUP','REDEEMED_OFFLINE','EXPIRED_7D','VOIDED')`,
    ];
    const params: unknown[] = [];

    if (query.status && /^[A-Z0-9_]+$/.test(query.status.toUpperCase())) {
      params.push(query.status.toUpperCase());
      where.push(`ep.status::text = $${params.length}`);
    }
    if (fromIso) {
      params.push(fromIso);
      where.push(`ep.issued_at >= $${params.length}::timestamptz`);
    }
    if (toExclusiveIso) {
      params.push(toExclusiveIso);
      where.push(`ep.issued_at < $${params.length}::timestamptz`);
    }

    const whereSql = `WHERE ${where.join(' AND ')}`;
    const countParams = [...params];
    params.push(pageSize, offset);

    const [kpiRes, countRes, rowsRes] = await Promise.all([
      pool.query<{
        active_slips: string;
        redeemed_today: string;
        expiring_48h: string;
        voided_expired_7d: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE status = 'ACTIVE_PICKUP' AND expires_at > now())::text AS active_slips,
           count(*) FILTER (WHERE status = 'REDEEMED_OFFLINE' AND redeemed_at >= date_trunc('day', now()))::text AS redeemed_today,
           count(*) FILTER (WHERE status = 'ACTIVE_PICKUP' AND expires_at > now() AND expires_at <= now() + INTERVAL '48 hours')::text AS expiring_48h,
           count(*) FILTER (WHERE status IN ('VOIDED','EXPIRED_7D') AND expires_at >= now() - INTERVAL '7 days')::text AS voided_expired_7d
         FROM e_prescriptions`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM e_prescriptions ep ${whereSql}`,
        countParams,
      ),
      pool.query<{
        id: string;
        pickup_ref_id: string;
        status: string;
        patient_name: string;
        doctor_name: string;
        kyc_verified_at: string | Date | null;
        issued_at: string | Date;
        expires_at: string | Date;
        redeemed_at: string | Date | null;
        void_reason: string | null;
      }>(
        `SELECT ep.id, ep.pickup_ref_id, ep.status, pu.full_name AS patient_name,
                du.full_name AS doctor_name, ep.kyc_verified_at,
                ep.issued_at, ep.expires_at, ep.redeemed_at, ep.void_reason
         FROM e_prescriptions ep
         JOIN users pu ON pu.id = ep.patient_id
         JOIN users du ON du.id = ep.doctor_id
         ${whereSql}
         ORDER BY ep.issued_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    return reply.code(200).send({
      kpis: {
        activeUnredeemed: Number(kpi?.active_slips ?? 0),
        redeemedToday: Number(kpi?.redeemed_today ?? 0),
        expiring48h: Number(kpi?.expiring_48h ?? 0),
        voidedExpired7d: Number(kpi?.voided_expired_7d ?? 0),
      },
      pagination: {
        page,
        pageSize,
        total: Number(countRes.rows[0]?.cnt ?? 0),
      },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        pickupRefId: r.pickup_ref_id,
        status: r.status,
        patientLabel: maskPatientLabel(r.patient_name),
        doctorName: r.doctor_name,
        kycVerified: Boolean(r.kyc_verified_at),
        issuedAt: new Date(r.issued_at).toISOString(),
        expiresAt: new Date(r.expires_at).toISOString(),
        expiresAtWib: getWibClock(new Date(r.expires_at)).timestampLabel,
        redeemedAt: toIsoOrNull(r.redeemed_at),
        voidReason: r.void_reason,
      })),
    });
  });

  app.get(
    `${prefix}/pickup-slips/lookup`,
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireStaff(req, reply);
      if (!ctx) return;

      const rawQ = String((req.query as { q?: string }).q ?? '');
      const parsed = parsePickupLookupQuery(rawQ);
      if (!parsed) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Enter a valid pickup reference ID (RX-...) or signed QR payload (C14RX:...).',
        });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const rxLookup = await client.query<{
          id: string;
          pickup_ref_id: string;
          status: string;
          canonical_snapshot: Record<string, unknown> | null;
          patient_name: string;
          doctor_name: string;
          str_number: string;
          sip_number: string;
          issued_at: string | Date;
          expires_at: string | Date;
          kyc_verified_at: string | Date | null;
          redeemed_at: string | Date | null;
          void_reason: string | null;
        }>(
          parsed.kind === 'uuid'
            ? `SELECT ep.id, ep.pickup_ref_id, ep.status, ep.canonical_snapshot,
                      pu.full_name AS patient_name, du.full_name AS doctor_name,
                      dp.str_number, dp.sip_number, ep.issued_at, ep.expires_at,
                      ep.kyc_verified_at, ep.redeemed_at, ep.void_reason
               FROM e_prescriptions ep
               JOIN users pu ON pu.id = ep.patient_id
               JOIN users du ON du.id = ep.doctor_id
               JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
               WHERE ep.id = $1
               LIMIT 1`
            : `SELECT ep.id, ep.pickup_ref_id, ep.status, ep.canonical_snapshot,
                      pu.full_name AS patient_name, du.full_name AS doctor_name,
                      dp.str_number, dp.sip_number, ep.issued_at, ep.expires_at,
                      ep.kyc_verified_at, ep.redeemed_at, ep.void_reason
               FROM e_prescriptions ep
               JOIN users pu ON pu.id = ep.patient_id
               JOIN users du ON du.id = ep.doctor_id
               JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
               WHERE ep.pickup_ref_id = $1
               LIMIT 1`,
          [parsed.kind === 'uuid' ? parsed.prescriptionId : parsed.pickupRefId],
        );

        const rx = rxLookup.rows[0];
        if (!rx) {
          await client.query('ROLLBACK');
          return reply.code(404).send({
            error: 'NOT_FOUND',
            message: 'Pickup slip not found.',
          });
        }

        if (parsed.kind === 'qr' && parsed.qrPayload) {
          const valid = verifyPickupQrPayload(
            parsed.qrPayload,
            rx.id,
            rx.pickup_ref_id,
            getEnv().HMAC_PEPPER_KEY,
          );
          if (!valid) {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'INVALID_QR_TAG',
              message: 'Pickup QR verification failed. Request a fresh slip from the patient.',
            });
          }
        }

        // Lazy 7-day expiry evaluation inside transaction
        const didExpire = await sweepSinglePrescriptionIfExpired(client, rx.id, new Date());
        const effectiveStatus = didExpire ? 'EXPIRED_7D' : rx.status;

        const itemsRes = await client.query<{
          id: string;
          product_name: string;
          bpom_nie: string;
          prescribed_qty: number;
          dosage_instructions: string;
        }>(
          `SELECT epi.id, p.name AS product_name, p.bpom_nie, epi.prescribed_qty, epi.dosage_instructions
           FROM e_prescription_items epi
           JOIN products p ON p.id = epi.product_id
           WHERE epi.prescription_id = $1
           ORDER BY epi.id ASC`,
          [rx.id],
        );

        await client.query('COMMIT');

        // Strictly zero raw KTP NIK, nik_hmac, or face artifacts returned
        return reply.code(200).send({
          slip: {
            id: rx.id,
            pickupRefId: rx.pickup_ref_id,
            status: effectiveStatus,
            patientLabel: maskPatientLabel(rx.patient_name),
            doctorName: rx.doctor_name,
            strNumber: rx.str_number,
            strValidityLabel: 'Valid Seumur Hidup',
            sipNumber: rx.sip_number,
            kycVerified: Boolean(rx.kyc_verified_at),
            issuedAt: new Date(rx.issued_at).toISOString(),
            expiresAt: new Date(rx.expires_at).toISOString(),
            expiresAtWib: getWibClock(new Date(rx.expires_at)).timestampLabel,
            redeemedAt: toIsoOrNull(rx.redeemed_at),
            voidReason: rx.void_reason,
            items: itemsRes.rows.map((it) => ({
              id: it.id,
              productName: it.product_name,
              bpomNie: it.bpom_nie.trim(),
              prescribedQty: it.prescribed_qty,
              dosageInstructions: it.dosage_instructions,
            })),
          },
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );

  app.post(`${prefix}/pickup-slips/:id/redeem`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Pickup slip not found' });
    }
    const parsed = redeemSlipSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid handover note.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const lockRes = await client.query<{
        id: string;
        pickup_ref_id: string;
        patient_id: string;
        status: string;
        expires_at: string | Date;
      }>(
        `SELECT id, pickup_ref_id, patient_id, status, expires_at
         FROM e_prescriptions
         WHERE id = $1
         FOR UPDATE`,
        [idCheck.data],
      );
      const rx = lockRes.rows[0];
      if (!rx) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Pickup slip not found' });
      }

      const expired = await sweepSinglePrescriptionIfExpired(client, rx.id, new Date());
      if (expired || rx.status === 'EXPIRED_7D') {
        await client.query('COMMIT');
        return reply.code(409).send({
          error: 'SLIP_EXPIRED',
          message: 'This pickup slip has expired after 7 days and cannot be redeemed.',
        });
      }
      if (rx.status === 'REDEEMED_OFFLINE') {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'ALREADY_REDEEMED',
          message: 'Already Redeemed — this pickup slip was already fulfilled at the counter.',
        });
      }
      if (rx.status !== 'ACTIVE_PICKUP') {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'SLIP_NOT_REDEEMABLE',
          message: `Pickup slip cannot be redeemed from status ${rx.status}.`,
        });
      }

      // Deduct quantity AND reserved_quantity across all multi-batch FEFO allocations
      const itemsRes = await client.query<{
        id: string;
        prescribed_qty: number;
        reserved_batch_id: string | null;
        reserved_allocations: Array<{ batchId?: string; quantity?: number }> | null;
      }>(
        `SELECT id, prescribed_qty, reserved_batch_id, reserved_allocations
         FROM e_prescription_items
         WHERE prescription_id = $1
         ORDER BY id ASC`,
        [rx.id],
      );

      const qtyByBatch = new Map<string, number>();
      for (const item of itemsRes.rows) {
        const allocations = Array.isArray(item.reserved_allocations)
          ? item.reserved_allocations.filter(
              (a): a is { batchId: string; quantity: number } =>
                typeof a?.batchId === 'string' && typeof a?.quantity === 'number' && a.quantity > 0,
            )
          : [];
        if (allocations.length > 0) {
          for (const alloc of allocations) {
            qtyByBatch.set(alloc.batchId, (qtyByBatch.get(alloc.batchId) ?? 0) + alloc.quantity);
          }
        } else if (item.reserved_batch_id) {
          qtyByBatch.set(
            item.reserved_batch_id,
            (qtyByBatch.get(item.reserved_batch_id) ?? 0) + item.prescribed_qty,
          );
        }
      }

      const sortedBatchIds = [...qtyByBatch.keys()].sort();
      if (sortedBatchIds.length > 0) {
        const batchRows = await client.query<{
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

        for (const batch of batchRows.rows) {
          const deductQty = qtyByBatch.get(batch.id) ?? 0;
          if (batch.quantity < deductQty || batch.reserved_quantity < deductQty) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'STOCK_RESERVATION_CONFLICT',
              message: 'Reserved batch inventory is insufficient to finalize redemption.',
            });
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

      const updRes = await client.query<{ redeemed_at: string | Date }>(
        `UPDATE e_prescriptions
         SET status = 'REDEEMED_OFFLINE',
             redeemed_at = now(),
             redeemed_by = $2
         WHERE id = $1
         RETURNING redeemed_at`,
        [rx.id, ctx.userId],
      );

      await client.query(
        `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'PICKUP_SLIP_REDEEMED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          rx.id,
          JSON.stringify({ status: 'ACTIVE_PICKUP' }),
          JSON.stringify({ status: 'REDEEMED_OFFLINE' }),
          JSON.stringify({
            pickupRefId: rx.pickup_ref_id,
            handoverNote: parsed.data.handoverNote ?? null,
            batchCount: sortedBatchIds.length,
          }),
        ],
      );

      await client.query(
        `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'PICKUP_SLIP_REDEEMED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          rx.id,
          JSON.stringify({ status: 'ACTIVE_PICKUP' }),
          JSON.stringify({ status: 'REDEEMED_OFFLINE' }),
          JSON.stringify({ pickupRefId: rx.pickup_ref_id, counterFulfillment: true }),
        ],
      );

      await client.query(
        `INSERT INTO notifications (user_id, category, title, body, target_url)
         VALUES ($1, 'Orders', $2, $3, $4)`,
        [
          rx.patient_id,
          `Pickup slip redeemed: ${rx.pickup_ref_id}`,
          `Your prescription slip ${rx.pickup_ref_id} has been redeemed at Clinic Fourteens counter.`,
          `/account/prescriptions/${rx.id}`,
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        slip: {
          id: rx.id,
          pickupRefId: rx.pickup_ref_id,
          status: 'REDEEMED_OFFLINE',
          redeemedAt: new Date(updRes.rows[0]!.redeemed_at).toISOString(),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  app.post(`${prefix}/pickup-slips/:id/void`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Pickup slip not found' });
    }
    const parsed = voidSlipSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Void reason must be 10–300 characters.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const lockRes = await client.query<{
        id: string;
        pickup_ref_id: string;
        patient_id: string;
        status: string;
      }>(
        `SELECT id, pickup_ref_id, patient_id, status
         FROM e_prescriptions WHERE id = $1 FOR UPDATE`,
        [idCheck.data],
      );
      const rx = lockRes.rows[0];
      if (!rx) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Pickup slip not found' });
      }
      if (rx.status !== 'ACTIVE_PICKUP') {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'SLIP_NOT_VOIDABLE',
          message: `Only ACTIVE_PICKUP slips can be voided (current: ${rx.status}).`,
        });
      }

      const releasedUnits = await releasePrescriptionReservationsInTx(client, rx.id);

      await client.query(
        `UPDATE e_prescriptions
         SET status = 'VOIDED',
             void_reason = $2
         WHERE id = $1`,
        [rx.id, parsed.data.voidReason],
      );

      await client.query(
        `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'PICKUP_SLIP_VOIDED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          rx.id,
          JSON.stringify({ status: 'ACTIVE_PICKUP' }),
          JSON.stringify({ status: 'VOIDED' }),
          JSON.stringify({
            pickupRefId: rx.pickup_ref_id,
            voidReason: parsed.data.voidReason,
            releasedUnits,
            monetaryRefundIssued: false,
          }),
        ],
      );

      await client.query(
        `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'PICKUP_SLIP_VOIDED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          rx.id,
          JSON.stringify({ status: 'ACTIVE_PICKUP' }),
          JSON.stringify({ status: 'VOIDED' }),
          JSON.stringify({ pickupRefId: rx.pickup_ref_id, releasedUnits }),
        ],
      );

      await client.query(
        `INSERT INTO notifications (user_id, category, title, body, target_url)
         VALUES ($1, 'Orders', $2, $3, $4)`,
        [
          rx.patient_id,
          `Pickup slip voided: ${rx.pickup_ref_id}`,
          `Your unredeemed pickup slip ${rx.pickup_ref_id} was voided by clinic management. Reason: ${parsed.data.voidReason}`,
          `/account/prescriptions/${rx.id}`,
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        slip: {
          id: rx.id,
          pickupRefId: rx.pickup_ref_id,
          status: 'VOIDED',
          voidReason: parsed.data.voidReason,
          releasedUnits,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // -------------------------------------------------------------------------
  // FR-62: Clinical Ops (Strict Metadata-Only Privacy Wall)
  // -------------------------------------------------------------------------
  app.get(`${prefix}/clinical-ops/overview`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const [apptKpi, chatKpi, busyDocs] = await Promise.all([
      pool.query<{ pending_confirm: string; awaiting_pay: string }>(
        `SELECT
           count(*) FILTER (WHERE status = 'PENDING_DOCTOR_CONFIRM')::text AS pending_confirm,
           count(*) FILTER (WHERE status = 'AWAITING_PAYMENT_24H')::text AS awaiting_pay
         FROM appointments`,
      ),
      pool.query<{ active_chats: string }>(
        `SELECT count(*)::text AS active_chats
         FROM consultation_sessions
         WHERE status = ANY($1::chat_status_enum[])`,
        [[...ACTIVE_LIVE_CHAT_STATUSES]],
      ),
      pool.query<{ busy_docs: string }>(
        `SELECT count(*)::text AS busy_docs FROM (
           SELECT doctor_id
           FROM consultation_sessions
           WHERE status = ANY($1::chat_status_enum[])
           GROUP BY doctor_id
           HAVING count(*) >= $2
         ) t`,
        [[...ACTIVE_LIVE_CHAT_STATUSES], MAX_ACTIVE_CHATS_PER_DOCTOR],
      ),
    ]);

    return reply.code(200).send({
      kpis: {
        pendingDoctorConfirm: Number(apptKpi.rows[0]?.pending_confirm ?? 0),
        awaitingPayment24h: Number(apptKpi.rows[0]?.awaiting_pay ?? 0),
        liveChatsActive: Number(chatKpi.rows[0]?.active_chats ?? 0),
        doctorsBusyCap: Number(busyDocs.rows[0]?.busy_docs ?? 0),
      },
    });
  });

  app.get(`${prefix}/clinical-ops/appointments`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as { status?: string; from?: string; to?: string; page?: string; pageSize?: string };
    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const { fromIso, toExclusiveIso } = parseDateRange(query.from, query.to);
    const where: string[] = [];
    const params: unknown[] = [];

    if (query.status && /^[A-Z0-9_]+$/.test(query.status.toUpperCase())) {
      params.push(query.status.toUpperCase());
      where.push(`a.status::text = $${params.length}`);
    }
    if (fromIso) {
      params.push(fromIso);
      where.push(`a.slot_start_at >= $${params.length}::timestamptz`);
    }
    if (toExclusiveIso) {
      params.push(toExclusiveIso);
      where.push(`a.slot_start_at < $${params.length}::timestamptz`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countParams = [...params];
    params.push(pageSize, offset);

    const [countRes, rowsRes] = await Promise.all([
      pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM appointments a ${whereSql}`, countParams),
      pool.query<{
        id: string;
        appointment_ref: string;
        patient_name: string;
        doctor_name: string;
        specialty: string;
        slot_start_at: string | Date;
        slot_end_at: string | Date;
        fee_idr: string;
        status: string;
      }>(
        `SELECT a.id, a.appointment_ref, pu.full_name AS patient_name,
                du.full_name AS doctor_name, ds.name AS specialty,
                a.slot_start_at, a.slot_end_at, a.fee_idr::text, a.status
         FROM appointments a
         JOIN users pu ON pu.id = a.patient_id
         JOIN users du ON du.id = a.doctor_id
         JOIN doctor_profiles dp ON dp.user_id = a.doctor_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         ${whereSql}
         ORDER BY a.slot_start_at ASC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
    ]);

    return reply.code(200).send({
      pagination: { page, pageSize, total: Number(countRes.rows[0]?.cnt ?? 0) },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        appointmentRef: r.appointment_ref,
        patientLabel: maskPatientLabel(r.patient_name),
        doctorName: r.doctor_name,
        specialty: r.specialty,
        slotStartAt: new Date(r.slot_start_at).toISOString(),
        slotEndAt: new Date(r.slot_end_at).toISOString(),
        slotLabelWib: getWibClock(new Date(r.slot_start_at)).timestampLabel,
        feeIdr: Number(r.fee_idr),
        status: r.status,
        allowedNextStatuses: ALLOWED_APPT_OPS_TRANSITIONS[r.status] ?? [],
      })),
    });
  });

  app.patch(`${prefix}/clinical-ops/appointments/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Appointment not found' });
    }
    const parsed = updateApptOpsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid appointment update.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        appointment_ref: string;
        patient_id: string;
        status: string;
      }>(
        `SELECT id, appointment_ref, patient_id, status
         FROM appointments WHERE id = $1 FOR UPDATE`,
        [idCheck.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Appointment not found' });
      }

      const allowed = ALLOWED_APPT_OPS_TRANSITIONS[cur.status] ?? [];
      if (!allowed.includes(parsed.data.status)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'INVALID_STATE_TRANSITION',
          message: `Cannot transition appointment from ${cur.status} to ${parsed.data.status}.`,
        });
      }

      await client.query(
        `UPDATE appointments SET status = $2::appt_status_enum, updated_at = now() WHERE id = $1`,
        [cur.id, parsed.data.status],
      );

      await client.query(
        `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'APPOINTMENT_OPS_UPDATED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          JSON.stringify({ status: cur.status }),
          JSON.stringify({ status: parsed.data.status }),
          JSON.stringify({ appointmentRef: cur.appointment_ref, note: parsed.data.note ?? null }),
        ],
      );

      await client.query(
        `INSERT INTO notifications (user_id, category, title, body, target_url)
         VALUES ($1, 'Appointments', $2, $3, $4)`,
        [
          cur.patient_id,
          `Appointment update: ${cur.appointment_ref}`,
          `Your clinic visit ${cur.appointment_ref} is now ${parsed.data.status.replace(/_/g, ' ')}.`,
          `/account/appointments/${cur.id}`,
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        appointment: {
          id: cur.id,
          appointmentRef: cur.appointment_ref,
          status: parsed.data.status,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // Strict Privacy Wall: NEVER selects or serializes consultation_messages
  app.get(`${prefix}/clinical-ops/chats`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as { status?: string; page?: string; pageSize?: string };
    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const where: string[] = [];
    const params: unknown[] = [];

    if (query.status && /^[A-Z0-9_]+$/.test(query.status.toUpperCase())) {
      params.push(query.status.toUpperCase());
      where.push(`cs.status::text = $${params.length}`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countParams = [...params];
    params.push(pageSize, offset);

    const [countRes, rowsRes] = await Promise.all([
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM consultation_sessions cs ${whereSql}`,
        countParams,
      ),
      pool.query<{
        id: string;
        doctor_name: string;
        specialty: string;
        patient_name: string;
        consultation_type: string;
        fee_idr: string;
        status: string;
        started_at: string | Date | null;
        wrap_up_at: string | Date | null;
        closure_reason: string | null;
        has_e_prescription: boolean;
        doctor_active_load: string;
        created_at: string | Date;
      }>(
        `SELECT cs.id, du.full_name AS doctor_name, ds.name AS specialty,
                pu.full_name AS patient_name, cs.consultation_type,
                cs.fee_idr::text, cs.status, cs.started_at, cs.wrap_up_at,
                cs.closure_reason, cs.has_e_prescription, cs.created_at,
                (SELECT count(*) FROM consultation_sessions cs2
                 WHERE cs2.doctor_id = cs.doctor_id
                   AND cs2.status = ANY($${params.length + 1}::chat_status_enum[]))::text AS doctor_active_load
         FROM consultation_sessions cs
         JOIN users du ON du.id = cs.doctor_id
         JOIN doctor_profiles dp ON dp.user_id = cs.doctor_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         JOIN users pu ON pu.id = cs.patient_id
         ${whereSql}
         ORDER BY cs.created_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        [...params, [...ACTIVE_LIVE_CHAT_STATUSES]],
      ),
    ]);

    return reply.code(200).send({
      privacyWallEnforced: true,
      pagination: { page, pageSize, total: Number(countRes.rows[0]?.cnt ?? 0) },
      items: rowsRes.rows.map((r) => {
        const load = Number(r.doctor_active_load ?? 0);
        return {
          sessionId: r.id,
          sessionRef: `CS-${r.id.slice(0, 8).toUpperCase()}`,
          doctorName: r.doctor_name,
          specialty: r.specialty,
          patientLabel: maskPatientLabel(r.patient_name),
          consultationType: r.consultation_type,
          feeIdr: Number(r.fee_idr),
          paymentTimestamp: new Date(r.created_at).toISOString(),
          status: r.status,
          startedAt: toIsoOrNull(r.started_at),
          wrapUpAt: toIsoOrNull(r.wrap_up_at),
          closureReason: r.closure_reason,
          doctorBusyLoad: `${load}/5`,
          hasEPrescription: r.has_e_prescription,
        };
      }),
    });
  });

  // -------------------------------------------------------------------------
  // FR-63: Support Tickets Ops & UU PDP 3x24h SLA
  // -------------------------------------------------------------------------
  app.get(`${prefix}/tickets`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as {
      status?: string;
      priority?: string;
      category?: string;
      from?: string;
      to?: string;
      q?: string;
      page?: string;
      pageSize?: string;
    };

    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const { fromIso, toExclusiveIso } = parseDateRange(query.from, query.to);
    const where: string[] = [];
    const params: unknown[] = [];

    if (query.status) {
      const statuses = query.status
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z_]+$/.test(s));
      if (statuses.length > 0) {
        params.push(statuses);
        where.push(`st.status::text = ANY($${params.length}::text[])`);
      }
    }
    if (query.priority && /^[A-Z_]+$/.test(query.priority.toUpperCase())) {
      params.push(query.priority.toUpperCase());
      where.push(`st.priority::text = $${params.length}`);
    }
    if (query.category && /^[A-Z_]+$/.test(query.category.toUpperCase())) {
      params.push(query.category.toUpperCase());
      where.push(`st.category::text = $${params.length}`);
    }
    if (fromIso) {
      params.push(fromIso);
      where.push(`st.created_at >= $${params.length}::timestamptz`);
    }
    if (toExclusiveIso) {
      params.push(toExclusiveIso);
      where.push(`st.created_at < $${params.length}::timestamptz`);
    }
    if (query.q && query.q.trim()) {
      params.push(`%${query.q.trim()}%`);
      where.push(`(st.ticket_ref ILIKE $${params.length} OR st.subject ILIKE $${params.length})`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countParams = [...params];
    params.push(pageSize, offset);

    const [kpiRes, countRes, rowsRes] = await Promise.all([
      pool.query<{
        open_tickets: string;
        uupdp_sla: string;
        urgent_high: string;
        resolved_7d: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE status IN ('OPEN','IN_REVIEW','IN_PROGRESS','AWAITING_CUSTOMER','WAITING_USER'))::text AS open_tickets,
           count(*) FILTER (WHERE category = 'PRIVACY_DATA_RIGHTS_UUPDP' AND status IN ('OPEN','IN_REVIEW','IN_PROGRESS','AWAITING_CUSTOMER','WAITING_USER'))::text AS uupdp_sla,
           count(*) FILTER (WHERE priority IN ('HIGH','URGENT') AND status NOT IN ('RESOLVED','CLOSED'))::text AS urgent_high,
           count(*) FILTER (WHERE status IN ('RESOLVED','CLOSED') AND updated_at >= now() - INTERVAL '7 days')::text AS resolved_7d
         FROM support_tickets`,
      ),
      pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM support_tickets st ${whereSql}`, countParams),
      pool.query<{
        id: string;
        ticket_ref: string;
        category: string;
        priority: string;
        status: string;
        linked_ref_id: string | null;
        subject: string;
        sla_due_at: string | Date | null;
        full_name: string;
        created_at: string | Date;
        updated_at: string | Date;
      }>(
        `SELECT st.id, st.ticket_ref, st.category, st.priority, st.status, st.linked_ref_id,
                st.subject, st.sla_due_at, u.full_name, st.created_at, st.updated_at
         FROM support_tickets st
         JOIN users u ON u.id = st.user_id
         ${whereSql}
         ORDER BY
           CASE WHEN st.category = 'PRIVACY_DATA_RIGHTS_UUPDP' AND st.status NOT IN ('RESOLVED','CLOSED') THEN 0 ELSE 1 END,
           st.updated_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    return reply.code(200).send({
      kpis: {
        openTickets: Number(kpi?.open_tickets ?? 0),
        uupdpSlaActive: Number(kpi?.uupdp_sla ?? 0),
        urgentHighPriority: Number(kpi?.urgent_high ?? 0),
        resolved7d: Number(kpi?.resolved_7d ?? 0),
      },
      pagination: { page, pageSize, total: Number(countRes.rows[0]?.cnt ?? 0) },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        ticketRef: r.ticket_ref,
        customerLabel: maskPatientLabel(r.full_name),
        category: normalizeTicketCategory(r.category),
        priority: r.priority,
        status: normalizeTicketStatus(r.status),
        linkedRefId: r.linked_ref_id,
        subject: r.subject,
        slaDueAt: toIsoOrNull(r.sla_due_at),
        isUupdpPrivacy: r.category === 'PRIVACY_DATA_RIGHTS_UUPDP',
        createdAt: new Date(r.created_at).toISOString(),
        updatedAtWib: getWibClock(new Date(r.updated_at)).timestampLabel,
      })),
    });
  });

  app.get(`${prefix}/tickets/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ticket not found' });
    }

    const tRes = await pool.query<{
      id: string;
      ticket_ref: string;
      category: string;
      priority: string;
      status: string;
      linked_ref_id: string | null;
      subject: string;
      sla_due_at: string | Date | null;
      full_name: string;
      created_at: string | Date;
      updated_at: string | Date;
    }>(
      `SELECT st.id, st.ticket_ref, st.category, st.priority, st.status, st.linked_ref_id,
              st.subject, st.sla_due_at, u.full_name, st.created_at, st.updated_at
       FROM support_tickets st
       JOIN users u ON u.id = st.user_id
       WHERE st.id = $1
       LIMIT 1`,
      [idCheck.data],
    );
    const t = tRes.rows[0];
    if (!t) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ticket not found' });
    }

    const msgRes = await pool.query<{
      id: string;
      body: string;
      attachment_webp_keys: string[] | null;
      is_internal: boolean;
      sender_name: string;
      sender_role: string;
      created_at: string | Date;
    }>(
      `SELECT m.id, m.body, m.attachment_webp_keys, m.is_internal,
              u.full_name AS sender_name, u.role::text AS sender_role, m.created_at
       FROM support_ticket_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.ticket_id = $1
       ORDER BY m.created_at ASC`,
      [t.id],
    );

    return reply.code(200).send({
      ticket: {
        id: t.id,
        ticketRef: t.ticket_ref,
        customerLabel: maskPatientLabel(t.full_name),
        category: normalizeTicketCategory(t.category),
        priority: t.priority,
        status: normalizeTicketStatus(t.status),
        linkedRefId: t.linked_ref_id,
        subject: t.subject,
        slaDueAt: toIsoOrNull(t.sla_due_at),
        isUupdpPrivacy: t.category === 'PRIVACY_DATA_RIGHTS_UUPDP',
        createdAt: new Date(t.created_at).toISOString(),
        updatedAt: new Date(t.updated_at).toISOString(),
        messages: msgRes.rows.map((m) => ({
          id: m.id,
          senderName: m.sender_role === 'CUSTOMER' ? maskPatientLabel(m.sender_name) : m.sender_name,
          senderRole: m.sender_role,
          isInternal: m.is_internal,
          body: m.body,
          attachmentUrls: (Array.isArray(m.attachment_webp_keys) ? m.attachment_webp_keys : [])
            .map((key) => toTicketAttachmentUrl(t.id, key))
            .filter((u): u is string => Boolean(u)),
          createdAt: new Date(m.created_at).toISOString(),
          createdAtWib: getWibClock(new Date(m.created_at)).timestampLabel,
        })),
      },
    });
  });

  app.patch(`${prefix}/tickets/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ticket not found' });
    }
    const parsed = updateTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid ticket update.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        ticket_ref: string;
        user_id: string;
        status: string;
        priority: string;
      }>(
        `SELECT id, ticket_ref, user_id, status, priority
         FROM support_tickets WHERE id = $1 FOR UPDATE`,
        [idCheck.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ticket not found' });
      }

      const nextStatus = parsed.data.status ?? cur.status;
      const nextPriority = parsed.data.priority ?? cur.priority;

      await client.query(
        `UPDATE support_tickets
         SET status = $2::ticket_status_enum,
             priority = $3::ticket_prio_enum,
             updated_at = now()
         WHERE id = $1`,
        [cur.id, nextStatus, nextPriority],
      );

      await client.query(
        `INSERT INTO support_tickets_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'TICKET_UPDATED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          JSON.stringify({ status: cur.status, priority: cur.priority }),
          JSON.stringify({ status: nextStatus, priority: nextPriority }),
          JSON.stringify({ ticketRef: cur.ticket_ref }),
        ],
      );

      if (nextStatus !== cur.status) {
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Tickets', $2, $3, $4)`,
          [
            cur.user_id,
            `Ticket status updated: ${cur.ticket_ref}`,
            `Support ticket ${cur.ticket_ref} is now ${nextStatus.replace(/_/g, ' ')}.`,
            `/account/tickets/${cur.id}`,
          ],
        );
      }

      await client.query('COMMIT');
      return reply.code(200).send({
        ticket: {
          id: cur.id,
          ticketRef: cur.ticket_ref,
          status: normalizeTicketStatus(nextStatus),
          priority: nextPriority,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  app.post(`${prefix}/tickets/:id/replies`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ticket not found' });
    }
    const parsed = staffTicketReplySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid reply message.',
      });
    }

    const bodyText = sanitizePlainText(parsed.data.body);
    const { isInternal, setAwaitingCustomer } = parsed.data;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        ticket_ref: string;
        user_id: string;
        status: string;
      }>(
        `SELECT id, ticket_ref, user_id, status
         FROM support_tickets WHERE id = $1 FOR UPDATE`,
        [idCheck.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ticket not found' });
      }

      const msgRes = await client.query<{ id: string; created_at: string | Date }>(
        `INSERT INTO support_ticket_messages (ticket_id, sender_id, body, is_internal)
         VALUES ($1, $2, $3, $4)
         RETURNING id, created_at`,
        [cur.id, ctx.userId, bodyText, isInternal],
      );

      let nextStatus = cur.status;
      if (!isInternal && setAwaitingCustomer && ['OPEN', 'IN_REVIEW', 'IN_PROGRESS'].includes(cur.status)) {
        nextStatus = 'AWAITING_CUSTOMER';
      }

      await client.query(
        `UPDATE support_tickets SET status = $2::ticket_status_enum, updated_at = now() WHERE id = $1`,
        [cur.id, nextStatus],
      );

      await client.query(
        `INSERT INTO support_tickets_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, $4, 'SUCCESS', $5::jsonb, $6::jsonb, $7::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          isInternal ? 'TICKET_INTERNAL_NOTE_ADDED' : 'TICKET_STAFF_REPLIED',
          JSON.stringify({ status: cur.status }),
          JSON.stringify({ status: nextStatus, isInternal }),
          JSON.stringify({ ticketRef: cur.ticket_ref, messageId: msgRes.rows[0]!.id }),
        ],
      );

      if (!isInternal) {
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Tickets', $2, $3, $4)`,
          [
            cur.user_id,
            `New reply on ${cur.ticket_ref}`,
            'Clinic Fourteens Support replied to your ticket.',
            `/account/tickets/${cur.id}`,
          ],
        );
      }

      await client.query('COMMIT');
      return reply.code(201).send({
        reply: {
          id: msgRes.rows[0]!.id,
          isInternal,
          body: bodyText,
          createdAt: new Date(msgRes.rows[0]!.created_at).toISOString(),
        },
        ticketStatus: normalizeTicketStatus(nextStatus),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // -------------------------------------------------------------------------
  // FR-69: Payment Reconciliation Alerts (Manager & Developer ONLY)
  // -------------------------------------------------------------------------
  app.get(`${prefix}/reconciliation-alerts`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const query = req.query as { status?: string; from?: string; to?: string };
    const { fromIso, toExclusiveIso } = parseDateRange(query.from, query.to);
    const where: string[] = [];
    const params: unknown[] = [];

    if (query.status && /^[A-Z_]+$/.test(query.status.toUpperCase())) {
      params.push(query.status.toUpperCase());
      where.push(`a.status = $${params.length}`);
    }
    if (fromIso) {
      params.push(fromIso);
      where.push(`a.created_at >= $${params.length}::timestamptz`);
    }
    if (toExclusiveIso) {
      params.push(toExclusiveIso);
      where.push(`a.created_at < $${params.length}::timestamptz`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rowsRes = await pool.query<{
      id: string;
      payment_tx_id: string;
      target_type: string;
      target_id: string;
      reason: string;
      status: string;
      resolution_note: string | null;
      resolved_by_name: string | null;
      resolved_at: string | Date | null;
      amount_idr: string;
      method: string;
      created_at: string | Date;
    }>(
      `SELECT a.id, a.payment_tx_id, a.target_type, a.target_id, a.reason, a.status,
              a.resolution_note, ru.full_name AS resolved_by_name, a.resolved_at,
              pt.amount_idr::text, pt.method::text, a.created_at
       FROM payment_reconciliation_alerts a
       JOIN payment_transactions pt ON pt.id = a.payment_tx_id
       LEFT JOIN users ru ON ru.id = a.resolved_by
       ${whereSql}
       ORDER BY CASE WHEN a.status = 'OPEN' THEN 0 ELSE 1 END, a.created_at DESC
       LIMIT 100`,
      params,
    );

    const openCount = rowsRes.rows.filter((r) => r.status === 'OPEN').length;
    const reconciledCount = rowsRes.rows.filter((r) => r.status === 'RECONCILED').length;

    return reply.code(200).send({
      kpis: {
        openAlerts: openCount,
        reconciledAlerts: reconciledCount,
        totalAlerts: rowsRes.rows.length,
      },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        paymentTxId: r.payment_tx_id,
        targetType: r.target_type,
        targetId: r.target_id,
        method: r.method,
        amountIdr: Number(r.amount_idr),
        reason: r.reason,
        status: r.status,
        resolutionNote: r.resolution_note,
        resolvedByName: r.resolved_by_name,
        resolvedAt: toIsoOrNull(r.resolved_at),
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
      })),
    });
  });

  app.post(`${prefix}/reconciliation-alerts/:id/resolve`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Alert not found' });
    }
    const parsed = resolveReconSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Resolution note must be 10–500 characters.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        target_type: string;
        target_id: string;
        status: string;
      }>(
        `SELECT id, target_type, target_id, status
         FROM payment_reconciliation_alerts
         WHERE id = $1
         FOR UPDATE`,
        [idCheck.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Alert not found' });
      }
      if (cur.status !== 'OPEN') {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'ALREADY_RECONCILED',
          message: 'This payment reconciliation alert has already been closed.',
        });
      }

      const updRes = await client.query<{ resolved_at: string | Date }>(
        `UPDATE payment_reconciliation_alerts
         SET status = 'RECONCILED',
             resolution_note = $2,
             resolved_by = $3,
             resolved_at = now()
         WHERE id = $1
         RETURNING resolved_at`,
        [cur.id, parsed.data.resolutionNote, ctx.userId],
      );

      await client.query(
        `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'PAYMENT_RECONCILIATION_RESOLVED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          JSON.stringify({ status: 'OPEN' }),
          JSON.stringify({ status: 'RECONCILED' }),
          JSON.stringify({
            targetType: cur.target_type,
            targetId: cur.target_id,
            resolutionNote: parsed.data.resolutionNote,
          }),
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        alert: {
          id: cur.id,
          status: 'RECONCILED',
          resolutionNote: parsed.data.resolutionNote,
          resolvedAt: new Date(updRes.rows[0]!.resolved_at).toISOString(),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });
}
