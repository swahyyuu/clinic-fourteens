'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { CheckCheck, MessageSquareHeart, PlusCircle } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiErrorBanner, EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import { getChatStatusMeta, type LiveChatSessionSummary } from '@/lib/live-chat-api';
import { LiveChatRoomClient } from './[id]/LiveChatRoomClient';

export interface LiveChatsListClientProps {
  initialSessionId?: string;
}

export function LiveChatsListClient({ initialSessionId }: LiveChatsListClientProps = {}) {
  const [items, setItems] = useState<LiveChatSessionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSessionId ?? null);
  const [mobileShowThread, setMobileShowThread] = useState<boolean>(Boolean(initialSessionId));
  // Always start in split view on SSR to prevent hydration warnings
  const [fullView, setFullView] = useState(false);
  const fullViewToggleRef = useRef<HTMLButtonElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!fullView) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Do not exit full view when a confirmation modal dialog is active
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      setFullView(false);
      window.setTimeout(() => fullViewToggleRef.current?.focus(), 0);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullView]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiRequest<{ items: LiveChatSessionSummary[] }>('/api/chats');
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load your live consultations.');
      return;
    }
    const fetched = res.data.items;
    setItems(fetched);
    setSelectedId((prev) => {
      if (prev && fetched.some((item) => item.id === prev)) return prev;
      if (initialSessionId && fetched.some((item) => item.id === initialSessionId)) {
        return initialSessionId;
      }
      return fetched[0]?.id ?? null;
    });
  }, [initialSessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelectSession = (sessionId: string) => {
    setSelectedId(sessionId);
    setMobileShowThread(true);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `/account/chats/${sessionId}`);
    }
  };

  const handleMessagesRead = useCallback((sessionId: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === sessionId
          ? { ...item, unreadCount: 0, readStatus: 'READ' }
          : item,
      ),
    );
  }, []);

  const totalUnread = items.reduce((sum, item) => sum + (item.unreadCount ?? 0), 0);

  return (
    <section
      aria-labelledby="live-chats-heading"
      data-full-chat-view={fullView ? 'true' : 'false'}
      className="space-y-4"
    >
      <div className={`flex flex-wrap items-center justify-between gap-3 ${fullView ? 'sr-only' : ''}`}>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="live-chats-heading" className="font-display text-xl font-bold text-cf-ink">
              Live Consultations
            </h2>
            {totalUnread > 0 ? (
              <span
                data-testid="chats-total-unread"
                className="rounded-pill bg-cf-apricot px-2.5 py-0.5 font-mono text-xs font-bold text-cf-umber tabular-nums"
              >
                {totalUnread} unread
              </span>
            ) : null}
          </div>
          <p className="text-sm text-cf-muted">
            Switch between private 15-minute specialist consultations with live read receipts.
          </p>
        </div>
        <Link
          href="/doctors"
          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy no-underline hover:no-underline hover:bg-cf-sky-hover"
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
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[310px_minmax(0,1fr)]">
          <div className="space-y-3">
            <LoadingSkeleton heightClass="h-24" label="Loading live consultation" />
            <LoadingSkeleton heightClass="h-24" label="Loading live consultation" />
          </div>
          <LoadingSkeleton heightClass="h-[480px]" label="Loading chat thread" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<MessageSquareHeart className="h-6 w-6" aria-hidden="true" />}
          title="No live consultations yet"
          description="Browse licensed specialists to start a private 15-minute live consultation."
          action={
            <Link
              href="/doctors"
              className="rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber no-underline hover:no-underline hover:bg-cf-apricot-hover"
            >
              Browse Specialists
            </Link>
          }
        />
      ) : (
        <div
          className={
            fullView
              ? 'grid grid-cols-1 gap-4'
              : 'grid grid-cols-1 gap-4 lg:grid-cols-[310px_minmax(0,1fr)]'
          }
        >
          {/* Conversation Switcher List (hidden when fullView is enabled) */}
          {!fullView ? (
            <div
              aria-label="Consultation conversations"
              data-testid="chat-switcher-list"
              className={`${
                mobileShowThread ? 'hidden lg:block' : 'block'
              } max-h-[680px] overflow-y-auto rounded-lg border border-cf-border bg-cf-surface p-2.5 shadow-card`}
            >
              <ul className="space-y-2">
                {items.map((item) => {
                  const meta = getChatStatusMeta(item.status);
                  const unreadCount = item.unreadCount ?? 0;
                  const isUnread = item.readStatus === 'UNREAD' || unreadCount > 0;
                  const isActive = item.id === selectedId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-testid={`chat-switcher-item-${item.id}`}
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => handleSelectSession(item.id)}
                        className={`w-full rounded-lg border p-3 text-left transition-colors duration-micro ${
                          isActive
                            ? 'border-cf-navy bg-cf-cyan/60'
                            : isUnread
                              ? 'border-[#F5C690] bg-cf-apricot/20 hover:bg-cf-apricot/35'
                              : 'border-cf-border bg-white hover:bg-cf-cyan/25'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-cf-navy tabular-nums">
                            {item.sessionRef}
                          </span>
                          <div className="flex items-center gap-1">
                            {isUnread ? (
                              <span
                                data-testid={`chat-read-pill-${item.id}`}
                                data-read-status="UNREAD"
                                className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2 py-0.5 text-[10px] font-bold text-cf-umber tabular-nums"
                              >
                                <span>Unread</span>
                                {unreadCount > 0 ? <span>({unreadCount})</span> : null}
                              </span>
                            ) : (
                              <span
                                data-testid={`chat-read-pill-${item.id}`}
                                data-read-status="READ"
                                className="inline-flex items-center gap-0.5 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]"
                              >
                                <CheckCheck className="h-3 w-3" aria-hidden="true" />
                                <span>Read</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <p className="mt-1.5 font-display text-sm font-bold text-cf-ink">
                          {item.viewerRole === 'DOCTOR' ? item.patientName : item.doctorName}
                        </p>
                        <p className="text-[11px] text-cf-muted">{item.specialtyName}</p>

                        {item.lastMessagePreview ? (
                          <p className="mt-1.5 truncate text-xs text-cf-ink/85">
                            {item.lastMessagePreview}
                          </p>
                        ) : (
                          <p className="mt-1.5 text-xs italic text-cf-muted">No messages yet</p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-cf-ink tabular-nums">
                            {formatIdr(item.feeIdr)}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {/* Active Chat Thread Pane */}
          <div className={`${fullView || mobileShowThread ? 'block' : 'hidden lg:block'} min-w-0`}>
            {selectedId ? (
              <LiveChatRoomClient
                key={selectedId}
                sessionId={selectedId}
                embedded
                fullView={fullView}
                fullViewToggleRef={fullViewToggleRef}
                onToggleFullView={() => setFullView((prev) => !prev)}
                onBackToList={() => {
                  setFullView(false);
                  setMobileShowThread(false);
                  if (typeof window !== 'undefined') {
                    window.history.replaceState(null, '', '/account/chats');
                  }
                }}
                onMessagesRead={handleMessagesRead}
              />
            ) : (
              <EmptyState
                icon={<MessageSquareHeart className="h-6 w-6" aria-hidden="true" />}
                title="Select a consultation"
                description="Choose a conversation from the list to view messages and live read receipts."
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
