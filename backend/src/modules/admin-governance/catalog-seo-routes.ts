import {
  ARTICLE_DRUG_TAGS,
  ARTICLE_DRUG_TAG_LABELS,
  BATCH_ALERT_STATUSES,
  BPOM_NIE_REGEX,
  BATCH_LOT_REGEX,
  MAX_MEDIA_BYTES,
  PRODUCT_STATUSES,
  articleDrugTagSchema,
  isValidPublicMediaKey,
  resolvePublicMediaUrl,
  validateWeeklyQuotaForClassification,
  weeklyMaxQtyPerAccountSchema,
} from '@clinic-fourteens/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { pool } from '../../db/client.js';
import { sweepBatchExpiryStatuses } from '../../jobs/expiry-sweeps.js';
import { sanitizeAndConvertToWebp } from '../../security/media.js';
import { getWibClock, sanitizeArticleHtml } from '../public-seo/helpers.js';
import {
  checkAdminCsrf,
  formatDateOnly,
  isManagerOrDev,
  parseDateRange,
  parsePagination,
  requireManagerOrDev,
  requireStaff,
  toIsoOrNull,
} from './helpers.js';

const uuidSchema = z.string().uuid();
const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase letters, numbers, and hyphens');
const dateOnlySchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format');

const MAX_PRODUCT_IMAGES = 5;
const PUBLIC_MEDIA_BASENAME_RE = /^[0-9a-f-]+\.webp$/;

function toArticleCoverUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  const name = key.split('/').pop();
  return name && PUBLIC_MEDIA_BASENAME_RE.test(name) ? `/api/public/media/articles/${name}` : null;
}

function toProductImageUrls(keys: unknown): string[] {
  if (!Array.isArray(keys)) return [];
  const urls: string[] = [];
  for (const k of keys) {
    if (typeof k !== 'string') continue;
    if (k.startsWith('medicine-image/') && isValidPublicMediaKey(k)) {
      const resolved = resolvePublicMediaUrl(k);
      if (resolved) urls.push(resolved);
      continue;
    }
    const name = k.split('/').pop();
    if (name && PUBLIC_MEDIA_BASENAME_RE.test(name)) {
      urls.push(`/api/public/media/products/${name}`);
    }
  }
  return urls;
}

/**
 * Computes date + 6 calendar months matching PostgreSQL `date + INTERVAL '6 months'`.
 */
export function addSixCalendarMonths(dateStr: string): string {
  const [yRaw, mRaw, dRaw] = dateStr.split('-').map(Number);
  const year = yRaw ?? 1970;
  const month = mRaw ?? 1;
  const day = dRaw ?? 1;
  const totalMonths = year * 12 + (month - 1) + 6;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDay);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function computeBatchAlertFields(expiryDate: string, todayWib: string) {
  const soonDate = new Date(`${todayWib}T00:00:00.000Z`);
  soonDate.setUTCDate(soonDate.getUTCDate() + 90);
  const soonCutoff = soonDate.toISOString().slice(0, 10);
  if (expiryDate <= todayWib) {
    return {
      alertStatus: 'EXPIRED' as const,
      alertLabel: 'EXPIRED' as const,
      isExpired: true,
      isExpiringSoon: false,
    };
  }
  if (expiryDate <= soonCutoff) {
    return {
      alertStatus: 'EXPIRING_90D' as const,
      alertLabel: 'EXPIRING_SOON' as const,
      isExpired: false,
      isExpiringSoon: true,
    };
  }
  return {
    alertStatus: 'OK' as const,
    alertLabel: 'OK' as const,
    isExpired: false,
    isExpiringSoon: false,
  };
}

interface ParsedMultipartBody {
  fields: Record<string, unknown>;
  files: Buffer[];
}

async function parseJsonOrMultipart(
  req: FastifyRequest,
  reply: FastifyReply,
  maxFiles: number,
): Promise<ParsedMultipartBody | null> {
  if (!req.isMultipart()) {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    return { fields: raw, files: [] };
  }

  const fields: Record<string, unknown> = {};
  const files: Buffer[] = [];
  try {
    const parts = req.parts({
      limits: {
        fileSize: MAX_MEDIA_BYTES,
        files: maxFiles + 1,
      },
    });
    for await (const part of parts) {
      if (part.type === 'file') {
        if (files.length >= maxFiles) {
          part.file.resume();
          reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: `Maximum ${maxFiles} image upload${maxFiles === 1 ? '' : 's'} permitted.`,
          });
          return null;
        }
        const buf = await part.toBuffer();
        if (part.file.truncated || buf.byteLength > MAX_MEDIA_BYTES) {
          reply.code(422).send({
            error: 'INVALID_MEDIA',
            message: 'Each image must be 5 MB or smaller.',
          });
          return null;
        }
        if (buf.byteLength > 0) {
          files.push(buf);
        }
      } else {
        fields[part.fieldname] =
          typeof part.value === 'string' ? part.value : String(part.value ?? '');
      }
    }
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'FST_FILES_LIMIT') {
      reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: `Maximum ${maxFiles} image upload${maxFiles === 1 ? '' : 's'} permitted.`,
      });
      return null;
    }
    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      reply.code(422).send({
        error: 'INVALID_MEDIA',
        message: 'Each image must be 5 MB or smaller.',
      });
      return null;
    }
    reply.code(422).send({
      error: 'VALIDATION_ERROR',
      message: 'Malformed multipart upload payload.',
    });
    return null;
  }

  return { fields, files };
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
}

// ---------------------------------------------------------------------------
// Zod DTOs — Strict BOPLA Allowlists
// ---------------------------------------------------------------------------
const uuidListFieldSchema = z
  .unknown()
  .optional()
  .transform((raw): string[] | undefined => {
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (Array.isArray(raw)) {
      return Array.from(new Set(raw.map((v) => String(v).trim()).filter(Boolean)));
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return [];
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed) as unknown;
          if (!Array.isArray(parsed)) return ['__INVALID__'];
          return Array.from(new Set(parsed.map((v) => String(v).trim()).filter(Boolean)));
        } catch {
          return ['__INVALID__'];
        }
      }
      return Array.from(
        new Set(
          trimmed
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      );
    }
    return ['__INVALID__'];
  })
  .pipe(z.array(uuidSchema).max(20).optional());

const drugCategoryIdsFieldSchema = uuidListFieldSchema;

const articleCreateSchema = z
  .object({
    title: z.string().trim().min(10, 'Title must be 10-140 characters').max(140),
    slug: slugSchema.optional(),
    category: z.string().trim().min(2).max(80),
    metaTitle: z.string().trim().max(160).optional(),
    metaDescription: z.string().trim().max(320).optional(),
    bodyHtml: z.string().trim().min(20, 'Article body must be at least 20 characters').max(100_000),
    status: z.string().trim().optional(),
    drugCategoryIds: drugCategoryIdsFieldSchema,
    articleTag: articleDrugTagSchema.optional(),
  })
  .strict();

const articlePatchSchema = z
  .object({
    title: z.string().trim().min(10).max(140).optional(),
    slug: slugSchema.optional(),
    category: z.string().trim().min(2).max(80).optional(),
    metaTitle: z.string().trim().max(160).optional(),
    metaDescription: z.string().trim().max(320).optional(),
    bodyHtml: z.string().trim().min(20).max(100_000).optional(),
    status: z.string().trim().optional(),
    drugCategoryIds: drugCategoryIdsFieldSchema,
    articleTag: articleDrugTagSchema.optional(),
  })
  .strict();

const articlePublishActionSchema = z
  .object({
    action: z.enum([
      'SUBMIT_FOR_REVIEW',
      'APPROVE_PUBLISH',
      'REQUEST_REVISIONS',
      'UNPUBLISH',
      'ARCHIVE',
    ]),
    reviewerNote: z.string().trim().max(300).optional(),
  })
  .strict();

const clinicalText = z.string().trim().min(3, 'Clinical field must be at least 3 characters').max(2000);

const optionalQuotaFieldSchema = z
  .unknown()
  .optional()
  .transform((raw): number | null | undefined | typeof Number.NaN => {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    if (typeof raw === 'string' && raw.trim() === '') return null;
    const parsed = weeklyMaxQtyPerAccountSchema.safeParse(raw);
    return parsed.success ? parsed.data : Number.NaN;
  })
  .refine(
    (v) => v === undefined || v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 1),
    'Weekly buying quota must be a positive whole number (>= 1).',
  ) as z.ZodType<number | null | undefined>;

const productCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    slug: slugSchema.optional(),
    priceIdr: z.coerce.number().int().positive('Price must be greater than 0 IDR').max(100_000_000),
    categoryId: uuidSchema,
    classificationId: uuidSchema,
    dosageFormId: uuidSchema,
    manufacturerId: uuidSchema,
    recommendedSpecId: z
      .union([uuidSchema, z.literal(''), z.null()])
      .optional()
      .transform((v) => (v ? v : null)),
    responsibleSpecialtyIds: uuidListFieldSchema,
    weeklyMaxQtyPerAccount: optionalQuotaFieldSchema,
    bpomNie: z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        BPOM_NIE_REGEX,
        'BPOM NIE must match the 15-character pattern (e.g., DBL2514000110A1).',
      ),
    bpomIssueDate: dateOnlySchema,
    bpomValidUntil: dateOnlySchema,
    cpobCertRef: z.string().trim().min(4).max(80),
    activeIngredients: z.string().trim().max(2000).default(''),
    indications: z.string().trim().max(2000).default(''),
    targetSymptoms: z.string().trim().max(2000).default(''),
    dosageAdministration: z.string().trim().max(2000).default(''),
    contraindications: z.string().trim().max(2000).default(''),
    sideEffects: z.string().trim().max(2000).default(''),
    storageConditions: z.string().trim().max(2000).default(''),
    status: z.enum(PRODUCT_STATUSES).default('DRAFT'),
  })
  .strict();

const productPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    slug: slugSchema.optional(),
    priceIdr: z.coerce.number().int().positive().max(100_000_000).optional(),
    categoryId: uuidSchema.optional(),
    classificationId: uuidSchema.optional(),
    dosageFormId: uuidSchema.optional(),
    manufacturerId: uuidSchema.optional(),
    recommendedSpecId: z
      .union([uuidSchema, z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v || null)),
    responsibleSpecialtyIds: uuidListFieldSchema,
    weeklyMaxQtyPerAccount: optionalQuotaFieldSchema,
    bpomNie: z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        BPOM_NIE_REGEX,
        'BPOM NIE must match the 15-character pattern (e.g., DBL2514000110A1).',
      )
      .optional(),
    bpomIssueDate: dateOnlySchema.optional(),
    bpomValidUntil: dateOnlySchema.optional(),
    cpobCertRef: z.string().trim().min(4).max(80).optional(),
    activeIngredients: z.string().trim().max(2000).optional(),
    indications: z.string().trim().max(2000).optional(),
    targetSymptoms: z.string().trim().max(2000).optional(),
    dosageAdministration: z.string().trim().max(2000).optional(),
    contraindications: z.string().trim().max(2000).optional(),
    sideEffects: z.string().trim().max(2000).optional(),
    storageConditions: z.string().trim().max(2000).optional(),
    status: z.enum(PRODUCT_STATUSES).optional(),
    keepImageKeys: z.string().optional(),
  })
  .strict();

const batchCreateSchema = z
  .object({
    batchLotCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(BATCH_LOT_REGEX, 'Batch lot code must match LOT-YYYYMM-XXXX.'),
    manufactureDate: dateOnlySchema,
    expiryDate: dateOnlySchema,
    quantity: z.coerce.number().int().min(0).max(1_000_000),
  })
  .strict();

const batchPatchSchema = z
  .object({
    batchLotCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(BATCH_LOT_REGEX, 'Batch lot code must match LOT-YYYYMM-XXXX.')
      .optional(),
    manufactureDate: dateOnlySchema.optional(),
    expiryDate: dateOnlySchema.optional(),
    quantity: z.coerce.number().int().min(0).max(1_000_000).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

function validateClinicalFieldsComplete(fields: {
  activeIngredients: string;
  indications: string;
  targetSymptoms: string;
  dosageAdministration: string;
  contraindications: string;
  sideEffects: string;
  storageConditions: string;
}): string[] {
  const missing: string[] = [];
  const entries: Array<[string, string]> = [
    ['activeIngredients', fields.activeIngredients],
    ['indications', fields.indications],
    ['targetSymptoms', fields.targetSymptoms],
    ['dosageAdministration', fields.dosageAdministration],
    ['contraindications', fields.contraindications],
    ['sideEffects', fields.sideEffects],
    ['storageConditions', fields.storageConditions],
  ];
  for (const [label, value] of entries) {
    if (!clinicalText.safeParse(value).success) {
      missing.push(label);
    }
  }
  return missing;
}

export async function adminCatalogSeoRoutes(app: FastifyInstance) {
  const prefix = '/api/ops';
  const storage = createMediaStorageAdapter();

  // =========================================================================
  // FR-64: 2B SEO Health Articles Editorial Gate
  // =========================================================================
  app.get(`${prefix}/articles`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as {
      status?: string;
      category?: string;
      q?: string;
      search?: string;
      from?: string;
      to?: string;
      page?: string;
      pageSize?: string;
    };
    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const { fromIso, toExclusiveIso } = parseDateRange(query.from, query.to);
    const searchText = (query.q ?? query.search ?? '').trim();

    const conditions: string[] = [];
    const values: unknown[] = [];

    if (query.status && query.status !== 'ALL') {
      const statuses = query.status
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'UNPUBLISHED', 'ARCHIVED'].includes(s));
      if (statuses.length > 0) {
        values.push(statuses);
        conditions.push(`a.status = ANY($${values.length}::article_status_enum[])`);
      }
    }
    if (query.category && query.category !== 'ALL') {
      values.push(query.category.trim());
      conditions.push(`a.category = $${values.length}`);
    }
    if (searchText) {
      values.push(`%${searchText}%`);
      conditions.push(
        `(a.title ILIKE $${values.length} OR a.slug ILIKE $${values.length} OR a.category ILIKE $${values.length})`,
      );
    }
    if (fromIso) {
      values.push(fromIso);
      conditions.push(`a.updated_at >= $${values.length}::timestamptz`);
    }
    if (toExclusiveIso) {
      values.push(toExclusiveIso);
      conditions.push(`a.updated_at < $${values.length}::timestamptz`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const listValues = [...values, pageSize, offset];

    const [kpiRes, countRes, listRes, catRes, availDrugCatsRes] = await Promise.all([
      pool.query<{
        published: string;
        pending_review: string;
        draft: string;
        archived: string;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'PUBLISHED')::text AS published,
           COUNT(*) FILTER (WHERE status = 'PENDING_REVIEW')::text AS pending_review,
           COUNT(*) FILTER (WHERE status = 'DRAFT')::text AS draft,
           COUNT(*) FILTER (WHERE status = 'ARCHIVED')::text AS archived
         FROM seo_articles`,
      ),
      pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM seo_articles a ${whereClause}`,
        values,
      ),
      pool.query<{
        id: string;
        slug: string;
        title: string;
        category: string;
        meta_title: string | null;
        meta_description: string | null;
        cover_webp_key: string | null;
        status: string;
        reviewer_note: string | null;
        published_at: string | Date | null;
        created_at: string | Date;
        updated_at: string | Date;
        author_name: string;
        reviewer_name: string | null;
      }>(
        `SELECT
           a.id, a.slug, a.title, a.category, a.meta_title, a.meta_description,
           a.cover_webp_key, a.status, a.reviewer_note, a.published_at,
           a.created_at, a.updated_at,
           au.full_name AS author_name,
           ru.full_name AS reviewer_name
         FROM seo_articles a
         JOIN users au ON au.id = a.author_id
         LEFT JOIN users ru ON ru.id = a.reviewer_id
         ${whereClause}
         ORDER BY a.updated_at DESC, a.id DESC
         LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
        listValues,
      ),
      pool.query<{ category: string }>(
        `SELECT DISTINCT category FROM seo_articles ORDER BY category ASC`,
      ),
      pool.query<{ id: string; slug: string; name: string }>(
        `SELECT id, slug, name FROM medicine_categories WHERE is_active = true ORDER BY name ASC`,
      ),
    ]);

    const articleIds = listRes.rows.map((r) => r.id);
    const linksByArticle = new Map<
      string,
      Array<{ categoryId: string; slug: string; name: string; articleTag: string }>
    >();
    if (articleIds.length > 0) {
      const linksRes = await pool.query<{
        article_id: string;
        category_id: string;
        slug: string;
        name: string;
        article_tag: string;
      }>(
        `SELECT adc.article_id, adc.category_id, mc.slug, mc.name, adc.article_tag
         FROM article_drug_categories adc
         JOIN medicine_categories mc ON mc.id = adc.category_id
         WHERE adc.article_id = ANY($1::uuid[])
         ORDER BY mc.name ASC`,
        [articleIds],
      );
      for (const link of linksRes.rows) {
        const arr = linksByArticle.get(link.article_id) ?? [];
        arr.push({
          categoryId: link.category_id,
          slug: link.slug,
          name: link.name,
          articleTag: link.article_tag,
        });
        linksByArticle.set(link.article_id, arr);
      }
    }

    const kpi = kpiRes.rows[0];
    return reply.code(200).send({
      kpis: {
        publishedArticles: Number(kpi?.published ?? 0),
        pendingReview: Number(kpi?.pending_review ?? 0),
        openDrafts: Number(kpi?.draft ?? 0),
        archived: Number(kpi?.archived ?? 0),
      },
      categories: catRes.rows.map((r) => r.category),
      availableDrugCategories: availDrugCatsRes.rows,
      availableArticleTags: ARTICLE_DRUG_TAGS.map((code) => ({
        code,
        label: ARTICLE_DRUG_TAG_LABELS[code],
      })),
      pagination: { page, pageSize, total: Number(countRes.rows[0]?.total ?? 0) },
      items: listRes.rows.map((a) => {
        const links = linksByArticle.get(a.id) ?? [];
        return {
          id: a.id,
          slug: a.slug,
          title: a.title,
          category: a.category,
          metaTitle: a.meta_title ?? '',
          metaDescription: a.meta_description ?? '',
          coverImageUrl: toArticleCoverUrl(a.cover_webp_key),
          status: a.status,
          reviewerNote: a.reviewer_note,
          authorName: a.author_name,
          reviewerName: a.reviewer_name,
          articleTag: links[0]?.articleTag ?? 'DISEASE_TOPIC',
          drugCategories: links,
          publishedAt: toIsoOrNull(a.published_at),
          updatedAt: new Date(a.updated_at).toISOString(),
          updatedAtWib: getWibClock(new Date(a.updated_at)).timestampLabel,
        };
      }),
    });
  });

  app.get(`${prefix}/articles/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Article not found.' });
    }

    const res = await pool.query<{
      id: string;
      slug: string;
      title: string;
      category: string;
      meta_title: string | null;
      meta_description: string | null;
      body_sanitized_html: string;
      cover_webp_key: string | null;
      status: string;
      author_id: string;
      author_name: string;
      reviewer_id: string | null;
      reviewer_name: string | null;
      reviewer_note: string | null;
      published_at: string | Date | null;
      created_at: string | Date;
      updated_at: string | Date;
    }>(
      `SELECT
         a.id, a.slug, a.title, a.category, a.meta_title, a.meta_description,
         a.body_sanitized_html, a.cover_webp_key, a.status,
         a.author_id, au.full_name AS author_name,
         a.reviewer_id, ru.full_name AS reviewer_name,
         a.reviewer_note, a.published_at, a.created_at, a.updated_at
       FROM seo_articles a
       JOIN users au ON au.id = a.author_id
       LEFT JOIN users ru ON ru.id = a.reviewer_id
       WHERE a.id = $1
       LIMIT 1`,
      [idParsed.data],
    );

    const a = res.rows[0];
    if (!a) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Article not found.' });
    }

    const linksRes = await pool.query<{
      category_id: string;
      slug: string;
      name: string;
      article_tag: string;
    }>(
      `SELECT adc.category_id, mc.slug, mc.name, adc.article_tag
       FROM article_drug_categories adc
       JOIN medicine_categories mc ON mc.id = adc.category_id
       WHERE adc.article_id = $1
       ORDER BY mc.name ASC`,
      [a.id],
    );
    const drugCategories = linksRes.rows.map((l) => ({
      categoryId: l.category_id,
      slug: l.slug,
      name: l.name,
      articleTag: l.article_tag,
    }));

    return reply.code(200).send({
      article: {
        id: a.id,
        slug: a.slug,
        title: a.title,
        category: a.category,
        metaTitle: a.meta_title ?? '',
        metaDescription: a.meta_description ?? '',
        bodyHtml: sanitizeArticleHtml(a.body_sanitized_html),
        coverImageUrl: toArticleCoverUrl(a.cover_webp_key),
        status: a.status,
        authorId: a.author_id,
        authorName: a.author_name,
        reviewerId: a.reviewer_id,
        reviewerName: a.reviewer_name,
        reviewerNote: a.reviewer_note,
        articleTag: drugCategories[0]?.articleTag ?? 'DISEASE_TOPIC',
        drugCategories,
        publishedAt: toIsoOrNull(a.published_at),
        createdAt: new Date(a.created_at).toISOString(),
        updatedAt: new Date(a.updated_at).toISOString(),
        updatedAtWib: getWibClock(new Date(a.updated_at)).timestampLabel,
      },
    });
  });

  app.post(`${prefix}/articles`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const multipart = await parseJsonOrMultipart(req, reply, 1);
    if (!multipart) return;

    const parsed = articleCreateSchema.safeParse(multipart.fields);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid article payload.',
      });
    }

    // BOPLA enforcement: newly created articles are strictly DRAFT
    if (parsed.data.status !== undefined && parsed.data.status.toUpperCase() !== 'DRAFT') {
      const requested = parsed.data.status.toUpperCase();
      if (
        !isManagerOrDev(ctx.role) &&
        ['PUBLISHED', 'UNPUBLISHED', 'ARCHIVED'].includes(requested)
      ) {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Only Admin Manager or Developer may publish, unpublish, or archive articles.',
        });
      }
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'New articles must be created with status DRAFT and submitted for review.',
      });
    }

    const sanitizedHtml = sanitizeArticleHtml(parsed.data.bodyHtml);
    if (sanitizedHtml.replace(/<[^>]+>/g, '').trim().length < 5) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Article body contains no valid editorial text after HTML sanitization.',
      });
    }

    const slug = parsed.data.slug ?? slugify(parsed.data.title);
    if (!slugSchema.safeParse(slug).success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Unable to derive a valid URL slug from the title.',
      });
    }

    let coverKey: string | null = null;
    if (multipart.files[0]) {
      try {
        const webpBuf = await sanitizeAndConvertToWebp(multipart.files[0]);
        coverKey = storage.generateArticleCoverKey();
        await storage.putObject(coverKey, webpBuf);
      } catch (err) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: err instanceof Error ? err.message : 'Invalid cover image.',
        });
      }
    }

    const drugCategoryIds = parsed.data.drugCategoryIds ?? [];
    const articleTag = parsed.data.articleTag ?? 'DISEASE_TOPIC';

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (drugCategoryIds.length > 0) {
        const catCheck = await client.query<{ id: string }>(
          `SELECT id FROM medicine_categories WHERE id = ANY($1::uuid[])`,
          [drugCategoryIds],
        );
        if (catCheck.rows.length !== drugCategoryIds.length) {
          await client.query('ROLLBACK');
          if (coverKey) await storage.deleteObject(coverKey);
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'One or more selected drug categories do not exist.',
          });
        }
      }

      const insRes = await client.query<{ id: string; created_at: string | Date }>(
        `INSERT INTO seo_articles (
           slug, title, category, meta_title, meta_description,
           body_sanitized_html, cover_webp_key, status, author_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'DRAFT',$8)
         RETURNING id, created_at`,
        [
          slug,
          parsed.data.title,
          parsed.data.category,
          parsed.data.metaTitle ?? parsed.data.title,
          parsed.data.metaDescription ?? '',
          sanitizedHtml,
          coverKey,
          ctx.userId,
        ],
      );
      const row = insRes.rows[0]!;

      for (const catId of drugCategoryIds) {
        await client.query(
          `INSERT INTO article_drug_categories (article_id, category_id, article_tag)
           VALUES ($1, $2::uuid, $3)
           ON CONFLICT (article_id, category_id) DO UPDATE SET article_tag = EXCLUDED.article_tag`,
          [row.id, catId, articleTag],
        );
      }

      const linkedCatsRes =
        drugCategoryIds.length > 0
          ? await client.query<{
              category_id: string;
              slug: string;
              name: string;
              article_tag: string;
            }>(
              `SELECT adc.category_id, mc.slug, mc.name, adc.article_tag
               FROM article_drug_categories adc
               JOIN medicine_categories mc ON mc.id = adc.category_id
               WHERE adc.article_id = $1
               ORDER BY mc.name ASC`,
              [row.id],
            )
          : { rows: [] };

      await client.query(
        `INSERT INTO seo_articles_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'ARTICLE_CREATED','SUCCESS',NULL,$4::jsonb,$5::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          row.id,
          JSON.stringify({
            slug,
            title: parsed.data.title,
            category: parsed.data.category,
            status: 'DRAFT',
            articleTag,
            drugCategoryIds,
          }),
          JSON.stringify({ hasCoverImage: Boolean(coverKey), drugCategoryCount: drugCategoryIds.length }),
        ],
      );
      await client.query('COMMIT');

      return reply.code(201).send({
        article: {
          id: row.id,
          slug,
          title: parsed.data.title,
          category: parsed.data.category,
          metaTitle: parsed.data.metaTitle ?? parsed.data.title,
          metaDescription: parsed.data.metaDescription ?? '',
          bodyHtml: sanitizedHtml,
          coverImageUrl: toArticleCoverUrl(coverKey),
          status: 'DRAFT',
          articleTag,
          drugCategories: linkedCatsRes.rows.map((l) => ({
            categoryId: l.category_id,
            slug: l.slug,
            name: l.name,
            articleTag: l.article_tag,
          })),
          createdAt: new Date(row.created_at).toISOString(),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      if (coverKey) await storage.deleteObject(coverKey);
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'An article with this URL slug already exists.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch(`${prefix}/articles/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Article not found.' });
    }

    const multipart = await parseJsonOrMultipart(req, reply, 1);
    if (!multipart) return;

    const parsed = articlePatchSchema.safeParse(multipart.fields);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid article update payload.',
      });
    }

    // Strict BOPLA editorial status guard on PATCH
    if (parsed.data.status !== undefined) {
      const requested = parsed.data.status.toUpperCase();
      if (
        !isManagerOrDev(ctx.role) &&
        ['PUBLISHED', 'UNPUBLISHED', 'ARCHIVED'].includes(requested)
      ) {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Basic Admin cannot publish, unpublish, or archive SEO articles.',
        });
      }
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Use the publish-action endpoint to change editorial workflow status.',
      });
    }

    let newCoverKey: string | null = null;
    if (multipart.files[0]) {
      try {
        const webpBuf = await sanitizeAndConvertToWebp(multipart.files[0]);
        newCoverKey = storage.generateArticleCoverKey();
        await storage.putObject(newCoverKey, webpBuf);
      } catch (err) {
        return reply.code(422).send({
          error: 'INVALID_MEDIA',
          message: err instanceof Error ? err.message : 'Invalid cover image.',
        });
      }
    }

    const client = await pool.connect();
    let oldCoverKey: string | null = null;
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        slug: string;
        title: string;
        category: string;
        meta_title: string | null;
        meta_description: string | null;
        body_sanitized_html: string;
        cover_webp_key: string | null;
        status: string;
      }>(`SELECT * FROM seo_articles WHERE id = $1 FOR UPDATE`, [idParsed.data]);
      const current = curRes.rows[0];
      if (!current) {
        await client.query('ROLLBACK');
        if (newCoverKey) await storage.deleteObject(newCoverKey);
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Article not found.' });
      }

      if (
        !isManagerOrDev(ctx.role) &&
        !['DRAFT', 'PENDING_REVIEW'].includes(current.status)
      ) {
        await client.query('ROLLBACK');
        if (newCoverKey) await storage.deleteObject(newCoverKey);
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Basic Admin may only edit DRAFT or PENDING_REVIEW articles.',
        });
      }

      const nextTitle = parsed.data.title ?? current.title;
      const nextSlug = parsed.data.slug ?? current.slug;
      const nextCategory = parsed.data.category ?? current.category;
      const nextMetaTitle = parsed.data.metaTitle ?? current.meta_title ?? nextTitle;
      const nextMetaDesc = parsed.data.metaDescription ?? current.meta_description ?? '';
      const nextBodyHtml = sanitizeArticleHtml(
        parsed.data.bodyHtml ?? current.body_sanitized_html,
      );
      if (parsed.data.drugCategoryIds !== undefined && parsed.data.drugCategoryIds.length > 0) {
        const catCheck = await client.query<{ id: string }>(
          `SELECT id FROM medicine_categories WHERE id = ANY($1::uuid[])`,
          [parsed.data.drugCategoryIds],
        );
        if (catCheck.rows.length !== parsed.data.drugCategoryIds.length) {
          await client.query('ROLLBACK');
          if (newCoverKey) await storage.deleteObject(newCoverKey);
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'One or more selected drug categories do not exist.',
          });
        }
      }

      oldCoverKey = newCoverKey ? current.cover_webp_key : null;
      const finalCoverKey = newCoverKey ?? current.cover_webp_key;

      await client.query(
        `UPDATE seo_articles
         SET slug = $2, title = $3, category = $4, meta_title = $5,
             meta_description = $6, body_sanitized_html = $7, cover_webp_key = $8,
             updated_at = now()
         WHERE id = $1`,
        [
          current.id,
          nextSlug,
          nextTitle,
          nextCategory,
          nextMetaTitle,
          nextMetaDesc,
          nextBodyHtml,
          finalCoverKey,
        ],
      );

      if (parsed.data.drugCategoryIds !== undefined) {
        const prevTagRes = await client.query<{ article_tag: string }>(
          `SELECT article_tag FROM article_drug_categories WHERE article_id = $1 LIMIT 1`,
          [current.id],
        );
        const nextTag = parsed.data.articleTag ?? prevTagRes.rows[0]?.article_tag ?? 'DISEASE_TOPIC';
        await client.query(`DELETE FROM article_drug_categories WHERE article_id = $1`, [current.id]);
        for (const catId of parsed.data.drugCategoryIds) {
          await client.query(
            `INSERT INTO article_drug_categories (article_id, category_id, article_tag)
             VALUES ($1, $2::uuid, $3)`,
            [current.id, catId, nextTag],
          );
        }
      } else if (parsed.data.articleTag !== undefined) {
        await client.query(
          `UPDATE article_drug_categories SET article_tag = $2 WHERE article_id = $1`,
          [current.id, parsed.data.articleTag],
        );
      }

      const linkedCatsRes = await client.query<{
        category_id: string;
        slug: string;
        name: string;
        article_tag: string;
      }>(
        `SELECT adc.category_id, mc.slug, mc.name, adc.article_tag
         FROM article_drug_categories adc
         JOIN medicine_categories mc ON mc.id = adc.category_id
         WHERE adc.article_id = $1
         ORDER BY mc.name ASC`,
        [current.id],
      );
      const finalDrugCategories = linkedCatsRes.rows.map((l) => ({
        categoryId: l.category_id,
        slug: l.slug,
        name: l.name,
        articleTag: l.article_tag,
      }));
      const finalArticleTag =
        parsed.data.articleTag ?? finalDrugCategories[0]?.articleTag ?? 'DISEASE_TOPIC';

      await client.query(
        `INSERT INTO seo_articles_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'ARTICLE_UPDATED','SUCCESS',$4::jsonb,$5::jsonb,$6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          current.id,
          JSON.stringify({
            slug: current.slug,
            title: current.title,
            category: current.category,
            status: current.status,
          }),
          JSON.stringify({
            slug: nextSlug,
            title: nextTitle,
            category: nextCategory,
            status: current.status,
            articleTag: finalArticleTag,
            drugCategoryIds: finalDrugCategories.map((d) => d.categoryId),
          }),
          JSON.stringify({
            coverReplaced: Boolean(newCoverKey),
            drugCategoryCount: finalDrugCategories.length,
          }),
        ],
      );

      await client.query('COMMIT');
      if (oldCoverKey) await storage.deleteObject(oldCoverKey);

      return reply.code(200).send({
        article: {
          id: current.id,
          slug: nextSlug,
          title: nextTitle,
          category: nextCategory,
          metaTitle: nextMetaTitle,
          metaDescription: nextMetaDesc,
          bodyHtml: nextBodyHtml,
          coverImageUrl: toArticleCoverUrl(finalCoverKey),
          status: current.status,
          articleTag: finalArticleTag,
          drugCategories: finalDrugCategories,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      if (newCoverKey) await storage.deleteObject(newCoverKey);
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'An article with this URL slug already exists.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.post(`${prefix}/articles/:id/publish-action`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Article not found.' });
    }

    const parsed = articlePublishActionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid publish action.',
      });
    }

    const { action, reviewerNote } = parsed.data;
    if (action !== 'SUBMIT_FOR_REVIEW' && !isManagerOrDev(ctx.role)) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only Admin Manager or Developer may approve, revise, unpublish, or archive articles.',
      });
    }

    if (action === 'REQUEST_REVISIONS' && (!reviewerNote || reviewerNote.trim().length < 5)) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Provide a reviewer note (at least 5 characters) when requesting revisions.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        slug: string;
        title: string;
        status: string;
        published_at: string | Date | null;
      }>(
        `SELECT id, slug, title, status, published_at FROM seo_articles WHERE id = $1 FOR UPDATE`,
        [idParsed.data],
      );
      const current = curRes.rows[0];
      if (!current) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Article not found.' });
      }

      let nextStatus = current.status;
      let auditAction = '';
      if (action === 'SUBMIT_FOR_REVIEW') {
        if (current.status !== 'DRAFT') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'Only DRAFT articles can be submitted for review.',
          });
        }
        nextStatus = 'PENDING_REVIEW';
        auditAction = 'ARTICLE_SUBMITTED_FOR_REVIEW';
      } else if (action === 'APPROVE_PUBLISH') {
        if (!['PENDING_REVIEW', 'DRAFT', 'UNPUBLISHED'].includes(current.status)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Cannot publish an article in status ${current.status}.`,
          });
        }
        nextStatus = 'PUBLISHED';
        auditAction = 'ARTICLE_PUBLISHED';
      } else if (action === 'REQUEST_REVISIONS') {
        if (current.status !== 'PENDING_REVIEW') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'Only PENDING_REVIEW articles can be returned for revisions.',
          });
        }
        nextStatus = 'DRAFT';
        auditAction = 'ARTICLE_REVISIONS_REQUESTED';
      } else if (action === 'UNPUBLISH') {
        if (current.status !== 'PUBLISHED') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'Only PUBLISHED articles can be unpublished.',
          });
        }
        nextStatus = 'UNPUBLISHED';
        auditAction = 'ARTICLE_UNPUBLISHED';
      } else {
        nextStatus = 'ARCHIVED';
        auditAction = 'ARTICLE_ARCHIVED';
      }

      const setReviewer = action !== 'SUBMIT_FOR_REVIEW';
      const updRes = await client.query<{ published_at: string | Date | null }>(
        `UPDATE seo_articles
         SET status = $2::article_status_enum,
             reviewer_id = CASE WHEN $3 THEN $4 ELSE reviewer_id END,
             reviewer_note = CASE WHEN $5::text IS NOT NULL THEN $5 ELSE reviewer_note END,
             published_at = CASE WHEN $2 = 'PUBLISHED' AND published_at IS NULL THEN now() ELSE published_at END,
             updated_at = now()
         WHERE id = $1
         RETURNING published_at`,
        [
          current.id,
          nextStatus,
          setReviewer,
          ctx.userId,
          reviewerNote?.trim() ?? null,
        ],
      );

      if (action === 'SUBMIT_FOR_REVIEW') {
        const managersRes = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE role IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
        );
        for (const mgr of managersRes.rows) {
          await client.query(
            `INSERT INTO notifications (user_id, category, title, body, target_url)
             VALUES ($1, 'Approvals', $2, $3, $4)`,
            [
              mgr.id,
              `SEO Article Pending Review`,
              `"${current.title}" was submitted for editorial approval.`,
              '/articles',
            ],
          );
        }
      }

      await client.query(
        `INSERT INTO seo_articles_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,$4,'SUCCESS',$5::jsonb,$6::jsonb,$7::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          current.id,
          auditAction,
          JSON.stringify({ status: current.status }),
          JSON.stringify({ status: nextStatus, reviewerNote: reviewerNote?.trim() ?? null }),
          JSON.stringify({ slug: current.slug, action }),
        ],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        article: {
          id: current.id,
          slug: current.slug,
          status: nextStatus,
          publishedAt: toIsoOrNull(updRes.rows[0]?.published_at),
          reviewerNote: reviewerNote?.trim() ?? null,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // FR-65 & FR-66: Products, BPOM/CPOB & Batch/Lot Management
  // =========================================================================
  app.get(`${prefix}/products`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    await sweepBatchExpiryStatuses();
    const todayWib = getWibClock().dateIso;
    const query = req.query as {
      status?: string;
      category?: string;
      drugClassification?: string;
      expiringSoon?: string;
      lowStock?: string;
      q?: string;
      search?: string;
      page?: string;
      pageSize?: string;
    };
    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const searchText = (query.q ?? query.search ?? '').trim();

    const conditions: string[] = [];
    const values: unknown[] = [todayWib];

    if (query.status && query.status !== 'ALL' && PRODUCT_STATUSES.includes(query.status as (typeof PRODUCT_STATUSES)[number])) {
      values.push(query.status);
      conditions.push(`p.status = $${values.length}::product_status_enum`);
    }
    if (query.category && query.category !== 'ALL') {
      values.push(query.category.trim());
      conditions.push(`c.slug = $${values.length}`);
    }
    if (query.drugClassification && query.drugClassification !== 'ALL') {
      values.push(query.drugClassification.trim().toUpperCase());
      conditions.push(`dc.code = $${values.length}::drug_class_enum`);
    }
    if (query.expiringSoon === 'true') {
      conditions.push(
        `EXISTS (SELECT 1 FROM product_batches eb WHERE eb.product_id = p.id AND eb.quantity > 0 AND eb.alert_status = 'EXPIRING_90D')`,
      );
    }
    if (query.lowStock === 'true') {
      conditions.push(
        `COALESCE((SELECT SUM(lb.quantity - lb.reserved_quantity) FROM product_batches lb WHERE lb.product_id = p.id AND lb.expiry_date > $1::date), 0) <= 30`,
      );
    }
    if (searchText) {
      values.push(`%${searchText}%`);
      conditions.push(
        `(p.name ILIKE $${values.length} OR p.bpom_nie ILIKE $${values.length} OR p.slug ILIKE $${values.length} OR m.company_name ILIKE $${values.length})`,
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countWhereClause =
      conditions.length > 0
        ? `WHERE ($1::date IS NOT NULL) AND ${conditions.join(' AND ')}`
        : `WHERE ($1::date IS NOT NULL)`;
    const countValues = [...values];
    const listValues = [...values, pageSize, offset];

    const [kpiRes, countRes, listRes] = await Promise.all([
      pool.query<{
        published_skus: string;
        low_stock_batches: string;
        expiring_90d: string;
        obat_keras_skus: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM products WHERE status = 'PUBLISHED')::text AS published_skus,
           (SELECT COUNT(*) FROM product_batches WHERE expiry_date > $1::date AND (quantity - reserved_quantity) <= 30)::text AS low_stock_batches,
           (SELECT COUNT(*) FROM product_batches WHERE quantity > 0 AND alert_status = 'EXPIRING_90D')::text AS expiring_90d,
           (SELECT COUNT(*) FROM products p JOIN drug_classifications dc ON dc.id = p.classification_id WHERE dc.code = 'OBAT_KERAS')::text AS obat_keras_skus`,
        [todayWib],
      ),
      pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM products p
         JOIN medicine_categories c ON c.id = p.category_id
         JOIN drug_classifications dc ON dc.id = p.classification_id
         JOIN manufacturers m ON m.id = p.manufacturer_id
         ${countWhereClause}`,
        countValues,
      ),
      pool.query<{
        id: string;
        slug: string;
        name: string;
        price_idr: string;
        bpom_nie: string;
        cpob_cert_ref: string;
        image_media_keys: string[];
        status: string;
        category_id: string;
        category_name: string;
        category_slug: string;
        classification_id: string;
        class_code: string;
        class_label: string;
        dosage_form_id: string;
        dosage_form_name: string;
        manufacturer_id: string;
        manufacturer_name: string;
        available_stock: string;
        weekly_max_qty_per_account: number | null;
        expiring_batch_count: string;
        expired_batch_count: string;
        updated_at: string | Date;
      }>(
        `SELECT
           p.id, p.slug, p.name, p.price_idr::text, p.bpom_nie, p.cpob_cert_ref,
           p.image_media_keys, p.status, p.weekly_max_qty_per_account,
           p.category_id, c.name AS category_name, c.slug AS category_slug,
           p.classification_id, dc.code AS class_code, dc.display_name AS class_label,
           p.dosage_form_id, df.name AS dosage_form_name,
           p.manufacturer_id, m.company_name AS manufacturer_name,
           COALESCE(fefo.available_stock, 0)::text AS available_stock,
           COALESCE(fefo.expiring_count, 0)::text AS expiring_batch_count,
           COALESCE(fefo.expired_count, 0)::text AS expired_batch_count,
           p.updated_at
         FROM products p
         JOIN medicine_categories c ON c.id = p.category_id
         JOIN drug_classifications dc ON dc.id = p.classification_id
         JOIN dosage_forms df ON df.id = p.dosage_form_id
         JOIN manufacturers m ON m.id = p.manufacturer_id
         LEFT JOIN LATERAL (
           SELECT
             SUM(CASE WHEN b.expiry_date > $1::date THEN (b.quantity - b.reserved_quantity) ELSE 0 END) AS available_stock,
             COUNT(*) FILTER (WHERE b.quantity > 0 AND b.alert_status = 'EXPIRING_90D') AS expiring_count,
             COUNT(*) FILTER (WHERE b.alert_status = 'EXPIRED') AS expired_count
           FROM product_batches b
           WHERE b.product_id = p.id
         ) fefo ON true
         ${whereClause}
         ORDER BY p.updated_at DESC, p.name ASC
         LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
        listValues,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    return reply.code(200).send({
      kpis: {
        publishedSkus: Number(kpi?.published_skus ?? 0),
        lowStockBatches: Number(kpi?.low_stock_batches ?? 0),
        expiring90d: Number(kpi?.expiring_90d ?? 0),
        obatKerasSkus: Number(kpi?.obat_keras_skus ?? 0),
      },
      pagination: { page, pageSize, total: Number(countRes.rows[0]?.total ?? 0) },
      items: listRes.rows.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        priceIdr: Number(p.price_idr),
        bpomNie: p.bpom_nie.trim(),
        cpobCertRef: p.cpob_cert_ref,
        imageUrls: toProductImageUrls(p.image_media_keys),
        status: p.status,
        category: { id: p.category_id, name: p.category_name, slug: p.category_slug },
        classification: { id: p.classification_id, code: p.class_code, label: p.class_label },
        dosageForm: { id: p.dosage_form_id, name: p.dosage_form_name },
        manufacturer: { id: p.manufacturer_id, companyName: p.manufacturer_name },
        availableFefoStock: Number(p.available_stock),
        weeklyMaxQtyPerAccount: p.weekly_max_qty_per_account,
        expiringBatchCount: Number(p.expiring_batch_count),
        expiredBatchCount: Number(p.expired_batch_count),
        updatedAt: new Date(p.updated_at).toISOString(),
        updatedAtWib: getWibClock(new Date(p.updated_at)).timestampLabel,
      })),
    });
  });

  app.get(`${prefix}/products/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
    }

    await sweepBatchExpiryStatuses();
    const todayWib = getWibClock().dateIso;

    const [prodRes, batchRes, specLinksRes] = await Promise.all([
      pool.query<{
        id: string;
        slug: string;
        name: string;
        price_idr: string;
        category_id: string;
        classification_id: string;
        class_code: string;
        class_label: string;
        dosage_form_id: string;
        manufacturer_id: string;
        manufacturer_name: string;
        recommended_spec_id: string | null;
        bpom_nie: string;
        bpom_issue_date: string | Date;
        bpom_valid_until: string | Date;
        cpob_cert_ref: string;
        active_ingredients: string;
        indications: string;
        target_symptoms: string;
        dosage_administration: string;
        contraindications: string;
        side_effects: string;
        storage_conditions: string;
        image_media_keys: string[];
        status: string;
        weekly_max_qty_per_account: number | null;
        updated_at: string | Date;
      }>(
        `SELECT p.*, dc.code AS class_code, dc.display_name AS class_label, m.company_name AS manufacturer_name
         FROM products p
         JOIN drug_classifications dc ON dc.id = p.classification_id
         JOIN manufacturers m ON m.id = p.manufacturer_id
         WHERE p.id = $1
         LIMIT 1`,
        [idParsed.data],
      ),
      pool.query<{
        id: string;
        batch_lot_code: string;
        manufacture_date: string | Date;
        expiry_date: string | Date;
        quantity: number;
        reserved_quantity: number;
        alert_status: (typeof BATCH_ALERT_STATUSES)[number];
        updated_at: string | Date;
      }>(
        `SELECT id, batch_lot_code, manufacture_date, expiry_date, quantity, reserved_quantity, alert_status, updated_at
         FROM product_batches
         WHERE product_id = $1
         ORDER BY expiry_date ASC, id ASC`,
        [idParsed.data],
      ),
      pool.query<{ specialty_id: string }>(
        `SELECT ps.specialty_id
         FROM product_specialties ps
         JOIN doctor_specializations ds ON ds.id = ps.specialty_id
         WHERE ps.product_id = $1
         ORDER BY ds.name ASC`,
        [idParsed.data],
      ),
    ]);

    const p = prodRes.rows[0];
    if (!p) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
    }

    const batches = batchRes.rows.map((b) => {
      const exp = formatDateOnly(b.expiry_date);
      const alertInfo = computeBatchAlertFields(exp, todayWib);
      return {
        id: b.id,
        batchLotCode: b.batch_lot_code,
        manufactureDate: formatDateOnly(b.manufacture_date),
        expiryDate: exp,
        quantity: b.quantity,
        reservedQuantity: b.reserved_quantity,
        availableQuantity: alertInfo.isExpired ? 0 : Math.max(0, b.quantity - b.reserved_quantity),
        alertStatus: b.alert_status,
        alertLabel: alertInfo.alertLabel,
        isExpiringSoon: alertInfo.isExpiringSoon,
        isExpired: alertInfo.isExpired,
        updatedAt: new Date(b.updated_at).toISOString(),
      };
    });

    const availableFefoStock = batches.reduce((sum, b) => sum + b.availableQuantity, 0);

    return reply.code(200).send({
      product: {
        id: p.id,
        slug: p.slug,
        name: p.name,
        priceIdr: Number(p.price_idr),
        categoryId: p.category_id,
        classificationId: p.classification_id,
        classificationCode: p.class_code,
        classificationLabel: p.class_label,
        dosageFormId: p.dosage_form_id,
        manufacturerId: p.manufacturer_id,
        manufacturerName: p.manufacturer_name,
        recommendedSpecId: p.recommended_spec_id,
        responsibleSpecialtyIds: specLinksRes.rows.map((r) => r.specialty_id),
        bpomNie: p.bpom_nie.trim(),
        bpomIssueDate: formatDateOnly(p.bpom_issue_date),
        bpomValidUntil: formatDateOnly(p.bpom_valid_until),
        cpobCertRef: p.cpob_cert_ref,
        activeIngredients: p.active_ingredients,
        indications: p.indications,
        targetSymptoms: p.target_symptoms,
        dosageAdministration: p.dosage_administration,
        contraindications: p.contraindications,
        sideEffects: p.side_effects,
        storageConditions: p.storage_conditions,
        imageMediaKeys: Array.isArray(p.image_media_keys) ? p.image_media_keys : [],
        imageUrls: toProductImageUrls(p.image_media_keys),
        status: p.status,
        weeklyMaxQtyPerAccount: p.weekly_max_qty_per_account,
        availableFefoStock,
        batches,
      },
    });
  });

  app.post(`${prefix}/products`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const multipart = await parseJsonOrMultipart(req, reply, MAX_PRODUCT_IMAGES);
    if (!multipart) return;

    const parsed = productCreateSchema.safeParse(multipart.fields);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid product payload.',
      });
    }

    const d = parsed.data;
    if (d.bpomValidUntil < d.bpomIssueDate) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'BPOM valid-until date must be on or after the issue date.',
      });
    }

    if (d.status === 'PUBLISHED') {
      const missingClinical = validateClinicalFieldsComplete(d);
      if (missingClinical.length > 0) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: `All 7 clinical fields are required before publishing. Missing: ${missingClinical.join(', ')}.`,
        });
      }
    }

    // Verify active Master Data references
    const [catRes, clsRes, formRes, mfgRes, specRes] = await Promise.all([
      pool.query<{ id: string }>(
        `SELECT id FROM medicine_categories WHERE id = $1 AND is_active = true`,
        [d.categoryId],
      ),
      pool.query<{ id: string; code: string }>(`SELECT id, code FROM drug_classifications WHERE id = $1`, [
        d.classificationId,
      ]),
      pool.query<{ id: string }>(
        `SELECT id FROM dosage_forms WHERE id = $1 AND is_active = true`,
        [d.dosageFormId],
      ),
      pool.query<{ id: string }>(
        `SELECT id FROM manufacturers WHERE id = $1 AND is_active = true`,
        [d.manufacturerId],
      ),
      d.recommendedSpecId
        ? pool.query<{ id: string }>(
            `SELECT id FROM doctor_specializations WHERE id = $1 AND is_active = true`,
            [d.recommendedSpecId],
          )
        : Promise.resolve({ rows: [{ id: 'skip' }] }),
    ]);

    if (!catRes.rows[0] || !clsRes.rows[0] || !formRes.rows[0] || !mfgRes.rows[0] || !specRes.rows[0]) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'One or more Master Data references are invalid or inactive.',
      });
    }

    const quotaCheck = validateWeeklyQuotaForClassification(
      clsRes.rows[0].code,
      d.weeklyMaxQtyPerAccount,
    );
    if (!quotaCheck.ok) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: quotaCheck.message,
      });
    }
    const weeklyMaxQtyPerAccount = quotaCheck.value;

    const responsibleSpecialtyIds = d.responsibleSpecialtyIds;
    if (responsibleSpecialtyIds && responsibleSpecialtyIds.length > 0) {
      const checkSpecs = await pool.query<{ id: string }>(
        `SELECT id FROM doctor_specializations WHERE id = ANY($1::uuid[]) AND is_active = true`,
        [responsibleSpecialtyIds],
      );
      if (checkSpecs.rows.length !== responsibleSpecialtyIds.length) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'One or more selected responsible specialties do not exist or are inactive.',
        });
      }
    }

    const effectiveRecommendedSpecId =
      d.recommendedSpecId ?? (responsibleSpecialtyIds?.[0] ?? null);

    const slug = d.slug ?? slugify(d.name);
    if (!slugSchema.safeParse(slug).success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Unable to derive a valid product slug.',
      });
    }

    const uploadedKeys: string[] = [];
    try {
      for (const fileBuf of multipart.files) {
        const webpBuf = await sanitizeAndConvertToWebp(fileBuf);
        const key = storage.generateProductImageKey();
        await storage.putObject(key, webpBuf);
        uploadedKeys.push(key);
      }
    } catch (err) {
      for (const k of uploadedKeys) await storage.deleteObject(k);
      return reply.code(422).send({
        error: 'INVALID_MEDIA',
        message: err instanceof Error ? err.message : 'Invalid product image.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const insRes = await client.query<{ id: string }>(
        `INSERT INTO products (
           slug, name, price_idr, category_id, classification_id, dosage_form_id,
           manufacturer_id, recommended_spec_id, bpom_nie, bpom_issue_date, bpom_valid_until,
           cpob_cert_ref, active_ingredients, indications, target_symptoms,
           dosage_administration, contraindications, side_effects, storage_conditions,
           image_media_keys, status, weekly_max_qty_per_account
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21::product_status_enum,$22)
         RETURNING id`,
        [
          slug,
          d.name,
          d.priceIdr,
          d.categoryId,
          d.classificationId,
          d.dosageFormId,
          d.manufacturerId,
          effectiveRecommendedSpecId,
          d.bpomNie,
          d.bpomIssueDate,
          d.bpomValidUntil,
          d.cpobCertRef,
          d.activeIngredients,
          d.indications,
          d.targetSymptoms,
          d.dosageAdministration,
          d.contraindications,
          d.sideEffects,
          d.storageConditions,
          JSON.stringify(uploadedKeys),
          d.status,
          weeklyMaxQtyPerAccount,
        ],
      );
      const productId = insRes.rows[0]!.id;
      const specialtyIdsToPersist =
        responsibleSpecialtyIds ?? (effectiveRecommendedSpecId ? [effectiveRecommendedSpecId] : []);
      for (const specId of specialtyIdsToPersist) {
        await client.query(
          `INSERT INTO product_specialties (product_id, specialty_id)
           VALUES ($1, $2::uuid)
           ON CONFLICT (product_id, specialty_id) DO NOTHING`,
          [productId, specId],
        );
      }
      await client.query(
        `INSERT INTO products_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'PRODUCT_CREATED','SUCCESS',NULL,$4::jsonb,$5::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          productId,
          JSON.stringify({
            name: d.name,
            slug,
            bpomNie: d.bpomNie,
            status: d.status,
            priceIdr: d.priceIdr,
            weeklyMaxQtyPerAccount,
            responsibleSpecialtyCount: specialtyIdsToPersist.length,
          }),
          JSON.stringify({ uploadedImageCount: uploadedKeys.length }),
        ],
      );
      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
         VALUES ($1,$2,$3,'PRODUCT_SPECIALTIES_SET','SUCCESS',$4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          productId,
          JSON.stringify({ specialtyIds: specialtyIdsToPersist }),
        ],
      );
      await client.query('COMMIT');

      return reply.code(201).send({
        product: {
          id: productId,
          slug,
          name: d.name,
          bpomNie: d.bpomNie,
          cpobCertRef: d.cpobCertRef,
          priceIdr: d.priceIdr,
          status: d.status,
          weeklyMaxQtyPerAccount,
          responsibleSpecialtyIds: specialtyIdsToPersist,
          imageUrls: toProductImageUrls(uploadedKeys),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      for (const k of uploadedKeys) await storage.deleteObject(k);
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'A product with this slug or BPOM NIE already exists.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch(`${prefix}/products/:id`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
    }

    const multipart = await parseJsonOrMultipart(req, reply, MAX_PRODUCT_IMAGES);
    if (!multipart) return;

    const parsed = productPatchSchema.safeParse(multipart.fields);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid product update payload.',
      });
    }

    const uploadedKeys: string[] = [];
    try {
      for (const fileBuf of multipart.files) {
        const webpBuf = await sanitizeAndConvertToWebp(fileBuf);
        const key = storage.generateProductImageKey();
        await storage.putObject(key, webpBuf);
        uploadedKeys.push(key);
      }
    } catch (err) {
      for (const k of uploadedKeys) await storage.deleteObject(k);
      return reply.code(422).send({
        error: 'INVALID_MEDIA',
        message: err instanceof Error ? err.message : 'Invalid product image.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        slug: string;
        name: string;
        price_idr: string;
        category_id: string;
        classification_id: string;
        dosage_form_id: string;
        manufacturer_id: string;
        recommended_spec_id: string | null;
        bpom_nie: string;
        bpom_issue_date: string | Date;
        bpom_valid_until: string | Date;
        cpob_cert_ref: string;
        active_ingredients: string;
        indications: string;
        target_symptoms: string;
        dosage_administration: string;
        contraindications: string;
        side_effects: string;
        storage_conditions: string;
        image_media_keys: string[];
        status: string;
        weekly_max_qty_per_account: number | null;
      }>(`SELECT * FROM products WHERE id = $1 FOR UPDATE`, [idParsed.data]);

      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        for (const k of uploadedKeys) await storage.deleteObject(k);
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
      }

      const d = parsed.data;
      const targetClassId = d.classificationId ?? cur.classification_id;
      const targetClassRes = await client.query<{ code: string }>(
        `SELECT code FROM drug_classifications WHERE id = $1`,
        [targetClassId],
      );
      if (!targetClassRes.rows[0]) {
        await client.query('ROLLBACK');
        for (const k of uploadedKeys) await storage.deleteObject(k);
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Selected drug classification does not exist.',
        });
      }
      const targetClassCode = targetClassRes.rows[0].code;
      let nextWeeklyQuota: number | null;
      if (targetClassCode === 'OBAT_BEBAS_TERBATAS') {
        const candidateQuota =
          d.weeklyMaxQtyPerAccount !== undefined
            ? d.weeklyMaxQtyPerAccount
            : cur.weekly_max_qty_per_account;
        const quotaCheck = validateWeeklyQuotaForClassification(targetClassCode, candidateQuota);
        if (!quotaCheck.ok) {
          await client.query('ROLLBACK');
          for (const k of uploadedKeys) await storage.deleteObject(k);
          return reply.code(422).send({ error: 'VALIDATION_ERROR', message: quotaCheck.message });
        }
        nextWeeklyQuota = quotaCheck.value;
      } else {
        if (d.weeklyMaxQtyPerAccount !== undefined && d.weeklyMaxQtyPerAccount !== null) {
          await client.query('ROLLBACK');
          for (const k of uploadedKeys) await storage.deleteObject(k);
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Weekly buying quota applies only to Obat Bebas Terbatas products.',
          });
        }
        nextWeeklyQuota = null;
      }
      if (d.responsibleSpecialtyIds !== undefined && d.responsibleSpecialtyIds.length > 0) {
        const checkSpecs = await client.query<{ id: string }>(
          `SELECT id FROM doctor_specializations WHERE id = ANY($1::uuid[]) AND is_active = true`,
          [d.responsibleSpecialtyIds],
        );
        if (checkSpecs.rows.length !== d.responsibleSpecialtyIds.length) {
          await client.query('ROLLBACK');
          for (const k of uploadedKeys) await storage.deleteObject(k);
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'One or more selected responsible specialties do not exist or are inactive.',
          });
        }
      }

      const next = {
        name: d.name ?? cur.name,
        slug: d.slug ?? cur.slug,
        priceIdr: d.priceIdr ?? Number(cur.price_idr),
        categoryId: d.categoryId ?? cur.category_id,
        classificationId: d.classificationId ?? cur.classification_id,
        dosageFormId: d.dosageFormId ?? cur.dosage_form_id,
        manufacturerId: d.manufacturerId ?? cur.manufacturer_id,
        recommendedSpecId:
          d.recommendedSpecId !== undefined
            ? d.recommendedSpecId
            : d.responsibleSpecialtyIds !== undefined
              ? (d.responsibleSpecialtyIds[0] ?? null)
              : cur.recommended_spec_id,
        bpomNie: d.bpomNie ?? cur.bpom_nie.trim(),
        bpomIssueDate: d.bpomIssueDate ?? formatDateOnly(cur.bpom_issue_date),
        bpomValidUntil: d.bpomValidUntil ?? formatDateOnly(cur.bpom_valid_until),
        cpobCertRef: d.cpobCertRef ?? cur.cpob_cert_ref,
        activeIngredients: d.activeIngredients ?? cur.active_ingredients,
        indications: d.indications ?? cur.indications,
        targetSymptoms: d.targetSymptoms ?? cur.target_symptoms,
        dosageAdministration: d.dosageAdministration ?? cur.dosage_administration,
        contraindications: d.contraindications ?? cur.contraindications,
        sideEffects: d.sideEffects ?? cur.side_effects,
        storageConditions: d.storageConditions ?? cur.storage_conditions,
        status: d.status ?? cur.status,
        weeklyMaxQtyPerAccount: nextWeeklyQuota,
      };

      if (next.bpomValidUntil < next.bpomIssueDate) {
        await client.query('ROLLBACK');
        for (const k of uploadedKeys) await storage.deleteObject(k);
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'BPOM valid-until date must be on or after the issue date.',
        });
      }

      if (next.status === 'PUBLISHED') {
        const missing = validateClinicalFieldsComplete(next);
        if (missing.length > 0) {
          await client.query('ROLLBACK');
          for (const k of uploadedKeys) await storage.deleteObject(k);
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: `All 7 clinical fields are required before publishing. Missing: ${missing.join(', ')}.`,
          });
        }
      }

      const existingKeys = Array.isArray(cur.image_media_keys) ? cur.image_media_keys : [];
      let retainedKeys = existingKeys;
      if (d.keepImageKeys !== undefined) {
        try {
          const parsedKeys = JSON.parse(d.keepImageKeys) as unknown;
          if (Array.isArray(parsedKeys)) {
            retainedKeys = existingKeys.filter((k) => parsedKeys.includes(k));
          }
        } catch {
          retainedKeys = existingKeys;
        }
      }
      const finalKeys = [...retainedKeys, ...uploadedKeys].slice(0, MAX_PRODUCT_IMAGES);
      const removedKeys = existingKeys.filter((k) => !finalKeys.includes(k));

      await client.query(
        `UPDATE products
         SET slug = $2, name = $3, price_idr = $4, category_id = $5,
             classification_id = $6, dosage_form_id = $7, manufacturer_id = $8,
             recommended_spec_id = $9, bpom_nie = $10, bpom_issue_date = $11,
             bpom_valid_until = $12, cpob_cert_ref = $13, active_ingredients = $14,
             indications = $15, target_symptoms = $16, dosage_administration = $17,
             contraindications = $18, side_effects = $19, storage_conditions = $20,
             image_media_keys = $21::jsonb, status = $22::product_status_enum,
             weekly_max_qty_per_account = $23,
             updated_at = now()
         WHERE id = $1`,
        [
          cur.id,
          next.slug,
          next.name,
          next.priceIdr,
          next.categoryId,
          next.classificationId,
          next.dosageFormId,
          next.manufacturerId,
          next.recommendedSpecId,
          next.bpomNie,
          next.bpomIssueDate,
          next.bpomValidUntil,
          next.cpobCertRef,
          next.activeIngredients,
          next.indications,
          next.targetSymptoms,
          next.dosageAdministration,
          next.contraindications,
          next.sideEffects,
          next.storageConditions,
          JSON.stringify(finalKeys),
          next.status,
          next.weeklyMaxQtyPerAccount,
        ],
      );

      if (d.responsibleSpecialtyIds !== undefined) {
        await client.query(`DELETE FROM product_specialties WHERE product_id = $1`, [cur.id]);
        for (const specId of d.responsibleSpecialtyIds) {
          await client.query(
            `INSERT INTO product_specialties (product_id, specialty_id)
             VALUES ($1, $2::uuid)
             ON CONFLICT (product_id, specialty_id) DO NOTHING`,
            [cur.id, specId],
          );
        }
        await client.query(
          `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
           VALUES ($1,$2,$3,'PRODUCT_SPECIALTIES_UPDATED','SUCCESS',$4::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            cur.id,
            JSON.stringify({ specialtyIds: d.responsibleSpecialtyIds }),
          ],
        );
      }

      await client.query(
        `INSERT INTO products_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'PRODUCT_UPDATED','SUCCESS',$4::jsonb,$5::jsonb,$6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          JSON.stringify({
            name: cur.name,
            bpomNie: cur.bpom_nie.trim(),
            priceIdr: Number(cur.price_idr),
            status: cur.status,
            weeklyMaxQtyPerAccount: cur.weekly_max_qty_per_account,
          }),
          JSON.stringify({
            name: next.name,
            bpomNie: next.bpomNie,
            priceIdr: next.priceIdr,
            status: next.status,
            weeklyMaxQtyPerAccount: next.weeklyMaxQtyPerAccount,
            ...(d.responsibleSpecialtyIds !== undefined
              ? { responsibleSpecialtyCount: d.responsibleSpecialtyIds.length }
              : {}),
          }),
          JSON.stringify({ imageCount: finalKeys.length }),
        ],
      );

      const finalSpecsRes =
        d.responsibleSpecialtyIds !== undefined
          ? { rows: d.responsibleSpecialtyIds.map((id) => ({ specialty_id: id })) }
          : await client.query<{ specialty_id: string }>(
              `SELECT specialty_id FROM product_specialties WHERE product_id = $1`,
              [cur.id],
            );

      await client.query('COMMIT');
      for (const k of removedKeys) await storage.deleteObject(k);

      return reply.code(200).send({
        product: {
          id: cur.id,
          slug: next.slug,
          name: next.name,
          bpomNie: next.bpomNie,
          priceIdr: next.priceIdr,
          status: next.status,
          weeklyMaxQtyPerAccount: next.weeklyMaxQtyPerAccount,
          responsibleSpecialtyIds: finalSpecsRes.rows.map((r) => r.specialty_id),
          imageUrls: toProductImageUrls(finalKeys),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      for (const k of uploadedKeys) await storage.deleteObject(k);
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'A product with this slug or BPOM NIE already exists.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.post(`${prefix}/products/:id/batches`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
    }

    const parsed = batchCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid batch payload.',
      });
    }

    const { batchLotCode, manufactureDate, expiryDate, quantity } = parsed.data;
    const minExpiry = addSixCalendarMonths(manufactureDate);
    if (expiryDate < minExpiry) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: `Expiry date must be at least 6 calendar months after manufacture date (minimum ${minExpiry}).`,
      });
    }

    const todayWib = getWibClock().dateIso;
    const alertInfo = computeBatchAlertFields(expiryDate, todayWib);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const prodRes = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM products WHERE id = $1 FOR UPDATE`,
        [idParsed.data],
      );
      if (!prodRes.rows[0]) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
      }

      const insRes = await client.query<{ id: string }>(
        `INSERT INTO product_batches (
           product_id, batch_lot_code, manufacture_date, expiry_date, quantity, alert_status
         ) VALUES ($1,$2,$3::date,$4::date,$5,$6::batch_alert_enum)
         RETURNING id`,
        [idParsed.data, batchLotCode, manufactureDate, expiryDate, quantity, alertInfo.alertStatus],
      );
      const batchId = insRes.rows[0]!.id;

      await client.query(
        `INSERT INTO products_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'BATCH_CREATED','SUCCESS',NULL,$4::jsonb,$5::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          idParsed.data,
          JSON.stringify({
            batchId,
            batchLotCode,
            manufactureDate,
            expiryDate,
            quantity,
            alertStatus: alertInfo.alertStatus,
          }),
          JSON.stringify({ batchLotCode }),
        ],
      );

      await client.query('COMMIT');
      if (alertInfo.isExpiringSoon || alertInfo.isExpired) {
        await sweepBatchExpiryStatuses();
      }

      return reply.code(201).send({
        batch: {
          id: batchId,
          productId: idParsed.data,
          batchLotCode,
          manufactureDate,
          expiryDate,
          quantity,
          reservedQuantity: 0,
          availableQuantity: alertInfo.isExpired ? 0 : quantity,
          alertStatus: alertInfo.alertStatus,
          alertLabel: alertInfo.alertLabel,
          isExpiringSoon: alertInfo.isExpiringSoon,
          isExpired: alertInfo.isExpired,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: `Batch lot ${batchLotCode} already exists for this product.`,
        });
      }
      if (pgCode === '23514') {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Batch violates shelf-life (>= 6 months) or quantity constraints.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch(`${prefix}/products/:id/batches/:batchId`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const params = req.params as { id?: string; batchId?: string };
    const prodIdParsed = uuidSchema.safeParse(params.id);
    const batchIdParsed = uuidSchema.safeParse(params.batchId);
    if (!prodIdParsed.success || !batchIdParsed.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Batch not found.' });
    }

    const parsed = batchPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid batch update payload.',
      });
    }

    // BASIC_ADMIN restricted strictly to operational stock quantity adjustments
    const d = parsed.data;
    if (
      !isManagerOrDev(ctx.role) &&
      (d.batchLotCode !== undefined ||
        d.manufactureDate !== undefined ||
        d.expiryDate !== undefined)
    ) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only Admin Manager or Developer may modify batch lot codes or dates.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        product_id: string;
        batch_lot_code: string;
        manufacture_date: string | Date;
        expiry_date: string | Date;
        quantity: number;
        reserved_quantity: number;
        alert_status: string;
      }>(
        `SELECT * FROM product_batches WHERE id = $1 AND product_id = $2 FOR UPDATE`,
        [batchIdParsed.data, prodIdParsed.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Batch not found.' });
      }

      const nextLot = d.batchLotCode ?? cur.batch_lot_code;
      const nextMfg = d.manufactureDate ?? formatDateOnly(cur.manufacture_date);
      const nextExp = d.expiryDate ?? formatDateOnly(cur.expiry_date);
      const nextQty = d.quantity ?? cur.quantity;

      if (nextQty < cur.reserved_quantity) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CONFLICT',
          message: `Quantity cannot be lower than currently reserved quantity (${cur.reserved_quantity}).`,
        });
      }

      const minExpiry = addSixCalendarMonths(nextMfg);
      if (nextExp < minExpiry) {
        await client.query('ROLLBACK');
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: `Expiry date must be at least 6 calendar months after manufacture date (minimum ${minExpiry}).`,
        });
      }

      const todayWib = getWibClock().dateIso;
      const alertInfo = computeBatchAlertFields(nextExp, todayWib);

      await client.query(
        `UPDATE product_batches
         SET batch_lot_code = $2, manufacture_date = $3::date, expiry_date = $4::date,
             quantity = $5, alert_status = $6::batch_alert_enum, updated_at = now()
         WHERE id = $1`,
        [cur.id, nextLot, nextMfg, nextExp, nextQty, alertInfo.alertStatus],
      );

      await client.query(
        `INSERT INTO products_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1,$2,$3,'BATCH_UPDATED','SUCCESS',$4::jsonb,$5::jsonb,$6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          prodIdParsed.data,
          JSON.stringify({
            batchId: cur.id,
            batchLotCode: cur.batch_lot_code,
            manufactureDate: formatDateOnly(cur.manufacture_date),
            expiryDate: formatDateOnly(cur.expiry_date),
            quantity: cur.quantity,
            alertStatus: cur.alert_status,
          }),
          JSON.stringify({
            batchId: cur.id,
            batchLotCode: nextLot,
            manufactureDate: nextMfg,
            expiryDate: nextExp,
            quantity: nextQty,
            alertStatus: alertInfo.alertStatus,
          }),
          JSON.stringify({ batchLotCode: nextLot }),
        ],
      );

      await client.query('COMMIT');
      await sweepBatchExpiryStatuses();

      return reply.code(200).send({
        batch: {
          id: cur.id,
          productId: prodIdParsed.data,
          batchLotCode: nextLot,
          manufactureDate: nextMfg,
          expiryDate: nextExp,
          quantity: nextQty,
          reservedQuantity: cur.reserved_quantity,
          availableQuantity: alertInfo.isExpired ? 0 : Math.max(0, nextQty - cur.reserved_quantity),
          alertStatus: alertInfo.alertStatus,
          alertLabel: alertInfo.alertLabel,
          isExpiringSoon: alertInfo.isExpiringSoon,
          isExpired: alertInfo.isExpired,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'Another batch with this lot code already exists for this product.',
        });
      }
      throw err;
    } finally {
      client.release();
    }
  });
}
