import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createPrescriptionSignerAdapter } from '../../adapters/prescription-signer.adapter.js';
import { pool } from '../../db/client.js';
import { sweepSinglePrescriptionIfExpired } from '../../jobs/expiry-sweeps.js';
import {
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { getWibClock } from '../public-seo/helpers.js';

const uuidSchema = z.string().uuid();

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
  doctor_name: string;
  specialty_name: string;
  str_number: string;
  sip_number: string;
  sip_expiry_date: string | Date;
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
    expired &&
    ['ISSUED_SIGNED', 'PENDING_KYC', 'KYC_BLOCKED', 'IN_CART_HOLD'].includes(row.status)
      ? 'EXPIRED_7D'
      : row.status;

  const isIssuedAndValid = effectiveStatus === 'ISSUED_SIGNED' && !expired && signatureVerified;
  const kycRequired = row.has_obat_keras && !row.kyc_verified_at;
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
    redeemedAt: row.redeemed_at ? new Date(row.redeemed_at).toISOString() : null,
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

export async function prescriptionsKycRoutes(app: FastifyInstance) {
  const signer = createPrescriptionSignerAdapter();

  app.get('/api/account/prescriptions', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const now = new Date();
    const todayWib = getWibClock(now).dateIso;

    // Lazy 7-day expiry sweep for this user's active prescriptions
    await pool.query(
      `UPDATE e_prescriptions
       SET status = 'EXPIRED_7D'
       WHERE patient_id = $1
         AND status IN ('ISSUED_SIGNED', 'PENDING_KYC', 'KYC_BLOCKED', 'IN_CART_HOLD')
         AND expires_at <= $2::timestamptz`,
      [ctx.userId, now.toISOString()],
    );

    const rowsRes = await pool.query<PrescriptionRow>(
      `SELECT
         ep.id, ep.pickup_ref_id, ep.consultation_session_id, ep.doctor_id, ep.patient_id,
         ep.has_obat_keras, ep.clinical_notes, ep.canonical_snapshot, ep.signature_ed25519,
         ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at, ep.redeemed_at,
         u.full_name AS doctor_name, ds.name AS specialty_name,
         dp.str_number, dp.sip_number, dp.sip_expiry_date
       FROM e_prescriptions ep
       JOIN doctor_profiles dp ON dp.user_id = ep.doctor_id
       JOIN users u ON u.id = dp.user_id
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id
       WHERE ep.patient_id = $1
       ORDER BY ep.issued_at DESC`,
      [ctx.userId],
    );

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

    return reply.code(200).send({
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
         ep.signing_key_id, ep.status, ep.issued_at, ep.expires_at, ep.kyc_verified_at, ep.redeemed_at,
         u.full_name AS doctor_name, ds.name AS specialty_name,
         dp.str_number, dp.sip_number, dp.sip_expiry_date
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
   * Path A: Unlock doctor-signed E-Prescription items into online cart (FR-20).
   * Enforces ownership (uniform 404), ISSUED_SIGNED status (409), 7-day expiry,
   * Ed25519 signature verification, fail-closed KYC_REQUIRED gate for Obat Keras,
   * live unexpired FEFO stock availability, and locked exact prescribed_qty.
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
          [parsedId.data],
        );

        const rx = rxRes.rows[0];
        if (!rx || rx.patient_id !== ctx.userId) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        // Lazy 7-day expiry check
        if (
          new Date(rx.expires_at).getTime() <= now.getTime() &&
          ['ISSUED_SIGNED', 'PENDING_KYC', 'KYC_BLOCKED', 'IN_CART_HOLD'].includes(rx.status)
        ) {
          await client.query(`UPDATE e_prescriptions SET status = 'EXPIRED_7D' WHERE id = $1`, [
            rx.id,
          ]);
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

        // Fail-closed KYC check: never bypass in production code (Wave 1.6 populates kyc_verified_at)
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
        }>(
          `SELECT epi.product_id, epi.prescribed_qty, p.name, p.status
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

        // Ensure cart exists and insert locked Rx lines without duplicating
        const cartRes = await client.query<{ id: string }>(
          `INSERT INTO carts (user_id) VALUES ($1)
           ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
           RETURNING id`,
          [ctx.userId],
        );
        const cartId = cartRes.rows[0]!.id;

        // Remove any prior lines for this same prescription so repeated clicks stay idempotent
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
