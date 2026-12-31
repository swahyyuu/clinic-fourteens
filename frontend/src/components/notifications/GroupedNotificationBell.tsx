'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { NotificationItem } from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';
import {
  CUSTOMER_NOTIFICATION_TABS,
  isSafeRelativeUrl,
} from '@/lib/tickets-notifications-api';

interface GroupedNotificationBellProps {
  unreadCount: number;
  countsByCategory: Record<string, number>;
  notifications: NotificationItem[];
  onRefresh: () => void;
  onMarkRead: (id: string) => void;
}

const MAX_ITEMS_PER_AREA_ALL = 3;

export function GroupedNotificationBell({
  unreadCount,
  countsByCategory,
  notifications,
  onRefresh,
  onMarkRead,
}: GroupedNotificationBellProps) {
  const bellPanelId = useId();
  const bellRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [activeArea, setActiveArea] = useState<string>('ALL');

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const grouped = useMemo(() => {
    const map = new Map<string, NotificationItem[]>();
    for (const cat of CUSTOMER_NOTIFICATION_TABS) {
      map.set(cat, []);
    }
    for (const n of notifications) {
      const key = CUSTOMER_NOTIFICATION_TABS.includes(
        n.category as (typeof CUSTOMER_NOTIFICATION_TABS)[number],
      )
        ? n.category
        : 'Orders';
      const bucket = map.get(key) ?? [];
      bucket.push(n);
      map.set(key, bucket);
    }
    return map;
  }, [notifications]);

  const visibleAreas = useMemo(() => {
    if (activeArea !== 'ALL') {
      const items = grouped.get(activeArea) ?? [];
      return items.length > 0 ? [{ area: activeArea, items }] : [];
    }
    return Array.from(grouped.entries())
      .filter(([, items]) => items.length > 0)
      .map(([area, items]) => ({
        area,
        items: items.slice(0, MAX_ITEMS_PER_AREA_ALL),
      }));
  }, [activeArea, grouped]);

  const handleItemClick = (n: NotificationItem) => {
    if (!n.readAt) {
      onMarkRead(n.id);
      void apiRequest('/api/notifications/read', {
        method: 'PATCH',
        body: JSON.stringify({ notificationId: n.id }),
      });
    }
    setOpen(false);
  };

  return (
    <div ref={bellRef} className="relative">
      <button
        type="button"
        data-testid="navbar-notification-bell"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) onRefresh();
        }}
        aria-label="Notifications"
        aria-expanded={open}
        aria-controls={bellPanelId}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-cf-navy transition-colors duration-micro hover:bg-cf-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            data-testid="navbar-notification-count"
            className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-[1rem] max-w-[2.25rem] items-center justify-center rounded-pill bg-cf-apricot px-1 font-mono text-[9px] font-bold leading-none text-cf-umber tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          id={bellPanelId}
          role="region"
          aria-label="Notification summary"
          data-testid="navbar-notification-popover"
          className="absolute right-0 top-11 z-50 w-[min(23rem,calc(100vw-2rem))] rounded-xl border border-cf-border-strong bg-cf-surface p-3.5 shadow-modal"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-display text-sm font-semibold text-cf-ink">Notifications</p>
            {unreadCount > 0 ? (
              <span className="rounded-pill bg-cf-apricot px-2 py-0.5 font-mono text-[10px] font-bold text-cf-umber tabular-nums">
                {unreadCount > 99 ? '99+' : unreadCount} unread
              </span>
            ) : null}
          </div>

          <div
            role="tablist"
            aria-label="Filter notifications by area"
            className="mt-2.5 flex flex-wrap gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeArea === 'ALL'}
              onClick={() => setActiveArea('ALL')}
              className={`inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                activeArea === 'ALL'
                  ? 'bg-cf-navy text-white'
                  : 'bg-cf-cyan/70 text-cf-navy hover:bg-cf-sky'
              }`}
            >
              <span>All</span>
              {unreadCount > 0 ? (
                <span className="font-mono tabular-nums">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              ) : null}
            </button>
            {CUSTOMER_NOTIFICATION_TABS.map((cat) => {
              const cnt = countsByCategory[cat] ?? 0;
              const selected = activeArea === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveArea(cat)}
                  className={`inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                    selected
                      ? 'bg-cf-navy text-white'
                      : 'bg-cf-cyan/60 text-cf-navy hover:bg-cf-sky'
                  }`}
                >
                  <span>{cat}</span>
                  {cnt > 0 ? (
                    <span className="font-mono tabular-nums">{cnt > 99 ? '99+' : cnt}</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 max-h-72 space-y-2.5 overflow-y-auto pr-0.5">
            {visibleAreas.length === 0 ? (
              <p className="py-4 text-center text-xs text-cf-muted">
                {activeArea === 'ALL'
                  ? 'All caught up. Orders, appointments, and Doctor Online alerts appear here.'
                  : `No notifications in ${activeArea}.`}
              </p>
            ) : (
              visibleAreas.map(({ area, items }) => {
                const areaUnread = countsByCategory[area] ?? 0;
                return (
                  <section
                    key={area}
                    aria-label={`${area} notifications`}
                    data-testid={`bell-group-${area.toLowerCase().replace(/\s+/g, '-')}`}
                    className="space-y-1.5"
                  >
                    <div className="flex items-center justify-between border-b border-cf-border pb-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-cf-navy">
                        {area}
                      </span>
                      {areaUnread > 0 ? (
                        <span className="font-mono text-[10px] font-semibold text-cf-umber tabular-nums">
                          {areaUnread} unread
                        </span>
                      ) : null}
                    </div>
                    <ul className="space-y-1.5">
                      {items.map((n) => {
                        const safeTarget = isSafeRelativeUrl(n.targetUrl)
                          ? n.targetUrl
                          : '/account/notifications';
                        return (
                          <li key={n.id}>
                            <Link
                              href={safeTarget}
                              onClick={() => handleItemClick(n)}
                              className={`block rounded-md border p-2 text-xs transition-colors duration-micro hover:border-cf-navy ${
                                n.readAt
                                  ? 'border-cf-border bg-white text-cf-muted'
                                  : 'border-[#F5C690] bg-cf-apricot/25 text-cf-ink'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-semibold text-cf-ink">{n.title}</span>
                                <span className="shrink-0 font-mono text-[10px] text-cf-muted tabular-nums">
                                  {n.createdAtWib.slice(11, 16)}
                                </span>
                              </div>
                              <p className="mt-0.5 line-clamp-2 text-[11px] text-cf-muted">
                                {n.body}
                              </p>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })
            )}
          </div>

          <Link
            href="/account/notifications"
            data-testid="navbar-notifications-view-all"
            onClick={() => setOpen(false)}
            className="mt-3 inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-3 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
          >
            View all notifications
          </Link>
        </div>
      ) : null}
    </div>
  );
}
