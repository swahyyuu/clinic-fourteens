import {
  CONSULTATION_DISCOUNT_TYPES,
  consultationDiscountTypeSchema,
  discountUpsertSchema,
  type ConsultationDiscountType,
} from '@clinic-fourteens/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import { buildDoctorPricing, loadDiscountMaps } from '../public-seo/consultation-discounts.js';
import { checkAdminCsrf, requireManagerOrDev, toIsoOrNull } from './helpers.js';

const uuidSchema = z.string().uuid();

export async function adminDiscountsRoutes(app: FastifyInstance) {
  const prefix = `/api/${getEnv().ADMIN_ROUTE_PREFIX}`;

  // GET [ADMIN]/discounts — specialty defaults + per-doctor overrides + effective preview
  app.get(`${prefix}/discounts`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const [specsRes, docsRes] = await Promise.all([
      pool.query<{ id: string; slug: string; name: string }>(
        `SELECT id, slug, name FROM doctor_specializations WHERE is_active = true ORDER BY name ASC`,
      ),
      pool.query<{
        id: string;
        full_name: string;
        specialization_id: string;
        specialization_slug: string;
        specialization_name: string;
        appointment_fee_idr: string;
        obat_keras_chat_fee_idr: string;
        general_chat_fee_idr: string;
        status: string;
      }>(
        `SELECT u.id, u.full_name, u.status,
                dp.specialization_id, ds.slug AS specialization_slug, ds.name AS specialization_name,
                dp.appointment_fee_idr::text, dp.obat_keras_chat_fee_idr::text, dp.general_chat_fee_idr::text
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         WHERE u.role = 'DOCTOR'
         ORDER BY u.full_name ASC`,
      ),
    ]);

    const specialtyIds = specsRes.rows.map((s) => s.id);
    const doctorIds = docsRes.rows.map((d) => d.id);

    const [specRowsRes, docRowsRes, maps] = await Promise.all([
      specialtyIds.length > 0
        ? pool.query<{
            specialty_id: string;
            consultation_type: ConsultationDiscountType;
            discount_percent: number;
            is_active: boolean;
            updated_at: string | Date;
          }>(
            `SELECT specialty_id, consultation_type, discount_percent, is_active, updated_at
             FROM specialty_consultation_discounts
             WHERE specialty_id = ANY($1::uuid[])`,
            [specialtyIds],
          )
        : Promise.resolve({ rows: [] }),
      doctorIds.length > 0
        ? pool.query<{
            doctor_id: string;
            consultation_type: ConsultationDiscountType;
            discount_percent: number;
            is_active: boolean;
            updated_at: string | Date;
          }>(
            `SELECT doctor_id, consultation_type, discount_percent, is_active, updated_at
             FROM doctor_consultation_discounts
             WHERE doctor_id = ANY($1::uuid[])`,
            [doctorIds],
          )
        : Promise.resolve({ rows: [] }),
      loadDiscountMaps(pool, { doctorIds, specialtyIds }),
    ]);

    const specRuleMap = new Map<
      string,
      { discountPercent: number; isActive: boolean; updatedAt: string | null }
    >();
    for (const r of specRowsRes.rows) {
      specRuleMap.set(`${r.specialty_id}:${r.consultation_type}`, {
        discountPercent: Number(r.discount_percent),
        isActive: Boolean(r.is_active),
        updatedAt: toIsoOrNull(r.updated_at),
      });
    }

    const docRuleMap = new Map<
      string,
      { discountPercent: number; isActive: boolean; updatedAt: string | null }
    >();
    for (const r of docRowsRes.rows) {
      docRuleMap.set(`${r.doctor_id}:${r.consultation_type}`, {
        discountPercent: Number(r.discount_percent),
        isActive: Boolean(r.is_active),
        updatedAt: toIsoOrNull(r.updated_at),
      });
    }

    const activeSpecDiscounts = specRowsRes.rows.filter(
      (r) => r.is_active && Number(r.discount_percent) > 0,
    ).length;
    const activeDocOverrides = docRowsRes.rows.filter(
      (r) => r.is_active && Number(r.discount_percent) > 0,
    ).length;
    const maxPct = Math.max(
      0,
      ...specRowsRes.rows
        .filter((r) => r.is_active)
        .map((r) => Number(r.discount_percent)),
      ...docRowsRes.rows
        .filter((r) => r.is_active)
        .map((r) => Number(r.discount_percent)),
    );

    const specialties = specsRes.rows.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      discounts: Object.fromEntries(
        CONSULTATION_DISCOUNT_TYPES.map((type) => [
          type,
          specRuleMap.get(`${s.id}:${type}`) ?? {
            discountPercent: 0,
            isActive: false,
            updatedAt: null,
          },
        ]),
      ),
    }));

    const doctors = docsRes.rows.map((d) => {
      const { pricing, hasDiscount } = buildDoctorPricing(
        {
          doctorId: d.id,
          specialtyId: d.specialization_id,
          appointmentFeeIdr: d.appointment_fee_idr,
          obatKerasChatFeeIdr: d.obat_keras_chat_fee_idr,
          generalChatFeeIdr: d.general_chat_fee_idr,
        },
        maps,
      );
      return {
        id: d.id,
        fullName: d.full_name,
        status: d.status,
        specialty: {
          id: d.specialization_id,
          slug: d.specialization_slug,
          name: d.specialization_name,
        },
        overrides: Object.fromEntries(
          CONSULTATION_DISCOUNT_TYPES.map((type) => [
            type,
            docRuleMap.get(`${d.id}:${type}`) ?? null,
          ]),
        ),
        effectivePricing: pricing,
        hasDiscount,
      };
    });

    return reply.code(200).send({
      ruleSummary: 'One discount applies (no stacking): Per-Doctor override replaces Specialty default.',
      kpis: {
        activeSpecialtyDiscounts: activeSpecDiscounts,
        activeDoctorOverrides: activeDocOverrides,
        doctorsWithDiscount: doctors.filter((d) => d.hasDiscount).length,
        highestActivePercent: maxPct,
      },
      specialties,
      doctors,
    });
  });

  // PUT [ADMIN]/discounts/specialty/:specialtyId
  app.put(`${prefix}/discounts/specialty/:specialtyId`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { specialtyId?: string }).specialtyId);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Specialty not found' });
    }
    const parsed = discountUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid discount payload.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const specRes = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM doctor_specializations WHERE id = $1 LIMIT 1`,
        [idCheck.data],
      );
      const spec = specRes.rows[0];
      if (!spec) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Specialty not found' });
      }

      const upRes = await client.query<{
        specialty_id: string;
        consultation_type: ConsultationDiscountType;
        discount_percent: number;
        is_active: boolean;
        updated_at: string | Date;
      }>(
        `INSERT INTO specialty_consultation_discounts (
           specialty_id, consultation_type, discount_percent, is_active, updated_by, updated_at
         ) VALUES ($1, $2::consultation_discount_type_enum, $3, $4, $5, now())
         ON CONFLICT (specialty_id, consultation_type)
         DO UPDATE SET
           discount_percent = EXCLUDED.discount_percent,
           is_active = EXCLUDED.is_active,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()
         RETURNING specialty_id, consultation_type, discount_percent, is_active, updated_at`,
        [
          spec.id,
          parsed.data.consultationType,
          parsed.data.discountPercent,
          parsed.data.isActive,
          ctx.userId,
        ],
      );

      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'SPECIALTY_DISCOUNT_UPSERTED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          spec.id,
          JSON.stringify({
            specialtyName: spec.name,
            consultationType: parsed.data.consultationType,
            discountPercent: parsed.data.discountPercent,
            isActive: parsed.data.isActive,
          }),
        ],
      );

      await client.query('COMMIT');
      const row = upRes.rows[0]!;
      return reply.code(200).send({
        discount: {
          specialtyId: row.specialty_id,
          consultationType: row.consultation_type,
          discountPercent: Number(row.discount_percent),
          isActive: Boolean(row.is_active),
          updatedAt: toIsoOrNull(row.updated_at),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // DELETE [ADMIN]/discounts/specialty/:specialtyId/:type
  app.delete(`${prefix}/discounts/specialty/:specialtyId/:type`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { specialtyId?: string; type?: string };
    const idCheck = uuidSchema.safeParse(params.specialtyId);
    const typeCheck = consultationDiscountTypeSchema.safeParse(params.type?.toUpperCase());
    if (!idCheck.success || !typeCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Discount rule not found' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const delRes = await client.query<{ specialty_id: string }>(
        `DELETE FROM specialty_consultation_discounts
         WHERE specialty_id = $1 AND consultation_type = $2::consultation_discount_type_enum
         RETURNING specialty_id`,
        [idCheck.data, typeCheck.data],
      );
      if (!delRes.rows[0]) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Discount rule not found' });
      }
      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'SPECIALTY_DISCOUNT_DELETED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          idCheck.data,
          JSON.stringify({ consultationType: typeCheck.data }),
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

  // PUT [ADMIN]/discounts/doctor/:doctorId
  app.put(`${prefix}/discounts/doctor/:doctorId`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { doctorId?: string }).doctorId);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor not found' });
    }
    const parsed = discountUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid discount payload.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const docRes = await client.query<{ user_id: string; full_name: string }>(
        `SELECT dp.user_id, u.full_name
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         WHERE dp.user_id = $1
         LIMIT 1`,
        [idCheck.data],
      );
      const doc = docRes.rows[0];
      if (!doc) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Doctor not found' });
      }

      const upRes = await client.query<{
        doctor_id: string;
        consultation_type: ConsultationDiscountType;
        discount_percent: number;
        is_active: boolean;
        updated_at: string | Date;
      }>(
        `INSERT INTO doctor_consultation_discounts (
           doctor_id, consultation_type, discount_percent, is_active, updated_by, updated_at
         ) VALUES ($1, $2::consultation_discount_type_enum, $3, $4, $5, now())
         ON CONFLICT (doctor_id, consultation_type)
         DO UPDATE SET
           discount_percent = EXCLUDED.discount_percent,
           is_active = EXCLUDED.is_active,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()
         RETURNING doctor_id, consultation_type, discount_percent, is_active, updated_at`,
        [
          doc.user_id,
          parsed.data.consultationType,
          parsed.data.discountPercent,
          parsed.data.isActive,
          ctx.userId,
        ],
      );

      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'DOCTOR_DISCOUNT_UPSERTED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          doc.user_id,
          JSON.stringify({
            doctorName: doc.full_name,
            consultationType: parsed.data.consultationType,
            discountPercent: parsed.data.discountPercent,
            isActive: parsed.data.isActive,
          }),
        ],
      );

      await client.query('COMMIT');
      const row = upRes.rows[0]!;
      return reply.code(200).send({
        discount: {
          doctorId: row.doctor_id,
          consultationType: row.consultation_type,
          discountPercent: Number(row.discount_percent),
          isActive: Boolean(row.is_active),
          updatedAt: toIsoOrNull(row.updated_at),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // DELETE [ADMIN]/discounts/doctor/:doctorId/:type
  app.delete(`${prefix}/discounts/doctor/:doctorId/:type`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { doctorId?: string; type?: string };
    const idCheck = uuidSchema.safeParse(params.doctorId);
    const typeCheck = consultationDiscountTypeSchema.safeParse(params.type?.toUpperCase());
    if (!idCheck.success || !typeCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Discount override not found' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const delRes = await client.query<{ doctor_id: string }>(
        `DELETE FROM doctor_consultation_discounts
         WHERE doctor_id = $1 AND consultation_type = $2::consultation_discount_type_enum
         RETURNING doctor_id`,
        [idCheck.data, typeCheck.data],
      );
      if (!delRes.rows[0]) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Discount override not found' });
      }
      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1, $2, $3, 'DOCTOR_DISCOUNT_DELETED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          idCheck.data,
          JSON.stringify({ consultationType: typeCheck.data }),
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
