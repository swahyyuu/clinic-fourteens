'use client';

import { Lock, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  AdminTableFilterExportPanel,
  type ActiveFilterChip,
} from '@/components/ui/AdminTableFilterExportPanel';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole, useRefreshAdminBell } from '../_components/AdminShell';
import {
  adminApi,
  type AdminTicketDetail,
  type AdminTicketsResponse,
} from '../_components/admin-ops-api';

function formatRemainingSla(slaDueAt: string | null, nowMs: number | null): string {
  if (!slaDueAt) return '—';
  if (nowMs === null) return '72h SLA active';
  const diffMs = Date.parse(slaDueAt) - nowMs;
  if (diffMs <= 0) return 'SLA Breached';
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${hours}h ${mins}m left`;
}

export default function AdminTicketsPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const refreshBell = useRefreshAdminBell();

  const [mountedNowMs, setMountedNowMs] = useState<number | null>(null);
  useEffect(() => {
    setMountedNowMs(Date.now());
    const id = window.setInterval(() => setMountedNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const [data, setData] = useState<AdminTicketsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');

  const [selected, setSelected] = useState<AdminTicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [nextStatus, setNextStatus] = useState('IN_REVIEW');
  const [nextPriority, setNextPriority] = useState<'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'>('NORMAL');
  const [replyBody, setReplyBody] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [mutating, setMutating] = useState(false);

  const load = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (categoryFilter !== 'ALL') params.set('category', categoryFilter);
    if (priorityFilter !== 'ALL') params.set('priority', priorityFilter);
    const qs = params.toString();
    const res = await adminApi<AdminTicketsResponse>(adminPrefix, `/tickets${qs ? `?${qs}` : ''}`);
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load support tickets.');
    setLoading(false);
  }, [adminPrefix, statusFilter, categoryFilter, priorityFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    setActionError(null);
    const res = await adminApi<{ ticket: AdminTicketDetail }>(adminPrefix, `/tickets/${id}`);
    if (res.ok && res.data) {
      setSelected(res.data.ticket);
      setNextStatus(res.data.ticket.status);
      setNextPriority(res.data.ticket.priority);
    } else {
      setActionError(res.message ?? 'Unable to load ticket thread.');
    }
    setDetailLoading(false);
  };

  const commitTicketMeta = async () => {
    if (!selected) return;
    setMutating(true);
    setActionError(null);
    const res = await adminApi<{ ticket: { status: string } }>(adminPrefix, `/tickets/${selected.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus, priority: nextPriority }),
    });
    setMutating(false);
    setConfirmOpen(false);
    if (res.ok) {
      await Promise.all([load(), openDetail(selected.id), refreshBell()]);
    } else {
      setActionError(res.message ?? 'Ticket update failed.');
    }
  };

  const submitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !replyBody.trim()) {
      setActionError('Enter a reply message before sending.');
      return;
    }
    setMutating(true);
    setActionError(null);
    const res = await adminApi<{ reply: { id: string } }>(
      adminPrefix,
      `/tickets/${selected.id}/replies`,
      {
        method: 'POST',
        body: JSON.stringify({
          body: replyBody.trim(),
          isInternal,
          setAwaitingCustomer: !isInternal,
        }),
      },
    );
    setMutating(false);
    if (res.ok) {
      setReplyBody('');
      await Promise.all([load(), openDetail(selected.id), refreshBell()]);
    } else {
      setActionError(res.message ?? 'Failed to post ticket reply.');
    }
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'tkt-open',
      label: 'Open Tickets',
      value: String(data?.kpis.openTickets ?? 0),
      trend: 'Pending staff resolution',
      tooltip: 'Tickets in OPEN, IN_REVIEW, or AWAITING_CUSTOMER status.',
    },
    {
      id: 'tkt-uupdp',
      label: 'UU PDP Rights (<=72h SLA)',
      value: String(data?.kpis.uupdpSlaActive ?? 0),
      trend: '3 × 24h legal response clock',
      tooltip: 'Open PRIVACY_DATA_RIGHTS_UUPDP tickets governed by Indonesia UU PDP 72-hour SLA.',
      tone: (data?.kpis.uupdpSlaActive ?? 0) > 0 ? 'danger' : 'default',
    },
    {
      id: 'tkt-urgent',
      label: 'Urgent / High Priority',
      value: String(data?.kpis.urgentHighPriority ?? 0),
      trend: 'Escalated active queue',
      tooltip: 'Open tickets flagged HIGH or URGENT priority.',
      tone: (data?.kpis.urgentHighPriority ?? 0) > 0 ? 'warning' : 'default',
    },
    {
      id: 'tkt-resolved',
      label: 'Resolved 7d',
      value: String(data?.kpis.resolved7d ?? 0),
      trend: 'Closed in last 7 days',
      tooltip: 'Support tickets transitioned to RESOLVED or CLOSED during the past 7 days.',
      tone: 'success',
    },
  ];

  const activeFilters: ActiveFilterChip[] = [];
  if (statusFilter !== 'ALL') activeFilters.push({ key: 'status', label: 'Status', value: statusFilter });
  if (categoryFilter !== 'ALL') activeFilters.push({ key: 'category', label: 'Category', value: categoryFilter });
  if (priorityFilter !== 'ALL') activeFilters.push({ key: 'priority', label: 'Priority', value: priorityFilter });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-cf-ink">Support Tickets Operations</h1>
        <p className="text-xs text-cf-muted">
          Track customer requests and internal staff notes. UU PDP privacy tickets carry a live 72h
          response SLA.
        </p>
      </div>

      <AdminKpiStrip items={kpis} />

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-cf-ink">Tickets Queue</h2>
          <AdminTableFilterExportPanel
            moduleSlug="support-tickets-ops"
            role={role}
            isPiiTable={true}
            activeFilters={activeFilters}
            onRemoveFilter={(key) => {
              if (key === 'status') setStatusFilter('ALL');
              if (key === 'category') setCategoryFilter('ALL');
              if (key === 'priority') setPriorityFilter('ALL');
            }}
            onClearAllFilters={() => {
              setStatusFilter('ALL');
              setCategoryFilter('ALL');
              setPriorityFilter('ALL');
            }}
          >
            <div>
              <label htmlFor="tkt-status-filter" className="block text-[11px] font-semibold text-cf-muted">
                Status
              </label>
              <select
                id="tkt-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="OPEN">OPEN</option>
                <option value="IN_REVIEW">IN_REVIEW</option>
                <option value="AWAITING_CUSTOMER">AWAITING_CUSTOMER</option>
                <option value="RESOLVED">RESOLVED</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </div>
            <div>
              <label htmlFor="tkt-cat-filter" className="block text-[11px] font-semibold text-cf-muted">
                Category
              </label>
              <select
                id="tkt-cat-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Categories</option>
                <option value="PRIVACY_DATA_RIGHTS_UUPDP">UU PDP Privacy Rights</option>
                <option value="ORDER_DELIVERY">Order &amp; Delivery</option>
                <option value="PAID_CHAT_APPOINTMENT_ISSUE">Chat / Appointment</option>
                <option value="OBAT_KERAS_KYC">Obat Keras / KYC</option>
                <option value="ACCOUNT_SECURITY">Account Security</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="tkt-prio-filter" className="block text-[11px] font-semibold text-cf-muted">
                Priority
              </label>
              <select
                id="tkt-prio-filter"
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Priorities</option>
                <option value="URGENT">URGENT</option>
                <option value="HIGH">HIGH</option>
                <option value="NORMAL">NORMAL</option>
                <option value="LOW">LOW</option>
              </select>
            </div>
          </AdminTableFilterExportPanel>
        </div>

        {loading ? (
          <LoadingSkeleton heightClass="h-48" label="Loading support tickets" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void load()} />
        ) : (data?.items ?? []).length === 0 ? (
          <EmptyState
            title="No support tickets found"
            description="Customer support tickets will appear here for staff follow-up."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="Support tickets operations table" className="overflow-x-auto">
            <table className="w-full min-w-[740px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Ref</th>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Priority</th>
                  <th className="py-2 pr-3">SLA (UU PDP)</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.items ?? []).map((t) => (
                  <tr
                    key={t.id}
                    className={`border-b border-cf-border last:border-b-0 ${
                      t.isUupdpPrivacy && !['RESOLVED', 'CLOSED'].includes(t.status)
                        ? 'bg-[#FEE2E2]/40'
                        : ''
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-mono font-semibold text-cf-navy tabular-nums">
                      {t.ticketRef}
                    </td>
                    <td className="py-2.5 pr-3 text-cf-ink">{t.subject}</td>
                    <td className="py-2.5 pr-3">
                      {t.isUupdpPrivacy ? (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-[#FEE2E2] px-2 py-0.5 text-[11px] font-semibold text-[#7F1D1D]">
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                          <span>UU PDP Rights</span>
                        </span>
                      ) : (
                        <span className="text-cf-muted">{t.category.replace(/_/g, ' ')}</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-cf-ink">{t.priority}</td>
                    <td className="py-2.5 pr-3 font-mono text-cf-muted tabular-nums">
                      {formatRemainingSla(t.slaDueAt, mountedNowMs)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="inline-block rounded-pill bg-cf-sky px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                        {t.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(t.id)}
                        className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 font-semibold text-cf-navy hover:bg-cf-cyan/60"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {detailLoading ? (
        <LoadingSkeleton heightClass="h-44" label="Loading ticket detail" />
      ) : selected ? (
        <section
          aria-label={`Ticket detail ${selected.ticketRef}`}
          className="rounded-lg border border-cf-border-strong bg-cf-surface p-5 shadow-modal"
        >
          <div className="flex items-start justify-between gap-3 border-b border-cf-border pb-3">
            <div>
              <h2 className="font-display text-lg font-bold text-cf-ink">
                {selected.ticketRef} — {selected.subject}
              </h2>
              <p className="text-xs text-cf-muted">
                {selected.customerLabel} · {selected.category.replace(/_/g, ' ')}
                {selected.slaDueAt ? ` · ${formatRemainingSla(selected.slaDueAt, mountedNowMs)}` : ''}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close ticket detail"
              onClick={() => setSelected(null)}
              className="rounded-md p-1.5 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {actionError ? <ValidationErrorBanner className="mt-4" message={actionError} /> : null}

          <div className="mt-4 grid grid-cols-1 gap-3 rounded-md border border-cf-border bg-white p-3.5 sm:grid-cols-3">
            <div>
              <label htmlFor="tkt-update-status" className="block text-xs font-semibold text-cf-ink">
                Status
              </label>
              <select
                id="tkt-update-status"
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="OPEN">OPEN</option>
                <option value="IN_REVIEW">IN_REVIEW</option>
                <option value="AWAITING_CUSTOMER">AWAITING_CUSTOMER</option>
                <option value="RESOLVED">RESOLVED</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </div>
            <div>
              <label htmlFor="tkt-update-prio" className="block text-xs font-semibold text-cf-ink">
                Priority
              </label>
              <select
                id="tkt-update-prio"
                value={nextPriority}
                onChange={(e) =>
                  setNextPriority(e.target.value as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT')
                }
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="LOW">LOW</option>
                <option value="NORMAL">NORMAL</option>
                <option value="HIGH">HIGH</option>
                <option value="URGENT">URGENT</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Update Status / Priority
              </button>
            </div>
          </div>

          <ul className="mt-4 space-y-2.5">
            {selected.messages.map((m) => (
              <li
                key={m.id}
                className={`rounded-md border px-3.5 py-2.5 text-xs ${
                  m.isInternal
                    ? 'border-[#F5C690] bg-cf-apricot/60 text-cf-umber'
                    : 'border-cf-border bg-white text-cf-ink'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    {m.isInternal ? <Lock className="h-3 w-3" aria-hidden="true" /> : null}
                    <span>{m.senderName}</span>
                    {m.isInternal ? (
                      <span className="rounded-pill bg-cf-umber/15 px-2 py-0.5 text-[10px]">
                        Internal Note
                      </span>
                    ) : null}
                  </span>
                  <span className="font-mono text-[11px] opacity-75 tabular-nums">
                    {m.createdAtWib}
                  </span>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap leading-relaxed">{m.body}</p>
              </li>
            ))}
          </ul>

          <form onSubmit={(e) => void submitReply(e)} className="mt-4 space-y-3 border-t border-cf-border pt-4">
            <label htmlFor="staff-reply-body" className="block text-xs font-semibold text-cf-ink">
              {isInternal ? 'Internal Staff Note (hidden from customer)' : 'Public Staff Reply'}
            </label>
            <textarea
              id="staff-reply-body"
              rows={3}
              maxLength={2000}
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
              placeholder={
                isInternal
                  ? 'Add an internal operational note...'
                  : 'Write a clear reply to the customer...'
              }
              className="w-full rounded-md border border-cf-border-strong bg-white p-3 text-xs text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-cf-ink">
                <input
                  type="checkbox"
                  checked={isInternal}
                  onChange={(e) => setIsInternal(e.target.checked)}
                  className="h-4 w-4 rounded border-cf-border-strong text-cf-navy"
                />
                <span>Mark as Internal Staff Note (hidden from customer)</span>
              </label>
              <button
                type="submit"
                disabled={mutating || !replyBody.trim()}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
              >
                {isInternal ? 'Save Internal Note' : 'Send Public Reply'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <CrudConfirmModal
        open={confirmOpen}
        title="Confirm Ticket Update"
        description={`Update ${selected?.ticketRef ?? ''} to status ${nextStatus} and priority ${nextPriority}.`}
        mode="routine"
        cautionNotice="Recorded immutably in Support Tickets Audit."
        requireTypedPhrase="CONFIRM"
        confirmLabel="Save Ticket Update"
        loading={mutating}
        onConfirm={commitTicketMeta}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
