'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { apiRequest } from '@/lib/auth-api';
import {
  DOCTOR_NOTIFICATION_TABS,
  isSafeRelativeUrl,
  type CategorizedNotificationsResponse,
} from '@/lib/tickets-notifications-api';

const MAX_ITEMS_PER_AREA = 3;

export function DoctorGroupedNotificationBell() {
  const panelId = useId();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [activeArea, setActiveArea] = useState<string>('ALL');
  const [data, setData] = useState<CategorizedNotificationsResponse | null>(null);

  const load = useCallback(async () => {
    const res = await apiRequest<CategorizedNotificationsResponse>('/api/notifications?limit=24');
    if (res.ok && res.data) setData(res.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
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

  const totalUnread = data?.totalUnreadCount ?? 0;
  const counts = data?.countsByCategory ?? {};

  const visibleAreas = useMemo(() => {
    const items = data?.items ?? [];
    const grouped = new Map<string, typeof items>();
    for (const tab of DOCTOR_NOTIFICATION_TABS) grouped.set(tab, []);
    for (const item of items) {
      const key = DOCTOR_NOTIFICATION_TABS.includes(
        item.category as (typeof DOCTOR_NOTIFICATION_TABS)[number],
      )
        ? item.category
        : 'System';
      grouped.get(key)!.push(item);
    }
    if (activeArea !== 'ALL') {
      const bucket = grouped.get(activeArea) ?? [];
      return bucket.length > 0 ? [{ area: activeArea, items: bucket.slice(0, 6) }] : [];
    }
    return Array.from(grouped.entries())
      .filter(([, bucket]) => bucket.length > 0)
      .map(([area, bucket]) => ({ area, items: bucket.slice(0, MAX_ITEMS_PER_AREA) }));
  }, [activeArea, data?.items]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        data-testid="doctor-notification-bell"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void load();
        }}
        aria-label="Doctor notifications"
        aria-expanded={open}
        aria-controls={panelId}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-cf-border bg-white text-cf-navy transition-colors duration-micro hover:bg-cf-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {totalUnread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-pill bg-cf-apricot px-1 font-mono text-[9px] font-bold leading-none text-cf-umber tabular-nums">
            {totalUnread > 99 ? '99+' : totalUnread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label="Doctor notification summary"
          className="absolute right-0 top-11 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-cf-border-strong bg-cf-surface p-3.5 shadow-modal"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-display text-sm font-semibold text-cf-ink">Notifications</p>
            {totalUnread > 0 ? (
              <span className="rounded-pill bg-cf-apricot px-2 py-0.5 font-mono text-[10px] font-bold text-cf-umber tabular-nums">
                {totalUnread > 99 ? '99+' : totalUnread} unread
              </span>
            ) : null}
          </div>

          <div role="tablist" aria-label="Filter notifications by area" className="mt-2.5 flex flex-wrap gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeArea === 'ALL'}
              onClick={() => setActiveArea('ALL')}
              className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-[10px] font-semibold ${
                activeArea === 'ALL' ? 'bg-cf-navy text-white' : 'bg-cf-cyan/70 text-cf-navy hover:bg-cf-sky'
              }`}
            >
              <span>All</span>
              {totalUnread > 0 ? <span className="font-mono tabular-nums">{totalUnread}</span> : null}
            </button>
            {DOCTOR_NOTIFICATION_TABS.map((cat) => {
              const cnt = counts[cat] ?? 0;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={activeArea === cat}
                  onClick={() => setActiveArea(cat)}
                  className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-[10px] font-semibold ${
                    activeArea === cat ? 'bg-cf-navy text-white' : 'bg-cf-cyan/60 text-cf-navy hover:bg-cf-sky'
                  }`}
                >
                  <span>{cat}</span>
                  {cnt > 0 ? <span className="font-mono tabular-nums">{cnt}</span> : null}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 max-h-72 space-y-2.5 overflow-y-auto pr-0.5">
            {visibleAreas.length === 0 ? (
              <p className="py-4 text-center text-xs text-cf-muted">
                {activeArea === 'ALL' ? 'All caught up.' : `No notifications in ${activeArea}.`}
              </p>
            ) : (
              visibleAreas.map(({ area, items }) => (
                <section key={area} aria-label={`${area} notifications`} className="space-y-1.5">
                  <div className="flex items-center justify-between border-b border-cf-border pb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-cf-navy">
                      {area}
                    </span>
                    {(counts[area] ?? 0) > 0 ? (
                      <span className="font-mono text-[10px] font-semibold text-cf-umber tabular-nums">
                        {counts[area]} unread
                      </span>
                    ) : null}
                  </div>
                  <ul className="space-y-1.5">
                    {items.map((n) => {
                      const safeTarget = isSafeRelativeUrl(n.targetUrl) ? n.targetUrl : '/notifications';
                      return (
                        <li key={n.id}>
                          <Link
                            href={safeTarget}
                            onClick={() => {
                              if (!n.readAt) {
                                void apiRequest('/api/notifications/read', {
                                  method: 'PATCH',
                                  body: JSON.stringify({ notificationId: n.id }),
                                }).then(() => void load());
                              }
                              setOpen(false);
                            }}
                            className={`block rounded-md border p-2 text-xs transition-colors hover:border-cf-navy ${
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
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-cf-muted">{n.body}</p>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>

          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="mt-3 inline-flex w-full items-center justify-center rounded-pill bg-cf-sky px-3 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            View all notifications
          </Link>
        </div>
      ) : null}
    </div>
  );
}
