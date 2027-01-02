'use client';

import {
  ArrowLeft,
  Check,
  Clock,
  ImagePlus,
  Loader2,
  Lock,
  Send,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import {
  TICKET_STAGE_STEPS,
  formatSlaRemaining,
  formatTicketCategory,
  formatTicketStatus,
  getTicketStatusBadgeClass,
  type TicketDetailResponse,
} from '@/lib/tickets-notifications-api';

const MAX_FILES = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

interface ReplyAttachment {
  file: File;
  previewUrl: string;
}

export default function TicketDetailPage() {
  const params = useParams<{ id: string }>();
  const toast = useToast();
  const ticketId = params?.id ?? '';

  const [ticket, setTicket] = useState<TicketDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);

  // Reply composer
  const [replyBody, setReplyBody] = useState('');
  const [attachments, setAttachments] = useState<ReplyAttachment[]>([]);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      attachments.forEach((a) => URL.revokeObjectURL(a.previewUrl));
    };
  }, []);

  const loadTicket = useCallback(async () => {
    if (!ticketId) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    const res = await apiRequest<TicketDetailResponse>(`/api/tickets/${encodeURIComponent(ticketId)}`);
    setLoading(false);
    if (res.status === 404) {
      setNotFound(true);
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load support ticket.');
      return;
    }
    setTicket(res.data);
  }, [ticketId]);

  useEffect(() => {
    void loadTicket();
  }, [loadTicket]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (picked.length === 0) return;
    setReplyError(null);
    if (attachments.length + picked.length > MAX_FILES) {
      setReplyError(`Maximum ${MAX_FILES} evidence images per reply.`);
      return;
    }
    const next: ReplyAttachment[] = [];
    for (const file of picked) {
      if (!ALLOWED_MIME.has(file.type)) {
        setReplyError('Upload PNG, JPEG, or WebP evidence images only (SVG/HTML blocked).');
        return;
      }
      if (file.size > MAX_BYTES) {
        setReplyError(`"${file.name}" exceeds the 5 MB limit.`);
        return;
      }
      next.push({ file, previewUrl: URL.createObjectURL(file) });
    }
    setAttachments((prev) => [...prev, ...next]);
  };

  const handleSendReply = async (event: FormEvent) => {
    event.preventDefault();
    if (!ticket || sending) return;
    const trimmed = replyBody.trim();
    if (trimmed.length < 1 || trimmed.length > 1500) {
      setReplyError('Reply must be between 1 and 1500 characters.');
      return;
    }
    setSending(true);
    setReplyError(null);

    const fd = new FormData();
    fd.append('body', trimmed);
    for (const item of attachments) {
      fd.append('files', item.file);
    }

    const res = await apiRequest<{ status: string; stageIndex: number }>(
      `/api/tickets/${encodeURIComponent(ticket.id)}/replies`,
      {
        method: 'POST',
        body: fd,
      },
    );
    setSending(false);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not send reply.';
      setReplyError(msg);
      toast.error('Reply failed', msg);
      return;
    }
    toast.success('Reply sent', 'Your message has been added to the ticket thread.');
    attachments.forEach((a) => URL.revokeObjectURL(a.previewUrl));
    setAttachments([]);
    setReplyBody('');
    await loadTicket();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-32" label="Loading ticket progress" />
        <LoadingSkeleton heightClass="h-64" label="Loading ticket messages" />
      </div>
    );
  }

  if (notFound) {
    return (
      <EmptyState
        title="Ticket not found"
        description="This support ticket does not exist or is not accessible from your account."
        action={
          <Link
            href="/account/tickets"
            className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            Back to Support Tickets
          </Link>
        }
      />
    );
  }

  if (error || !ticket) {
    return <ApiErrorBanner message={error ?? 'Error loading ticket.'} onRetry={() => void loadTicket()} />;
  }

  const isUuPdp = ticket.category === 'PRIVACY_DATA_RIGHTS_UUPDP';
  const slaInfo =
    mounted && ticket.slaDueAt && nowMs > 0 ? formatSlaRemaining(ticket.slaDueAt, nowMs) : null;
  const isClosed = ticket.status === 'CLOSED';

  return (
    <div className="space-y-5">
      <Link
        href="/account/tickets"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-cf-navy no-underline hover:no-underline hover:text-cf-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Support Tickets</span>
      </Link>

      {/* Ticket header + 5-step progress bar */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-cf-navy tabular-nums">
                {ticket.ticketRef}
              </span>
              <span className="rounded-pill border border-cf-border bg-white px-2.5 py-0.5 text-[11px] font-semibold text-cf-muted">
                {formatTicketCategory(ticket.category)}
              </span>
              <span
                data-testid="ticket-detail-status"
                className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${getTicketStatusBadgeClass(ticket.status)}`}
              >
                {formatTicketStatus(ticket.status)}
              </span>
              {isUuPdp ? (
                <span
                  data-testid="ticket-detail-sla-badge"
                  className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                    slaInfo?.overdue
                      ? 'bg-[#FEE2E2] text-[#7F1D1D]'
                      : 'bg-cf-apricot text-cf-umber'
                  }`}
                >
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>{slaInfo ? slaInfo.label : '3x24h UU PDP SLA'}</span>
                </span>
              ) : null}
            </div>
            <h1 className="mt-2 font-display text-xl font-bold text-cf-ink sm:text-2xl">
              {ticket.subject}
            </h1>
            <p className="mt-1 text-xs text-cf-muted">
              Opened <span className="font-mono tabular-nums">{ticket.createdAtWib}</span>
              {ticket.linkedRefId ? (
                <>
                  {' · '}Linked Ref:{' '}
                  <span className="font-mono font-semibold text-cf-ink tabular-nums">
                    {ticket.linkedRefId}
                  </span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        {/* Visual 5-step progress bar */}
        <ol
          aria-label="Ticket status progress"
          data-testid="ticket-progress-bar"
          className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-5"
        >
          {TICKET_STAGE_STEPS.map((step, idx) => {
            const done = idx < ticket.stageIndex;
            const current = idx === ticket.stageIndex;
            return (
              <li
                key={step.key}
                aria-current={current ? 'step' : undefined}
                data-testid={`ticket-step-${step.key}`}
                data-state={current ? 'current' : done ? 'done' : 'upcoming'}
                className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold sm:flex-col sm:text-center ${
                  current
                    ? 'border-cf-navy bg-cf-sky text-cf-navy'
                    : done
                      ? 'border-[#86EFAC] bg-[#DCFCE7] text-[#14532D]'
                      : 'border-cf-border bg-white text-cf-muted'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                    current
                      ? 'bg-cf-navy text-white'
                      : done
                        ? 'bg-[#15803D] text-white'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {done ? <Check className="h-3 w-3" aria-hidden="true" /> : idx + 1}
                </span>
                <span>{step.label}</span>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Chronological Reply Thread */}
      <section className="space-y-3" aria-label="Conversation thread" data-testid="ticket-thread">
        {ticket.replies.map((reply) => {
          const isSupport = reply.senderRole === 'SUPPORT';
          return (
            <article
              key={reply.id}
              className={`rounded-lg border p-4 shadow-card sm:p-5 ${
                isSupport
                  ? 'border-cf-sky bg-cf-cyan/25'
                  : 'border-cf-border bg-cf-surface'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-semibold text-cf-ink">
                    {reply.senderLabel}
                  </span>
                  {isSupport ? (
                    <span className="rounded-pill bg-cf-sky px-2 py-0.5 text-[10px] font-bold text-cf-navy">
                      Support Team
                    </span>
                  ) : null}
                </div>
                <span className="font-mono text-[11px] text-cf-muted tabular-nums">
                  {reply.createdAtWib}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-cf-ink">
                {reply.body}
              </p>

              {reply.attachmentUrls.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {reply.attachmentUrls.map((url, idx) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="overflow-hidden rounded-md border border-cf-border-strong bg-white p-1 transition-opacity hover:opacity-90"
                    >
                      <img
                        src={url}
                        alt={`Evidence attachment ${idx + 1}`}
                        data-testid="ticket-evidence-img"
                        className="h-28 w-28 rounded object-cover"
                      />
                    </a>
                  ))}
                </div>
              ) : null}
            </article>
          );
        })}
      </section>

      {/* Reply Composer (locked/hidden on CLOSED) */}
      {isClosed ? (
        <div
          data-testid="ticket-closed-banner"
          className="flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-100 p-4 text-xs font-semibold text-slate-700"
        >
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            This ticket is closed and no longer accepts replies. Open a new support ticket if you
            need further assistance.
          </span>
        </div>
      ) : (
        <form
          onSubmit={(e) => void handleSendReply(e)}
          className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:p-5"
        >
          <label htmlFor="ticket-reply-input" className="block text-xs font-semibold text-cf-ink">
            Post a Reply
          </label>
          <textarea
            id="ticket-reply-input"
            data-testid="ticket-reply-input"
            rows={3}
            maxLength={1500}
            value={replyBody}
            onChange={(e) => setReplyBody(e.target.value)}
            placeholder={
              ticket.status === 'AWAITING_CUSTOMER'
                ? 'Sending a reply will move this ticket back to In Review...'
                : 'Write a follow-up note for Clinic Fourteens support...'
            }
            className="mt-2 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
          />

          {attachments.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-2">
              {attachments.map((item, idx) => (
                <li
                  key={item.previewUrl}
                  className="relative overflow-hidden rounded-md border border-cf-border bg-white p-1"
                >
                  <img
                    src={item.previewUrl}
                    alt={`Reply attachment ${idx + 1}`}
                    className="h-16 w-16 rounded object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`Remove reply image ${idx + 1}`}
                    onClick={() =>
                      setAttachments((prev) => {
                        URL.revokeObjectURL(prev[idx]!.previewUrl);
                        return prev.filter((_, i) => i !== idx);
                      })
                    }
                    className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-white/90 text-cf-danger"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {replyError ? (
            <div className="mt-2">
              <ValidationErrorBanner message={replyError} />
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <button
                type="button"
                disabled={attachments.length >= MAX_FILES}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-50"
              >
                <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Attach Image ({attachments.length}/3)</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={handleFileChange}
              />
            </div>

            <button
              type="submit"
              disabled={sending || !replyBody.trim()}
              data-testid="ticket-reply-submit-btn"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Send Reply</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
