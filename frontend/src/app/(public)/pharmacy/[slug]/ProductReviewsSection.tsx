'use client';

import {
  REVIEW_TOPICS,
  REVIEW_TOPIC_LABELS,
  type ReviewMediaStatus,
  type ReviewSort,
  type ReviewTopic,
} from '@clinic-fourteens/shared';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  CheckCircle2,
  Clock,
  EyeOff,
  Play,
  ShieldAlert,
  Star,
  ThumbsUp,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { LazySection } from '@/components/ui/LazySection';
import { TabPillGlide } from '@/components/ui/TabPillGlide';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';
import type {
  ProductReviewItem,
  ProductReviewsResponse,
  ProductReviewSummary,
} from '@/lib/pharmacy-api';

let scrollTriggerRegistered = false;
if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}

const STAR_OPTIONS = [5, 4, 3, 2, 1] as const;
const REVIEW_TRUNCATE_CHARS = 220;

type ReviewViewMode = 'list' | 'cards';

const VIEW_MODE_TABS: ReadonlyArray<{ id: ReviewViewMode; label: string; testId: string }> = [
  { id: 'list', label: 'List', testId: 'reviews-view-list' },
  { id: 'cards', label: 'Cards', testId: 'reviews-view-cards' },
];

const SORT_OPTIONS: ReadonlyArray<{ value: ReviewSort; label: string }> = [
  { value: 'newest', label: 'Newest' },
  { value: 'highest', label: 'Highest rated' },
  { value: 'lowest', label: 'Lowest rated' },
  { value: 'most_helpful', label: 'Most helpful' },
];

interface ReviewFilterDraft {
  stars: number[];
  topics: ReviewTopic[];
  hasMedia: boolean;
}

const EMPTY_SUMMARY: ProductReviewSummary = {
  totalReviews: 0,
  averageRating: 0,
  satisfactionPercent: null,
  distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  withMediaCount: 0,
};

function StarRow({
  rating,
  sizeClass = 'h-4 w-4',
}: {
  rating: number;
  sizeClass?: string;
}) {
  const clamped = Math.max(0, Math.min(5, rating));
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((value) => {
        const fillPct = Math.max(0, Math.min(100, (clamped - (value - 1)) * 100));
        if (fillPct >= 100) {
          return (
            <Star
              key={value}
              className={`${sizeClass} fill-amber-400 text-amber-500`}
            />
          );
        }
        if (fillPct <= 0) {
          return (
            <Star
              key={value}
              className={`${sizeClass} fill-slate-100 text-slate-300`}
            />
          );
        }
        return (
          <span key={value} className={`relative inline-block ${sizeClass}`}>
            <Star className={`${sizeClass} fill-slate-100 text-slate-300`} />
            <span
              className="absolute inset-y-0 left-0 overflow-hidden"
              style={{ width: `${fillPct}%` }}
            >
              <Star className={`${sizeClass} fill-amber-400 text-amber-500`} />
            </span>
          </span>
        );
      })}
    </span>
  );
}

function OwnerModerationBadge({ status }: { status: ReviewMediaStatus }) {
  if (status === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2.5 py-0.5 text-[11px] font-semibold text-cf-umber">
        <Clock className="h-3 w-3" aria-hidden="true" />
        <span>Pending moderation</span>
      </span>
    );
  }
  if (status === 'HIDDEN') {
    return (
      <span className="inline-flex items-center gap-1 rounded-pill bg-[#E2E8F0] px-2.5 py-0.5 text-[11px] font-semibold text-[#334155]">
        <EyeOff className="h-3 w-3" aria-hidden="true" />
        <span>Hidden by moderator</span>
      </span>
    );
  }
  if (status === 'REJECTED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-pill bg-[#FEE2E2] px-2.5 py-0.5 text-[11px] font-semibold text-[#7F1D1D]">
        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
        <span>Rejected by moderator</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#14532D]">
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      <span>Media approved</span>
    </span>
  );
}

export interface ProductReviewsSectionProps {
  productSlug: string;
  initialSummary?: ProductReviewSummary;
  initialReviews?: ProductReviewItem[];
  initialPagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalItems: number;
    totalPages: number;
  };
  initialUser?: AuthUser | null;
}

export function ProductReviewsSection({
  productSlug,
  initialSummary,
  initialReviews = [],
  initialPagination,
  initialUser,
}: ProductReviewsSectionProps) {
  const sortSelectId = useId();
  const toast = useToast();
  const [summary, setSummary] = useState<ProductReviewSummary>(initialSummary ?? EMPTY_SUMMARY);
  const [reviews, setReviews] = useState<ProductReviewItem[]>(initialReviews);
  const [pagination, setPagination] = useState(
    initialPagination ?? {
      page: 1,
      pageSize: 10,
      total: initialReviews.length,
      totalItems: initialReviews.length,
      totalPages: 1,
    },
  );
  const [sort, setSort] = useState<ReviewSort>('newest');
  const [page, setPage] = useState(1);
  const [viewMode, setViewMode] = useState<ReviewViewMode>('list');
  const [expandedReviewIds, setExpandedReviewIds] = useState<Record<string, boolean>>({});
  const [poppingHelpfulId, setPoppingHelpfulId] = useState<string | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [appliedFilters, setAppliedFilters] = useState<ReviewFilterDraft>({
    stars: [],
    topics: [],
    hasMedia: false,
  });
  const [draftFilters, setDraftFilters] = useState<ReviewFilterDraft>({
    stars: [],
    topics: [],
    hasMedia: false,
  });

  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(initialUser ?? null);
  const [authLoaded, setAuthLoaded] = useState(initialUser !== undefined);
  const [loginPrompt, setLoginPrompt] = useState(false);
  const [helpfulBusyId, setHelpfulBusyId] = useState<string | null>(null);
  const [helpfulError, setHelpfulError] = useState<string | null>(null);

  const [lightbox, setLightbox] = useState<{
    type: 'image' | 'video';
    url: string;
    alt: string;
  } | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const reviewsListRef = useRef<HTMLUListElement | null>(null);
  const [sectionNearViewport, setSectionNearViewport] = useState(initialUser !== undefined);

  useEffect(() => {
    return () => {
      if (popTimerRef.current !== null) clearTimeout(popTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (initialUser !== undefined) return;
    let active = true;
    void fetchCurrentUser().then((u) => {
      if (!active) return;
      setUser(u);
      setAuthLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [initialUser]);

  const fetchReviews = useCallback(
    async (opts: {
      filters: ReviewFilterDraft;
      sortValue: ReviewSort;
      pageNum: number;
    }) => {
      setLoading(true);
      setApiError(null);
      const params = new URLSearchParams();
      params.set('sort', opts.sortValue);
      params.set('page', String(opts.pageNum));
      params.set('pageSize', '10');
      if (opts.filters.stars.length > 0) params.set('stars', opts.filters.stars.join(','));
      if (opts.filters.topics.length > 0) params.set('topic', opts.filters.topics.join(','));
      if (opts.filters.hasMedia) params.set('hasMedia', 'true');

      const res = await apiRequest<ProductReviewsResponse>(
        `/api/public/pharmacy/${productSlug}/reviews?${params.toString()}`,
      );
      setLoading(false);
      if (!res.ok || !res.data) {
        setApiError(res.message ?? 'Unable to load reviews right now.');
        return;
      }
      setSummary(res.data.summary);
      setReviews(res.data.items);
      setPagination(res.data.pagination);
    },
    [productSlug],
  );

  // Refresh viewer-specific fields (owner pending media + viewerHasVotedHelpful) once near viewport & signed in
  useEffect(() => {
    if (!authLoaded || !user || initialUser !== undefined || !sectionNearViewport) return;
    void fetchReviews({ filters: appliedFilters, sortValue: sort, pageNum: page });
  }, [authLoaded, user?.id, sectionNearViewport]);

  useEffect(() => {
    if (!lightbox) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightbox(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      prevFocusRef.current?.focus();
    };
  }, [lightbox]);

  const toggleDraftStar = (star: number) => {
    setDraftFilters((prev) => ({
      ...prev,
      stars: prev.stars.includes(star)
        ? prev.stars.filter((s) => s !== star)
        : [...prev.stars, star],
    }));
  };

  const toggleDraftTopic = (topic: ReviewTopic) => {
    setDraftFilters((prev) => ({
      ...prev,
      topics: prev.topics.includes(topic)
        ? prev.topics.filter((t) => t !== topic)
        : [...prev.topics, topic],
    }));
  };

  const handleApplyFilters = () => {
    const next = { ...draftFilters };
    setAppliedFilters(next);
    setPage(1);
    void fetchReviews({ filters: next, sortValue: sort, pageNum: 1 });
  };

  const handleClearFilters = () => {
    const empty: ReviewFilterDraft = { stars: [], topics: [], hasMedia: false };
    setDraftFilters(empty);
    setAppliedFilters(empty);
    setPage(1);
    void fetchReviews({ filters: empty, sortValue: sort, pageNum: 1 });
  };

  const handleSortChange = (nextSort: ReviewSort) => {
    setSort(nextSort);
    setPage(1);
    void fetchReviews({ filters: appliedFilters, sortValue: nextSort, pageNum: 1 });
  };

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    void fetchReviews({ filters: appliedFilters, sortValue: sort, pageNum: nextPage });
  };

  const triggerHelpfulPop = (reviewId: string) => {
    setPoppingHelpfulId(reviewId);
    if (popTimerRef.current !== null) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => {
      setPoppingHelpfulId(null);
      popTimerRef.current = null;
    }, 320);
  };

  const handleToggleHelpful = async (review: ProductReviewItem) => {
    setHelpfulError(null);
    if (!user) {
      setLoginPrompt(true);
      toast.info('Sign in required', 'Please sign in to mark a review as helpful.');
      return;
    }
    if (review.isOwner) {
      const msg = 'You cannot mark your own review as helpful.';
      setHelpfulError(msg);
      toast.warning(msg);
      return;
    }
    setHelpfulBusyId(review.id);
    const res = await apiRequest<{
      reviewId: string;
      helpfulCount: number;
      viewerHasVotedHelpful: boolean;
    }>(`/api/pharmacy/reviews/${review.id}/helpful`, { method: 'POST' });
    setHelpfulBusyId(null);

    if (!res.ok || !res.data) {
      if (res.status === 401) {
        setLoginPrompt(true);
        toast.info('Sign in required', 'Please sign in to mark a review as helpful.');
        return;
      }
      const errMsg = res.message ?? 'Could not update helpful vote.';
      setHelpfulError(errMsg);
      toast.error('Helpful vote failed', errMsg);
      return;
    }

    triggerHelpfulPop(review.id);
    setReviews((prev) =>
      prev.map((item) =>
        item.id === review.id
          ? {
              ...item,
              helpfulCount: res.data!.helpfulCount,
              viewerHasVotedHelpful: res.data!.viewerHasVotedHelpful,
            }
          : item,
      ),
    );
    toast.success(
      res.data.viewerHasVotedHelpful ? 'Marked as helpful' : 'Helpful vote removed',
    );
  };

  const approvedGalleryMedia = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{
      type: 'image' | 'video';
      url: string;
      reviewerName: string;
      alt: string;
    }> = [];
    for (const rev of reviews) {
      const rawMedia =
        rev.mediaItems && rev.mediaItems.length > 0
          ? rev.mediaItems
          : rev.photoUrls.map((url) => ({
              type: 'image' as const,
              url,
              mimeType: 'image/webp',
              sizeBytes: 0,
              moderationStatus: 'APPROVED' as ReviewMediaStatus,
            }));
      let photoIdx = 0;
      for (const media of rawMedia) {
        if (media.moderationStatus !== 'APPROVED' || seen.has(media.url)) continue;
        seen.add(media.url);
        if (media.type === 'image') {
          photoIdx += 1;
          items.push({
            type: 'image',
            url: media.url,
            reviewerName: rev.reviewerName,
            alt: `Customer review photo ${photoIdx} by ${rev.reviewerName}`,
          });
        } else {
          items.push({
            type: 'video',
            url: media.url,
            reviewerName: rev.reviewerName,
            alt: `Customer review video by ${rev.reviewerName}`,
          });
        }
      }
    }
    return items;
  }, [reviews]);

  const reviewsKey = useMemo(() => reviews.map((r) => r.id).join(','), [reviews]);

  useGSAP(
    () => {
      const containerEl = reviewsListRef.current;
      if (!containerEl) return;
      const cards = Array.from(containerEl.querySelectorAll<HTMLElement>('[data-review-card]'));
      if (cards.length === 0) return;

      const reducedMotion =
        typeof window === 'undefined' ||
        typeof window.matchMedia !== 'function' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const rect = containerEl.getBoundingClientRect();
      const noLayout = rect.width === 0 && rect.height === 0;

      if (reducedMotion || noLayout) {
        gsap.set(cards, { opacity: 1, y: 0, clearProps: 'transform,opacity' });
        return;
      }

      const alreadyInView = rect.top <= window.innerHeight * 0.95;
      if (!alreadyInView && !scrollTriggerRegistered) {
        gsap.registerPlugin(ScrollTrigger);
        scrollTriggerRegistered = true;
      }
      const tween = gsap.fromTo(
        cards,
        { opacity: 0, y: 14 },
        {
          opacity: 1,
          y: 0,
          duration: 0.34,
          stagger: 0.05,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          ...(alreadyInView
            ? {}
            : {
                scrollTrigger: {
                  trigger: containerEl,
                  start: 'top 92%',
                  once: true,
                },
              }),
        },
      );

      if (!alreadyInView) {
        ScrollTrigger.refresh();
      }

      const onBeforePrint = () => {
        tween.progress(1);
        gsap.set(cards, { opacity: 1, y: 0, clearProps: 'transform,opacity' });
      };
      window.addEventListener('beforeprint', onBeforePrint);
      return () => {
        window.removeEventListener('beforeprint', onBeforePrint);
      };
    },
    { scope: reviewsListRef, dependencies: [reviewsKey, viewMode, loading], revertOnUpdate: true },
  );

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; remove: () => void }> = [];
    for (const star of appliedFilters.stars) {
      chips.push({
        key: `star-${star}`,
        label: `${star} star${star === 1 ? '' : 's'}`,
        remove: () => {
          const next = {
            ...appliedFilters,
            stars: appliedFilters.stars.filter((s) => s !== star),
          };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void fetchReviews({ filters: next, sortValue: sort, pageNum: 1 });
        },
      });
    }
    for (const topic of appliedFilters.topics) {
      chips.push({
        key: `topic-${topic}`,
        label: REVIEW_TOPIC_LABELS[topic],
        remove: () => {
          const next = {
            ...appliedFilters,
            topics: appliedFilters.topics.filter((t) => t !== topic),
          };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void fetchReviews({ filters: next, sortValue: sort, pageNum: 1 });
        },
      });
    }
    if (appliedFilters.hasMedia) {
      chips.push({
        key: 'has-media',
        label: 'With photo/video',
        remove: () => {
          const next = { ...appliedFilters, hasMedia: false };
          setAppliedFilters(next);
          setDraftFilters(next);
          setPage(1);
          void fetchReviews({ filters: next, sortValue: sort, pageNum: 1 });
        },
      });
    }
    return chips;
  }, [appliedFilters, fetchReviews, sort]);

  return (
    <section id="product-review" aria-labelledby="product-review-heading" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="product-review-heading"
          className="font-display text-xl font-bold tracking-[-0.015em] text-cf-ink"
        >
          Reviews
        </h2>
        <span className="font-mono text-xs text-cf-muted tabular-nums">
          {summary.totalReviews} {summary.totalReviews === 1 ? 'review' : 'reviews'}
        </span>
      </div>

      <LazySection
        anchorId="product-review-body"
        onVisible={() => setSectionNearViewport(true)}
        fallback={
          <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-[300px_1fr]">
            <LoadingSkeleton heightClass="h-80" label="Loading review summary and filters" />
            <div className="space-y-3">
              <LoadingSkeleton heightClass="h-32" label="Loading reviews" />
              <LoadingSkeleton heightClass="h-32" label="Loading reviews" />
            </div>
          </div>
        }
      >
        {/* Balanced 2-column layout on desktop (Summary + Filters | Sort + Review Cards) */}
        <div
          data-testid="reviews-two-column"
          className="mt-4 grid grid-cols-1 items-start gap-6 lg:grid-cols-[300px_1fr]"
        >
          {/* Left Column: Sticky Tabular Score Anchor + Staged Multi-Checkbox Filters */}
          <aside className="space-y-4 lg:sticky lg:top-24">
            <div
              data-testid="review-score-anchor"
              className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card tabular-nums"
            >
              {summary.totalReviews > 0 ? (
                <div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-4xl font-bold tracking-tight text-cf-ink tabular-nums">
                      {summary.averageRating.toFixed(1)}
                    </span>
                    <div className="space-y-1">
                      <StarRow rating={summary.averageRating} sizeClass="h-4 w-4" />
                      <p className="text-xs font-medium text-cf-muted tabular-nums">
                        out of 5 ({summary.totalReviews}{' '}
                        {summary.totalReviews === 1 ? 'review' : 'reviews'})
                      </p>
                    </div>
                  </div>

                  {summary.satisfactionPercent !== null ? (
                    <p
                      data-testid="review-satisfaction-summary"
                      className="mt-3 inline-flex w-fit items-center rounded-pill bg-[#DCFCE7] px-3 py-1 text-xs font-semibold text-[#14532D] tabular-nums"
                    >
                      {summary.satisfactionPercent}% of customers satisfied (4-5 stars)
                    </p>
                  ) : null}

                  <div className="mt-4 space-y-2" aria-label="Star rating distribution">
                    {STAR_OPTIONS.map((star) => {
                      const count = summary.distribution[star] ?? 0;
                      const pct =
                        summary.totalReviews > 0
                          ? Math.round((count / summary.totalReviews) * 100)
                          : 0;
                      return (
                        <div key={star} className="flex items-center gap-2.5 text-xs">
                          <span className="inline-flex w-9 shrink-0 items-center gap-1 font-mono font-semibold text-cf-ink tabular-nums">
                            <span>{star}</span>
                            <Star
                              className="h-3 w-3 fill-amber-400 text-amber-500"
                              aria-hidden="true"
                            />
                          </span>
                          <div className="h-2.5 flex-1 overflow-hidden rounded-pill bg-cf-cyan/70">
                            <div
                              className="h-full rounded-pill bg-cf-navy transition-all duration-base"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-7 shrink-0 text-right font-mono text-cf-muted tabular-nums">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <p className="font-display text-sm font-bold text-cf-ink">No reviews yet</p>
                  <p className="mt-1 text-xs leading-relaxed text-cf-muted">
                    Customer satisfaction metrics appear once buyers complete an order and leave a
                    review.
                  </p>
                </div>
              )}
            </div>

            {/* Compact multi-checkbox filter card staged behind explicit Apply */}
            <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
              <div className="flex items-center justify-between gap-2 pb-3">
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-bold text-cf-ink">Filter Reviews</span>
                  {activeChips.length > 0 ? (
                    <span
                      data-testid="review-active-filter-count"
                      className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-pill bg-cf-navy px-1.5 font-mono text-[10px] font-semibold text-white tabular-nums"
                    >
                      {activeChips.length}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="space-y-4">
                <fieldset className="space-y-1.5">
                  <legend className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                    Star Rating
                  </legend>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 lg:grid-cols-1">
                    {STAR_OPTIONS.map((star) => (
                      <label
                        key={star}
                        className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                      >
                        <input
                          type="checkbox"
                          checked={draftFilters.stars.includes(star)}
                          onChange={() => toggleDraftStar(star)}
                          className="h-3.5 w-3.5 rounded border-cf-border-strong accent-cf-navy"
                        />
                        <span>
                          {star} star{star === 1 ? '' : 's'}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="space-y-1.5">
                  <legend className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                    Product Topic
                  </legend>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 lg:grid-cols-1">
                    {REVIEW_TOPICS.map((topic) => (
                      <label
                        key={topic}
                        className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                      >
                        <input
                          type="checkbox"
                          checked={draftFilters.topics.includes(topic)}
                          onChange={() => toggleDraftTopic(topic)}
                          className="h-3.5 w-3.5 rounded border-cf-border-strong accent-cf-navy"
                        />
                        <span>{REVIEW_TOPIC_LABELS[topic]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                    Media
                  </p>
                  <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-xs text-cf-ink">
                    <input
                      type="checkbox"
                      checked={draftFilters.hasMedia}
                      onChange={(e) =>
                        setDraftFilters((prev) => ({ ...prev, hasMedia: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded border-cf-border-strong accent-cf-navy"
                    />
                    <span>With photo/video</span>
                  </label>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleApplyFilters}
                    className="flex-1 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy transition-colors hover:bg-cf-sky-hover"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-2 text-xs font-semibold text-cf-muted hover:text-cf-navy"
                  >
                    Clear all
                  </button>
                </div>
              </div>
            </div>
          </aside>

          {/* Right Column: Media Strip + View Toggle + Sort + Active Chips + Reviews + Pagination */}
          <div className="min-w-0 space-y-4">
            {approvedGalleryMedia.length > 0 ? (
              <div
                data-testid="review-media-strip"
                className="rounded-lg border border-cf-border bg-cf-surface/90 p-3.5 shadow-card"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold text-cf-ink">
                    Customer Photos &amp; Videos
                  </span>
                  <span className="font-mono text-[11px] text-cf-muted tabular-nums">
                    {approvedGalleryMedia.length}{' '}
                    {approvedGalleryMedia.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className="cf-edge-fade-x cf-no-scrollbar flex gap-2.5 overflow-x-auto px-3 py-1">
                  {approvedGalleryMedia.map((media) =>
                    media.type === 'image' ? (
                      <button
                        key={media.url}
                        type="button"
                        onClick={() =>
                          setLightbox({ type: 'image', url: media.url, alt: media.alt })
                        }
                        className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-md border border-cf-border bg-white shadow-sm transition-transform duration-micro hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                      >
                        <img
                          src={media.url}
                          alt={media.alt}
                          width={80}
                          height={80}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ) : (
                      <button
                        key={media.url}
                        type="button"
                        data-testid="review-media-strip-video"
                        aria-label={`Play ${media.alt}`}
                        onClick={() =>
                          setLightbox({ type: 'video', url: media.url, alt: media.alt })
                        }
                        className="group relative flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-cf-border bg-cf-navy text-white shadow-sm transition-transform duration-micro hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                      >
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-cf-navy shadow-sm">
                          <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                        </span>
                        <span className="sr-only">Play video review</span>
                      </button>
                    ),
                  )}
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <TabPillGlide<ReviewViewMode>
                  items={VIEW_MODE_TABS}
                  activeId={viewMode}
                  onChange={setViewMode}
                  ariaLabel="Review layout view"
                  size="sm"
                />
                {activeChips.map((chip) => (
                  <span
                    key={chip.key}
                    className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-cf-cyan/70 px-2.5 py-0.5 text-xs font-medium text-cf-navy"
                  >
                    <span>{chip.label}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${chip.label}`}
                      onClick={chip.remove}
                      className="rounded-full p-0.5 hover:bg-cf-sky"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>

              <div className="ml-auto flex items-center gap-2">
                <label htmlFor={sortSelectId} className="text-xs font-medium text-cf-muted">
                  Sort by
                </label>
                <select
                  id={sortSelectId}
                  value={sort}
                  onChange={(e) => handleSortChange(e.target.value as ReviewSort)}
                  className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {loginPrompt ? (
              <div
                role="note"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-4 py-2.5 text-xs font-medium text-cf-umber"
              >
                <span>Please sign in to mark a review as helpful.</span>
                <div className="flex items-center gap-2">
                  <Link
                    href="/login"
                    className="rounded-pill bg-cf-navy px-3.5 py-1 text-xs font-semibold text-white"
                  >
                    Sign in
                  </Link>
                  <button
                    type="button"
                    onClick={() => setLoginPrompt(false)}
                    className="rounded-md p-1 text-cf-umber hover:bg-cf-apricot-hover"
                    aria-label="Dismiss sign in notice"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : null}

            {helpfulError ? (
              <div
                role="alert"
                className="rounded-md border border-[#FECACA] bg-[#FEE2E2] px-4 py-2 text-xs font-medium text-[#7F1D1D]"
              >
                {helpfulError}
              </div>
            ) : null}

            {apiError ? (
              <ApiErrorBanner
                message={apiError}
                onRetry={() =>
                  void fetchReviews({ filters: appliedFilters, sortValue: sort, pageNum: page })
                }
              />
            ) : null}

            {loading ? (
              <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading reviews">
                <span className="sr-only">Loading reviews</span>
                <LoadingSkeleton heightClass="h-32" label="Loading review card" />
                <LoadingSkeleton heightClass="h-32" label="Loading review card" />
              </div>
            ) : reviews.length > 0 ? (
              <ul
                ref={reviewsListRef}
                data-testid="reviews-items-container"
                className={
                  viewMode === 'cards'
                    ? 'grid grid-cols-1 gap-4 md:grid-cols-2'
                    : 'space-y-3'
                }
                aria-label="Customer reviews"
              >
                {reviews.map((rev) => {
                  const mediaItems =
                    rev.mediaItems && rev.mediaItems.length > 0
                      ? rev.mediaItems
                      : rev.photoUrls.map((url) => ({
                          type: 'image' as const,
                          url,
                          mimeType: 'image/webp',
                          sizeBytes: 0,
                          moderationStatus: 'APPROVED' as ReviewMediaStatus,
                        }));
                  const photos = mediaItems.filter((m) => m.type === 'image');
                  const videos = mediaItems.filter((m) => m.type === 'video');
                  const isLongComment = rev.comment.length > REVIEW_TRUNCATE_CHARS;
                  const isExpanded = Boolean(expandedReviewIds[rev.id]);

                  return (
                    <li
                      key={rev.id}
                      data-review-card
                      className="flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-bold text-cf-ink">
                            {rev.reviewerName}
                          </span>
                          {rev.isDoctorBadge ? (
                            <span className="rounded-pill bg-cf-cyan px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                              Doctor
                            </span>
                          ) : null}
                          {rev.topic ? (
                            <span className="rounded-pill border border-cf-border bg-white px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                              {REVIEW_TOPIC_LABELS[rev.topic]}
                            </span>
                          ) : null}
                          {rev.isOwner && rev.mediaModerationStatus ? (
                            <OwnerModerationBadge status={rev.mediaModerationStatus} />
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-cf-muted">
                          <span
                            aria-label={`${rev.rating} out of 5 stars`}
                            className="inline-flex items-center gap-1.5"
                          >
                            <StarRow rating={rev.rating} sizeClass="h-3.5 w-3.5" />
                            <span className="sr-only">{rev.rating}/5</span>
                          </span>
                          <span className="font-mono text-[11px] tabular-nums">
                            {rev.createdAtWib}
                          </span>
                        </div>
                      </div>

                      <p
                        className={`mt-2.5 text-sm leading-relaxed text-cf-ink ${
                          isLongComment && !isExpanded ? 'line-clamp-4' : ''
                        }`}
                      >
                        {rev.comment}
                      </p>

                      {isLongComment ? (
                        <button
                          type="button"
                          data-testid="review-read-more"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedReviewIds((prev) => ({
                              ...prev,
                              [rev.id]: !prev[rev.id],
                            }))
                          }
                          className="mt-1.5 w-fit rounded-sm text-xs font-semibold text-cf-navy transition-colors hover:text-cf-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                        >
                          {isExpanded ? 'Show less' : 'Read more'}
                        </button>
                      ) : null}

                      {photos.length > 0 ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {photos.map((photo, idx) => (
                            <button
                              key={photo.url}
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  type: 'image',
                                  url: photo.url,
                                  alt: `Review photo ${idx + 1} by ${rev.reviewerName}`,
                                })
                              }
                              className="overflow-hidden rounded-md border border-cf-border bg-white focus:outline-none focus:ring-2 focus:ring-cf-sky"
                            >
                              <img
                                src={photo.url}
                                alt={`Review photo ${idx + 1} by ${rev.reviewerName}`}
                                width={96}
                                height={96}
                                loading="lazy"
                                decoding="async"
                                className="h-24 w-24 object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {videos.length > 0 ? (
                        <div className="mt-3 space-y-2">
                          {videos.map((video) => (
                            <video
                              key={video.url}
                              src={video.url}
                              controls
                              preload="metadata"
                              className="max-h-72 w-full max-w-md rounded-md border border-cf-border bg-slate-900"
                            />
                          ))}
                        </div>
                      ) : null}

                      <div className="mt-auto flex items-center gap-3 pt-4">
                        <button
                          type="button"
                          disabled={helpfulBusyId === rev.id || Boolean(rev.isOwner)}
                          aria-pressed={Boolean(rev.viewerHasVotedHelpful)}
                          onClick={() => void handleToggleHelpful(rev)}
                          className={`inline-flex items-center gap-1.5 rounded-pill border px-3 py-1 text-xs font-semibold transition-all duration-micro disabled:cursor-not-allowed disabled:opacity-60 ${
                            poppingHelpfulId === rev.id ? 'cf-helpful-pop' : ''
                          } ${
                            rev.viewerHasVotedHelpful
                              ? 'border-cf-navy bg-cf-sky text-cf-navy'
                              : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                          }`}
                        >
                          <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Helpful</span>
                          <span className="font-mono tabular-nums">({rev.helpfulCount ?? 0})</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState
                icon={<Star className="h-5 w-5" aria-hidden="true" />}
                title={
                  activeChips.length > 0
                    ? 'No reviews match your selected filters'
                    : 'No reviews yet'
                }
                description={
                  activeChips.length > 0
                    ? 'Clear one or more filters to view all reviews.'
                    : 'Reviews can be submitted by customers once their completed order containing this medicine is confirmed received.'
                }
              />
            )}

            {/* Pagination */}
            {pagination.totalPages > 1 ? (
              <div className="flex items-center justify-between pt-2 text-xs text-cf-muted">
                <span className="font-mono tabular-nums">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() => handlePageChange(Math.max(1, page - 1))}
                    className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 font-semibold text-cf-navy disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= pagination.totalPages || loading}
                    onClick={() => handlePageChange(page + 1)}
                    className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 font-semibold text-cf-navy disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </LazySection>

      {/* Accessible Photo & Video Lightbox */}
      {lightbox ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.type === 'video' ? 'Review video viewer' : 'Review photo viewer'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2942]/70 p-4 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setLightbox(null);
          }}
        >
          <div className="relative max-h-[90vh] max-w-3xl overflow-hidden rounded-lg border border-cf-border-strong bg-cf-surface p-3 shadow-modal">
            <button
              type="button"
              aria-label={lightbox.type === 'video' ? 'Close video viewer' : 'Close photo lightbox'}
              onClick={() => setLightbox(null)}
              className="absolute right-3 top-3 z-10 rounded-full bg-cf-surface/95 p-1.5 text-cf-navy shadow-card hover:bg-cf-cyan"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {lightbox.type === 'video' ? (
              <video
                src={lightbox.url}
                controls
                preload="metadata"
                aria-label={lightbox.alt}
                className="max-h-[82vh] w-full max-w-2xl rounded bg-slate-900"
              />
            ) : (
              <img
                src={lightbox.url}
                alt={lightbox.alt}
                className="max-h-[82vh] w-auto max-w-full rounded object-contain"
              />
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
