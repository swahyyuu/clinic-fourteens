'use client';

import {
  DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA,
  weeklyMaxQtyPerAccountSchema,
} from '@clinic-fourteens/shared';
import { AlertTriangle, Boxes, Package, Plus, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  AdminTableFilterExportPanel,
  type ActiveFilterChip,
} from '@/components/ui/AdminTableFilterExportPanel';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { SearchAutocomplete } from '@/components/ui/SearchAutocomplete';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole, useRefreshAdminBell } from '../_components/AdminShell';
import {
  adminApi,
  type AdminMasterDataResponse,
  type AdminProductDetail,
  type AdminProductsResponse,
  type MasterDataRecord,
} from '../_components/admin-catalog-api';
import { AdminBatchesModal } from './_components/AdminBatchesModal';

interface MasterDataLookups {
  categories: MasterDataRecord[];
  classifications: MasterDataRecord[];
  dosageForms: MasterDataRecord[];
  manufacturers: MasterDataRecord[];
  specializations: MasterDataRecord[];
}

export default function AdminProductsPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const refreshBell = useRefreshAdminBell();
  const isManagerOrDev = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  const [data, setData] = useState<AdminProductsResponse | null>(null);
  const [lookups, setLookups] = useState<MasterDataLookups>({
    categories: [],
    classifications: [],
    dosageForms: [],
    manufacturers: [],
    specializations: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [classFilter, setClassFilter] = useState('ALL');
  const [expiringSoonOnly, setExpiringSoonOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Batches modal state
  const [batchesProduct, setBatchesProduct] = useState<AdminProductDetail | null>(null);
  const [batchesOpen, setBatchesOpen] = useState(false);

  // Authoring drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<AdminProductDetail | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [priceIdr, setPriceIdr] = useState('25000');
  const [categoryId, setCategoryId] = useState('');
  const [classificationId, setClassificationId] = useState('');
  const [dosageFormId, setDosageFormId] = useState('');
  const [manufacturerId, setManufacturerId] = useState('');
  const [recommendedSpecId, setRecommendedSpecId] = useState('');
  const [responsibleSpecialtyIds, setResponsibleSpecialtyIds] = useState<string[]>([]);
  const [bpomNie, setBpomNie] = useState('');
  const [bpomIssueDate, setBpomIssueDate] = useState('2026-01-01');
  const [bpomValidUntil, setBpomValidUntil] = useState('2030-01-01');
  const [cpobCertRef, setCpobCertRef] = useState('');
  const [activeIngredients, setActiveIngredients] = useState('');
  const [indications, setIndications] = useState('');
  const [targetSymptoms, setTargetSymptoms] = useState('');
  const [dosageAdministration, setDosageAdministration] = useState('');
  const [contraindications, setContraindications] = useState('');
  const [sideEffects, setSideEffects] = useState('');
  const [storageConditions, setStorageConditions] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'PUBLISHED' | 'ARCHIVED'>('PUBLISHED');
  const [weeklyMaxQtyPerAccount, setWeeklyMaxQtyPerAccount] = useState(
    String(DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA),
  );
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [mutating, setMutating] = useState(false);

  const loadProducts = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (classFilter !== 'ALL') params.set('drugClassification', classFilter);
    if (expiringSoonOnly) params.set('expiringSoon', 'true');
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    const qs = params.toString();
    const res = await adminApi<AdminProductsResponse>(
      adminPrefix,
      `/products${qs ? `?${qs}` : ''}`,
    );
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load products.');
    setLoading(false);
  }, [adminPrefix, statusFilter, classFilter, expiringSoonOnly, searchQuery]);

  const loadLookups = useCallback(async () => {
    if (!adminPrefix) return;
    const [cat, cls, df, mfg, sp] = await Promise.all([
      adminApi<AdminMasterDataResponse>(adminPrefix, '/master-data/categories'),
      adminApi<AdminMasterDataResponse>(adminPrefix, '/master-data/drug-classifications'),
      adminApi<AdminMasterDataResponse>(adminPrefix, '/master-data/dosage-forms'),
      adminApi<AdminMasterDataResponse>(adminPrefix, '/master-data/manufacturers'),
      adminApi<AdminMasterDataResponse>(adminPrefix, '/master-data/specializations'),
    ]);
    setLookups({
      categories: cat.data?.records ?? [],
      classifications: cls.data?.records ?? [],
      dosageForms: df.data?.records ?? [],
      manufacturers: mfg.data?.records ?? [],
      specializations: sp.data?.records ?? [],
    });
  }, [adminPrefix]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    void loadLookups();
  }, [loadLookups]);

  const openBatches = async (productId: string) => {
    const res = await adminApi<{ product: AdminProductDetail }>(
      adminPrefix,
      `/products/${productId}`,
    );
    if (res.ok && res.data) {
      setBatchesProduct(res.data.product);
      setBatchesOpen(true);
    } else {
      setError(res.message ?? 'Unable to load product batches.');
    }
  };

  const refreshOpenBatches = async () => {
    await loadProducts();
    void refreshBell();
    if (batchesProduct) {
      const res = await adminApi<{ product: AdminProductDetail }>(
        adminPrefix,
        `/products/${batchesProduct.id}`,
      );
      if (res.ok && res.data) setBatchesProduct(res.data.product);
    }
  };

  const openCreate = () => {
    setEditingProduct(null);
    setName('');
    setSlug('');
    setPriceIdr('25000');
    setCategoryId(lookups.categories[0]?.id ?? '');
    setClassificationId(lookups.classifications.find((c) => c.code === 'OBAT_BEBAS')?.id ?? lookups.classifications[0]?.id ?? '');
    setDosageFormId(lookups.dosageForms[0]?.id ?? '');
    setManufacturerId(lookups.manufacturers[0]?.id ?? '');
    setRecommendedSpecId('');
    setResponsibleSpecialtyIds([]);
    setBpomNie('');
    setBpomIssueDate('2026-01-01');
    setBpomValidUntil('2030-01-01');
    setCpobCertRef('CPOB-ID-2026-0001');
    setActiveIngredients('');
    setIndications('');
    setTargetSymptoms('');
    setDosageAdministration('');
    setContraindications('');
    setSideEffects('');
    setStorageConditions('Store below 30C in a dry place.');
    setStatus('PUBLISHED');
    setWeeklyMaxQtyPerAccount(String(DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA));
    setPhotoFiles([]);
    setFormError(null);
    setDrawerOpen(true);
  };

  const openEdit = async (productId: string) => {
    const res = await adminApi<{ product: AdminProductDetail }>(
      adminPrefix,
      `/products/${productId}`,
    );
    if (res.ok && res.data) {
      const p = res.data.product;
      setEditingProduct(p);
      setName(p.name);
      setSlug(p.slug);
      setPriceIdr(String(p.priceIdr));
      setCategoryId(p.categoryId);
      setClassificationId(p.classificationId);
      setDosageFormId(p.dosageFormId);
      setManufacturerId(p.manufacturerId);
      setRecommendedSpecId(p.recommendedSpecId ?? '');
      setResponsibleSpecialtyIds(
        p.responsibleSpecialtyIds ?? (p.recommendedSpecId ? [p.recommendedSpecId] : []),
      );
      setBpomNie(p.bpomNie);
      setBpomIssueDate(p.bpomIssueDate);
      setBpomValidUntil(p.bpomValidUntil);
      setCpobCertRef(p.cpobCertRef);
      setActiveIngredients(p.activeIngredients);
      setIndications(p.indications);
      setTargetSymptoms(p.targetSymptoms);
      setDosageAdministration(p.dosageAdministration);
      setContraindications(p.contraindications);
      setSideEffects(p.sideEffects);
      setStorageConditions(p.storageConditions);
      setStatus(p.status);
      setWeeklyMaxQtyPerAccount(
        p.weeklyMaxQtyPerAccount !== null && p.weeklyMaxQtyPerAccount !== undefined
          ? String(p.weeklyMaxQtyPerAccount)
          : String(DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA),
      );
      setPhotoFiles([]);
      setFormError(null);
      setDrawerOpen(true);
    }
  };

  const selectedClassificationCode =
    lookups.classifications.find((c) => c.id === classificationId)?.code ?? '';
  const isObatTerbatasSelected = selectedClassificationCode === 'OBAT_BEBAS_TERBATAS';

  const requestSave = () => {
    setFormError(null);
    const nieRe = /^[DG][BTK][LI][0-9]{2}[0-9]{3}[0-9]{3}[0-9]{2}[A-Z][1-9]$/;
    if (!nieRe.test(bpomNie.trim().toUpperCase())) {
      setFormError('BPOM NIE must match the 15-character pattern (e.g., DBL2514000110A1).');
      return;
    }
    if (isObatTerbatasSelected) {
      const quotaParsed = weeklyMaxQtyPerAccountSchema.safeParse(weeklyMaxQtyPerAccount);
      if (!quotaParsed.success) {
        setFormError(
          quotaParsed.error.issues[0]?.message ??
            'Weekly buying quota must be a positive whole number (>= 1).',
        );
        return;
      }
    }
    if (photoFiles.length > 5) {
      setFormError('Maximum 5 product photos allowed.');
      return;
    }
    setConfirmOpen(true);
  };

  const commitSave = async () => {
    setMutating(true);
    setFormError(null);
    const fd = new FormData();
    fd.set('name', name.trim());
    if (slug.trim()) fd.set('slug', slug.trim());
    fd.set('priceIdr', priceIdr);
    fd.set('categoryId', categoryId);
    fd.set('classificationId', classificationId);
    fd.set('dosageFormId', dosageFormId);
    fd.set('manufacturerId', manufacturerId);
    if (recommendedSpecId) fd.set('recommendedSpecId', recommendedSpecId);
    fd.set('responsibleSpecialtyIds', JSON.stringify(responsibleSpecialtyIds));
    fd.set('bpomNie', bpomNie.trim().toUpperCase());
    fd.set('bpomIssueDate', bpomIssueDate);
    fd.set('bpomValidUntil', bpomValidUntil);
    fd.set('cpobCertRef', cpobCertRef.trim());
    fd.set('activeIngredients', activeIngredients.trim());
    fd.set('indications', indications.trim());
    fd.set('targetSymptoms', targetSymptoms.trim());
    fd.set('dosageAdministration', dosageAdministration.trim());
    fd.set('contraindications', contraindications.trim());
    fd.set('sideEffects', sideEffects.trim());
    fd.set('storageConditions', storageConditions.trim());
    fd.set('status', status);
    if (isObatTerbatasSelected) {
      fd.set('weeklyMaxQtyPerAccount', weeklyMaxQtyPerAccount.trim());
    }
    for (const file of photoFiles) fd.append('photos', file);

    const res = await adminApi<{ product: { id: string } }>(
      adminPrefix,
      editingProduct ? `/products/${editingProduct.id}` : '/products',
      { method: editingProduct ? 'PATCH' : 'POST', body: fd },
    );
    setMutating(false);
    setConfirmOpen(false);
    if (res.ok) {
      setDrawerOpen(false);
      await loadProducts();
      void refreshBell();
    } else {
      setFormError(res.message ?? 'Failed to save product.');
    }
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'published-skus',
      label: 'Published SKUs',
      value: String(data?.kpis.publishedSkus ?? 0),
      trend: 'BPOM & CPOB validated',
      tooltip: 'Active medicines visible in the online pharmacy storefront.',
      tone: 'success',
      onFilter: () => {
        setStatusFilter('PUBLISHED');
        setExpiringSoonOnly(false);
      },
    },
    {
      id: 'low-stock-batches',
      label: 'Low Stock Batches',
      value: String(data?.kpis.lowStockBatches ?? 0),
      trend: 'Unexpired <= 30 units',
      tooltip: 'Active unexpired batches with 30 or fewer unreserved units left.',
      tone: (data?.kpis.lowStockBatches ?? 0) > 0 ? 'warning' : 'default',
    },
    {
      id: 'expiring-90d',
      label: 'Expiring <=90 Days',
      value: String(data?.kpis.expiring90d ?? 0),
      trend: (data?.kpis.expiring90d ?? 0) > 0 ? 'EXPIRING_SOON priority FEFO' : 'No batches <=90d',
      tooltip: 'Stocked batches expiring within 90 calendar days (excluded automatically once expired).',
      tone: (data?.kpis.expiring90d ?? 0) > 0 ? 'warning' : 'default',
      onFilter: () => setExpiringSoonOnly((prev) => !prev),
    },
    {
      id: 'obat-keras-skus',
      label: 'Obat Keras SKUs',
      value: String(data?.kpis.obatKerasSkus ?? 0),
      trend: 'Prescription + KYC gated',
      tooltip: 'Medicines requiring a doctor-signed E-Prescription and fresh KTP verification.',
      onFilter: () => setClassFilter('OBAT_KERAS'),
    },
  ];

  const activeFilters: ActiveFilterChip[] = [];
  if (statusFilter !== 'ALL') activeFilters.push({ key: 'status', label: 'Status', value: statusFilter });
  if (classFilter !== 'ALL') activeFilters.push({ key: 'class', label: 'Class', value: classFilter });
  if (expiringSoonOnly) activeFilters.push({ key: 'expiring', label: 'Expiry', value: '<=90d' });
  if (searchQuery.trim()) activeFilters.push({ key: 'q', label: 'Search', value: searchQuery.trim() });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-cf-ink">
            Products &amp; Inventory
          </h1>
          <p className="mt-1 text-sm text-cf-muted">
            BPOM/CPOB validated pharmacy catalog, FEFO batches, and 90-day expiry alerts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AdminTableFilterExportPanel
            moduleSlug="products"
            role={role}
            isPiiTable
            activeFilters={activeFilters}
            onRemoveFilter={(key) => {
              if (key === 'status') setStatusFilter('ALL');
              if (key === 'class') setClassFilter('ALL');
              if (key === 'expiring') setExpiringSoonOnly(false);
              if (key === 'q') setSearchQuery('');
            }}
            onClearAllFilters={() => {
              setStatusFilter('ALL');
              setClassFilter('ALL');
              setExpiringSoonOnly(false);
              setSearchQuery('');
            }}
          >
            <div className="space-y-3">
              <div>
                <label htmlFor="prod-filter-status" className="block text-xs font-medium text-cf-ink">
                  Status
                </label>
                <select
                  id="prod-filter-status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
                >
                  <option value="ALL">All statuses</option>
                  <option value="PUBLISHED">PUBLISHED</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
              </div>
              <div>
                <label htmlFor="prod-filter-class" className="block text-xs font-medium text-cf-ink">
                  Golongan Obat
                </label>
                <select
                  id="prod-filter-class"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
                >
                  <option value="ALL">All classifications</option>
                  <option value="OBAT_BEBAS">Obat Bebas</option>
                  <option value="OBAT_BEBAS_TERBATAS">Obat Bebas Terbatas</option>
                  <option value="OBAT_KERAS">Obat Keras</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-cf-ink">
                <input
                  type="checkbox"
                  checked={expiringSoonOnly}
                  onChange={(e) => setExpiringSoonOnly(e.target.checked)}
                />
                Expiring within 90 days only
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
              <span>Add Product</span>
            </button>
          ) : null}
        </div>
      </div>

      <AdminKpiStrip items={kpis} />

      <div className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <SearchAutocomplete
            value={searchQuery}
            onChange={setSearchQuery}
            endpoint="/api/ops/search/suggest?scope=products"
            placeholder="Search name, BPOM NIE, manufacturer..."
            ariaLabel="Search pharmacy products"
            containerClassName="w-full max-w-xs"
            onSelectSuggestion={(item) => setSearchQuery(item.value)}
          />
          <span className="font-mono text-xs text-cf-muted tabular-nums">
            {data?.pagination.total ?? 0} SKUs
          </span>
        </div>

        {loading ? (
          <LoadingSkeleton heightClass="h-56" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void loadProducts()} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<Package className="h-5 w-5" aria-hidden="true" />}
            title="No products found"
            description="Adjust filters or add a new BPOM/CPOB validated product."
            action={
              isManagerOrDev ? (
                <button
                  type="button"
                  onClick={openCreate}
                  className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
                >
                  Add Product
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                  <th className="px-3 py-2.5">Medicine / BPOM NIE</th>
                  <th className="px-3 py-2.5">Class</th>
                  <th className="px-3 py-2.5">Manufacturer</th>
                  <th className="px-3 py-2.5">Price</th>
                  <th className="px-3 py-2.5">FEFO Stock</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cf-border">
                {data.items.map((p) => (
                  <tr key={p.id} className="hover:bg-cf-cyan/25">
                    <td className="px-3 py-3">
                      <p className="font-medium text-cf-ink">{p.name}</p>
                      <p className="font-mono text-[11px] text-cf-muted tabular-nums">
                        {p.bpomNie} · {p.cpobCertRef}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <GolonganObatBadge
                        classification={
                          p.classification.code as
                            | 'OBAT_BEBAS'
                            | 'OBAT_BEBAS_TERBATAS'
                            | 'OBAT_KERAS'
                        }
                      />
                      {p.classification.code === 'OBAT_BEBAS_TERBATAS' &&
                      p.weeklyMaxQtyPerAccount ? (
                        <p className="mt-1 font-mono text-[10px] font-medium text-[#1E40AF] tabular-nums">
                          Cap: {p.weeklyMaxQtyPerAccount}/7d
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 text-cf-muted">{p.manufacturer.companyName}</td>
                    <td className="px-3 py-3 font-mono font-medium text-cf-ink tabular-nums">
                      {formatIdr(p.priceIdr)}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-cf-ink tabular-nums">
                          {p.availableFefoStock}
                        </span>
                        {p.expiringBatchCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2 py-0.5 font-mono text-[10px] font-semibold text-cf-umber">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            &le;90d ({p.expiringBatchCount})
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] font-semibold text-cf-navy">
                      {p.status}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openBatches(p.id)}
                          className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan"
                        >
                          <Boxes className="h-3 w-3" aria-hidden="true" />
                          <span>Batches</span>
                        </button>
                        {isManagerOrDev ? (
                          <button
                            type="button"
                            onClick={() => void openEdit(p.id)}
                            className="rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan"
                          >
                            Edit
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Product Authoring Drawer (Manager/Dev only) */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-[#0F2942]/35 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !mutating) setDrawerOpen(false);
          }}
        >
          <div
            role="region"
            aria-label={editingProduct ? 'Edit Product' : 'Create Product'}
            className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-cf-border-strong bg-cf-surface p-6 shadow-modal"
          >
            <div className="flex items-start justify-between gap-3 border-b border-cf-border pb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-cf-ink">
                  {editingProduct ? 'Edit Medicine' : 'Add BPOM / CPOB Medicine'}
                </h2>
                <p className="mt-1 text-xs text-cf-muted">
                  15-char BPOM NIE, CPOB certificate, Master Data links, and all 7 clinical fields are required before publishing.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close product drawer"
                onClick={() => setDrawerOpen(false)}
                className="rounded-md p-1.5 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {formError ? (
              <div className="mt-4">
                <ValidationErrorBanner message={formError} />
              </div>
            ) : null}

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="prod-name" className="block text-xs font-semibold text-cf-ink">Product Name</label>
                <input id="prod-name" type="text" value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-price" className="block text-xs font-semibold text-cf-ink">Price (IDR)</label>
                <input id="prod-price" type="number" min={1} value={priceIdr} onChange={(e) => setPriceIdr(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink tabular-nums" />
              </div>
              <div>
                <label htmlFor="prod-nie" className="block text-xs font-semibold text-cf-ink">BPOM NIE (15 chars)</label>
                <input id="prod-nie" type="text" value={bpomNie} onChange={(e) => setBpomNie(e.target.value.toUpperCase())} placeholder="DBL2514000110A1" className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs uppercase text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-cpob" className="block text-xs font-semibold text-cf-ink">CPOB Cert Ref</label>
                <input id="prod-cpob" type="text" value={cpobCertRef} onChange={(e) => setCpobCertRef(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-issue" className="block text-xs font-semibold text-cf-ink">BPOM Issue Date</label>
                <input id="prod-issue" type="date" value={bpomIssueDate} onChange={(e) => setBpomIssueDate(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-valid" className="block text-xs font-semibold text-cf-ink">BPOM Valid Until</label>
                <input id="prod-valid" type="date" value={bpomValidUntil} onChange={(e) => setBpomValidUntil(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-cat" className="block text-xs font-semibold text-cf-ink">Category</label>
                <select id="prod-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink">
                  {lookups.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="prod-cls" className="block text-xs font-semibold text-cf-ink">Drug Classification</label>
                <select id="prod-cls" value={classificationId} onChange={(e) => setClassificationId(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink">
                  {lookups.classifications.map((c) => <option key={c.id} value={c.id}>{c.displayName ?? c.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="prod-form" className="block text-xs font-semibold text-cf-ink">Dosage Form</label>
                <select id="prod-form" value={dosageFormId} onChange={(e) => setDosageFormId(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink">
                  {lookups.dosageForms.map((f) => <option key={f.id} value={f.id}>{f.bpomCode} — {f.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="prod-mfg" className="block text-xs font-semibold text-cf-ink">Manufacturer</label>
                <select id="prod-mfg" value={manufacturerId} onChange={(e) => setManufacturerId(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink">
                  {lookups.manufacturers.map((m) => <option key={m.id} value={m.id}>{m.companyName ?? m.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="prod-spec" className="block text-xs font-semibold text-cf-ink">Recommended Specialization (Obat Keras)</label>
                <select id="prod-spec" value={recommendedSpecId} onChange={(e) => setRecommendedSpecId(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink">
                  <option value="">None / General</option>
                  {lookups.specializations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="prod-status" className="block text-xs font-semibold text-cf-ink">Publication Status</label>
                <select id="prod-status" value={status} onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'PUBLISHED' | 'ARCHIVED')} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink">
                  <option value="PUBLISHED">PUBLISHED</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
              </div>
              {isObatTerbatasSelected ? (
                <div className="sm:col-span-2 rounded-md border border-[#93C5FD] bg-[#EFF6FF] p-3">
                  <label
                    htmlFor="prod-weekly-quota"
                    className="block text-xs font-semibold text-[#1E3A8A]"
                  >
                    Weekly Buying Quota (units / customer / 7 days)
                  </label>
                  <input
                    id="prod-weekly-quota"
                    type="text"
                    inputMode="numeric"
                    value={weeklyMaxQtyPerAccount}
                    onChange={(e) => setWeeklyMaxQtyPerAccount(e.target.value)}
                    placeholder="2"
                    className="mt-1 w-full max-w-[160px] rounded-md border border-[#93C5FD] bg-white px-3 py-2 font-mono text-xs text-cf-ink tabular-nums"
                  />
                  <p className="mt-1 text-[11px] text-[#1E3A8A]">
                    Rolling 7-day unit cap per account across separate orders. E-Prescriptions are
                    disabled for Obat Bebas Terbatas.
                  </p>
                </div>
              ) : null}
              <fieldset className="sm:col-span-2 rounded-md border border-cf-border bg-white p-3">
                <legend className="px-1 text-xs font-semibold text-cf-ink">
                  Responsible Specialties (Internal Matching — Hidden from Storefront)
                </legend>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {lookups.specializations.map((spec) => {
                    const checked = responsibleSpecialtyIds.includes(spec.id);
                    return (
                      <label
                        key={spec.id}
                        className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors duration-micro ${
                          checked
                            ? 'border-cf-navy bg-cf-cyan/40 font-semibold text-cf-navy'
                            : 'border-cf-border bg-cf-surface text-cf-ink hover:bg-cf-cyan/20'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setResponsibleSpecialtyIds((prev) =>
                              prev.includes(spec.id)
                                ? prev.filter((id) => id !== spec.id)
                                : [...prev, spec.id],
                            )
                          }
                          className="h-3.5 w-3.5 shrink-0 accent-[#0F2942]"
                        />
                        <span className="truncate">{spec.name}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </div>

            <div className="mt-4 space-y-3">
              <p className="text-xs font-bold text-cf-navy">7 Mandatory Clinical Fields</p>
              <div>
                <label htmlFor="prod-active-ing" className="block text-xs font-medium text-cf-ink">Active Ingredients</label>
                <input id="prod-active-ing" type="text" value={activeIngredients} onChange={(e) => setActiveIngredients(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-indications" className="block text-xs font-medium text-cf-ink">Indications</label>
                <input id="prod-indications" type="text" value={indications} onChange={(e) => setIndications(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-symptoms" className="block text-xs font-medium text-cf-ink">Target Symptoms</label>
                <input id="prod-symptoms" type="text" value={targetSymptoms} onChange={(e) => setTargetSymptoms(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-dosage" className="block text-xs font-medium text-cf-ink">Dosage &amp; Administration</label>
                <input id="prod-dosage" type="text" value={dosageAdministration} onChange={(e) => setDosageAdministration(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-contra" className="block text-xs font-medium text-cf-ink">Contraindications</label>
                <input id="prod-contra" type="text" value={contraindications} onChange={(e) => setContraindications(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-side" className="block text-xs font-medium text-cf-ink">Side Effects</label>
                <input id="prod-side" type="text" value={sideEffects} onChange={(e) => setSideEffects(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-storage" className="block text-xs font-medium text-cf-ink">Storage Conditions</label>
                <input id="prod-storage" type="text" value={storageConditions} onChange={(e) => setStorageConditions(e.target.value)} className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-1.5 text-xs text-cf-ink" />
              </div>
              <div>
                <label htmlFor="prod-photos" className="block text-xs font-medium text-cf-ink">Product Photos (&le; 5 images, EXIF-stripped .webp)</label>
                <label className="mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{photoFiles.length > 0 ? `${photoFiles.length} file(s) selected` : 'Upload photos'}</span>
                  <input
                    id="prod-photos"
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => setPhotoFiles(Array.from(e.target.files ?? []).slice(0, 5))}
                  />
                </label>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-cf-border pt-4">
              <button type="button" onClick={() => setDrawerOpen(false)} className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy">
                Cancel
              </button>
              <button type="button" onClick={requestSave} disabled={mutating} className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-50">
                {editingProduct ? 'Save Product' : 'Create Product'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <AdminBatchesModal
        open={batchesOpen}
        adminPrefix={adminPrefix}
        product={batchesProduct}
        canManageBatches={isManagerOrDev}
        onClose={() => setBatchesOpen(false)}
        onUpdated={refreshOpenBatches}
      />

      <CrudConfirmModal
        open={confirmOpen}
        title={editingProduct ? 'Confirm Product Update' : 'Confirm New Product'}
        description={`Save ${name} (${bpomNie}) and record this change in the Products Audit trail.`}
        mode="routine"
        requireTypedPhrase={editingProduct ? 'UPDATE' : 'CREATE'}
        confirmLabel={editingProduct ? 'Update Product' : 'Create Product'}
        loading={mutating}
        onConfirm={() => void commitSave()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
