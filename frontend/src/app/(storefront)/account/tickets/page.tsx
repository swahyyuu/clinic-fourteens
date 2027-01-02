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
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  type TicketCategory,
} from '@clinic-fourteens/shared';
import { useToast } from '@/components/providers/ToastProvider';
import {
  CompactFilterPanel,
  type FilterChipItem,
} from '@/components/ui/CompactFilterPanel';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { PaginationBar } from '@/components/ui/PaginationBar';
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

interface TicketFilterState {
  categories: string[];
  statuses: string[];
}

function parseAllowedCsv(raw: string | null, allowed: readonly string[]): string[] {
  if (!raw) return [];
  const allowedSet = new Set(allowed);
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((v) => v.trim().toUpperCase())
        .filter((v) => allowedSet.has(v)),
    ),
  );
}

function SupportTicketsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const prefillRef = searchParams.get('ref') ?? '';

  const initialFilters = useMemo<TicketFilterState>(
    () => ({
      categories: parseAllowedCsv(searchParams.get('category'), TICKET_CATEGORIES),
      statuses: parseAllowedCsv(searchParams.get('status'), TICKET_STATUSES),
    }),
    [],
  );
  const initialPage = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);

  const [tickets, setTickets] = useState<TicketListItem[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<TicketFilterState>(initialFilters);
  const [draftFilters, setDraftFilters] = useState<TicketFilterState>(initialFilters);
  const [page, setPage] = useState(initialPage);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const pageSize = 12;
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
  const categorySelectRef = useRef<HTMLSelectElement | null>(null);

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

  // Escape-to-close + initial focus for Create Ticket Modal
  useEffect(() => {
    if (!createOpen) return;
    categorySelectRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !confirmOpen && !submitting) {
        event.preventDefault();
        resetModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createOpen, confirmOpen, submitting]);

  const loadTickets = useCallback(async (filters: TicketFilterState, nextPage: number) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      page: String(nextPage),
      pageSize: String(pageSize),
    });
    if (filters.statuses.length > 0) params.set('status', filters.statuses.join(','));
    if (filters.categories.length > 0) params.set('category', filters.categories.join(','));

    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams();
      if (filters.categories.length > 0) urlParams.set('category', filters.categories.join(','));
      if (filters.statuses.length > 0) urlParams.set('status', filters.statuses.join(','));
      if (nextPage > 1) urlParams.set('page', String(nextPage));
      const nextUrl = urlParams.toString()
        ? `/account/tickets?${urlParams.toString()}`
        : '/account/tickets';
      window.history.replaceState(null, '', nextUrl);
    }

    const res = await apiRequest<TicketListResponse>(`/api/tickets?${params.toString()}`);
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load support tickets.');
      return;
    }
    setTickets(res.data.items);
    setTotal(res.data.total ?? res.data.items.length);
    setTotalPages(res.data.totalPages ?? 1);
  }, []);

  useEffect(() => {
    void loadTickets(appliedFilters, page);
  }, [appliedFilters, page, loadTickets]);

  const toggleDraftCategory = (val: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      categories: prev.categories.includes(val)
        ? prev.categories.filter((c) => c !== val)
        : [...prev.categories, val],
    }));
  };

  const toggleDraftStatus = (val: string) => {
    setDraftFilters((prev) => ({
      ...prev,
      statuses: prev.statuses.includes(val)
        ? prev.statuses.filter((s) => s !== val)
        : [...prev.statuses, val],
    }));
  };

  const handleApplyFilters = () => {
    setAppliedFilters({ ...draftFilters });
    setPage(1);
    setFiltersOpen(false);
  };

  const handleClearFilters = () => {
    const empty: TicketFilterState = { categories: [], statuses: [] };
    setDraftFilters(empty);
    setAppliedFilters(empty);
    setPage(1);
    setFiltersOpen(false);
  };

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
      setFormError(
        'Linked reference ID may only contain letters, digits, hyphens, colons, dots, or underscores.',
      );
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
      const msg = res.message ?? 'Could not create support ticket.';
      setFormError(msg);
      toast.error('Ticket submission failed', msg);
      return;
    }
    toast.success('Support ticket created', 'Your request has been logged with our support team.');
    const createdId = res.data.id;
    resetModal();
    router.push(`/account/tickets/${createdId}`);
  };

  const isUuPdpSelected = category === 'PRIVACY_DATA_RIGHTS_UUPDP';
  const activeChips: FilterChipItem[] = [
    ...appliedFilters.categories.map((cat) => ({
      key: `cat-${cat}`,
      label: formatTicketCategory(cat),
      onRemove: () => {
        const next = {
          ...appliedFilters,
          categories: appliedFilters.categories.filter((c) => c !== cat),
        };
        setAppliedFilters(next);
        setDraftFilters(next);
        setPage(1);
      },
    })),
    ...appliedFilters.statuses.map((st) => ({
      key: `status-${st}`,
      label: formatTicketStatus(st),
      onRemove: () => {
        const next = {
          ...appliedFilters,
          statuses: appliedFilters.statuses.filter((s) => s !== st),
        };
        setAppliedFilters(next);
        setDraftFilters(next);
        setPage(1);
      },
    })),
  ];
  const activeCount = appliedFilters.categories.length + appliedFilters.statuses.length;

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

        <div className="mt-4">
          <CompactFilterPanel
            open={filtersOpen}
            onToggleOpen={() => {
              if (!filtersOpen) setDraftFilters(appliedFilters);
              setFiltersOpen((v) => !v);
            }}
            onClose={() => {
              setDraftFilters(appliedFilters);
              setFiltersOpen(false);
            }}
            onApply={handleApplyFilters}
            onClearAll={handleClearFilters}
            activeCount={activeCount}
            chips={activeChips}
            ariaLabel="Support ticket filters"
            groups={[
              {
                id: 'ticket-category',
                legend: 'Ticket Category',
                options: TICKET_CATEGORY_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
                selected: draftFilters.categories,
                onToggle: toggleDraftCategory,
              },
              {
                id: 'ticket-status',
                legend: 'Ticket Status',
                options: TICKET_STAGE_STEPS.map((s) => ({ value: s.key, label: s.label })),
                selected: draftFilters.statuses,
                onToggle: toggleDraftStatus,
              },
            ]}
          />
        </div>
      </section>

      {loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-24" label="Loading support tickets" />
          <LoadingSkeleton heightClass="h-24" label="Loading support tickets" />
        </div>
      ) : error ? (
        <ApiErrorBanner message={error} onRetry={() => void loadTickets(appliedFilters, page)} />
      ) : tickets.length === 0 ? (
        <EmptyState
          title="No support tickets found"
          description={
            activeCount > 0
              ? 'No support tickets match the selected category and status filters.'
              : 'Need help with an order, live chat, appointment, or UU PDP data rights request? Open a ticket anytime.'
          }
          action={
            activeCount > 0 ? (
              <button
                type="button"
                onClick={handleClearFilters}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Clear Filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Create Your First Ticket
              </button>
            )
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
                  className="block rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card no-underline transition-colors duration-micro hover:border-cf-navy hover:no-underline sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-cf-navy tabular-nums">
                          {t.ticketRef}
                        </span>
                        <span className="rounded-pill border border-cf-border bg-white px-2.5 py-0.5 text-[11px] font-semibold text-cf-muted">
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

      {!loading && !error && total > 0 ? (
        <PaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={total}
          pageSize={pageSize}
          onPageChange={setPage}
          itemLabel="tickets"
        />
      ) : null}

      {/* Enlarged New Support Ticket Modal (max-w-3xl, spacious fields, Escape close) */}
      {createOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-ticket-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
        >
          <div
            data-testid="create-ticket-modal"
            className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal sm:p-8"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="create-ticket-title" className="font-display text-xl font-bold text-cf-ink">
                  New Support Ticket
                </h2>
                <p className="mt-1 text-sm text-cf-muted">
                  Describe your issue clearly and attach up to 3 optional evidence images (.webp
                  conversion applied automatically).
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={resetModal}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleValidateAndOpenConfirm} className="mt-5 space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="ticket-category"
                    className="block text-xs font-semibold text-cf-ink"
                  >
                    Category
                  </label>
                  <select
                    ref={categorySelectRef}
                    id="ticket-category"
                    data-testid="ticket-category-select"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as TicketCategory)}
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  >
                    {TICKET_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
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
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm text-cf-ink placeholder:font-sans placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  />
                </div>
              </div>

              {isUuPdpSelected ? (
                <div
                  role="note"
                  data-testid="uupdp-sla-notice"
                  className="flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot/40 px-4 py-3 text-xs text-cf-umber"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    <strong>UU PDP Pasal 40–41 (3x24h SLA):</strong> Privacy and data rights
                    requests automatically receive a 72-hour response deadline and alert Clinic
                    Fourteens compliance managers immediately.
                  </span>
                </div>
              ) : null}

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
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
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
                  rows={7}
                  minLength={20}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Provide full details so our team can help quickly (20–2000 characters)"
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm leading-relaxed text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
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
                    className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-50"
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
                  <ul className="mt-2.5 grid grid-cols-3 gap-3">
                    {evidenceFiles.map((item, idx) => (
                      <li
                        key={item.previewUrl}
                        className="relative overflow-hidden rounded-md border border-cf-border bg-white p-1"
                      >
                        <img
                          src={item.previewUrl}
                          alt={`Selected evidence ${idx + 1}`}
                          className="h-24 w-full rounded object-cover"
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

              <div className="flex flex-wrap justify-end gap-2.5 border-t border-cf-border pt-4">
                <button
                  type="button"
                  onClick={resetModal}
                  className="rounded-pill border border-cf-border-strong bg-white px-5 py-2 text-xs font-semibold text-cf-ink hover:bg-cf-cyan/50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="ticket-submit-btn"
                  className="rounded-pill bg-cf-sky px-6 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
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
