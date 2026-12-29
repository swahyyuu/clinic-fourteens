import { DISCOUNT_TYPES, DRUG_CLASSIFICATIONS } from '@clinic-fourteens/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import { getWibClock } from '../public-seo/helpers.js';
import {
  checkAdminCsrf,
  isManagerOrDev,
  requireManagerOrDev,
  requireStaff,
  toIsoOrNull,
} from './helpers.js';

const uuidSchema = z.string().uuid();
const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const MASTER_DATA_TYPES = [
  'categories',
  'drug-classifications',
  'dosage-forms',
  'manufacturers',
  'specializations',
] as const;
type MasterDataType = (typeof MASTER_DATA_TYPES)[number];

const SYSTEM_LOCKED_CODES = new Set<string>(DRUG_CLASSIFICATIONS);

function parseMasterDataType(raw: string | undefined): MasterDataType | null {
  if (!raw) return null;
  return (MASTER_DATA_TYPES as readonly string[]).includes(raw) ? (raw as MasterDataType) : null;
}

const categorySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    slug: slugSchema,
    description: z.string().trim().max(300).optional().default(''),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

const drugClassPatchSchema = z
  .object({
    code: z.string().trim().optional(),
    displayName: z.string().trim().min(2).max(100).optional(),
    badgeColor: z.string().trim().min(2).max(40).optional(),
    isSystemLocked: z.boolean().optional(),
  })
  .strict();

const dosageFormSchema = z
  .object({
    bpomCode: z.string().trim().regex(/^[0-9]{2}$/, 'BPOM dosage form code must be 2 digits'),
    name: z.string().trim().min(2).max(100),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

const manufacturerSchema = z
  .object({
    companyName: z.string().trim().min(2).max(160),
    city: z.string().trim().min(2).max(100),
    country: z.string().trim().min(2).max(100),
    defaultCpobNotes: z.string().trim().max(300).optional().default(''),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

const specializationSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    slug: slugSchema,
    isActive: z.boolean().optional().default(true),
  })
  .strict();

const couponCreateSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(3, 'Coupon code must be 3-32 characters.')
      .max(32)
      .regex(/^[A-Z0-9-]+$/, 'Coupon code may only contain uppercase letters, numbers, and hyphens.'),
    scope: z.string().trim().optional(),
    discountType: z.enum(DISCOUNT_TYPES),
    discountValue: z.coerce.number().int().positive('Discount value must be greater than 0.'),
    maxDiscountIdr: z
      .union([z.coerce.number().int().positive(), z.null(), z.literal('')])
      .optional()
      .transform((v) => (v === '' || v === undefined ? null : v)),
    minOtcSpendIdr: z.coerce.number().int().min(0).default(0),
    maxUses: z.coerce.number().int().min(1).max(1_000_000),
    perUserLimit: z.coerce.number().int().min(1).max(100).default(1),
    startsAt: z.string().trim().nullable().optional(),
    endsAt: z.string().trim().nullable().optional(),
    isActive: z.boolean().default(true),
  })
  .strict();

const couponPatchSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(3)
      .max(32)
      .regex(/^[A-Z0-9-]+$/)
      .optional(),
    scope: z.string().trim().optional(),
    discountType: z.enum(DISCOUNT_TYPES).optional(),
    discountValue: z.coerce.number().int().positive().optional(),
    maxDiscountIdr: z
      .union([z.coerce.number().int().positive(), z.null(), z.literal('')])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === '' ? null : v)),
    minOtcSpendIdr: z.coerce.number().int().min(0).optional(),
    maxUses: z.coerce.number().int().min(1).max(1_000_000).optional(),
    perUserLimit: z.coerce.number().int().min(1).max(100).optional(),
    startsAt: z.string().trim().nullable().optional(),
    endsAt: z.string().trim().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

function normalizeTimestampInput(raw: string | null | undefined): string | null | 'INVALID' {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const d = new Date(raw.trim());
  if (Number.isNaN(d.getTime())) return 'INVALID';
  return d.toISOString();
}

export async function adminMasterDataCouponsRoutes(app: FastifyInstance) {
  const prefix = `/api/${getEnv().ADMIN_ROUTE_PREFIX}`;

  // =========================================================================
  // FR-67: Five Independent Master Data Screens
  // =========================================================================
  app.get(`${prefix}/master-data/:type`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const mdType = parseMasterDataType((req.params as { type?: string }).type);
    if (!mdType) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Master data screen not found.' });
    }

    let records: Array<Record<string, unknown>> = [];

    if (mdType === 'categories') {
      const res = await pool.query<{
        id: string;
        name: string;
        slug: string;
        description: string | null;
        is_active: boolean;
        linked_count: string;
      }>(
        `SELECT c.id, c.name, c.slug, c.description, c.is_active,
                COUNT(p.id)::text AS linked_count
         FROM medicine_categories c
         LEFT JOIN products p ON p.category_id = c.id
         GROUP BY c.id
         ORDER BY c.name ASC`,
      );
      records = res.rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        description: r.description ?? '',
        isActive: r.is_active,
        isSystemLocked: false,
        linkedCount: Number(r.linked_count),
      }));
    } else if (mdType === 'drug-classifications') {
      const res = await pool.query<{
        id: string;
        code: string;
        display_name: string;
        badge_color: string;
        is_system_locked: boolean;
        linked_count: string;
      }>(
        `SELECT dc.id, dc.code, dc.display_name, dc.badge_color, dc.is_system_locked,
                COUNT(p.id)::text AS linked_count
         FROM drug_classifications dc
         LEFT JOIN products p ON p.classification_id = dc.id
         GROUP BY dc.id
         ORDER BY dc.code ASC`,
      );
      records = res.rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.display_name,
        displayName: r.display_name,
        badgeColor: r.badge_color,
        isActive: true,
        isSystemLocked: r.is_system_locked,
        linkedCount: Number(r.linked_count),
      }));
    } else if (mdType === 'dosage-forms') {
      const res = await pool.query<{
        id: string;
        bpom_code: string;
        name: string;
        is_active: boolean;
        linked_count: string;
      }>(
        `SELECT df.id, df.bpom_code, df.name, df.is_active,
                COUNT(p.id)::text AS linked_count
         FROM dosage_forms df
         LEFT JOIN products p ON p.dosage_form_id = df.id
         GROUP BY df.id
         ORDER BY df.bpom_code ASC`,
      );
      records = res.rows.map((r) => ({
        id: r.id,
        bpomCode: r.bpom_code.trim(),
        name: r.name,
        isActive: r.is_active,
        isSystemLocked: false,
        linkedCount: Number(r.linked_count),
      }));
    } else if (mdType === 'manufacturers') {
      const res = await pool.query<{
        id: string;
        company_name: string;
        city: string;
        country: string;
        default_cpob_notes: string | null;
        is_active: boolean;
        linked_count: string;
      }>(
        `SELECT m.id, m.company_name, m.city, m.country, m.default_cpob_notes, m.is_active,
                COUNT(p.id)::text AS linked_count
         FROM manufacturers m
         LEFT JOIN products p ON p.manufacturer_id = m.id
         GROUP BY m.id
         ORDER BY m.company_name ASC`,
      );
      records = res.rows.map((r) => ({
        id: r.id,
        companyName: r.company_name,
        name: r.company_name,
        city: r.city,
        country: r.country,
        defaultCpobNotes: r.default_cpob_notes ?? '',
        isActive: r.is_active,
        isSystemLocked: false,
        linkedCount: Number(r.linked_count),
      }));
    } else {
      const res = await pool.query<{
        id: string;
        name: string;
        slug: string;
        is_active: boolean;
        linked_count: string;
      }>(
        `SELECT ds.id, ds.name, ds.slug, ds.is_active,
                (
                  (SELECT COUNT(*) FROM doctor_profiles dp WHERE dp.specialization_id = ds.id) +
                  (SELECT COUNT(*) FROM products p WHERE p.recommended_spec_id = ds.id)
                )::text AS linked_count
         FROM doctor_specializations ds
         ORDER BY ds.name ASC`,
      );
      records = res.rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        isActive: r.is_active,
        isSystemLocked: false,
        linkedCount: Number(r.linked_count),
      }));
    }

    const totalRecords = records.length;
    const activeRecords = records.filter((r) => Boolean(r.isActive)).length;
    const linkedRecords = records.filter((r) => Number(r.linkedCount ?? 0) > 0).length;
    const unassignedRecords = totalRecords - linkedRecords;

    return reply.code(200).send({
      type: mdType,
      readOnly: !isManagerOrDev(ctx.role),
      kpis: {
        totalRecords,
        activeRecords,
        linkedRecords,
        unassignedRecords,
      },
      records,
    });
  });

  app.post(`${prefix}/master-data/:type`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const mdType = parseMasterDataType((req.params as { type?: string }).type);
    if (!mdType) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Master data screen not found.' });
    }

    if (mdType === 'drug-classifications') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Core Golongan Obat classifications are system-locked and cannot be created dynamically.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let created: Record<string, unknown>;
      let entityId = '';

      if (mdType === 'categories') {
        const parsed = categorySchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid category.' });
        }
        const d = parsed.data;
        const ins = await client.query<{ id: string }>(
          `INSERT INTO medicine_categories (name, slug, description, is_active) VALUES ($1,$2,$3,$4) RETURNING id`,
          [d.name, d.slug, d.description, d.isActive],
        );
        entityId = ins.rows[0]!.id;
        created = { id: entityId, ...d, isSystemLocked: false, linkedCount: 0 };
      } else if (mdType === 'dosage-forms') {
        const parsed = dosageFormSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid dosage form.' });
        }
        const d = parsed.data;
        const ins = await client.query<{ id: string }>(
          `INSERT INTO dosage_forms (bpom_code, name, is_active) VALUES ($1,$2,$3) RETURNING id`,
          [d.bpomCode, d.name, d.isActive],
        );
        entityId = ins.rows[0]!.id;
        created = { id: entityId, ...d, isSystemLocked: false, linkedCount: 0 };
      } else if (mdType === 'manufacturers') {
        const parsed = manufacturerSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid manufacturer.' });
        }
        const d = parsed.data;
        const ins = await client.query<{ id: string }>(
          `INSERT INTO manufacturers (company_name, city, country, default_cpob_notes, is_active)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [d.companyName, d.city, d.country, d.defaultCpobNotes, d.isActive],
        );
        entityId = ins.rows[0]!.id;
        created = { id: entityId, ...d, name: d.companyName, isSystemLocked: false, linkedCount: 0 };
      } else {
        const parsed = specializationSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid specialization.' });
        }
        const d = parsed.data;
        const ins = await client.query<{ id: string }>(
          `INSERT INTO doctor_specializations (name, slug, is_active) VALUES ($1,$2,$3) RETURNING id`,
          [d.name, d.slug, d.isActive],
        );
        entityId = ins.rows[0]!.id;
        created = { id: entityId, ...d, isSystemLocked: false, linkedCount: 0 };
      }

      await client.query(
        `INSERT INTO products_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'MASTER_DATA_CREATED','SUCCESS',NULL,$4::jsonb,$5::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          entityId,
          JSON.stringify(created),
          JSON.stringify({ masterDataType: mdType }),
        ],
      );
      await client.query('COMMIT');
      return reply.code(201).send({ record: created });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({ error: 'CONFLICT', message: 'A record with this unique name, slug, or code already exists.' });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch(`${prefix}/master-data/:type/:id`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { type?: string; id?: string };
    const mdType = parseMasterDataType(params.type);
    const idParsed = uuidSchema.safeParse(params.id);
    if (!mdType || !idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Master data record not found.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let beforeState: Record<string, unknown> = {};
      let afterState: Record<string, unknown> = {};

      if (mdType === 'drug-classifications') {
        const parsed = drugClassPatchSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid drug classification update.' });
        }
        const curRes = await client.query<{
          id: string;
          code: string;
          display_name: string;
          badge_color: string;
          is_system_locked: boolean;
        }>(`SELECT * FROM drug_classifications WHERE id = $1 FOR UPDATE`, [idParsed.data]);
        const cur = curRes.rows[0];
        if (!cur) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Classification not found.' });
        }
        if (
          cur.is_system_locked ||
          SYSTEM_LOCKED_CODES.has(cur.code) ||
          (parsed.data.code && parsed.data.code !== cur.code) ||
          parsed.data.isSystemLocked === false
        ) {
          await client.query('ROLLBACK');
          return reply.code(403).send({
            error: 'FORBIDDEN',
            message: 'Core Golongan Obat classification codes are system-locked and cannot be altered.',
          });
        }
        beforeState = cur;
        afterState = cur;
      } else if (mdType === 'categories') {
        const parsed = categorySchema.partial().safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid category.' });
        }
        const curRes = await client.query<{ id: string; name: string; slug: string; description: string | null; is_active: boolean }>(
          `SELECT * FROM medicine_categories WHERE id = $1 FOR UPDATE`,
          [idParsed.data],
        );
        const cur = curRes.rows[0];
        if (!cur) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Category not found.' });
        }
        const next = {
          name: parsed.data.name ?? cur.name,
          slug: parsed.data.slug ?? cur.slug,
          description: parsed.data.description ?? cur.description ?? '',
          isActive: parsed.data.isActive ?? cur.is_active,
        };
        await client.query(
          `UPDATE medicine_categories SET name = $2, slug = $3, description = $4, is_active = $5 WHERE id = $1`,
          [cur.id, next.name, next.slug, next.description, next.isActive],
        );
        beforeState = { name: cur.name, slug: cur.slug, isActive: cur.is_active };
        afterState = { id: cur.id, ...next };
      } else if (mdType === 'dosage-forms') {
        const parsed = dosageFormSchema.partial().safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid dosage form.' });
        }
        const curRes = await client.query<{ id: string; bpom_code: string; name: string; is_active: boolean }>(
          `SELECT * FROM dosage_forms WHERE id = $1 FOR UPDATE`,
          [idParsed.data],
        );
        const cur = curRes.rows[0];
        if (!cur) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Dosage form not found.' });
        }
        const next = {
          bpomCode: parsed.data.bpomCode ?? cur.bpom_code.trim(),
          name: parsed.data.name ?? cur.name,
          isActive: parsed.data.isActive ?? cur.is_active,
        };
        await client.query(
          `UPDATE dosage_forms SET bpom_code = $2, name = $3, is_active = $4 WHERE id = $1`,
          [cur.id, next.bpomCode, next.name, next.isActive],
        );
        beforeState = { bpomCode: cur.bpom_code.trim(), name: cur.name, isActive: cur.is_active };
        afterState = { id: cur.id, ...next };
      } else if (mdType === 'manufacturers') {
        const parsed = manufacturerSchema.partial().safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid manufacturer.' });
        }
        const curRes = await client.query<{
          id: string;
          company_name: string;
          city: string;
          country: string;
          default_cpob_notes: string | null;
          is_active: boolean;
        }>(`SELECT * FROM manufacturers WHERE id = $1 FOR UPDATE`, [idParsed.data]);
        const cur = curRes.rows[0];
        if (!cur) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Manufacturer not found.' });
        }
        const next = {
          companyName: parsed.data.companyName ?? cur.company_name,
          city: parsed.data.city ?? cur.city,
          country: parsed.data.country ?? cur.country,
          defaultCpobNotes: parsed.data.defaultCpobNotes ?? cur.default_cpob_notes ?? '',
          isActive: parsed.data.isActive ?? cur.is_active,
        };
        await client.query(
          `UPDATE manufacturers
           SET company_name = $2, city = $3, country = $4, default_cpob_notes = $5, is_active = $6
           WHERE id = $1`,
          [cur.id, next.companyName, next.city, next.country, next.defaultCpobNotes, next.isActive],
        );
        beforeState = {
          companyName: cur.company_name,
          city: cur.city,
          country: cur.country,
          isActive: cur.is_active,
        };
        afterState = { id: cur.id, ...next, name: next.companyName };
      } else {
        const parsed = specializationSchema.partial().safeParse(req.body ?? {});
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid specialization.' });
        }
        const curRes = await client.query<{ id: string; name: string; slug: string; is_active: boolean }>(
          `SELECT * FROM doctor_specializations WHERE id = $1 FOR UPDATE`,
          [idParsed.data],
        );
        const cur = curRes.rows[0];
        if (!cur) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Specialization not found.' });
        }
        const next = {
          name: parsed.data.name ?? cur.name,
          slug: parsed.data.slug ?? cur.slug,
          isActive: parsed.data.isActive ?? cur.is_active,
        };
        await client.query(
          `UPDATE doctor_specializations SET name = $2, slug = $3, is_active = $4 WHERE id = $1`,
          [cur.id, next.name, next.slug, next.isActive],
        );
        beforeState = { name: cur.name, slug: cur.slug, isActive: cur.is_active };
        afterState = { id: cur.id, ...next };
      }

      await client.query(
        `INSERT INTO products_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'MASTER_DATA_UPDATED','SUCCESS',$4::jsonb,$5::jsonb,$6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          idParsed.data,
          JSON.stringify(beforeState),
          JSON.stringify(afterState),
          JSON.stringify({ masterDataType: mdType }),
        ],
      );
      await client.query('COMMIT');
      return reply.code(200).send({ record: afterState });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({ error: 'CONFLICT', message: 'A record with this unique value already exists.' });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.delete(`${prefix}/master-data/:type/:id`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { type?: string; id?: string };
    const mdType = parseMasterDataType(params.type);
    const idParsed = uuidSchema.safeParse(params.id);
    if (!mdType || !idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Master data record not found.' });
    }

    if (mdType === 'drug-classifications') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Core Golongan Obat classifications are system-locked and cannot be deleted.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let linkedCount = 0;
      let tableName = '';
      let existingRow: Record<string, unknown> | undefined;

      if (mdType === 'categories') {
        tableName = 'medicine_categories';
        const rowRes = await client.query(`SELECT * FROM medicine_categories WHERE id = $1 FOR UPDATE`, [idParsed.data]);
        existingRow = rowRes.rows[0] as Record<string, unknown> | undefined;
        if (existingRow) {
          const refRes = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM products WHERE category_id = $1`, [idParsed.data]);
          linkedCount = Number(refRes.rows[0]?.cnt ?? 0);
        }
      } else if (mdType === 'dosage-forms') {
        tableName = 'dosage_forms';
        const rowRes = await client.query(`SELECT * FROM dosage_forms WHERE id = $1 FOR UPDATE`, [idParsed.data]);
        existingRow = rowRes.rows[0] as Record<string, unknown> | undefined;
        if (existingRow) {
          const refRes = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM products WHERE dosage_form_id = $1`, [idParsed.data]);
          linkedCount = Number(refRes.rows[0]?.cnt ?? 0);
        }
      } else if (mdType === 'manufacturers') {
        tableName = 'manufacturers';
        const rowRes = await client.query(`SELECT * FROM manufacturers WHERE id = $1 FOR UPDATE`, [idParsed.data]);
        existingRow = rowRes.rows[0] as Record<string, unknown> | undefined;
        if (existingRow) {
          const refRes = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM products WHERE manufacturer_id = $1`, [idParsed.data]);
          linkedCount = Number(refRes.rows[0]?.cnt ?? 0);
        }
      } else {
        tableName = 'doctor_specializations';
        const rowRes = await client.query(`SELECT * FROM doctor_specializations WHERE id = $1 FOR UPDATE`, [idParsed.data]);
        existingRow = rowRes.rows[0] as Record<string, unknown> | undefined;
        if (existingRow) {
          const [dpRes, pRes] = await Promise.all([
            client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM doctor_profiles WHERE specialization_id = $1`, [idParsed.data]),
            client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM products WHERE recommended_spec_id = $1`, [idParsed.data]),
          ]);
          linkedCount = Number(dpRes.rows[0]?.cnt ?? 0) + Number(pRes.rows[0]?.cnt ?? 0);
        }
      }

      if (!existingRow) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Master data record not found.' });
      }

      if (linkedCount > 0) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'IN_USE',
          linkedCount,
          message: `Cannot delete: record is currently referenced by ${linkedCount} active product${linkedCount === 1 ? '' : 's'} or doctor${linkedCount === 1 ? '' : 's'}. Deactivate instead.`,
        });
      }

      await client.query(`DELETE FROM ${tableName} WHERE id = $1`, [idParsed.data]);
      await client.query(
        `INSERT INTO products_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'MASTER_DATA_DELETED','SUCCESS',$4::jsonb,NULL,$5::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          idParsed.data,
          JSON.stringify(existingRow),
          JSON.stringify({ masterDataType: mdType }),
        ],
      );
      await client.query('COMMIT');
      return reply.code(200).send({ deleted: true, id: idParsed.data });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // FR-68: OTC-Only Coupons Management
  // =========================================================================
  app.get(`${prefix}/coupons`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as {
      isActive?: string;
      expiringSoon?: string;
      q?: string;
      search?: string;
    };
    const searchText = (query.q ?? query.search ?? '').trim();
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (query.isActive === 'true' || query.isActive === 'false') {
      values.push(query.isActive === 'true');
      conditions.push(`c.is_active = $${values.length}`);
    }
    if (query.expiringSoon === 'true') {
      conditions.push(
        `c.is_active = true AND c.ends_at IS NOT NULL AND c.ends_at > now() AND c.ends_at <= now() + INTERVAL '7 days'`,
      );
    }
    if (searchText) {
      values.push(`%${searchText}%`);
      conditions.push(`c.code ILIKE $${values.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [kpiRes, listRes] = await Promise.all([
      pool.query<{
        active_promos: string;
        redemptions_30d: string;
        quota_near_cap: string;
        expiring_7d: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM coupons WHERE is_active = true)::text AS active_promos,
           (SELECT COUNT(*) FROM coupon_redemptions WHERE redeemed_at >= now() - INTERVAL '30 days')::text AS redemptions_30d,
           (SELECT COUNT(*) FROM coupons WHERE is_active = true AND max_uses > 0 AND (used_count::numeric / max_uses::numeric) >= 0.8)::text AS quota_near_cap,
           (SELECT COUNT(*) FROM coupons WHERE is_active = true AND ends_at IS NOT NULL AND ends_at > now() AND ends_at <= now() + INTERVAL '7 days')::text AS expiring_7d`,
      ),
      pool.query<{
        id: string;
        code: string;
        scope: string;
        discount_type: string;
        discount_value: string;
        max_discount_idr: string | null;
        min_otc_spend_idr: string;
        max_uses: number;
        used_count: number;
        per_user_limit: number;
        starts_at: string | Date | null;
        ends_at: string | Date | null;
        is_active: boolean;
        created_at: string | Date;
      }>(
        `SELECT * FROM coupons c ${whereClause} ORDER BY c.created_at DESC, c.code ASC`,
        values,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    const nowMs = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    return reply.code(200).send({
      kpis: {
        activeOtcPromos: Number(kpi?.active_promos ?? 0),
        totalRedemptions30d: Number(kpi?.redemptions_30d ?? 0),
        quotaNearCap: Number(kpi?.quota_near_cap ?? 0),
        expiring7d: Number(kpi?.expiring_7d ?? 0),
      },
      items: listRes.rows.map((c) => {
        const endsMs = c.ends_at ? new Date(c.ends_at).getTime() : null;
        const expiringSoon = Boolean(c.is_active && endsMs && endsMs > nowMs && endsMs <= nowMs + sevenDaysMs);
        return {
          id: c.id,
          code: c.code,
          scope: 'OTC_ONLY' as const,
          discountType: c.discount_type,
          discountValue: Number(c.discount_value),
          maxDiscountIdr: c.max_discount_idr !== null ? Number(c.max_discount_idr) : null,
          minOtcSpendIdr: Number(c.min_otc_spend_idr),
          maxUses: c.max_uses,
          usedCount: c.used_count,
          perUserLimit: c.per_user_limit,
          startsAt: toIsoOrNull(c.starts_at),
          endsAt: toIsoOrNull(c.ends_at),
          endsAtWib: c.ends_at ? getWibClock(new Date(c.ends_at)).timestampLabel : null,
          isActive: c.is_active,
          expiringSoon,
          createdAt: new Date(c.created_at).toISOString(),
        };
      }),
    });
  });

  app.post(`${prefix}/coupons`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const parsed = couponCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid coupon payload.',
      });
    }

    const d = parsed.data;
    if (d.scope !== undefined && d.scope !== 'OTC_ONLY') {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Coupons are strictly restricted to scope OTC_ONLY.',
      });
    }
    if (d.discountType === 'PERCENTAGE' && (d.discountValue < 1 || d.discountValue > 90)) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Percentage discount must be between 1 and 90.',
      });
    }

    const startsAt = normalizeTimestampInput(d.startsAt);
    const endsAt = normalizeTimestampInput(d.endsAt);
    if (startsAt === 'INVALID' || endsAt === 'INVALID') {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid coupon validity dates.' });
    }
    if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'End time must be after start time.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query<{ id: string }>(
        `INSERT INTO coupons (
           code, scope, discount_type, discount_value, max_discount_idr, min_otc_spend_idr,
           max_uses, per_user_limit, starts_at, ends_at, is_active
         ) VALUES ($1,'OTC_ONLY',$2::discount_enum,$3,$4,$5,$6,$7,$8::timestamptz,$9::timestamptz,$10)
         RETURNING id`,
        [
          d.code,
          d.discountType,
          d.discountValue,
          d.maxDiscountIdr,
          d.minOtcSpendIdr,
          d.maxUses,
          d.perUserLimit,
          startsAt,
          endsAt,
          d.isActive,
        ],
      );
      const id = ins.rows[0]!.id;
      await client.query(
        `INSERT INTO coupons_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'COUPON_CREATED','SUCCESS',NULL,$4::jsonb,$5::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          id,
          JSON.stringify({
            code: d.code,
            scope: 'OTC_ONLY',
            discountType: d.discountType,
            discountValue: d.discountValue,
            maxUses: d.maxUses,
            isActive: d.isActive,
          }),
          JSON.stringify({ code: d.code }),
        ],
      );
      await client.query('COMMIT');

      return reply.code(201).send({
        coupon: {
          id,
          code: d.code,
          scope: 'OTC_ONLY',
          discountType: d.discountType,
          discountValue: d.discountValue,
          maxDiscountIdr: d.maxDiscountIdr,
          minOtcSpendIdr: d.minOtcSpendIdr,
          maxUses: d.maxUses,
          usedCount: 0,
          perUserLimit: d.perUserLimit,
          startsAt,
          endsAt,
          isActive: d.isActive,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({ error: 'CONFLICT', message: 'A coupon with this code already exists.' });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch(`${prefix}/coupons/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Coupon not found.' });
    }

    const parsed = couponPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid coupon update payload.',
      });
    }

    const d = parsed.data;
    if (d.scope !== undefined && d.scope !== 'OTC_ONLY') {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Coupons are strictly restricted to scope OTC_ONLY.',
      });
    }

    // BASIC_ADMIN may ONLY toggle isActive operationally
    const nonToggleKeys = Object.keys(d).filter((k) => k !== 'isActive');
    if (!isManagerOrDev(ctx.role) && nonToggleKeys.length > 0) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Basic Admin may only pause or resume OTC coupons, not edit discount rules.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        code: string;
        scope: string;
        discount_type: 'PERCENTAGE' | 'FIXED_IDR';
        discount_value: string;
        max_discount_idr: string | null;
        min_otc_spend_idr: string;
        max_uses: number;
        used_count: number;
        per_user_limit: number;
        starts_at: string | Date | null;
        ends_at: string | Date | null;
        is_active: boolean;
      }>(`SELECT * FROM coupons WHERE id = $1 FOR UPDATE`, [idParsed.data]);

      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Coupon not found.' });
      }

      const nextType = d.discountType ?? cur.discount_type;
      const nextVal = d.discountValue ?? Number(cur.discount_value);
      if (nextType === 'PERCENTAGE' && (nextVal < 1 || nextVal > 90)) {
        await client.query('ROLLBACK');
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Percentage discount must be between 1 and 90.' });
      }

      const nextMaxUses = d.maxUses ?? cur.max_uses;
      if (nextMaxUses < cur.used_count) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CONFLICT',
          message: `Max uses cannot be lower than already redeemed count (${cur.used_count}).`,
        });
      }

      const startsAt = d.startsAt === undefined ? toIsoOrNull(cur.starts_at) : normalizeTimestampInput(d.startsAt);
      const endsAt = d.endsAt === undefined ? toIsoOrNull(cur.ends_at) : normalizeTimestampInput(d.endsAt);
      if (startsAt === 'INVALID' || endsAt === 'INVALID') {
        await client.query('ROLLBACK');
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid coupon validity dates.' });
      }
      if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
        await client.query('ROLLBACK');
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'End time must be after start time.' });
      }

      const next = {
        code: d.code ?? cur.code,
        discountType: nextType,
        discountValue: nextVal,
        maxDiscountIdr: d.maxDiscountIdr === undefined ? (cur.max_discount_idr !== null ? Number(cur.max_discount_idr) : null) : d.maxDiscountIdr,
        minOtcSpendIdr: d.minOtcSpendIdr ?? Number(cur.min_otc_spend_idr),
        maxUses: nextMaxUses,
        perUserLimit: d.perUserLimit ?? cur.per_user_limit,
        startsAt,
        endsAt,
        isActive: d.isActive ?? cur.is_active,
      };

      await client.query(
        `UPDATE coupons
         SET code = $2, scope = 'OTC_ONLY', discount_type = $3::discount_enum,
             discount_value = $4, max_discount_idr = $5, min_otc_spend_idr = $6,
             max_uses = $7, per_user_limit = $8, starts_at = $9::timestamptz,
             ends_at = $10::timestamptz, is_active = $11
         WHERE id = $1`,
        [
          cur.id,
          next.code,
          next.discountType,
          next.discountValue,
          next.maxDiscountIdr,
          next.minOtcSpendIdr,
          next.maxUses,
          next.perUserLimit,
          next.startsAt,
          next.endsAt,
          next.isActive,
        ],
      );

      const action = nonToggleKeys.length === 0 ? 'COUPON_TOGGLED' : 'COUPON_UPDATED';
      await client.query(
        `INSERT INTO coupons_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,$4,'SUCCESS',$5::jsonb,$6::jsonb,$7::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          action,
          JSON.stringify({ code: cur.code, isActive: cur.is_active, discountValue: Number(cur.discount_value) }),
          JSON.stringify({ code: next.code, isActive: next.isActive, discountValue: next.discountValue, scope: 'OTC_ONLY' }),
          JSON.stringify({ code: next.code }),
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        coupon: { id: cur.id, scope: 'OTC_ONLY', usedCount: cur.used_count, ...next },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({ error: 'CONFLICT', message: 'A coupon with this code already exists.' });
      }
      throw err;
    } finally {
      client.release();
    }
  });
}
