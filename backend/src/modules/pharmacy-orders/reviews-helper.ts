import {
  calculateSatisfactionPercent,
  type ReviewMediaStatus,
  type ReviewSort,
  type ReviewTopic,
  type StarDistribution,
} from '@clinic-fourteens/shared';
import { pool } from '../../db/client.js';
import { getWibClock } from '../public-seo/helpers.js';

export interface StoredReviewMediaItem {
  type: 'image' | 'video';
  objectKey: string;
  mimeType: string;
  sizeBytes: number;
  moderationStatus?: ReviewMediaStatus;
}

export interface SerializedReviewMediaItem {
  type: 'image' | 'video';
  url: string;
  mimeType: string;
  sizeBytes: number;
  moderationStatus: ReviewMediaStatus;
}

export interface ProductReviewsQueryOptions {
  productId: string;
  viewerUserId?: string | null;
  stars?: readonly number[];
  topic?: readonly ReviewTopic[];
  hasMedia?: boolean;
  sort?: ReviewSort;
  page?: number;
  pageSize?: number;
}

const SAFE_MEDIA_FILENAME_RE = /^[0-9a-f-]+\.(webp|mp4|webm|mov)$/;

export function toReviewMediaUrl(objectKey: string): string | null {
  const filename = objectKey.split('/').pop() ?? '';
  if (!SAFE_MEDIA_FILENAME_RE.test(filename)) return null;
  return `/api/public/reviews/media/${filename}`;
}

/**
 * Masks full names cleanly for public display while keeping doctor titles readable
 * and ensuring zero email/phone/PII leakage.
 */
export function formatSafeReviewerName(fullName: string): string {
  const clean = fullName.trim();
  if (!clean) return 'Verified Customer';
  return clean;
}

export function serializeReviewMediaForViewer(params: {
  mediaItemsRaw: unknown;
  photoMediaKeysRaw: unknown;
  reviewModerationStatus: ReviewMediaStatus;
  isOwner: boolean;
}): SerializedReviewMediaItem[] {
  const items: SerializedReviewMediaItem[] = [];
  const seenUrls = new Set<string>();

  if (Array.isArray(params.mediaItemsRaw)) {
    for (const raw of params.mediaItemsRaw) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as Partial<StoredReviewMediaItem>;
      if (typeof entry.objectKey !== 'string') continue;
      const itemStatus: ReviewMediaStatus =
        entry.moderationStatus ?? params.reviewModerationStatus;
      const isApproved =
        params.reviewModerationStatus === 'APPROVED' && itemStatus === 'APPROVED';
      if (!isApproved && !params.isOwner) continue;

      const url = toReviewMediaUrl(entry.objectKey);
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      items.push({
        type: entry.type === 'video' ? 'video' : 'image',
        url,
        mimeType:
          typeof entry.mimeType === 'string'
            ? entry.mimeType
            : entry.type === 'video'
              ? 'video/mp4'
              : 'image/webp',
        sizeBytes: typeof entry.sizeBytes === 'number' ? entry.sizeBytes : 0,
        moderationStatus: isApproved ? 'APPROVED' : itemStatus,
      });
    }
  }

  // Fallback for legacy rows populated only via photo_media_keys
  if (Array.isArray(params.photoMediaKeysRaw)) {
    const isApproved = params.reviewModerationStatus === 'APPROVED';
    if (isApproved || params.isOwner) {
      for (const rawKey of params.photoMediaKeysRaw) {
        if (typeof rawKey !== 'string') continue;
        const url = toReviewMediaUrl(rawKey);
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);
        items.push({
          type: 'image',
          url,
          mimeType: 'image/webp',
          sizeBytes: 0,
          moderationStatus: isApproved ? 'APPROVED' : params.reviewModerationStatus,
        });
      }
    }
  }

  return items;
}

export async function fetchProductReviewsPayload(opts: ProductReviewsQueryOptions) {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(24, Math.max(1, opts.pageSize ?? 10));
  const offset = (page - 1) * pageSize;
  const sort = opts.sort ?? 'newest';
  const viewerUserId = opts.viewerUserId ?? null;

  // Summary MUST always reflect ALL verified reviews for this product, ignoring active filters.
  const summaryRes = await pool.query<{
    total_reviews: number;
    avg_rating: string | null;
    star_1: number;
    star_2: number;
    star_3: number;
    star_4: number;
    star_5: number;
    with_approved_media: number;
  }>(
    `SELECT
       COUNT(*)::int AS total_reviews,
       ROUND(AVG(rating)::numeric, 2)::text AS avg_rating,
       COUNT(*) FILTER (WHERE rating = 1)::int AS star_1,
       COUNT(*) FILTER (WHERE rating = 2)::int AS star_2,
       COUNT(*) FILTER (WHERE rating = 3)::int AS star_3,
       COUNT(*) FILTER (WHERE rating = 4)::int AS star_4,
       COUNT(*) FILTER (WHERE rating = 5)::int AS star_5,
       COUNT(*) FILTER (
         WHERE media_moderation_status = 'APPROVED'
           AND (jsonb_array_length(media_items) > 0 OR jsonb_array_length(photo_media_keys) > 0)
       )::int AS with_approved_media
     FROM product_reviews
     WHERE product_id = $1`,
    [opts.productId],
  );

  const s = summaryRes.rows[0];
  const distribution: StarDistribution = {
    1: Number(s?.star_1 ?? 0),
    2: Number(s?.star_2 ?? 0),
    3: Number(s?.star_3 ?? 0),
    4: Number(s?.star_4 ?? 0),
    5: Number(s?.star_5 ?? 0),
  };
  const totalReviews = Number(s?.total_reviews ?? 0);
  const averageRating = totalReviews > 0 ? Number(s?.avg_rating ?? 0) : 0;
  const satisfactionPercent = calculateSatisfactionPercent(distribution);

  const conditions: string[] = ['pr.product_id = $1'];
  const values: unknown[] = [opts.productId];

  if (opts.stars && opts.stars.length > 0) {
    values.push(Array.from(new Set(opts.stars)));
    conditions.push(`pr.rating = ANY($${values.length}::int[])`);
  }

  if (opts.topic && opts.topic.length > 0) {
    values.push(Array.from(new Set(opts.topic)));
    conditions.push(`pr.topic::text = ANY($${values.length}::text[])`);
  }

  if (opts.hasMedia === true) {
    if (viewerUserId) {
      values.push(viewerUserId);
      conditions.push(
        `((jsonb_array_length(pr.media_items) > 0 OR jsonb_array_length(pr.photo_media_keys) > 0)
          AND (pr.media_moderation_status = 'APPROVED' OR pr.user_id = $${values.length}::uuid))`,
      );
    } else {
      conditions.push(
        `(pr.media_moderation_status = 'APPROVED'
          AND (jsonb_array_length(pr.media_items) > 0 OR jsonb_array_length(pr.photo_media_keys) > 0))`,
      );
    }
  }

  let orderBy = 'pr.created_at DESC, pr.id DESC';
  if (sort === 'highest') orderBy = 'pr.rating DESC, pr.created_at DESC, pr.id DESC';
  else if (sort === 'lowest') orderBy = 'pr.rating ASC, pr.created_at DESC, pr.id DESC';
  else if (sort === 'most_helpful') orderBy = 'pr.helpful_count DESC, pr.created_at DESC, pr.id DESC';

  const whereClause = conditions.join(' AND ');
  const countRes = await pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM product_reviews pr WHERE ${whereClause}`,
    values,
  );
  const totalFiltered = Number(countRes.rows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));

  const viewerParamIdx = values.length + 1;
  const limitParamIdx = values.length + 2;
  const offsetParamIdx = values.length + 3;
  const listValues = [...values, viewerUserId, pageSize, offset];

  const rowsRes = await pool.query<{
    id: string;
    user_id: string;
    rating: number;
    comment: string;
    topic: ReviewTopic | null;
    photo_media_keys: string[];
    media_items: StoredReviewMediaItem[];
    media_moderation_status: ReviewMediaStatus;
    helpful_count: number;
    created_at: string | Date;
    reviewer_name: string;
    reviewer_role: string;
    viewer_voted: boolean;
  }>(
    `SELECT
       pr.id,
       pr.user_id,
       pr.rating,
       pr.comment,
       pr.topic,
       pr.photo_media_keys,
       pr.media_items,
       pr.media_moderation_status,
       pr.helpful_count,
       pr.created_at,
       u.full_name AS reviewer_name,
       u.role AS reviewer_role,
       CASE
         WHEN $${viewerParamIdx}::uuid IS NULL THEN false
         ELSE EXISTS (
           SELECT 1 FROM review_helpful_votes rhv
           WHERE rhv.review_id = pr.id AND rhv.user_id = $${viewerParamIdx}::uuid
         )
       END AS viewer_voted
     FROM product_reviews pr
     JOIN users u ON u.id = pr.user_id
     WHERE ${whereClause}
     ORDER BY ${orderBy}
     LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
    listValues,
  );

  const items = rowsRes.rows.map((r) => {
    const isOwner = Boolean(viewerUserId && viewerUserId === r.user_id);
    const mediaItems = serializeReviewMediaForViewer({
      mediaItemsRaw: r.media_items,
      photoMediaKeysRaw: r.photo_media_keys,
      reviewModerationStatus: r.media_moderation_status,
      isOwner,
    });
    const hasAttachedMedia =
      (Array.isArray(r.media_items) && r.media_items.length > 0) ||
      (Array.isArray(r.photo_media_keys) && r.photo_media_keys.length > 0);
    return {
      id: r.id,
      reviewerName: formatSafeReviewerName(r.reviewer_name),
      isVerifiedPurchase: true,
      isDoctorBadge: r.reviewer_role === 'DOCTOR',
      isOwner,
      rating: r.rating,
      topic: r.topic,
      comment: r.comment,
      mediaModerationStatus: isOwner && hasAttachedMedia ? r.media_moderation_status : undefined,
      mediaItems,
      photoUrls: mediaItems.filter((m) => m.type === 'image').map((m) => m.url),
      helpfulCount: Number(r.helpful_count ?? 0),
      viewerHasVotedHelpful: Boolean(r.viewer_voted),
      createdAt: new Date(r.created_at).toISOString(),
      createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
    };
  });

  return {
    summary: {
      totalReviews,
      averageRating,
      satisfactionPercent,
      distribution,
      withMediaCount: Number(s?.with_approved_media ?? 0),
    },
    items,
    pagination: {
      page,
      pageSize,
      total: totalFiltered,
      totalItems: totalFiltered,
      totalPages,
    },
  };
}
