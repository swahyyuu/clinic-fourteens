'use client';

import { Bell, CheckCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useRefreshAdminBell } from '../_components/AdminShell';
import { adminApi, type AdminNotificationsResponse } from '../_components/admin-ops-api';

export default function AdminNotificationsPage() {
  const adminPrefix = useAdminPrefix();
  const refreshBell = useRefreshAdminBell();

  const [data, setData] = useState<AdminNotificationsResponse | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const qs =
      selectedCategory !== 'ALL' ? `?category=${encodeURIComponent(selectedCategory)}` : '';
    const res = await adminApi<AdminNotificationsResponse>(adminPrefix, `/notifications${qs}`);
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load admin notifications.');
    setLoading(false);
  }, [adminPrefix, selectedCategory]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (notificationId: string) => {
    await adminApi(adminPrefix, '/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify({ notificationId }),
    });
    await Promise.all([load(), refreshBell()]);
  };

  const markCategoryRead = async (category: string) => {
    await adminApi(adminPrefix, '/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify(category === 'ALL' ? { markAll: true } : { category }),
    });
    await Promise.all([load(), refreshBell()]);
  };

  const categories = data?.categories ?? [];
  const kpis: AdminKpiItem[] = [
    {
      id: 'notif-total-unread',
      label: 'Unread Alerts',
      value: String(data?.totalUnread ?? 0),
      trend: 'Across authorized categories',
      tooltip: 'Total unread operational notifications scoped to your staff role.',
      tone: (data?.totalUnread ?? 0) > 0 ? 'warning' : 'default',
    },
    {
      id: 'notif-categories',
      label: 'Active Categories',
      value: String(categories.length),
      trend: 'Role-scoped bell tabs',
      tooltip: 'Basic Admin views 6 categories; Admin Manager and Developer view 9 categories.',
    },
    {
      id: 'notif-shown',
      label: 'Displayed Items',
      value: String(data?.items.length ?? 0),
      trend: selectedCategory === 'ALL' ? 'All authorized feeds' : selectedCategory,
      tooltip: 'Notifications currently visible in the selected tab.',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">Admin Notification Center</h1>
          <p className="text-xs text-cf-muted">
            Categorized operational alerts scoped strictly to your staff permission tier.
          </p>
        </div>
        {(data?.totalUnread ?? 0) > 0 ? (
          <button
            type="button"
            onClick={() => void markCategoryRead(selectedCategory)}
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
          >
            <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {selectedCategory === 'ALL' ? 'Mark All Read' : `Mark ${selectedCategory} Read`}
            </span>
          </button>
        ) : null}
      </div>

      <AdminKpiStrip items={kpis} />

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Notification categories">
        <button
          type="button"
          role="tab"
          aria-selected={selectedCategory === 'ALL'}
          onClick={() => setSelectedCategory('ALL')}
          className={`rounded-pill border px-3 py-1 text-xs font-semibold ${
            selectedCategory === 'ALL'
              ? 'border-cf-navy bg-cf-sky text-cf-navy'
              : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50'
          }`}
        >
          All
        </button>
        {categories.map((cat) => {
          const unread = data?.unreadByCategory?.[cat] ?? 0;
          return (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={selectedCategory === cat}
              onClick={() => setSelectedCategory(cat)}
              className={`inline-flex items-center gap-1.5 rounded-pill border px-3 py-1 text-xs font-semibold ${
                selectedCategory === cat
                  ? 'border-cf-navy bg-cf-sky text-cf-navy'
                  : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50'
              }`}
            >
              <span>{cat}</span>
              {unread > 0 ? (
                <span className="rounded-pill bg-cf-navy px-1.5 py-0.5 font-mono text-[10px] text-white tabular-nums">
                  {unread}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        {loading ? (
          <LoadingSkeleton heightClass="h-44" label="Loading notifications" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void load()} />
        ) : (data?.items ?? []).length === 0 ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" aria-hidden="true" />}
            title="No notifications in this category"
            description="New operational events will appear here automatically."
          />
        ) : (
          <ul className="space-y-2.5">
            {(data?.items ?? []).map((item) => (
              <li
                key={item.id}
                className={`flex flex-col items-start justify-between gap-2 rounded-md border px-4 py-3 text-xs sm:flex-row sm:items-center ${
                  item.isRead
                    ? 'border-cf-border bg-white/70 text-cf-muted'
                    : 'border-cf-border-strong bg-cf-cyan/40 text-cf-ink'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-pill bg-cf-sky px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                      {item.category}
                    </span>
                    <span className="font-mono text-[11px] text-cf-muted tabular-nums">
                      {item.createdAtWib}
                    </span>
                  </div>
                  <p className="mt-1 font-semibold text-cf-ink">{item.title}</p>
                  <p className="mt-0.5 text-cf-muted">{item.body}</p>
                </div>
                {!item.isRead ? (
                  <button
                    type="button"
                    onClick={() => void markRead(item.id)}
                    className="shrink-0 rounded-pill border border-cf-border-strong bg-white px-3 py-1 font-semibold text-cf-navy hover:bg-cf-cyan/60"
                  >
                    Mark Read
                  </button>
                ) : (
                  <span className="shrink-0 text-[11px] text-cf-muted">Read</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
