'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { ChevronRight, MessageSquareHeart, PlusCircle } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import { getChatStatusMeta, type LiveChatSessionSummary } from '@/lib/live-chat-api';

export function LiveChatsListClient() {
  const [items, setItems] = useState<LiveChatSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiRequest<{ items: LiveChatSessionSummary[] }>('/api/chats');
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load your live consultations.');
      return;
    }
    setItems(res.data.items);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section aria-labelledby="live-chats-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="live-chats-heading" className="font-display text-xl font-bold text-cf-ink">
            Live Consultations
          </h2>
          <p className="text-sm text-cf-muted">
            Private 15-minute specialist consultations encrypted at rest with AEAD.
          </p>
        </div>
        <Link
          href="/doctors"
          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover"
        >
          <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Live Consultation</span>
        </Link>
      </div>

      {error ? (
        <ApiErrorBanner
          title="Unable to load live consultations"
          message={error}
          onRetry={() => void load()}
        />
      ) : loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-24" label="Loading live consultation" />
          <LoadingSkeleton heightClass="h-24" label="Loading live consultation" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<MessageSquareHeart className="h-6 w-6" aria-hidden="true" />}
          title="No live consultations yet"
          description="Browse licensed specialists to start a private 15-minute live consultation."
          action={
            <Link
              href="/doctors"
              className="rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
            >
              Browse Specialists
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const meta = getChatStatusMeta(item.status);
            return (
              <li key={item.id}>
                <Link
                  href={`/account/chats/${item.id}`}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card transition-colors duration-micro hover:border-cf-border-strong"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-cf-navy tabular-nums">
                        {item.sessionRef}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-pill border px-2.5 py-0.5 text-[11px] font-semibold ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                      {item.viewerRole === 'DOCTOR' ? (
                        <span className="rounded-pill bg-cf-cyan px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                          Patient: {item.patientName}
                        </span>
                      ) : null}
                    </div>
                    <p className="font-display text-base font-semibold text-cf-ink">
                      {item.doctorName}
                    </p>
                    <p className="text-xs text-cf-muted">
                      {item.specialtyName} ·{' '}
                      {item.consultationType === 'OBAT_KERAS_PRODUCT'
                        ? 'Obat Keras (Discounted)'
                        : 'General Specialist'}{' '}
                      · <span className="font-mono tabular-nums">{item.createdAtWib}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                      {formatIdr(item.feeIdr)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-cf-muted" aria-hidden="true" />
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
