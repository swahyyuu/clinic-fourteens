import { describe, expect, it } from 'vitest';
import {
  REVIEW_MEDIA_STATUSES,
  REVIEW_TOPICS,
  MAX_REVIEW_PHOTOS,
  MAX_REVIEW_VIDEOS,
  MAX_REVIEW_VIDEO_BYTES,
  adminReviewModerationSchema,
  adminReviewsQuerySchema,
  calculateSatisfactionPercent,
  publicProductReviewsQuerySchema,
  reviewSortSchema,
  reviewTopicSchema,
} from '../src/index.js';

describe('Wave rc1-5 review schemas & helpers', () => {
  it('exposes canonical review topic and media status enums and caps', () => {
    expect(REVIEW_TOPICS).toEqual([
      'EFFECTIVENESS',
      'PACKAGING',
      'DELIVERY_SPEED',
      'SIDE_EFFECTS',
      'VALUE',
    ]);
    expect(REVIEW_MEDIA_STATUSES).toEqual(['PENDING', 'APPROVED', 'HIDDEN', 'REJECTED']);
    expect(MAX_REVIEW_PHOTOS).toBe(3);
    expect(MAX_REVIEW_VIDEOS).toBe(1);
    expect(MAX_REVIEW_VIDEO_BYTES).toBe(15 * 1024 * 1024);
  });

  it('validates review topic enum and sort enum', () => {
    expect(reviewTopicSchema.parse('EFFECTIVENESS')).toBe('EFFECTIVENESS');
    expect(() => reviewTopicSchema.parse('INVALID_TOPIC')).toThrow();
    expect(reviewSortSchema.parse('most_helpful')).toBe('most_helpful');
    expect(reviewSortSchema.parse('highest')).toBe('highest');
    expect(reviewSortSchema.parse('lowest')).toBe('lowest');
    expect(reviewSortSchema.parse('newest')).toBe('newest');
    expect(() => reviewSortSchema.parse('random')).toThrow();
  });

  it('parses multi-value stars, topics, hasMedia, sort, and enforces pagination bounds', () => {
    const parsed = publicProductReviewsQuerySchema.parse({
      stars: '5,4,5',
      topic: ['effectiveness', 'PACKAGING'],
      hasMedia: 'true',
      sort: 'most_helpful',
      page: '2',
      pageSize: '12',
    });
    expect(parsed.stars).toEqual([5, 4]);
    expect(parsed.topic).toEqual(['EFFECTIVENESS', 'PACKAGING']);
    expect(parsed.hasMedia).toBe(true);
    expect(parsed.sort).toBe('most_helpful');
    expect(parsed.page).toBe(2);
    expect(parsed.pageSize).toBe(12);

    expect(publicProductReviewsQuerySchema.safeParse({ stars: '6' }).success).toBe(false);
    expect(publicProductReviewsQuerySchema.safeParse({ stars: '0' }).success).toBe(false);
    expect(publicProductReviewsQuerySchema.safeParse({ topic: 'UNKNOWN' }).success).toBe(false);
    expect(publicProductReviewsQuerySchema.safeParse({ pageSize: '50' }).success).toBe(false);
    expect(publicProductReviewsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
  });

  it('calculates satisfaction percent cleanly from 4-5 star counts', () => {
    expect(calculateSatisfactionPercent({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 })).toBeNull();
    expect(calculateSatisfactionPercent({ 1: 1, 2: 0, 3: 1, 4: 1, 5: 2 })).toBe(60);
    expect(calculateSatisfactionPercent({ 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 })).toBe(67);
    expect(calculateSatisfactionPercent({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 3 })).toBe(100);
    expect(calculateSatisfactionPercent({ 1: 2, 2: 1, 3: 0, 4: 0, 5: 0 })).toBe(0);
  });

  it('validates admin reviews query and moderation payloads', () => {
    const query = adminReviewsQuerySchema.parse({
      status: 'pending,hidden',
      topic: 'value',
      hasMedia: '1',
      from: '2026-12-01',
      to: '2026-12-30',
      q: 'paracetamol',
      page: '1',
      pageSize: '20',
    });
    expect(query.status).toEqual(['PENDING', 'HIDDEN']);
    expect(query.topic).toEqual(['VALUE']);
    expect(query.hasMedia).toBe(true);
    expect(query.from).toBe('2026-12-01');
    expect(query.to).toBe('2026-12-30');

    expect(adminReviewModerationSchema.parse({ status: 'APPROVED' }).status).toBe('APPROVED');
    expect(
      adminReviewModerationSchema.parse({ status: 'REJECTED', reasonNote: 'Contains abusive text' }),
    ).toEqual({ status: 'REJECTED', reasonNote: 'Contains abusive text' });
    expect(adminReviewModerationSchema.safeParse({ status: 'PENDING' }).success).toBe(false);
    expect(adminReviewModerationSchema.safeParse({ status: 'APPROVED', reasonNote: 'x'.repeat(301) }).success).toBe(false);
  });
});
