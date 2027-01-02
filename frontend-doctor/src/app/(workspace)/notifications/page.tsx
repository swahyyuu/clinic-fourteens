'use client';

import { ArrowRight, Bell, CheckCheck, CheckCircle2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import {
  CompactFilterPanel,
  type FilterChipItem,
  type FilterGroupConfig,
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
  DOCTOR_NOTIFICATION_TABS,
  isSafeRelativeUrl,
  type CategorizedNotificationItem,
  type CategorizedNotificationsResponse,
} from '@/lib/tickets-notifications-api';

const PAGE_SIZE = 12;
const ALLOWED_CATEGORIES = new Set<string>(DOCTOR_NOTIFICATION_TABS);

export default function DoctorNotificationsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();

  const initialCategories = useMemo(() => {
    const raw = searchParams?.get('categories') ?? searchParams?.get('category') ?? '';
    return Array.from(
      new Set(
        raw
          .split(',')
          .map((t) => t.trim())
          .filter((t) => ALLOWED_CATEGORIES.has(t)),
      ),
    );
  }, [searchParams]);
  const initialUnread = searchParams?.get('unreadOnly') === 'true';
  const initialPage = useMemo(() => {
    const p = Number(searchParams?.get('page') ?? '1');
    return Number.isInteger(p) && p >= 1 ? p : 1;
  }, [searchParams]);

  const [appliedCategories, setAppliedCategories] = useState<string[]>(initialCategories);
  const [appliedUnreadOnly, setAppliedUnreadOnly] = useState<boolean>(initialUnread);
  const [draftCategories, setDraftCategories] = useState<string[]>(initialCategories);
  const [draftUnreadOnly, setDraftUnreadOnly] = useState<boolean>(initialUnread);
  const [filterOpen, setFilterOpen] = useState(false);

  const [page, setPage] = useState(initialPage);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [items, setItems] = useState<CategorizedNotificationItem[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const syncUrl = useCallback(
    (cats: string[], unread: boolean, nextPage: number) => {
      const qs = new URLSearchParams();
      if (cats.length > 0) qs.set('categories', cats.join(','));
      if (unread) qs.set('unreadOnly', 'true');
      if (nextPage > 1) qs.set('page', String(nextPage));
      const target = qs.toString() ? `/notifications?${qs.toString()}` : '/notifications';
      router.replace(target, { scroll: false });
    },
    [router],
  );

  const loadNotifications = useCallback(
    async (cats: string[], unread: boolean, nextPage: number) => {
      setLoading(true);
      setError(null);
      setActionError(null);
      const qs = new URLSearchParams();
      if (cats.length > 0) qs.set('categories', cats.join(','));
      if (unread) qs.set('unreadOnly', 'true');
      qs.set('page', String(nextPage));
      qs.set('pageSize', String(PAGE_SIZE));

      const res = await apiRequest<CategorizedNotificationsResponse>(
        `/api/doctor/notifications?${qs.toString()}`,
      );
      setLoading(false);
      if (!res.ok || !res.data) {
        setError(res.message ?? 'Unable to load doctor notifications.');
        return;
      }
      setItems(res.data.items);
      setTotal(res.data.total ?? 0);
      setTotalPages(Math.max(1, res.data.totalPages ?? 1));
      setTotalUnread(res.data.totalUnreadCount ?? res.data.unreadCount ?? 0);
    },
    [],
  );

  useEffect(() => {
    void loadNotifications(appliedCategories, appliedUnreadOnly, page);
  }, [appliedCategories, appliedUnreadOnly, page, loadNotifications]);

  const emitGlobalCount = (nextTotal: number) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('cf:notifications-updated', {
          detail: { totalUnreadCount: nextTotal },
        }),
      );
    }
  };

  const handleApplyFilters = () => {
    setAppliedCategories(draftCategories);
    setAppliedUnreadOnly(draftUnreadOnly);
    setPage(1);
    setFilterOpen(false);
    syncUrl(draftCategories, draftUnreadOnly, 1);
  };

  const handleClearAll = () => {
    setDraftCategories([]);
    setDraftUnreadOnly(false);
    setAppliedCategories([]);
    setAppliedUnreadOnly(false);
    setPage(1);
    setFilterOpen(false);
    syncUrl([], false, 1);
  };

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    syncUrl(appliedCategories, appliedUnreadOnly, nextPage);
  };

  const handleMarkSingleRead = async (id: string) => {
    setMarkingId(id);
    setActionError(null);
    const res = await apiRequest<{ totalUnreadCount?: number }>('/api/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify({ notificationId: id }),
    });
    setMarkingId(null);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not mark notification as read.';
      setActionError(msg);
      toast.error('Action failed', msg);
      return;
    }
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, readAt: new Date().toISOString() } : item)),
    );
    if (typeof res.data.totalUnreadCount === 'number') {
      setTotalUnread(res.data.totalUnreadCount);
      emitGlobalCount(res.data.totalUnreadCount);
    }
    toast.success('Notification marked read');
  };

  const handleMarkAllRead = async () => {
    setMarkingAll(true);
    setActionError(null);
    const res = await apiRequest<{ totalUnreadCount?: number }>('/api/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify({ markAll: true }),
    });
    setMarkingAll(false);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not mark notifications as read.';
      setActionError(msg);
      toast.error('Action failed', msg);
      return;
    }
    const nowIso = new Date().toISOString();
    setItems((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? nowIso })));
    setTotalUnread(0);
    emitGlobalCount(0);
    toast.success('All notifications marked read');
  };

  const filterGroups: FilterGroupConfig[] = [
    {
      id: 'categories',
      legend: 'Category',
      options: DOCTOR_NOTIFICATION_TABS.map((cat) => ({ value: cat, label: cat })),
      selected: draftCategories,
      onToggle: (value) =>
        setDraftCategories((prev) =>
          prev.includes(value) ? prev.filter((c) => c !== value) : [...prev, value],
        ),
    },
    {
      id: 'state',
      legend: 'Status',
      options: [{ value: 'UNREAD', label: 'Unread only' }],
      selected: draftUnreadOnly ? ['UNREAD'] : [],
      onToggle: () => setDraftUnreadOnly((prev) => !prev),
    },
  ];

  const chips: FilterChipItem[] = [
    ...appliedCategories.map((cat) => ({
      key: `cat-${cat}`,
      label: cat,
      onRemove: () => {
        const nextCats = appliedCategories.filter((c) => c !== cat);
        setAppliedCategories(nextCats);
        setDraftCategories(nextCats);
        setPage(1);
        syncUrl(nextCats, appliedUnreadOnly, 1);
      },
    })),
    ...(appliedUnreadOnly
      ? [
          {
            key: 'unread-only',
            label: 'Unread only',
            onRemove: () => {
              setAppliedUnreadOnly(false);
              setDraftUnreadOnly(false);
              setPage(1);
              syncUrl(appliedCategories, false, 1);
            },
          },
        ]
      : []),
  ];

  const activeCount = appliedCategories.length + (appliedUnreadOnly ? 1 : 0);

  return (
    <div className="space-y-5" data-testid="doctor-notifications-page">
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Bell className="h-5 w-5 text-cf-navy" aria-hidden="true" />
              <h1 className="font-display text-2xl font-bold text-cf-ink">Doctor Notifications</h1>
              <span
                data-testid="notif-center-total-unread"
                className="rounded-pill bg-cf-apricot px-2.5 py-0.5 font-mono text-xs font-bold text-cf-umber tabular-nums"
              >
                {totalUnread > 99 ? '99+' : totalUnread} unread
              </span>
            </div>
            <p className="mt-1 text-sm text-cf-muted">
              Real-time alerts for your active live chats, 30-minute clinic appointment queue, and
              system notices.
            </p>
          </div>

          <button
            type="button"
            disabled={markingAll || totalUnread === 0}
            data-testid="doctor-mark-all-read-btn"
            onClick={() => void handleMarkAllRead()}
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {markingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Mark All Read</span>
          </button>
        </div>

        <div className="mt-5">
          <CompactFilterPanel
            open={filterOpen}
            onToggleOpen={() => {
              if (!filterOpen) {
                setDraftCategories(appliedCategories);
                setDraftUnreadOnly(appliedUnreadOnly);
              }
              setFilterOpen((prev) => !prev);
            }}
            onClose={() => setFilterOpen(false)}
            onApply={handleApplyFilters}
            onClearAll={handleClearAll}
            activeCount={activeCount}
            chips={chips}
            groups={filterGroups}
            ariaLabel="Filter doctor notifications"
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
        <ApiErrorBanner
          message={error}
          onRetry={() => void loadNotifications(appliedCategories, appliedUnreadOnly, page)}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="All caught up"
          description="No notifications match your selected filters right now."
        />
      ) : (
        <>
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
                          {item.category}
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
                          className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover"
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

          <PaginationBar
            page={page}
            totalPages={totalPages}
            totalItems={total}
            pageSize={PAGE_SIZE}
            onPageChange={handlePageChange}
            itemLabel="notifications"
            ariaLabel="Doctor notifications pagination"
          />
        </>
      )}
    </div>
  );
}
