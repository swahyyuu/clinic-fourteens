import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  dispatchEmailOutboxRow,
  enqueueEmailOutbox,
} from '../../adapters/email-otp.adapter.js';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import { sweepExpiredPiiRequests } from '../../jobs/expiry-sweeps.js';
import { decryptAead } from '../../security/crypto.js';
import { verifyPin } from '../../security/password.js';
import {
  generateSixDigitOtp,
  hashClientIp,
  hashOtpCode,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  PIN_LOCKOUT_MS,
  PIN_MAX_FAILURES,
  setNoStoreHeaders,
  verifyOtpCodeDigest,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { buildChatMessageAad } from '../live-chat/helpers.js';
import { buildFaceArtifactAad, buildNikBindingAad } from '../prescriptions-kyc/helpers.js';
import { getWibClock } from '../public-seo/helpers.js';
import {
  checkAdminCsrf,
  maskPatientLabel,
  requireManagerOrDev,
  requireStaff,
  toIsoOrNull,
} from './helpers.js';

const uuidSchema = z.string().uuid();
const WEBP_FILENAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i;
const PII_WINDOW_MS = 15 * 60 * 1000;
const STEP_UP_TTL_MS = 15 * 60 * 1000;

const createPiiRequestSchema = z
  .object({
    targetUserId: uuidSchema,
    reasonCode: z.enum([
      'IDENTITY_MISMATCH_REVIEW',
      'DISPUTED_VERIFICATION',
      'COUNTER_PICKUP_ESCALATION',
      'COMPLIANCE_AUDIT',
    ]),
    justificationNote: z
      .string()
      .trim()
      .min(15, 'Justification note must be 15–300 characters.')
      .max(300, 'Justification note must be 15–300 characters.'),
  })
  .strict();

const developerStepUpSchema = z
  .object({
    method: z.enum(['OTP', 'PIN']),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Verification code must be exactly 6 digits.'),
  })
  .strict();

const developerInspectSchema = z
  .object({
    targetType: z.enum(['LIVE_CHAT_SESSION', 'CUSTOMER_PII_RECORD']),
    targetId: uuidSchema,
    reasonCode: z.enum([
      'SAFETY_INVESTIGATION',
      'MISCONDUCT_REVIEW',
      'SYSTEM_DEBUG',
      'COMPLIANCE_AUDIT',
    ]),
    reasonNote: z
      .string()
      .trim()
      .min(10, 'Reason note must be 10–200 characters.')
      .max(200, 'Reason note must be 10–200 characters.'),
  })
  .strict();

function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (!domain) return '***';
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}***@${domain}`;
}

async function requireDeveloper(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  const ctx = await requireStaff(req, reply);
  if (!ctx) return null;
  if (ctx.role !== 'DEVELOPER') {
    void reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'This action is restricted to Developer accounts with audit logging.',
    });
    return null;
  }
  return ctx;
}

async function getActiveStepUpExpiresAt(sessionId: string): Promise<string | null> {
  const res = await pool.query<{ step_up_verified_at: string | Date | null }>(
    `SELECT step_up_verified_at FROM user_sessions WHERE id = $1 LIMIT 1`,
    [sessionId],
  );
  const raw = res.rows[0]?.step_up_verified_at;
  if (!raw) return null;
  const expiresMs = new Date(raw).getTime() + STEP_UP_TTL_MS;
  if (expiresMs <= Date.now()) return null;
  return new Date(expiresMs).toISOString();
}

export async function adminPrivacyDevRoutes(app: FastifyInstance) {
  const env = getEnv();
  const prefix = `/api/${env.ADMIN_ROUTE_PREFIX}`;
  const storage = createMediaStorageAdapter();

  // =========================================================================
  // FR-73: 5A Reason-Coded 15-Minute Single-Record PII Requests
  // =========================================================================
  app.get(`${prefix}/pii-requests`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    await sweepExpiredPiiRequests();

    const [kpiRes, requestsRes, customersRes] = await Promise.all([
      pool.query<{
        requests_30d: string;
        active_sessions: string;
        blocked_mismatches: string;
        last_access_at: string | Date | null;
      }>(
        `SELECT
           (SELECT count(*)::text FROM pii_requests WHERE started_at >= now() - INTERVAL '30 days') AS requests_30d,
           (SELECT count(*)::text FROM pii_requests WHERE closed_at IS NULL AND expires_at > now()) AS active_sessions,
           (SELECT count(*)::text FROM kyc_verification_attempts WHERE outcome = 'NIK_MISMATCH') AS blocked_mismatches,
           (SELECT MAX(started_at) FROM pii_requests) AS last_access_at`,
      ),
      pool.query<{
        id: string;
        actor_id: string;
        actor_name: string;
        actor_email: string;
        target_user_id: string;
        target_name: string;
        target_email: string;
        reason_code: string;
        justification_note: string;
        started_at: string | Date;
        expires_at: string | Date;
        closed_at: string | Date | null;
      }>(
        `SELECT
           pr.id, pr.actor_id, au.full_name AS actor_name, au.email AS actor_email,
           pr.target_user_id, tu.full_name AS target_name, tu.email AS target_email,
           pr.reason_code, pr.justification_note, pr.started_at, pr.expires_at, pr.closed_at
         FROM pii_requests pr
         JOIN users au ON au.id = pr.actor_id
         JOIN users tu ON tu.id = pr.target_user_id
         ORDER BY pr.started_at DESC
         LIMIT 50`,
      ),
      pool.query<{
        user_id: string;
        full_name: string;
        email: string;
        bound_at: string | Date;
        mismatch_count: string;
      }>(
        `SELECT
           uib.user_id, u.full_name, u.email, uib.bound_at,
           (SELECT count(*) FROM kyc_verification_attempts kva
            WHERE kva.user_id = uib.user_id AND kva.outcome = 'NIK_MISMATCH')::text AS mismatch_count
         FROM user_identity_bindings uib
         JOIN users u ON u.id = uib.user_id
         ORDER BY uib.bound_at DESC
         LIMIT 100`,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    const nowMs = Date.now();
    return reply.code(200).send({
      kpis: {
        piiRequests30d: Number(kpi?.requests_30d ?? 0),
        activeUnmaskedSessions: Number(kpi?.active_sessions ?? 0),
        blockedKtpMismatches: Number(kpi?.blocked_mismatches ?? 0),
        lastAccessAt: toIsoOrNull(kpi?.last_access_at),
        lastAccessLabelWib: kpi?.last_access_at
          ? getWibClock(new Date(kpi.last_access_at)).timestampLabel
          : 'No access yet',
      },
      requests: requestsRes.rows.map((r) => {
        const active = r.closed_at === null && new Date(r.expires_at).getTime() > nowMs;
        return {
          id: r.id,
          actorName: r.actor_name,
          actorEmail: r.actor_email,
          targetUserId: r.target_user_id,
          targetLabel: `${maskPatientLabel(r.target_name)} (${maskEmail(r.target_email)})`,
          reasonCode: r.reason_code,
          justificationNote: r.justification_note,
          startedAt: new Date(r.started_at).toISOString(),
          startedAtWib: getWibClock(new Date(r.started_at)).timestampLabel,
          expiresAt: new Date(r.expires_at).toISOString(),
          closedAt: toIsoOrNull(r.closed_at),
          active,
          canView: active && (r.actor_id === ctx.userId || ctx.role === 'DEVELOPER'),
        };
      }),
      customers: customersRes.rows.map((c) => ({
        userId: c.user_id,
        maskedLabel: maskPatientLabel(c.full_name),
        maskedEmail: maskEmail(c.email),
        boundAt: new Date(c.bound_at).toISOString(),
        boundAtWib: getWibClock(new Date(c.bound_at)).timestampLabel,
        mismatchCount: Number(c.mismatch_count ?? 0),
      })),
    });
  });

  app.post(
    `${prefix}/pii-requests`,
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireManagerOrDev(req, reply);
      if (!ctx) return;
      if (!checkAdminCsrf(req, reply)) return;

      const parsed = createPiiRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid PII request payload.',
        });
      }

      const { targetUserId, reasonCode, justificationNote } = parsed.data;
      const ipHash = hashClientIp(req.ip);
      const client = await pool.connect();

      try {
        await client.query('BEGIN');

        const bindingRes = await client.query<{ user_id: string; full_name: string }>(
          `SELECT uib.user_id, u.full_name
           FROM user_identity_bindings uib
           JOIN users u ON u.id = uib.user_id
           WHERE uib.user_id = $1
           LIMIT 1`,
          [targetUserId],
        );
        const target = bindingRes.rows[0];
        if (!target) {
          await client.query('ROLLBACK');
          return reply.code(404).send({
            error: 'NOT_FOUND',
            message: 'Identity verification record not found.',
          });
        }

        const startedAt = new Date();
        const expiresAt = new Date(startedAt.getTime() + PII_WINDOW_MS);

        const insRes = await client.query<{ id: string; started_at: string | Date; expires_at: string | Date }>(
          `INSERT INTO pii_requests (
             actor_id, target_user_id, reason_code, justification_note, ip_hash, started_at, expires_at
           ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)
           RETURNING id, started_at, expires_at`,
          [
            ctx.userId,
            targetUserId,
            reasonCode,
            justificationNote,
            ipHash,
            startedAt.toISOString(),
            expiresAt.toISOString(),
          ],
        );
        const created = insRes.rows[0]!;

        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           SELECT id, 'PII & Audit', $1, $2, $3
           FROM users
           WHERE role IN ('ADMIN_MANAGER','DEVELOPER') AND status = 'ACTIVE'`,
          [
            `PII Access Opened: ${reasonCode.replace(/_/g, ' ')}`,
            `${ctx.user.full_name} opened a 15-minute single-record PII review for ${maskPatientLabel(target.full_name)}.`,
            `/${env.ADMIN_ROUTE_PREFIX}/pii-requests`,
          ],
        );

        await client.query('COMMIT');

        return reply.code(201).send({
          request: {
            id: created.id,
            targetUserId,
            targetLabel: maskPatientLabel(target.full_name),
            reasonCode,
            startedAt: new Date(created.started_at).toISOString(),
            expiresAt: new Date(created.expires_at).toISOString(),
            remainingSeconds: Math.floor(PII_WINDOW_MS / 1000),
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

  app.get(`${prefix}/pii-requests/:id/view`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'PII request not found' });
    }

    const res = await pool.query<{
      id: string;
      actor_id: string;
      target_user_id: string;
      target_name: string;
      target_email: string;
      reason_code: string;
      justification_note: string;
      started_at: string | Date;
      expires_at: string | Date;
      closed_at: string | Date | null;
      nik_ciphertext: string;
      bound_at: string | Date;
      face_retention_until: string | Date;
    }>(
      `SELECT
         pr.id, pr.actor_id, pr.target_user_id,
         tu.full_name AS target_name, tu.email AS target_email,
         pr.reason_code, pr.justification_note, pr.started_at, pr.expires_at, pr.closed_at,
         uib.nik_ciphertext, uib.bound_at, uib.face_retention_until
       FROM pii_requests pr
       JOIN users tu ON tu.id = pr.target_user_id
       JOIN user_identity_bindings uib ON uib.user_id = pr.target_user_id
       WHERE pr.id = $1
       LIMIT 1`,
      [idCheck.data],
    );
    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'PII request not found' });
    }

    if (row.actor_id !== ctx.userId && ctx.role !== 'DEVELOPER') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only the requesting reviewer or a Developer can open this PII session.',
      });
    }

    const nowMs = Date.now();
    const expiresMs = new Date(row.expires_at).getTime();
    if (row.closed_at !== null || expiresMs <= nowMs) {
      if (row.closed_at === null) {
        await pool.query(`UPDATE pii_requests SET closed_at = expires_at WHERE id = $1 AND closed_at IS NULL`, [
          row.id,
        ]);
      }
      return reply.code(403).send({
        error: 'PII_SESSION_EXPIRED',
        message: 'This 15-minute PII review session has expired or been closed.',
      });
    }

    const nik = decryptAead(
      row.nik_ciphertext,
      env.AEAD_MASTER_KEY_V1,
      buildNikBindingAad(row.target_user_id),
    );
    const now = new Date();
    setNoStoreHeaders(reply);

    return reply.code(200).send({
      record: {
        requestId: row.id,
        targetUserId: row.target_user_id,
        targetLabel: `${maskPatientLabel(row.target_name)} (${maskEmail(row.target_email)})`,
        reasonCode: row.reason_code,
        nik,
        faceImageUrl: `/api/${env.ADMIN_ROUTE_PREFIX}/pii-requests/${row.id}/face`,
        boundAt: new Date(row.bound_at).toISOString(),
        boundAtWib: getWibClock(new Date(row.bound_at)).timestampLabel,
        faceRetentionUntil: new Date(row.face_retention_until).toISOString().slice(0, 10),
        startedAt: new Date(row.started_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
        remainingSeconds: Math.max(0, Math.floor((expiresMs - nowMs) / 1000)),
        watermark: {
          viewerEmail: ctx.user.email,
          viewerRole: ctx.role,
          timestampWib: getWibClock(now).timestampLabel,
        },
      },
    });
  });

  app.get(`${prefix}/pii-requests/:id/face`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Not found' });
    }

    const res = await pool.query<{
      id: string;
      actor_id: string;
      target_user_id: string;
      expires_at: string | Date;
      closed_at: string | Date | null;
      face_payload_ciphertext: string;
    }>(
      `SELECT pr.id, pr.actor_id, pr.target_user_id, pr.expires_at, pr.closed_at,
              uib.face_payload_ciphertext
       FROM pii_requests pr
       JOIN user_identity_bindings uib ON uib.user_id = pr.target_user_id
       WHERE pr.id = $1
       LIMIT 1`,
      [idCheck.data],
    );
    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Not found' });
    }
    if (row.actor_id !== ctx.userId && ctx.role !== 'DEVELOPER') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Access denied.' });
    }
    if (row.closed_at !== null || new Date(row.expires_at).getTime() <= Date.now()) {
      return reply.code(403).send({
        error: 'PII_SESSION_EXPIRED',
        message: 'This 15-minute PII review session has expired or been closed.',
      });
    }

    const faceB64 = decryptAead(
      row.face_payload_ciphertext,
      env.AEAD_MASTER_KEY_V1,
      buildFaceArtifactAad(row.target_user_id),
    );
    const buf = Buffer.from(faceB64, 'base64');

    setNoStoreHeaders(reply);
    reply.header('Content-Type', 'image/webp');
    reply.header('Content-Disposition', 'inline');
    return reply.code(200).send(buf);
  });

  app.post(`${prefix}/pii-requests/:id/close`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'PII request not found' });
    }

    const res = await pool.query<{ id: string; actor_id: string; closed_at: string | Date | null }>(
      `SELECT id, actor_id, closed_at FROM pii_requests WHERE id = $1 LIMIT 1`,
      [idCheck.data],
    );
    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'PII request not found' });
    }
    if (row.actor_id !== ctx.userId && ctx.role !== 'DEVELOPER') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only the requesting reviewer or a Developer can close this PII session.',
      });
    }

    await pool.query(
      `UPDATE pii_requests SET closed_at = COALESCE(closed_at, now()) WHERE id = $1`,
      [row.id],
    );
    return reply.code(200).send({ closed: true, requestId: row.id });
  });

  // =========================================================================
  // FR-74: DEVELOPER Same-Dashboard Step-Up & Fail-Closed Inline Audit
  // =========================================================================
  app.get(`${prefix}/developer/status`, async (req, reply) => {
    const ctx = await requireDeveloper(req, reply);
    if (!ctx) return;

    const stepUpExpiresAt = await getActiveStepUpExpiresAt(ctx.sessionId);
    return reply.code(200).send({
      stepUpActive: Boolean(stepUpExpiresAt),
      stepUpExpiresAt,
      hasPin: Boolean(ctx.user.pin_hash),
    });
  });

  app.post(
    `${prefix}/developer/step-up/request-otp`,
    { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireDeveloper(req, reply);
      if (!ctx) return;
      if (!checkAdminCsrf(req, reply)) return;

      const otpCode = generateSixDigitOtp();
      const otpDigest = hashOtpCode(otpCode, ctx.user.email, 'DEVELOPER_STEP_UP');
      const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

      const client = await pool.connect();
      let outboxId = '';
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO email_otps (user_id, email, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, 'DEVELOPER_STEP_UP', $3, 0, $4::timestamptz)`,
          [ctx.userId, ctx.user.email, otpDigest, expiresAt],
        );
        outboxId = await enqueueEmailOutbox(client, {
          toEmail: ctx.user.email,
          template: 'DEVELOPER_STEP_UP_OTP',
          payload: { code: otpCode },
        });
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

      return reply.code(200).send({
        sent: true,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      });
    },
  );

  app.post(
    `${prefix}/developer/step-up`,
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireDeveloper(req, reply);
      if (!ctx) return;
      if (!checkAdminCsrf(req, reply)) return;

      const parsed = developerStepUpSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Enter a valid 6-digit verification code.',
        });
      }

      const { method, code } = parsed.data;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        if (method === 'PIN') {
          const uRes = await client.query<{
            pin_hash: string | null;
            pin_failed_attempts: number;
            pin_locked_until: string | Date | null;
          }>(
            `SELECT pin_hash, pin_failed_attempts, pin_locked_until
             FROM users WHERE id = $1 FOR UPDATE`,
            [ctx.userId],
          );
          const u = uRes.rows[0];
          if (!u?.pin_hash) {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: 'No security PIN is configured. Request an email OTP code instead.',
            });
          }
          if (u.pin_locked_until && new Date(u.pin_locked_until).getTime() > Date.now()) {
            await client.query('ROLLBACK');
            return reply.code(429).send({
              error: 'RATE_LIMITED',
              message: 'PIN step-up is locked for 30 minutes after 5 failed attempts. Use email OTP.',
            });
          }
          const ok = await verifyPin(u.pin_hash, code);
          if (!ok) {
            const nextFails = u.pin_failed_attempts + 1;
            const shouldLock = nextFails >= PIN_MAX_FAILURES;
            const lockUntil = shouldLock ? new Date(Date.now() + PIN_LOCKOUT_MS).toISOString() : null;
            await client.query(
              `UPDATE users SET pin_failed_attempts = $2, pin_locked_until = $3::timestamptz, updated_at = now() WHERE id = $1`,
              [ctx.userId, nextFails, lockUntil],
            );
            await client.query('COMMIT');
            return reply.code(shouldLock ? 429 : 403).send({
              error: shouldLock ? 'RATE_LIMITED' : 'STEP_UP_INVALID',
              message: shouldLock
                ? 'PIN step-up locked for 30 minutes after 5 failed attempts. Use email OTP.'
                : 'Invalid security PIN.',
            });
          }
          await client.query(
            `UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now() WHERE id = $1`,
            [ctx.userId],
          );
        } else {
          const otpRes = await client.query<{
            id: string;
            code_hmac: string;
            attempts: number;
            expires_at: string | Date;
          }>(
            `SELECT id, code_hmac, attempts, expires_at
             FROM email_otps
             WHERE user_id = $1 AND purpose = 'DEVELOPER_STEP_UP' AND used_at IS NULL
             ORDER BY created_at DESC
             LIMIT 1
             FOR UPDATE`,
            [ctx.userId],
          );
          const otp = otpRes.rows[0];
          if (!otp || new Date(otp.expires_at).getTime() <= Date.now()) {
            await client.query('ROLLBACK');
            return reply.code(403).send({
              error: 'STEP_UP_INVALID',
              message: 'Verification code is invalid or expired. Request a new code.',
            });
          }
          const valid = verifyOtpCodeDigest(code, ctx.user.email, 'DEVELOPER_STEP_UP', otp.code_hmac);
          if (!valid) {
            const nextAttempts = otp.attempts + 1;
            const invalidate = nextAttempts >= OTP_MAX_ATTEMPTS;
            await client.query(
              `UPDATE email_otps SET attempts = $2, used_at = CASE WHEN $3 THEN now() ELSE used_at END WHERE id = $1`,
              [otp.id, nextAttempts, invalidate],
            );
            await client.query('COMMIT');
            return reply.code(403).send({
              error: 'STEP_UP_INVALID',
              message: invalidate
                ? 'Verification code invalidated after 5 failed attempts. Request a new code.'
                : `Invalid verification code. ${OTP_MAX_ATTEMPTS - nextAttempts} attempts remaining.`,
            });
          }
          await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
        }

        const now = new Date();
        const expiresAt = new Date(now.getTime() + STEP_UP_TTL_MS);
        await client.query(
          `UPDATE user_sessions SET step_up_verified_at = $2::timestamptz WHERE id = $1`,
          [ctx.sessionId, now.toISOString()],
        );
        await client.query('COMMIT');

        return reply.code(200).send({
          stepUpActive: true,
          stepUpExpiresAt: expiresAt.toISOString(),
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
    `${prefix}/developer/inspect`,
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireDeveloper(req, reply);
      if (!ctx) return;
      if (!checkAdminCsrf(req, reply)) return;

      const stepUpExpiresAt = await getActiveStepUpExpiresAt(ctx.sessionId);
      if (!stepUpExpiresAt) {
        return reply.code(403).send({
          error: 'STEP_UP_REQUIRED',
          message: 'Complete step-up verification before inspecting encrypted records.',
        });
      }

      const parsed = developerInspectSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid inspection request.',
        });
      }

      const { targetType, targetId, reasonCode, reasonNote } = parsed.data;
      const ipHash = hashClientIp(req.ip);
      const now = new Date();
      const watermark = {
        viewerEmail: ctx.user.email,
        viewerRole: ctx.role,
        timestampWib: getWibClock(now).timestampLabel,
      };

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Fail-closed: INSERT immutable audit row FIRST inside the same transaction
        const logIns = await client.query<{ id: string; accessed_at: string | Date }>(
          `INSERT INTO developer_access_logs (
             developer_user_id, target_type, target_id, reason_code, reason_note, ip_hash, accessed_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
           RETURNING id, accessed_at`,
          [ctx.userId, targetType, targetId, reasonCode, reasonNote, ipHash, now.toISOString()],
        );
        const auditRow = logIns.rows[0]!;

        if (targetType === 'LIVE_CHAT_SESSION') {
          const sessRes = await client.query<{
            id: string;
            status: string;
            consultation_type: string;
            doctor_name: string;
            patient_name: string;
            created_at: string | Date;
            closure_reason: string | null;
          }>(
            `SELECT cs.id, cs.status, cs.consultation_type,
                    du.full_name AS doctor_name, pu.full_name AS patient_name,
                    cs.created_at, cs.closure_reason
             FROM consultation_sessions cs
             JOIN users du ON du.id = cs.doctor_id
             JOIN users pu ON pu.id = cs.patient_id
             WHERE cs.id = $1
             LIMIT 1`,
            [targetId],
          );
          const session = sessRes.rows[0];
          if (!session) {
            await client.query('ROLLBACK');
            return reply.code(404).send({
              error: 'NOT_FOUND',
              message: 'Consultation session not found.',
            });
          }

          const msgRes = await client.query<{
            id: string;
            sender_id: string;
            sender_name: string;
            sender_role: string;
            body_ciphertext: string | null;
            symptom_webp_key: string | null;
            created_at: string | Date;
          }>(
            `SELECT cm.id, cm.sender_id, u.full_name AS sender_name, u.role AS sender_role,
                    cm.body_ciphertext, cm.symptom_webp_key, cm.created_at
             FROM consultation_messages cm
             JOIN users u ON u.id = cm.sender_id
             WHERE cm.session_id = $1
             ORDER BY cm.created_at ASC, cm.id ASC`,
            [targetId],
          );

          const messages = msgRes.rows.map((m) => {
            const text = m.body_ciphertext
              ? decryptAead(
                  m.body_ciphertext,
                  env.AEAD_MASTER_KEY_V1,
                  buildChatMessageAad(targetId, m.id, m.sender_id),
                )
              : null;
            const attachmentBase = m.symptom_webp_key?.split('/').pop() ?? null;
            const attachmentUrl =
              attachmentBase && WEBP_FILENAME_RE.test(attachmentBase)
                ? `/api/${env.ADMIN_ROUTE_PREFIX}/developer/chat-attachments/${targetId}/${attachmentBase}`
                : null;
            return {
              id: m.id,
              senderRole: m.sender_role,
              senderLabel: m.sender_role === 'DOCTOR' ? m.sender_name : maskPatientLabel(m.sender_name),
              text,
              attachmentUrl,
              createdAt: new Date(m.created_at).toISOString(),
              createdAtWib: getWibClock(new Date(m.created_at)).timestampLabel,
            };
          });

          await client.query('COMMIT');
          setNoStoreHeaders(reply);
          return reply.code(200).send({
            auditLogId: auditRow.id,
            accessedAt: new Date(auditRow.accessed_at).toISOString(),
            targetType,
            watermark,
            chat: {
              sessionId: session.id,
              sessionRef: `CS-${session.id.slice(0, 8).toUpperCase()}`,
              status: session.status,
              consultationType: session.consultation_type,
              doctorName: session.doctor_name,
              patientLabel: maskPatientLabel(session.patient_name),
              closureReason: session.closure_reason,
              messages,
            },
          });
        }

        // CUSTOMER_PII_RECORD
        const piiRes = await client.query<{
          user_id: string;
          full_name: string;
          email: string;
          nik_ciphertext: string;
          bound_at: string | Date;
          face_retention_until: string | Date;
        }>(
          `SELECT uib.user_id, u.full_name, u.email, uib.nik_ciphertext, uib.bound_at, uib.face_retention_until
           FROM user_identity_bindings uib
           JOIN users u ON u.id = uib.user_id
           WHERE uib.user_id = $1
           LIMIT 1`,
          [targetId],
        );
        const pii = piiRes.rows[0];
        if (!pii) {
          await client.query('ROLLBACK');
          return reply.code(404).send({
            error: 'NOT_FOUND',
            message: 'Identity verification record not found.',
          });
        }

        const nik = decryptAead(
          pii.nik_ciphertext,
          env.AEAD_MASTER_KEY_V1,
          buildNikBindingAad(pii.user_id),
        );

        await client.query('COMMIT');
        setNoStoreHeaders(reply);
        return reply.code(200).send({
          auditLogId: auditRow.id,
          accessedAt: new Date(auditRow.accessed_at).toISOString(),
          targetType,
          watermark,
          pii: {
            targetUserId: pii.user_id,
            targetLabel: `${maskPatientLabel(pii.full_name)} (${maskEmail(pii.email)})`,
            nik,
            faceImageUrl: `/api/${env.ADMIN_ROUTE_PREFIX}/developer/pii-face/${pii.user_id}`,
            boundAt: new Date(pii.bound_at).toISOString(),
            boundAtWib: getWibClock(new Date(pii.bound_at)).timestampLabel,
            faceRetentionUntil: new Date(pii.face_retention_until).toISOString().slice(0, 10),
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

  app.get(`${prefix}/developer/chat-attachments/:sessionId/:key`, async (req, reply) => {
    const ctx = await requireDeveloper(req, reply);
    if (!ctx) return;

    const stepUpExpiresAt = await getActiveStepUpExpiresAt(ctx.sessionId);
    if (!stepUpExpiresAt) {
      return reply.code(403).send({
        error: 'STEP_UP_REQUIRED',
        message: 'Complete step-up verification to view chat attachments.',
      });
    }

    const params = req.params as { sessionId?: string; key?: string };
    const sidCheck = uuidSchema.safeParse(params.sessionId);
    const filename = params.key ?? '';
    if (!sidCheck.success || !WEBP_FILENAME_RE.test(filename)) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Attachment not found' });
    }

    const logRes = await pool.query<{ id: string }>(
      `SELECT id FROM developer_access_logs
       WHERE developer_user_id = $1
         AND target_type = 'LIVE_CHAT_SESSION'
         AND target_id = $2
         AND accessed_at >= now() - INTERVAL '15 minutes'
       LIMIT 1`,
      [ctx.userId, sidCheck.data],
    );
    if (!logRes.rows[0]) {
      return reply.code(403).send({
        error: 'AUDIT_LOG_REQUIRED',
        message: 'Submit an inline audit reason before viewing this attachment.',
      });
    }

    const storageKey = `symptoms/${filename}`;
    const msgCheck = await pool.query<{ id: string }>(
      `SELECT id FROM consultation_messages
       WHERE session_id = $1 AND symptom_webp_key = $2
       LIMIT 1`,
      [sidCheck.data, storageKey],
    );
    if (!msgCheck.rows[0]) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Attachment not found' });
    }

    const bytes = await storage.getObject(storageKey);
    if (!bytes) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Attachment not found' });
    }

    setNoStoreHeaders(reply);
    reply.header('Content-Type', 'image/webp');
    reply.header('Content-Disposition', 'inline');
    return reply.code(200).send(bytes);
  });

  app.get(`${prefix}/developer/pii-face/:targetUserId`, async (req, reply) => {
    const ctx = await requireDeveloper(req, reply);
    if (!ctx) return;

    const stepUpExpiresAt = await getActiveStepUpExpiresAt(ctx.sessionId);
    if (!stepUpExpiresAt) {
      return reply.code(403).send({
        error: 'STEP_UP_REQUIRED',
        message: 'Complete step-up verification to view verification images.',
      });
    }

    const tidCheck = uuidSchema.safeParse((req.params as { targetUserId?: string }).targetUserId);
    if (!tidCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Not found' });
    }

    const logRes = await pool.query<{ id: string }>(
      `SELECT id FROM developer_access_logs
       WHERE developer_user_id = $1
         AND target_type = 'CUSTOMER_PII_RECORD'
         AND target_id = $2
         AND accessed_at >= now() - INTERVAL '15 minutes'
       LIMIT 1`,
      [ctx.userId, tidCheck.data],
    );
    if (!logRes.rows[0]) {
      return reply.code(403).send({
        error: 'AUDIT_LOG_REQUIRED',
        message: 'Submit an inline audit reason before viewing this verification image.',
      });
    }

    const piiRes = await pool.query<{ face_payload_ciphertext: string }>(
      `SELECT face_payload_ciphertext FROM user_identity_bindings WHERE user_id = $1 LIMIT 1`,
      [tidCheck.data],
    );
    const pii = piiRes.rows[0];
    if (!pii) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Not found' });
    }

    const faceB64 = decryptAead(
      pii.face_payload_ciphertext,
      env.AEAD_MASTER_KEY_V1,
      buildFaceArtifactAad(tidCheck.data),
    );
    setNoStoreHeaders(reply);
    reply.header('Content-Type', 'image/webp');
    reply.header('Content-Disposition', 'inline');
    return reply.code(200).send(Buffer.from(faceB64, 'base64'));
  });
}
