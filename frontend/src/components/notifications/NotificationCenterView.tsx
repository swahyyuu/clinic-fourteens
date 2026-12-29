'use client';

import { ArrowRight, Bell, CheckCheck, CheckCircle2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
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

export function NotificationCenterView({
  title,
  subtitle,
  tabs,
  initialTab,
}: NotificationCenterViewProps) {
  const defaultTab = initialTab && tabs.includes(initialTab) ? initialTab : tabs[0]!;
  const [activeTab, setActiveTab] = useState<string>(defaultTab);
  const [items, setItems] = useState<CategorizedNotificationItem[]>([]);
  const [countsByCategory, setCountsByCategory] = useState<Record<string, number>>({});
  const [totalUnread, setTotalUnread] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingCategory, setMarkingCategory] = useState(false);

  const loadTab = useCallback(async (category: string) => {
    setLoading(true);
    setError(null);
    setActionError(null);
    const res = await apiRequest<CategorizedNotificationsResponse>(
      `/api/notifications?category=${encodeURIComponent(category)}&limit=30`,
    );
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load notifications.');
      return;
    }
    setItems(res.data.items);
    setCountsByCategory(res.data.countsByCategory ?? {});
    setTotalUnread(res.data.totalUnreadCount ?? res.data.unreadCount ?? 0);
  }, []);

  useEffect(() => {
    void loadTab(activeTab);
  }, [activeTab, loadTab]);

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
      setActionError(res.message ?? 'Could not mark notification as read.');
      return;
    }
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, readAt: new Date().toISOString() } : item)),
    );
    if (res.data.countsByCategory) setCountsByCategory(res.data.countsByCategory);
    if (typeof res.data.totalUnreadCount === 'number') {
      setTotalUnread(res.data.totalUnreadCount);
      emitGlobalCount(res.data.totalUnreadCount);
    }
  };

  const handleMarkCategoryRead = async () => {
    setMarkingCategory(true);
    setActionError(null);
    const res = await apiRequest<{
      totalUnreadCount?: number;
      countsByCategory?: Record<string, number>;
    }>('/api/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify({ category: activeTab }),
    });
    setMarkingCategory(false);
    if (!res.ok || !res.data) {
      setActionError(res.message ?? 'Could not mark category as read.');
      return;
    }
    const nowIso = new Date().toISOString();
    setItems((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? nowIso })));
    if (res.data.countsByCategory) setCountsByCategory(res.data.countsByCategory);
    if (typeof res.data.totalUnreadCount === 'number') {
      setTotalUnread(res.data.totalUnreadCount);
      emitGlobalCount(res.data.totalUnreadCount);
    }
  };

  const currentTabUnread = countsByCategory[activeTab] ?? 0;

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
            disabled={markingCategory || currentTabUnread === 0}
            data-testid="mark-category-read-btn"
            onClick={() => void handleMarkCategoryRead()}
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {markingCategory ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Mark Category Read</span>
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Notification categories"
          className="mt-5 flex gap-1.5 overflow-x-auto pb-1"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab;
            const unread = countsByCategory[tab] ?? 0;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`notif-tab-${tab.toLowerCase().replace(/\s+/g, '-')}`}
                onClick={() => setActiveTab(tab)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-pill px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors duration-micro ${
                  active
                    ? 'bg-cf-sky text-cf-navy'
                    : 'border border-cf-border bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                }`}
              >
                <span>{tab}</span>
                {unread > 0 ? (
                  <span
                    data-testid={`notif-tab-count-${tab.toLowerCase().replace(/\s+/g, '-')}`}
                    className={`inline-flex h-4 min-w-[1.1rem] items-center justify-center rounded-pill px-1 font-mono text-[10px] font-bold leading-none tabular-nums ${
                      active ? 'bg-cf-navy text-white' : 'bg-cf-apricot text-cf-umber'
                    }`}
                  >
                    {unread > 99 ? '99+' : unread}
                  </span>
                ) : null}
              </button>
            );
          })}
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
        <ApiErrorBanner message={error} onRetry={() => void loadTab(activeTab)} />
      ) : items.length === 0 ? (
        <EmptyState
          title="All caught up"
          description={`No notifications in ${activeTab} right now. New updates will appear here automatically.`}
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
                        className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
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
    </div>
  );
}
