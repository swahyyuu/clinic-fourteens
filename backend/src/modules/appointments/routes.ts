import type { PaymentMethod } from '@clinic-fourteens/shared';
import {
  CLINIC_APPOINTMENT_LOCATION,
  PAYMENT_METHODS,
  accountAppointmentsQuerySchema,
  buildAppointmentIcs,
  isAppointmentCalendarExportable,
  sanitizeCalendarFilenameSegment,
  wibDateOnlySchema,
} from '@clinic-fourteens/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createPaymentGatewayAdapter } from '../../adapters/payment-gateway.adapter.js';
import { pool } from '../../db/client.js';
import { sweepSingleAppointmentIfExpiredInTx } from '../../jobs/expiry-sweeps.js';
import { resolveRequestHostKind } from '../../security/host-guard.js';
import {
  requireIdempotencyKey,
  storeIdempotencyResponse,
} from '../../security/idempotency.js';
import {
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { resolveSingleConsultationFee } from '../public-seo/consultation-discounts.js';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  BREAK_SLOT_TIMES,
  buildDailyWibSlots,
  generateAppointmentRef,
  getEarliestBookableDateWib,
  getWibSlotDateAndTime,
  isDateAtLeastTwoDaysAheadWib,
  isSlotStartValidWib,
  isValidCalendarDateIso,
  normalizeDbTimeHHMM,
  UNPAID_CANCELLABLE_APPOINTMENT_STATUSES,
  wibDateTimeToUtcDate,
} from './helpers.js';

const uuidSchema = z.string().uuid();
const paymentMethodSchema = z.enum(PAYMENT_METHODS);

const createAppointmentBodySchema = z
  .object({
    doctorId: uuidSchema,
    slotStartAt: z.string().datetime({ offset: true }),
    visitReason: z.string().trim().min(10, 'Visit reason must be 10-300 characters.').max(300),
  })
  .strict();

const payAppointmentBodySchema = z
  .object({
    paymentMethod: paymentMethodSchema,
  })
  .strict();

const slotsQuerySchema = z.object({
  date: wibDateOnlySchema,
});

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

interface AppointmentDbRow {
  id: string;
  appointment_ref: string;
  patient_id: string;
  patient_name: string;
  doctor_id: string;
  doctor_name: string;
  specialty_name: string;
  slot_start_at: string | Date;
  slot_end_at: string | Date;
  visit_reason: string;
  fee_idr: string;
  original_fee_idr: string | null;
  discount_percent: number;
  final_fee_idr: string | null;
  discount_source: string;
  status: string;
  decline_note: string | null;
  confirmed_at: string | Date | null;
  payment_expires_at: string | Date | null;
  paid_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
}

function serializeAppointment(row: AppointmentDbRow) {
  const slotMeta = getWibSlotDateAndTime(row.slot_start_at);
  return {
    id: row.id,
    appointmentRef: row.appointment_ref,
    patientId: row.patient_id,
    patientName: row.patient_name,
    doctorId: row.doctor_id,
    doctorName: row.doctor_name,
    specialtyName: row.specialty_name,
    slotStartAt: new Date(row.slot_start_at).toISOString(),
    slotEndAt: new Date(row.slot_end_at).toISOString(),
    slotDateWib: slotMeta.dateWib,
    slotTimeWib: slotMeta.startTime,
    slotLabelWib: slotMeta.labelWib,
    visitReason: row.visit_reason,
    feeIdr: row.fee_idr,
    originalFeeIdr: row.original_fee_idr ?? row.fee_idr,
    discountPercent: Number(row.discount_percent ?? 0),
    finalFeeIdr: row.final_fee_idr ?? row.fee_idr,
    discountSource: row.discount_source ?? 'NONE',
    status: row.status,
    declineNote: row.decline_note ?? null,
    confirmedAt: row.confirmed_at ? new Date(row.confirmed_at).toISOString() : null,
    paymentExpiresAt: row.payment_expires_at ? new Date(row.payment_expires_at).toISOString() : null,
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    canPay: row.status === 'AWAITING_PAYMENT_24H',
    canCancelUnpaid: (UNPAID_CANCELLABLE_APPOINTMENT_STATUSES as readonly string[]).includes(
      row.status,
    ),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function appointmentsRoutes(app: FastifyInstance) {
  const paymentGateway = createPaymentGatewayAdapter();

  // 1. Public 30-Min Slot Discovery (FR-39)
  app.get('/api/public/doctors/:id/slots', async (req, reply) => {
    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const now = new Date();
    const earliestBookableDateWib = getEarliestBookableDateWib(now);

    const parsedQuery = slotsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success || !isValidCalendarDateIso(parsedQuery.data.date)) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Provide a valid date in YYYY-MM-DD format.',
        earliestBookableDateWib,
      });
    }

    const targetDate = parsedQuery.data.date;
    if (!isDateAtLeastTwoDaysAheadWib(targetDate, now)) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: `Clinic appointments must be requested at least 2 calendar days in advance in Asia/Jakarta (WIB). Earliest bookable date: ${earliestBookableDateWib}.`,
        earliestBookableDateWib,
      });
    }

    const dayStartUtc = wibDateTimeToUtcDate(targetDate, '00:00');
    const dayEndUtc = new Date(dayStartUtc.getTime() + 24 * 60 * 60 * 1000);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const docRes = await client.query<{
        user_id: string;
        full_name: string;
        specialty_name: string;
        appointment_fee_idr: string;
        break_blocked: boolean;
      }>(
        `SELECT dp.user_id, u.full_name, ds.name AS specialty_name,
                dp.appointment_fee_idr::text, dp.break_blocked
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         WHERE dp.user_id = $1 AND u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         LIMIT 1`,
        [parsedId.data],
      );
      const doc = docRes.rows[0];
      if (!doc) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      // Lazy expiry sweep for this doctor's AWAITING_PAYMENT_24H rows on the target date
      const dueRes = await client.query<{ id: string }>(
        `SELECT id FROM appointments
         WHERE doctor_id = $1
           AND status = 'AWAITING_PAYMENT_24H'
           AND slot_start_at >= $2::timestamptz
           AND slot_start_at < $3::timestamptz
           AND payment_expires_at IS NOT NULL
           AND payment_expires_at <= $4::timestamptz
         ORDER BY id ASC`,
        [doc.user_id, dayStartUtc.toISOString(), dayEndUtc.toISOString(), now.toISOString()],
      );
      for (const row of dueRes.rows) {
        await sweepSingleAppointmentIfExpiredInTx(client, row.id, now);
      }

      const [blocksRes, apptsRes] = await Promise.all([
        client.query<{ slot_start_time: string | null; reason: string | null }>(
          `SELECT slot_start_time::text, reason
           FROM doctor_schedule_blocks
           WHERE doctor_id = $1 AND block_date = $2::date`,
          [doc.user_id, targetDate],
        ),
        client.query<{ slot_start_at: string | Date }>(
          `SELECT slot_start_at
           FROM appointments
           WHERE doctor_id = $1
             AND slot_start_at >= $2::timestamptz
             AND slot_start_at < $3::timestamptz
             AND status = ANY($4::appt_status_enum[])`,
          [
            doc.user_id,
            dayStartUtc.toISOString(),
            dayEndUtc.toISOString(),
            [...ACTIVE_APPOINTMENT_STATUSES],
          ],
        ),
      ]);
      await client.query('COMMIT');

      const fullDateBlocked = blocksRes.rows.some((b) => b.slot_start_time === null);
      const blockedTimes = new Set(
        blocksRes.rows
          .map((b) => normalizeDbTimeHHMM(b.slot_start_time))
          .filter((t): t is string => t !== null),
      );
      const bookedStarts = new Set(apptsRes.rows.map((a) => new Date(a.slot_start_at).getTime()));

      const baseSlots = buildDailyWibSlots(targetDate, doc.break_blocked);
      const slots = baseSlots.map((slot) => {
        let available = true;
        let unavailableReason: string | null = null;
        if (fullDateBlocked) {
          available = false;
          unavailableReason = 'Doctor unavailable on this date';
        } else if (blockedTimes.has(slot.startTime)) {
          available = false;
          unavailableReason = 'Blocked by doctor';
        } else if (bookedStarts.has(slot.startMs)) {
          available = false;
          unavailableReason = 'Already reserved';
        }
        return {
          dateWib: slot.dateWib,
          startTime: slot.startTime,
          endTime: slot.endTime,
          startAt: slot.startAtIso,
          endAt: slot.endAtIso,
          isBreakWindow: slot.isBreakWindow,
          available,
          unavailableReason,
        };
      });

      const availableSlots = slots.filter((s) => s.available);
      return reply.code(200).send({
        doctorId: doc.user_id,
        doctorName: doc.full_name,
        specialtyName: doc.specialty_name,
        appointmentFeeIdr: doc.appointment_fee_idr,
        dateWib: targetDate,
        earliestBookableDateWib,
        breakBlocked: doc.break_blocked,
        fullDateBlocked,
        totalSlotCount: slots.length,
        bookableSlotCount: availableSlots.length,
        slots,
        availableSlots,
        serverNow: now.toISOString(),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // 2. Patient Appointment Request (FR-40)
  app.post(
    '/api/appointments',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      if (ctx.role === 'DOCTOR') {
        return reply.code(403).send({
          error: 'DOCTOR_CANNOT_INTERACT_WITH_DOCTOR',
          message: 'Doctor accounts cannot book clinic appointments with other doctors.',
        });
      }

      // Explicit BOPLA guard rejecting fee/discount/status/coupon tampering with 422
      const rawBody =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if (
        'fee_idr' in rawBody ||
        'feeIdr' in rawBody ||
        'originalFeeIdr' in rawBody ||
        'original_fee_idr' in rawBody ||
        'finalFeeIdr' in rawBody ||
        'final_fee_idr' in rawBody ||
        'discountPercent' in rawBody ||
        'discount_percent' in rawBody ||
        'discountSource' in rawBody ||
        'discount_source' in rawBody ||
        'status' in rawBody ||
        'couponCode' in rawBody ||
        'coupon_code' in rawBody
      ) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message:
            'Tampered fee, discount, status, or coupon fields are not permitted on appointment requests.',
        });
      }

      const parsed = createAppointmentBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid appointment request details.',
        });
      }

      const idemp = await requireIdempotencyKey(req, reply, ctx.userId);
      if (!idemp) return;

      const now = new Date();
      const slotStartDate = new Date(parsed.data.slotStartAt);
      const slotCheck = isSlotStartValidWib(slotStartDate, now);
      if (!slotCheck.valid) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: slotCheck.reason,
          earliestBookableDateWib: getEarliestBookableDateWib(now),
        });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Lock doctor_profiles FIRST to serialize slot blocks + bookings
        const docRes = await client.query<{
          user_id: string;
          full_name: string;
          specialization_id: string;
          specialty_name: string;
          appointment_fee_idr: string;
          break_blocked: boolean;
          user_status: string;
          user_role: string;
        }>(
          `SELECT dp.user_id, u.full_name, dp.specialization_id, ds.name AS specialty_name,
                  dp.appointment_fee_idr::text, dp.break_blocked,
                  u.status AS user_status, u.role AS user_role
           FROM doctor_profiles dp
           JOIN users u ON u.id = dp.user_id
           JOIN doctor_specializations ds ON ds.id = dp.specialization_id
           WHERE dp.user_id = $1
           FOR UPDATE OF dp`,
          [parsed.data.doctorId],
        );
        const doc = docRes.rows[0];
        if (!doc || doc.user_status !== 'ACTIVE' || doc.user_role !== 'DOCTOR') {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        // Lazy expiry sweep on this specific slot
        const existingRes = await client.query<{ id: string }>(
          `SELECT id FROM appointments
           WHERE doctor_id = $1
             AND slot_start_at = $2::timestamptz
             AND status = 'AWAITING_PAYMENT_24H'`,
          [doc.user_id, slotStartDate.toISOString()],
        );
        for (const existing of existingRes.rows) {
          await sweepSingleAppointmentIfExpiredInTx(client, existing.id, now);
        }

        if (doc.break_blocked && BREAK_SLOT_TIMES.has(slotCheck.startTime)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'SLOT_UNAVAILABLE',
            message: 'This slot falls inside the doctor break window (11:30-13:00 WIB).',
          });
        }

        const blockRes = await client.query<{ id: string }>(
          `SELECT id FROM doctor_schedule_blocks
           WHERE doctor_id = $1
             AND block_date = $2::date
             AND (slot_start_time IS NULL OR slot_start_time = $3::time)
           LIMIT 1`,
          [doc.user_id, slotCheck.dateWib, `${slotCheck.startTime}:00`],
        );
        if (blockRes.rows[0]) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'SLOT_UNAVAILABLE',
            message: 'This date or 30-minute slot has been blocked by the doctor.',
          });
        }

        // Paid Finality snapshot: compute effective non-stackable discount server-side once at creation
        const resolvedFee = await resolveSingleConsultationFee(client, {
          doctorId: doc.user_id,
          specialtyId: doc.specialization_id,
          consultationType: 'APPOINTMENT',
          baseFeeIdr: BigInt(doc.appointment_fee_idr),
        });

        const appointmentRef = generateAppointmentRef(now);
        const insertRes = await client.query<{
          id: string;
          created_at: string | Date;
          updated_at: string | Date;
        }>(
          `INSERT INTO appointments (
             appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at,
             visit_reason, fee_idr, original_fee_idr, discount_percent, final_fee_idr, discount_source, status
           ) VALUES (
             $1, $2, $3, $4::timestamptz, $5::timestamptz,
             $6, $7::bigint, $8::bigint, $9, $7::bigint, $10, 'PENDING_DOCTOR_CONFIRM'
           )
           RETURNING id, created_at, updated_at`,
          [
            appointmentRef,
            ctx.userId,
            doc.user_id,
            slotStartDate.toISOString(),
            slotCheck.endAt.toISOString(),
            parsed.data.visitReason,
            resolvedFee.finalFeeIdr.toString(),
            resolvedFee.originalFeeIdr.toString(),
            resolvedFee.discountPercent,
            resolvedFee.discountSource,
          ],
        );
        const created = insertRes.rows[0]!;

        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Appointments', $2, $3, $4)`,
          [
            doc.user_id,
            `New Appointment Request (${appointmentRef})`,
            `A patient requested ${slotCheck.dateWib} ${slotCheck.startTime} WIB. Confirm or decline from your Live Calendar.`,
            '/doctor/workspace/calendar',
          ],
        );

        await client.query('COMMIT');

        const responseBody = {
          appointment: {
            id: created.id,
            appointmentRef,
            patientId: ctx.userId,
            doctorId: doc.user_id,
            doctorName: doc.full_name,
            specialtyName: doc.specialty_name,
            slotStartAt: slotStartDate.toISOString(),
            slotEndAt: slotCheck.endAt.toISOString(),
            slotDateWib: slotCheck.dateWib,
            slotTimeWib: slotCheck.startTime,
            slotLabelWib: getWibSlotDateAndTime(slotStartDate).labelWib,
            visitReason: parsed.data.visitReason,
            feeIdr: resolvedFee.finalFeeIdr.toString(),
            originalFeeIdr: resolvedFee.originalFeeIdr.toString(),
            discountPercent: resolvedFee.discountPercent,
            finalFeeIdr: resolvedFee.finalFeeIdr.toString(),
            discountSource: resolvedFee.discountSource,
            status: 'PENDING_DOCTOR_CONFIRM',
            createdAt: new Date(created.created_at).toISOString(),
            updatedAt: new Date(created.updated_at).toISOString(),
          },
        };

        await storeIdempotencyResponse({
          actorId: ctx.userId,
          httpMethod: req.method,
          routeTemplate: req.routeOptions?.url ?? req.url,
          key: idemp.key,
          bodyHash: idemp.bodyHash,
          responseStatus: 201,
          responseBody,
        });

        return reply.code(201).send(responseBody);
      } catch (err) {
        await client.query('ROLLBACK');
        const pgCode = (err as { code?: string; cause?: { code?: string } })?.code ??
          (err as { cause?: { code?: string } })?.cause?.code;
        if (pgCode === '23505') {
          return reply.code(409).send({
            error: 'SLOT_UNAVAILABLE',
            message: 'Slot Unavailable: this 30-minute WIB slot was just booked by another patient.',
          });
        }
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // 3. Patient Appointment History (FR-43)
  app.get('/api/account/appointments', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = accountAppointmentsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid query filter.',
      });
    }

    const now = new Date();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dueRes = await client.query<{ id: string }>(
        `SELECT id FROM appointments
         WHERE patient_id = $1
           AND status = 'AWAITING_PAYMENT_24H'
           AND payment_expires_at IS NOT NULL
           AND payment_expires_at <= $2::timestamptz
         ORDER BY id ASC`,
        [ctx.userId, now.toISOString()],
      );
      for (const row of dueRes.rows) {
        await sweepSingleAppointmentIfExpiredInTx(client, row.id, now);
      }

      const conditions = ['a.patient_id = $1'];
      const values: unknown[] = [ctx.userId];
      if (parsed.data.status && parsed.data.status.length > 0) {
        values.push(parsed.data.status);
        conditions.push(`a.status::text = ANY($${values.length}::text[])`);
      }
      if (parsed.data.specialty && parsed.data.specialty.length > 0) {
        values.push(parsed.data.specialty);
        conditions.push(`ds.slug = ANY($${values.length}::text[])`);
      }
      if (parsed.data.specialtyIds && parsed.data.specialtyIds.length > 0) {
        values.push(parsed.data.specialtyIds);
        conditions.push(`ds.id = ANY($${values.length}::uuid[])`);
      }

      const { page, pageSize } = parsed.data;
      const offset = (page - 1) * pageSize;
      const whereSql = conditions.join(' AND ');

      const [countRes, listRes, specRes] = await Promise.all([
        client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM appointments a
           JOIN doctor_profiles dp ON dp.user_id = a.doctor_id
           JOIN doctor_specializations ds ON ds.id = dp.specialization_id
           WHERE ${whereSql}`,
          values,
        ),
        client.query<AppointmentDbRow>(
          `SELECT a.id, a.appointment_ref, a.patient_id, pu.full_name AS patient_name,
                  a.doctor_id, du.full_name AS doctor_name, ds.name AS specialty_name,
                  a.slot_start_at, a.slot_end_at, a.visit_reason, a.fee_idr::text,
                  a.original_fee_idr::text, a.discount_percent, a.final_fee_idr::text, a.discount_source,
                  a.status, a.decline_note, a.confirmed_at, a.payment_expires_at,
                  a.paid_at, a.created_at, a.updated_at
           FROM appointments a
           JOIN users pu ON pu.id = a.patient_id
           JOIN doctor_profiles dp ON dp.user_id = a.doctor_id
           JOIN users du ON du.id = dp.user_id
           JOIN doctor_specializations ds ON ds.id = dp.specialization_id
           WHERE ${whereSql}
           ORDER BY a.created_at DESC, a.id DESC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, pageSize, offset],
        ),
        client.query<{ id: string; slug: string; name: string }>(
          `SELECT id, slug, name FROM doctor_specializations WHERE is_active = true ORDER BY name ASC`,
        ),
      ]);
      await client.query('COMMIT');

      const total = countRes.rows[0]?.cnt ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      return reply.code(200).send({
        page,
        pageSize,
        total,
        totalPages,
        pagination: { page, pageSize, total, totalPages },
        items: listRes.rows.map(serializeAppointment),
        specialties: specRes.rows,
        serverNow: now.toISOString(),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // 4. Patient Appointment Detail (owner-only uniform 404, FR-43)
  app.get('/api/account/appointments/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const now = new Date();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await sweepSingleAppointmentIfExpiredInTx(client, parsedId.data, now);

      const res = await client.query<AppointmentDbRow>(
        `SELECT a.id, a.appointment_ref, a.patient_id, pu.full_name AS patient_name,
                a.doctor_id, du.full_name AS doctor_name, ds.name AS specialty_name,
                a.slot_start_at, a.slot_end_at, a.visit_reason, a.fee_idr::text,
                a.original_fee_idr::text, a.discount_percent, a.final_fee_idr::text, a.discount_source,
                a.status, a.decline_note, a.confirmed_at, a.payment_expires_at,
                a.paid_at, a.created_at, a.updated_at
         FROM appointments a
         JOIN users pu ON pu.id = a.patient_id
         JOIN doctor_profiles dp ON dp.user_id = a.doctor_id
         JOIN users du ON du.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         WHERE a.id = $1 AND a.patient_id = $2
         LIMIT 1`,
        [parsedId.data, ctx.userId],
      );
      const row = res.rows[0];
      if (!row) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      const payRes = await client.query<{
        id: string;
        method: PaymentMethod;
        amount_idr: string;
        status: string;
        paid_at: string | Date | null;
      }>(
        `SELECT id, method, amount_idr::text, status, paid_at
         FROM payment_transactions
         WHERE target_type = 'APPOINTMENT' AND target_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [row.id],
      );
      const pay = payRes.rows[0] ?? null;

      await client.query('COMMIT');

      const paymentInstruction =
        pay && pay.status === 'PENDING' && row.status === 'AWAITING_PAYMENT_24H'
          ? await paymentGateway.createPaymentInstruction({
              paymentId: pay.id,
              method: pay.method,
              amountIdr: BigInt(pay.amount_idr),
              orderRef: row.appointment_ref,
            })
          : null;

      return reply.code(200).send({
        ...serializeAppointment(row),
        payment: pay
          ? {
              id: pay.id,
              method: pay.method,
              amountIdr: pay.amount_idr,
              status: pay.status,
              paidAt: pay.paid_at ? new Date(pay.paid_at).toISOString() : null,
            }
          : null,
        paymentInstruction,
        serverNow: now.toISOString(),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // 5. Initiate Appointment Payment (coupons rejected 422, Paid Finality, FR-42)
  app.post(
    '/api/appointments/:id/pay',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const rawBody =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if ('couponCode' in rawBody || 'coupon_code' in rawBody) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Coupons are not permitted on clinic appointments (OTC orders only).',
        });
      }

      const parsedBody = payAppointmentBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsedBody.error.issues[0]?.message ?? 'Select a valid payment method.',
        });
      }

      const idemp = await requireIdempotencyKey(req, reply, ctx.userId);
      if (!idemp) return;

      const now = new Date();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const apptRes = await client.query<{
          id: string;
          appointment_ref: string;
          patient_id: string;
          fee_idr: string;
          status: string;
          payment_expires_at: string | Date | null;
        }>(
          `SELECT id, appointment_ref, patient_id, fee_idr::text, status, payment_expires_at
           FROM appointments
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );
        const appt = apptRes.rows[0];
        if (!appt || appt.patient_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        const expired = await sweepSingleAppointmentIfExpiredInTx(client, appt.id, now);
        if (expired) {
          await client.query('COMMIT');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'The 24-hour payment hold for this appointment has expired.',
            status: 'EXPIRED_UNPAID',
          });
        }

        if (
          appt.status !== 'AWAITING_PAYMENT_24H' ||
          !appt.payment_expires_at ||
          new Date(appt.payment_expires_at).getTime() <= now.getTime()
        ) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Appointment cannot be paid in status ${appt.status}.`,
            status: appt.status,
          });
        }

        // Reuse existing PENDING payment_transaction if present, else insert new
        const existingPayRes = await client.query<{
          id: string;
          method: PaymentMethod;
          amount_idr: string;
          status: string;
        }>(
          `SELECT id, method, amount_idr::text, status
           FROM payment_transactions
           WHERE target_type = 'APPOINTMENT' AND target_id = $1 AND status = 'PENDING'
           ORDER BY created_at DESC
           LIMIT 1
           FOR UPDATE`,
          [appt.id],
        );

        let paymentId: string;
        const existingPay = existingPayRes.rows[0];
        if (existingPay) {
          paymentId = existingPay.id;
          if (existingPay.method !== parsedBody.data.paymentMethod) {
            await client.query(
              `UPDATE payment_transactions SET method = $2::payment_method_enum WHERE id = $1`,
              [paymentId, parsedBody.data.paymentMethod],
            );
          }
        } else {
          const insertedPay = await client.query<{ id: string }>(
            `INSERT INTO payment_transactions (target_type, target_id, user_id, method, amount_idr, status)
             VALUES ('APPOINTMENT', $1, $2, $3::payment_method_enum, $4::bigint, 'PENDING')
             RETURNING id`,
            [appt.id, ctx.userId, parsedBody.data.paymentMethod, appt.fee_idr],
          );
          paymentId = insertedPay.rows[0]!.id;
        }

        const paymentInstruction = await paymentGateway.createPaymentInstruction({
          paymentId,
          method: parsedBody.data.paymentMethod,
          amountIdr: BigInt(appt.fee_idr),
          orderRef: appt.appointment_ref,
        });

        await client.query('COMMIT');

        const responseBody = {
          appointmentId: appt.id,
          appointmentRef: appt.appointment_ref,
          payment: {
            id: paymentId,
            targetType: 'APPOINTMENT',
            method: parsedBody.data.paymentMethod,
            amountIdr: appt.fee_idr,
            status: 'PENDING',
          },
          paymentInstruction,
        };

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

  // 6. Unpaid-Only Cancellation (FR-43 — strictly 409 on CONFIRMED_PAID/CHECKED_IN/COMPLETED/NO_SHOW)
  app.post('/api/appointments/:id/cancel-unpaid', async (req, reply) => {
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
      const apptRes = await client.query<{
        id: string;
        appointment_ref: string;
        patient_id: string;
        doctor_id: string;
        status: string;
      }>(
        `SELECT id, appointment_ref, patient_id, doctor_id, status
         FROM appointments
         WHERE id = $1
         FOR UPDATE`,
        [parsedId.data],
      );
      const appt = apptRes.rows[0];
      if (!appt || appt.patient_id !== ctx.userId) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      if (!(UNPAID_CANCELLABLE_APPOINTMENT_STATUSES as readonly string[]).includes(appt.status)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'PAID_FINALITY_LOCKED',
          message:
            'Paid or finalized clinic appointments cannot be cancelled or refunded in Clinic Fourteens.',
          status: appt.status,
        });
      }

      await client.query(
        `UPDATE appointments SET status = 'CANCELLED_UNPAID', updated_at = now() WHERE id = $1`,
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
          appt.doctor_id,
          `Unpaid Request Cancelled (${appt.appointment_ref})`,
          'The patient cancelled their unpaid appointment request. The 30-minute slot is now open.',
          '/doctor/workspace/calendar',
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        id: appt.id,
        appointmentRef: appt.appointment_ref,
        status: 'CANCELLED_UNPAID',
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // 7. RFC 5545 .ics Export (shop.* host-gated, owner-only, privacy-safe, blocks cancelled/expired)
  app.get('/api/account/appointments/:id/calendar.ics', async (req, reply) => {
    if (resolveRequestHostKind(req) !== 'shop') return sendUniformNotFound(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;
    if (ctx.role !== 'CUSTOMER') return sendUniformNotFound(reply);

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const res = await pool.query<{
      id: string;
      appointment_ref: string;
      patient_id: string;
      doctor_name: string;
      specialty_name: string;
      slot_start_at: string | Date;
      slot_end_at: string | Date;
      status: string;
    }>(
      `SELECT a.id, a.appointment_ref, a.patient_id,
              du.full_name AS doctor_name, ds.name AS specialty_name,
              a.slot_start_at, a.slot_end_at, a.status
       FROM appointments a
       JOIN doctor_profiles dp ON dp.user_id = a.doctor_id
       JOIN users du ON du.id = dp.user_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       WHERE a.id = $1 AND a.patient_id = $2
       LIMIT 1`,
      [parsedId.data, ctx.userId],
    );
    const row = res.rows[0];
    if (!row) return sendUniformNotFound(reply);

    if (!isAppointmentCalendarExportable(row.status)) {
      setNoStoreHeaders(reply);
      return reply.code(409).send({
        error: 'CONFLICT',
        message: 'Calendar export is not available for cancelled, declined, or expired appointments.',
      });
    }

    const ics = buildAppointmentIcs({
      id: row.id,
      appointmentRef: row.appointment_ref,
      doctorName: row.doctor_name,
      specialtyName: row.specialty_name,
      slotStartAt: row.slot_start_at,
      slotEndAt: row.slot_end_at,
      location: CLINIC_APPOINTMENT_LOCATION,
    });
    const safeShort = sanitizeCalendarFilenameSegment(row.appointment_ref);

    reply.header('Content-Type', 'text/calendar; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="clinic-fourteens-appointment-${safeShort}.ics"`);
    reply.header('Cache-Control', 'no-store, private');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    return reply.code(200).send(ics);
  });
}
