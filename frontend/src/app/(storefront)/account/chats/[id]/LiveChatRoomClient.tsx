'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  FileSignature,
  ImagePlus,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Send,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { PaymentSettlementPanel } from '@/components/ui/PaymentSettlementPanel';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import {
  formatCountdownMmSs,
  getChatStatusMeta,
  isClosedChatStatus,
  type LiveChatMessageItem,
  type LiveChatSessionDetail,
} from '@/lib/live-chat-api';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface LiveChatRoomClientProps {
  sessionId: string;
  embedded?: boolean;
  fullView?: boolean;
  fullViewToggleRef?: RefObject<HTMLButtonElement | null>;
  onToggleFullView?: () => void;
  onBackToList?: () => void;
  onMessagesRead?: (sessionId: string) => void;
}

export function LiveChatRoomClient({
  sessionId,
  embedded = false,
  fullView = false,
  fullViewToggleRef,
  onToggleFullView,
  onBackToList,
  onMessagesRead,
}: LiveChatRoomClientProps) {
  const [mounted, setMounted] = useState(false);
  const [session, setSession] = useState<LiveChatSessionDetail | null>(null);
  const [messages, setMessages] = useState<LiveChatMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFoundState, setNotFoundState] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  const [draftText, setDraftText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<{
    key: string;
    url: string;
    filename: string;
  } | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Deterministic clock tick (guarded by mounted to prevent React #418 hydration warnings)
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(0);

  const lastCursorRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const markReadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
  }, []);

  const mergeMessages = useCallback((incoming: LiveChatMessageItem[]) => {
    if (incoming.length === 0) return;
    setMessages((prev) => {
      const byClientId = new Map(prev.map((m) => [m.clientMessageId, m]));
      for (const msg of incoming) {
        byClientId.set(msg.clientMessageId, { ...msg, optimisticState: 'sent' });
      }
      const next = [...byClientId.values()].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
      const last = next[next.length - 1];
      if (last && !last.id.startsWith('optimistic-')) {
        lastCursorRef.current = last.id;
      }
      return next;
    });
  }, []);

  const loadSession = useCallback(async () => {
    const res = await apiRequest<LiveChatSessionDetail>(`/api/chats/${sessionId}`);
    if (!res.ok || !res.data) {
      if (res.status === 404) {
        setNotFoundState(true);
      } else {
        setLoadError(res.message ?? 'Unable to load consultation session.');
      }
      setLoading(false);
      return null;
    }
    setNotFoundState(false);
    setLoadError(null);
    setSession(res.data);
    if (res.data.serverNow) {
      setClockOffsetMs(new Date(res.data.serverNow).getTime() - Date.now());
      setNowMs(new Date(res.data.serverNow).getTime());
    }
    return res.data;
  }, [sessionId]);

  const backfillMessages = useCallback(
    async (cursor?: string | null) => {
      const url = cursor
        ? `/api/chats/${sessionId}/messages?after=${encodeURIComponent(cursor)}`
        : `/api/chats/${sessionId}/messages`;
      const res = await apiRequest<{ items: LiveChatMessageItem[]; nextCursor: string | null }>(url);
      if (res.ok && res.data) {
        mergeMessages(res.data.items);
        if (res.data.nextCursor) {
          lastCursorRef.current = res.data.nextCursor;
        }
      }
    },
    [sessionId, mergeMessages],
  );

  useEffect(() => {
    let active = true;
    const init = async () => {
      setLoading(true);
      const detail = await loadSession();
      if (active && detail) {
        await backfillMessages(null);
      }
      if (active) setLoading(false);
    };
    void init();
    return () => {
      active = false;
    };
  }, [loadSession, backfillMessages]);

  const hasSession = Boolean(session);

  // Mandatory non-disableable read receipts (Wave rc1-6 Item #19)
  const markPeerMessagesRead = useCallback(async () => {
    if (!session) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const hasUnreadPeer = messages.some(
      (m) =>
        m.senderRole !== session.viewerRole &&
        !m.id.startsWith('optimistic-') &&
        !m.readAt,
    );
    if (!hasUnreadPeer) return;
    const res = await apiRequest<{ messageIds: string[]; readAt: string | null }>(
      `/api/chats/${sessionId}/messages/read`,
      { method: 'POST' },
    );
    if (res.ok && res.data && res.data.readAt && res.data.messageIds.length > 0) {
      const idSet = new Set(res.data.messageIds);
      const readAtVal = res.data.readAt;
      setMessages((prev) =>
        prev.map((m) => (idSet.has(m.id) ? { ...m, readAt: readAtVal } : m)),
      );
      onMessagesRead?.(sessionId);
    }
  }, [session, sessionId, messages, onMessagesRead]);

  useEffect(() => {
    if (!mounted || !hasSession) return;
    if (markReadTimerRef.current !== null) window.clearTimeout(markReadTimerRef.current);
    markReadTimerRef.current = window.setTimeout(() => {
      void markPeerMessagesRead();
    }, 180);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void markPeerMessagesRead();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (markReadTimerRef.current !== null) window.clearTimeout(markReadTimerRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [mounted, hasSession, markPeerMessagesRead]);

  // Real-time SSE stream with clean reconnect + cursor backfill
  useEffect(() => {
    if (!mounted || notFoundState || !hasSession) return;

    let closed = false;
    let reconnectTimer: number | null = null;
    let es: EventSource | null = null;

    const connect = () => {
      if (closed) return;
      es = new EventSource(`/api/chats/${sessionId}/stream`, { withCredentials: true });

      es.onopen = () => {
        setReconnecting(false);
        void backfillMessages(lastCursorRef.current);
      };

      es.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse((evt as MessageEvent<string>).data) as LiveChatMessageItem;
          mergeMessages([msg]);
        } catch {
          // Ignore malformed event payload
        }
      });

      es.addEventListener('read_receipt', (evt) => {
        try {
          const payload = JSON.parse((evt as MessageEvent<string>).data) as {
            messageIds?: string[];
            readAt?: string;
          };
          if (payload.messageIds?.length && payload.readAt) {
            const idSet = new Set(payload.messageIds);
            const readAtIso = payload.readAt;
            setMessages((prev) =>
              prev.map((m) => (idSet.has(m.id) ? { ...m, readAt: readAtIso } : m)),
            );
          }
        } catch {
          // Ignore malformed event payload
        }
      });

      es.addEventListener('state', () => {
        void loadSession();
      });

      es.onerror = () => {
        if (closed) return;
        setReconnecting(true);
        es?.close();
        reconnectTimer = window.setTimeout(() => {
          void loadSession();
          void backfillMessages(lastCursorRef.current);
          connect();
        }, 2500);
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [mounted, notFoundState, hasSession, sessionId, backfillMessages, loadSession, mergeMessages]);

  // 1-second live countdown ticker (client-only after mount)
  useEffect(() => {
    if (!mounted || !session || session.status !== 'ACTIVE' || !session.consultEndAt) return;
    const endMs = new Date(session.consultEndAt).getTime();
    const timer = window.setInterval(() => {
      const current = Date.now() + clockOffsetMs;
      setNowMs(current);
      if (current >= endMs) {
        window.clearInterval(timer);
        void loadSession();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mounted, session, clockOffsetMs, loadSession]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleUploadPhoto = async (file: File) => {
    setComposerError(null);
    if (!ALLOWED_UPLOAD_TYPES.has(file.type)) {
      setComposerError('Upload a valid JPEG, PNG, or WebP symptom photo.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setComposerError('Symptom photo must be at most 5 MB.');
      return;
    }

    setUploadingImage(true);
    const form = new FormData();
    form.append('file', file);
    const res = await apiRequest<{ key: string; url: string }>(
      `/api/chats/${sessionId}/attachments`,
      { method: 'POST', body: form },
    );
    setUploadingImage(false);

    if (!res.ok || !res.data) {
      setComposerError(res.message ?? 'Could not upload symptom photo.');
      return;
    }
    setPendingAttachment({
      key: res.data.key,
      url: res.data.url,
      filename: file.name,
    });
  };

  const handleSendMessage = async () => {
    if (!session) return;
    setComposerError(null);
    const trimmed = draftText.trim();
    if (!trimmed && !pendingAttachment) {
      setComposerError('Type a message or attach a symptom photo before sending.');
      return;
    }
    if (trimmed.length > 2000) {
      setComposerError('Message text must be at most 2000 characters.');
      return;
    }

    const clientMessageId = crypto.randomUUID();
    const optimisticMsg: LiveChatMessageItem = {
      id: `optimistic-${clientMessageId}`,
      clientMessageId,
      senderId: session.viewerRole === 'DOCTOR' ? session.doctorId : session.patientId,
      senderName: session.viewerRole === 'DOCTOR' ? session.doctorName : session.patientName,
      senderRole: session.viewerRole,
      body: trimmed,
      symptomImageUrl: pendingAttachment?.url ?? null,
      createdAt: new Date(Date.now() + clockOffsetMs).toISOString(),
      createdAtWib: 'Sending...',
      optimisticState: 'pending',
    };

    const attachmentToSend = pendingAttachment;
    setMessages((prev) => [...prev, optimisticMsg]);
    setDraftText('');
    setPendingAttachment(null);
    setSending(true);

    const payload: Record<string, unknown> = { clientMessageId };
    if (trimmed) payload.body = trimmed;
    if (attachmentToSend) payload.symptomAttachmentKey = attachmentToSend.key;

    const res = await apiRequest<
      LiveChatMessageItem & {
        sessionStatus?: string;
        startedAt?: string | null;
        consultEndAt?: string | null;
      }
    >(`/api/chats/${sessionId}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSending(false);

    if (!res.ok || !res.data) {
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId ? { ...m, optimisticState: 'failed' } : m,
        ),
      );
      setComposerError(res.message ?? 'Message could not be delivered.');
      return;
    }

    mergeMessages([res.data]);
    if (res.data.sessionStatus && res.data.sessionStatus !== session.status) {
      void loadSession();
    }
  };

  const handleCloseConfirm = async () => {
    setActionBusy(true);
    setActionError(null);
    const res = await apiRequest<{ status: string }>(`/api/chats/${sessionId}/close-confirm`, {
      method: 'POST',
    });
    setActionBusy(false);
    setCloseModalOpen(false);
    if (!res.ok) {
      setActionError(res.message ?? 'Could not confirm consultation closure.');
      return;
    }
    await loadSession();
  };

  const handleCancelUnpaid = async () => {
    setActionBusy(true);
    setActionError(null);
    const res = await apiRequest<{ status: string }>(`/api/chats/${sessionId}/cancel-unpaid`, {
      method: 'POST',
    });
    setActionBusy(false);
    setCancelModalOpen(false);
    if (!res.ok) {
      setActionError(res.message ?? 'Could not cancel unpaid consultation.');
      return;
    }
    await loadSession();
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_260px]">
        <LoadingSkeleton heightClass="h-[520px]" label="Loading live chat room" />
        <LoadingSkeleton heightClass="h-64" label="Loading consultation sidebar" />
      </div>
    );
  }

  if (notFoundState) {
    return (
      <EmptyState
        icon={<Lock className="h-6 w-6" aria-hidden="true" />}
        title="Consultation not found"
        description="This live chat session does not exist or is restricted strictly to assigned participants."
        action={
          <Link
            href="/account/chats"
            className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            Back to Live Chats
          </Link>
        }
      />
    );
  }

  if (loadError || !session) {
    return (
      <ApiErrorBanner
        title="Unable to load live chat room"
        message={loadError ?? 'Please try again.'}
        onRetry={() => void loadSession()}
      />
    );
  }

  const meta = getChatStatusMeta(session.status);
  const isClosed = isClosedChatStatus(session.status);
  const remainingMs =
    mounted && session.status === 'ACTIVE' && session.consultEndAt
      ? Math.max(0, new Date(session.consultEndAt).getTime() - nowMs)
      : 15 * 60 * 1000;
  const twoMinWarning = mounted && session.status === 'ACTIVE' && remainingMs <= 120_000 && remainingMs > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {embedded && onBackToList ? (
          <button
            type="button"
            onClick={onBackToList}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy hover:text-cf-ink lg:hidden"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to list</span>
          </button>
        ) : !embedded ? (
          <Link
            href="/account/chats"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy no-underline hover:no-underline hover:text-cf-ink"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All Live Consultations</span>
          </Link>
        ) : (
          <span className="hidden text-xs font-semibold text-cf-muted lg:inline">
            Active Consultation
          </span>
        )}
        <span className="font-mono text-xs text-cf-muted tabular-nums">
          Ref: {session.sessionRef}
        </span>
      </div>

      {/* Calm shell: Room + Standalone Sidebar when standalone, streamlined when embedded inside split-pane */}
      <div className={embedded ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 gap-5 xl:grid-cols-[1fr_256px]'}>
        {/* Main Live Chat Thread (Column 2) */}
        <section
          aria-label="Live consultation room"
          className="flex min-h-[540px] flex-col overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card"
        >
          {/* Header with 15:00 countdown */}
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-cf-border bg-white px-5 py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-cf-ink">
                  {session.viewerRole === 'DOCTOR' ? session.patientName : session.doctorName}
                </h2>
                <span
                  data-testid="chat-status-pill"
                  className={`inline-flex items-center rounded-pill border px-2.5 py-0.5 text-[11px] font-semibold ${meta.className}`}
                >
                  {meta.label}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-cf-muted">
                {session.viewerRole === 'DOCTOR'
                  ? `Assigned consultation · ${session.specialtyName}`
                  : `${session.specialtyName} · Encrypted private room`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onToggleFullView ? (
                <button
                  ref={fullViewToggleRef}
                  type="button"
                  data-testid="chat-full-view-toggle"
                  aria-pressed={fullView}
                  onClick={onToggleFullView}
                  className={`inline-flex items-center gap-1.5 rounded-pill border px-3 py-1.5 text-xs font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy ${
                    fullView
                      ? 'border-cf-navy bg-cf-sky text-cf-navy hover:bg-cf-sky-hover'
                      : 'border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60'
                  }`}
                >
                  {fullView ? (
                    <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{fullView ? 'Exit full view' : 'Full chat view'}</span>
                </button>
              ) : null}

              {session.status === 'ACTIVE' ? (
                <div
                  data-testid="chat-countdown-timer"
                  className={`inline-flex items-center gap-1.5 rounded-pill border px-3 py-1 font-mono text-sm font-bold tabular-nums ${
                    twoMinWarning
                      ? 'border-[#F5C690] bg-cf-apricot text-cf-umber'
                      : 'border-cf-border-strong bg-cf-cyan text-cf-navy'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{mounted ? formatCountdownMmSs(remainingMs) : '15:00'}</span>
                </div>
              ) : session.status === 'WAITING_DOCTOR' ? (
                <div className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan/60 px-3 py-1 font-mono text-xs font-semibold text-cf-navy tabular-nums">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>15:00 (Starts on reply)</span>
                </div>
              ) : null}

              {session.canConfirmClose ? (
                <button
                  type="button"
                  onClick={() => setCloseModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {session.status === 'DOCTOR_CLOSE_PENDING' ||
                    session.status === 'PATIENT_CLOSE_PENDING'
                      ? 'Confirm Close'
                      : 'End Consultation'}
                  </span>
                </button>
              ) : null}
            </div>
          </header>

          {/* Status & Resilience Banners */}
          <div className="space-y-2 px-5 pt-3">
            {reconnecting ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2 text-xs font-semibold text-cf-umber"
              >
                <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Reconnecting... Missed messages will sync automatically.</span>
              </div>
            ) : null}

            {session.status === 'WAITING_DOCTOR' ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-md border border-cf-border bg-cf-cyan/50 px-3.5 py-2.5 text-xs text-cf-navy"
              >
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Waiting for doctor&apos;s first reply. The 15:00 consultation timer starts only
                  when the doctor replies.
                </span>
              </div>
            ) : null}

            {twoMinWarning ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2 text-xs font-semibold text-cf-umber"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Less than 2 minutes remaining in the 15-minute active session.</span>
              </div>
            ) : null}

            {session.status === 'WRAP_UP' ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Wrap-Up Mode: The 15:00 active consultation time has elapsed. Please exchange any
                  final guidance and confirm dual closure.
                </span>
              </div>
            ) : null}

            {session.status === 'DOCTOR_CLOSE_PENDING' ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Doctor marked this consultation finished. If the patient does not confirm closure
                  within 24 hours, the session closes automatically as CLOSED_AUTO_24H.
                </span>
              </div>
            ) : null}

            {session.status === 'PATIENT_CLOSE_PENDING' ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-md border border-cf-border bg-cf-cyan/50 px-3.5 py-2.5 text-xs text-cf-navy"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Patient confirmed closure. Waiting for the doctor to confirm to finalize dual
                  closure.
                </span>
              </div>
            ) : null}

            {isClosed ? (
              <div
                role="status"
                data-testid="chat-readonly-banner"
                className="flex items-center gap-2 rounded-md border border-cf-border-strong bg-[#F1F5F9] px-3.5 py-2.5 text-xs font-semibold text-[#334155]"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>This consultation is closed ({meta.label}) and is now read-only.</span>
              </div>
            ) : null}

            {actionError ? <ValidationErrorBanner message={actionError} /> : null}
          </div>

          {/* Unpaid Checkout Recovery Panel (Cancel allowed strictly on PENDING_PAYMENT) */}
          {session.status === 'PENDING_PAYMENT' && session.payment && session.paymentInstruction ? (
            <div className="space-y-3 p-5">
              <PaymentSettlementPanel
                paymentId={session.payment.id}
                instruction={session.paymentInstruction}
                finalityNotice="Paid Finality: Once payment is completed, live chat consultations cannot be cancelled or refunded in Clinic Fourteens."
                onSettled={() => {
                  void loadSession();
                }}
              />
              {session.canCancelUnpaid ? (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setCancelModalOpen(true)}
                    className="rounded-pill border border-cf-danger/40 bg-white px-4 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]"
                  >
                    Cancel Unpaid Consultation
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              {/* Calm Message Stream (ZERO embedded E-Prescription QR or Appointment booking cards) */}
              <div
                data-testid="chat-message-list"
                className="flex-1 space-y-3 overflow-y-auto px-5 py-4"
              >
                {messages.length === 0 ? (
                  <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                    <ShieldCheck className="h-8 w-8 text-cf-navy/50" aria-hidden="true" />
                    <p className="mt-2 font-display text-sm font-semibold text-cf-ink">
                      Encrypted consultation ready
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-cf-muted">
                      Share symptoms or attach a clear photo (JPEG, PNG, or WebP up to 5 MB).
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.senderRole === session.viewerRole;
                    return (
                      <div
                        key={msg.clientMessageId}
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                      >
                        <article
                          className={`max-w-[82%] rounded-lg border px-4 py-2.5 text-sm shadow-sm sm:max-w-[72%] ${
                            isMine
                              ? 'border-[#A6D4F8] bg-cf-sky text-cf-navy'
                              : 'border-cf-border bg-white text-cf-ink'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between gap-3 text-[11px] opacity-80">
                            <span className="font-semibold">{msg.senderName}</span>
                            <span className="font-mono tabular-nums">
                              {msg.optimisticState === 'pending'
                                ? 'Sending...'
                                : msg.optimisticState === 'failed'
                                  ? 'Not sent'
                                  : msg.createdAtWib}
                            </span>
                          </div>
                          {msg.body ? (
                            <p className="whitespace-pre-wrap break-words leading-relaxed">
                              {msg.body}
                            </p>
                          ) : null}
                          {msg.symptomImageUrl ? (
                            <div className="mt-2">
                              <img
                                src={msg.symptomImageUrl}
                                alt={`Symptom attachment uploaded by ${msg.senderName}`}
                                className="max-h-60 w-auto rounded-md border border-cf-border object-contain bg-white"
                              />
                            </div>
                          ) : null}
                          {isMine &&
                          msg.optimisticState !== 'pending' &&
                          msg.optimisticState !== 'failed' ? (
                            <div className="mt-1.5 flex items-center justify-end gap-1 text-[10px]">
                              {msg.readAt ? (
                                <span
                                  data-testid={`msg-receipt-${msg.id}`}
                                  data-receipt-state="read"
                                  aria-label={`Read at ${msg.readAt}`}
                                  title={`Read (${msg.readAt})`}
                                  className="inline-flex items-center gap-0.5 font-semibold text-[#14532D]"
                                >
                                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Read</span>
                                </span>
                              ) : (
                                <span
                                  data-testid={`msg-receipt-${msg.id}`}
                                  data-receipt-state="sent"
                                  aria-label="Sent"
                                  title="Sent"
                                  className="inline-flex items-center gap-0.5 text-cf-navy/70"
                                >
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Sent</span>
                                </span>
                              )}
                            </div>
                          ) : null}
                        </article>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {/* Composer */}
              {session.canSendMessage ? (
                <footer className="border-t border-cf-border bg-white px-5 py-3.5">
                  {pendingAttachment ? (
                    <div className="mb-2.5 flex items-center justify-between gap-2 rounded-md border border-cf-border bg-cf-cyan/40 px-3 py-2 text-xs">
                      <span className="truncate font-medium text-cf-navy">
                        Attached: {pendingAttachment.filename} (converted to private .webp)
                      </span>
                      <button
                        type="button"
                        aria-label="Remove symptom attachment"
                        onClick={() => setPendingAttachment(null)}
                        className="rounded-md p-1 text-cf-muted hover:text-cf-ink"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}

                  {composerError ? (
                    <div className="mb-2">
                      <ValidationErrorBanner message={composerError} />
                    </div>
                  ) : null}

                  <div className="flex items-end gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label="Upload symptom photo"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void handleUploadPhoto(file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingImage || sending}
                      aria-label="Attach symptom photo"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-cf-border-strong bg-cf-surface text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-50"
                    >
                      {uploadingImage ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <ImagePlus className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>

                    <label htmlFor="chat-message-input" className="sr-only">
                      Message
                    </label>
                    <textarea
                      id="chat-message-input"
                      rows={1}
                      maxLength={2000}
                      value={draftText}
                      disabled={sending}
                      onChange={(e) => setDraftText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSendMessage();
                        }
                      }}
                      placeholder="Write a message..."
                      className="min-h-[40px] max-h-32 flex-1 resize-y rounded-lg border border-cf-border-strong bg-cf-surface px-3.5 py-2 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    />

                    <button
                      type="button"
                      disabled={sending || uploadingImage}
                      onClick={() => void handleSendMessage()}
                      aria-label="Send message"
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-pill bg-cf-sky px-4 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                    >
                      {sending ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span className="hidden sm:inline">Send</span>
                    </button>
                  </div>
                </footer>
              ) : null}
            </>
          )}
        </section>

        {/* Right Standalone Sidebar (Column 3 — DESIGN.md Override #4) */}
        <aside aria-label="Consultation details and linked care" className="space-y-4">
          <div className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
            <h3 className="font-display text-sm font-bold text-cf-ink">Session Details</h3>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-cf-muted">Fee</dt>
                <dd className="font-mono font-semibold text-cf-ink tabular-nums">
                  {formatIdr(session.feeIdr)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-cf-muted">Type</dt>
                <dd className="font-medium text-cf-navy">
                  {session.consultationType === 'OBAT_KERAS_PRODUCT'
                    ? 'Obat Keras Rate'
                    : 'General'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-cf-muted">Created</dt>
                <dd className="font-mono text-[11px] text-cf-ink tabular-nums">
                  {session.createdAtWib}
                </dd>
              </div>
            </dl>
            {session.triggerProduct ? (
              <div className="mt-3 rounded-md border border-cf-border bg-white p-2.5 text-xs">
                <p className="text-[11px] text-cf-muted">Discussing Medicine</p>
                <Link
                  href={`/pharmacy/${session.triggerProduct.slug}`}
                  className="font-semibold text-cf-navy hover:underline"
                >
                  {session.triggerProduct.name}
                </Link>
              </div>
            ) : null}
          </div>

          <div
            data-testid="standalone-care-sidebar-card"
            className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card"
          >
            <h3 className="font-display text-sm font-bold text-cf-ink">Follow-Up Care</h3>
            <p className="mt-1 text-xs leading-relaxed text-cf-muted">
              Prescriptions and in-clinic visits are managed outside the chat stream for privacy and
              regulatory safety.
            </p>

            <div className="mt-3 space-y-2.5">
              <Link
                href="/account/prescriptions"
                className="flex items-center gap-2 rounded-md border border-cf-border-strong bg-white px-3 py-2.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
              >
                <FileSignature className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>E-Prescriptions</span>
              </Link>

              <Link
                href={`/doctors/${session.doctorId}/book`}
                className="flex items-center gap-2 rounded-md border border-cf-border bg-white/70 px-3 py-2.5 text-xs font-semibold text-cf-muted hover:text-cf-navy"
              >
                <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>30-min Clinic Appointments</span>
              </Link>
            </div>
          </div>

          <div className="rounded-lg border border-cf-border bg-white p-4 text-xs text-cf-muted">
            <div className="flex items-center gap-1.5 font-semibold text-cf-navy">
              <ShieldCheck className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
              <span>Privacy Protected</span>
            </div>
            <p className="mt-1.5 leading-relaxed">
              Messages are encrypted with AES-256-GCM. Symptom images are EXIF-stripped .webp
              files visible only to assigned participants.
            </p>
          </div>
        </aside>
      </div>

      <CrudConfirmModal
        open={closeModalOpen}
        mode="clinical"
        title="Confirm Consultation Closure"
        description={
          session.viewerRole === 'DOCTOR'
            ? 'Mark this live consultation finished. Your active chat slot releases immediately and the patient has 24 hours to confirm closure.'
            : 'Confirm that your live consultation is finished.'
        }
        confirmLabel="Confirm Close"
        loading={actionBusy}
        onConfirm={handleCloseConfirm}
        onCancel={() => setCloseModalOpen(false)}
      />

      <CrudConfirmModal
        open={cancelModalOpen}
        mode="destructive"
        title="Cancel Unpaid Consultation"
        description="This consultation has not been paid yet. Cancelling removes it permanently from your active queue."
        confirmLabel="Cancel Consultation"
        loading={actionBusy}
        onConfirm={handleCancelUnpaid}
        onCancel={() => setCancelModalOpen(false)}
      />
    </div>
  );
}
