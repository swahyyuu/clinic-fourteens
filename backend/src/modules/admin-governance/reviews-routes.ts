import {
  adminReviewModerationSchema,
  adminReviewsQuerySchema,
  type ReviewMediaStatus,
  type ReviewTopic,
} from '@clinic-fourteens/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import { getWibClock } from '../public-seo/helpers.js';
import {
  toReviewMediaUrl,
  type StoredReviewMediaItem,
} from '../pharmacy-orders/reviews-helper.js';
import {
  checkAdminCsrf,
  maskPatientLabel,
  parseDateRange,
  requireStaff,
} from './helpers.js';

const uuidSchema = z.string().uuid();

export async function adminReviewsRoutes(app: FastifyInstance) {
  const prefix = `/api/${getEnv().ADMIN_ROUTE_PREFIX}`;

  app.get(`${prefix}/reviews`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const parsed = adminReviewsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid review filter parameters.',
      });
    }

    const { status, topic, hasMedia, from, to, q, page, pageSize } = parsed.data;
    const offset = (page - 1) * pageSize;
    const { fromIso, toExclusiveIso } = parseDateRange(from, to);

    const conditions: string[] = [];
    const values: unknown[] = [];

    if (status && status.length > 0) {
      values.push(Array.from(new Set(status)));
      conditions.push(`pr.media_moderation_status::text = ANY($${values.length}::text[])`);
    }
    if (topic && topic.length > 0) {
      values.push(Array.from(new Set(topic)));
      conditions.push(`pr.topic::text = ANY($${values.length}::text[])`);
    }
    if (hasMedia === true) {
      conditions.push(`(jsonb_array_length(pr.media_items) > 0 OR jsonb_array_length(pr.photo_media_keys) > 0)`);
    } else if (hasMedia === false) {
      conditions.push(`(jsonb_array_length(pr.media_items) = 0 AND jsonb_array_length(pr.photo_media_keys) = 0)`);
    }
    if (fromIso) {
      values.push(fromIso);
      conditions.push(`pr.created_at >= $${values.length}::timestamptz`);
    }
    if (toExclusiveIso) {
      values.push(toExclusiveIso);
      conditions.push(`pr.created_at < $${values.length}::timestamptz`);
    }
    if (q) {
      values.push(`%${q}%`);
      const idx = values.length;
      conditions.push(`(p.name ILIKE $${idx} OR pr.comment ILIKE $${idx} OR pr.id::text ILIKE $${idx})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const listValues = [...values, pageSize, offset];

    const [kpisRes, countRes, rowsRes] = await Promise.all([
      pool.query<{
        pending_media: number;
        approved_media: number;
        hidden_or_rejected: number;
        total_with_media: number;
      }>(
        `SELECT
           COUNT(*) FILTER (
             WHERE media_moderation_status = 'PENDING'
               AND (jsonb_array_length(media_items) > 0 OR jsonb_array_length(photo_media_keys) > 0)
           )::int AS pending_media,
           COUNT(*) FILTER (
             WHERE media_moderation_status = 'APPROVED'
               AND (jsonb_array_length(media_items) > 0 OR jsonb_array_length(photo_media_keys) > 0)
           )::int AS approved_media,
           COUNT(*) FILTER (
             WHERE media_moderation_status IN ('HIDDEN', 'REJECTED')
               AND (jsonb_array_length(media_items) > 0 OR jsonb_array_length(photo_media_keys) > 0)
           )::int AS hidden_or_rejected,
           COUNT(*) FILTER (
             WHERE jsonb_array_length(media_items) > 0 OR jsonb_array_length(photo_media_keys) > 0
           )::int AS total_with_media
         FROM product_reviews`,
      ),
      pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM product_reviews pr
         JOIN products p ON p.id = pr.product_id
         ${whereClause}`,
        values,
      ),
      pool.query<{
        id: string;
        product_id: string;
        product_name: string;
        product_slug: string;
        reviewer_name: string;
        rating: number;
        topic: ReviewTopic | null;
        comment: string;
        photo_media_keys: string[];
        media_items: StoredReviewMediaItem[];
        media_moderation_status: ReviewMediaStatus;
        helpful_count: number;
        created_at: string | Date;
      }>(
        `SELECT
           pr.id,
           pr.product_id,
           p.name AS product_name,
           p.slug AS product_slug,
           u.full_name AS reviewer_name,
           pr.rating,
           pr.topic,
           pr.comment,
           pr.photo_media_keys,
           pr.media_items,
           pr.media_moderation_status,
           pr.helpful_count,
           pr.created_at
         FROM product_reviews pr
         JOIN products p ON p.id = pr.product_id
         JOIN users u ON u.id = pr.user_id
         ${whereClause}
         ORDER BY
           CASE pr.media_moderation_status
             WHEN 'PENDING' THEN 0
             WHEN 'HIDDEN' THEN 1
             WHEN 'REJECTED' THEN 2
             ELSE 3
           END ASC,
           pr.created_at DESC,
           pr.id DESC
         LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
        listValues,
      ),
    ]);

    const kpisRow = kpisRes.rows[0];
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const items = rowsRes.rows.map((r) => {
      const mediaItems: Array<{
        type: 'image' | 'video';
        url: string;
        mimeType: string;
        sizeBytes: number;
        moderationStatus: ReviewMediaStatus;
      }> = [];
      const seenUrls = new Set<string>();

      if (Array.isArray(r.media_items)) {
        for (const raw of r.media_items) {
          if (!raw || typeof raw !== 'object' || typeof raw.objectKey !== 'string') continue;
          const url = toReviewMediaUrl(raw.objectKey);
          if (!url || seenUrls.has(url)) continue;
          seenUrls.add(url);
          mediaItems.push({
            type: raw.type === 'video' ? 'video' : 'image',
            url,
            mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : raw.type === 'video' ? 'video/mp4' : 'image/webp',
            sizeBytes: typeof raw.sizeBytes === 'number' ? raw.sizeBytes : 0,
            moderationStatus: raw.moderationStatus ?? r.media_moderation_status,
          });
        }
      }

      if (Array.isArray(r.photo_media_keys)) {
        for (const rawKey of r.photo_media_keys) {
          if (typeof rawKey !== 'string') continue;
          const url = toReviewMediaUrl(rawKey);
          if (!url || seenUrls.has(url)) continue;
          seenUrls.add(url);
          mediaItems.push({
            type: 'image',
            url,
            mimeType: 'image/webp',
            sizeBytes: 0,
            moderationStatus: r.media_moderation_status,
          });
        }
      }

      return {
        id: r.id,
        opaqueRef: `REV-${r.id.slice(0, 8).toUpperCase()}`,
        productId: r.product_id,
        productName: r.product_name,
        productSlug: r.product_slug,
        reviewerLabel: maskPatientLabel(r.reviewer_name),
        rating: r.rating,
        topic: r.topic,
        comment: r.comment,
        mediaModerationStatus: r.media_moderation_status,
        hasMedia: mediaItems.length > 0,
        mediaItems,
        helpfulCount: Number(r.helpful_count ?? 0),
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
      };
    });

    return reply.code(200).send({
      kpis: {
        pendingMedia: Number(kpisRow?.pending_media ?? 0),
        approvedMedia: Number(kpisRow?.approved_media ?? 0),
        hiddenOrRejected: Number(kpisRow?.hidden_or_rejected ?? 0),
        totalWithMedia: Number(kpisRow?.total_with_media ?? 0),
      },
      pagination: { page, pageSize, total, totalItems: total, totalPages },
      items,
    });
  });

  app.patch(
    `${prefix}/reviews/:id/media-moderation`,
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireStaff(req, reply);
      if (!ctx) return;
      if (!checkAdminCsrf(req, reply)) return;

      const params = req.params as { id?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      if (!parsedId.success) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found' });
      }

      const parsedBody = adminReviewModerationSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsedBody.error.issues[0]?.message ?? 'Invalid moderation payload.',
        });
      }

      const nextStatus = parsedBody.data.status;
      const reasonNote = parsedBody.data.reasonNote?.trim() || null;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const rowRes = await client.query<{
          id: string;
          product_id: string;
          media_moderation_status: ReviewMediaStatus;
          media_items: StoredReviewMediaItem[];
          photo_media_keys: string[];
        }>(
          `SELECT id, product_id, media_moderation_status, media_items, photo_media_keys
           FROM product_reviews
           WHERE id = $1
           FOR UPDATE`,
          [parsedId.data],
        );

        const review = rowRes.rows[0];
        if (!review) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found' });
        }

        const existingMedia = Array.isArray(review.media_items) ? review.media_items : [];
        const existingLegacy = Array.isArray(review.photo_media_keys) ? review.photo_media_keys : [];
        if (existingMedia.length === 0 && existingLegacy.length === 0) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'This review has no attached media to moderate.',
          });
        }

        if (review.media_moderation_status === nextStatus) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CONFLICT',
            message: `Review media is already ${nextStatus}.`,
          });
        }

        const updatedMediaItems = existingMedia.map((item) => ({
          ...item,
          moderationStatus: nextStatus,
        }));

        await client.query(
          `UPDATE product_reviews
           SET media_moderation_status = $2,
               media_items = $3::jsonb
           WHERE id = $1`,
          [review.id, nextStatus, JSON.stringify(updatedMediaItems)],
        );

        await client.query(
          `INSERT INTO audit_logs (actor_id, actor_role, entity_id, action, status, metadata)
           VALUES ($1, $2, $3, 'REVIEW_MEDIA_MODERATION_UPDATED', 'SUCCESS', $4::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            review.id,
            JSON.stringify({
              previousStatus: review.media_moderation_status,
              nextStatus,
              mediaCount: Math.max(existingMedia.length, existingLegacy.length),
              reasonNote,
            }),
          ],
        );

        await client.query('COMMIT');
        return reply.code(200).send({
          id: review.id,
          productId: review.product_id,
          previousStatus: review.media_moderation_status,
          mediaModerationStatus: nextStatus,
          reasonNote,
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
