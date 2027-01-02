import {
  accountPrescriptionsQuerySchema,
  deriveRxFulfillmentPath,
  nikSchema,
  POLICY_VERSION_UUPDP,
  RX_PATH_A_STATUSES,
  RX_PATH_B_STATUSES,
  RX_STATUSES,
} from '@clinic-fourteens/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createKycLivenessAdapter } from '../../adapters/kyc-liveness.adapter.js';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { createPrescriptionSignerAdapter } from '../../adapters/prescription-signer.adapter.js';
import { getEnv } from '../../config/env.js';
import { resolveRequestHostKind } from '../../security/host-guard.js';
import { pool } from '../../db/client.js';
import { sweepSinglePrescriptionIfExpired } from '../../jobs/expiry-sweeps.js';
import { encryptAead } from '../../security/crypto.js';
import {
  requireIdempotencyKey,
  storeIdempotencyResponse,
} from '../../security/idempotency.js';
import {
  hashClientIp,
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { getWibClock } from '../public-seo/helpers.js';
import { toDoctorSignatureUrl } from '../doctor-workspace/helpers.js';
import { doctorPrescriptionRoutes } from './doctor-routes.js';
import {
  buildPrescriptionPdfBuffer,
  buildPrescriptionPdfDisposition,
} from './pdf-helper.js';
import {
  buildFaceArtifactAad,
  buildNikBindingAad,
  buildPickupQrMatrix,
  buildPickupQrPayload,
  CLINIC_COUNTER_INFO,
  computeNikBindingHmac,
  EXPIREABLE_RX_STATUSES,
  KYC_ELIGIBLE_RX_STATUSES,
  SLIP_VIEWABLE_RX_STATUSES,
  verifyHmacDigestTimingSafe,
} from './helpers.js';

const uuidSchema = z.string().uuid();

const kycSubmitSchema = z
  .object({
    nik: nikSchema,
    uupdpKtpConsent: z.literal(true, {
      errorMap: () => ({
        message: 'Explicit UU PDP consent for KTP NIK and Face Confirmation is required.',
      }),
    }),
    faceImageDataUrl: z.string().min(10).max(7_500_000),
    cameraCaptured: z.boolean().optional().default(true),
    cameraDenied: z.boolean().optional().default(false),
  })
  .strict();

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

interface PrescriptionRow {
  id: string;
  pickup_ref_id: string;
  consultation_session_id: string;
  doctor_id: string;
  patient_id: string;
  has_obat_keras: boolean;
  clinical_notes: string | null;
  canonical_snapshot: Record<string, unknown>;
  signature_ed25519: string;
  signing_key_id: string;
  status: string;
  issued_at: string | Date;
  expires_at: string | Date;
  kyc_verified_at: string | Date | null;
  redeemed_at: string | Date | null;
  void_reason: string | null;
  doctor_name: string;
  specialty_name: string;
  str_number: string;
  sip_number: string;
  sip_expiry_date: string | Date;
  signature_webp_key?: string | null;
}

interface PrescriptionItemRow {
  id: string;
  prescription_id: string;
  product_id: string;
  slug: string;
  name: string;
  price_idr: string;
  bpom_nie: string;
  class_code: string;
  class_label: string;
  prescribed_qty: number;
  dosage_instructions: string;
  available_stock: string;
}

function serializePrescription(
  row: PrescriptionRow,
  items: PrescriptionItemRow[],
  signatureVerified: boolean,
  now: Date,
) {
  const expiresAtIso = new Date(row.expires_at).toISOString();
  const expired = new Date(row.expires_at).getTime() <= now.getTime();
  const effectiveStatus =
    expired && (EXPIREABLE_RX_STATUSES as readonly string[]).includes(row.status)
      ? 'EXPIRED_7D'
      : row.status;

  const isIssuedAndValid = effectiveStatus === 'ISSUED_SIGNED' && !expired && signatureVerified;
  const kycRequired = row.has_obat_keras && !row.kyc_verified_at;
  const canRetryKyc =
    !expired &&
    signatureVerified &&
    row.has_obat_keras &&
    (KYC_ELIGIBLE_RX_STATUSES as readonly string[]).includes(effectiveStatus);
  const isConsumedOrLocked = [
    'ACTIVE_PICKUP',
    'REDEEMED_OFFLINE',
    'CONSUMED_ONLINE',
    'PENDING_PAYMENT',
    'EXPIRED_7D',
    'VOIDED',
  ].includes(effectiveStatus);

  const snapshotDoctor =
    (row.canonical_snapshot?.doctor as Record<string, unknown> | undefined) ?? undefined;

  return {
    id: row.id,
    pickupRefId: row.pickup_ref_id,
    status: effectiveStatus,
    fulfillmentPath: deriveRxFulfillmentPath(effectiveStatus),
    hasObatKeras: row.has_obat_keras,
    clinicalNotes: row.clinical_notes ?? null,
    issuedAt: new Date(row.issued_at).toISOString(),
    issuedAtWib: getWibClock(new Date(row.issued_at)).timestampLabel,
    expiresAt: expiresAtIso,
    expiresAtWib: getWibClock(new Date(row.expires_at)).timestampLabel,
    signingKeyId: row.signing_key_id,
    signatureVerified,
    kycVerified: Boolean(row.kyc_verified_at),
    kycVerifiedAt: row.kyc_verified_at ? new Date(row.kyc_verified_at).toISOString() : null,
    kycRequired,
    canCompleteKyc: canRetryKyc,
    redeemedAt: row.redeemed_at ? new Date(row.redeemed_at).toISOString() : null,
    voidReason: row.void_reason ?? null,
    canOrderOnline: isIssuedAndValid && !kycRequired,
    canActivatePickup: isIssuedAndValid && !isConsumedOrLocked,
    doctor: {
      id: row.doctor_id,
      fullName:
        typeof snapshotDoctor?.fullName === 'string' ? snapshotDoctor.fullName : row.doctor_name,
      specialty:
        typeof snapshotDoctor?.specialty === 'string'
          ? snapshotDoctor.specialty
          : row.specialty_name,
      strNumber:
        typeof snapshotDoctor?.strNumber === 'string' ? snapshotDoctor.strNumber : row.str_number,
      strValidityLabel: 'Valid Seumur Hidup',
      sipNumber:
        typeof snapshotDoctor?.sipNumber === 'string' ? snapshotDoctor.sipNumber : row.sip_number,
      sipExpiryDate:
        typeof row.sip_expiry_date === 'string'
          ? row.sip_expiry_date.slice(0, 10)
          : new Date(row.sip_expiry_date).toISOString().slice(0, 10),
      signatureUrl: toDoctorSignatureUrl(row.signature_webp_key),
    },
    items: items.map((item) => ({
      id: item.id,
      productId: item.product_id,
      slug: item.slug,
      name: item.name,
      priceIdr: item.price_idr,
      bpomNie: item.bpom_nie.trim(),
      classification: { code: item.class_code, label: item.class_label },
      prescribedQty: item.prescribed_qty,
      dosageInstructions: item.dosage_instructions,
      availableStock: Number(item.available_stock ?? 0),
    })),
  };
}

function buildSlipPayloadResponse(
  row: PrescriptionRow,
  items: PrescriptionItemRow[],
  signatureVerified: boolean,
  now: Date,
) {
  const env = getEnv();
  const base = serializePrescription(row, items, signatureVerified, now);
  const qrPayload = buildPickupQrPayload(row.id, row.pickup_ref_id, env.HMAC_PEPPER_KEY);
  return {
    ...base,
    qrPayload,
    qrMatrix: buildPickupQrMatrix(qrPayload),
    clinicInfo: CLINIC_COUNTER_INFO,
  };
}

export async function prescriptionsKycRoutes(app: FastifyInstance) {
  const signer = createPrescriptionSignerAdapter();
  const kycAdapter = createKycLivenessAdapter();
  const mediaStorage = createMediaStorageAdapter();

  await app.register(doctorPrescriptionRoutes);

  app.get('/api/account/prescriptions', async (req, reply) => {
    setNoStoreHeaders(reply);
    if (resolveRequestHostKind(req) !== 'shop') return sendUniformNotFound(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const parsed = accountPrescriptionsQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid prescription filter parameters.',
      });
    }

    const { status: statusList, path: pathList, fromDate, toDate, page, pageSize } = parsed.data;
    const now = new Date();
    const todayWib = getWibClock(now).dateIso;

    // Lazy 7-day expiry sweep for this user's active prescriptions (including ACTIVE_PICKUP stock release)
    const dueRes = await pool.query<{ id: string }>(
      `SELECT id FROM e_prescriptions
       WHERE patient_id = $1
         AND status = ANY($2::rx_status_enum[])
         AND expires_at <= $3::timestamptz
       LIMIT 50`,
      [ctx.userId, [...EXPIREABLE_RX_STATUSES], now.toISOString()],
    );
    for (const due of dueRes.rows) {
      await sweepSinglePrescriptionIfExpired(pool, due.id, now);
    }

    const conditions = ['ep.patient_id = $1'];
    const values: unknown[] = [ctx.userId];

    if (statusList && statusList.length > 0) {
      values.push(statusList);
      conditions.push(`ep.status::text = ANY($${values.length}::text[])`);
    }

    if (pathList && pathList.length > 0) {
      const pathStatuses = new Set<string>();
      for (const p of pathList) {
        if (p === 'PATH_A_ONLINE') {
          for (const s of RX_PATH_A_STATUSES) pathStatuses.add(s);
        } else if (p === 'PATH_B_PICKUP') {
          for (const s of RX_PATH_B_STATUSES) pathStatuses.add(s);
        } else if (p === 'UNASSIGNED') {
          for (const s of RX_STATUSES) {
            if (
              !(RX_PATH_A_STATUSES as readonly string[]).includes(s) &&
              !(RX_PATH_B_STATUSES as readonly string[]).includes(s)
            ) {
              pathStatuses.add(s);
            }
          }
        }
      }
      values.push(Array.from(pathStatuses));
      conditions.push(`ep.status::text = ANY($${values.length}::text[])`);
    }

    if (fromDate) {
      values.push(fromDate);
      conditions.push(`ep.issued_at >= ($${values.length}::date::timestamp AT TIME ZONE 'Asia/Jakarta')`);
    }

    if (toDate) {
      values.push(toDate);
      conditions.push(
        `ep.issued_at < (($${values.length}::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Jakarta')`,
      );
    }

    const whereSql = conditions.join(' AND ');
    const offset = (page - 1) * pageSize;

    const [countRes, rowsRes] = await Promise.all([
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM e_prescriptions ep WHERE ${whereSql}`,
        values,
      ),
      pool.query<PrescriptionRow>(
        `SELECT
           ep.id, ep.pickup_ref_id, ep.consultation_session_id, ep.doctor_id, ep.patient_id,
           ep.has_obat_keras, ep.clinical_notes, ep.canonical_snapshot, ep.signature_ed25519,
           ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at,
           ep.redeemed_at, ep.void_reason,
           u.full_name AS doctor_name, ds.name AS specialty_name,
           dp.str_number, dp.sip_number, dp.sip_expiry_date, dp.signature_webp_key
         FROM e_prescriptions ep
         JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         WHERE ${whereSql}
         ORDER BY ep.issued_at DESC, ep.id DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, pageSize, offset],
      ),
    ]);

    const rxIds = rowsRes.rows.map((r) => r.id);
    const itemsByRx = new Map<string, PrescriptionItemRow[]>();
    if (rxIds.length > 0) {
      const itemsRes = await pool.query<PrescriptionItemRow>(
        `SELECT
           epi.id, epi.prescription_id, epi.product_id, epi.prescribed_qty, epi.dosage_instructions,
           p.slug, p.name, p.price_idr::text, p.bpom_nie,
           dc.code AS class_code, dc.display_name AS class_label,
           COALESCE(fefo.available_stock, 0)::text AS available_stock
         FROM e_prescription_items epi
         JOIN products p ON p.id = epi.product_id
         JOIN drug_classifications dc ON dc.id = p.classification_id
         LEFT JOIN LATERAL (
           SELECT SUM(b.quantity - b.reserved_quantity) AS available_stock
           FROM product_batches b
           WHERE b.product_id = p.id
             AND b.expiry_date > $2::date
             AND (b.quantity - b.reserved_quantity) > 0
         ) fefo ON true
         WHERE epi.prescription_id = ANY($1::uuid[])
         ORDER BY epi.id ASC`,
        [rxIds, todayWib],
      );
      for (const item of itemsRes.rows) {
        const list = itemsByRx.get(item.prescription_id) ?? [];
        list.push(item);
        itemsByRx.set(item.prescription_id, list);
      }
    }

    const total = countRes.rows[0]?.cnt ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    return reply.code(200).send({
      page,
      pageSize,
      total,
      totalPages,
      pagination: { page, pageSize, total, totalPages },
      items: rowsRes.rows.map((row) =>
        serializePrescription(
          row,
          itemsByRx.get(row.id) ?? [],
          signer.verify(row.canonical_snapshot, row.signature_ed25519),
          now,
        ),
      ),
    });
  });

  app.get('/api/account/prescriptions/:id', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const now = new Date();
    const todayWib = getWibClock(now).dateIso;

    await sweepSinglePrescriptionIfExpired(pool, parsedId.data, now);

    const rowRes = await pool.query<PrescriptionRow>(
      `SELECT
         ep.id, ep.pickup_ref_id, ep.consultation_session_id, ep.doctor_id, ep.patient_id,
         ep.has_obat_keras, ep.clinical_notes, ep.canonical_snapshot, ep.signature_ed25519,
         ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at,
         ep.redeemed_at, ep.void_reason,
         u.full_name AS doctor_name, ds.name AS specialty_name,
         dp.str_number, dp.sip_number, dp.sip_expiry_date, dp.signature_webp_key
       FROM e_prescriptions ep
       JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
       JOIN users u ON u.id = dp.user_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       WHERE ep.id = $1 AND ep.patient_id = $2
       LIMIT 1`,
      [parsedId.data, ctx.userId],
    );
    const row = rowRes.rows[0];
    if (!row) return sendUniformNotFound(reply);

    const itemsRes = await pool.query<PrescriptionItemRow>(
      `SELECT
         epi.id, epi.prescription_id, epi.product_id, epi.prescribed_qty, epi.dosage_instructions,
         p.slug, p.name, p.price_idr::text, p.bpom_nie,
         dc.code AS class_code, dc.display_name AS class_label,
         COALESCE(fefo.available_stock, 0)::text AS available_stock
       FROM e_prescription_items epi
       JOIN products p ON p.id = epi.product_id
       JOIN drug_classifications dc ON dc.id = p.classification_id
       LEFT JOIN LATERAL (
         SELECT SUM(b.quantity - b.reserved_quantity) AS available_stock
         FROM product_batches b
         WHERE b.product_id = p.id
           AND b.expiry_date > $2::date
           AND (b.quantity - b.reserved_quantity) > 0
       ) fefo ON true
       WHERE epi.prescription_id = $1
       ORDER BY epi.id ASC`,
      [row.id, todayWib],
    );

    const verified = signer.verify(row.canonical_snapshot, row.signature_ed25519);
    return reply.code(200).send(serializePrescription(row, itemsRes.rows, verified, now));
  });

  /**
   * Server-side signed E-Prescription PDF (inline view or ?download=1 attachment).
   * Strictly shop.* host-gated for patient owner only; never accessible to admins.
   */
  app.get('/api/account/prescriptions/:id/pdf', async (req, reply) => {
    if (resolveRequestHostKind(req) !== 'shop') return sendUniformNotFound(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;
    if (ctx.role !== 'CUSTOMER') return sendUniformNotFound(reply);

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const now = new Date();
    await sweepSinglePrescriptionIfExpired(pool, parsedId.data, now);

    const rowRes = await pool.query<PrescriptionRow & { patient_name: string }>(
      `SELECT
         ep.id, ep.pickup_ref_id, ep.consultation_session_id, ep.doctor_id, ep.patient_id,
         ep.has_obat_keras, ep.clinical_notes, ep.canonical_snapshot, ep.signature_ed25519,
         ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at,
         ep.redeemed_at, ep.void_reason,
         pu.full_name AS patient_name,
         u.full_name AS doctor_name, ds.name AS specialty_name,
         dp.str_number, dp.sip_number, dp.sip_expiry_date, dp.signature_webp_key
       FROM e_prescriptions ep
       JOIN users pu ON pu.id = ep.patient_id
       JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
       JOIN users u ON u.id = dp.user_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       WHERE ep.id = $1 AND ep.patient_id = $2
       LIMIT 1`,
      [parsedId.data, ctx.userId],
    );
    const row = rowRes.rows[0];
    if (!row) return sendUniformNotFound(reply);

    const itemsRes = await pool.query<{
      name: string;
      bpom_nie: string;
      class_label: string;
      prescribed_qty: number;
      dosage_instructions: string;
    }>(
      `SELECT p.name, p.bpom_nie, dc.display_name AS class_label,
              epi.prescribed_qty, epi.dosage_instructions
       FROM e_prescription_items epi
       JOIN products p ON p.id = epi.product_id
       JOIN drug_classifications dc ON dc.id = p.classification_id
       WHERE epi.prescription_id = $1
       ORDER BY epi.id ASC`,
      [row.id],
    );

    const expired = new Date(row.expires_at).getTime() <= now.getTime();
    const effectiveStatus =
      expired && (EXPIREABLE_RX_STATUSES as readonly string[]).includes(row.status)
        ? 'EXPIRED_7D'
        : row.status;
    const snapshotDoctor =
      (row.canonical_snapshot?.doctor as Record<string, unknown> | undefined) ?? undefined;
    const signatureVerified = signer.verify(row.canonical_snapshot, row.signature_ed25519);

    const pdfBuffer = await buildPrescriptionPdfBuffer({
      pickupRefId: row.pickup_ref_id,
      status: effectiveStatus,
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      signingKeyId: row.signing_key_id,
      signatureEd25519: row.signature_ed25519,
      signatureVerified,
      kycVerifiedAt: row.kyc_verified_at,
      clinicalNotes: row.clinical_notes,
      patientName: row.patient_name,
      doctor: {
        fullName:
          typeof snapshotDoctor?.fullName === 'string' ? snapshotDoctor.fullName : row.doctor_name,
        specialty:
          typeof snapshotDoctor?.specialty === 'string'
            ? snapshotDoctor.specialty
            : row.specialty_name,
        strNumber:
          typeof snapshotDoctor?.strNumber === 'string' ? snapshotDoctor.strNumber : row.str_number,
        sipNumber:
          typeof snapshotDoctor?.sipNumber === 'string' ? snapshotDoctor.sipNumber : row.sip_number,
        sipExpiryDate:
          typeof row.sip_expiry_date === 'string'
            ? row.sip_expiry_date.slice(0, 10)
            : new Date(row.sip_expiry_date).toISOString().slice(0, 10),
        signatureWebpKey: row.signature_webp_key ?? null,
      },
      items: itemsRes.rows.map((item) => ({
        name: item.name,
        bpomNie: item.bpom_nie.trim(),
        classLabel: item.class_label,
        prescribedQty: item.prescribed_qty,
        dosageInstructions: item.dosage_instructions,
      })),
      storage: mediaStorage,
    });

    const query = req.query as { download?: string };
    const isDownload = query.download === '1' || query.download === 'true';

    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', buildPrescriptionPdfDisposition(row.pickup_ref_id, isDownload));
    reply.header('Cache-Control', 'no-store, private');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'");
    reply.header('Referrer-Policy', 'no-referrer');
    return reply.code(200).send(pdfBuffer);
  });

  /**
   * Account-bound 16-digit KTP NIK re-entry & Face Confirmation (FR-35).
   * Lock order: SELECT users FOR UPDATE first, then e_prescriptions FOR UPDATE (Database.md §3).
   */
  app.post(
    '/api/prescriptions/:id/kyc',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const parsedBody = kycSubmitSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message:
            parsedBody.error.issues[0]?.message ??
            'Provide a valid 16-digit KTP NIK, UU PDP consent, and camera Face Confirmation.',
        });
      }

      const env = getEnv();
      const now = new Date();
      const ipHash = hashClientIp(req.ip);
      const nikHmac = computeNikBindingHmac(parsedBody.data.nik, env.HMAC_PEPPER_KEY);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Deadlock-safe lock order: users FIRST, then e_prescriptions
        await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [ctx.userId]);

        const rxRes = await client.query<{
          id: string;
          patient_id: string;
          status: string;
          expires_at: string | Date;
        }>(
          `SELECT id, patient_id, status, expires_at
           FROM e_prescriptions
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );
        const rx = rxRes.rows[0];
        if (!rx || rx.patient_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        const expired = await sweepSinglePrescriptionIfExpired(client, rx.id, now);
        if (expired) {
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'This E-Prescription has expired after its 7-day validity window.',
          });
        }

        if (!(KYC_ELIGIBLE_RX_STATUSES as readonly string[]).includes(rx.status)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Identity verification is not available for prescription status ${rx.status}.`,
          });
        }

        // Log immutable UU PDP specific personal data consent ledger row
        await client.query(
          `INSERT INTO user_consents (user_id, consent_type, policy_version, accepted_at, ip_hash)
           VALUES ($1, 'UUPDP_KTP_BIOMETRIC', $2, $3::timestamptz, $4)`,
          [ctx.userId, POLICY_VERSION_UUPDP, now.toISOString(), ipHash],
        );

        const liveness = await kycAdapter.verify({
          nik: parsedBody.data.nik,
          faceImage: parsedBody.data.faceImageDataUrl,
          cameraCaptured: parsedBody.data.cameraCaptured,
          cameraDenied: parsedBody.data.cameraDenied,
        });

        if (!liveness.passed || !liveness.normalizedFaceWebp) {
          await client.query(
            `INSERT INTO kyc_verification_attempts (user_id, prescription_id, outcome, failure_reason, attempted_at)
             VALUES ($1, $2, 'LIVENESS_FAILED', $3, $4::timestamptz)`,
            [ctx.userId, rx.id, liveness.reasonCode ?? 'LIVENESS_FAILED', now.toISOString()],
          );
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'KYC_LIVENESS_FAILED',
            message:
              'Face Confirmation could not be completed. Verify camera permissions and capture a clear photo.',
          });
        }

        const faceRetentionUntil = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
        const faceEnvelope = encryptAead(
          liveness.normalizedFaceWebp.toString('base64'),
          env.AEAD_MASTER_KEY_V1,
          buildFaceArtifactAad(ctx.userId),
          'v1',
        );

        const existingBindingRes = await client.query<{ user_id: string; nik_hmac: string }>(
          `SELECT user_id, nik_hmac FROM user_identity_bindings WHERE user_id = $1 LIMIT 1`,
          [ctx.userId],
        );
        const existingBinding = existingBindingRes.rows[0];

        if (!existingBinding) {
          // Ensure NIK is not already bound to another Clinic Fourteens account
          const conflictRes = await client.query<{ user_id: string }>(
            `SELECT user_id FROM user_identity_bindings WHERE nik_hmac = $1 LIMIT 1`,
            [nikHmac],
          );
          if (conflictRes.rows.length > 0) {
            await client.query(
              `INSERT INTO kyc_verification_attempts (user_id, prescription_id, outcome, failure_reason, attempted_at)
               VALUES ($1, $2, 'NIK_MISMATCH', 'identity_conflict', $3::timestamptz)`,
              [ctx.userId, rx.id, now.toISOString()],
            );
            await client.query('COMMIT');
            return reply.code(409).send({
              error: 'KYC_CONFLICT',
              message:
                'Identity verification could not be completed with the submitted details. Contact support if you need assistance.',
            });
          }

          const nikEnvelope = encryptAead(
            parsedBody.data.nik,
            env.AEAD_MASTER_KEY_V1,
            buildNikBindingAad(ctx.userId),
            'v1',
          );

          await client.query(
            `INSERT INTO user_identity_bindings (
               user_id, nik_hmac, nik_ciphertext, face_payload_ciphertext, key_version, bound_at, face_retention_until
             ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`,
            [
              ctx.userId,
              nikHmac,
              nikEnvelope.ciphertext,
              faceEnvelope.ciphertext,
              nikEnvelope.keyVersion,
              now.toISOString(),
              faceRetentionUntil.toISOString(),
            ],
          );
        } else {
          // Repeat Obat Keras fulfillment: strict constant-time match against account-bound HMAC
          const matched = verifyHmacDigestTimingSafe(nikHmac, existingBinding.nik_hmac);
          if (!matched) {
            await client.query(
              `INSERT INTO kyc_verification_attempts (user_id, prescription_id, outcome, failure_reason, attempted_at)
               VALUES ($1, $2, 'NIK_MISMATCH', 'nik_mismatch', $3::timestamptz)`,
              [ctx.userId, rx.id, now.toISOString()],
            );
            await client.query(
              `UPDATE e_prescriptions SET status = 'KYC_BLOCKED', kyc_verified_at = NULL WHERE id = $1`,
              [rx.id],
            );

            const mismatchCountRes = await client.query<{ cnt: string }>(
              `SELECT COUNT(*)::text AS cnt
               FROM kyc_verification_attempts
               WHERE user_id = $1 AND outcome = 'NIK_MISMATCH'`,
              [ctx.userId],
            );
            if (Number(mismatchCountRes.rows[0]?.cnt ?? 0) >= 2) {
              const staffRes = await client.query<{ id: string }>(
                `SELECT id FROM users WHERE role IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
              );
              for (const staff of staffRes.rows) {
                await client.query(
                  `INSERT INTO notifications (user_id, category, title, body, target_url)
                   VALUES ($1, 'System', 'Repeated KTP Verification Mismatch', $2, NULL)`,
                  [
                    staff.id,
                    'Multiple KTP NIK verification mismatches were detected on an Obat Keras E-Prescription fulfillment attempt.',
                  ],
                );
              }
            }

            await client.query('COMMIT');
            return reply.code(403).send({
              error: 'KYC_MISMATCH',
              message:
                'The submitted identity details do not match this account. Please re-check your entry and try again.',
            });
          }

          // Refresh encrypted face confirmation artifact while keeping nik_hmac permanently bound
          await client.query(
            `UPDATE user_identity_bindings
             SET face_payload_ciphertext = $2,
                 key_version = $3,
                 face_retention_until = $4::timestamptz
             WHERE user_id = $1`,
            [
              ctx.userId,
              faceEnvelope.ciphertext,
              faceEnvelope.keyVersion,
              faceRetentionUntil.toISOString(),
            ],
          );
        }

        await client.query(
          `INSERT INTO kyc_verification_attempts (user_id, prescription_id, outcome, failure_reason, attempted_at)
           VALUES ($1, $2, 'PASSED', NULL, $3::timestamptz)`,
          [ctx.userId, rx.id, now.toISOString()],
        );
        await client.query(
          `UPDATE e_prescriptions
           SET status = 'ISSUED_SIGNED',
               kyc_verified_at = $2::timestamptz
           WHERE id = $1`,
          [rx.id, now.toISOString()],
        );

        await client.query('COMMIT');
        return reply.code(200).send({
          verified: true,
          prescriptionId: rx.id,
          status: 'ISSUED_SIGNED',
          kycVerifiedAt: now.toISOString(),
          firstTimeBinding: !existingBinding,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );

  /**
   * Path B: Offline Clinic Pickup Slip activation & deterministic FEFO stock reservation (FR-37).
   * Permanently disables Path A Online Cart. Zero NIK or patient name inside QR payload.
   */
  app.post(
    '/api/prescriptions/:id/activate-pickup',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const idemp = await requireIdempotencyKey(req, reply, ctx.userId);
      if (!idemp) return;

      const env = getEnv();
      const now = new Date();
      const todayWib = getWibClock(now).dateIso;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const rxRes = await client.query<{
          id: string;
          pickup_ref_id: string;
          consultation_session_id: string;
          doctor_id: string;
          patient_id: string;
          has_obat_keras: boolean;
          clinical_notes: string | null;
          canonical_snapshot: Record<string, unknown>;
          signature_ed25519: string;
          signing_key_id: string;
          status: string;
          issued_at: string | Date;
          expires_at: string | Date;
          kyc_verified_at: string | Date | null;
          redeemed_at: string | Date | null;
          void_reason: string | null;
        }>(
          `SELECT id, pickup_ref_id, consultation_session_id, doctor_id, patient_id,
                  has_obat_keras, clinical_notes, canonical_snapshot, signature_ed25519,
                  signing_key_id, status, issued_at, expires_at, kyc_verified_at,
                  redeemed_at, void_reason
           FROM e_prescriptions
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );

        const rx = rxRes.rows[0];
        if (!rx || rx.patient_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }
        if (rx.doctor_id === ctx.userId) {
          await client.query('ROLLBACK');
          return reply.code(403).send({
            error: 'DOCTOR_CANNOT_INTERACT_WITH_DOCTOR',
            message: 'Doctors cannot redeem self-issued E-Prescriptions.',
          });
        }

        const expired = await sweepSinglePrescriptionIfExpired(client, rx.id, now);
        if (expired) {
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'This E-Prescription has expired after its 7-day validity window.',
          });
        }

        if (rx.status !== 'ISSUED_SIGNED') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `This E-Prescription cannot activate offline pickup (current status: ${rx.status}).`,
          });
        }

        const sigOk = signer.verify(rx.canonical_snapshot, rx.signature_ed25519);
        if (!sigOk) {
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
              'Fresh 16-digit KTP NIK re-entry and Face Confirmation are required before activating an offline pickup slip.',
          });
        }

        const rxItemsRes = await client.query<{
          id: string;
          product_id: string;
          prescribed_qty: number;
          name: string;
          product_status: string;
        }>(
          `SELECT epi.id, epi.product_id, epi.prescribed_qty, p.name, p.status AS product_status
           FROM e_prescription_items epi
           JOIN products p ON p.id = epi.product_id
           WHERE epi.prescription_id = $1
           ORDER BY epi.product_id ASC`,
          [rx.id],
        );

        if (rxItemsRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'This E-Prescription contains no dispensable items.',
          });
        }

        for (const item of rxItemsRes.rows) {
          if (item.product_status !== 'PUBLISHED') {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: `${item.name} is currently unavailable.`,
            });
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
            [item.product_id, todayWib],
          );

          let remaining = item.prescribed_qty;
          const allocations: Array<{ batchId: string; quantity: number }> = [];
          for (const batch of batchesRes.rows) {
            if (remaining <= 0) break;
            const free = batch.quantity - batch.reserved_quantity;
            if (free <= 0) continue;
            const take = Math.min(free, remaining);
            allocations.push({ batchId: batch.id, quantity: take });
            remaining -= take;
          }

          if (remaining > 0) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'OUT_OF_STOCK',
              message: `Insufficient unexpired stock to reserve ${item.name} at the clinic counter.`,
            });
          }

          for (const alloc of allocations) {
            await client.query(
              `UPDATE product_batches
               SET reserved_quantity = reserved_quantity + $2,
                   updated_at = now()
               WHERE id = $1`,
              [alloc.batchId, alloc.quantity],
            );
          }

          await client.query(
            `UPDATE e_prescription_items
             SET reserved_batch_id = $2,
                 reserved_allocations = $3::jsonb
             WHERE id = $1`,
            [item.id, allocations[0]!.batchId, JSON.stringify(allocations)],
          );
        }

        // Remove any lingering unconsumed Path A cart lines for this prescription
        await client.query(`DELETE FROM cart_items WHERE prescription_id = $1`, [rx.id]);

        await client.query(
          `UPDATE e_prescriptions SET status = 'ACTIVE_PICKUP' WHERE id = $1`,
          [rx.id],
        );

        await client.query(
          `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, 'E_PRESCRIPTION_PICKUP_ACTIVATED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            rx.id,
            JSON.stringify({ status: 'ISSUED_SIGNED' }),
            JSON.stringify({ status: 'ACTIVE_PICKUP' }),
            JSON.stringify({ pickupRefId: rx.pickup_ref_id, has_e_prescription: true }),
          ],
        );

        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Orders', 'Offline Pickup Slip ready', $2, $3)`,
          [
            ctx.userId,
            `Pickup slip ${rx.pickup_ref_id} is active. Present the QR code at Clinic Fourteens counter before expiry.`,
            `/account/prescriptions/${rx.id}/slip`,
          ],
        );

        const fullDocRes = await client.query<{
          doctor_name: string;
          specialty_name: string;
          str_number: string;
          sip_number: string;
          sip_expiry_date: string | Date;
          signature_webp_key: string | null;
        }>(
          `SELECT u.full_name AS doctor_name, ds.name AS specialty_name,
                  dp.str_number, dp.sip_number, dp.sip_expiry_date, dp.signature_webp_key
           FROM doctor_profiles dp
           JOIN users u ON u.id = dp.user_id
           JOIN doctor_specializations ds ON ds.id = dp.specialization_id
           WHERE dp.user_id = $1
           LIMIT 1`,
          [rx.doctor_id],
        );
        const docInfo = fullDocRes.rows[0]!;

        const itemDetailsRes = await client.query<PrescriptionItemRow>(
          `SELECT
             epi.id, epi.prescription_id, epi.product_id, epi.prescribed_qty, epi.dosage_instructions,
             p.slug, p.name, p.price_idr::text, p.bpom_nie,
             dc.code AS class_code, dc.display_name AS class_label,
             '0' AS available_stock
           FROM e_prescription_items epi
           JOIN products p ON p.id = epi.product_id
           JOIN drug_classifications dc ON dc.id = p.classification_id
           WHERE epi.prescription_id = $1
           ORDER BY epi.id ASC`,
          [rx.id],
        );

        await client.query('COMMIT');

        const fullRow: PrescriptionRow = {
          ...rx,
          status: 'ACTIVE_PICKUP',
          doctor_name: docInfo.doctor_name,
          specialty_name: docInfo.specialty_name,
          str_number: docInfo.str_number,
          sip_number: docInfo.sip_number,
          sip_expiry_date: docInfo.sip_expiry_date,
          signature_webp_key: docInfo.signature_webp_key,
        };

        const qrPayload = buildPickupQrPayload(rx.id, rx.pickup_ref_id, env.HMAC_PEPPER_KEY);
        const responseBody = {
          ...serializePrescription(fullRow, itemDetailsRes.rows, true, now),
          qrPayload,
          qrMatrix: buildPickupQrMatrix(qrPayload),
          clinicInfo: CLINIC_COUNTER_INFO,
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

  /**
   * Owner-only Path B Offline Pickup Slip view (Cache-Control: no-store, private).
   */
  app.get('/api/account/prescriptions/:id/slip', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const now = new Date();
    const todayWib = getWibClock(now).dateIso;

    await sweepSinglePrescriptionIfExpired(pool, parsedId.data, now);

    const rowRes = await pool.query<PrescriptionRow>(
      `SELECT
         ep.id, ep.pickup_ref_id, ep.consultation_session_id, ep.doctor_id, ep.patient_id,
         ep.has_obat_keras, ep.clinical_notes, ep.canonical_snapshot, ep.signature_ed25519,
         ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at,
         ep.redeemed_at, ep.void_reason,
         u.full_name AS doctor_name, ds.name AS specialty_name,
         dp.str_number, dp.sip_number, dp.sip_expiry_date, dp.signature_webp_key
       FROM e_prescriptions ep
       JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
       JOIN users u ON u.id = dp.user_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       WHERE ep.id = $1 AND ep.patient_id = $2
       LIMIT 1`,
      [parsedId.data, ctx.userId],
    );
    const row = rowRes.rows[0];
    if (!row) return sendUniformNotFound(reply);

    if (!(SLIP_VIEWABLE_RX_STATUSES as readonly string[]).includes(row.status)) {
      return reply.code(409).send({
        error: 'CONFLICT',
        message: 'Pickup slip has not been activated for this E-Prescription yet.',
      });
    }

    const itemsRes = await pool.query<PrescriptionItemRow>(
      `SELECT
         epi.id, epi.prescription_id, epi.product_id, epi.prescribed_qty, epi.dosage_instructions,
         p.slug, p.name, p.price_idr::text, p.bpom_nie,
         dc.code AS class_code, dc.display_name AS class_label,
         COALESCE(fefo.available_stock, 0)::text AS available_stock
       FROM e_prescription_items epi
       JOIN products p ON p.id = epi.product_id
       JOIN drug_classifications dc ON dc.id = p.classification_id
       LEFT JOIN LATERAL (
         SELECT SUM(b.quantity - b.reserved_quantity) AS available_stock
         FROM product_batches b
         WHERE b.product_id = p.id
           AND b.expiry_date > $2::date
           AND (b.quantity - b.reserved_quantity) > 0
       ) fefo ON true
       WHERE epi.prescription_id = $1
       ORDER BY epi.id ASC`,
      [row.id, todayWib],
    );

    const verified = signer.verify(row.canonical_snapshot, row.signature_ed25519);
    return reply.code(200).send(buildSlipPayloadResponse(row, itemsRes.rows, verified, now));
  });

  /**
   * Path A: Unlock doctor-signed E-Prescription items into online cart (FR-20).
   */
  app.post(
    '/api/prescriptions/:id/add-to-cart',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const now = new Date();
      const todayWib = getWibClock(now).dateIso;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const rxRes = await client.query<{
          id: string;
          doctor_id: string;
          patient_id: string;
          has_obat_keras: boolean;
          canonical_snapshot: Record<string, unknown>;
          signature_ed25519: string;
          status: string;
          expires_at: string | Date;
          kyc_verified_at: string | Date | null;
        }>(
          `SELECT id, doctor_id, patient_id, has_obat_keras, canonical_snapshot, signature_ed25519,
                  status, expires_at, kyc_verified_at
           FROM e_prescriptions
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );

        const rx = rxRes.rows[0];
        if (!rx || rx.patient_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }
        if (rx.doctor_id === ctx.userId) {
          await client.query('ROLLBACK');
          return reply.code(403).send({
            error: 'DOCTOR_CANNOT_INTERACT_WITH_DOCTOR',
            message: 'Doctors cannot redeem self-issued E-Prescriptions.',
          });
        }

        const expired = await sweepSinglePrescriptionIfExpired(client, rx.id, now);
        if (expired) {
          await client.query('COMMIT');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'This E-Prescription has expired after its 7-day validity window.',
          });
        }

        if (rx.status !== 'ISSUED_SIGNED') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `This E-Prescription cannot be ordered online (current status: ${rx.status}).`,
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
              'Fresh 16-digit KTP NIK re-entry and Face Confirmation are required before adding Obat Keras to your online cart.',
          });
        }

        const rxItemsRes = await client.query<{
          product_id: string;
          prescribed_qty: number;
          name: string;
          status: string;
          class_code: string;
        }>(
          `SELECT epi.product_id, epi.prescribed_qty, p.name, p.status, dc.code AS class_code
           FROM e_prescription_items epi
           JOIN products p ON p.id = epi.product_id
           JOIN drug_classifications dc ON dc.id = p.classification_id
           WHERE epi.prescription_id = $1
           ORDER BY epi.product_id ASC`,
          [rx.id],
        );
        if (rxItemsRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'This E-Prescription contains no dispensable items.',
          });
        }

        if (rxItemsRes.rows.some((item) => item.class_code === 'OBAT_BEBAS_TERBATAS')) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS',
            code: 'E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS',
            message:
              'E-Prescriptions cannot be redeemed for Obat Bebas Terbatas medicines. Weekly buying quota applies directly without E-Rx.',
          });
        }

        for (const item of rxItemsRes.rows) {
          if (item.status !== 'PUBLISHED') {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'CONFLICT',
              message: `${item.name} is currently unavailable.`,
            });
          }
          const stockRes = await client.query<{ available: string }>(
            `SELECT COALESCE(SUM(quantity - reserved_quantity), 0)::text AS available
             FROM product_batches
             WHERE product_id = $1
               AND expiry_date > $2::date
               AND (quantity - reserved_quantity) > 0`,
            [item.product_id, todayWib],
          );
          const available = Number(stockRes.rows[0]?.available ?? 0);
          if (available < item.prescribed_qty) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'OUT_OF_STOCK',
              message: `Insufficient unexpired stock for ${item.name} (${available} available, ${item.prescribed_qty} prescribed).`,
            });
          }
        }

        const cartRes = await client.query<{ id: string }>(
          `INSERT INTO carts (user_id) VALUES ($1)
           ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
           RETURNING id`,
          [ctx.userId],
        );
        const cartId = cartRes.rows[0]!.id;

        await client.query(`DELETE FROM cart_items WHERE cart_id = $1 AND prescription_id = $2`, [
          cartId,
          rx.id,
        ]);

        for (const item of rxItemsRes.rows) {
          await client.query(
            `INSERT INTO cart_items (cart_id, product_id, quantity, prescription_id, is_rx_locked)
             VALUES ($1, $2, $3, $4, true)`,
            [cartId, item.product_id, item.prescribed_qty, rx.id],
          );
        }

        const totalRes = await client.query<{ total: string }>(
          `SELECT COALESCE(SUM(quantity), 0)::text AS total FROM cart_items WHERE cart_id = $1`,
          [cartId],
        );

        await client.query('COMMIT');
        return reply.code(200).send({
          added: true,
          prescriptionId: rx.id,
          totalQuantity: Number(totalRes.rows[0]?.total ?? 0),
          itemCount: rxItemsRes.rows.length,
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
