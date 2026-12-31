import {
  INDONESIA_BOUNDS,
  MAX_MEDIA_BYTES,
  POLICY_VERSION_UUPDP,
  WALLET_PROVIDERS,
  emailChangeConfirmSchema,
  emailChangeRequestSchema,
  indonesianPhoneSchema,
  indonesianPostalCodeSchema,
  maskIndonesianPhone,
  normalizeIndonesianPhone,
  otpCodeSchema,
  passwordChangeSchema,
  phoneChangeConfirmSchema,
  phoneChangeRequestSchema,
  pinSchema,
  recipientNameSchema,
  strongPasswordSchema,
} from '@clinic-fourteens/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  dispatchEmailOutboxRow,
  enqueueEmailOutbox,
} from '../../adapters/email-otp.adapter.js';
import { createPhoneOtpAdapter } from '../../adapters/phone-otp.adapter.js';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { createPaymentGatewayAdapter } from '../../adapters/payment-gateway.adapter.js';
import { getEnv } from '../../config/env.js';
import {
  isRoleAllowedOnHost,
  resolveRequestHostKind,
} from '../../security/host-guard.js';
import { pool } from '../../db/client.js';
import { encryptAead } from '../../security/crypto.js';
import { sanitizeAndConvertToWebp } from '../../security/media.js';
import { hashPassword, hashPin, verifyPassword, verifyPin } from '../../security/password.js';
import {
  clearAuthCookies,
  createSessionForUser,
  ensureCsrfCookie,
  formatWibTimestamp,
  generateSixDigitOtp,
  getDummyPasswordHash,
  hashClientIp,
  hashOtpCode,
  isStaffRole,
  loadSessionContext,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  sendUniformNotFound,
  serializeSafeUser,
  setNoStoreHeaders,
  signWalletChallengeToken,
  verifyOtpCodeDigest,
  verifyRequestOriginAndCsrf,
  verifyWalletChallengeToken,
  type AuthenticatedContext,
  type UserDbRow,
} from './helpers.js';
import {
  computeRetryAfterSeconds,
  createPinLoginChallenge,
  formatLockoutDuration,
  maskEmailForAudit,
  recordFailedLoginAttempt,
  resetLoginLockout,
  verifyPinChallengeTokenSignature,
} from './pin-lockout.js';

const uuidSchema = z.string().uuid();
const normalizedEmailSchema = z.string().trim().toLowerCase().email().max(160);

const registerBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(100),
    email: normalizedEmailSchema,
    phone: indonesianPhoneSchema,
    password: strongPasswordSchema,
    consentAccepted: z.literal(true),
    adultOrGuardianConfirmed: z.literal(true),
  })
  .strict();

const verifyEmailBodySchema = z
  .object({
    email: normalizedEmailSchema,
    code: otpCodeSchema,
  })
  .strict();

const resendOtpBodySchema = z
  .object({
    email: normalizedEmailSchema,
    purpose: z.enum(['REGISTER_VERIFY', 'PASSWORD_RESET']).default('REGISTER_VERIFY'),
  })
  .strict();

const loginBodySchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();

const verifyPinChallengeBodySchema = z
  .object({
    pinChallengeToken: z.string().min(20).max(1024),
    pin: pinSchema,
  })
  .strict();

const forgotPinBodySchema = z
  .object({
    email: normalizedEmailSchema,
  })
  .strict();

const resetPinBodySchema = z
  .object({
    email: normalizedEmailSchema,
    code: otpCodeSchema,
    newPin: pinSchema,
  })
  .strict();

const forgotPasswordBodySchema = z
  .object({
    email: normalizedEmailSchema,
  })
  .strict();

const resetPasswordBodySchema = z
  .object({
    email: normalizedEmailSchema,
    code: otpCodeSchema,
    newPassword: strongPasswordSchema,
  })
  .strict();

const setPinBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    pin: pinSchema,
  })
  .strict();

const disablePinBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
  })
  .strict();

const updateProfileBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(100).optional(),
    phone: indonesianPhoneSchema.optional(),
    dob: z
      .string()
      .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, 'Date of birth must use YYYY-MM-DD')
      .nullable()
      .optional(),
  })
  .strict();

const addressCreateBodySchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    recipientName: recipientNameSchema,
    recipientPhone: indonesianPhoneSchema,
    province: z.string().trim().min(2).max(80),
    city: z.string().trim().min(2).max(80),
    district: z.string().trim().min(2).max(80),
    postalCode: indonesianPostalCodeSchema,
    streetAddress: z.string().trim().min(10).max(300),
    latitude: z.number().min(INDONESIA_BOUNDS.LAT_MIN).max(INDONESIA_BOUNDS.LAT_MAX),
    longitude: z.number().min(INDONESIA_BOUNDS.LNG_MIN).max(INDONESIA_BOUNDS.LNG_MAX),
    courierNotes: z.string().trim().max(200).optional().default(''),
    isPrimary: z.boolean().optional().default(false),
  })
  .strict();

const addressPatchBodySchema = addressCreateBodySchema.partial().strict();

const walletChallengeBodySchema = z
  .object({
    provider: z.enum(WALLET_PROVIDERS),
    phone: indonesianPhoneSchema,
  })
  .strict();

const walletLinkBodySchema = z
  .object({
    provider: z.enum(WALLET_PROVIDERS),
    phone: indonesianPhoneSchema,
    verificationCode: otpCodeSchema,
    challengeToken: z.string().min(20).max(1024),
  })
  .strict();

interface AddressDbRow {
  id: string;
  label: string;
  recipient_name: string;
  recipient_phone: string;
  province: string | null;
  city: string | null;
  district: string | null;
  postal_code: string | null;
  street_address: string;
  latitude: string | null;
  longitude: string | null;
  courier_notes: string | null;
  is_primary: boolean;
  created_at: string | Date;
  updated_at: string | Date;
}

function serializeAddress(row: AddressDbRow) {
  return {
    id: row.id,
    label: row.label,
    recipientName: row.recipient_name,
    recipientPhone: row.recipient_phone,
    province: row.province ?? '',
    city: row.city ?? '',
    district: row.district ?? '',
    postalCode: row.postal_code ? row.postal_code.trim() : '',
    streetAddress: row.street_address,
    latitude: row.latitude !== null ? Number(row.latitude) : null,
    longitude: row.longitude !== null ? Number(row.longitude) : null,
    courierNotes: row.courier_notes ?? '',
    isPrimary: row.is_primary,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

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

export async function authIdentityRoutes(app: FastifyInstance) {
  const env = getEnv();
  const storage = createMediaStorageAdapter();
  const paymentAdapter = createPaymentGatewayAdapter();
  const phoneOtpAdapter = createPhoneOtpAdapter();

  async function requireCustomerOnShop(
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<AuthenticatedContext | null> {
    if (resolveRequestHostKind(req) !== 'shop') {
      sendUniformNotFound(reply);
      return null;
    }
    const ctx = await requireAuth(req, reply);
    if (!ctx) return null;
    if (ctx.role !== 'CUSTOMER') {
      void reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'This profile security action is available for customer accounts on the storefront.',
      });
      return null;
    }
    return ctx;
  }

  async function verifyCurrentPasswordLocked(
    client: import('pg').PoolClient,
    userId: string,
    currentPassword: string,
    reply: FastifyReply,
  ): Promise<{ id: string; email: string; phone: string; role: UserDbRow['role'] } | null> {
    const userRes = await client.query<{
      id: string;
      email: string;
      phone: string;
      role: UserDbRow['role'];
      status: string;
      password_hash: string;
      failed_login_attempts: number;
      lockout_level: number;
      locked_until: string | Date | null;
    }>(
      `SELECT id, email, phone, role, status, password_hash,
              failed_login_attempts, lockout_level, locked_until
       FROM users
       WHERE id = $1
       LIMIT 1
       FOR UPDATE`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user || user.status !== 'ACTIVE') {
      await client.query('ROLLBACK');
      void reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Please sign in to continue.' });
      return null;
    }

    const activeRetrySec = computeRetryAfterSeconds(user.locked_until);
    if (activeRetrySec > 0) {
      await client.query('COMMIT');
      reply.header('Retry-After', String(activeRetrySec));
      void reply.code(429).send({
        error: 'RATE_LIMITED',
        retryAfterSeconds: activeRetrySec,
        lockedUntil: new Date(user.locked_until!).toISOString(),
        message: 'Too many failed verification attempts. Please wait before trying again.',
      });
      return null;
    }

    const ok = await verifyPassword(user.password_hash, currentPassword);
    if (!ok) {
      const lockResult = await recordFailedLoginAttempt(client, user, 'PASSWORD');
      await client.query('COMMIT');
      if (lockResult.locked) {
        reply.header('Retry-After', String(lockResult.retryAfterSeconds));
        void reply.code(429).send({
          error: 'RATE_LIMITED',
          retryAfterSeconds: lockResult.retryAfterSeconds,
          lockedUntil: lockResult.lockedUntil,
          message: `Too many failed password attempts. Try again in ${formatLockoutDuration(lockResult.lockoutMinutes)}.`,
        });
        return null;
      }
      void reply.code(401).send({
        error: 'UNAUTHENTICATED',
        message: 'Current password is incorrect.',
      });
      return null;
    }

    await resetLoginLockout(client, user.id);
    return { id: user.id, email: user.email, phone: user.phone, role: user.role };
  }

  // -------------------------------------------------------------------------
  // CSRF Token Bootstrap
  // -------------------------------------------------------------------------
  app.get('/api/auth/csrf', async (req, reply) => {
    setNoStoreHeaders(reply);
    const csrfToken = ensureCsrfCookie(req, reply);
    return reply.code(200).send({ csrfToken });
  });

  // -------------------------------------------------------------------------
  // Registration & Email OTP (FR-08)
  // -------------------------------------------------------------------------
  app.post(
    '/api/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = registerBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid registration details',
        });
      }

      const { fullName, email, phone, password } = parsed.data;
      const passwordHash = await hashPassword(password);
      const otpCode = generateSixDigitOtp();
      const otpDigest = hashOtpCode(otpCode, email, 'REGISTER_VERIFY');
      const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();
      const ipHash = hashClientIp(req.ip);

      const client = await pool.connect();
      let outboxId = '';
      let userId = '';
      try {
        await client.query('BEGIN');

        const existing = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE email = $1 LIMIT 1`,
          [email],
        );
        if (existing.rows[0]) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'Unable to complete registration with this email address.',
          });
        }

        const insertedUser = await client.query<{ id: string }>(
          `INSERT INTO users (email, full_name, phone, role, status, password_hash)
           VALUES ($1, $2, $3, 'CUSTOMER', 'PENDING_VERIFICATION', $4)
           RETURNING id`,
          [email, fullName, phone, passwordHash],
        );
        userId = insertedUser.rows[0]!.id;

        await client.query(
          `INSERT INTO user_consents (user_id, consent_type, policy_version, ip_hash)
           VALUES ($1, 'REGISTER_PRIVACY', $2, $3)`,
          [userId, POLICY_VERSION_UUPDP, ipHash],
        );

        await client.query(
          `INSERT INTO email_otps (user_id, email, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, 'REGISTER_VERIFY', $3, 0, $4)`,
          [userId, email, otpDigest, expiresAt],
        );

        outboxId = await enqueueEmailOutbox(client, {
          toEmail: email,
          template: 'REGISTER_VERIFY_OTP',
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

      return reply.code(201).send({
        message: 'Verification code sent to your email address.',
        email,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      });
    },
  );

  app.post(
    '/api/auth/verify-email',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = verifyEmailBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid verification request',
        });
      }

      const { email, code } = parsed.data;
      const client = await pool.connect();
      let activatedUser: UserDbRow | null = null;
      let failureMessage = 'Invalid or expired verification code.';
      try {
        await client.query('BEGIN');

        const otpRes = await client.query<{
          id: string;
          user_id: string | null;
          code_hmac: string;
          attempts: number;
          expires_at: string | Date;
          used_at: string | Date | null;
        }>(
          `SELECT id, user_id, code_hmac, attempts, expires_at, used_at
           FROM email_otps
           WHERE email = $1 AND purpose = 'REGISTER_VERIFY' AND used_at IS NULL
           ORDER BY created_at DESC
           LIMIT 1
           FOR UPDATE`,
          [email],
        );

        const otp = otpRes.rows[0];
        if (!otp || !otp.user_id || new Date(otp.expires_at).getTime() <= Date.now()) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: failureMessage });
        }

        const isValid = verifyOtpCodeDigest(code, email, 'REGISTER_VERIFY', otp.code_hmac);
        if (!isValid) {
          const nextAttempts = otp.attempts + 1;
          const invalidate = nextAttempts >= OTP_MAX_ATTEMPTS;
          await client.query(
            `UPDATE email_otps
             SET attempts = $2, used_at = CASE WHEN $3 THEN now() ELSE used_at END
             WHERE id = $1`,
            [otp.id, nextAttempts, invalidate],
          );
          await client.query('COMMIT');
          failureMessage = invalidate
            ? 'Verification code invalidated after 5 failed attempts. Please request a new code.'
            : `Invalid verification code. ${OTP_MAX_ATTEMPTS - nextAttempts} attempts remaining.`;
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: failureMessage });
        }

        await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
        const userRes = await client.query<UserDbRow>(
          `UPDATE users
           SET status = 'ACTIVE', email_verified_at = now(), updated_at = now()
           WHERE id = $1
           RETURNING id, email, full_name, phone, dob, avatar_media_key, role, status,
                     pin_hash, pin_failed_attempts, pin_locked_until, email_verified_at`,
          [otp.user_id],
        );
        activatedUser = userRes.rows[0] ?? null;

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (!activatedUser) {
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: failureMessage });
      }

      const { csrfToken } = await createSessionForUser({
        userId: activatedUser.id,
        role: activatedUser.role,
        req,
        reply,
      });

      return reply.code(200).send({
        user: serializeSafeUser(activatedUser),
        csrfToken,
      });
    },
  );

  app.post(
    '/api/auth/resend-otp',
    { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = resendOtpBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid email address' });
      }

      const { email, purpose } = parsed.data;
      const uniformMessage = 'If an account requires verification, a new code has been sent.';

      const userRes = await pool.query<{ id: string; status: string }>(
        `SELECT id, status FROM users WHERE email = $1 LIMIT 1`,
        [email],
      );
      const user = userRes.rows[0];
      if (!user) return reply.code(200).send({ message: uniformMessage, cooldownSeconds: 60 });
      if (purpose === 'REGISTER_VERIFY' && user.status !== 'PENDING_VERIFICATION') {
        return reply.code(200).send({ message: uniformMessage, cooldownSeconds: 60 });
      }
      if (purpose === 'PASSWORD_RESET' && user.status !== 'ACTIVE') {
        return reply.code(200).send({ message: uniformMessage, cooldownSeconds: 60 });
      }

      const lastOtpRes = await pool.query<{ created_at: string | Date }>(
        `SELECT created_at FROM email_otps
         WHERE email = $1 AND purpose = $2::otp_purpose_enum
         ORDER BY created_at DESC LIMIT 1`,
        [email, purpose],
      );
      const lastOtp = lastOtpRes.rows[0];
      if (lastOtp && Date.now() - new Date(lastOtp.created_at).getTime() < OTP_RESEND_COOLDOWN_MS) {
        return reply.code(200).send({ message: uniformMessage, cooldownSeconds: 60 });
      }

      const otpCode = generateSixDigitOtp();
      const otpDigest = hashOtpCode(otpCode, email, purpose);
      const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

      const client = await pool.connect();
      let outboxId = '';
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE email_otps SET used_at = now()
           WHERE email = $1 AND purpose = $2::otp_purpose_enum AND used_at IS NULL`,
          [email, purpose],
        );
        await client.query(
          `INSERT INTO email_otps (user_id, email, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, $3::otp_purpose_enum, $4, 0, $5)`,
          [user.id, email, purpose, otpDigest, expiresAt],
        );
        outboxId = await enqueueEmailOutbox(client, {
          toEmail: email,
          template: purpose === 'PASSWORD_RESET' ? 'PASSWORD_RESET_OTP' : 'REGISTER_VERIFY_OTP',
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

      return reply.code(200).send({ message: uniformMessage, cooldownSeconds: 60 });
    },
  );

  // -------------------------------------------------------------------------
  // Login, Me, Logout, Password Reset & Optional PIN (FR-09, FR-10)
  // -------------------------------------------------------------------------
  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = loginBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid email or password' });
      }

      const { email, password } = parsed.data;
      const client = await pool.connect();
      let authenticatedUser: (UserDbRow & { password_hash: string }) | null = null;
      let pinChallenge: { token: string; expiresInSeconds: number } | null = null;
      let lockoutReply: { retryAfterSeconds: number; lockedUntil: string | null; message: string } | null = null;

      try {
        await client.query('BEGIN');
        const res = await client.query<
          UserDbRow & {
            password_hash: string;
            failed_login_attempts: number;
            lockout_level: number;
            locked_until: string | Date | null;
          }
        >(
          `SELECT id, email, full_name, phone, dob, avatar_media_key, role, status,
                  password_hash, pin_hash, pin_failed_attempts, pin_locked_until,
                  failed_login_attempts, lockout_level, locked_until, email_verified_at
           FROM users WHERE email = $1 LIMIT 1 FOR UPDATE`,
          [email],
        );
        const user = res.rows[0];

        if (user) {
          const activeRetrySec = computeRetryAfterSeconds(user.locked_until);
          if (activeRetrySec > 0) {
            await client.query('COMMIT');
            lockoutReply = {
              retryAfterSeconds: activeRetrySec,
              lockedUntil: new Date(user.locked_until!).toISOString(),
              message: `Too many failed sign-in attempts. Please wait before trying again.`,
            };
          }
        }

        if (!lockoutReply) {
          const hashToCheck = user ? user.password_hash : await getDummyPasswordHash();
          const validPassword = await verifyPassword(hashToCheck, password);

          if (!user || !validPassword || user.status !== 'ACTIVE') {
            if (user && user.status === 'ACTIVE') {
              const lockResult = await recordFailedLoginAttempt(client, user, 'PASSWORD');
              await client.query('COMMIT');
              if (lockResult.locked) {
                lockoutReply = {
                  retryAfterSeconds: lockResult.retryAfterSeconds,
                  lockedUntil: lockResult.lockedUntil,
                  message: `Too many failed sign-in attempts. Try again in ${formatLockoutDuration(lockResult.lockoutMinutes)}.`,
                };
              } else {
                return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid email or password' });
              }
            } else {
              await client.query('COMMIT');
              return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid email or password' });
            }
          } else if (!isRoleAllowedOnHost(user.role, resolveRequestHostKind(req))) {
            // Anti-enumeration: reject cross-host sign-in with uniform 401
            await client.query('COMMIT');
            return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid email or password' });
          } else {
            // Customer with optional 6-digit PIN enabled enters 2-step challenge (NO session cookie yet).
            // Doctor and Admin logins remain completely exempt from customer PIN screen.
            if (user.role === 'CUSTOMER' && user.pin_hash) {
              pinChallenge = await createPinLoginChallenge(client, user.id);
              await client.query('COMMIT');
            } else {
              await resetLoginLockout(client, user.id);
              authenticatedUser = user;
              await client.query('COMMIT');
            }
          }
        }
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (lockoutReply) {
        reply.header('Retry-After', String(lockoutReply.retryAfterSeconds));
        return reply.code(429).send({
          error: 'RATE_LIMITED',
          retryAfterSeconds: lockoutReply.retryAfterSeconds,
          lockedUntil: lockoutReply.lockedUntil,
          message: lockoutReply.message,
        });
      }

      if (pinChallenge) {
        return reply.code(200).send({
          requiresPin: true,
          pinChallengeToken: pinChallenge.token,
          expiresInSeconds: pinChallenge.expiresInSeconds,
          message: 'Enter your 6-digit login PIN to finish signing in.',
        });
      }

      if (!authenticatedUser) {
        return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid email or password' });
      }

      const { csrfToken } = await createSessionForUser({
        userId: authenticatedUser.id,
        role: authenticatedUser.role,
        req,
        reply,
      });

      return reply.code(200).send({
        user: serializeSafeUser({
          ...authenticatedUser,
          pin_failed_attempts: 0,
          pin_locked_until: null,
        }),
        csrfToken,
      });
    },
  );

  app.post(
    '/api/auth/login/verify-pin',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = verifyPinChallengeBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid or expired PIN verification' });
      }

      const verifiedToken = verifyPinChallengeTokenSignature(parsed.data.pinChallengeToken);
      if (!verifiedToken) {
        return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid or expired PIN verification' });
      }

      const client = await pool.connect();
      let matchedUser: UserDbRow | null = null;
      let lockoutReply: { retryAfterSeconds: number; lockedUntil: string | null; message: string } | null = null;

      try {
        await client.query('BEGIN');
        const chalRes = await client.query<{
          id: string;
          user_id: string;
          nonce_hmac: string;
          expires_at: string | Date;
          used_at: string | Date | null;
        }>(
          `SELECT id, user_id, nonce_hmac, expires_at, used_at
           FROM pin_login_challenges
           WHERE id = $1 AND user_id = $2
           LIMIT 1 FOR UPDATE`,
          [verifiedToken.challengeId, verifiedToken.userId],
        );
        const chal = chalRes.rows[0];
        if (
          !chal ||
          chal.used_at !== null ||
          chal.nonce_hmac !== verifiedToken.nonceHmac ||
          new Date(chal.expires_at).getTime() <= Date.now()
        ) {
          await client.query('ROLLBACK');
          return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid or expired PIN verification' });
        }

        const userRes = await client.query<
          UserDbRow & {
            failed_login_attempts: number;
            lockout_level: number;
            locked_until: string | Date | null;
          }
        >(
          `SELECT id, email, full_name, phone, dob, avatar_media_key, role, status,
                  pin_hash, pin_failed_attempts, pin_locked_until,
                  failed_login_attempts, lockout_level, locked_until, email_verified_at
           FROM users WHERE id = $1 LIMIT 1 FOR UPDATE`,
          [chal.user_id],
        );
        const user = userRes.rows[0];
        if (!user || user.status !== 'ACTIVE' || user.role !== 'CUSTOMER' || !user.pin_hash) {
          await client.query(`UPDATE pin_login_challenges SET used_at = now() WHERE id = $1`, [chal.id]);
          await client.query('COMMIT');
          return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid or expired PIN verification' });
        }

        const activeRetrySec = computeRetryAfterSeconds(user.locked_until);
        if (activeRetrySec > 0) {
          await client.query('COMMIT');
          lockoutReply = {
            retryAfterSeconds: activeRetrySec,
            lockedUntil: new Date(user.locked_until!).toISOString(),
            message: 'Too many failed sign-in attempts. Please wait before trying again.',
          };
        } else {
          const validPin = await verifyPin(user.pin_hash, parsed.data.pin);
          if (!validPin) {
            const lockResult = await recordFailedLoginAttempt(client, user, 'PIN_CHALLENGE');
            if (lockResult.locked) {
              await client.query(`UPDATE pin_login_challenges SET used_at = now() WHERE id = $1`, [chal.id]);
              await client.query('COMMIT');
              lockoutReply = {
                retryAfterSeconds: lockResult.retryAfterSeconds,
                lockedUntil: lockResult.lockedUntil,
                message: `Too many failed PIN attempts. Try again in ${formatLockoutDuration(lockResult.lockoutMinutes)}.`,
              };
            } else {
              await client.query('COMMIT');
              return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid 6-digit PIN' });
            }
          } else {
            await client.query(`UPDATE pin_login_challenges SET used_at = now() WHERE id = $1`, [chal.id]);
            await resetLoginLockout(client, user.id);
            matchedUser = user;
            await client.query('COMMIT');
          }
        }
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (lockoutReply) {
        reply.header('Retry-After', String(lockoutReply.retryAfterSeconds));
        return reply.code(429).send({
          error: 'RATE_LIMITED',
          retryAfterSeconds: lockoutReply.retryAfterSeconds,
          lockedUntil: lockoutReply.lockedUntil,
          message: lockoutReply.message,
        });
      }

      if (!matchedUser) {
        return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Invalid or expired PIN verification' });
      }

      const { csrfToken } = await createSessionForUser({
        userId: matchedUser.id,
        role: matchedUser.role,
        req,
        reply,
      });

      return reply.code(200).send({
        user: serializeSafeUser({ ...matchedUser, pin_failed_attempts: 0, pin_locked_until: null }),
        csrfToken,
      });
    },
  );

  app.post(
    '/api/auth/forgot-pin',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = forgotPinBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Enter a valid email address' });
      }

      const { email } = parsed.data;
      const uniformMessage = 'If an active account with a login PIN matches that email, a 6-digit reset code has been sent.';
      const userRes = await pool.query<{ id: string; status: string; role: string; pin_hash: string | null }>(
        `SELECT id, status, role, pin_hash FROM users WHERE email = $1 LIMIT 1`,
        [email],
      );
      const user = userRes.rows[0];
      if (!user || user.status !== 'ACTIVE' || user.role !== 'CUSTOMER' || !user.pin_hash) {
        return reply.code(200).send({ message: uniformMessage });
      }

      const otpCode = generateSixDigitOtp();
      const otpDigest = hashOtpCode(otpCode, email, 'PIN_RESET');
      const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

      const client = await pool.connect();
      let outboxId = '';
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE email_otps SET used_at = now()
           WHERE email = $1 AND purpose = 'PIN_RESET' AND used_at IS NULL`,
          [email],
        );
        await client.query(
          `INSERT INTO email_otps (user_id, email, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, 'PIN_RESET', $3, 0, $4)`,
          [user.id, email, otpDigest, expiresAt],
        );
        outboxId = await enqueueEmailOutbox(client, {
          toEmail: email,
          template: 'PIN_RESET_OTP',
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

      return reply.code(200).send({ message: uniformMessage });
    },
  );

  app.post(
    '/api/auth/reset-pin',
    { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = resetPinBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid PIN reset request',
        });
      }

      const { email, code, newPin } = parsed.data;
      const newPinHash = await hashPin(newPin);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const otpRes = await client.query<{
          id: string;
          user_id: string | null;
          code_hmac: string;
          attempts: number;
          expires_at: string | Date;
        }>(
          `SELECT id, user_id, code_hmac, attempts, expires_at
           FROM email_otps
           WHERE email = $1 AND purpose = 'PIN_RESET' AND used_at IS NULL
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [email],
        );
        const otp = otpRes.rows[0];
        if (!otp || !otp.user_id || new Date(otp.expires_at).getTime() <= Date.now()) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid or expired reset code.' });
        }

        if (!verifyOtpCodeDigest(code, email, 'PIN_RESET', otp.code_hmac)) {
          const nextAttempts = otp.attempts + 1;
          const invalidate = nextAttempts >= OTP_MAX_ATTEMPTS;
          await client.query(
            `UPDATE email_otps
             SET attempts = $2, used_at = CASE WHEN $3 THEN now() ELSE used_at END
             WHERE id = $1`,
            [otp.id, nextAttempts, invalidate],
          );
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: invalidate
              ? 'Reset code invalidated after 5 failed attempts. Request a new code.'
              : 'Invalid or expired reset code.',
          });
        }

        await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
        await client.query(
          `UPDATE users SET pin_hash = $2, updated_at = now() WHERE id = $1`,
          [otp.user_id, newPinHash],
        );
        await client.query(
          `UPDATE pin_login_challenges SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`,
          [otp.user_id],
        );
        await resetLoginLockout(client, otp.user_id);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      return reply.code(200).send({
        message: 'Login PIN reset successfully. You can now sign in with your email, password, and new PIN.',
      });
    },
  );

  app.get('/api/auth/session', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await loadSessionContext(req);
    const csrfToken = ensureCsrfCookie(req, reply);
    if (!ctx) {
      return reply.code(200).send({ authenticated: false, user: null, csrfToken });
    }
    return reply.code(200).send({
      authenticated: true,
      user: serializeSafeUser(ctx.user),
      csrfToken,
    });
  });

  app.get('/api/auth/me', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;
    const csrfToken = ensureCsrfCookie(req, reply);
    return reply.code(200).send({
      user: serializeSafeUser(ctx.user),
      csrfToken,
    });
  });

  app.post('/api/auth/logout', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await loadSessionContext(req);
    if (ctx) {
      await pool.query(`UPDATE user_sessions SET revoked_at = now() WHERE id = $1`, [ctx.sessionId]);
    }
    clearAuthCookies(reply, req);
    return reply.code(200).send({ ok: true });
  });

  app.post(
    '/api/auth/forgot-password',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = forgotPasswordBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Enter a valid email address' });
      }

      const { email } = parsed.data;
      const uniformMessage = 'If an active account matches that email, a 6-digit reset code has been sent.';
      const userRes = await pool.query<{ id: string; status: string }>(
        `SELECT id, status FROM users WHERE email = $1 LIMIT 1`,
        [email],
      );
      const user = userRes.rows[0];
      if (!user || user.status !== 'ACTIVE') {
        return reply.code(200).send({ message: uniformMessage });
      }

      const otpCode = generateSixDigitOtp();
      const otpDigest = hashOtpCode(otpCode, email, 'PASSWORD_RESET');
      const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

      const client = await pool.connect();
      let outboxId = '';
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE email_otps SET used_at = now()
           WHERE email = $1 AND purpose = 'PASSWORD_RESET' AND used_at IS NULL`,
          [email],
        );
        await client.query(
          `INSERT INTO email_otps (user_id, email, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, 'PASSWORD_RESET', $3, 0, $4)`,
          [user.id, email, otpDigest, expiresAt],
        );
        outboxId = await enqueueEmailOutbox(client, {
          toEmail: email,
          template: 'PASSWORD_RESET_OTP',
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

      return reply.code(200).send({ message: uniformMessage });
    },
  );

  app.post(
    '/api/auth/reset-password',
    { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;

      const parsed = resetPasswordBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid password reset request',
        });
      }

      const { email, code, newPassword } = parsed.data;
      const newHash = await hashPassword(newPassword);
      const activeCtx = await loadSessionContext(req);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const otpRes = await client.query<{
          id: string;
          user_id: string | null;
          code_hmac: string;
          attempts: number;
          expires_at: string | Date;
        }>(
          `SELECT id, user_id, code_hmac, attempts, expires_at
           FROM email_otps
           WHERE email = $1 AND purpose = 'PASSWORD_RESET' AND used_at IS NULL
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [email],
        );
        const otp = otpRes.rows[0];
        if (!otp || !otp.user_id || new Date(otp.expires_at).getTime() <= Date.now()) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid or expired reset code.' });
        }

        if (!verifyOtpCodeDigest(code, email, 'PASSWORD_RESET', otp.code_hmac)) {
          const nextAttempts = otp.attempts + 1;
          const invalidate = nextAttempts >= OTP_MAX_ATTEMPTS;
          await client.query(
            `UPDATE email_otps
             SET attempts = $2, used_at = CASE WHEN $3 THEN now() ELSE used_at END
             WHERE id = $1`,
            [otp.id, nextAttempts, invalidate],
          );
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: invalidate
              ? 'Reset code invalidated after 5 failed attempts. Request a new code.'
              : 'Invalid or expired reset code.',
          });
        }

        await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
        await client.query(
          `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
          [otp.user_id, newHash],
        );
        await resetLoginLockout(client, otp.user_id);

        // Revoke all other tracked device sessions (keep only active reset session if same user)
        if (activeCtx && activeCtx.userId === otp.user_id) {
          await client.query(
            `UPDATE user_sessions SET revoked_at = now()
             WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
            [otp.user_id, activeCtx.sessionId],
          );
        } else {
          await client.query(
            `UPDATE user_sessions SET revoked_at = now()
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [otp.user_id],
          );
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      return reply.code(200).send({
        message: 'Password updated successfully. Other active device sessions have been signed out.',
      });
    },
  );

  // -------------------------------------------------------------------------
  // Optional 6-Digit PIN Management (FR-10)
  // -------------------------------------------------------------------------
  app.post('/api/account/pin', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    if (isStaffRole(ctx.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Quick PIN is available for patient and doctor accounts only.' });
    }

    const parsed = setPinBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Enter your current password and a 6-digit numeric PIN.',
      });
    }

    const pwRes = await pool.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = $1 LIMIT 1`,
      [ctx.userId],
    );
    const ok = await verifyPassword(pwRes.rows[0]?.password_hash ?? '', parsed.data.currentPassword);
    if (!ok) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Current password is incorrect.' });
    }

    const pinHash = await hashPin(parsed.data.pin);
    await pool.query(
      `UPDATE users
       SET pin_hash = $2, pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now()
       WHERE id = $1`,
      [ctx.userId, pinHash],
    );

    return reply.code(200).send({ hasPin: true, message: 'Login PIN saved successfully.' });
  });

  app.delete('/api/account/pin', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = disablePinBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Current password is required.' });
    }

    const pwRes = await pool.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = $1 LIMIT 1`,
      [ctx.userId],
    );
    const ok = await verifyPassword(pwRes.rows[0]?.password_hash ?? '', parsed.data.currentPassword);
    if (!ok) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Current password is incorrect.' });
    }

    await pool.query(
      `UPDATE users
       SET pin_hash = NULL, pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now()
       WHERE id = $1`,
      [ctx.userId],
    );

    return reply.code(200).send({ hasPin: false, message: 'Login PIN disabled.' });
  });

  // -------------------------------------------------------------------------
  // Tracked Active Devices & Remote Revocation (FR-11)
  // -------------------------------------------------------------------------
  app.get('/api/account/devices', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const res = await pool.query<{
      id: string;
      device_label: string | null;
      masked_ip: string | null;
      created_at: string | Date;
      last_active_at: string | Date;
      expires_at: string | Date;
    }>(
      `SELECT id, device_label, masked_ip, created_at, last_active_at, expires_at
       FROM user_sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
       ORDER BY last_active_at DESC`,
      [ctx.userId],
    );

    return reply.code(200).send({
      items: res.rows.map((s) => ({
        id: s.id,
        deviceLabel: s.device_label ?? 'Browser session',
        maskedIp: s.masked_ip ?? 'unknown',
        loginAt: new Date(s.created_at).toISOString(),
        lastActiveAt: new Date(s.last_active_at).toISOString(),
        loginAtWib: formatWibTimestamp(s.created_at),
        lastActiveAtWib: formatWibTimestamp(s.last_active_at),
        isCurrentDevice: s.id === ctx.sessionId,
      })),
    });
  });

  app.delete('/api/account/devices/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const updated = await pool.query<{ id: string }>(
      `UPDATE user_sessions
       SET revoked_at = now()
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [parsedId.data, ctx.userId],
    );

    if (!updated.rows[0]) return sendUniformNotFound(reply);
    if (parsedId.data === ctx.sessionId) {
      clearAuthCookies(reply, req);
    }

    return reply.code(200).send({ ok: true, revokedCurrent: parsedId.data === ctx.sessionId });
  });

  app.delete('/api/account/devices', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const updated = await pool.query(
      `UPDATE user_sessions
       SET revoked_at = now()
       WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [ctx.userId, ctx.sessionId],
    );
    return reply.code(200).send({ ok: true, revokedCount: updated.rowCount ?? 0 });
  });

  // -------------------------------------------------------------------------
  // Profile, .webp Avatar & Doctor Badge (FR-12)
  // -------------------------------------------------------------------------
  app.get('/api/account/profile', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;
    return reply.code(200).send({ profile: serializeSafeUser(ctx.user) });
  });

  app.patch('/api/account/profile', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = updateProfileBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid profile update fields',
      });
    }

    const { fullName, phone, dob } = parsed.data;
    const updated = await pool.query<UserDbRow>(
      `UPDATE users
       SET full_name = COALESCE($2, full_name),
           phone = COALESCE($3, phone),
           dob = CASE WHEN $4::boolean THEN $5::date ELSE dob END,
           updated_at = now()
       WHERE id = $1
       RETURNING id, email, full_name, phone, dob, avatar_media_key, role, status,
                 pin_hash, pin_failed_attempts, pin_locked_until, email_verified_at`,
      [ctx.userId, fullName ?? null, phone ?? null, dob !== undefined, dob ?? null],
    );

    return reply.code(200).send({ profile: serializeSafeUser(updated.rows[0]!) });
  });

  app.post('/api/account/avatar', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const file = await req.file({ limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } });
    if (!file) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Image file is required' });
    }

    let rawBuffer: Buffer;
    try {
      rawBuffer = await file.toBuffer();
    } catch {
      return reply.code(422).send({ error: 'INVALID_MEDIA', message: 'Image exceeds the 5 MB limit' });
    }

    let webpBuffer: Buffer;
    try {
      webpBuffer = await sanitizeAndConvertToWebp(rawBuffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid image file';
      return reply.code(422).send({ error: 'INVALID_MEDIA', message: msg });
    }

    const newKey = storage.generateAvatarKey();
    await storage.putObject(newKey, webpBuffer);

    const oldKey = ctx.user.avatar_media_key;
    const updated = await pool.query<UserDbRow>(
      `UPDATE users SET avatar_media_key = $2, updated_at = now() WHERE id = $1
       RETURNING id, email, full_name, phone, dob, avatar_media_key, role, status,
                 pin_hash, pin_failed_attempts, pin_locked_until, email_verified_at`,
      [ctx.userId, newKey],
    );

    if (oldKey && oldKey !== newKey) {
      await storage.deleteObject(oldKey);
    }

    const profile = serializeSafeUser(updated.rows[0]!);
    return reply.code(200).send({ avatarUrl: profile.avatarUrl, profile });
  });

  // -------------------------------------------------------------------------
  // Profile Security: Email Change, Phone Change & Password Change (Wave rc2-6)
  // -------------------------------------------------------------------------
  app.post(
    '/api/account/profile/email/request-otp',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireCustomerOnShop(req, reply);
      if (!ctx) return;

      const parsed = emailChangeRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Enter your current password and a valid new email.',
        });
      }

      const { currentPassword, newEmail } = parsed.data;
      const client = await pool.connect();
      let otpOutboxId = '';
      let alertOutboxId = '';
      try {
        await client.query('BEGIN');
        const user = await verifyCurrentPasswordLocked(client, ctx.userId, currentPassword, reply);
        if (!user) return;

        if (newEmail === user.email.toLowerCase()) {
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'New email address must be different from your current email.',
          });
        }

        const existingRes = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE lower(email) = $1 AND id <> $2 LIMIT 1`,
          [newEmail, ctx.userId],
        );
        if (existingRes.rows[0]) {
          await client.query('COMMIT');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'That email address is already registered to another account.',
          });
        }

        const lastOtpRes = await client.query<{ created_at: string | Date }>(
          `SELECT created_at FROM email_otps
           WHERE user_id = $1 AND purpose = 'EMAIL_CHANGE'
           ORDER BY created_at DESC LIMIT 1`,
          [ctx.userId],
        );
        const lastOtp = lastOtpRes.rows[0];
        if (lastOtp) {
          const elapsed = Date.now() - new Date(lastOtp.created_at).getTime();
          if (elapsed < OTP_RESEND_COOLDOWN_MS) {
            const retryAfterSeconds = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000));
            await client.query('COMMIT');
            reply.header('Retry-After', String(retryAfterSeconds));
            return reply.code(429).send({
              error: 'RATE_LIMITED',
              retryAfterSeconds,
              message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`,
            });
          }
        }

        const otpCode = generateSixDigitOtp();
        const otpDigest = hashOtpCode(otpCode, `${ctx.userId}:${newEmail}`, 'EMAIL_CHANGE');
        const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

        await client.query(
          `UPDATE email_otps SET used_at = now()
           WHERE user_id = $1 AND purpose = 'EMAIL_CHANGE' AND used_at IS NULL`,
          [ctx.userId],
        );
        await client.query(
          `INSERT INTO email_otps (user_id, email, target_value, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, $2, 'EMAIL_CHANGE', $3, 0, $4::timestamptz)`,
          [ctx.userId, newEmail, otpDigest, expiresAt],
        );

        otpOutboxId = await enqueueEmailOutbox(client, {
          toEmail: newEmail,
          template: 'EMAIL_CHANGE_OTP',
          payload: { code: otpCode },
        });
        alertOutboxId = await enqueueEmailOutbox(client, {
          toEmail: user.email,
          template: 'EMAIL_CHANGE_REQUEST_ALERT',
          payload: { maskedNewEmail: maskEmailForAudit(newEmail) },
        });

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (otpOutboxId) await dispatchEmailOutboxRow(otpOutboxId);
      if (alertOutboxId) await dispatchEmailOutboxRow(alertOutboxId);

      return reply.code(200).send({
        message: 'Verification code sent to your new email address, and a security alert was sent to your current email.',
        maskedNewEmail: maskEmailForAudit(newEmail),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
      });
    },
  );

  app.post(
    '/api/account/profile/email/confirm',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireCustomerOnShop(req, reply);
      if (!ctx) return;

      const parsed = emailChangeConfirmSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Enter the new email and 6-digit verification code.',
        });
      }

      const { newEmail, otpCode } = parsed.data;
      const client = await pool.connect();
      let alertOutboxId = '';
      let updatedUser: UserDbRow | null = null;
      let revokedSessions = 0;

      try {
        await client.query('BEGIN');
        const userRes = await client.query<UserDbRow>(
          `SELECT id, email, full_name, phone, dob, avatar_media_key, role, status,
                  pin_hash, pin_failed_attempts, pin_locked_until, email_verified_at
           FROM users WHERE id = $1 LIMIT 1 FOR UPDATE`,
          [ctx.userId],
        );
        const currentUser = userRes.rows[0];
        if (!currentUser || currentUser.status !== 'ACTIVE') {
          await client.query('ROLLBACK');
          return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Please sign in to continue.' });
        }

        const otpRes = await client.query<{
          id: string;
          target_value: string | null;
          code_hmac: string;
          attempts: number;
          expires_at: string | Date;
        }>(
          `SELECT id, target_value, code_hmac, attempts, expires_at
           FROM email_otps
           WHERE user_id = $1 AND purpose = 'EMAIL_CHANGE' AND used_at IS NULL
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [ctx.userId],
        );
        const otp = otpRes.rows[0];
        if (
          !otp ||
          otp.target_value !== newEmail ||
          new Date(otp.expires_at).getTime() <= Date.now()
        ) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Verification code is invalid or expired. Request a new code.',
          });
        }

        if (otp.attempts >= OTP_MAX_ATTEMPTS) {
          await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
          await client.query('COMMIT');
          return reply.code(429).send({
            error: 'RATE_LIMITED',
            message: 'Verification code invalidated after 5 failed attempts. Request a new code.',
          });
        }

        const validCode = verifyOtpCodeDigest(
          otpCode,
          `${ctx.userId}:${newEmail}`,
          'EMAIL_CHANGE',
          otp.code_hmac,
        );
        if (!validCode) {
          const nextAttempts = otp.attempts + 1;
          const invalidate = nextAttempts >= OTP_MAX_ATTEMPTS;
          await client.query(
            `UPDATE email_otps
             SET attempts = $2, used_at = CASE WHEN $3 THEN now() ELSE used_at END
             WHERE id = $1`,
            [otp.id, nextAttempts, invalidate],
          );
          await client.query('COMMIT');
          return reply.code(invalidate ? 429 : 422).send({
            error: invalidate ? 'RATE_LIMITED' : 'VALIDATION_ERROR',
            message: invalidate
              ? 'Verification code invalidated after 5 failed attempts. Request a new code.'
              : `Invalid verification code. ${OTP_MAX_ATTEMPTS - nextAttempts} attempts remaining.`,
          });
        }

        const dupRes = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE lower(email) = $1 AND id <> $2 LIMIT 1`,
          [newEmail, ctx.userId],
        );
        if (dupRes.rows[0]) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'That email address is already registered to another account.',
          });
        }

        await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
        const updRes = await client.query<UserDbRow>(
          `UPDATE users
           SET email = $2, email_verified_at = now(), updated_at = now()
           WHERE id = $1
           RETURNING id, email, full_name, phone, dob, avatar_media_key, role, status,
                     pin_hash, pin_failed_attempts, pin_locked_until, email_verified_at`,
          [ctx.userId, newEmail],
        );
        updatedUser = updRes.rows[0]!;

        const revoked = await client.query(
          `UPDATE user_sessions
           SET revoked_at = now()
           WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
          [ctx.userId, ctx.sessionId],
        );
        revokedSessions = revoked.rowCount ?? 0;

        await client.query(
          `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
           VALUES ($1, $2, $1, 'PROFILE_EMAIL_CHANGED', 'SUCCESS', $3::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            JSON.stringify({
              maskedOldEmail: maskEmailForAudit(currentUser.email),
              maskedNewEmail: maskEmailForAudit(newEmail),
              revokedOtherSessions: revokedSessions,
            }),
          ],
        );

        alertOutboxId = await enqueueEmailOutbox(client, {
          toEmail: currentUser.email,
          template: 'EMAIL_CHANGE_CONFIRMED_ALERT',
          payload: { maskedNewEmail: maskEmailForAudit(newEmail) },
        });

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        const pgCode = (err as { code?: string; cause?: { code?: string } })?.code ??
          (err as { cause?: { code?: string } })?.cause?.code;
        if (pgCode === '23505') {
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'That email address is already registered to another account.',
          });
        }
        throw err;
      } finally {
        client.release();
      }

      if (alertOutboxId) await dispatchEmailOutboxRow(alertOutboxId);

      return reply.code(200).send({
        profile: serializeSafeUser(updatedUser!),
        revokedOtherSessions: revokedSessions,
        message: 'Email address updated. All other active devices have been signed out.',
      });
    },
  );

  app.post(
    '/api/account/profile/phone/request-otp',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireCustomerOnShop(req, reply);
      if (!ctx) return;

      const parsed = phoneChangeRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Enter your current password and a valid phone number.',
        });
      }

      const { currentPassword, newPhone } = parsed.data;
      const client = await pool.connect();
      let phoneOutboxId: string | null = null;

      try {
        await client.query('BEGIN');
        const user = await verifyCurrentPasswordLocked(client, ctx.userId, currentPassword, reply);
        if (!user) return;

        if (newPhone === normalizeIndonesianPhone(user.phone)) {
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'New phone number must be different from your current number.',
          });
        }

        const lastOtpRes = await client.query<{ created_at: string | Date }>(
          `SELECT created_at FROM email_otps
           WHERE user_id = $1 AND purpose = 'PHONE_CHANGE'
           ORDER BY created_at DESC LIMIT 1`,
          [ctx.userId],
        );
        const lastOtp = lastOtpRes.rows[0];
        if (lastOtp) {
          const elapsed = Date.now() - new Date(lastOtp.created_at).getTime();
          if (elapsed < OTP_RESEND_COOLDOWN_MS) {
            const retryAfterSeconds = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000));
            await client.query('COMMIT');
            reply.header('Retry-After', String(retryAfterSeconds));
            return reply.code(429).send({
              error: 'RATE_LIMITED',
              retryAfterSeconds,
              message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`,
            });
          }
        }

        const otpCode = generateSixDigitOtp();
        const otpDigest = hashOtpCode(otpCode, `${ctx.userId}:${newPhone}`, 'PHONE_CHANGE');
        const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

        await client.query(
          `UPDATE email_otps SET used_at = now()
           WHERE user_id = $1 AND purpose = 'PHONE_CHANGE' AND used_at IS NULL`,
          [ctx.userId],
        );
        await client.query(
          `INSERT INTO email_otps (user_id, email, target_value, purpose, code_hmac, attempts, expires_at)
           VALUES ($1, $2, $3, 'PHONE_CHANGE', $4, 0, $5::timestamptz)`,
          [ctx.userId, user.email, newPhone, otpDigest, expiresAt],
        );

        phoneOutboxId = await phoneOtpAdapter.enqueueAndSend(client, {
          toPhone: newPhone,
          deliveryEmail: user.email,
          code: otpCode,
          purpose: 'PHONE_CHANGE',
        });

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      await phoneOtpAdapter.dispatch(phoneOutboxId);

      return reply.code(200).send({
        message: 'A 6-digit phone verification code has been dispatched.',
        maskedNewPhone: maskIndonesianPhone(newPhone),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
      });
    },
  );

  app.post(
    '/api/account/profile/phone/confirm',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireCustomerOnShop(req, reply);
      if (!ctx) return;

      const parsed = phoneChangeConfirmSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Enter the new phone number and 6-digit verification code.',
        });
      }

      const { newPhone, otpCode } = parsed.data;
      const client = await pool.connect();
      let updatedUser: UserDbRow | null = null;
      let revokedSessions = 0;

      try {
        await client.query('BEGIN');
        const userRes = await client.query<UserDbRow>(
          `SELECT id, email, full_name, phone, dob, avatar_media_key, role, status,
                  pin_hash, pin_failed_attempts, pin_locked_until, email_verified_at
           FROM users WHERE id = $1 LIMIT 1 FOR UPDATE`,
          [ctx.userId],
        );
        const currentUser = userRes.rows[0];
        if (!currentUser || currentUser.status !== 'ACTIVE') {
          await client.query('ROLLBACK');
          return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Please sign in to continue.' });
        }

        const otpRes = await client.query<{
          id: string;
          target_value: string | null;
          code_hmac: string;
          attempts: number;
          expires_at: string | Date;
        }>(
          `SELECT id, target_value, code_hmac, attempts, expires_at
           FROM email_otps
           WHERE user_id = $1 AND purpose = 'PHONE_CHANGE' AND used_at IS NULL
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [ctx.userId],
        );
        const otp = otpRes.rows[0];
        if (
          !otp ||
          otp.target_value !== newPhone ||
          new Date(otp.expires_at).getTime() <= Date.now()
        ) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Verification code is invalid or expired. Request a new code.',
          });
        }

        if (otp.attempts >= OTP_MAX_ATTEMPTS) {
          await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
          await client.query('COMMIT');
          return reply.code(429).send({
            error: 'RATE_LIMITED',
            message: 'Verification code invalidated after 5 failed attempts. Request a new code.',
          });
        }

        const validCode = verifyOtpCodeDigest(
          otpCode,
          `${ctx.userId}:${newPhone}`,
          'PHONE_CHANGE',
          otp.code_hmac,
        );
        if (!validCode) {
          const nextAttempts = otp.attempts + 1;
          const invalidate = nextAttempts >= OTP_MAX_ATTEMPTS;
          await client.query(
            `UPDATE email_otps
             SET attempts = $2, used_at = CASE WHEN $3 THEN now() ELSE used_at END
             WHERE id = $1`,
            [otp.id, nextAttempts, invalidate],
          );
          await client.query('COMMIT');
          return reply.code(invalidate ? 429 : 422).send({
            error: invalidate ? 'RATE_LIMITED' : 'VALIDATION_ERROR',
            message: invalidate
              ? 'Verification code invalidated after 5 failed attempts. Request a new code.'
              : `Invalid verification code. ${OTP_MAX_ATTEMPTS - nextAttempts} attempts remaining.`,
          });
        }

        await client.query(`UPDATE email_otps SET used_at = now() WHERE id = $1`, [otp.id]);
        const updRes = await client.query<UserDbRow>(
          `UPDATE users SET phone = $2, updated_at = now()
           WHERE id = $1
           RETURNING id, email, full_name, phone, dob, avatar_media_key, role, status,
                     pin_hash, pin_failed_attempts, pin_locked_until, email_verified_at`,
          [ctx.userId, newPhone],
        );
        updatedUser = updRes.rows[0]!;

        const revoked = await client.query(
          `UPDATE user_sessions
           SET revoked_at = now()
           WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
          [ctx.userId, ctx.sessionId],
        );
        revokedSessions = revoked.rowCount ?? 0;

        await client.query(
          `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
           VALUES ($1, $2, $1, 'PROFILE_PHONE_CHANGED', 'SUCCESS', $3::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            JSON.stringify({
              maskedOldPhone: maskIndonesianPhone(currentUser.phone),
              maskedNewPhone: maskIndonesianPhone(newPhone),
              revokedOtherSessions: revokedSessions,
            }),
          ],
        );

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      return reply.code(200).send({
        profile: serializeSafeUser(updatedUser!),
        revokedOtherSessions: revokedSessions,
        message: 'Phone number updated. All other active devices have been signed out.',
      });
    },
  );

  app.post(
    '/api/account/profile/password',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireCustomerOnShop(req, reply);
      if (!ctx) return;

      const parsed = passwordChangeSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid password change request.',
        });
      }

      const { currentPassword, newPassword } = parsed.data;
      const newPasswordHash = await hashPassword(newPassword);
      const client = await pool.connect();
      let alertOutboxId = '';
      let revokedSessions = 0;

      try {
        await client.query('BEGIN');
        const user = await verifyCurrentPasswordLocked(client, ctx.userId, currentPassword, reply);
        if (!user) return;

        await client.query(
          `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
          [ctx.userId, newPasswordHash],
        );

        const revoked = await client.query(
          `UPDATE user_sessions
           SET revoked_at = now()
           WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
          [ctx.userId, ctx.sessionId],
        );
        revokedSessions = revoked.rowCount ?? 0;

        await client.query(
          `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
           VALUES ($1, $2, $1, 'PROFILE_PASSWORD_CHANGED', 'SUCCESS', $3::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            JSON.stringify({
              maskedEmail: maskEmailForAudit(user.email),
              revokedOtherSessions: revokedSessions,
            }),
          ],
        );

        alertOutboxId = await enqueueEmailOutbox(client, {
          toEmail: user.email,
          template: 'PASSWORD_CHANGED_ALERT',
          payload: {},
        });

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (alertOutboxId) await dispatchEmailOutboxRow(alertOutboxId);

      return reply.code(200).send({
        ok: true,
        revokedOtherSessions: revokedSessions,
        message: 'Password changed successfully. All other active devices have been signed out.',
      });
    },
  );

  app.get('/api/account/avatar/:key', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const rawKey = (req.params as { key?: string }).key ?? '';
    if (!/^[0-9a-f-]+\.webp$/.test(rawKey)) return sendUniformNotFound(reply);

    const expectedKey = `avatars/${rawKey}`;
    // Only the owning account or staff roles may stream the private avatar
    if (ctx.user.avatar_media_key !== expectedKey && !isStaffRole(ctx.role)) {
      return sendUniformNotFound(reply);
    }

    const bytes = await storage.getObject(expectedKey);
    if (!bytes) return sendUniformNotFound(reply);

    reply.header('Content-Type', 'image/webp');
    return reply.code(200).send(bytes);
  });

  // -------------------------------------------------------------------------
  // Addresses With Indonesia Bounds & Single-Primary Atomic Toggle (FR-13)
  // -------------------------------------------------------------------------
  app.get('/api/account/addresses', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const res = await pool.query<AddressDbRow>(
      `SELECT id, label, recipient_name, recipient_phone, province, city, district,
              postal_code, street_address, latitude, longitude, courier_notes,
              is_primary, created_at, updated_at
       FROM user_addresses
       WHERE user_id = $1
       ORDER BY is_primary DESC, updated_at DESC`,
      [ctx.userId],
    );

    return reply.code(200).send({ items: res.rows.map(serializeAddress) });
  });

  app.post('/api/account/addresses', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = addressCreateBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid address fields',
      });
    }

    const d = parsed.data;
    const client = await pool.connect();
    let created: AddressDbRow;
    try {
      await client.query('BEGIN');
      const countRes = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM user_addresses WHERE user_id = $1`,
        [ctx.userId],
      );
      const makePrimary = d.isPrimary || Number(countRes.rows[0]?.count ?? 0) === 0;
      if (makePrimary) {
        await client.query(
          `UPDATE user_addresses SET is_primary = false, updated_at = now()
           WHERE user_id = $1 AND is_primary = true`,
          [ctx.userId],
        );
      }

      const inserted = await client.query<AddressDbRow>(
        `INSERT INTO user_addresses (
           user_id, label, recipient_name, recipient_phone, province, city, district,
           postal_code, street_address, latitude, longitude, courier_notes, is_primary
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING id, label, recipient_name, recipient_phone, province, city, district,
                   postal_code, street_address, latitude, longitude, courier_notes,
                   is_primary, created_at, updated_at`,
        [
          ctx.userId,
          d.label,
          d.recipientName,
          d.recipientPhone,
          d.province,
          d.city,
          d.district,
          d.postalCode,
          d.streetAddress,
          d.latitude,
          d.longitude,
          d.courierNotes || null,
          makePrimary,
        ],
      );
      created = inserted.rows[0]!;
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return reply.code(201).send({ address: serializeAddress(created) });
  });

  app.patch('/api/account/addresses/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const parsed = addressPatchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid address update fields',
      });
    }

    const d = parsed.data;
    const client = await pool.connect();
    let updatedRow: AddressDbRow | null = null;
    try {
      await client.query('BEGIN');
      const existing = await client.query<AddressDbRow>(
        `SELECT id, label, recipient_name, recipient_phone, province, city, district,
                postal_code, street_address, latitude, longitude, courier_notes,
                is_primary, created_at, updated_at
         FROM user_addresses WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE`,
        [parsedId.data, ctx.userId],
      );
      if (!existing.rows[0]) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      if (d.isPrimary === true) {
        await client.query(
          `UPDATE user_addresses SET is_primary = false, updated_at = now()
           WHERE user_id = $1 AND is_primary = true AND id <> $2`,
          [ctx.userId, parsedId.data],
        );
      }

      const res = await client.query<AddressDbRow>(
        `UPDATE user_addresses
         SET label = COALESCE($3, label),
             recipient_name = COALESCE($4, recipient_name),
             recipient_phone = COALESCE($5, recipient_phone),
             province = COALESCE($6, province),
             city = COALESCE($7, city),
             district = COALESCE($8, district),
             postal_code = COALESCE($9, postal_code),
             street_address = COALESCE($10, street_address),
             latitude = COALESCE($11, latitude),
             longitude = COALESCE($12, longitude),
             courier_notes = CASE WHEN $13::boolean THEN $14 ELSE courier_notes END,
             is_primary = COALESCE($15, is_primary),
             updated_at = now()
         WHERE id = $1 AND user_id = $2
         RETURNING id, label, recipient_name, recipient_phone, province, city, district,
                   postal_code, street_address, latitude, longitude, courier_notes,
                   is_primary, created_at, updated_at`,
        [
          parsedId.data,
          ctx.userId,
          d.label ?? null,
          d.recipientName ?? null,
          d.recipientPhone ?? null,
          d.province ?? null,
          d.city ?? null,
          d.district ?? null,
          d.postalCode ?? null,
          d.streetAddress ?? null,
          d.latitude ?? null,
          d.longitude ?? null,
          d.courierNotes !== undefined,
          d.courierNotes || null,
          d.isPrimary ?? null,
        ],
      );
      updatedRow = res.rows[0] ?? null;
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (!updatedRow) return sendUniformNotFound(reply);
    return reply.code(200).send({ address: serializeAddress(updatedRow) });
  });

  app.patch('/api/account/addresses/:id/default', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const client = await pool.connect();
    let updatedRow: AddressDbRow | null = null;
    try {
      await client.query('BEGIN');
      // Lock user row first to serialize concurrent default-address swaps per account
      await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [ctx.userId]);
      const target = await client.query<{ id: string }>(
        `SELECT id FROM user_addresses WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE`,
        [parsedId.data, ctx.userId],
      );
      if (!target.rows[0]) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      await client.query(
        `UPDATE user_addresses SET is_primary = false, updated_at = now()
         WHERE user_id = $1 AND is_primary = true AND id <> $2`,
        [ctx.userId, parsedId.data],
      );
      const res = await client.query<AddressDbRow>(
        `UPDATE user_addresses SET is_primary = true, updated_at = now()
         WHERE id = $1 AND user_id = $2
         RETURNING id, label, recipient_name, recipient_phone, province, city, district,
                   postal_code, street_address, latitude, longitude, courier_notes,
                   is_primary, created_at, updated_at`,
        [parsedId.data, ctx.userId],
      );
      updatedRow = res.rows[0] ?? null;
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (!updatedRow) return sendUniformNotFound(reply);
    return reply.code(200).send({ address: serializeAddress(updatedRow) });
  });

  app.delete('/api/account/addresses/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const deleted = await client.query<{ id: string; is_primary: boolean }>(
        `DELETE FROM user_addresses WHERE id = $1 AND user_id = $2 RETURNING id, is_primary`,
        [parsedId.data, ctx.userId],
      );
      const removed = deleted.rows[0];
      if (!removed) {
        await client.query('ROLLBACK');
        return sendUniformNotFound(reply);
      }

      if (removed.is_primary) {
        await client.query(
          `UPDATE user_addresses
           SET is_primary = true, updated_at = now()
           WHERE id = (
             SELECT id FROM user_addresses
             WHERE user_id = $1
             ORDER BY updated_at DESC, created_at DESC
             LIMIT 1
           )`,
          [ctx.userId],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return reply.code(200).send({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Linked Indonesian E-Wallets (OVO, GoPay, DANA) — AES-256-GCM AEAD (FR-14)
  // -------------------------------------------------------------------------
  app.get('/api/account/wallets', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const res = await pool.query<{
      id: string;
      provider: 'OVO' | 'GOPAY' | 'DANA';
      masked_phone: string;
      linked_at: string | Date;
    }>(
      `SELECT id, provider, masked_phone, linked_at
       FROM linked_ewallets
       WHERE user_id = $1
       ORDER BY linked_at DESC`,
      [ctx.userId],
    );

    return reply.code(200).send({
      items: res.rows.map((w) => ({
        id: w.id,
        provider: w.provider,
        maskedPhone: w.masked_phone,
        linkedAt: new Date(w.linked_at).toISOString(),
        linkedAtWib: formatWibTimestamp(w.linked_at),
      })),
    });
  });

  app.post(
    '/api/account/wallets/challenge',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsed = walletChallengeBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid wallet details',
        });
      }

      const { provider, phone } = parsed.data;
      const code = generateSixDigitOtp();
      const challengeToken = signWalletChallengeToken({
        userId: ctx.userId,
        provider,
        normalizedPhone: phone,
        code,
      });

      const outboxId = await enqueueEmailOutbox(pool, {
        toEmail: ctx.user.email,
        template: 'WALLET_LINK_OTP',
        payload: { provider, code },
      });
      await dispatchEmailOutboxRow(outboxId);

      return reply.code(200).send({
        challengeToken,
        provider,
        maskedPhone: maskIndonesianPhone(phone),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        message: 'A 6-digit verification code has been sent to your registered email.',
      });
    },
  );

  app.post('/api/account/wallets', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = walletLinkBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid wallet verification request',
      });
    }

    const { provider, phone, verificationCode, challengeToken } = parsed.data;
    const valid = verifyWalletChallengeToken({
      token: challengeToken,
      userId: ctx.userId,
      provider,
      normalizedPhone: phone,
      code: verificationCode,
    });
    if (!valid) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Invalid or expired wallet verification code.',
      });
    }

    const issued = await paymentAdapter.issueWalletLinkToken({
      userId: ctx.userId,
      provider,
      normalizedPhone: phone,
    });
    const encrypted = encryptAead(
      issued.token,
      env.AEAD_MASTER_KEY_V1,
      `wallet:${ctx.userId}:${provider}`,
      'v1',
    );
    const maskedPhone = maskIndonesianPhone(phone);

    const inserted = await pool.query<{
      id: string;
      provider: 'OVO' | 'GOPAY' | 'DANA';
      masked_phone: string;
      linked_at: string | Date;
    }>(
      `INSERT INTO linked_ewallets (user_id, provider, masked_phone, token_ciphertext, key_version)
       VALUES ($1, $2::ewallet_enum, $3, $4, $5)
       RETURNING id, provider, masked_phone, linked_at`,
      [ctx.userId, provider, maskedPhone, encrypted.ciphertext, encrypted.keyVersion],
    );

    const row = inserted.rows[0]!;
    return reply.code(201).send({
      wallet: {
        id: row.id,
        provider: row.provider,
        maskedPhone: row.masked_phone,
        linkedAt: new Date(row.linked_at).toISOString(),
        linkedAtWib: formatWibTimestamp(row.linked_at),
      },
    });
  });

  app.delete('/api/account/wallets/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (!checkCsrf(req, reply)) return;
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const deleted = await pool.query<{ id: string }>(
      `DELETE FROM linked_ewallets WHERE id = $1 AND user_id = $2 RETURNING id`,
      [parsedId.data, ctx.userId],
    );
    if (!deleted.rows[0]) return sendUniformNotFound(reply);

    return reply.code(200).send({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Ops Portal Session Verification Endpoint (Host-Gated on ops.*)
  // -------------------------------------------------------------------------
  app.get('/api/ops/session', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await loadSessionContext(req);
    if (!ctx || !isStaffRole(ctx.role)) {
      return sendUniformNotFound(reply);
    }
    return reply.code(200).send({
      userId: ctx.userId,
      fullName: ctx.user.full_name,
      role: ctx.role,
    });
  });
}
