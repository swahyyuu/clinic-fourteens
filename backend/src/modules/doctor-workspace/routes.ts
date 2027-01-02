import {
  MAX_MEDIA_BYTES,
  doctorCredentialUploadMetaSchema,
  doctorProfileUpdateSchema,
  wibDateOnlySchema,
} from '@clinic-fourteens/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { pool } from '../../db/client.js';
import {
  sweepSingleAppointmentIfExpiredInTx,
  sweepSingleChatIfDue,
} from '../../jobs/expiry-sweeps.js';
import { sanitizeAndConvertToWebp, validateCredentialPdf } from '../../security/media.js';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  ALL_DAILY_SLOT_TIMES,
  APPOINTMENT_HOLD_MS,
  addDaysToDateIso,
  buildDailyWibSlots,
  getWibSlotDateAndTime,
  isValidCalendarDateIso,
  normalizeDbTimeHHMM,
  wibDateTimeToUtcDate,
} from '../appointments/helpers.js';
import {
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { ACTIVE_CHAT_CAP_STATUSES, MAX_ACTIVE_CHATS_PER_DOCTOR } from '../live-chat/helpers.js';
import { computeDoctorAvailability, getWibClock } from '../public-seo/helpers.js';
import { isOnlineAlertCooldownElapsed, toDoctorSignatureUrl } from './helpers.js';

const uuidSchema = z.string().uuid();
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024; // 2 MB
const SIGNATURE_FILENAME_RE = /^[0-9a-f-]{36}\.webp$/i;

const onlineVisibilityPatchSchema = z
  .object({
    showOnlineIndicator: z.boolean(),
  })
  .strict();

const availabilityPatchSchema = z
  .object({
    availabilityStatus: z.enum(['ONLINE', 'LEMBUR', 'OFFLINE']).optional(),
    breakBlocked: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) => v.availabilityStatus !== undefined || v.breakBlocked !== undefined,
    'Provide availabilityStatus or breakBlocked to update.',
  );

const decisionBodySchema = z
  .object({
    decision: z.enum(['CONFIRM', 'DECLINE']),
    declineNote: z.string().trim().max(200).optional(),
  })
  .strict();

const visitStatusBodySchema = z
  .object({
    status: z.enum(['CHECKED_IN', 'COMPLETED']),
  })
  .strict();

const createBlockBodySchema = z
  .object({
    blockDate: wibDateOnlySchema,
    slotStartTime: z
      .enum(ALL_DAILY_SLOT_TIMES)
      .nullable()
      .optional(),
    reason: z.string().trim().max(150).optional(),
  })
  .strict();

const calendarQuerySchema = z.object({
  startDate: wibDateOnlySchema.optional(),
  days: z.coerce.number().int().min(1).max(14).default(7),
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

async function requireDoctor(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  const ctx = await requireAuth(req, reply);
  if (!ctx) return null;
  if (ctx.role !== 'DOCTOR') {
    setNoStoreHeaders(reply);
    void reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'Doctor workspace access is restricted to licensed clinicians.',
    });
    return null;
  }
  return ctx;
}

export async function doctorWorkspaceRoutes(app: FastifyInstance) {
  const storage = createMediaStorageAdapter();

  // -------------------------------------------------------------------------
  // 1. "Notify When Online" Opt-In Follow & Unfollow (FR-53)
  // -------------------------------------------------------------------------
  app.post('/api/doctors/:id/follow-online', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    if (ctx.role === 'DOCTOR') {
      return reply.code(403).send({
        error: 'DOCTOR_CANNOT_INTERACT_WITH_DOCTOR',
        message: 'Doctor accounts cannot subscribe to online notifications for other doctors.',
      });
    }

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const docRes = await pool.query<{ user_id: string; show_online_indicator: boolean }>(
      `SELECT dp.user_id, dp.show_online_indicator
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.user_id = $1 AND u.status = 'ACTIVE' AND u.role = 'DOCTOR'
       LIMIT 1`,
      [parsedId.data],
    );
    if (!docRes.rows[0]) return sendUniformNotFound(reply);

    if (!docRes.rows[0].show_online_indicator) {
      return reply.code(409).send({
        error: 'ONLINE_NOTIFICATIONS_DISABLED',
        message: 'Online status alerts are disabled because this doctor hides their online indicator.',
      });
    }

    await pool.query(
      `INSERT INTO doctor_online_follows (user_id, doctor_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, doctor_id) DO NOTHING`,
      [ctx.userId, parsedId.data],
    );

    return reply.code(200).send({
      doctorId: parsedId.data,
      isFollowingOnline: true,
    });
  });

  app.delete('/api/doctors/:id/follow-online', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    await pool.query(
      `DELETE FROM doctor_online_follows WHERE user_id = $1 AND doctor_id = $2`,
      [ctx.userId, parsedId.data],
    );

    return reply.code(200).send({
      doctorId: parsedId.data,
      isFollowingOnline: false,
    });
  });

  // -------------------------------------------------------------------------
  // 2. Doctor Availability, 5-Chat Load Meter & 4-Hour Cooldown (FR-45)
  // -------------------------------------------------------------------------
  app.get('/api/doctor/availability', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const now = new Date();
    const [docRes, countRes, pendingApptRes] = await Promise.all([
      pool.query<{
        user_id: string;
        full_name: string;
        specialty_name: string;
        availability_status: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
        show_online_indicator: boolean;
        break_blocked: boolean;
        last_online_alert_at: string | Date | null;
        signature_webp_key: string | null;
        str_number: string;
        sip_number: string;
      }>(
        `SELECT dp.user_id, u.full_name, ds.name AS specialty_name,
                dp.availability_status, dp.show_online_indicator, dp.break_blocked, dp.last_online_alert_at,
                dp.signature_webp_key, dp.str_number, dp.sip_number
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         WHERE dp.user_id = $1
         LIMIT 1`,
        [ctx.userId],
      ),
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM consultation_sessions
         WHERE doctor_id = $1 AND status = ANY($2::chat_status_enum[])`,
        [ctx.userId, [...ACTIVE_CHAT_CAP_STATUSES]],
      ),
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM appointments
         WHERE doctor_id = $1 AND status = 'PENDING_DOCTOR_CONFIRM'`,
        [ctx.userId],
      ),
    ]);

    const doc = docRes.rows[0];
    if (!doc) return sendUniformNotFound(reply);

    const activeChatCount = countRes.rows[0]?.cnt ?? 0;
    const computed = computeDoctorAvailability({
      storedStatus: doc.availability_status,
      activeChatCount,
      breakBlocked: doc.break_blocked,
      now,
    });

    return reply.code(200).send({
      doctorId: doc.user_id,
      fullName: doc.full_name,
      specialtyName: doc.specialty_name,
      strNumber: doc.str_number,
      sipNumber: doc.sip_number,
      availabilityStatus: doc.availability_status,
      effectiveStatus: computed.status,
      showOnlineIndicator: Boolean(doc.show_online_indicator),
      breakBlocked: doc.break_blocked,
      activeChatCount,
      maxActiveChats: MAX_ACTIVE_CHATS_PER_DOCTOR,
      isBusy: activeChatCount >= MAX_ACTIVE_CHATS_PER_DOCTOR,
      pendingAppointmentRequests: pendingApptRes.rows[0]?.cnt ?? 0,
      isRegularHoursWib: computed.isRegularHours,
      lastOnlineAlertAt: doc.last_online_alert_at
        ? new Date(doc.last_online_alert_at).toISOString()
        : null,
      signatureUrl: toDoctorSignatureUrl(doc.signature_webp_key),
      serverNow: now.toISOString(),
    });
  });

  app.patch('/api/doctor/availability', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const parsed = availabilityPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid availability update.',
      });
    }

    const now = new Date();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const docRes = await client.query<{
        user_id: string;
        full_name: string;
        availability_status: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
        show_online_indicator: boolean;
        break_blocked: boolean;
        last_online_alert_at: string | Date | null;
      }>(
        `SELECT dp.user_id, u.full_name, dp.availability_status, dp.show_online_indicator, dp.break_blocked, dp.last_online_alert_at
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         WHERE dp.user_id = $1
         FOR UPDATE OF dp`,
        [ctx.userId],
      );
      const doc = docRes.rows[0];
      if (!doc) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      const prevStatus = doc.availability_status;
      const nextStatus = parsed.data.availabilityStatus ?? prevStatus;
      const nextBreakBlocked = parsed.data.breakBlocked ?? doc.break_blocked;

      let alertSuppressedByCooldown = false;
      let alertSuppressedByPrivacy = false;
      let notificationsSent = 0;
      let nextLastOnlineAlertAt = doc.last_online_alert_at
        ? new Date(doc.last_online_alert_at)
        : null;

      const transitioningOnline =
        prevStatus === 'OFFLINE' && (nextStatus === 'ONLINE' || nextStatus === 'LEMBUR');

      if (transitioningOnline) {
        if (!doc.show_online_indicator) {
          // Item #19: suppress online fan-out while doctor hides their online indicator
          alertSuppressedByPrivacy = true;
        } else if (isOnlineAlertCooldownElapsed(doc.last_online_alert_at, now)) {
          nextLastOnlineAlertAt = now;
          const followersRes = await client.query<{ user_id: string }>(
            `SELECT user_id FROM doctor_online_follows WHERE doctor_id = $1`,
            [ctx.userId],
          );
          for (const follower of followersRes.rows) {
            await client.query(
              `INSERT INTO notifications (user_id, category, title, body, target_url)
               VALUES ($1, 'Doctor Online', $2, $3, $4)`,
              [
                follower.user_id,
                `${doc.full_name} is now Online`,
                `Your followed specialist is now available for live consultation at the normal consultation fee.`,
                `/doctors/${ctx.userId}`,
              ],
            );
            notificationsSent++;
          }
        } else {
          alertSuppressedByCooldown = true;
        }
      }

      await client.query(
        `UPDATE doctor_profiles
         SET availability_status = $2::doc_avail_enum,
             break_blocked = $3,
             last_online_alert_at = $4::timestamptz,
             updated_at = now()
         WHERE user_id = $1`,
        [
          ctx.userId,
          nextStatus,
          nextBreakBlocked,
          nextLastOnlineAlertAt ? nextLastOnlineAlertAt.toISOString() : null,
        ],
      );

      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM consultation_sessions
         WHERE doctor_id = $1 AND status = ANY($2::chat_status_enum[])`,
        [ctx.userId, [...ACTIVE_CHAT_CAP_STATUSES]],
      );
      const activeChatCount = countRes.rows[0]?.cnt ?? 0;

      await client.query('COMMIT');

      const computed = computeDoctorAvailability({
        storedStatus: nextStatus,
        activeChatCount,
        breakBlocked: nextBreakBlocked,
        now,
      });

      return reply.code(200).send({
        availabilityStatus: nextStatus,
        effectiveStatus: computed.status,
        showOnlineIndicator: Boolean(doc.show_online_indicator),
        breakBlocked: nextBreakBlocked,
        activeChatCount,
        maxActiveChats: MAX_ACTIVE_CHATS_PER_DOCTOR,
        isBusy: activeChatCount >= MAX_ACTIVE_CHATS_PER_DOCTOR,
        lastOnlineAlertAt: nextLastOnlineAlertAt ? nextLastOnlineAlertAt.toISOString() : null,
        alertSuppressedByCooldown,
        alertSuppressedByPrivacy,
        notificationsSent,
        note:
          nextStatus === 'LEMBUR' && computed.isRegularHours
            ? 'After-hours mode applies normal live consultation fees and never opens clinic appointment slots outside 09:00-16:00 WIB.'
            : null,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // 2b. Doctor Online Privacy Visibility Toggle (Wave rc1-6 Item #19)
  app.patch('/api/doctor/workspace/online-visibility', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const parsed = onlineVisibilityPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Provide showOnlineIndicator boolean.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const prevRes = await client.query<{ show_online_indicator: boolean }>(
        `SELECT show_online_indicator FROM doctor_profiles WHERE user_id = $1 FOR UPDATE`,
        [ctx.userId],
      );
      const prev = prevRes.rows[0];
      if (!prev) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      await client.query(
        `UPDATE doctor_profiles
         SET show_online_indicator = $2, updated_at = now()
         WHERE user_id = $1`,
        [ctx.userId, parsed.data.showOnlineIndicator],
      );

      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'DOCTOR_ONLINE_VISIBILITY_UPDATED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          ctx.userId,
          JSON.stringify({
            previousShowOnlineIndicator: Boolean(prev.show_online_indicator),
            showOnlineIndicator: parsed.data.showOnlineIndicator,
          }),
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        showOnlineIndicator: parsed.data.showOnlineIndicator,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // -------------------------------------------------------------------------
  // 4. Doctor 5-Chat Inbox (FR-46)
  // -------------------------------------------------------------------------
  app.get('/api/doctor/chats', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const now = new Date();
    const dueRes = await pool.query<{ id: string }>(
      `SELECT id FROM consultation_sessions
       WHERE doctor_id = $1
         AND status IN ('ACTIVE', 'DOCTOR_CLOSE_PENDING')
       LIMIT 50`,
      [ctx.userId],
    );
    for (const row of dueRes.rows) {
      await sweepSingleChatIfDue(row.id, now);
    }

    const res = await pool.query<{
      id: string;
      patient_id: string;
      patient_name: string;
      consultation_type: string;
      fee_idr: string;
      status: string;
      started_at: string | Date | null;
      consult_end_at: string | Date | null;
      wrap_up_at: string | Date | null;
      doctor_closed_at: string | Date | null;
      closed_at: string | Date | null;
      has_e_prescription: boolean;
      created_at: string | Date;
    }>(
      `SELECT cs.id, cs.patient_id, pu.full_name AS patient_name,
              cs.consultation_type, cs.fee_idr::text, cs.status,
              cs.started_at, cs.consult_end_at, cs.wrap_up_at,
              cs.doctor_closed_at, cs.closed_at, cs.has_e_prescription, cs.created_at
       FROM consultation_sessions cs
       JOIN users pu ON pu.id = cs.patient_id
       WHERE cs.doctor_id = $1
         AND cs.status IN (
           'WAITING_DOCTOR','ACTIVE','WRAP_UP',
           'DOCTOR_CLOSE_PENDING','PATIENT_CLOSE_PENDING','CLOSED_DUAL','CLOSED_AUTO_24H'
         )
       ORDER BY
         CASE cs.status
           WHEN 'WAITING_DOCTOR' THEN 1
           WHEN 'ACTIVE' THEN 2
           WHEN 'WRAP_UP' THEN 3
           ELSE 4
         END ASC,
         cs.created_at DESC
       LIMIT 60`,
      [ctx.userId],
    );

    const serialized = res.rows.map((r) => ({
      id: r.id,
      sessionRef: `CHAT-${r.id.slice(0, 8).toUpperCase()}`,
      patientId: r.patient_id,
      patientName: r.patient_name,
      consultationType:
        r.consultation_type === 'OBAT_KERAS_DISCOUNTED'
          ? 'OBAT_KERAS_PRODUCT'
          : 'GENERAL_SPECIALIST',
      feeIdr: r.fee_idr,
      status: r.status,
      startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
      consultEndAt: r.consult_end_at ? new Date(r.consult_end_at).toISOString() : null,
      wrapUpAt: r.wrap_up_at ? new Date(r.wrap_up_at).toISOString() : null,
      doctorClosedAt: r.doctor_closed_at ? new Date(r.doctor_closed_at).toISOString() : null,
      closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
      hasEPrescription: r.has_e_prescription,
      createdAt: new Date(r.created_at).toISOString(),
      createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
    }));

    const activeChats = serialized.filter((c) =>
      (ACTIVE_CHAT_CAP_STATUSES as readonly string[]).includes(c.status),
    );
    const historyChats = serialized.filter(
      (c) => !(ACTIVE_CHAT_CAP_STATUSES as readonly string[]).includes(c.status),
    );

    return reply.code(200).send({
      activeChatCount: activeChats.length,
      maxActiveChats: MAX_ACTIVE_CHATS_PER_DOCTOR,
      isBusy: activeChats.length >= MAX_ACTIVE_CHATS_PER_DOCTOR,
      activeChats,
      historyChats,
      serverNow: now.toISOString(),
    });
  });

  // -------------------------------------------------------------------------
  // 5. Doctor Handwritten Signature .webp Upload & Private Stream (FR-47)
  // -------------------------------------------------------------------------
  app.post('/api/doctor/signature', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    let fileBuffer: Buffer | null = null;
    try {
      const part = await req.file({ limits: { fileSize: MAX_SIGNATURE_BYTES, files: 1 } });
      if (!part) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Attach a PNG, JPEG, or WebP signature image (max 2 MB).',
        });
      }
      fileBuffer = await part.toBuffer();
      if (part.file.truncated || fileBuffer.length > MAX_SIGNATURE_BYTES) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: 'Signature image must be 2 MB or smaller.',
        });
      }
    } catch {
      return reply.code(422).send({
        error: 'INVALID_MEDIA',
        message: 'Could not read signature upload. Please upload a PNG, JPEG, or WebP file <= 2 MB.',
      });
    }

    let webpBuffer: Buffer;
    try {
      webpBuffer = await sanitizeAndConvertToWebp(fileBuffer);
    } catch (err) {
      return reply.code(422).send({
        error: 'INVALID_MEDIA',
        message:
          err instanceof Error
            ? err.message
            : 'Invalid signature image. Only JPEG, PNG, or WebP files are allowed.',
      });
    }

    const oldRes = await pool.query<{ signature_webp_key: string | null }>(
      `SELECT signature_webp_key FROM doctor_profiles WHERE user_id = $1 LIMIT 1`,
      [ctx.userId],
    );
    const oldKey = oldRes.rows[0]?.signature_webp_key ?? null;
    const newKey = storage.generateDoctorSignatureKey();
    await storage.putObject(newKey, webpBuffer);

    await pool.query(
      `UPDATE doctor_profiles SET signature_webp_key = $2, updated_at = now() WHERE user_id = $1`,
      [ctx.userId, newKey],
    );

    if (oldKey && oldKey !== newKey) {
      await storage.deleteObject(oldKey);
    }

    return reply.code(200).send({
      signatureUrl: toDoctorSignatureUrl(newKey),
      sizeBytes: webpBuffer.length,
    });
  });

  app.get('/api/doctor/signature/:key', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const params = req.params as { key?: string };
    const filename = params.key ?? '';
    if (!SIGNATURE_FILENAME_RE.test(filename)) return sendUniformNotFound(reply);

    const storageKey = `signatures/${filename}`;
    const docRes = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM doctor_profiles WHERE signature_webp_key = $1 LIMIT 1`,
      [storageKey],
    );
    const ownerDoc = docRes.rows[0];
    if (!ownerDoc) return sendUniformNotFound(reply);

    let authorized =
      ownerDoc.user_id === ctx.userId ||
      ['BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER'].includes(ctx.role);

    if (!authorized) {
      // Allow a patient viewing an E-Prescription issued by this doctor
      const rxRes = await pool.query<{ id: string }>(
        `SELECT id FROM e_prescriptions WHERE doctor_id = $1 AND patient_id = $2 LIMIT 1`,
        [ownerDoc.user_id, ctx.userId],
      );
      authorized = Boolean(rxRes.rows[0]);
    }

    if (!authorized) return sendUniformNotFound(reply);

    const bytes = await storage.getObject(storageKey);
    if (!bytes) return sendUniformNotFound(reply);

    reply.header('Content-Type', 'image/webp');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.code(200).send(bytes);
  });

  // -------------------------------------------------------------------------
  // 6. Doctor Live Calendar, Decisions & Visit Status (FR-41, FR-48)
  // -------------------------------------------------------------------------
  app.get('/api/doctor/calendar', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const parsed = calendarQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid calendar query.' });
    }

    const now = new Date();
    const startDate = parsed.data.startDate ?? getWibClock(now).dateIso;
    if (!isValidCalendarDateIso(startDate)) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid startDate.' });
    }
    const daysCount = parsed.data.days;
    const endDateExclusive = addDaysToDateIso(startDate, daysCount);
    const rangeStartUtc = wibDateTimeToUtcDate(startDate, '00:00');
    const rangeEndUtc = wibDateTimeToUtcDate(endDateExclusive, '00:00');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dueRes = await client.query<{ id: string }>(
        `SELECT id FROM appointments
         WHERE doctor_id = $1
           AND status = 'AWAITING_PAYMENT_24H'
           AND payment_expires_at IS NOT NULL
           AND payment_expires_at <= $2::timestamptz
         ORDER BY id ASC`,
        [ctx.userId, now.toISOString()],
      );
      for (const row of dueRes.rows) {
        await sweepSingleAppointmentIfExpiredInTx(client, row.id, now);
      }

      const [docRes, blocksRes, apptsRes, pendingQueueRes] = await Promise.all([
        client.query<{ break_blocked: boolean; appointment_fee_idr: string }>(
          `SELECT break_blocked, appointment_fee_idr::text FROM doctor_profiles WHERE user_id = $1 LIMIT 1`,
          [ctx.userId],
        ),
        client.query<{
          id: string;
          block_date: string | Date;
          slot_start_time: string | null;
          reason: string | null;
          created_at: string | Date;
        }>(
          `SELECT id, block_date, slot_start_time::text, reason, created_at
           FROM doctor_schedule_blocks
           WHERE doctor_id = $1 AND block_date >= $2::date AND block_date < $3::date
           ORDER BY block_date ASC, slot_start_time ASC NULLS FIRST`,
          [ctx.userId, startDate, endDateExclusive],
        ),
        client.query<{
          id: string;
          appointment_ref: string;
          patient_id: string;
          patient_name: string;
          slot_start_at: string | Date;
          slot_end_at: string | Date;
          visit_reason: string;
          fee_idr: string;
          status: string;
          decline_note: string | null;
          confirmed_at: string | Date | null;
          payment_expires_at: string | Date | null;
          paid_at: string | Date | null;
        }>(
          `SELECT a.id, a.appointment_ref, a.patient_id, pu.full_name AS patient_name,
                  a.slot_start_at, a.slot_end_at, a.visit_reason, a.fee_idr::text,
                  a.status, a.decline_note, a.confirmed_at, a.payment_expires_at, a.paid_at
           FROM appointments a
           JOIN users pu ON pu.id = a.patient_id
           WHERE a.doctor_id = $1
             AND a.slot_start_at >= $2::timestamptz
             AND a.slot_start_at < $3::timestamptz
           ORDER BY a.slot_start_at ASC`,
          [ctx.userId, rangeStartUtc.toISOString(), rangeEndUtc.toISOString()],
        ),
        client.query<{
          id: string;
          appointment_ref: string;
          patient_id: string;
          patient_name: string;
          slot_start_at: string | Date;
          slot_end_at: string | Date;
          visit_reason: string;
          fee_idr: string;
          status: string;
          created_at: string | Date;
        }>(
          `SELECT a.id, a.appointment_ref, a.patient_id, pu.full_name AS patient_name,
                  a.slot_start_at, a.slot_end_at, a.visit_reason, a.fee_idr::text,
                  a.status, a.created_at
           FROM appointments a
           JOIN users pu ON pu.id = a.patient_id
           WHERE a.doctor_id = $1 AND a.status = 'PENDING_DOCTOR_CONFIRM'
           ORDER BY a.slot_start_at ASC`,
          [ctx.userId],
        ),
      ]);
      await client.query('COMMIT');

      const doc = docRes.rows[0];
      if (!doc) return sendUniformNotFound(reply);

      const blocks = blocksRes.rows.map((b) => ({
        id: b.id,
        blockDate:
          typeof b.block_date === 'string'
            ? b.block_date.slice(0, 10)
            : new Date(b.block_date).toISOString().slice(0, 10),
        slotStartTime: normalizeDbTimeHHMM(b.slot_start_time),
        reason: b.reason ?? null,
        createdAt: new Date(b.created_at).toISOString(),
      }));

      const serializeAppt = (a: (typeof apptsRes.rows)[number]) => {
        const meta = getWibSlotDateAndTime(a.slot_start_at);
        return {
          id: a.id,
          appointmentRef: a.appointment_ref,
          patientId: a.patient_id,
          patientName: a.patient_name,
          slotStartAt: new Date(a.slot_start_at).toISOString(),
          slotEndAt: new Date(a.slot_end_at).toISOString(),
          slotDateWib: meta.dateWib,
          slotTimeWib: meta.startTime,
          slotLabelWib: meta.labelWib,
          visitReason: a.visit_reason,
          feeIdr: a.fee_idr,
          status: a.status,
          declineNote: a.decline_note ?? null,
          confirmedAt: a.confirmed_at ? new Date(a.confirmed_at).toISOString() : null,
          paymentExpiresAt: a.payment_expires_at ? new Date(a.payment_expires_at).toISOString() : null,
          paidAt: a.paid_at ? new Date(a.paid_at).toISOString() : null,
        };
      };

      const appts = apptsRes.rows.map(serializeAppt);
      const days = Array.from({ length: daysCount }, (_, i) => {
        const dateWib = addDaysToDateIso(startDate, i);
        const dayBlocks = blocks.filter((b) => b.blockDate === dateWib);
        const fullDateBlocked = dayBlocks.some((b) => b.slotStartTime === null);
        const dayAppts = appts.filter((a) => a.slotDateWib === dateWib);
        const slots = buildDailyWibSlots(dateWib, false).map((s) => {
          const isBreakBlocked = doc.break_blocked && s.isBreakWindow;
          const matchingBlock = dayBlocks.find(
            (b) => b.slotStartTime === null || b.slotStartTime === s.startTime,
          );
          const activeAppt = dayAppts.find(
            (a) =>
              a.slotTimeWib === s.startTime &&
              (ACTIVE_APPOINTMENT_STATUSES as readonly string[]).includes(a.status),
          );
          return {
            startTime: s.startTime,
            endTime: s.endTime,
            startAt: s.startAtIso,
            isBreakWindow: s.isBreakWindow,
            isBreakBlocked,
            blockId: matchingBlock?.id ?? null,
            blockReason: matchingBlock?.reason ?? null,
            appointment: activeAppt ?? null,
          };
        });
        return { dateWib, fullDateBlocked, slots };
      });

      return reply.code(200).send({
        startDate,
        daysCount,
        breakBlocked: doc.break_blocked,
        appointmentFeeIdr: doc.appointment_fee_idr,
        blocks,
        pendingRequests: pendingQueueRes.rows.map((p) => {
          const meta = getWibSlotDateAndTime(p.slot_start_at);
          return {
            id: p.id,
            appointmentRef: p.appointment_ref,
            patientId: p.patient_id,
            patientName: p.patient_name,
            slotStartAt: new Date(p.slot_start_at).toISOString(),
            slotEndAt: new Date(p.slot_end_at).toISOString(),
            slotDateWib: meta.dateWib,
            slotTimeWib: meta.startTime,
            slotLabelWib: meta.labelWib,
            visitReason: p.visit_reason,
            feeIdr: p.fee_idr,
            status: p.status,
            createdAt: new Date(p.created_at).toISOString(),
          };
        }),
        appointments: appts,
        days,
        serverNow: now.toISOString(),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  app.post('/api/doctor/appointments/:id/decision', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const parsedBody = decisionBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsedBody.error.issues[0]?.message ?? 'Invalid decision payload.',
      });
    }

    const now = new Date();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query<{
        id: string;
        appointment_ref: string;
        doctor_id: string;
        patient_id: string;
        slot_start_at: string | Date;
        status: string;
      }>(
        `SELECT id, appointment_ref, doctor_id, patient_id, slot_start_at, status
         FROM appointments
         WHERE id = $1
         FOR UPDATE`,
        [parsedId.data],
      );
      const appt = apptRes.rows[0];
      if (!appt || appt.doctor_id !== ctx.userId) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      if (appt.status !== 'PENDING_DOCTOR_CONFIRM') {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CONFLICT',
          message: `Cannot decide appointment in status ${appt.status}.`,
          status: appt.status,
        });
      }

      const slotLabel = getWibSlotDateAndTime(appt.slot_start_at).labelWib;
      if (parsedBody.data.decision === 'CONFIRM') {
        const paymentExpiresAt = new Date(now.getTime() + APPOINTMENT_HOLD_MS);
        await client.query(
          `UPDATE appointments
           SET status = 'AWAITING_PAYMENT_24H',
               confirmed_at = $2::timestamptz,
               payment_expires_at = $3::timestamptz,
               updated_at = now()
           WHERE id = $1`,
          [appt.id, now.toISOString(), paymentExpiresAt.toISOString()],
        );
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Appointments', $2, $3, $4)`,
          [
            appt.patient_id,
            `Appointment Approved (${appt.appointment_ref})`,
            `Your request for ${slotLabel} was confirmed. Complete payment within 24 hours to lock your visit.`,
            `/account/appointments/${appt.id}`,
          ],
        );
        await client.query('COMMIT');
        return reply.code(200).send({
          id: appt.id,
          appointmentRef: appt.appointment_ref,
          status: 'AWAITING_PAYMENT_24H',
          confirmedAt: now.toISOString(),
          paymentExpiresAt: paymentExpiresAt.toISOString(),
        });
      } else {
        const declineNote = parsedBody.data.declineNote?.trim() || null;
        await client.query(
          `UPDATE appointments
           SET status = 'DECLINED_BY_DOCTOR',
               decline_note = $2,
               updated_at = now()
           WHERE id = $1`,
          [appt.id, declineNote],
        );
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Appointments', $2, $3, $4)`,
          [
            appt.patient_id,
            `Appointment Declined (${appt.appointment_ref})`,
            declineNote
              ? `Your request for ${slotLabel} could not be accepted: ${declineNote}`
              : `Your request for ${slotLabel} could not be accepted. Please choose another available slot.`,
            `/account/appointments/${appt.id}`,
          ],
        );
        await client.query('COMMIT');
        return reply.code(200).send({
          id: appt.id,
          appointmentRef: appt.appointment_ref,
          status: 'DECLINED_BY_DOCTOR',
          declineNote,
        });
      }
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  app.post('/api/doctor/appointments/:id/visit-status', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const parsedBody = visitStatusBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid visit status.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query<{
        id: string;
        appointment_ref: string;
        doctor_id: string;
        patient_id: string;
        status: string;
      }>(
        `SELECT id, appointment_ref, doctor_id, patient_id, status
         FROM appointments WHERE id = $1 FOR UPDATE`,
        [parsedId.data],
      );
      const appt = apptRes.rows[0];
      if (!appt || appt.doctor_id !== ctx.userId) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      const validTransition =
        (parsedBody.data.status === 'CHECKED_IN' && appt.status === 'CONFIRMED_PAID') ||
        (parsedBody.data.status === 'COMPLETED' &&
          (appt.status === 'CHECKED_IN' || appt.status === 'CONFIRMED_PAID'));
      if (!validTransition) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CONFLICT',
          message: `Cannot transition appointment from ${appt.status} to ${parsedBody.data.status}.`,
        });
      }

      await client.query(
        `UPDATE appointments SET status = $2::appt_status_enum, updated_at = now() WHERE id = $1`,
        [appt.id, parsedBody.data.status],
      );
      await client.query('COMMIT');
      return reply.code(200).send({
        id: appt.id,
        appointmentRef: appt.appointment_ref,
        status: parsedBody.data.status,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // -------------------------------------------------------------------------
  // 7. Manual Date / 30-Min Slot Blocking (FR-49)
  // -------------------------------------------------------------------------
  app.post('/api/doctor/blocks', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const parsed = createBlockBodySchema.safeParse(req.body);
    if (!parsed.success || !isValidCalendarDateIso(parsed.data.blockDate)) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Provide a valid blockDate (YYYY-MM-DD) and optional 30-min WIB slotStartTime.',
      });
    }

    const { blockDate, slotStartTime, reason } = parsed.data;
    const dayStartUtc = wibDateTimeToUtcDate(blockDate, '00:00');
    const dayEndUtc = new Date(dayStartUtc.getTime() + 24 * 60 * 60 * 1000);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT user_id FROM doctor_profiles WHERE user_id = $1 FOR UPDATE`, [
        ctx.userId,
      ]);

      // Sweep any expired unpaid holds in this range before checking conflicts
      const rangeStart = slotStartTime ? wibDateTimeToUtcDate(blockDate, slotStartTime) : dayStartUtc;
      const rangeEnd = slotStartTime
        ? new Date(rangeStart.getTime() + 30 * 60 * 1000)
        : dayEndUtc;

      const dueRes = await client.query<{ id: string }>(
        `SELECT id FROM appointments
         WHERE doctor_id = $1
           AND status = 'AWAITING_PAYMENT_24H'
           AND slot_start_at >= $2::timestamptz
           AND slot_start_at < $3::timestamptz
           AND payment_expires_at IS NOT NULL
           AND payment_expires_at <= now()`,
        [ctx.userId, rangeStart.toISOString(), rangeEnd.toISOString()],
      );
      for (const due of dueRes.rows) {
        await sweepSingleAppointmentIfExpiredInTx(client, due.id);
      }

      // Check existing active appointments overlapping this block
      const conflictRes = await client.query<{
        id: string;
        appointment_ref: string;
        status: string;
      }>(
        `SELECT id, appointment_ref, status
         FROM appointments
         WHERE doctor_id = $1
           AND slot_start_at >= $2::timestamptz
           AND slot_start_at < $3::timestamptz
           AND status = ANY($4::appt_status_enum[])
         LIMIT 5`,
        [
          ctx.userId,
          rangeStart.toISOString(),
          rangeEnd.toISOString(),
          [...ACTIVE_APPOINTMENT_STATUSES],
        ],
      );

      const paidConflict = conflictRes.rows.find(
        (r) => r.status === 'CONFIRMED_PAID' || r.status === 'CHECKED_IN',
      );
      if (paidConflict) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CONFLICT',
          message: `Cannot block: confirmed paid appointment ${paidConflict.appointment_ref} already occupies this slot.`,
        });
      }

      const unpaidConflict = conflictRes.rows.find(
        (r) => r.status === 'PENDING_DOCTOR_CONFIRM' || r.status === 'AWAITING_PAYMENT_24H',
      );
      if (unpaidConflict) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CONFLICT',
          message: `Please decline pending appointment ${unpaidConflict.appointment_ref} before blocking this slot.`,
        });
      }

      // Prevent duplicate identical blocks
      const dupRes = await client.query<{ id: string }>(
        `SELECT id FROM doctor_schedule_blocks
         WHERE doctor_id = $1
           AND block_date = $2::date
           AND (
             ($3::time IS NULL AND slot_start_time IS NULL)
             OR slot_start_time = $3::time
           )
         LIMIT 1`,
        [ctx.userId, blockDate, slotStartTime ? `${slotStartTime}:00` : null],
      );
      if (dupRes.rows[0]) {
        await client.query('COMMIT');
        return reply.code(200).send({
          id: dupRes.rows[0].id,
          blockDate,
          slotStartTime: slotStartTime ?? null,
          reason: reason ?? null,
          alreadyBlocked: true,
        });
      }

      const inserted = await client.query<{ id: string; created_at: string | Date }>(
        `INSERT INTO doctor_schedule_blocks (doctor_id, block_date, slot_start_time, reason)
         VALUES ($1, $2::date, $3::time, $4)
         RETURNING id, created_at`,
        [ctx.userId, blockDate, slotStartTime ? `${slotStartTime}:00` : null, reason ?? null],
      );

      await client.query('COMMIT');
      return reply.code(201).send({
        id: inserted.rows[0]!.id,
        blockDate,
        slotStartTime: slotStartTime ?? null,
        reason: reason ?? null,
        createdAt: new Date(inserted.rows[0]!.created_at).toISOString(),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  app.delete('/api/doctor/blocks/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const res = await pool.query<{ id: string }>(
      `DELETE FROM doctor_schedule_blocks
       WHERE id = $1 AND doctor_id = $2
       RETURNING id`,
      [parsedId.data, ctx.userId],
    );
    if (!res.rows[0]) return sendUniformNotFound(reply);

    return reply.code(200).send({ deleted: true, id: parsedId.data });
  });

  // -------------------------------------------------------------------------
  // 8. Doctor Scheduled Visit Detail ([ITEM-33], owner-only, zero raw KTP NIK)
  // -------------------------------------------------------------------------
  app.get('/api/doctor/appointments/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const now = new Date();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await sweepSingleAppointmentIfExpiredInTx(client, parsedId.data, now);

      const res = await client.query<{
        id: string;
        appointment_ref: string;
        doctor_id: string;
        patient_name: string;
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
      }>(
        `SELECT a.id, a.appointment_ref, a.doctor_id, pu.full_name AS patient_name,
                a.slot_start_at, a.slot_end_at, a.visit_reason,
                a.fee_idr::text, a.original_fee_idr::text, a.discount_percent,
                a.final_fee_idr::text, a.discount_source, a.status,
                a.decline_note, a.confirmed_at, a.payment_expires_at, a.paid_at,
                a.created_at, a.updated_at
         FROM appointments a
         JOIN users pu ON pu.id = a.patient_id
         WHERE a.id = $1 AND a.doctor_id = $2
         LIMIT 1`,
        [parsedId.data, ctx.userId],
      );
      await client.query('COMMIT');

      const appt = res.rows[0];
      if (!appt) return sendUniformNotFound(reply);

      const slotMeta = getWibSlotDateAndTime(appt.slot_start_at);
      const allowedActions =
        appt.status === 'PENDING_DOCTOR_CONFIRM'
          ? (['CONFIRM', 'DECLINE'] as const)
          : appt.status === 'CONFIRMED_PAID'
            ? (['CHECKED_IN', 'COMPLETED'] as const)
            : appt.status === 'CHECKED_IN'
              ? (['COMPLETED'] as const)
              : ([] as const);

      return reply.code(200).send({
        id: appt.id,
        appointmentRef: appt.appointment_ref,
        patientName: appt.patient_name,
        slotStartAt: new Date(appt.slot_start_at).toISOString(),
        slotEndAt: new Date(appt.slot_end_at).toISOString(),
        slotDateWib: slotMeta.dateWib,
        slotTimeWib: slotMeta.startTime,
        slotLabelWib: slotMeta.labelWib,
        visitReason: appt.visit_reason,
        status: appt.status,
        feeIdr: appt.fee_idr,
        originalFeeIdr: appt.original_fee_idr ?? appt.fee_idr,
        discountPercent: Number(appt.discount_percent ?? 0),
        finalFeeIdr: appt.final_fee_idr ?? appt.fee_idr,
        discountSource: appt.discount_source ?? 'NONE',
        declineNote: appt.decline_note ?? null,
        confirmedAt: appt.confirmed_at ? new Date(appt.confirmed_at).toISOString() : null,
        paymentExpiresAt: appt.payment_expires_at ? new Date(appt.payment_expires_at).toISOString() : null,
        paidAt: appt.paid_at ? new Date(appt.paid_at).toISOString() : null,
        allowedActions,
        createdAt: new Date(appt.created_at).toISOString(),
        updatedAt: new Date(appt.updated_at).toISOString(),
        serverNow: now.toISOString(),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // -------------------------------------------------------------------------
  // 9. Doctor Profile Settings & STR/SIP Re-Upload ([ITEM-27], [ITEM-35])
  // -------------------------------------------------------------------------
  app.get('/api/doctor/profile', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const [docRes, experiencesRes, submissionsRes] = await Promise.all([
      pool.query<{
        user_id: string;
        full_name: string;
        email: string;
        phone: string;
        specialty_name: string;
        bio: string | null;
        general_chat_fee_idr: string;
        obat_keras_chat_fee_idr: string;
        appointment_fee_idr: string;
        str_number: string;
        sip_number: string;
        sip_expiry_date: string | Date;
        signature_webp_key: string | null;
      }>(
        `SELECT dp.user_id, u.full_name, u.email, u.phone, ds.name AS specialty_name,
                dp.bio, dp.general_chat_fee_idr::text, dp.obat_keras_chat_fee_idr::text,
                dp.appointment_fee_idr::text, dp.str_number, dp.sip_number,
                dp.sip_expiry_date, dp.signature_webp_key
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         WHERE dp.user_id = $1
         LIMIT 1`,
        [ctx.userId],
      ),
      pool.query<{
        id: string;
        institution: string;
        role_title: string;
        start_year: number;
        end_year: number | null;
      }>(
        `SELECT id, institution, role_title, start_year, end_year
         FROM doctor_experiences
         WHERE doctor_id = $1
         ORDER BY sort_order ASC, start_year DESC, id ASC`,
        [ctx.userId],
      ),
      pool.query<{
        id: string;
        credential_type: 'STR' | 'SIP';
        license_number: string | null;
        status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
        submitted_at: string | Date;
        reviewed_at: string | Date | null;
        review_note: string | null;
      }>(
        `SELECT id, credential_type, license_number, status,
                submitted_at, reviewed_at, review_note
         FROM doctor_credential_submissions
         WHERE doctor_id = $1
         ORDER BY submitted_at DESC, id DESC
         LIMIT 50`,
        [ctx.userId],
      ),
    ]);

    const doc = docRes.rows[0];
    if (!doc) return sendUniformNotFound(reply);

    const sipExpiryDate =
      typeof doc.sip_expiry_date === 'string'
        ? doc.sip_expiry_date.slice(0, 10)
        : new Date(doc.sip_expiry_date).toISOString().slice(0, 10);

    return reply.code(200).send({
      doctorId: doc.user_id,
      fullName: doc.full_name,
      email: doc.email,
      phone: doc.phone,
      specialtyName: doc.specialty_name,
      bio: doc.bio ?? '',
      generalChatFeeIdr: doc.general_chat_fee_idr,
      obatKerasChatFeeIdr: doc.obat_keras_chat_fee_idr,
      appointmentFeeIdr: doc.appointment_fee_idr,
      signatureUrl: toDoctorSignatureUrl(doc.signature_webp_key),
      activeCredentials: {
        str: {
          type: 'STR',
          licenseNumber: doc.str_number,
          validityLabel: 'Valid Seumur Hidup',
          previewUrl: '/api/doctor/credentials/active-str/stream',
        },
        sip: {
          type: 'SIP',
          licenseNumber: doc.sip_number,
          expiryDate: sipExpiryDate,
          previewUrl: '/api/doctor/credentials/active-sip/stream',
        },
      },
      experiences: experiencesRes.rows.map((e) => ({
        id: e.id,
        institution: e.institution,
        roleTitle: e.role_title,
        startYear: Number(e.start_year),
        endYear: e.end_year === null ? null : Number(e.end_year),
      })),
      credentialSubmissions: submissionsRes.rows.map((s) => ({
        id: s.id,
        credentialType: s.credential_type,
        licenseNumber: s.license_number,
        status: s.status,
        submittedAt: new Date(s.submitted_at).toISOString(),
        submittedAtWib: getWibClock(new Date(s.submitted_at)).timestampLabel,
        reviewedAt: s.reviewed_at ? new Date(s.reviewed_at).toISOString() : null,
        reviewNote: s.review_note,
        previewUrl: `/api/doctor/credentials/${s.id}/stream`,
      })),
    });
  });

  app.patch('/api/doctor/profile', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const parsed = doctorProfileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid profile update payload.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const prevRes = await client.query<{ bio: string | null }>(
        `SELECT bio FROM doctor_profiles WHERE user_id = $1 FOR UPDATE`,
        [ctx.userId],
      );
      const prev = prevRes.rows[0];
      if (!prev) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      await client.query(
        `UPDATE doctor_profiles SET bio = $2, updated_at = now() WHERE user_id = $1`,
        [ctx.userId, parsed.data.bio],
      );

      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'DOCTOR_PROFILE_UPDATED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          ctx.userId,
          JSON.stringify({
            updatedFields: ['bio'],
            previousBioLength: (prev.bio ?? '').length,
            newBioLength: parsed.data.bio.length,
          }),
        ],
      );
      await client.query('COMMIT');

      return reply.code(200).send({
        bio: parsed.data.bio,
        updated: true,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  app.post(
    '/api/doctor/credentials',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireDoctor(req, reply);
      if (!ctx) return;

      if (!req.isMultipart()) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Attach a PDF file using multipart form data.',
        });
      }

      const fields: Record<string, string> = {};
      let pdfBuffer: Buffer | null = null;
      let pdfFilename = '';
      let pdfMime = '';

      try {
        const parts = req.parts({ limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } });
        for await (const part of parts) {
          if (part.type === 'file') {
            pdfFilename = part.filename ?? '';
            pdfMime = part.mimetype ?? '';
            const buf = await part.toBuffer();
            if (part.file.truncated || buf.byteLength > MAX_MEDIA_BYTES) {
              return reply.code(422).send({
                error: 'INVALID_PDF',
                message: 'Credential PDF must be 5 MB or smaller.',
              });
            }
            pdfBuffer = buf;
          } else {
            fields[part.fieldname] =
              typeof part.value === 'string' ? part.value : String(part.value ?? '');
          }
        }
      } catch {
        return reply.code(422).send({
          error: 'INVALID_PDF',
          message: 'Could not read credential upload. Upload a valid PDF file <= 5 MB.',
        });
      }

      const metaParsed = doctorCredentialUploadMetaSchema.safeParse({
        credentialType: fields.credentialType?.trim().toUpperCase(),
        licenseNumber: fields.licenseNumber?.trim() || undefined,
      });
      if (!metaParsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: metaParsed.error.issues[0]?.message ?? 'Invalid credential metadata.',
        });
      }

      if (!pdfBuffer) {
        return reply.code(422).send({
          error: 'INVALID_PDF',
          message: 'Attach a valid .pdf credential file.',
        });
      }

      try {
        validateCredentialPdf({
          buffer: pdfBuffer,
          filename: pdfFilename,
          mimeType: pdfMime,
        });
      } catch (err) {
        return reply.code(422).send({
          error: 'INVALID_PDF',
          message:
            err instanceof Error
              ? err.message
              : 'Invalid PDF file. Only clean .pdf files <= 5 MB are allowed.',
        });
      }

      const objectKey = storage.generateCredentialPdfKey();
      await storage.putObject(objectKey, pdfBuffer, 'application/pdf');

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const normalizedLicense = metaParsed.data.licenseNumber
          ? metaParsed.data.credentialType === 'SIP'
            ? metaParsed.data.licenseNumber.toUpperCase()
            : metaParsed.data.licenseNumber
          : null;

        const inserted = await client.query<{
          id: string;
          credential_type: 'STR' | 'SIP';
          license_number: string | null;
          status: 'PENDING_VERIFICATION';
          submitted_at: string | Date;
        }>(
          `INSERT INTO doctor_credential_submissions (
             doctor_id, credential_type, object_key, license_number, status
           ) VALUES ($1, $2::doctor_credential_type_enum, $3, $4, 'PENDING_VERIFICATION')
           RETURNING id, credential_type, license_number, status, submitted_at`,
          [ctx.userId, metaParsed.data.credentialType, objectKey, normalizedLicense],
        );
        const row = inserted.rows[0]!;

        await client.query(
          `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
           VALUES ($1, $2, $3, 'DOCTOR_CREDENTIAL_SUBMITTED', 'SUCCESS', $4::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            row.id,
            JSON.stringify({
              credentialType: row.credential_type,
              status: 'PENDING_VERIFICATION',
              activeLicenseUnchanged: true,
            }),
          ],
        );
        await client.query('COMMIT');

        return reply.code(201).send({
          id: row.id,
          credentialType: row.credential_type,
          licenseNumber: row.license_number,
          status: row.status,
          submittedAt: new Date(row.submitted_at).toISOString(),
          submittedAtWib: getWibClock(new Date(row.submitted_at)).timestampLabel,
          previewUrl: `/api/doctor/credentials/${row.id}/stream`,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        await storage.deleteObject(objectKey);
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // Explicit self-approval block: doctors can NEVER approve or mutate review status
  app.post('/api/doctor/credentials/:id/approve', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;
    return reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'Credential submissions require independent Admin verification.',
    });
  });

  app.patch('/api/doctor/credentials/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;
    return reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'Credential submissions cannot be self-approved or edited after upload.',
    });
  });

  app.get('/api/doctor/credentials/:id/stream', async (req, reply) => {
    setNoStoreHeaders(reply);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'");
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store, private');

    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const rawId = params.id ?? '';
    let objectKey: string | null = null;

    if (rawId === 'active-str' || rawId === 'active-sip') {
      const col = rawId === 'active-str' ? 'str_pdf_media_key' : 'sip_pdf_media_key';
      const activeRes = await pool.query<{ media_key: string | null }>(
        `SELECT ${col} AS media_key FROM doctor_profiles WHERE user_id = $1 LIMIT 1`,
        [ctx.userId],
      );
      objectKey = activeRes.rows[0]?.media_key ?? null;
    } else {
      const parsedId = uuidSchema.safeParse(rawId);
      if (!parsedId.success) return sendUniformNotFound(reply);
      const subRes = await pool.query<{ object_key: string }>(
        `SELECT object_key
         FROM doctor_credential_submissions
         WHERE id = $1 AND doctor_id = $2
         LIMIT 1`,
        [parsedId.data, ctx.userId],
      );
      objectKey = subRes.rows[0]?.object_key ?? null;
    }

    if (!objectKey) return sendUniformNotFound(reply);
    const pdfBytes = await storage.getObject(objectKey);
    if (!pdfBytes) return sendUniformNotFound(reply);

    // Strictly inline even if ?download=1 is supplied
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', 'inline');
    return reply.code(200).send(pdfBytes);
  });
}
