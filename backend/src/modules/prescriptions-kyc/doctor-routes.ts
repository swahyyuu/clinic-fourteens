import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { createPrescriptionSignerAdapter } from '../../adapters/prescription-signer.adapter.js';
import { pool } from '../../db/client.js';
import { resolveRequestHostKind } from '../../security/host-guard.js';
import {
  releasePrescriptionReservationsInTx,
  sweepSinglePrescriptionIfExpired,
} from '../../jobs/expiry-sweeps.js';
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
import { getWibClock } from '../public-seo/helpers.js';
import { toDoctorSignatureUrl } from '../doctor-workspace/helpers.js';
import {
  ELIGIBLE_CONSULTATION_STATUSES,
  EXPIREABLE_RX_STATUSES,
  generateOpaquePickupRefId,
  RX_VALIDITY_DAYS,
  VOIDABLE_RX_STATUSES,
} from './helpers.js';
import {
  buildPrescriptionPdfBuffer,
  buildPrescriptionPdfDisposition,
} from './pdf-helper.js';

const uuidSchema = z.string().uuid();

const issueRxSchema = z
  .object({
    consultationSessionId: z.string().uuid(),
    items: z
      .array(
        z
          .object({
            productId: z.string().uuid(),
            prescribedQty: z.number().int().min(1).max(100),
            dosageInstructions: z.string().trim().min(5).max(300),
          })
          .strict(),
      )
      .min(1)
      .max(10),
    clinicalNotes: z.string().trim().max(500).optional(),
  })
  .strict();

const voidRxSchema = z
  .object({
    voidReason: z.string().trim().min(10).max(300),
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

async function requireDoctor(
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

async function requireDoctorOrManagerOrDev(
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
  if (!['DOCTOR', 'ADMIN_MANAGER', 'DEVELOPER'].includes(ctx.role)) {
    setNoStoreHeaders(reply);
    void reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'You do not have permission to perform this action.',
    });
    return null;
  }
  return ctx;
}

interface DoctorRxRow {
  id: string;
  pickup_ref_id: string;
  consultation_session_id: string;
  doctor_id: string;
  patient_id: string;
  patient_name: string;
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
}

interface DoctorRxItemRow {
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

export async function doctorPrescriptionRoutes(app: FastifyInstance) {
  const signer = createPrescriptionSignerAdapter();
  const mediaStorage = createMediaStorageAdapter();

  /**
   * Lists the authenticated doctor's own consultations eligible for outside-chat
   * E-Prescription issuance (FR-36). Strictly scoped to ctx.userId.
   */
  app.get('/api/doctor/prescriptions/eligible-consultations', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const docRes = await pool.query<{
      full_name: string;
      specialty_name: string;
      str_number: string;
      sip_number: string;
      sip_expiry_date: string | Date;
      signature_webp_key: string | null;
    }>(
      `SELECT u.full_name, ds.name AS specialty_name, dp.str_number, dp.sip_number,
              dp.sip_expiry_date, dp.signature_webp_key
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       WHERE dp.user_id = $1
       LIMIT 1`,
      [ctx.userId],
    );
    const doc = docRes.rows[0];
    if (!doc) return sendUniformNotFound(reply);

    const consultRes = await pool.query<{
      id: string;
      patient_name: string;
      consultation_type: string;
      status: string;
      trigger_product_id: string | null;
      trigger_product_name: string | null;
      has_e_prescription: boolean;
      created_at: string | Date;
    }>(
      `SELECT
         cs.id,
         pu.full_name AS patient_name,
         cs.consultation_type,
         cs.status,
         cs.trigger_product_id,
         p.name AS trigger_product_name,
         cs.has_e_prescription,
         cs.created_at
       FROM consultation_sessions cs
       JOIN users pu ON pu.id = cs.patient_id
       LEFT JOIN products p ON p.id = cs.trigger_product_id
       WHERE cs.doctor_id = $1
         AND cs.status = ANY($2::chat_status_enum[])
       ORDER BY cs.created_at DESC
       LIMIT 100`,
      [ctx.userId, [...ELIGIBLE_CONSULTATION_STATUSES]],
    );

    return reply.code(200).send({
      doctor: {
        fullName: doc.full_name,
        specialty: doc.specialty_name,
        strNumber: doc.str_number,
        strValidityLabel: 'Valid Seumur Hidup',
        sipNumber: doc.sip_number,
        sipExpiryDate:
          typeof doc.sip_expiry_date === 'string'
            ? doc.sip_expiry_date.slice(0, 10)
            : new Date(doc.sip_expiry_date).toISOString().slice(0, 10),
        hasSignatureStamp: Boolean(doc.signature_webp_key),
        signatureUrl: toDoctorSignatureUrl(doc.signature_webp_key),
      },
      items: consultRes.rows.map((r) => ({
        id: r.id,
        sessionRef: `CS-${r.id.slice(0, 8).toUpperCase()}`,
        patientName: r.patient_name,
        consultationType:
          r.consultation_type === 'OBAT_KERAS_DISCOUNTED'
            ? 'OBAT_KERAS_PRODUCT'
            : 'GENERAL_SPECIALIST',
        status: r.status,
        triggerProductId: r.trigger_product_id,
        triggerProductName: r.trigger_product_name,
        hasEPrescription: r.has_e_prescription,
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
      })),
    });
  });

  /**
   * Lists only E-Prescriptions issued by the authenticated doctor (zero raw KTP/face data).
   */
  app.get('/api/doctor/prescriptions', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const now = new Date();
    const todayWib = getWibClock(now).dateIso;

    // Lazy 7-day expiry sweep for this doctor's due prescriptions (including ACTIVE_PICKUP stock release)
    const dueRes = await pool.query<{ id: string }>(
      `SELECT id FROM e_prescriptions
       WHERE doctor_id = $1
         AND status IN ('ISSUED_SIGNED', 'PENDING_KYC', 'KYC_BLOCKED', 'IN_CART_HOLD', 'ACTIVE_PICKUP')
         AND expires_at <= $2::timestamptz
       LIMIT 50`,
      [ctx.userId, now.toISOString()],
    );
    for (const due of dueRes.rows) {
      await sweepSinglePrescriptionIfExpired(pool, due.id, now);
    }

    const rowsRes = await pool.query<DoctorRxRow>(
      `SELECT
         ep.id, ep.pickup_ref_id, ep.consultation_session_id, ep.doctor_id, ep.patient_id,
         pu.full_name AS patient_name,
         ep.has_obat_keras, ep.clinical_notes, ep.canonical_snapshot, ep.signature_ed25519,
         ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at,
         ep.redeemed_at, ep.void_reason
       FROM e_prescriptions ep
       JOIN users pu ON pu.id = ep.patient_id
       WHERE ep.doctor_id = $1
       ORDER BY ep.issued_at DESC
       LIMIT 100`,
      [ctx.userId],
    );

    const rxIds = rowsRes.rows.map((r) => r.id);
    const itemsByRx = new Map<string, DoctorRxItemRow[]>();
    if (rxIds.length > 0) {
      const itemsRes = await pool.query<DoctorRxItemRow>(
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

    return reply.code(200).send({
      items: rowsRes.rows.map((row) => ({
        id: row.id,
        pickupRefId: row.pickup_ref_id,
        consultationSessionId: row.consultation_session_id,
        patientName: row.patient_name,
        status: row.status,
        hasObatKeras: row.has_obat_keras,
        clinicalNotes: row.clinical_notes ?? null,
        issuedAt: new Date(row.issued_at).toISOString(),
        issuedAtWib: getWibClock(new Date(row.issued_at)).timestampLabel,
        expiresAt: new Date(row.expires_at).toISOString(),
        expiresAtWib: getWibClock(new Date(row.expires_at)).timestampLabel,
        signatureVerified: signer.verify(row.canonical_snapshot, row.signature_ed25519),
        signingKeyId: row.signing_key_id,
        kycVerified: Boolean(row.kyc_verified_at),
        redeemedAt: row.redeemed_at ? new Date(row.redeemed_at).toISOString() : null,
        voidReason: row.void_reason ?? null,
        canVoid: (VOIDABLE_RX_STATUSES as readonly string[]).includes(row.status),
        items: (itemsByRx.get(row.id) ?? []).map((item) => ({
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
      })),
    });
  });

  /**
   * Outside-chat Doctor-Signed Ed25519 E-Prescription issuance (FR-36).
   * Requires DOCTOR role, CSRF, Idempotency-Key, owned consultation, and 1..10 published items.
   */
  app.post(
    '/api/doctor/prescriptions',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireDoctor(req, reply);
      if (!ctx) return;

      const parsed = issueRxSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid E-Prescription details.',
        });
      }

      const idemp = await requireIdempotencyKey(req, reply, ctx.userId);
      if (!idemp) return;

      const uniqueProductIds = new Set(parsed.data.items.map((i) => i.productId));
      if (uniqueProductIds.size !== parsed.data.items.length) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Duplicate products are not permitted in a single E-Prescription.',
        });
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + RX_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
      const todayWib = getWibClock(now).dateIso;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Ownership & consultation status guard (uniform 404 on non-owned consultation)
        const consultRes = await client.query<{
          id: string;
          patient_id: string;
          doctor_id: string;
          status: string;
          has_e_prescription: boolean;
        }>(
          `SELECT id, patient_id, doctor_id, status, has_e_prescription
           FROM consultation_sessions
           WHERE id = $1
           FOR UPDATE`,
          [parsed.data.consultationSessionId],
        );
        const consult = consultRes.rows[0];
        if (!consult || consult.doctor_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }
        if (consult.patient_id === ctx.userId) {
          await client.query('ROLLBACK');
          return reply.code(403).send({
            error: 'DOCTOR_CANNOT_INTERACT_WITH_DOCTOR',
            message: 'Doctors cannot issue E-Prescriptions for themselves.',
          });
        }
        if (!(ELIGIBLE_CONSULTATION_STATUSES as readonly string[]).includes(consult.status)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Cannot issue an E-Prescription for consultation in status ${consult.status}.`,
          });
        }

        const docRes = await client.query<{
          full_name: string;
          specialty_name: string;
          str_number: string;
          sip_number: string;
          sip_expiry_date: string | Date;
        }>(
          `SELECT u.full_name, ds.name AS specialty_name, dp.str_number, dp.sip_number, dp.sip_expiry_date
           FROM doctor_profiles dp
           JOIN users u ON u.id = dp.user_id
           JOIN doctor_specializations ds ON ds.id = dp.specialization_id
           WHERE dp.user_id = $1
           LIMIT 1`,
          [ctx.userId],
        );
        const doc = docRes.rows[0];
        if (!doc) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        const productIds = [...uniqueProductIds];
        const productsRes = await client.query<{
          id: string;
          slug: string;
          name: string;
          price_idr: string;
          bpom_nie: string;
          status: string;
          class_code: string;
          class_label: string;
          available_stock: string;
        }>(
          `SELECT
             p.id, p.slug, p.name, p.price_idr::text, p.bpom_nie, p.status,
             dc.code AS class_code, dc.display_name AS class_label,
             COALESCE(fefo.available_stock, 0)::text AS available_stock
           FROM products p
           JOIN drug_classifications dc ON dc.id = p.classification_id
           LEFT JOIN LATERAL (
             SELECT SUM(b.quantity - b.reserved_quantity) AS available_stock
             FROM product_batches b
             WHERE b.product_id = p.id
               AND b.expiry_date > $2::date
               AND (b.quantity - b.reserved_quantity) > 0
           ) fefo ON true
           WHERE p.id = ANY($1::uuid[])`,
          [productIds, todayWib],
        );

        const productById = new Map(productsRes.rows.map((p) => [p.id, p]));
        const lowStockWarnings: Array<{
          productId: string;
          name: string;
          prescribedQty: number;
          availableStock: number;
          message: string;
        }> = [];

        let hasObatKeras = false;
        const snapshotItems: Array<Record<string, unknown>> = [];

        for (const reqItem of parsed.data.items) {
          const prod = productById.get(reqItem.productId);
          if (!prod || prod.status !== 'PUBLISHED') {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: 'One or more selected medicines are unavailable or unpublished.',
            });
          }
          if (prod.class_code === 'OBAT_BEBAS_TERBATAS') {
            await client.query('ROLLBACK');
            return reply.code(422).send({
              error: 'E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS',
              code: 'E_RX_NOT_ALLOWED_FOR_OBAT_TERBATAS',
              message:
                'Obat Bebas Terbatas medicines cannot be added to an E-Prescription. Customers purchase them directly under the weekly buying quota.',
            });
          }
          if (prod.class_code === 'OBAT_KERAS') hasObatKeras = true;

          const availableStock = Number(prod.available_stock ?? 0);
          if (availableStock < reqItem.prescribedQty) {
            lowStockWarnings.push({
              productId: prod.id,
              name: prod.name,
              prescribedQty: reqItem.prescribedQty,
              availableStock,
              message: `${prod.name} has ${availableStock} unexpired unit(s) available (${reqItem.prescribedQty} prescribed).`,
            });
          } else if (availableStock <= reqItem.prescribedQty + 2) {
            lowStockWarnings.push({
              productId: prod.id,
              name: prod.name,
              prescribedQty: reqItem.prescribedQty,
              availableStock,
              message: `${prod.name} stock is low (${availableStock} unexpired unit(s) remaining).`,
            });
          }

          snapshotItems.push({
            productId: prod.id,
            name: prod.name,
            bpomNie: prod.bpom_nie.trim(),
            classificationCode: prod.class_code,
            prescribedQty: reqItem.prescribedQty,
            dosageInstructions: reqItem.dosageInstructions,
          });
        }

        const prescriptionId = crypto.randomUUID();
        const pickupRefId = generateOpaquePickupRefId();
        const sipExpiryDate =
          typeof doc.sip_expiry_date === 'string'
            ? doc.sip_expiry_date.slice(0, 10)
            : new Date(doc.sip_expiry_date).toISOString().slice(0, 10);

        const canonicalSnapshot: Record<string, unknown> = {
          prescription_id: prescriptionId,
          pickup_ref_id: pickupRefId,
          consultation_session_id: consult.id,
          patient_user_id: consult.patient_id,
          doctor_user_id: ctx.userId,
          doctor: {
            fullName: doc.full_name,
            specialty: doc.specialty_name,
            strNumber: doc.str_number,
            strValidityLabel: 'Valid Seumur Hidup',
            sipNumber: doc.sip_number,
            sipExpiryDate,
          },
          items: snapshotItems,
          clinicalNotes: parsed.data.clinicalNotes ?? null,
          issued_at: now.toISOString(),
          expires_at: expiresAt.toISOString(),
        };

        const signed = signer.sign(canonicalSnapshot, 'rx-v1');

        await client.query(
          `INSERT INTO e_prescriptions (
             id, pickup_ref_id, consultation_session_id, doctor_id, patient_id,
             has_obat_keras, clinical_notes, canonical_snapshot, signature_ed25519,
             signing_key_id, status, issued_at, expires_at
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8::jsonb, $9,
             $10, 'ISSUED_SIGNED', $11::timestamptz, $12::timestamptz
           )`,
          [
            prescriptionId,
            pickupRefId,
            consult.id,
            ctx.userId,
            consult.patient_id,
            hasObatKeras,
            parsed.data.clinicalNotes ?? null,
            JSON.stringify(canonicalSnapshot),
            signed.signatureBase64,
            signed.keyId,
            now.toISOString(),
            expiresAt.toISOString(),
          ],
        );

        for (const reqItem of parsed.data.items) {
          await client.query(
            `INSERT INTO e_prescription_items (
               prescription_id, product_id, prescribed_qty, dosage_instructions, reserved_allocations
             ) VALUES ($1, $2, $3, $4, '[]'::jsonb)`,
            [prescriptionId, reqItem.productId, reqItem.prescribedQty, reqItem.dosageInstructions],
          );
        }

        await client.query(
          `UPDATE consultation_sessions SET has_e_prescription = true, updated_at = now() WHERE id = $1`,
          [consult.id],
        );

        // Atomic metadata-only audit entry (zero message text or symptom URLs)
        await client.query(
          `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, 'DOCTOR', $2, 'E_PRESCRIPTION_ISSUED', 'SUCCESS', $3::jsonb, $4::jsonb, $5::jsonb)`,
          [
            ctx.userId,
            prescriptionId,
            JSON.stringify({ consultationHasEPrescription: consult.has_e_prescription }),
            JSON.stringify({ status: 'ISSUED_SIGNED', has_e_prescription: true }),
            JSON.stringify({
              consultationSessionId: consult.id,
              pickupRefId,
              has_e_prescription: true,
              hasObatKeras,
              itemCount: parsed.data.items.length,
              signingKeyId: signed.keyId,
            }),
          ],
        );

        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Live Chat', 'New signed E-Prescription issued', $2, $3)`,
          [
            consult.patient_id,
            `${doc.full_name} issued E-Prescription ${pickupRefId} (valid for 7 days). Open it to complete KTP & Face verification and choose Online Cart or Clinic Pickup.`,
            `/account/prescriptions/${prescriptionId}`,
          ],
        );

        await client.query('COMMIT');

        const responseBody = {
          id: prescriptionId,
          pickupRefId,
          consultationSessionId: consult.id,
          status: 'ISSUED_SIGNED',
          hasObatKeras,
          clinicalNotes: parsed.data.clinicalNotes ?? null,
          issuedAt: now.toISOString(),
          issuedAtWib: getWibClock(now).timestampLabel,
          expiresAt: expiresAt.toISOString(),
          expiresAtWib: getWibClock(expiresAt).timestampLabel,
          signingKeyId: signed.keyId,
          signatureVerified: true,
          lowStockWarnings,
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
        throw err;
      } finally {
        client.release();
      }
    },
  );

  /**
   * Void an unfulfilled E-Prescription or ACTIVE_PICKUP slip (FR-38).
   * Strictly DOCTOR owner OR ADMIN_MANAGER/DEVELOPER. Restores reserved FEFO stock atomically (zero refund).
   */
  app.post(
    '/api/doctor/prescriptions/:id/void',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireDoctorOrManagerOrDev(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const parsedBody = voidRxSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsedBody.error.issues[0]?.message ?? 'Void reason must be 10-300 characters.',
        });
      }

      const now = new Date();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const rxRes = await client.query<{
          id: string;
          pickup_ref_id: string;
          doctor_id: string;
          patient_id: string;
          status: string;
          expires_at: string | Date;
        }>(
          `SELECT id, pickup_ref_id, doctor_id, patient_id, status, expires_at
           FROM e_prescriptions
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );
        const rx = rxRes.rows[0];
        if (!rx || (ctx.role === 'DOCTOR' && rx.doctor_id !== ctx.userId)) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        // Lazy 7-day expiry check before voiding
        const expired = await sweepSinglePrescriptionIfExpired(client, rx.id, now);
        if (expired) {
          await client.query('COMMIT');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'This E-Prescription has already expired after 7 days.',
          });
        }

        if (!(VOIDABLE_RX_STATUSES as readonly string[]).includes(rx.status)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Cannot void E-Prescription in status ${rx.status}.`,
          });
        }

        const releasedUnits =
          rx.status === 'ACTIVE_PICKUP' ? await releasePrescriptionReservationsInTx(client, rx.id) : 0;

        await client.query(`DELETE FROM cart_items WHERE prescription_id = $1`, [rx.id]);

        await client.query(
          `UPDATE e_prescriptions
           SET status = 'VOIDED',
               void_reason = $2
           WHERE id = $1`,
          [rx.id, parsedBody.data.voidReason],
        );

        await client.query(
          `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, 'E_PRESCRIPTION_VOIDED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            rx.id,
            JSON.stringify({ status: rx.status }),
            JSON.stringify({ status: 'VOIDED', voidReason: parsedBody.data.voidReason }),
            JSON.stringify({
              pickupRefId: rx.pickup_ref_id,
              releasedUnits,
              has_e_prescription: true,
            }),
          ],
        );

        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Orders', 'E-Prescription voided', $2, $3)`,
          [
            rx.patient_id,
            `E-Prescription ${rx.pickup_ref_id} was voided: ${parsedBody.data.voidReason}`,
            `/account/prescriptions/${rx.id}`,
          ],
        );

        await client.query('COMMIT');
        return reply.code(200).send({
          id: rx.id,
          pickupRefId: rx.pickup_ref_id,
          status: 'VOIDED',
          voidReason: parsedBody.data.voidReason,
          releasedUnits,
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
   * Doctor-scoped alias for viewing/downloading signed E-Prescription PDFs they issued.
   * Strictly doctor.* host-gated for issuing doctor only; never exposes STR/SIP credential downloads.
   */
  app.get('/api/doctor/prescriptions/:id/pdf', async (req, reply) => {
    if (resolveRequestHostKind(req) !== 'doctor') return sendUniformNotFound(reply);
    const ctx = await requireDoctor(req, reply);
    if (!ctx) return;

    const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!parsedId.success) return sendUniformNotFound(reply);

    const now = new Date();
    await sweepSinglePrescriptionIfExpired(pool, parsedId.data, now);

    const rowRes = await pool.query<
      DoctorRxRow & {
        doctor_name: string;
        specialty_name: string;
        str_number: string;
        sip_number: string;
        sip_expiry_date: string | Date;
        signature_webp_key: string | null;
      }
    >(
      `SELECT
         ep.id, ep.pickup_ref_id, ep.consultation_session_id, ep.doctor_id, ep.patient_id,
         pu.full_name AS patient_name,
         ep.has_obat_keras, ep.clinical_notes, ep.canonical_snapshot, ep.signature_ed25519,
         ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at,
         ep.redeemed_at, ep.void_reason,
         du.full_name AS doctor_name, ds.name AS specialty_name,
         dp.str_number, dp.sip_number, dp.sip_expiry_date, dp.signature_webp_key
       FROM e_prescriptions ep
       JOIN users pu ON pu.id = ep.patient_id
       JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
       JOIN users du ON du.id = dp.user_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       WHERE ep.id = $1 AND ep.doctor_id = $2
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

    const pdfBuffer = await buildPrescriptionPdfBuffer({
      pickupRefId: row.pickup_ref_id,
      status: effectiveStatus,
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      signingKeyId: row.signing_key_id,
      signatureEd25519: row.signature_ed25519,
      signatureVerified: signer.verify(row.canonical_snapshot, row.signature_ed25519),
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
}
