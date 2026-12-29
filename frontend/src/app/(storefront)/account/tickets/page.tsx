'use client';

import {
  Clock,
  ImagePlus,
  LifeBuoy,
  MessageSquare,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import type { TicketCategory, TicketStatus } from '@clinic-fourteens/shared';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import {
  TICKET_CATEGORY_OPTIONS,
  TICKET_STAGE_STEPS,
  formatSlaRemaining,
  formatTicketCategory,
  formatTicketStatus,
  getTicketStatusBadgeClass,
  type TicketListItem,
  type TicketListResponse,
} from '@/lib/tickets-notifications-api';

const MAX_FILES = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

interface SelectedEvidence {
  file: File;
  previewUrl: string;
}

function SupportTicketsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const prefillRef = searchParams.get('ref') ?? '';

  const [tickets, setTickets] = useState<TicketListItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<TicketCategory | 'ALL'>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);

  // Create Ticket Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [category, setCategory] = useState<TicketCategory>('ORDER_DELIVERY');
  const [linkedRefId, setLinkedRefId] = useState(prefillRef);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [evidenceFiles, setEvidenceFiles] = useState<SelectedEvidence[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (prefillRef) {
      setLinkedRefId(prefillRef);
      setCreateOpen(true);
    }
  }, [prefillRef]);

  useEffect(() => {
    return () => {
      evidenceFiles.forEach((f) => URL.revokeObjectURL(f.previewUrl));
    };
  }, []);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ limit: '24' });
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (categoryFilter !== 'ALL') params.set('category', categoryFilter);
    const res = await apiRequest<TicketListResponse>(`/api/tickets?${params.toString()}`);
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load support tickets.');
      return;
    }
    setTickets(res.data.items);
  }, [statusFilter, categoryFilter]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const handleFilePick = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (picked.length === 0) return;
    setFormError(null);

    if (evidenceFiles.length + picked.length > MAX_FILES) {
      setFormError(`You can attach up to ${MAX_FILES} images per ticket.`);
      return;
    }
    const next: SelectedEvidence[] = [];
    for (const file of picked) {
      if (!ALLOWED_MIME.has(file.type)) {
        setFormError('Upload PNG, JPEG, or WebP evidence images only (SVG/HTML blocked).');
        return;
      }
      if (file.size > MAX_BYTES) {
        setFormError(`"${file.name}" exceeds the 5 MB limit.`);
        return;
      }
      next.push({ file, previewUrl: URL.createObjectURL(file) });
    }
    setEvidenceFiles((prev) => [...prev, ...next]);
  };

  const removeEvidence = (idx: number) => {
    setEvidenceFiles((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  };

  const resetModal = () => {
    evidenceFiles.forEach((f) => URL.revokeObjectURL(f.previewUrl));
    setEvidenceFiles([]);
    setCategory('ORDER_DELIVERY');
    setLinkedRefId('');
    setSubject('');
    setDescription('');
    setFormError(null);
    setConfirmOpen(false);
    setCreateOpen(false);
  };

  const handleValidateAndOpenConfirm = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const trimmedSubject = subject.trim();
    const trimmedDesc = description.trim();
    if (trimmedSubject.length < 5 || trimmedSubject.length > 120) {
      setFormError('Subject must be between 5 and 120 characters.');
      return;
    }
    if (trimmedDesc.length < 20 || trimmedDesc.length > 2000) {
      setFormError('Description must be between 20 and 2000 characters.');
      return;
    }
    if (linkedRefId.trim() && !/^[A-Za-z0-9._:-]{1,64}$/.test(linkedRefId.trim())) {
      setFormError('Linked reference ID may only contain letters, digits, hyphens, colons, dots, or underscores.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmCreate = async () => {
    setSubmitting(true);
    setFormError(null);
    const fd = new FormData();
    fd.append('category', category);
    if (linkedRefId.trim()) fd.append('linkedRefId', linkedRefId.trim());
    fd.append('subject', subject.trim());
    fd.append('description', description.trim());
    for (const item of evidenceFiles) {
      fd.append('files', item.file);
    }

    const res = await apiRequest<{ id: string }>('/api/tickets', {
      method: 'POST',
      body: fd,
    });
    setSubmitting(false);
    setConfirmOpen(false);
    if (!res.ok || !res.data) {
      setFormError(res.message ?? 'Could not create support ticket.');
      return;
    }
    const createdId = res.data.id;
    resetModal();
    router.push(`/account/tickets/${createdId}`);
  };

  const isUuPdpSelected = category === 'PRIVACY_DATA_RIGHTS_UUPDP';

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <LifeBuoy className="h-5 w-5 text-cf-navy" aria-hidden="true" />
              <h1 className="font-display text-2xl font-bold text-cf-ink">Support Tickets</h1>
            </div>
            <p className="mt-1 text-sm text-cf-muted">
              Track post-payment help requests, KYC inquiries, and UU PDP privacy/data rights
              (3x24h SLA).
            </p>
          </div>
          <button
            type="button"
            data-testid="open-create-ticket-btn"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New Support Ticket</span>
          </button>
        </div>

        {/* Status filter chips */}
        <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
          {(['ALL', ...TICKET_STAGE_STEPS.map((s) => s.key)] as const).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(st)}
                className={`rounded-pill px-3 py-1.5 text-xs font-semibold transition-colors duration-micro ${
                  active
                    ? 'bg-cf-sky text-cf-navy'
                    : 'border border-cf-border bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                }`}
              >
                {st === 'ALL' ? 'All Statuses' : formatTicketStatus(st)}
              </button>
            );
          })}
        </div>

        {/* Category filter chips */}
        <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
          <button
            type="button"
            aria-pressed={categoryFilter === 'ALL'}
            onClick={() => setCategoryFilter('ALL')}
            className={`rounded-pill px-3 py-1 text-[11px] font-semibold transition-colors duration-micro ${
              categoryFilter === 'ALL'
                ? 'bg-cf-navy text-white'
                : 'border border-cf-border bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
            }`}
          >
            All Categories
          </button>
          {TICKET_CATEGORY_OPTIONS.map((opt) => {
            const active = categoryFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryFilter(opt.value)}
                className={`rounded-pill px-3 py-1 text-[11px] font-semibold transition-colors duration-micro ${
                  active
                    ? 'bg-cf-navy text-white'
                    : 'border border-cf-border bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-24" label="Loading support tickets" />
          <LoadingSkeleton heightClass="h-24" label="Loading support tickets" />
        </div>
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void loadTickets()} />
      ) : tickets.length === 0 ? (
        <EmptyState
          title="No support tickets found"
          description="Need help with an order, live chat, appointment, or UU PDP data rights request? Open a ticket anytime."
          action={
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Create Your First Ticket
            </button>
          }
        />
      ) : (
        <ul className="space-y-3" data-testid="tickets-list">
          {tickets.map((t) => {
            const isUuPdp = t.category === 'PRIVACY_DATA_RIGHTS_UUPDP';
            const slaInfo =
              mounted && t.slaDueAt && nowMs > 0 ? formatSlaRemaining(t.slaDueAt, nowMs) : null;
            return (
              <li key={t.id}>
                <Link
                  href={`/account/tickets/${t.id}`}
                  data-testid={`ticket-card-${t.ticketRef}`}
                  className="block rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card transition-colors duration-micro hover:border-cf-navy sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-cf-navy tabular-nums">
                          {t.ticketRef}
                        </span>
                        <span className="rounded-pill bg-white px-2.5 py-0.5 text-[11px] font-semibold text-cf-muted border border-cf-border">
                          {formatTicketCategory(t.category)}
                        </span>
                        <span
                          className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${getTicketStatusBadgeClass(t.status)}`}
                        >
                          {formatTicketStatus(t.status)}
                        </span>
                        {isUuPdp ? (
                          <span
                            data-testid="ticket-uupdp-sla-badge"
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
                      <h2 className="mt-2 font-display text-base font-semibold text-cf-ink">
                        {t.subject}
                      </h2>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-cf-muted">
                        <span className="font-mono tabular-nums">{t.createdAtWib}</span>
                        {t.linkedRefId ? (
                          <span className="font-mono tabular-nums">Ref: {t.linkedRefId}</span>
                        ) : null}
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.replyCount} message(s)</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {/* New Support Ticket Modal */}
      {createOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-ticket-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-cf-border-strong bg-cf-surface p-5 shadow-modal sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="create-ticket-title" className="font-display text-lg font-bold text-cf-ink">
                  New Support Ticket
                </h2>
                <p className="mt-0.5 text-xs text-cf-muted">
                  Describe your issue clearly and attach up to 3 optional evidence images (.webp
                  conversion applied automatically).
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={resetModal}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleValidateAndOpenConfirm} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="ticket-category"
                  className="block text-xs font-semibold text-cf-ink"
                >
                  Category
                </label>
                <select
                  id="ticket-category"
                  data-testid="ticket-category-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as TicketCategory)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                >
                  {TICKET_CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {isUuPdpSelected ? (
                  <div
                    role="note"
                    data-testid="uupdp-sla-notice"
                    className="mt-2 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot/40 px-3 py-2 text-xs text-cf-umber"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong>UU PDP Pasal 40–41 (3x24h SLA):</strong> Privacy and data rights
                      requests automatically receive a 72-hour response deadline and alert Clinic
                      Fourteens compliance managers immediately.
                    </span>
                  </div>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="ticket-linked-ref"
                  className="block text-xs font-semibold text-cf-ink"
                >
                  Linked Reference ID <span className="font-normal text-cf-muted">(optional)</span>
                </label>
                <input
                  id="ticket-linked-ref"
                  type="text"
                  maxLength={64}
                  value={linkedRefId}
                  onChange={(e) => setLinkedRefId(e.target.value)}
                  placeholder="e.g. ORD-..., APT-..., or session ref"
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink placeholder:font-sans placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>

              <div>
                <label htmlFor="ticket-subject" className="block text-xs font-semibold text-cf-ink">
                  Subject
                </label>
                <input
                  id="ticket-subject"
                  data-testid="ticket-subject-input"
                  type="text"
                  required
                  minLength={5}
                  maxLength={120}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Brief summary (5–120 characters)"
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>

              <div>
                <label
                  htmlFor="ticket-description"
                  className="block text-xs font-semibold text-cf-ink"
                >
                  Description
                </label>
                <textarea
                  id="ticket-description"
                  data-testid="ticket-description-input"
                  required
                  rows={4}
                  minLength={20}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Provide full details so our team can help quickly (20–2000 characters)"
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
                <p className="mt-1 text-right font-mono text-[11px] text-cf-muted tabular-nums">
                  {description.length}/2000
                </p>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-cf-ink">
                    Evidence Images <span className="font-normal text-cf-muted">(optional, 0–3)</span>
                  </span>
                  <button
                    type="button"
                    disabled={evidenceFiles.length >= MAX_FILES}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-50"
                  >
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Image</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    data-testid="ticket-evidence-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    className="hidden"
                    onChange={handleFilePick}
                  />
                </div>
                <p className="mt-1 text-[11px] text-cf-muted">
                  PNG, JPEG, or WebP up to 5 MB each. Metadata is stripped automatically.
                </p>

                {evidenceFiles.length > 0 ? (
                  <ul className="mt-2 grid grid-cols-3 gap-2">
                    {evidenceFiles.map((item, idx) => (
                      <li
                        key={item.previewUrl}
                        className="relative overflow-hidden rounded-md border border-cf-border bg-white p-1"
                      >
                        <img
                          src={item.previewUrl}
                          alt={`Selected evidence ${idx + 1}`}
                          className="h-20 w-full rounded object-cover"
                        />
                        <button
                          type="button"
                          aria-label={`Remove evidence image ${idx + 1}`}
                          onClick={() => removeEvidence(idx)}
                          className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/90 text-cf-danger shadow-sm hover:bg-[#FEE2E2]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {formError ? <ValidationErrorBanner message={formError} /> : null}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={resetModal}
                  className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink hover:bg-cf-cyan/50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="ticket-submit-btn"
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  Review &amp; Submit Ticket
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={confirmOpen}
        mode={isUuPdpSelected ? 'clinical' : 'routine'}
        title="Submit Support Ticket?"
        description={
          isUuPdpSelected
            ? 'This UU PDP Privacy & Data Rights ticket will be logged with a 3x24h (72-hour) SLA target and immediately notify compliance managers.'
            : `Create support ticket "${subject.trim()}" under ${formatTicketCategory(category)}?`
        }
        confirmLabel="Confirm Submit Ticket"
        loading={submitting}
        onConfirm={() => void handleConfirmCreate()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

export default function SupportTicketsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading support tickets" />
          <LoadingSkeleton heightClass="h-24" label="Loading ticket list" />
        </div>
      }
    >
      <SupportTicketsContent />
    </Suspense>
  );
}
