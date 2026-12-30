import crypto from 'node:crypto';
import {
  doctorExperienceInputSchema,
  MAX_MEDIA_BYTES,
  type UserRole,
} from '@clinic-fourteens/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  dispatchEmailOutboxRow,
  enqueueEmailOutbox,
} from '../../adapters/email-otp.adapter.js';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import { sweepDoctorSipExpiryAlerts } from '../../jobs/expiry-sweeps.js';
import { sanitizeAndConvertToWebp, validateCredentialPdf } from '../../security/media.js';
import { hashPassword } from '../../security/password.js';
import {
  generateSixDigitOtp,
  hashOtpCode,
  OTP_TTL_MS,
} from '../auth-identity/helpers.js';
import { suspendDoctorAndProtectPaidSessionsInTx } from '../doctor-workspace/suspension.js';
import { getWibClock } from '../public-seo/helpers.js';
import { checkAdminCsrf, formatDateOnly, requireManagerOrDev, toIsoOrNull } from './helpers.js';

const uuidSchema = z.string().uuid();
const dateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.');
const phoneSchema = z
  .string()
  .trim()
  .regex(/^(\+62|62|0)8\d{7,12}$/, 'Enter a valid Indonesian mobile number (e.g. 081234567890).');

const STAFF_ROLES_QUERY = ['DOCTOR', 'BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER'] as const;
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;

const createStaffSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required.').max(120),
    email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(160),
    phone: phoneSchema,
    role: z.enum(['DOCTOR', 'BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER']),
    specializationId: uuidSchema.optional(),
    bio: z.string().trim().max(500).optional(),
    generalChatFeeIdr: z.number().int().positive().max(10_000_000).optional(),
    obatKerasChatFeeIdr: z.number().int().positive().max(10_000_000).optional(),
    appointmentFeeIdr: z.number().int().positive().max(10_000_000).optional(),
    strNumber: z
      .string()
      .trim()
      .regex(/^\d{16}$/, 'STR number must be exactly 16 digits.')
      .optional(),
    sipNumber: z.string().trim().min(3).max(60).optional(),
    sipExpiryDate: dateOnlySchema.optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.role === 'DOCTOR') {
      if (!val.specializationId) {
        ctx.addIssue({
          code: 'custom',
          path: ['specializationId'],
          message: 'Specialization is required for doctor accounts.',
        });
      }
      if (!val.generalChatFeeIdr) {
        ctx.addIssue({
          code: 'custom',
          path: ['generalChatFeeIdr'],
          message: 'General chat fee (Rp) is required for doctors.',
        });
      }
      if (!val.obatKerasChatFeeIdr) {
        ctx.addIssue({
          code: 'custom',
          path: ['obatKerasChatFeeIdr'],
          message: 'Obat Keras chat fee (Rp) is required for doctors.',
        });
      }
      if (
        val.generalChatFeeIdr !== undefined &&
        val.obatKerasChatFeeIdr !== undefined &&
        val.obatKerasChatFeeIdr > val.generalChatFeeIdr
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['obatKerasChatFeeIdr'],
          message: 'Obat Keras chat fee must be less than or equal to the general chat fee.',
        });
      }
      if (!val.appointmentFeeIdr) {
        ctx.addIssue({
          code: 'custom',
          path: ['appointmentFeeIdr'],
          message: 'Appointment fee (Rp) is required for doctors.',
        });
      }
      if (!val.strNumber) {
        ctx.addIssue({
          code: 'custom',
          path: ['strNumber'],
          message: '16-digit STR number is required for doctors.',
        });
      }
      if (!val.sipNumber) {
        ctx.addIssue({
          code: 'custom',
          path: ['sipNumber'],
          message: 'SIP number is required for doctors.',
        });
      }
      if (!val.sipExpiryDate) {
        ctx.addIssue({
          code: 'custom',
          path: ['sipExpiryDate'],
          message: 'SIP expiry date is required for doctors.',
        });
      }
    }
  });

const updateStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: phoneSchema.optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    specializationId: uuidSchema.optional(),
    bio: z.string().trim().max(500).optional(),
    generalChatFeeIdr: z.number().int().positive().max(10_000_000).optional(),
    obatKerasChatFeeIdr: z.number().int().positive().max(10_000_000).optional(),
    appointmentFeeIdr: z.number().int().positive().max(10_000_000).optional(),
    strNumber: z
      .string()
      .trim()
      .regex(/^\d{16}$/, 'STR number must be exactly 16 digits.')
      .optional(),
    sipNumber: z.string().trim().min(3).max(60).optional(),
    sipExpiryDate: dateOnlySchema.optional(),
  })
  .strict();

function canActorManageRole(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === 'DEVELOPER') {
    return targetRole === 'DOCTOR' || targetRole === 'BASIC_ADMIN' || targetRole === 'ADMIN_MANAGER';
  }
  if (actorRole === 'ADMIN_MANAGER') {
    return targetRole === 'DOCTOR' || targetRole === 'BASIC_ADMIN';
  }
  return false;
}

function getSoonCutoffWib(now: Date = new Date()): string {
  const todayWib = getWibClock(now).dateIso;
  const d = new Date(`${todayWib}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 90);
  return d.toISOString().slice(0, 10);
}

function roleDisplayLabel(role: string): string {
  switch (role) {
    case 'DOCTOR':
      return 'Doctor';
    case 'BASIC_ADMIN':
      return 'Basic Admin';
    case 'ADMIN_MANAGER':
      return 'Admin Manager';
    case 'DEVELOPER':
      return 'Developer';
    default:
      return role;
  }
}

export async function adminStaffRoutes(app: FastifyInstance) {
  const prefix = `/api/${getEnv().ADMIN_ROUTE_PREFIX}`;
  const storage = createMediaStorageAdapter();

  // -------------------------------------------------------------------------
  // FR-71 / FR-72: GET [ADMIN]/staff
  // -------------------------------------------------------------------------
  app.get(`${prefix}/staff`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    await sweepDoctorSipExpiryAlerts();
    const soonCutoff = getSoonCutoffWib();
    const query = req.query as {
      role?: string;
      status?: string;
      specialty?: string;
      sipExpiringSoon?: string;
      search?: string;
      q?: string;
    };

    const where: string[] = [`u.role::text = ANY($1::text[])`];
    const params: unknown[] = [[...STAFF_ROLES_QUERY]];

    if (query.role && STAFF_ROLES_QUERY.includes(query.role.toUpperCase() as (typeof STAFF_ROLES_QUERY)[number])) {
      params.push(query.role.toUpperCase());
      where.push(`u.role::text = $${params.length}`);
    }
    if (query.status && ['ACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION', 'DEACTIVATED'].includes(query.status.toUpperCase())) {
      params.push(query.status.toUpperCase());
      where.push(`u.status::text = $${params.length}`);
    }
    if (query.specialty && query.specialty.trim() && query.specialty.trim().toLowerCase() !== 'all') {
      const spec = query.specialty.trim();
      if (uuidSchema.safeParse(spec).success) {
        params.push(spec);
        where.push(`dp.specialization_id = $${params.length}::uuid`);
      } else {
        params.push(spec);
        where.push(`ds.slug = $${params.length}`);
      }
    }
    if (query.sipExpiringSoon === 'true') {
      params.push(soonCutoff);
      where.push(`u.role = 'DOCTOR' AND dp.sip_expiry_date <= $${params.length}::date`);
    }
    const term = (query.search ?? query.q ?? '').trim();
    if (term) {
      params.push(`%${term}%`);
      where.push(
        `(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR COALESCE(dp.str_number, '') ILIKE $${params.length} OR COALESCE(dp.sip_number, '') ILIKE $${params.length})`,
      );
    }

    const [kpiRes, specsRes, rowsRes] = await Promise.all([
      pool.query<{
        active_doctors: string;
        doctors_online_lembur: string;
        active_basic_admins: string;
        sip_expiring_90d: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE u.role = 'DOCTOR' AND u.status = 'ACTIVE')::text AS active_doctors,
           count(*) FILTER (WHERE u.role = 'DOCTOR' AND u.status = 'ACTIVE' AND dp.availability_status IN ('ONLINE','LEMBUR'))::text AS doctors_online_lembur,
           count(*) FILTER (WHERE u.role = 'BASIC_ADMIN' AND u.status = 'ACTIVE')::text AS active_basic_admins,
           count(*) FILTER (WHERE u.role = 'DOCTOR' AND u.status = 'ACTIVE' AND dp.sip_expiry_date <= $1::date)::text AS sip_expiring_90d
         FROM users u
         LEFT JOIN doctor_profiles dp ON dp.user_id = u.id
         WHERE u.role IN ('DOCTOR','BASIC_ADMIN','ADMIN_MANAGER','DEVELOPER')`,
        [soonCutoff],
      ),
      pool.query<{ id: string; name: string; slug: string }>(
        `SELECT id, name, slug FROM doctor_specializations WHERE is_active = true ORDER BY name ASC`,
      ),
      pool.query<{
        id: string;
        full_name: string;
        email: string;
        phone: string;
        role: UserRole;
        status: string;
        created_at: string | Date;
        specialization_id: string | null;
        specialization_name: string | null;
        specialization_slug: string | null;
        bio: string | null;
        general_chat_fee_idr: string | null;
        obat_keras_chat_fee_idr: string | null;
        appointment_fee_idr: string | null;
        str_number: string | null;
        sip_number: string | null;
        sip_expiry_date: string | Date | null;
        str_pdf_media_key: string | null;
        sip_pdf_media_key: string | null;
        signature_webp_key: string | null;
        availability_status: string | null;
      }>(
        `SELECT
           u.id, u.full_name, u.email, u.phone, u.role, u.status, u.created_at,
           dp.specialization_id, ds.name AS specialization_name, ds.slug AS specialization_slug,
           dp.bio,
           dp.general_chat_fee_idr::text, dp.obat_keras_chat_fee_idr::text, dp.appointment_fee_idr::text,
           dp.str_number, dp.sip_number, dp.sip_expiry_date,
           dp.str_pdf_media_key, dp.sip_pdf_media_key, dp.signature_webp_key,
           dp.availability_status
         FROM users u
         LEFT JOIN doctor_profiles dp ON dp.user_id = u.id
         LEFT JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         WHERE ${where.join(' AND ')}
         ORDER BY
           CASE u.role
             WHEN 'DEVELOPER' THEN 1
             WHEN 'ADMIN_MANAGER' THEN 2
             WHEN 'BASIC_ADMIN' THEN 3
             WHEN 'DOCTOR' THEN 4
             ELSE 5
           END ASC,
           u.full_name ASC`,
        params,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    return reply.code(200).send({
      kpis: {
        activeDoctors: Number(kpi?.active_doctors ?? 0),
        doctorsOnlineLembur: Number(kpi?.doctors_online_lembur ?? 0),
        activeBasicAdmins: Number(kpi?.active_basic_admins ?? 0),
        sipExpiring90d: Number(kpi?.sip_expiring_90d ?? 0),
      },
      specialties: specsRes.rows,
      items: rowsRes.rows.map((r) => {
        const sipExpiryDate = formatDateOnly(r.sip_expiry_date) || null;
        const sipExpiringSoon = Boolean(
          r.role === 'DOCTOR' && r.status === 'ACTIVE' && sipExpiryDate && sipExpiryDate <= soonCutoff,
        );
        const manageable = r.id !== ctx.userId && canActorManageRole(ctx.role, r.role);
        return {
          id: r.id,
          fullName: r.full_name,
          email: r.email,
          phone: r.phone,
          role: r.role,
          status: r.status,
          createdAt: toIsoOrNull(r.created_at),
          canEdit: manageable || (r.id === ctx.userId && ctx.role === 'DEVELOPER'),
          canSuspend: manageable,
          doctorProfile:
            r.role === 'DOCTOR'
              ? {
                  specializationId: r.specialization_id,
                  specializationName: r.specialization_name,
                  specializationSlug: r.specialization_slug,
                  bio: r.bio ?? '',
                  generalChatFeeIdr: Number(r.general_chat_fee_idr ?? 0),
                  obatKerasChatFeeIdr: Number(r.obat_keras_chat_fee_idr ?? 0),
                  appointmentFeeIdr: Number(r.appointment_fee_idr ?? 0),
                  strNumber: r.str_number ?? '',
                  strValidityLabel: 'Valid Seumur Hidup',
                  sipNumber: r.sip_number ?? '',
                  sipExpiryDate,
                  sipExpiringSoon,
                  hasStrPdf: Boolean(r.str_pdf_media_key && r.str_pdf_media_key.length > 0),
                  hasSipPdf: Boolean(r.sip_pdf_media_key && r.sip_pdf_media_key.length > 0),
                  hasSignature: Boolean(r.signature_webp_key && r.signature_webp_key.length > 0),
                  availabilityStatus: r.availability_status ?? 'OFFLINE',
                }
              : null,
        };
      }),
    });
  });

  // -------------------------------------------------------------------------
  // FR-71: POST [ADMIN]/staff (Provision Staff & Queue Email OTP Invite)
  // -------------------------------------------------------------------------
  app.post(
    `${prefix}/staff`,
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireManagerOrDev(req, reply);
      if (!ctx) return;
      if (!checkAdminCsrf(req, reply)) return;

      const parsed = createStaffSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid staff account payload.',
        });
      }
      const input = parsed.data;

      // Role hierarchy enforcement (ADMIN_MANAGER -> DOCTOR/BASIC_ADMIN only; DEVELOPER -> +ADMIN_MANAGER)
      if (!canActorManageRole(ctx.role, input.role)) {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Your role is not permitted to provision an account at this tier.',
        });
      }

      const placeholderPassword = crypto.randomBytes(32).toString('base64url');
      const passwordHash = await hashPassword(placeholderPassword);
      const otpCode = generateSixDigitOtp();
      // Stored as PASSWORD_RESET so newly invited staff set their own Argon2id password via /forgot-password flow
      const otpDigest = hashOtpCode(otpCode, input.email, 'PASSWORD_RESET');
      const otpExpiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

      const client = await pool.connect();
      let newUserId = '';
      let outboxId = '';
      try {
        await client.query('BEGIN');

        const dupRes = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE email = $1 LIMIT 1`,
          [input.email],
        );
        if (dupRes.rows[0]) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'An account with this email address already exists.',
          });
        }

        if (input.role === 'DOCTOR') {
          const specCheck = await client.query<{ id: string }>(
            `SELECT id FROM doctor_specializations WHERE id = $1 AND is_active = true LIMIT 1`,
            [input.specializationId],
          );
          if (!specCheck.rows[0]) {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: 'Selected doctor specialization was not found or is inactive.',
            });
          }

          const dupCred = await client.query<{ str_number: string; sip_number: string }>(
            `SELECT str_number, sip_number FROM doctor_profiles WHERE str_number = $1 OR sip_number = $2 LIMIT 1`,
            [input.strNumber, input.sipNumber],
          );
          if (dupCred.rows[0]) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: 'A doctor with this STR or SIP number is already registered.',
            });
          }
        }

        const userIns = await client.query<{ id: string }>(
          `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
           VALUES ($1, $2, $3, $4::user_role_enum, 'ACTIVE', $5, now())
           RETURNING id`,
          [input.email, input.fullName, input.phone, input.role, passwordHash],
        );
        newUserId = userIns.rows[0]!.id;

        if (input.role === 'DOCTOR') {
          await client.query(
            `INSERT INTO doctor_profiles (
               user_id, specialization_id, bio,
               general_chat_fee_idr, obat_keras_chat_fee_idr, appointment_fee_idr,
               str_number, sip_number, sip_expiry_date,
               str_pdf_media_key, sip_pdf_media_key, availability_status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, '', '', 'OFFLINE')`,
            [
              newUserId,
              input.specializationId,
              input.bio ?? null,
              input.generalChatFeeIdr,
              input.obatKerasChatFeeIdr,
              input.appointmentFeeIdr,
              input.strNumber,
              input.sipNumber,
              input.sipExpiryDate,
            ],
          );
        }

        await client.query(
          `INSERT INTO email_otps (user_id, email, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, 'PASSWORD_RESET', $3, 0, $4::timestamptz)`,
          [newUserId, input.email, otpDigest, otpExpiresAt],
        );

        outboxId = await enqueueEmailOutbox(client, {
          toEmail: input.email,
          template: 'STAFF_INVITE_OTP',
          payload: { code: otpCode, roleLabel: roleDisplayLabel(input.role) },
        });

        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           SELECT id, 'Staff & SIP', $1, $2, $3
           FROM users
           WHERE role IN ('ADMIN_MANAGER','DEVELOPER') AND status = 'ACTIVE'`,
          [
            `Staff Provisioned: ${roleDisplayLabel(input.role)}`,
            `${input.fullName} (${input.email}) was provisioned by ${ctx.user.full_name}. Onboarding verification invite queued.`,
            `/${getEnv().ADMIN_ROUTE_PREFIX}/staff`,
          ],
        );

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (outboxId) {
        await dispatchEmailOutboxRow(outboxId);
      }
      if (input.role === 'DOCTOR') {
        await sweepDoctorSipExpiryAlerts();
      }

      req.log.info(
        { actorId: ctx.userId, actorRole: ctx.role, targetUserId: newUserId, provisionedRole: input.role },
        'Staff account provisioned (onboarding invite queued)',
      );

      return reply.code(201).send({
        staff: {
          id: newUserId,
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          role: input.role,
          status: 'ACTIVE',
          onboardingInviteQueued: true,
        },
      });
    },
  );

  // -------------------------------------------------------------------------
  // FR-71 / FR-55: PATCH [ADMIN]/staff/:id (Update / Suspend / Reactivate)
  // -------------------------------------------------------------------------
  app.patch(`${prefix}/staff/:id`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Staff account not found' });
    }
    const targetId = idCheck.data;

    const parsed = updateStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid staff update payload.',
      });
    }
    const input = parsed.data;

    if (targetId === ctx.userId && input.status === 'SUSPENDED') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'You cannot suspend your own active session.',
      });
    }

    const client = await pool.connect();
    let suspensionSummary: Awaited<ReturnType<typeof suspendDoctorAndProtectPaidSessionsInTx>> | null =
      null;
    let updatedRole: UserRole = 'BASIC_ADMIN';
    let updatedStatus = '';

    try {
      await client.query('BEGIN');

      const targetRes = await client.query<{
        id: string;
        role: UserRole;
        status: string;
        full_name: string;
      }>(
        `SELECT id, role, status, full_name FROM users WHERE id = $1 FOR UPDATE`,
        [targetId],
      );
      const target = targetRes.rows[0];
      if (!target || target.role === 'CUSTOMER') {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Staff account not found' });
      }
      updatedRole = target.role;

      // Enforce strict hierarchy: ADMIN_MANAGER cannot modify/suspend ADMIN_MANAGER or DEVELOPER
      if (target.id !== ctx.userId && !canActorManageRole(ctx.role, target.role)) {
        await client.query('ROLLBACK');
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Your role cannot modify accounts at this tier.',
        });
      }

      if (input.fullName !== undefined || input.phone !== undefined) {
        await client.query(
          `UPDATE users
           SET full_name = COALESCE($2, full_name),
               phone = COALESCE($3, phone),
               updated_at = now()
           WHERE id = $1`,
          [targetId, input.fullName ?? null, input.phone ?? null],
        );
      }

      if (target.role === 'DOCTOR') {
        const dpRes = await client.query<{
          general_chat_fee_idr: string;
          obat_keras_chat_fee_idr: string;
          appointment_fee_idr: string;
        }>(
          `SELECT general_chat_fee_idr::text, obat_keras_chat_fee_idr::text, appointment_fee_idr::text
           FROM doctor_profiles WHERE user_id = $1 FOR UPDATE`,
          [targetId],
        );
        const dp = dpRes.rows[0];
        if (!dp) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor profile not found' });
        }

        const nextGenFee = input.generalChatFeeIdr ?? Number(dp.general_chat_fee_idr);
        const nextRxFee = input.obatKerasChatFeeIdr ?? Number(dp.obat_keras_chat_fee_idr);
        if (nextRxFee > nextGenFee) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Obat Keras chat fee must be less than or equal to the general chat fee.',
          });
        }

        if (input.specializationId) {
          const specCheck = await client.query<{ id: string }>(
            `SELECT id FROM doctor_specializations WHERE id = $1 AND is_active = true LIMIT 1`,
            [input.specializationId],
          );
          if (!specCheck.rows[0]) {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: 'Selected doctor specialization was not found or is inactive.',
            });
          }
        }

        if (input.strNumber || input.sipNumber) {
          const dupCred = await client.query<{ user_id: string }>(
            `SELECT user_id FROM doctor_profiles
             WHERE user_id <> $1 AND (
               ($2::text IS NOT NULL AND str_number = $2::text)
               OR ($3::text IS NOT NULL AND sip_number = $3::text)
             ) LIMIT 1`,
            [targetId, input.strNumber ?? null, input.sipNumber ?? null],
          );
          if (dupCred.rows[0]) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: 'STR or SIP number is already assigned to another doctor.',
            });
          }
        }

        await client.query(
          `UPDATE doctor_profiles
           SET specialization_id = COALESCE($2::uuid, specialization_id),
               bio = COALESCE($3, bio),
               general_chat_fee_idr = COALESCE($4, general_chat_fee_idr),
               obat_keras_chat_fee_idr = COALESCE($5, obat_keras_chat_fee_idr),
               appointment_fee_idr = COALESCE($6, appointment_fee_idr),
               str_number = COALESCE($7, str_number),
               sip_number = COALESCE($8, sip_number),
               sip_expiry_date = COALESCE($9::date, sip_expiry_date),
               updated_at = now()
           WHERE user_id = $1`,
          [
            targetId,
            input.specializationId ?? null,
            input.bio ?? null,
            input.generalChatFeeIdr ?? null,
            input.obatKerasChatFeeIdr ?? null,
            input.appointmentFeeIdr ?? null,
            input.strNumber ?? null,
            input.sipNumber ?? null,
            input.sipExpiryDate ?? null,
          ],
        );
      }

      updatedStatus = target.status;
      if (input.status && input.status !== target.status) {
        if (input.status === 'SUSPENDED' && target.role === 'DOCTOR') {
          // FR-55: atomically cancel unpaid appointments and preserve paid chats/appointments
          suspensionSummary = await suspendDoctorAndProtectPaidSessionsInTx(
            client,
            targetId,
            ctx.userId,
          );
          await client.query(`UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [
            targetId,
          ]);
        } else {
          await client.query(
            `UPDATE users SET status = $2::account_status_enum, updated_at = now() WHERE id = $1`,
            [targetId, input.status],
          );
          if (input.status === 'SUSPENDED') {
            await client.query(
              `UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
              [targetId],
            );
          }
        }
        updatedStatus = input.status;
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (updatedRole === 'DOCTOR' && updatedStatus === 'ACTIVE') {
      await sweepDoctorSipExpiryAlerts();
    }

    req.log.info(
      { actorId: ctx.userId, actorRole: ctx.role, targetUserId: targetId, updatedStatus },
      'Staff account updated',
    );

    return reply.code(200).send({
      staff: {
        id: targetId,
        role: updatedRole,
        status: updatedStatus,
      },
      suspensionSummary,
    });
  });

  // -------------------------------------------------------------------------
  // FR-72: POST [ADMIN]/staff/:id/credentials/:type (.pdf-only STR / SIP)
  // -------------------------------------------------------------------------
  app.post(`${prefix}/staff/:id/credentials/:type`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { id?: string; type?: string };
    const idCheck = uuidSchema.safeParse(params.id);
    const credType = params.type === 'str' || params.type === 'sip' ? params.type : null;
    if (!idCheck.success || !credType) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Credential target not found' });
    }

    const targetRes = await pool.query<{ id: string; role: UserRole; full_name: string }>(
      `SELECT id, role, full_name FROM users WHERE id = $1 LIMIT 1`,
      [idCheck.data],
    );
    const target = targetRes.rows[0];
    if (!target || target.role === 'CUSTOMER') {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor account not found' });
    }
    if (!canActorManageRole(ctx.role, target.role)) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Your role cannot update credentials for this account tier.',
      });
    }
    if (target.role !== 'DOCTOR') {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'STR and SIP credentials apply only to Doctor accounts.',
      });
    }

    if (!req.isMultipart()) {
      return reply.code(422).send({
        error: 'INVALID_PDF',
        message: 'Upload a valid .pdf file using multipart/form-data.',
      });
    }

    let fileBuf: Buffer | null = null;
    let filename = '';
    let mimeType = '';
    try {
      const part = await req.file({ limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } });
      if (!part) {
        return reply.code(422).send({
          error: 'INVALID_PDF',
          message: 'Select a .pdf file to upload.',
        });
      }
      filename = part.filename ?? '';
      mimeType = part.mimetype ?? '';
      fileBuf = await part.toBuffer();
      if (part.file.truncated || fileBuf.byteLength > MAX_MEDIA_BYTES) {
        return reply.code(422).send({
          error: 'INVALID_PDF',
          message: 'Credential PDF must be 5 MB or smaller.',
        });
      }
    } catch {
      return reply.code(422).send({
        error: 'INVALID_PDF',
        message: 'Credential PDF upload could not be processed (max 5 MB).',
      });
    }

    try {
      validateCredentialPdf({ buffer: fileBuf, filename, mimeType });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid PDF credential file.';
      return reply.code(422).send({
        error: 'INVALID_PDF',
        message: msg.replace(/^INVALID_PDF:\s*/, ''),
      });
    }

    const storageKey = storage.generateCredentialPdfKey();
    await storage.putObject(storageKey, fileBuf);

    const col = credType === 'str' ? 'str_pdf_media_key' : 'sip_pdf_media_key';
    const updRes = await pool.query<{ user_id: string }>(
      `UPDATE doctor_profiles
       SET ${col} = $2, updated_at = now()
       WHERE user_id = $1
       RETURNING user_id`,
      [target.id, storageKey],
    );
    if (!updRes.rows[0]) {
      await storage.deleteObject(storageKey);
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor profile not found' });
    }

    req.log.info(
      { actorId: ctx.userId, actorRole: ctx.role, targetDoctorId: target.id, credentialType: credType },
      'Doctor credential PDF uploaded',
    );

    return reply.code(200).send({
      credential: {
        doctorId: target.id,
        type: credType,
        uploaded: true,
        previewPath: `/doctors/${target.id}/credentials/${credType}`,
      },
    });
  });

  // -------------------------------------------------------------------------
  // FR-72: POST [ADMIN]/staff/:id/signature (Optional .webp signature upload)
  // -------------------------------------------------------------------------
  app.post(`${prefix}/staff/:id/signature`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor account not found' });
    }

    const targetRes = await pool.query<{ id: string; role: UserRole }>(
      `SELECT id, role FROM users WHERE id = $1 LIMIT 1`,
      [idCheck.data],
    );
    const target = targetRes.rows[0];
    if (!target || target.role !== 'DOCTOR') {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor account not found' });
    }
    if (!canActorManageRole(ctx.role, target.role)) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Your role cannot update this doctor signature.',
      });
    }

    if (!req.isMultipart()) {
      return reply.code(422).send({
        error: 'INVALID_MEDIA',
        message: 'Upload a valid PNG, JPEG, or WebP signature image.',
      });
    }

    let webpBuffer: Buffer;
    try {
      const part = await req.file({ limits: { fileSize: MAX_SIGNATURE_BYTES, files: 1 } });
      if (!part) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: 'Select a signature image to upload.',
        });
      }
      const raw = await part.toBuffer();
      if (part.file.truncated || raw.byteLength > MAX_SIGNATURE_BYTES) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: 'Signature image must be 2 MB or smaller.',
        });
      }
      webpBuffer = await sanitizeAndConvertToWebp(raw);
    } catch {
      return reply.code(422).send({
        error: 'INVALID_MEDIA',
        message: 'Only valid JPEG, PNG, or WebP signature images (max 2 MB) are permitted.',
      });
    }

    const storageKey = storage.generateDoctorSignatureKey();
    await storage.putObject(storageKey, webpBuffer);
    await pool.query(
      `UPDATE doctor_profiles SET signature_webp_key = $2, updated_at = now() WHERE user_id = $1`,
      [target.id, storageKey],
    );

    return reply.code(200).send({
      signature: { doctorId: target.id, uploaded: true },
    });
  });

  // -------------------------------------------------------------------------
  // Wave rc1-6 (Item #16): Doctor Work Experience CRUD
  // -------------------------------------------------------------------------
  app.get(`${prefix}/staff/:id/experiences`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor account not found' });
    }

    const docRes = await pool.query<{ user_id: string }>(
      `SELECT dp.user_id FROM doctor_profiles dp WHERE dp.user_id = $1 LIMIT 1`,
      [idCheck.data],
    );
    if (!docRes.rows[0]) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor account not found' });
    }

    const expRes = await pool.query<{
      id: string;
      institution: string;
      role_title: string;
      start_year: number;
      end_year: number | null;
      sort_order: number;
      created_at: string | Date;
      updated_at: string | Date;
    }>(
      `SELECT id, institution, role_title, start_year, end_year, sort_order, created_at, updated_at
       FROM doctor_experiences
       WHERE doctor_id = $1
       ORDER BY sort_order ASC, start_year DESC, id ASC`,
      [idCheck.data],
    );

    return reply.code(200).send({
      items: expRes.rows.map((e) => ({
        id: e.id,
        institution: e.institution,
        roleTitle: e.role_title,
        startYear: Number(e.start_year),
        endYear: e.end_year === null ? null : Number(e.end_year),
        sortOrder: Number(e.sort_order),
        createdAt: toIsoOrNull(e.created_at),
        updatedAt: toIsoOrNull(e.updated_at),
      })),
    });
  });

  app.post(`${prefix}/staff/:id/experiences`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor account not found' });
    }
    const parsed = doctorExperienceInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid work experience entry.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const docRes = await client.query<{ user_id: string }>(
        `SELECT dp.user_id FROM doctor_profiles dp WHERE dp.user_id = $1 LIMIT 1`,
        [idCheck.data],
      );
      if (!docRes.rows[0]) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor account not found' });
      }

      const insRes = await client.query<{
        id: string;
        institution: string;
        role_title: string;
        start_year: number;
        end_year: number | null;
        sort_order: number;
      }>(
        `INSERT INTO doctor_experiences (doctor_id, institution, role_title, start_year, end_year, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, institution, role_title, start_year, end_year, sort_order`,
        [
          idCheck.data,
          parsed.data.institution,
          parsed.data.roleTitle,
          parsed.data.startYear,
          parsed.data.endYear,
          parsed.data.sortOrder,
        ],
      );
      const created = insRes.rows[0]!;

      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'DOCTOR_EXPERIENCE_CREATED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          created.id,
          JSON.stringify({
            doctorId: idCheck.data,
            institution: created.institution,
            roleTitle: created.role_title,
            startYear: Number(created.start_year),
            endYear: created.end_year === null ? null : Number(created.end_year),
          }),
        ],
      );
      await client.query('COMMIT');
      return reply.code(201).send({
        experience: {
          id: created.id,
          institution: created.institution,
          roleTitle: created.role_title,
          startYear: Number(created.start_year),
          endYear: created.end_year === null ? null : Number(created.end_year),
          sortOrder: Number(created.sort_order),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'An experience entry with the same institution, role, and start year already exists.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch(`${prefix}/staff/:id/experiences/:expId`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { id?: string; expId?: string };
    const docIdCheck = uuidSchema.safeParse(params.id);
    const expIdCheck = uuidSchema.safeParse(params.expId);
    if (!docIdCheck.success || !expIdCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Experience entry not found' });
    }
    const parsed = doctorExperienceInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid work experience entry.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const updRes = await client.query<{
        id: string;
        institution: string;
        role_title: string;
        start_year: number;
        end_year: number | null;
        sort_order: number;
      }>(
        `UPDATE doctor_experiences
         SET institution = $3,
             role_title = $4,
             start_year = $5,
             end_year = $6,
             sort_order = $7,
             updated_at = now()
         WHERE id = $1 AND doctor_id = $2
         RETURNING id, institution, role_title, start_year, end_year, sort_order`,
        [
          expIdCheck.data,
          docIdCheck.data,
          parsed.data.institution,
          parsed.data.roleTitle,
          parsed.data.startYear,
          parsed.data.endYear,
          parsed.data.sortOrder,
        ],
      );
      const updated = updRes.rows[0];
      if (!updated) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Experience entry not found' });
      }

      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'DOCTOR_EXPERIENCE_UPDATED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          updated.id,
          JSON.stringify({
            doctorId: docIdCheck.data,
            institution: updated.institution,
            roleTitle: updated.role_title,
            startYear: Number(updated.start_year),
            endYear: updated.end_year === null ? null : Number(updated.end_year),
          }),
        ],
      );
      await client.query('COMMIT');
      return reply.code(200).send({
        experience: {
          id: updated.id,
          institution: updated.institution,
          roleTitle: updated.role_title,
          startYear: Number(updated.start_year),
          endYear: updated.end_year === null ? null : Number(updated.end_year),
          sortOrder: Number(updated.sort_order),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'Another experience entry with the same institution, role, and start year already exists.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.delete(`${prefix}/staff/:id/experiences/:expId`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { id?: string; expId?: string };
    const docIdCheck = uuidSchema.safeParse(params.id);
    const expIdCheck = uuidSchema.safeParse(params.expId);
    if (!docIdCheck.success || !expIdCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Experience entry not found' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const delRes = await client.query<{ id: string; institution: string; role_title: string }>(
        `DELETE FROM doctor_experiences
         WHERE id = $1 AND doctor_id = $2
         RETURNING id, institution, role_title`,
        [expIdCheck.data, docIdCheck.data],
      );
      const deleted = delRes.rows[0];
      if (!deleted) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Experience entry not found' });
      }
      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'DOCTOR_EXPERIENCE_DELETED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          deleted.id,
          JSON.stringify({
            doctorId: docIdCheck.data,
            institution: deleted.institution,
            roleTitle: deleted.role_title,
          }),
        ],
      );
      await client.query('COMMIT');
      return reply.code(200).send({ deleted: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });
}
