'use client';

import {
  REVIEW_MEDIA_STATUSES,
  REVIEW_TOPICS,
  REVIEW_TOPIC_LABELS,
  type ReviewMediaStatus,
  type ReviewTopic,
} from '@clinic-fourteens/shared';
import {
  Eye,
  Filter,
  Image as ImageIcon,
  MoreHorizontal,
  ShieldCheck,
  Star,
  Video,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { SearchAutocomplete } from '@/components/ui/SearchAutocomplete';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useRefreshAdminBell } from '../_components/AdminShell';
import { adminApi } from '../_components/admin-ops-api';

interface AdminReviewMediaItem {
  type: 'image' | 'video';
  url: string;
  mimeType: string;
  sizeBytes: number;
  moderationStatus: ReviewMediaStatus;
}

interface AdminReviewRow {
  id: string;
  opaqueRef: string;
  productId: string;
  productName: string;
  productSlug: string;
  reviewerLabel: string;
  rating: number;
  topic: ReviewTopic | null;
  comment: string;
  mediaModerationStatus: ReviewMediaStatus;
  hasMedia: boolean;
  mediaItems: AdminReviewMediaItem[];
  helpfulCount: number;
  createdAt: string;
  createdAtWib: string;
}

interface AdminReviewsResponse {
  kpis: {
    pendingMedia: number;
    approvedMedia: number;
    hiddenOrRejected: number;
    totalWithMedia: number;
  };
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalItems: number;
    totalPages: number;
  };
  items: AdminReviewRow[];
}

interface ModerationFilterState {
  status: ReviewMediaStatus[];
  topic: ReviewTopic[];
  hasMediaOnly: boolean;
  from: string;
  to: string;
}

type ModerationTargetStatus = 'APPROVED' | 'HIDDEN' | 'REJECTED';

const STATUS_BADGE: Record<ReviewMediaStatus, string> = {
  PENDING: 'bg-cf-apricot text-cf-umber',
  APPROVED: 'bg-[#DCFCE7] text-[#14532D]',
  HIDDEN: 'bg-[#E2E8F0] text-[#334155]',
  REJECTED: 'bg-[#FEE2E2] text-[#7F1D1D]',
};

const MODERATION_META: Record<
  ModerationTargetStatus,
  { label: string; phrase: string; mode: 'routine' | 'destructive'; description: string }
> = {
  APPROVED: {
    label: 'Approve Media',
    phrase: 'APPROVE',
    mode: 'routine',
    description: 'Publish the attached photo/video media to the public Product Review section.',
  },
  HIDDEN: {
    label: 'Hide Media',
    phrase: 'HIDE',
    mode: 'routine',
    description: 'Remove the attached media from public view immediately while keeping the review record.',
  },
  REJECTED: {
    label: 'Reject Media',
    phrase: 'REJECT',
    mode: 'destructive',
    description: 'Reject this media permanently and lock the review against customer re-editing.',
  },
};

export interface AdminReviewsViewProps {
  adminPrefixOverride?: string;
}

export function AdminReviewsView({ adminPrefixOverride }: AdminReviewsViewProps) {
  const ctxPrefix = useAdminPrefix();
  const adminPrefix = adminPrefixOverride ?? ctxPrefix;
  const refreshBell = useRefreshAdminBell();

  const [data, setData] = useState<AdminReviewsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [appliedFilters, setAppliedFilters] = useState<ModerationFilterState>({
    status: [],
    topic: [],
    hasMediaOnly: false,
    from: '',
    to: '',
  });
  const [draftFilters, setDraftFilters] = useState<ModerationFilterState>({
    status: [],
    topic: [],
    hasMediaOnly: false,
    from: '',
    to: '',
  });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement | null>(null);
  const filtersPanelId = useId();
  const noteInputId = useId();

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [previewReview, setPreviewReview] = useState<AdminReviewRow | null>(null);
  const [confirmState, setConfirmState] = useState<{
    review: AdminReviewRow;
    nextStatus: ModerationTargetStatus;
  } | null>(null);
  const [reasonNote, setReasonNote] = useState('');
  const [mutating, setMutating] = useState(false);

  const loadReviews = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setApiError(null);
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('pageSize', '20');
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (appliedFilters.status.length > 0) params.set('status', appliedFilters.status.join(','));
    if (appliedFilters.topic.length > 0) params.set('topic', appliedFilters.topic.join(','));
    if (appliedFilters.hasMediaOnly) params.set('hasMedia', 'true');
    if (appliedFilters.from) params.set('from', appliedFilters.from);
    if (appliedFilters.to) params.set('to', appliedFilters.to);

    const res = await adminApi<AdminReviewsResponse>(adminPrefix, `/reviews?${params.toString()}`);
    if (res.ok && res.data) {
      setData(res.data);
    } else {
      setApiError(res.message ?? 'Unable to load product reviews for moderation.');
    }
    setLoading(false);
  }, [adminPrefix, page, searchQuery, appliedFilters]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  useEffect(() => {
    if (!filtersOpen && !openMenuId && !previewReview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFiltersOpen(false);
        setOpenMenuId(null);
        setPreviewReview(null);
      }
    };
    const onMouseDown = (event: MouseEvent) => {
      if (filtersOpen && filtersRef.current && !filtersRef.current.contains(event.target as Node)) {
        setFiltersOpen(false);
      }
      if (openMenuId) {
        const target = event.target as HTMLElement;
        if (!target.closest('[data-review-action-menu]')) {
          setOpenMenuId(null);
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [filtersOpen, openMenuId, previewReview]);

  const toggleDraftStatus = (status: ReviewMediaStatus) => {
    setDraftFilters((prev) => ({
      ...prev,
      status: prev.status.includes(status)
        ? prev.status.filter((s) => s !== status)
        : [...prev.status, status],
    }));
  };

  const toggleDraftTopic = (topic: ReviewTopic) => {
    setDraftFilters((prev) => ({
      ...prev,
      topic: prev.topic.includes(topic)
        ? prev.topic.filter((t) => t !== topic)
        : [...prev.topic, topic],
    }));
  };

  const applyFilters = () => {
    if (draftFilters.from && draftFilters.to && draftFilters.from > draftFilters.to) {
      setValidationError('Start date cannot be after end date.');
      return;
    }
    setValidationError(null);
    setAppliedFilters({ ...draftFilters });
    setPage(1);
    setFiltersOpen(false);
  };

  const clearAllFilters = () => {
    const empty: ModerationFilterState = {
      status: [],
      topic: [],
      hasMediaOnly: false,
      from: '',
      to: '',
    };
    setDraftFilters(empty);
    setAppliedFilters(empty);
    setValidationError(null);
    setPage(1);
  };

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; remove: () => void }> = [];
    for (const st of appliedFilters.status) {
      chips.push({
        key: `status-${st}`,
        label: `Status: ${st}`,
        remove: () => {
          const next = appliedFilters.status.filter((v) => v !== st);
          setAppliedFilters((p) => ({ ...p, status: next }));
          setDraftFilters((p) => ({ ...p, status: next }));
          setPage(1);
        },
      });
    }
    for (const tp of appliedFilters.topic) {
      chips.push({
        key: `topic-${tp}`,
        label: `Topic: ${REVIEW_TOPIC_LABELS[tp]}`,
        remove: () => {
          const next = appliedFilters.topic.filter((v) => v !== tp);
          setAppliedFilters((p) => ({ ...p, topic: next }));
          setDraftFilters((p) => ({ ...p, topic: next }));
          setPage(1);
        },
      });
    }
    if (appliedFilters.hasMediaOnly) {
      chips.push({
        key: 'has-media',
        label: 'With photo/video',
        remove: () => {
          setAppliedFilters((p) => ({ ...p, hasMediaOnly: false }));
          setDraftFilters((p) => ({ ...p, hasMediaOnly: false }));
          setPage(1);
        },
      });
    }
    if (appliedFilters.from) {
      chips.push({
        key: 'from',
        label: `From: ${appliedFilters.from}`,
        remove: () => {
          setAppliedFilters((p) => ({ ...p, from: '' }));
          setDraftFilters((p) => ({ ...p, from: '' }));
          setPage(1);
        },
      });
    }
    if (appliedFilters.to) {
      chips.push({
        key: 'to',
        label: `To: ${appliedFilters.to}`,
        remove: () => {
          setAppliedFilters((p) => ({ ...p, to: '' }));
          setDraftFilters((p) => ({ ...p, to: '' }));
          setPage(1);
        },
      });
    }
    return chips;
  }, [appliedFilters]);

  const kpiItems: AdminKpiItem[] = [
    {
      id: 'pending-media',
      label: 'Pending Media',
      value: String(data?.kpis.pendingMedia ?? 0),
      trend: (data?.kpis.pendingMedia ?? 0) > 0 ? 'Needs review' : 'Queue clear',
      tone: (data?.kpis.pendingMedia ?? 0) > 0 ? 'warning' : 'success',
      tooltip: 'Customer reviews with uploaded photos or videos waiting for moderator approval before public display.',
      onFilter: () => {
        const next: ModerationFilterState = {
          status: ['PENDING'],
          topic: [],
          hasMediaOnly: true,
          from: '',
          to: '',
        };
        setDraftFilters(next);
        setAppliedFilters(next);
        setPage(1);
      },
    },
    {
      id: 'approved-media',
      label: 'Approved Media',
      value: String(data?.kpis.approvedMedia ?? 0),
      trend: 'Live on storefront',
      tone: 'success',
      tooltip: 'Verified purchase reviews whose photos or videos are approved for public product pages.',
      onFilter: () => {
        const next: ModerationFilterState = {
          status: ['APPROVED'],
          topic: [],
          hasMediaOnly: true,
          from: '',
          to: '',
        };
        setDraftFilters(next);
        setAppliedFilters(next);
        setPage(1);
      },
    },
    {
      id: 'hidden-rejected',
      label: 'Hidden / Rejected',
      value: String(data?.kpis.hiddenOrRejected ?? 0),
      trend: 'Blocked from public',
      tone: (data?.kpis.hiddenOrRejected ?? 0) > 0 ? 'danger' : 'default',
      tooltip: 'Review media removed from public view by moderation. Rejected items are locked from customer re-editing.',
    },
    {
      id: 'total-media',
      label: 'Total With Media',
      value: String(data?.kpis.totalWithMedia ?? 0),
      trend: 'All statuses',
      tooltip: 'Total verified product reviews that include at least one attached photo or video.',
    },
  ];

  const handleOpenConfirm = (review: AdminReviewRow, nextStatus: ModerationTargetStatus) => {
    setOpenMenuId(null);
    setReasonNote('');
    setConfirmState({ review, nextStatus });
  };

  const handleConfirmModeration = async () => {
    if (!confirmState || !adminPrefix) return;
    setMutating(true);
    setApiError(null);
    setFeedback(null);

    const res = await adminApi<{ mediaModerationStatus: ReviewMediaStatus }>(
      adminPrefix,
      `/reviews/${confirmState.review.id}/media-moderation`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          status: confirmState.nextStatus,
          ...(reasonNote.trim() ? { reasonNote: reasonNote.trim() } : {}),
        }),
      },
    );

    setMutating(false);
    if (!res.ok) {
      setApiError(res.message ?? 'Could not update moderation status.');
      setConfirmState(null);
      return;
    }

    setFeedback(
      `Review ${confirmState.review.opaqueRef} media updated to ${confirmState.nextStatus}.`,
    );
    setConfirmState(null);
    setPreviewReview(null);
    setReasonNote('');
    refreshBell();
    await loadReviews();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-cf-ink">
          Review Moderation
        </h1>
        <p className="mt-1 text-sm text-cf-muted">
          Inspect verified-purchase photos and videos stored in private quarantine before approving public display.
        </p>
      </div>

      <AdminKpiStrip items={kpiItems} />

      {feedback ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-cf-border bg-[#DCFCE7] px-4 py-2.5 text-xs font-medium text-[#14532D]"
        >
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {validationError ? <ValidationErrorBanner message={validationError} /> : null}
      {apiError ? <ApiErrorBanner message={apiError} onRetry={() => void loadReviews()} /> : null}

      {/* Search & Compact Multi-Select Filters Grid */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchAutocomplete
          value={searchQuery}
          onChange={(val) => {
            setSearchQuery(val);
            setPage(1);
          }}
          endpoint="/api/ops/search/suggest?scope=reviews"
          placeholder="Search product name, comment, or ID..."
          ariaLabel="Search reviews"
          containerClassName="min-w-[220px] flex-1 max-w-md"
          inputClassName="w-full rounded-pill border border-cf-border-strong bg-white py-2 pl-9 pr-4 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          onSelectSuggestion={(item) => {
            setSearchQuery(item.value);
            setPage(1);
          }}
        />

        <div ref={filtersRef} className="relative">
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls={filtersPanelId}
            onClick={() => {
              setDraftFilters({ ...appliedFilters });
              setFiltersOpen((prev) => !prev);
            }}
            className="inline-flex items-center gap-2 rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy transition-colors hover:bg-cf-cyan"
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Filters</span>
            {activeChips.length > 0 ? (
              <span
                data-testid="admin-review-filter-count"
                className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-pill bg-cf-navy px-1.5 font-mono text-[10px] font-semibold text-white tabular-nums"
              >
                {activeChips.length}
              </span>
            ) : null}
          </button>

          {filtersOpen ? (
            <>
              <div
                className="fixed inset-0 z-40 bg-[#0F2942]/25 md:hidden"
                aria-hidden="true"
                onClick={() => setFiltersOpen(false)}
              />
              <div
                id={filtersPanelId}
                role="region"
                aria-label="Review moderation filters"
                className="fixed inset-x-0 bottom-0 z-50 max-h-[82vh] overflow-y-auto rounded-t-lg border border-cf-border-strong bg-cf-surface p-5 shadow-modal md:absolute md:inset-x-auto md:bottom-auto md:right-0 md:top-11 md:w-[540px] md:rounded-lg"
              >
                <div className="mb-4 flex items-center justify-between border-b border-cf-border pb-2.5">
                  <span className="font-display text-sm font-bold text-cf-ink">
                    Filter Reviews
                  </span>
                  <button
                    type="button"
                    aria-label="Close filters"
                    onClick={() => setFiltersOpen(false)}
                    className="rounded-md p-1 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
                  <fieldset className="space-y-1.5">
                    <legend className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                      Status
                    </legend>
                    {REVIEW_MEDIA_STATUSES.map((st) => (
                      <label
                        key={st}
                        className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                      >
                        <input
                          type="checkbox"
                          checked={draftFilters.status.includes(st)}
                          onChange={() => toggleDraftStatus(st)}
                          className="h-3.5 w-3.5 rounded border-cf-border-strong text-cf-navy focus:ring-cf-sky"
                        />
                        <span>{st}</span>
                      </label>
                    ))}
                  </fieldset>

                  <fieldset className="space-y-1.5">
                    <legend className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                      Topic
                    </legend>
                    {REVIEW_TOPICS.map((tp) => (
                      <label
                        key={tp}
                        className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                      >
                        <input
                          type="checkbox"
                          checked={draftFilters.topic.includes(tp)}
                          onChange={() => toggleDraftTopic(tp)}
                          className="h-3.5 w-3.5 rounded border-cf-border-strong text-cf-navy focus:ring-cf-sky"
                        />
                        <span>{REVIEW_TOPIC_LABELS[tp]}</span>
                      </label>
                    ))}
                  </fieldset>

                  <div className="col-span-2 space-y-2.5 md:col-span-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                      Media &amp; Date (UTC)
                    </p>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink">
                      <input
                        type="checkbox"
                        checked={draftFilters.hasMediaOnly}
                        onChange={(e) =>
                          setDraftFilters((p) => ({ ...p, hasMediaOnly: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 rounded border-cf-border-strong text-cf-navy focus:ring-cf-sky"
                      />
                      <span>With photo/video</span>
                    </label>
                    <div>
                      <label className="block text-[11px] text-cf-muted">From</label>
                      <input
                        type="date"
                        value={draftFilters.from}
                        onChange={(e) => setDraftFilters((p) => ({ ...p, from: e.target.value }))}
                        className="mt-0.5 w-full rounded-md border border-cf-border-strong bg-white px-2 py-1 text-xs text-cf-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-cf-muted">To</label>
                      <input
                        type="date"
                        value={draftFilters.to}
                        onChange={(e) => setDraftFilters((p) => ({ ...p, to: e.target.value }))}
                        className="mt-0.5 w-full rounded-md border border-cf-border-strong bg-white px-2 py-1 text-xs text-cf-ink"
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-cf-border pt-3">
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-xs font-semibold text-cf-muted hover:text-cf-navy"
                  >
                    Clear all
                  </button>
                  <button
                    type="button"
                    onClick={applyFilters}
                    className="rounded-pill bg-cf-sky px-5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Removable active chips */}
      {activeChips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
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
          <button
            type="button"
            onClick={clearAllFilters}
            className="px-2 text-xs font-semibold text-cf-navy"
          >
            Clear all
          </button>
        </div>
      ) : null}

      {/* Table */}
      <div className="rounded-lg border border-cf-border bg-cf-surface shadow-card">
        {loading ? (
          <div className="space-y-3 p-5">
            <LoadingSkeleton heightClass="h-12" label="Loading reviews table" />
            <LoadingSkeleton heightClass="h-12" label="Loading reviews row" />
            <LoadingSkeleton heightClass="h-12" label="Loading reviews row" />
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<ShieldCheck className="h-5 w-5" aria-hidden="true" />}
              title="No matching reviews found"
              description="Try widening your filters or clearing the search term."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="border-b border-cf-border bg-cf-cyan/35 text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <tr>
                  <th className="px-4 py-3">Review</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Rating / Topic</th>
                  <th className="px-4 py-3">Media</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cf-border">
                {data.items.map((row) => {
                  const photoCount = row.mediaItems.filter((m) => m.type === 'image').length;
                  const videoCount = row.mediaItems.filter((m) => m.type === 'video').length;
                  const menuOpen = openMenuId === row.id;

                  return (
                    <tr key={row.id} className="align-top hover:bg-cf-cyan/15">
                      <td className="px-4 py-3.5 max-w-xs">
                        <p className="font-mono text-[11px] font-semibold text-cf-navy tabular-nums">
                          {row.opaqueRef} · {row.reviewerLabel}
                        </p>
                        <p className="mt-1 line-clamp-2 text-xs text-cf-ink">{row.comment}</p>
                        <p className="mt-1 font-mono text-[10px] text-cf-muted tabular-nums">
                          {row.createdAtWib}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <Link
                          href={`/pharmacy/${row.productSlug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-semibold text-cf-navy"
                        >
                          {row.productName}
                        </Link>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-cf-umber tabular-nums">
                          <Star className="h-3.5 w-3.5" aria-hidden="true" />
                          {row.rating}/5
                        </span>
                        {row.topic ? (
                          <p className="mt-1 inline-block rounded-pill bg-cf-cyan/60 px-2 py-0.5 text-[10px] font-medium text-cf-navy">
                            {REVIEW_TOPIC_LABELS[row.topic]}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5">
                        {row.hasMedia ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-cf-ink">
                            {photoCount > 0 ? (
                              <span className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-white px-2 py-0.5 text-[11px]">
                                <ImageIcon className="h-3 w-3 text-cf-navy" aria-hidden="true" />
                                {photoCount}
                              </span>
                            ) : null}
                            {videoCount > 0 ? (
                              <span className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-white px-2 py-0.5 text-[11px]">
                                <Video className="h-3 w-3 text-cf-navy" aria-hidden="true" />
                                {videoCount}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-cf-muted">Text only</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-block rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[row.mediaModerationStatus]}`}
                        >
                          {row.mediaModerationStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div
                          data-review-action-menu
                          className="relative inline-flex justify-end"
                        >
                          <button
                            type="button"
                            aria-label={`More actions for ${row.opaqueRef}`}
                            aria-expanded={menuOpen}
                            onClick={() => setOpenMenuId(menuOpen ? null : row.id)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-cf-border bg-white text-cf-navy hover:bg-cf-cyan"
                          >
                            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                          </button>
                          {menuOpen ? (
                            <div
                              role="menu"
                              className="absolute right-0 top-9 z-30 w-44 rounded-md border border-cf-border-strong bg-cf-surface py-1 text-left shadow-nav"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                disabled={!row.hasMedia}
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setPreviewReview(row);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/50 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Eye className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                                <span>Preview media</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                disabled={!row.hasMedia || row.mediaModerationStatus === 'APPROVED'}
                                onClick={() => handleOpenConfirm(row, 'APPROVED')}
                                className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-[#14532D] hover:bg-[#DCFCE7] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                disabled={!row.hasMedia || row.mediaModerationStatus === 'HIDDEN'}
                                onClick={() => handleOpenConfirm(row, 'HIDDEN')}
                                className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-cf-umber hover:bg-cf-apricot/60 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <span>Hide</span>
                              </button>
                              <div className="my-1 border-t border-cf-border" />
                              <button
                                type="button"
                                role="menuitem"
                                disabled={!row.hasMedia || row.mediaModerationStatus === 'REJECTED'}
                                onClick={() => handleOpenConfirm(row, 'REJECTED')}
                                className="flex w-full items-center gap-2 px-3 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <span>Reject</span>
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      {data && data.pagination.totalPages > 1 ? (
        <div className="flex items-center justify-between text-xs text-cf-muted">
          <span className="font-mono tabular-nums">
            Page {data.pagination.page} of {data.pagination.totalPages} ({data.pagination.total} total)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 font-semibold text-cf-navy disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= data.pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 font-semibold text-cf-navy disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}

      {/* Safe Media Preview Modal */}
      {previewReview ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview media for ${previewReview.opaqueRef}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2942]/45 p-4 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreviewReview(null);
          }}
        >
          <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-bold text-cf-ink">
                  Media Preview · {previewReview.opaqueRef}
                </h2>
                <p className="text-xs text-cf-muted">
                  {previewReview.productName} · Status: {previewReview.mediaModerationStatus}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close media preview"
                onClick={() => setPreviewReview(null)}
                className="rounded-md p-1 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-3 rounded-md border border-cf-border bg-white p-3 text-xs leading-relaxed text-cf-ink">
              {previewReview.comment}
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {previewReview.mediaItems.map((media) => (
                <div
                  key={media.url}
                  className="overflow-hidden rounded-md border border-cf-border bg-white p-2"
                >
                  {media.type === 'video' ? (
                    <video
                      src={media.url}
                      controls
                      preload="metadata"
                      className="max-h-64 w-full rounded bg-slate-900"
                    />
                  ) : (
                    <img
                      src={media.url}
                      alt={`Review attachment for ${previewReview.opaqueRef}`}
                      className="max-h-64 w-full rounded object-contain"
                    />
                  )}
                  <p className="mt-1.5 font-mono text-[10px] text-cf-muted tabular-nums">
                    {media.mimeType} · {Math.max(1, Math.round(media.sizeBytes / 1024))} KB
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-cf-border pt-4">
              {previewReview.mediaModerationStatus !== 'APPROVED' ? (
                <button
                  type="button"
                  onClick={() => handleOpenConfirm(previewReview, 'APPROVED')}
                  className="rounded-pill bg-[#DCFCE7] px-4 py-2 text-xs font-semibold text-[#14532D] hover:bg-[#BBF7D0]"
                >
                  Approve
                </button>
              ) : null}
              {previewReview.mediaModerationStatus !== 'HIDDEN' ? (
                <button
                  type="button"
                  onClick={() => handleOpenConfirm(previewReview, 'HIDDEN')}
                  className="rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                >
                  Hide
                </button>
              ) : null}
              {previewReview.mediaModerationStatus !== 'REJECTED' ? (
                <button
                  type="button"
                  onClick={() => handleOpenConfirm(previewReview, 'REJECTED')}
                  className="rounded-pill bg-cf-danger px-4 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C]"
                >
                  Reject
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Typed-Phrase Auto-Uppercase Double-Confirmation Modal */}
      {confirmState ? (
        <CrudConfirmModal
          open={Boolean(confirmState)}
          title={MODERATION_META[confirmState.nextStatus].label}
          description={`${MODERATION_META[confirmState.nextStatus].description} (${confirmState.review.opaqueRef})`}
          mode={MODERATION_META[confirmState.nextStatus].mode}
          confirmLabel={MODERATION_META[confirmState.nextStatus].label}
          requireTypedPhrase={MODERATION_META[confirmState.nextStatus].phrase}
          loading={mutating}
          onConfirm={() => void handleConfirmModeration()}
          onCancel={() => {
            setConfirmState(null);
            setReasonNote('');
          }}
        >
          <div>
            <label htmlFor={noteInputId} className="block text-xs font-semibold text-cf-ink">
              Internal moderation note (optional)
            </label>
            <textarea
              id={noteInputId}
              rows={2}
              maxLength={300}
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder="Document reason for audit trail (no raw PII)."
              className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
        </CrudConfirmModal>
      ) : null}
    </div>
  );
}
