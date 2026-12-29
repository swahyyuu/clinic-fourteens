'use client';

import { Lock, Plus, Search, TicketPercent, X } from 'lucide-react';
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
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole } from '../_components/AdminShell';
import {
  adminApi,
  type AdminCouponItem,
  type AdminCouponsResponse,
} from '../_components/admin-catalog-api';

export default function AdminCouponsPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const isManagerOrDev = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  const [data, setData] = useState<AdminCouponsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeFilter, setActiveFilter] = useState('ALL');
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Authoring modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminCouponItem | null>(null);
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<'PERCENTAGE' | 'FIXED_IDR'>('PERCENTAGE');
  const [discountValue, setDiscountValue] = useState('10');
  const [maxDiscountIdr, setMaxDiscountIdr] = useState('50000');
  const [minOtcSpendIdr, setMinOtcSpendIdr] = useState('50000');
  const [maxUses, setMaxUses] = useState('100');
  const [perUserLimit, setPerUserLimit] = useState('1');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [toggleTarget, setToggleTarget] = useState<AdminCouponItem | null>(null);
  const [mutating, setMutating] = useState(false);

  const loadCoupons = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (activeFilter === 'ACTIVE') params.set('isActive', 'true');
    if (activeFilter === 'PAUSED') params.set('isActive', 'false');
    if (expiringOnly) params.set('expiringSoon', 'true');
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    const qs = params.toString();
    const res = await adminApi<AdminCouponsResponse>(
      adminPrefix,
      `/coupons${qs ? `?${qs}` : ''}`,
    );
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load coupons.');
    setLoading(false);
  }, [adminPrefix, activeFilter, expiringOnly, searchQuery]);

  useEffect(() => {
    void loadCoupons();
  }, [loadCoupons]);

  const openCreate = () => {
    setEditing(null);
    setCode('');
    setDiscountType('PERCENTAGE');
    setDiscountValue('10');
    setMaxDiscountIdr('50000');
    setMinOtcSpendIdr('50000');
    setMaxUses('100');
    setPerUserLimit('1');
    setIsActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (coupon: AdminCouponItem) => {
    setEditing(coupon);
    setCode(coupon.code);
    setDiscountType(coupon.discountType);
    setDiscountValue(String(coupon.discountValue));
    setMaxDiscountIdr(coupon.maxDiscountIdr !== null ? String(coupon.maxDiscountIdr) : '');
    setMinOtcSpendIdr(String(coupon.minOtcSpendIdr));
    setMaxUses(String(coupon.maxUses));
    setPerUserLimit(String(coupon.perUserLimit));
    setIsActive(coupon.isActive);
    setFormError(null);
    setModalOpen(true);
  };

  const commitSave = async () => {
    setMutating(true);
    setFormError(null);
    const payload = {
      code: code.trim().toUpperCase(),
      scope: 'OTC_ONLY',
      discountType,
      discountValue: Number.parseInt(discountValue, 10),
      maxDiscountIdr: maxDiscountIdr.trim() ? Number.parseInt(maxDiscountIdr, 10) : null,
      minOtcSpendIdr: Number.parseInt(minOtcSpendIdr, 10) || 0,
      maxUses: Number.parseInt(maxUses, 10),
      perUserLimit: Number.parseInt(perUserLimit, 10) || 1,
      isActive,
    };
    const res = await adminApi<{ coupon: AdminCouponItem }>(
      adminPrefix,
      editing ? `/coupons/${editing.id}` : '/coupons',
      { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
    );
    setMutating(false);
    setConfirmSaveOpen(false);
    if (res.ok) {
      setModalOpen(false);
      await loadCoupons();
    } else {
      setFormError(res.message ?? 'Unable to save coupon.');
    }
  };

  const commitToggle = async () => {
    if (!toggleTarget) return;
    setMutating(true);
    const res = await adminApi<{ coupon: AdminCouponItem }>(
      adminPrefix,
      `/coupons/${toggleTarget.id}`,
      { method: 'PATCH', body: JSON.stringify({ isActive: !toggleTarget.isActive }) },
    );
    setMutating(false);
    setToggleTarget(null);
    if (res.ok) await loadCoupons();
    else setError(res.message ?? 'Unable to toggle coupon.');
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'active-promos',
      label: 'Active OTC Promos',
      value: String(data?.kpis.activeOtcPromos ?? 0),
      trend: 'Locked to OTC_ONLY',
      tooltip: 'Active promo codes applicable strictly to OTC medicines.',
      tone: 'success',
      onFilter: () => setActiveFilter('ACTIVE'),
    },
    {
      id: 'redemptions-30d',
      label: 'Total Redemptions (30d)',
      value: String(data?.kpis.totalRedemptions30d ?? 0),
      trend: 'Settled OTC orders',
      tooltip: 'Total OTC coupon uses recorded in the past 30 days.',
    },
    {
      id: 'quota-near-cap',
      label: 'Quota Near Cap',
      value: String(data?.kpis.quotaNearCap ?? 0),
      trend: '>=80% max uses consumed',
      tooltip: 'Active coupons that have consumed 80% or more of their global quota.',
      tone: (data?.kpis.quotaNearCap ?? 0) > 0 ? 'warning' : 'default',
    },
    {
      id: 'expiring-7d',
      label: 'Expiring <=7 Days',
      value: String(data?.kpis.expiring7d ?? 0),
      trend: 'Ending soon (WIB)',
      tooltip: 'Active OTC coupons expiring within the next 7 days.',
      tone: (data?.kpis.expiring7d ?? 0) > 0 ? 'warning' : 'default',
      onFilter: () => setExpiringOnly((prev) => !prev),
    },
  ];

  const activeFilters: ActiveFilterChip[] = [];
  if (activeFilter !== 'ALL') activeFilters.push({ key: 'active', label: 'State', value: activeFilter });
  if (expiringOnly) activeFilters.push({ key: 'expiring', label: 'Expiry', value: '<=7d' });
  if (searchQuery.trim()) activeFilters.push({ key: 'q', label: 'Search', value: searchQuery.trim() });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-cf-ink">
            Coupons (OTC Only)
          </h1>
          <p className="mt-1 text-sm text-cf-muted">
            Promo codes are strictly locked to OTC medicines — never Obat Keras, live chats, or appointments.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AdminTableFilterExportPanel
            moduleSlug="coupons"
            role={role}
            isPiiTable
            activeFilters={activeFilters}
            onRemoveFilter={(key) => {
              if (key === 'active') setActiveFilter('ALL');
              if (key === 'expiring') setExpiringOnly(false);
              if (key === 'q') setSearchQuery('');
            }}
            onClearAllFilters={() => {
              setActiveFilter('ALL');
              setExpiringOnly(false);
              setSearchQuery('');
            }}
          >
            <div className="space-y-3">
              <div>
                <label htmlFor="cpn-filter-active" className="block text-xs font-medium text-cf-ink">
                  Status
                </label>
                <select
                  id="cpn-filter-active"
                  value={activeFilter}
                  onChange={(e) => setActiveFilter(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
                >
                  <option value="ALL">All</option>
                  <option value="ACTIVE">Active</option>
                  <option value="PAUSED">Paused</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-cf-ink">
                <input
                  type="checkbox"
                  checked={expiringOnly}
                  onChange={(e) => setExpiringOnly(e.target.checked)}
                />
                Expiring within 7 days only
              </label>
            </div>
          </AdminTableFilterExportPanel>

          {isManagerOrDev ? (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create OTC Coupon</span>
            </button>
          ) : null}
        </div>
      </div>

      <AdminKpiStrip items={kpis} />

      <div className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search coupon code..."
              aria-label="Search coupon code"
              className="w-full rounded-pill border border-cf-border-strong bg-white py-1.5 pl-9 pr-3 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none"
            />
          </div>
          <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
            <Lock className="h-3 w-3" aria-hidden="true" />
            OTC Only
          </span>
        </div>

        {loading ? (
          <LoadingSkeleton heightClass="h-48" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void loadCoupons()} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<TicketPercent className="h-5 w-5" aria-hidden="true" />}
            title="No OTC coupons found"
            description="Create a promotional coupon locked strictly to OTC medicines."
            action={
              isManagerOrDev ? (
                <button
                  type="button"
                  onClick={openCreate}
                  className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
                >
                  Create OTC Coupon
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                  <th className="px-3 py-2.5">Code / Scope</th>
                  <th className="px-3 py-2.5">Discount</th>
                  <th className="px-3 py-2.5">Quota Usage</th>
                  <th className="px-3 py-2.5">Expiry (WIB)</th>
                  <th className="px-3 py-2.5">State</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cf-border">
                {data.items.map((c) => {
                  const pct = c.maxUses > 0 ? Math.min(100, Math.round((c.usedCount / c.maxUses) * 100)) : 0;
                  return (
                    <tr key={c.id} className="hover:bg-cf-cyan/25">
                      <td className="px-3 py-3">
                        <p className="font-mono font-bold text-cf-ink">{c.code}</p>
                        <span className="mt-0.5 inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                          OTC Only
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-cf-ink tabular-nums">
                        {c.discountType === 'PERCENTAGE'
                          ? `${c.discountValue}%`
                          : formatIdr(c.discountValue)}
                        {c.minOtcSpendIdr > 0 ? (
                          <span className="block text-[10px] text-cf-muted">
                            Min {formatIdr(c.minOtcSpendIdr)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-mono text-[11px] tabular-nums">
                          {c.usedCount} / {c.maxUses} ({pct}%)
                        </p>
                        <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-pill bg-cf-border">
                          <div
                            className="h-full bg-cf-navy"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-cf-muted tabular-nums">
                        {c.endsAtWib ?? 'Open-ended'}
                        {c.expiringSoon ? (
                          <span className="mt-0.5 inline-flex rounded-pill bg-cf-apricot px-2 py-0.5 text-[10px] font-semibold text-cf-umber">
                            Expiring &le;7d
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex rounded-pill px-2.5 py-0.5 text-[10px] font-semibold ${
                            c.isActive
                              ? 'bg-[#DCFCE7] text-[#14532D]'
                              : 'bg-[#E2E8F0] text-[#334155]'
                          }`}
                        >
                          {c.isActive ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setToggleTarget(c)}
                            className="rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan"
                          >
                            {c.isActive ? 'Pause' : 'Resume'}
                          </button>
                          {isManagerOrDev ? (
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              className="rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan"
                            >
                              Edit
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create/Edit Modal (Manager/Dev only) */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !mutating) setModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal">
            <div className="flex items-start justify-between gap-2 border-b border-cf-border pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-cf-ink">
                  {editing ? 'Edit OTC Coupon' : 'Create OTC Coupon'}
                </h2>
                <p className="mt-0.5 text-xs text-cf-muted">Scope is permanently locked to OTC_ONLY.</p>
              </div>
              <button type="button" aria-label="Close modal" onClick={() => setModalOpen(false)} className="rounded-md p-1 text-cf-muted hover:bg-cf-cyan">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {formError ? (
              <div className="mt-3">
                <ValidationErrorBanner message={formError} />
              </div>
            ) : null}

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="cpn-code" className="block text-xs font-semibold text-cf-ink">Coupon Code</label>
                <input id="cpn-code" type="text" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="OTCWELLNESS15" className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs uppercase text-cf-ink" />
              </div>
              <div>
                <label htmlFor="cpn-type" className="block text-xs font-semibold text-cf-ink">Discount Type</label>
                <select id="cpn-type" value={discountType} onChange={(e) => setDiscountType(e.target.value as 'PERCENTAGE' | 'FIXED_IDR')} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink">
                  <option value="PERCENTAGE">PERCENTAGE (1–90%)</option>
                  <option value="FIXED_IDR">FIXED_IDR (Rp)</option>
                </select>
              </div>
              <div>
                <label htmlFor="cpn-val" className="block text-xs font-semibold text-cf-ink">Discount Value</label>
                <input id="cpn-val" type="number" min={1} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink tabular-nums" />
              </div>
              <div>
                <label htmlFor="cpn-max-disc" className="block text-xs font-semibold text-cf-ink">Max Discount Cap (Rp)</label>
                <input id="cpn-max-disc" type="number" min={0} value={maxDiscountIdr} onChange={(e) => setMaxDiscountIdr(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink tabular-nums" />
              </div>
              <div>
                <label htmlFor="cpn-min-spend" className="block text-xs font-semibold text-cf-ink">Min OTC Spend (Rp)</label>
                <input id="cpn-min-spend" type="number" min={0} value={minOtcSpendIdr} onChange={(e) => setMinOtcSpendIdr(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink tabular-nums" />
              </div>
              <div>
                <label htmlFor="cpn-max-uses" className="block text-xs font-semibold text-cf-ink">Global Max Uses</label>
                <input id="cpn-max-uses" type="number" min={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink tabular-nums" />
              </div>
              <div>
                <label htmlFor="cpn-per-user" className="block text-xs font-semibold text-cf-ink">Per User Limit</label>
                <input id="cpn-per-user" type="number" min={1} value={perUserLimit} onChange={(e) => setPerUserLimit(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink tabular-nums" />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-cf-ink sm:col-span-2">
                <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                Active immediately
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy">Cancel</button>
              <button type="button" onClick={() => setConfirmSaveOpen(true)} className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]">
                {editing ? 'Save Coupon' : 'Create Coupon'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={confirmSaveOpen}
        title={editing ? 'Confirm Coupon Update' : 'Confirm New OTC Coupon'}
        description={`Save ${code.toUpperCase()} locked strictly to OTC_ONLY and log to Coupons Audit.`}
        mode="routine"
        requireTypedPhrase={editing ? 'UPDATE' : 'CREATE'}
        confirmLabel={editing ? 'Update Coupon' : 'Create Coupon'}
        loading={mutating}
        onConfirm={() => void commitSave()}
        onCancel={() => setConfirmSaveOpen(false)}
      />

      <CrudConfirmModal
        open={Boolean(toggleTarget)}
        title={toggleTarget?.isActive ? 'Pause Coupon' : 'Resume Coupon'}
        description={
          toggleTarget
            ? `${toggleTarget.isActive ? 'Pause' : 'Resume'} OTC coupon ${toggleTarget.code} and record in Coupons Audit.`
            : ''
        }
        mode="routine"
        requireTypedPhrase="TOGGLE"
        confirmLabel={toggleTarget?.isActive ? 'Pause Coupon' : 'Resume Coupon'}
        loading={mutating}
        onConfirm={() => void commitToggle()}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}
