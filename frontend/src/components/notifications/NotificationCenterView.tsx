'use client';

import { ArrowRight, Bell, CheckCheck, CheckCircle2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import {
  CompactFilterPanel,
  type FilterChipItem,
} from '@/components/ui/CompactFilterPanel';
import { PaginationBar } from '@/components/ui/PaginationBar';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import {
  isSafeRelativeUrl,
  type CategorizedNotificationItem,
  type CategorizedNotificationsResponse,
} from '@/lib/tickets-notifications-api';

export interface NotificationCenterViewProps {
  title: string;
  subtitle: string;
  tabs: readonly string[];
  initialTab?: string;
}

interface NotifFilterState {
  categories: string[];
  unreadOnly: boolean;
}

function displayCategoryLabel(tab: string): string {
  return tab === 'Live Chat' ? 'Live Chat / Live Consultation' : tab;
}

function NotificationCenterInner({
  title,
  subtitle,
  tabs,
  initialTab,
}: NotificationCenterViewProps) {
  const searchParams = useSearchParams();
  const toast = useToast();

  const initialFilters = useMemo<NotifFilterState>(() => {
    const rawCats = searchParams.get('category');
    const parsedCats = rawCats
      ? rawCats
          .split(',')
          .map((v) => v.trim())
          .filter((v) => tabs.includes(v))
      : initialTab && tabs.includes(initialTab)
        ? [initialTab]
        : [];
    const unreadRaw = searchParams.get('unreadOnly');
    return {
      categories: Array.from(new Set(parsedCats)),
      unreadOnly: unreadRaw === 'true' || unreadRaw === '1',
    };
  }, []);
  const initialPage = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<NotifFilterState>(initialFilters);
  const [draftFilters, setDraftFilters] = useState<NotifFilterState>(initialFilters);
  const [page, setPage] = useState(initialPage);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const pageSize = 12;

  const [items, setItems] = useState<CategorizedNotificationItem[]>([]);
  const [countsByCategory, setCountsByCategory] = useState<Record<string, number>>({});
  const [totalUnread, setTotalUnread] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const loadNotifications = useCallback(async (filters: NotifFilterState, nextPage: number) => {
    setLoading(true);
    setError(null);
    setActionError(null);
    const params = new URLSearchParams({
      page: String(nextPage),
      pageSize: String(pageSize),
    });
    if (filters.categories.length > 0) {
      params.set('category', filters.categories.join(','));
    }
    if (filters.unreadOnly) {
      params.set('unreadOnly', 'true');
    }

    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams();
      if (filters.categories.length > 0) urlParams.set('category', filters.categories.join(','));
      if (filters.unreadOnly) urlParams.set('unreadOnly', 'true');
      if (nextPage > 1) urlParams.set('page', String(nextPage));
      const nextUrl = urlParams.toString()
        ? `${window.location.pathname}?${urlParams.toString()}`
        : window.location.pathname;
      window.history.replaceState(null, '', nextUrl);
    }

    const res = await apiRequest<CategorizedNotificationsResponse>(
      `/api/notifications?${params.toString()}`,
    );
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load notifications.');
      return;
    }
    setItems(res.data.items);
    setTotal(res.data.total ?? res.data.items.length);
    setTotalPages(res.data.totalPages ?? 1);
    setCountsByCategory(res.data.countsByCategory ?? {});
    setTotalUnread(res.data.totalUnreadCount ?? res.data.unreadCount ?? 0);
  }, []);

  useEffect(() => {
    void loadNotifications(appliedFilters, page);
  }, [appliedFilters, page, loadNotifications]);

  const emitGlobalCount = (nextTotal: number) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('cf:notifications-updated', {
          detail: { totalUnreadCount: nextTotal },
        }),
      );
    }
  };

  const handleMarkSingleRead = async (id: string) => {
    setMarkingId(id);
    setActionError(null);
    const res = await apiRequest<{
      totalUnreadCount?: number;
      countsByCategory?: Record<string, number>;
    }>('/api/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify({ notificationId: id }),
    });
    setMarkingId(null);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not mark notification as read.';
      setActionError(msg);
      toast.error('Notification update failed', msg);
      return;
    }
    setItems((prev) =>
      appliedFilters.unreadOnly
        ? prev.filter((item) => item.id !== id)
        : prev.map((item) =>
            item.id === id ? { ...item, readAt: new Date().toISOString() } : item,
          ),
    );
    if (res.data.countsByCategory) setCountsByCategory(res.data.countsByCategory);
    if (typeof res.data.totalUnreadCount === 'number') {
      setTotalUnread(res.data.totalUnreadCount);
      emitGlobalCount(res.data.totalUnreadCount);
    }
  };

  const handleMarkScopeRead = async () => {
    setMarkingAll(true);
    setActionError(null);
    const body =
      appliedFilters.categories.length === 1
        ? { category: appliedFilters.categories[0] }
        : { markAll: true };
    const res = await apiRequest<{
      totalUnreadCount?: number;
      countsByCategory?: Record<string, number>;
    }>('/api/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    setMarkingAll(false);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not mark notifications as read.';
      setActionError(msg);
      toast.error('Notification update failed', msg);
      return;
    }
    toast.success('Notifications marked read');
    const nowIso = new Date().toISOString();
    setItems((prev) =>
      appliedFilters.unreadOnly
        ? []
        : prev.map((item) => ({ ...item, readAt: item.readAt ?? nowIso })),
    );
    if (res.data.countsByCategory) setCountsByCategory(res.data.countsByCategory);
    if (typeof res.data.totalUnreadCount === 'number') {
      setTotalUnread(res.data.totalUnreadCount);
      emitGlobalCount(res.data.totalUnreadCount);
    }
  };

  const toggleDraftCategory = (tab: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      categories: prev.categories.includes(tab)
        ? prev.categories.filter((c) => c !== tab)
        : [...prev.categories, tab],
    }));
  };

  const handleApplyFilters = () => {
    setAppliedFilters({ ...draftFilters });
    setPage(1);
    setFiltersOpen(false);
  };

  const handleClearFilters = () => {
    const empty: NotifFilterState = { categories: [], unreadOnly: false };
    setDraftFilters(empty);
    setAppliedFilters(empty);
    setPage(1);
    setFiltersOpen(false);
  };

  const activeChips: FilterChipItem[] = [
    ...appliedFilters.categories.map((cat) => ({
      key: `cat-${cat}`,
      label: displayCategoryLabel(cat),
      onRemove: () => {
        const next = {
          ...appliedFilters,
          categories: appliedFilters.categories.filter((c) => c !== cat),
        };
        setAppliedFilters(next);
        setDraftFilters(next);
        setPage(1);
      },
    })),
    ...(appliedFilters.unreadOnly
      ? [
          {
            key: 'unread-only',
            label: 'Unread only',
            onRemove: () => {
              const next = { ...appliedFilters, unreadOnly: false };
              setAppliedFilters(next);
              setDraftFilters(next);
              setPage(1);
            },
          },
        ]
      : []),
  ];

  const activeCount = appliedFilters.categories.length + (appliedFilters.unreadOnly ? 1 : 0);
  const currentScopeUnread =
    appliedFilters.categories.length === 1
      ? (countsByCategory[appliedFilters.categories[0]!] ?? 0)
      : totalUnread;

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Bell className="h-5 w-5 text-cf-navy" aria-hidden="true" />
              <h1 className="font-display text-2xl font-bold text-cf-ink">{title}</h1>
              <span
                data-testid="notif-center-total-unread"
                className="rounded-pill bg-cf-apricot px-2.5 py-0.5 font-mono text-xs font-bold text-cf-umber tabular-nums"
              >
                {totalUnread > 99 ? '99+' : totalUnread} unread
              </span>
            </div>
            <p className="mt-1 text-sm text-cf-muted">{subtitle}</p>
          </div>

          <button
            type="button"
            disabled={markingAll || currentScopeUnread === 0}
            data-testid="mark-category-read-btn"
            onClick={() => void handleMarkScopeRead()}
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {markingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {appliedFilters.categories.length === 1 ? 'Mark Category Read' : 'Mark All Read'}
            </span>
          </button>
        </div>

        <div className="mt-4">
          <CompactFilterPanel
            open={filtersOpen}
            onToggleOpen={() => {
              if (!filtersOpen) setDraftFilters(appliedFilters);
              setFiltersOpen((v) => !v);
            }}
            onClose={() => {
              setDraftFilters(appliedFilters);
              setFiltersOpen(false);
            }}
            onApply={handleApplyFilters}
            onClearAll={handleClearFilters}
            activeCount={activeCount}
            chips={activeChips}
            ariaLabel="Notification filters"
            groups={[
              {
                id: 'notif-category',
                legend: 'Notification Area',
                options: tabs.map((tab) => {
                  const unread = countsByCategory[tab] ?? 0;
                  const base = displayCategoryLabel(tab);
                  return {
                    value: tab,
                    label: unread > 0 ? `${base} (${unread})` : base,
                  };
                }),
                selected: draftFilters.categories,
                onToggle: toggleDraftCategory,
              },
            ]}
            extraContent={
              <fieldset>
                <legend className="text-xs font-bold uppercase tracking-wide text-cf-navy">
                  Read Status
                </legend>
                <label className="mt-2.5 flex cursor-pointer items-center gap-2 rounded-md border border-cf-border bg-white px-3 py-2 text-xs font-medium text-cf-ink hover:bg-cf-cyan/30">
                  <input
                    type="checkbox"
                    checked={draftFilters.unreadOnly}
                    onChange={(e) =>
                      setDraftFilters((prev) => ({
                        ...prev,
                        unreadOnly: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-cf-border-strong accent-[#0F2942]"
                  />
                  <span>Unread only</span>
                </label>
              </fieldset>
            }
          />
        </div>
      </section>

      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-20" label="Loading notifications" />
          <LoadingSkeleton heightClass="h-20" label="Loading notifications" />
          <LoadingSkeleton heightClass="h-20" label="Loading notifications" />
        </div>
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void loadNotifications(appliedFilters, page)} />
      ) : items.length === 0 ? (
        <EmptyState
          title="All caught up"
          description={
            activeCount > 0
              ? 'No notifications match your selected area or unread filter.'
              : 'No notifications right now. New updates will appear here automatically.'
          }
          action={
            activeCount > 0 ? (
              <button
                type="button"
                onClick={handleClearFilters}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Clear Filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <ul className="space-y-3" data-testid="notif-center-list">
          {items.map((item) => {
            const safeHref = isSafeRelativeUrl(item.targetUrl) ? item.targetUrl : null;
            return (
              <li
                key={item.id}
                data-testid={`notif-item-${item.id}`}
                className={`rounded-lg border p-4 shadow-card transition-colors duration-micro ${
                  item.readAt
                    ? 'border-cf-border bg-cf-surface text-cf-muted'
                    : 'border-[#F5C690] bg-cf-apricot/20 text-cf-ink'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-pill bg-cf-cyan px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                        {displayCategoryLabel(item.category)}
                      </span>
                      <span className="font-mono text-[11px] text-cf-muted tabular-nums">
                        {item.createdAtWib}
                      </span>
                      {!item.readAt ? (
                        <span className="rounded-pill bg-cf-apricot px-2 py-0.5 text-[10px] font-bold text-cf-umber">
                          Unread
                        </span>
                      ) : null}
                    </div>
                    <h2 className="mt-2 font-display text-sm font-semibold text-cf-ink">
                      {item.title}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-cf-muted">{item.body}</p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {!item.readAt ? (
                      <button
                        type="button"
                        disabled={markingId === item.id}
                        onClick={() => void handleMarkSingleRead(item.id)}
                        className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-50"
                      >
                        {markingId === item.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Mark Read</span>
                      </button>
                    ) : null}

                    {safeHref ? (
                      <Link
                        href={safeHref}
                        prefetch={false}
                        onClick={() => {
                          if (!item.readAt) void handleMarkSingleRead(item.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:no-underline hover:bg-cf-sky-hover"
                      >
                        <span>View</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!loading && !error && total > 0 ? (
        <PaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={total}
          pageSize={pageSize}
          onPageChange={setPage}
          itemLabel="notifications"
        />
      ) : null}
    </div>
  );
}

export function NotificationCenterView(props: NotificationCenterViewProps) {
  return (
    <Suspense
      fallback={
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading notifications header" />
          <LoadingSkeleton heightClass="h-20" label="Loading notifications" />
        </div>
      }
    >
      <NotificationCenterInner {...props} />
    </Suspense>
  );
}
