import fs from 'node:fs/promises';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  ARTICLE_DRUG_TAGS,
  ARTICLE_DRUG_TAG_LABELS,
  escapeLikePattern,
  isValidPublicMediaKey,
  publicArticlesQuerySchema,
  publicArticleWritersQuerySchema,
  publicDoctorsQuerySchema,
  resolvePublicMediaUrl,
} from '@clinic-fourteens/shared';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import {
  isStaffRole,
  loadSessionContext,
} from '../auth-identity/helpers.js';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { ACTIVE_LIVE_CHAT_STATUSES } from '../live-chat/helpers.js';
import {
  buildDoctorPricing,
  loadDiscountMaps,
  type DiscountMaps,
} from './consultation-discounts.js';
import {
  computeDoctorAvailability,
  estimateReadingTimeMinutes,
  FAQ_TOPICS,
  getWibClock,
  MAX_ACTIVE_DOCTOR_CHATS,
  resolveSafeMediaPath,
  sanitizeArticleHtml,
  signCredentialToken,
  verifyCredentialToken,
  type CredentialType,
} from './helpers.js';

const slugSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const uuidSchema = z.string().uuid();

const faqQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  topic: z.string().trim().max(80).optional(),
});

const credentialTokenQuerySchema = z.object({
  token: z.string().min(1).max(256).optional(),
});

function sendUniformNotFound(reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store, private');
  reply.header('Referrer-Policy', 'no-referrer');
  return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found' });
}

interface DoctorDbRow {
  id: string;
  full_name: string;
  bio: string | null;
  specialization_id: string;
  specialization_slug: string;
  specialization_name: string;
  general_chat_fee_idr: string;
  obat_keras_chat_fee_idr: string;
  appointment_fee_idr: string;
  str_number: string;
  sip_number: string;
  sip_expiry_date: string | Date;
  availability_status: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
  show_online_indicator: boolean;
  break_blocked: boolean;
  active_chat_count: string | number;
  updated_at: string | Date;
}

function formatDateOnly(value: string | Date): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function serializeDoctorSummary(
  row: DoctorDbRow,
  now: Date,
  options: {
    isAuthenticated: boolean;
    discountMaps: DiscountMaps;
    isFollowingOnline?: boolean;
  },
) {
  const activeChatCount = Number(row.active_chat_count ?? 0);
  const avail = computeDoctorAvailability({
    storedStatus: row.availability_status,
    activeChatCount,
    breakBlocked: row.break_blocked,
    now,
  });

  // Strict privacy invariant (Wave rc1-6 Item #19):
  // - Visitors NEVER receive online status, active chat count, or notify state.
  // - Authenticated patients ONLY see online status when show_online_indicator=true.
  const canRevealOnline = options.isAuthenticated && Boolean(row.show_online_indicator);
  const { pricing, hasDiscount } = buildDoctorPricing(
    {
      doctorId: row.id,
      specialtyId: row.specialization_id,
      appointmentFeeIdr: row.appointment_fee_idr,
      obatKerasChatFeeIdr: row.obat_keras_chat_fee_idr,
      generalChatFeeIdr: row.general_chat_fee_idr,
    },
    options.discountMaps,
  );

  return {
    id: row.id,
    fullName: row.full_name,
    bio: row.bio ?? '',
    specialization: {
      slug: row.specialization_slug,
      name: row.specialization_name,
    },
    generalChatFeeIdr: String(row.general_chat_fee_idr),
    obatKerasChatFeeIdr: String(row.obat_keras_chat_fee_idr),
    appointmentFeeIdr: String(row.appointment_fee_idr),
    pricing,
    hasDiscount,
    availabilityStatus: canRevealOnline ? avail.status : null,
    onlineBadgeVisible: canRevealOnline,
    notifyEnabled: canRevealOnline,
    isFollowingOnline: canRevealOnline ? Boolean(options.isFollowingOnline) : false,
    activeChatCount: canRevealOnline ? activeChatCount : null,
    maxActiveChats: MAX_ACTIVE_DOCTOR_CHATS,
    inBreakWindow: avail.inBreakWindow,
    isRegularHours: avail.isRegularHours,
    regularHoursWib: '09:00-16:00 WIB',
    strVerified: true,
    sipVerified: true,
  };
}

const PUBLIC_MEDIA_KEY_RE = /^[0-9a-f-]+\.webp$/;

function toArticleCoverUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  const name = key.split('/').pop();
  return name && PUBLIC_MEDIA_KEY_RE.test(name) ? `/api/public/media/articles/${name}` : null;
}

export async function publicSeoRoutes(app: FastifyInstance) {
  const storage = createMediaStorageAdapter();
  // 1. GET /api/public/landing
  app.get('/api/public/landing', async (_req, reply) => {
    const now = new Date();
    const todayWib = getWibClock(now).dateIso;

    const [categoriesRes, otcProductsRes, doctorsRes, articlesRes] = await Promise.all([
      pool.query<{ id: string; slug: string; name: string; description: string | null }>(
        `SELECT id, slug, name, description
         FROM medicine_categories
         WHERE is_active = true
         ORDER BY name ASC
         LIMIT 6`,
      ),
      pool.query<{
        id: string;
        slug: string;
        name: string;
        price_idr: string;
        bpom_nie: string;
        cpob_cert_ref: string;
        avg_rating: string;
        review_count: number;
        category_slug: string;
        category_name: string;
        class_code: 'OBAT_BEBAS' | 'OBAT_BEBAS_TERBATAS' | 'OBAT_KERAS';
        class_label: string;
        dosage_form: string;
        manufacturer_name: string;
        available_stock: string;
        earliest_lot: string | null;
        earliest_expiry: string | Date | null;
        image_media_keys: string[];
      }>(
        `SELECT
           p.id, p.slug, p.name, p.price_idr::text, p.bpom_nie, p.cpob_cert_ref,
           p.avg_rating::text, p.review_count, p.image_media_keys,
           c.slug AS category_slug, c.name AS category_name,
           dc.code AS class_code, dc.display_name AS class_label,
           df.name AS dosage_form,
           m.company_name AS manufacturer_name,
           COALESCE(fefo.available_stock, 0)::text AS available_stock,
           fefo.earliest_lot,
           fefo.earliest_expiry
         FROM products p
         JOIN medicine_categories c ON c.id = p.category_id
         JOIN drug_classifications dc ON dc.id = p.classification_id
         JOIN dosage_forms df ON df.id = p.dosage_form_id
         JOIN manufacturers m ON m.id = p.manufacturer_id
         LEFT JOIN LATERAL (
           SELECT
             SUM(b.quantity - b.reserved_quantity) AS available_stock,
             (ARRAY_AGG(b.batch_lot_code ORDER BY b.expiry_date ASC, b.id ASC))[1] AS earliest_lot,
             MIN(b.expiry_date) AS earliest_expiry
           FROM product_batches b
           WHERE b.product_id = p.id
             AND b.expiry_date > $1::date
             AND (b.quantity - b.reserved_quantity) > 0
         ) fefo ON true
         WHERE p.status = 'PUBLISHED'
           AND dc.code IN ('OBAT_BEBAS', 'OBAT_BEBAS_TERBATAS')
         ORDER BY p.avg_rating DESC, p.review_count DESC, p.name ASC
         LIMIT 6`,
        [todayWib],
      ),
      pool.query<DoctorDbRow>(
        `SELECT
           u.id, u.full_name, dp.bio,
           dp.specialization_id,
           ds.slug AS specialization_slug, ds.name AS specialization_name,
           dp.general_chat_fee_idr::text, dp.obat_keras_chat_fee_idr::text,
           dp.appointment_fee_idr::text, dp.str_number, dp.sip_number,
           dp.sip_expiry_date, dp.availability_status, dp.show_online_indicator, dp.break_blocked,
           dp.updated_at,
           COUNT(cs.id) FILTER (
             WHERE cs.status = ANY($1::chat_status_enum[])
           )::int AS active_chat_count
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         LEFT JOIN consultation_sessions cs ON cs.doctor_id = dp.user_id
         WHERE u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         GROUP BY u.id, u.full_name, dp.bio, dp.specialization_id, ds.slug, ds.name,
                  dp.general_chat_fee_idr, dp.obat_keras_chat_fee_idr,
                  dp.appointment_fee_idr, dp.str_number, dp.sip_number,
                  dp.sip_expiry_date, dp.availability_status, dp.show_online_indicator, dp.break_blocked,
                  dp.updated_at
         ORDER BY dp.str_number ASC
         LIMIT 5`,
        [[...ACTIVE_LIVE_CHAT_STATUSES]],
      ),
      pool.query<{
        id: string;
        slug: string;
        title: string;
        category: string;
        meta_description: string | null;
        body_sanitized_html: string;
        cover_webp_key: string | null;
        published_at: string | Date | null;
        author_name: string;
      }>(
        `SELECT
           a.id, a.slug, a.title, a.category, a.meta_description,
           a.body_sanitized_html, a.cover_webp_key, a.published_at,
           u.full_name AS author_name
         FROM seo_articles a
         JOIN users u ON u.id = a.author_id
         WHERE a.status = 'PUBLISHED'
         ORDER BY a.published_at DESC NULLS LAST, a.updated_at DESC
         LIMIT 4`,
      ),
    ]);

    return reply.code(200).send({
      categories: categoriesRes.rows.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        description: c.description ?? '',
      })),
      otcProducts: otcProductsRes.rows.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        priceIdr: String(p.price_idr),
        bpomNie: p.bpom_nie.trim(),
        cpobCertRef: p.cpob_cert_ref,
        avgRating: Number(p.avg_rating),
        reviewCount: p.review_count,
        category: { slug: p.category_slug, name: p.category_name },
        classification: { code: p.class_code, label: p.class_label },
        dosageForm: p.dosage_form,
        manufacturerName: p.manufacturer_name,
        availableStock: Number(p.available_stock),
        earliestLotCode: p.earliest_lot,
        earliestExpiryDate: p.earliest_expiry ? formatDateOnly(p.earliest_expiry) : null,
        imageUrls: Array.isArray(p.image_media_keys)
          ? p.image_media_keys
              .filter((k): k is string => typeof k === 'string' && isValidPublicMediaKey(k))
              .map((k) => resolvePublicMediaUrl(k))
              .filter((u): u is string => Boolean(u))
          : [],
      })),
      doctors: await (async () => {
        const authCtx = await loadSessionContext(_req);
        const maps = await loadDiscountMaps(pool, {
          doctorIds: doctorsRes.rows.map((d) => d.id),
          specialtyIds: doctorsRes.rows.map((d) => d.specialization_id),
        });
        return doctorsRes.rows.map((d) =>
          serializeDoctorSummary(d, now, {
            isAuthenticated: Boolean(authCtx),
            discountMaps: maps,
          }),
        );
      })(),
      articles: articlesRes.rows.map((a) => ({
        id: a.id,
        slug: a.slug,
        title: a.title,
        category: a.category,
        excerpt: a.meta_description ?? '',
        coverImageUrl: toArticleCoverUrl(a.cover_webp_key),
        publishedAt: a.published_at ? new Date(a.published_at).toISOString() : null,
        readingTimeMinutes: estimateReadingTimeMinutes(a.body_sanitized_html),
        authorName: a.author_name,
      })),
      generatedAtWib: getWibClock(now).timestampLabel,
    });
  });

  // 2. GET /api/public/faq
  app.get('/api/public/faq', async (req, reply) => {
    const parsed = faqQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid FAQ query parameters' });
    }

    const q = parsed.data.q?.trim() ?? '';
    const topic = parsed.data.topic?.trim() ?? '';
    const conditions: string[] = ['is_published = true'];
    const values: unknown[] = [];

    if (topic && topic.toLowerCase() !== 'all') {
      values.push(topic);
      conditions.push(`topic = $${values.length}`);
    }
    if (q) {
      values.push(`%${q}%`);
      conditions.push(`(question ILIKE $${values.length} OR answer ILIKE $${values.length} OR topic ILIKE $${values.length})`);
    }

    const result = await pool.query<{
      id: string;
      slug: string;
      topic: string;
      question: string;
      answer: string;
      sort_order: number;
    }>(
      `SELECT id, slug, topic, question, answer, sort_order
       FROM faq_entries
       WHERE ${conditions.join(' AND ')}
       ORDER BY sort_order ASC, question ASC`,
      values,
    );

    return reply.code(200).send({
      topics: [...FAQ_TOPICS],
      items: result.rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        topic: r.topic,
        question: r.question,
        answer: r.answer,
      })),
    });
  });

  // 3. GET /api/public/nav-taxonomy (live DB dropdown links for storefront navbar)
  app.get('/api/public/nav-taxonomy', async (_req, reply) => {
    const [drugCatsRes, specsRes, articleCatsRes] = await Promise.all([
      pool.query<{ slug: string; name: string }>(
        `SELECT slug, name FROM medicine_categories WHERE is_active = true ORDER BY name ASC LIMIT 24`,
      ),
      pool.query<{ slug: string; name: string }>(
        `SELECT slug, name FROM doctor_specializations WHERE is_active = true ORDER BY name ASC LIMIT 24`,
      ),
      pool.query<{ category: string }>(
        `SELECT DISTINCT category FROM seo_articles WHERE status = 'PUBLISHED' ORDER BY category ASC LIMIT 24`,
      ),
    ]);

    return reply.code(200).send({
      drugCategories: drugCatsRes.rows,
      doctorSpecialties: specsRes.rows,
      articleCategories: articleCatsRes.rows.map((r) => r.category),
      articleTags: ARTICLE_DRUG_TAGS.map((code) => ({
        code,
        label: ARTICLE_DRUG_TAG_LABELS[code],
      })),
    });
  });

  // 3b. GET /api/public/articles/writers (live writer search facet for Health Articles filter)
  app.get('/api/public/articles/writers', async (req, reply) => {
    const parsed = publicArticleWritersQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid writer search parameter' });
    }
    const q = parsed.data.q?.trim() ?? '';
    const values: unknown[] = [];
    let searchSql = '';
    if (q) {
      values.push(`%${escapeLikePattern(q)}%`);
      searchSql = `AND u.full_name ILIKE $${values.length} ESCAPE '\\'`;
    }

    const res = await pool.query<{ id: string; full_name: string }>(
      `SELECT DISTINCT u.id, u.full_name
       FROM seo_articles a
       JOIN users u ON u.id = a.author_id
       WHERE a.status = 'PUBLISHED' ${searchSql}
       ORDER BY u.full_name ASC
       LIMIT ${q ? 8 : 30}`,
      values,
    );

    return reply.code(200).send({
      items: res.rows.map((r) => ({ id: r.id, fullName: r.full_name })),
    });
  });

  // 4. GET /api/public/articles
  app.get('/api/public/articles', async (req, reply) => {
    const parsed = publicArticlesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid articles query parameters' });
    }

    const { page, pageSize, drugCategory, tag, writer } = parsed.data;
    const category = parsed.data.category?.trim() ?? '';
    const q = parsed.data.q?.trim() ?? '';
    const writerQ = parsed.data.writerQ?.trim() ?? '';
    const conditions: string[] = [`a.status = 'PUBLISHED'`];
    const values: unknown[] = [];

    if (category && category.toLowerCase() !== 'all') {
      values.push(category);
      conditions.push(`a.category = $${values.length}`);
    }
    if (q) {
      values.push(`%${q}%`);
      conditions.push(
        `(a.title ILIKE $${values.length} OR COALESCE(a.meta_description, '') ILIKE $${values.length} OR a.category ILIKE $${values.length})`,
      );
    }
    if (writer && writer.length > 0) {
      values.push(writer);
      conditions.push(`a.author_id = ANY($${values.length}::uuid[])`);
    }
    if ((drugCategory && drugCategory.length > 0) || (tag && tag.length > 0)) {
      const existsConds: string[] = ['adc.article_id = a.id'];
      if (drugCategory && drugCategory.length > 0) {
        values.push(drugCategory);
        existsConds.push(`mc.slug = ANY($${values.length}::text[])`);
      }
      if (tag && tag.length > 0) {
        values.push(tag);
        existsConds.push(`adc.article_tag = ANY($${values.length}::text[])`);
      }
      conditions.push(
        `EXISTS (
           SELECT 1
           FROM article_drug_categories adc
           JOIN medicine_categories mc ON mc.id = adc.category_id
           WHERE ${existsConds.join(' AND ')}
         )`,
      );
    }

    const whereClause = conditions.join(' AND ');
    const countRes = await pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM seo_articles a WHERE ${whereClause}`,
      values,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;

    const listValues = [...values, pageSize, offset];
    const writerParams: unknown[] = [];
    const writerSearchSql = writerQ
      ? (() => {
          writerParams.push(`%${writerQ}%`);
          return `AND u.full_name ILIKE $1`;
        })()
      : '';

    const [itemsRes, categoriesRes, drugCatsFacetRes, writersFacetRes] = await Promise.all([
      pool.query<{
        id: string;
        slug: string;
        title: string;
        category: string;
        meta_description: string | null;
        body_sanitized_html: string;
        cover_webp_key: string | null;
        published_at: string | Date | null;
        updated_at: string | Date;
        author_id: string;
        author_name: string;
        reviewer_name: string | null;
      }>(
        `SELECT
           a.id, a.slug, a.title, a.category, a.meta_description,
           a.body_sanitized_html, a.cover_webp_key, a.published_at, a.updated_at,
           a.author_id,
           author.full_name AS author_name,
           reviewer.full_name AS reviewer_name
         FROM seo_articles a
         JOIN users author ON author.id = a.author_id
         LEFT JOIN users reviewer ON reviewer.id = a.reviewer_id
         WHERE ${whereClause}
         ORDER BY a.published_at DESC NULLS LAST, a.updated_at DESC
         LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
        listValues,
      ),
      pool.query<{ category: string }>(
        `SELECT DISTINCT category FROM seo_articles WHERE status = 'PUBLISHED' ORDER BY category ASC`,
      ),
      pool.query<{ id: string; slug: string; name: string }>(
        `SELECT id, slug, name FROM medicine_categories WHERE is_active = true ORDER BY name ASC`,
      ),
      pool.query<{ id: string; full_name: string }>(
        `SELECT DISTINCT u.id, u.full_name
         FROM seo_articles a
         JOIN users u ON u.id = a.author_id
         WHERE a.status = 'PUBLISHED' ${writerSearchSql}
         ORDER BY u.full_name ASC
         LIMIT 30`,
        writerParams,
      ),
    ]);

    const articleIds = itemsRes.rows.map((a) => a.id);
    const linksByArticle = new Map<string, Array<{ slug: string; name: string; tag: string }>>();
    if (articleIds.length > 0) {
      const linksRes = await pool.query<{
        article_id: string;
        slug: string;
        name: string;
        article_tag: string;
      }>(
        `SELECT adc.article_id, mc.slug, mc.name, adc.article_tag
         FROM article_drug_categories adc
         JOIN medicine_categories mc ON mc.id = adc.category_id
         WHERE adc.article_id = ANY($1::uuid[])
         ORDER BY mc.name ASC`,
        [articleIds],
      );
      for (const link of linksRes.rows) {
        const arr = linksByArticle.get(link.article_id) ?? [];
        arr.push({ slug: link.slug, name: link.name, tag: link.article_tag });
        linksByArticle.set(link.article_id, arr);
      }
    }

    return reply.code(200).send({
      items: itemsRes.rows.map((a) => ({
        id: a.id,
        slug: a.slug,
        title: a.title,
        category: a.category,
        excerpt: a.meta_description ?? '',
        coverImageUrl: toArticleCoverUrl(a.cover_webp_key),
        publishedAt: a.published_at ? new Date(a.published_at).toISOString() : null,
        updatedAt: new Date(a.updated_at).toISOString(),
        readingTimeMinutes: estimateReadingTimeMinutes(a.body_sanitized_html),
        authorId: a.author_id,
        authorName: a.author_name,
        reviewerName: a.reviewer_name,
        drugCategories: linksByArticle.get(a.id) ?? [],
      })),
      categories: categoriesRes.rows.map((c) => c.category),
      drugCategories: drugCatsFacetRes.rows,
      tags: ARTICLE_DRUG_TAGS.map((code) => ({
        code,
        label: ARTICLE_DRUG_TAG_LABELS[code],
      })),
      writers: writersFacetRes.rows.map((w) => ({ id: w.id, fullName: w.full_name })),
      pagination: { page, pageSize, total, totalPages },
    });
  });

  // 4. GET /api/public/articles/:slug
  app.get('/api/public/articles/:slug', async (req, reply) => {
    const params = req.params as { slug?: string };
    const parsedSlug = slugSchema.safeParse(params.slug);
    if (!parsedSlug.success) {
      return sendUniformNotFound(reply);
    }

    const result = await pool.query<{
      id: string;
      slug: string;
      title: string;
      category: string;
      meta_title: string | null;
      meta_description: string | null;
      body_sanitized_html: string;
      cover_webp_key: string | null;
      published_at: string | Date | null;
      updated_at: string | Date;
      author_name: string;
      reviewer_name: string | null;
    }>(
      `SELECT
         a.id, a.slug, a.title, a.category, a.meta_title, a.meta_description,
         a.body_sanitized_html, a.cover_webp_key, a.published_at, a.updated_at,
         author.full_name AS author_name,
         reviewer.full_name AS reviewer_name
       FROM seo_articles a
       JOIN users author ON author.id = a.author_id
       LEFT JOIN users reviewer ON reviewer.id = a.reviewer_id
       WHERE a.slug = $1 AND a.status = 'PUBLISHED'
       LIMIT 1`,
      [parsedSlug.data],
    );

    const row = result.rows[0];
    if (!row) {
      return sendUniformNotFound(reply);
    }

    const bodyHtml = sanitizeArticleHtml(row.body_sanitized_html);
    return reply.code(200).send({
      id: row.id,
      slug: row.slug,
      title: row.title,
      category: row.category,
      metaTitle: row.meta_title ?? row.title,
      metaDescription: row.meta_description ?? '',
      bodyHtml,
      coverImageUrl: toArticleCoverUrl(row.cover_webp_key),
      readingTimeMinutes: estimateReadingTimeMinutes(bodyHtml),
      authorName: row.author_name,
      reviewerName: row.reviewer_name,
      publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
      updatedAt: new Date(row.updated_at).toISOString(),
    });
  });

  // 5. GET /api/public/doctors
  app.get('/api/public/doctors', async (req, reply) => {
    const parsed = publicDoctorsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid doctor query parameters',
      });
    }

    const now = new Date();
    const {
      specialty: rawSpecialties,
      specialtyIds: rawSpecialtyIds,
      availability: rawAvail,
      q: rawQ,
      consultationTypes,
      hasDiscount,
      onlineNow,
      minFeeIdr,
      maxFeeIdr,
      page,
      pageSize,
    } = parsed.data;
    const availabilityFilter = rawAvail?.toUpperCase() ?? 'ALL';
    const q = rawQ?.trim() ?? '';

    const conditions: string[] = [`u.status = 'ACTIVE'`, `u.role = 'DOCTOR'`];
    const values: unknown[] = [];

    if ((rawSpecialties && rawSpecialties.length > 0) || (rawSpecialtyIds && rawSpecialtyIds.length > 0)) {
      const specOrs: string[] = [];
      if (rawSpecialties && rawSpecialties.length > 0) {
        values.push(rawSpecialties);
        specOrs.push(`LOWER(ds.slug) = ANY($${values.length}::text[])`);
      }
      if (rawSpecialtyIds && rawSpecialtyIds.length > 0) {
        values.push(rawSpecialtyIds);
        specOrs.push(`dp.specialization_id = ANY($${values.length}::uuid[])`);
      }
      conditions.push(`(${specOrs.join(' OR ')})`);
    }
    if (q) {
      values.push(`%${q}%`);
      conditions.push(`(u.full_name ILIKE $${values.length} OR ds.name ILIKE $${values.length})`);
    }

    const activeStatusParamIndex = values.length + 1;
    const doctorQueryValues = [...values, [...ACTIVE_LIVE_CHAT_STATUSES]];

    const [docsRes, specsRes, authCtx] = await Promise.all([
      pool.query<DoctorDbRow>(
        `SELECT
           u.id, u.full_name, dp.bio,
           dp.specialization_id,
           ds.slug AS specialization_slug, ds.name AS specialization_name,
           dp.general_chat_fee_idr::text, dp.obat_keras_chat_fee_idr::text,
           dp.appointment_fee_idr::text, dp.str_number, dp.sip_number,
           dp.sip_expiry_date, dp.availability_status, dp.show_online_indicator, dp.break_blocked,
           dp.updated_at,
           COUNT(cs.id) FILTER (
             WHERE cs.status = ANY($${activeStatusParamIndex}::chat_status_enum[])
           )::int AS active_chat_count
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         LEFT JOIN consultation_sessions cs ON cs.doctor_id = dp.user_id
         WHERE ${conditions.join(' AND ')}
         GROUP BY u.id, u.full_name, dp.bio, dp.specialization_id, ds.slug, ds.name,
                  dp.general_chat_fee_idr, dp.obat_keras_chat_fee_idr,
                  dp.appointment_fee_idr, dp.str_number, dp.sip_number,
                  dp.sip_expiry_date, dp.availability_status, dp.show_online_indicator, dp.break_blocked,
                  dp.updated_at
         ORDER BY dp.str_number ASC`,
        doctorQueryValues,
      ),
      pool.query<{ slug: string; name: string }>(
        `SELECT slug, name FROM doctor_specializations WHERE is_active = true ORDER BY name ASC`,
      ),
      loadSessionContext(req),
    ]);

    const isAuthenticated = Boolean(authCtx);
    const discountMaps = await loadDiscountMaps(pool, {
      doctorIds: docsRes.rows.map((d) => d.id),
      specialtyIds: docsRes.rows.map((d) => d.specialization_id),
    });

    let followedIds = new Set<string>();
    if (authCtx && docsRes.rows.length > 0) {
      const followRes = await pool.query<{ doctor_id: string }>(
        `SELECT doctor_id FROM doctor_online_follows
         WHERE user_id = $1 AND doctor_id = ANY($2::uuid[])`,
        [authCtx.userId, docsRes.rows.map((d) => d.id)],
      );
      followedIds = new Set(followRes.rows.map((r) => r.doctor_id));
    }

    let items = docsRes.rows.map((d) =>
      serializeDoctorSummary(d, now, {
        isAuthenticated,
        discountMaps,
        isFollowingOnline: followedIds.has(d.id),
      }),
    );

    // CRITICAL PRIVACY INVARIANT: online filters are ONLY honored for authenticated users
    // and only match doctors with show_online_indicator=true.
    if (isAuthenticated && onlineNow === true) {
      items = items.filter(
        (d) =>
          d.onlineBadgeVisible &&
          (d.availabilityStatus === 'ONLINE' || d.availabilityStatus === 'LEMBUR'),
      );
    } else if (isAuthenticated && availabilityFilter === 'ONLINE') {
      items = items.filter((d) => d.onlineBadgeVisible && d.availabilityStatus === 'ONLINE');
    } else if (isAuthenticated && availabilityFilter === 'LEMBUR') {
      items = items.filter((d) => d.onlineBadgeVisible && d.availabilityStatus === 'LEMBUR');
    }

    // Filter by effective non-stackable discount flag
    if (hasDiscount === true) {
      items = items.filter((d) => d.hasDiscount);
    }

    // Filter by fee bounds across selected consultationTypes (or all 3 if none specified)
    if (minFeeIdr !== undefined || maxFeeIdr !== undefined || (consultationTypes && consultationTypes.length > 0)) {
      const selectedTypes =
        consultationTypes && consultationTypes.length > 0
          ? consultationTypes
          : (['APPOINTMENT', 'OBAT_KERAS_CONSULTATION', 'LIVE_CONSULTATION'] as const);

      items = items.filter((d) => {
        const candidateFees = selectedTypes.map((type) => {
          if (type === 'APPOINTMENT') return BigInt(d.pricing.appointment.finalFeeIdr);
          if (type === 'OBAT_KERAS_CONSULTATION')
            return BigInt(d.pricing.obatKerasConsultation.finalFeeIdr);
          return BigInt(d.pricing.liveConsultation.finalFeeIdr);
        });
        return candidateFees.some((fee) => {
          if (minFeeIdr !== undefined && fee < minFeeIdr) return false;
          if (maxFeeIdr !== undefined && fee > maxFeeIdr) return false;
          return true;
        });
      });
    }

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;
    const pagedItems = items.slice(offset, offset + pageSize);

    return reply.code(200).send({
      items: pagedItems,
      specialties: specsRes.rows,
      pagination: {
        page: safePage,
        pageSize,
        total,
        totalPages,
      },
      viewerAuthenticated: isAuthenticated,
      viewerIsDoctor: authCtx?.role === 'DOCTOR',
      generatedAtWib: getWibClock(now).timestampLabel,
    });
  });

  // 6. GET /api/public/doctors/:id
  app.get('/api/public/doctors/:id', async (req, reply) => {
    const params = req.params as { id?: string };
    const parsedId = uuidSchema.safeParse(params.id);
    if (!parsedId.success) {
      return sendUniformNotFound(reply);
    }

    const [result, experiencesRes, authCtx] = await Promise.all([
      pool.query<DoctorDbRow>(
        `SELECT
           u.id, u.full_name, dp.bio,
           dp.specialization_id,
           ds.slug AS specialization_slug, ds.name AS specialization_name,
           dp.general_chat_fee_idr::text, dp.obat_keras_chat_fee_idr::text,
           dp.appointment_fee_idr::text, dp.str_number, dp.sip_number,
           dp.sip_expiry_date, dp.availability_status, dp.show_online_indicator, dp.break_blocked,
           dp.updated_at,
           COUNT(cs.id) FILTER (
             WHERE cs.status = ANY($2::chat_status_enum[])
           )::int AS active_chat_count
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         LEFT JOIN consultation_sessions cs ON cs.doctor_id = dp.user_id
         WHERE u.id = $1 AND u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         GROUP BY u.id, u.full_name, dp.bio, dp.specialization_id, ds.slug, ds.name,
                  dp.general_chat_fee_idr, dp.obat_keras_chat_fee_idr,
                  dp.appointment_fee_idr, dp.str_number, dp.sip_number,
                  dp.sip_expiry_date, dp.availability_status, dp.show_online_indicator, dp.break_blocked,
                  dp.updated_at
         LIMIT 1`,
        [parsedId.data, [...ACTIVE_LIVE_CHAT_STATUSES]],
      ),
      pool.query<{
        id: string;
        institution: string;
        role_title: string;
        start_year: number;
        end_year: number | null;
        sort_order: number;
      }>(
        `SELECT id, institution, role_title, start_year, end_year, sort_order
         FROM doctor_experiences
         WHERE doctor_id = $1
         ORDER BY sort_order ASC, start_year DESC, id ASC`,
        [parsedId.data],
      ),
      loadSessionContext(req),
    ]);

    const row = result.rows[0];
    if (!row) {
      return sendUniformNotFound(reply);
    }

    const isAuthenticated = Boolean(authCtx);
    const discountMaps = await loadDiscountMaps(pool, {
      doctorIds: [row.id],
      specialtyIds: [row.specialization_id],
    });

    let isFollowingOnline = false;
    if (authCtx && row.show_online_indicator) {
      const followRes = await pool.query<{ doctor_id: string }>(
        `SELECT doctor_id FROM doctor_online_follows WHERE user_id = $1 AND doctor_id = $2 LIMIT 1`,
        [authCtx.userId, row.id],
      );
      isFollowingOnline = Boolean(followRes.rows[0]);
    }

    const now = new Date();
    const summary = serializeDoctorSummary(row, now, {
      isAuthenticated,
      discountMaps,
      isFollowingOnline,
    });
    return reply.code(200).send({
      ...summary,
      viewerAuthenticated: isAuthenticated,
      viewerIsDoctor: authCtx?.role === 'DOCTOR',
      strNumber: row.str_number,
      strValidityLabel: 'Valid Seumur Hidup',
      sipNumber: row.sip_number,
      sipExpiryDate: formatDateOnly(row.sip_expiry_date),
      sipValidityYears: 5,
      breakWindowWib: '11:30-13:00 WIB',
      breakBlocked: row.break_blocked,
      experiences: experiencesRes.rows.map((e) => ({
        id: e.id,
        institution: e.institution,
        roleTitle: e.role_title,
        startYear: Number(e.start_year),
        endYear: e.end_year === null ? null : Number(e.end_year),
        sortOrder: Number(e.sort_order),
      })),
      credentials: {
        str: { type: 'str', available: true },
        sip: { type: 'sip', available: true },
      },
    });
  });

  // 7. GET /api/public/doctors/:id/credentials/:type/token
  app.get(
    '/api/public/doctors/:id/credentials/:type/token',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = req.params as { id?: string; type?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      const credType = params.type === 'str' || params.type === 'sip' ? (params.type as CredentialType) : null;
      if (!parsedId.success || !credType) {
        return sendUniformNotFound(reply);
      }

      const result = await pool.query<{
        full_name: string;
        str_number: string;
        sip_number: string;
        str_pdf_media_key: string;
        sip_pdf_media_key: string;
      }>(
        `SELECT u.full_name, dp.str_number, dp.sip_number, dp.str_pdf_media_key, dp.sip_pdf_media_key
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         WHERE u.id = $1 AND u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         LIMIT 1`,
        [parsedId.data],
      );

      const row = result.rows[0];
      const storageKey = credType === 'str' ? row?.str_pdf_media_key : row?.sip_pdf_media_key;
      if (!row || !storageKey) {
        return sendUniformNotFound(reply);
      }

      const env = getEnv();
      const issued = signCredentialToken({
        doctorId: parsedId.data,
        type: credType,
        pepperKey: env.HMAC_PEPPER_KEY,
        ttlSeconds: 120,
      });

      reply.header('Cache-Control', 'no-store, private');
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('X-Content-Type-Options', 'nosniff');

      return reply.code(200).send({
        token: issued.token,
        expiresAt: issued.expiresAt,
        expiresInSeconds: issued.expiresInSeconds,
        type: credType,
        doctorName: row.full_name,
        credentialLabel: credType === 'str' ? `STR ${row.str_number}` : `SIP ${row.sip_number}`,
        wibTimestamp: getWibClock().timestampLabel,
      });
    },
  );

  // 8. GET /api/public/doctors/:id/credentials/:type/stream
  app.get(
    '/api/public/doctors/:id/credentials/:type/stream',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = req.params as { id?: string; type?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      const credType = params.type === 'str' || params.type === 'sip' ? (params.type as CredentialType) : null;
      const parsedQuery = credentialTokenQuerySchema.safeParse(req.query);

      if (!parsedId.success || !credType || !parsedQuery.success || !parsedQuery.data.token) {
        return sendUniformNotFound(reply);
      }

      const env = getEnv();
      const valid = verifyCredentialToken({
        token: parsedQuery.data.token,
        doctorId: parsedId.data,
        type: credType,
        pepperKey: env.HMAC_PEPPER_KEY,
      });
      if (!valid) {
        return sendUniformNotFound(reply);
      }

      const result = await pool.query<{ str_pdf_media_key: string; sip_pdf_media_key: string }>(
        `SELECT dp.str_pdf_media_key, dp.sip_pdf_media_key
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         WHERE u.id = $1 AND u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         LIMIT 1`,
        [parsedId.data],
      );

      const row = result.rows[0];
      const storageKey = credType === 'str' ? row?.str_pdf_media_key : row?.sip_pdf_media_key;
      if (!row || !storageKey) {
        return sendUniformNotFound(reply);
      }

      const safePath = resolveSafeMediaPath(env.MEDIA_LOCAL_DIR, storageKey);
      if (!safePath) {
        return sendUniformNotFound(reply);
      }

      let bytes: Buffer;
      try {
        bytes = await fs.readFile(safePath);
      } catch {
        return sendUniformNotFound(reply);
      }

      if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return sendUniformNotFound(reply);
      }

      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', 'inline');
      reply.header('Cache-Control', 'no-store, private');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Referrer-Policy', 'no-referrer');
      return reply.code(200).send(bytes);
    },
  );

  // 9. GET /api/public/sitemap-data
  app.get('/api/public/sitemap-data', async (_req, reply) => {
    const [articlesRes, productsRes, doctorsRes] = await Promise.all([
      pool.query<{ slug: string; updated_at: string | Date }>(
        `SELECT slug, updated_at FROM seo_articles WHERE status = 'PUBLISHED' ORDER BY published_at DESC NULLS LAST`,
      ),
      pool.query<{ slug: string; updated_at: string | Date }>(
        `SELECT slug, updated_at FROM products WHERE status = 'PUBLISHED' ORDER BY updated_at DESC`,
      ),
      pool.query<{ id: string; updated_at: string | Date }>(
        `SELECT dp.user_id AS id, dp.updated_at
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         WHERE u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         ORDER BY dp.str_number ASC`,
      ),
    ]);

    return reply.code(200).send({
      articles: articlesRes.rows.map((r) => ({
        slug: r.slug,
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
      products: productsRes.rows.map((r) => ({
        slug: r.slug,
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
      doctors: doctorsRes.rows.map((r) => ({
        id: r.id,
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
    });
  });

  // 10. GET /api/public/media/articles/:key (path-traversal guarded .webp cover stream)
  app.get('/api/public/media/articles/:key', async (req, reply) => {
    const rawKey = (req.params as { key?: string }).key ?? '';
    if (!PUBLIC_MEDIA_KEY_RE.test(rawKey)) {
      return sendUniformNotFound(reply);
    }
    const storageKey = `articles/${rawKey}`;
    const res = await pool.query<{ status: string }>(
      `SELECT status FROM seo_articles WHERE cover_webp_key = $1 LIMIT 1`,
      [storageKey],
    );
    const article = res.rows[0];
    if (!article) {
      return sendUniformNotFound(reply);
    }
    const isPublished = article.status === 'PUBLISHED';
    if (!isPublished) {
      const ctx = await loadSessionContext(req);
      if (!ctx || !isStaffRole(ctx.role)) {
        return sendUniformNotFound(reply);
      }
    }
    const bytes = await storage.getObject(storageKey);
    if (!bytes) {
      return sendUniformNotFound(reply);
    }
    reply.header('Content-Type', 'image/webp');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', isPublished ? 'public, max-age=86400' : 'no-store, private');
    return reply.code(200).send(bytes);
  });
}
