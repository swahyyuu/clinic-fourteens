'use client';

import { Clock, FileSignature, MessageSquareHeart } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { LiveChatRoomClient } from '@/app/(storefront)/account/chats/[id]/LiveChatRoomClient';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
} from '@/components/ui/UiStates';
import type { DoctorChatsResponse } from '@/lib/appointments-api';
import { apiRequest } from '@/lib/auth-api';
import { formatCountdownMmSs, getChatStatusMeta } from '@/lib/live-chat-api';

export default function DoctorChatsInboxPage() {
  const [data, setData] = useState<DoctorChatsResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiRequest<DoctorChatsResponse>('/api/doctor/chats');
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load your live chat inbox.');
      return;
    }
    setData(res.data);
    setSelectedId((prev) => {
      if (prev) return prev;
      return res.data?.activeChats[0]?.id ?? res.data?.historyChats[0]?.id ?? '';
    });
  }, []);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-4 space-y-3">
          <LoadingSkeleton heightClass="h-24" label="Loading chat queue item" />
          <LoadingSkeleton heightClass="h-24" label="Loading chat queue item" />
        </div>
        <div className="lg:col-span-8">
          <LoadingSkeleton heightClass="h-96" label="Loading active chat room" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return <ApiErrorBanner message={error ?? 'Error loading chat inbox.'} onRetry={() => void loadInbox()} />;
  }

  const allEmpty = data.activeChats.length === 0 && data.historyChats.length === 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">
            5-Chat Live Workspace ({data.activeChatCount}/{data.maxActiveChats})
          </h1>
          <p className="text-xs text-cf-muted">
            WAITING_DOCTOR threads appear first. Your first reply starts the 15-minute timer.
          </p>
        </div>
        {selectedId ? (
          <Link
            href={`/doctor/workspace/prescriptions?consultationId=${encodeURIComponent(selectedId)}`}
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
          >
            <FileSignature className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Issue E-Prescription for This Consultation</span>
          </Link>
        ) : null}
      </div>

      {allEmpty ? (
        <EmptyState
          icon={<MessageSquareHeart className="h-5 w-5" aria-hidden="true" />}
          title="No consultations assigned yet"
          description="Paid live consultations from patients will appear in this 5-chat queue immediately."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <aside className="space-y-4 lg:col-span-4">
            <section className="space-y-2 rounded-lg border border-cf-border bg-cf-surface p-3 shadow-card">
              <h2 className="px-1 font-display text-xs font-bold uppercase tracking-wide text-cf-navy">
                Active Queue ({data.activeChats.length}/{data.maxActiveChats})
              </h2>
              {data.activeChats.length === 0 ? (
                <p className="px-1 py-2 text-xs text-cf-muted">No active chats right now.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.activeChats.map((chat) => {
                    const meta = getChatStatusMeta(chat.status);
                    const selected = selectedId === chat.id;
                    const isWaiting = chat.status === 'WAITING_DOCTOR';
                    const remainingMs = chat.consultEndAt
                      ? new Date(chat.consultEndAt).getTime() - nowMs
                      : null;
                    return (
                      <li key={chat.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(chat.id)}
                          className={`w-full rounded-md border p-3 text-left transition-colors duration-micro ${
                            selected
                              ? 'border-cf-navy bg-cf-sky/50'
                              : isWaiting
                                ? 'border-[#F5C690] bg-cf-apricot/40 hover:bg-cf-apricot/60'
                                : 'border-cf-border bg-white hover:bg-cf-cyan/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-bold text-cf-navy tabular-nums">
                              {chat.sessionRef}
                            </span>
                            <span
                              className={`rounded-pill border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
                            >
                              {meta.label}
                            </span>
                          </div>
                          <p className="mt-1 font-display text-sm font-semibold text-cf-ink">
                            {chat.patientName}
                          </p>
                          <p className="mt-0.5 text-[11px] text-cf-muted">
                            {isWaiting
                              ? 'Timer starts on your first reply'
                              : mounted && nowMs > 0 && remainingMs !== null && chat.status === 'ACTIVE'
                                ? `${formatCountdownMmSs(remainingMs)} left`
                                : chat.createdAtWib}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {data.historyChats.length > 0 ? (
              <section className="space-y-2 rounded-lg border border-cf-border bg-cf-surface p-3 shadow-card">
                <h2 className="px-1 font-display text-xs font-bold uppercase tracking-wide text-cf-muted">
                  Recent Closed / Pending Close
                </h2>
                <ul className="space-y-1.5">
                  {data.historyChats.slice(0, 12).map((chat) => {
                    const meta = getChatStatusMeta(chat.status);
                    const selected = selectedId === chat.id;
                    return (
                      <li key={chat.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(chat.id)}
                          className={`w-full rounded-md border p-2.5 text-left text-xs transition-colors duration-micro ${
                            selected
                              ? 'border-cf-navy bg-cf-sky/40'
                              : 'border-cf-border bg-white hover:bg-cf-cyan/30'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-cf-ink tabular-nums">
                              {chat.sessionRef}
                            </span>
                            <span className={`rounded-pill border px-1.5 py-0.5 text-[10px] font-semibold ${meta.className}`}>
                              {meta.label}
                            </span>
                          </div>
                          <p className="mt-0.5 text-cf-muted">{chat.patientName}</p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </aside>

          <section className="lg:col-span-8">
            {selectedId ? (
              <div className="rounded-lg border border-cf-border bg-white p-3 shadow-card">
                <LiveChatRoomClient key={selectedId} sessionId={selectedId} />
              </div>
            ) : (
              <EmptyState
                icon={<Clock className="h-5 w-5" aria-hidden="true" />}
                title="Select a consultation"
                description="Choose a thread from the left pane to view messages and wrap up."
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
