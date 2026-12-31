'use client';

import { FileText, Plus, Search, Upload, X } from 'lucide-react';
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
  type AdminArticleDetail,
  type AdminArticlesResponse,
  type AdminArticleSummary,
} from '../_components/admin-catalog-api';

const STATUS_BADGE_MAP: Record<string, string> = {
  DRAFT: 'bg-cf-cyan text-cf-navy',
  PENDING_REVIEW: 'bg-cf-apricot text-cf-umber',
  PUBLISHED: 'bg-[#DCFCE7] text-[#14532D]',
  UNPUBLISHED: 'bg-[#E2E8F0] text-[#334155]',
  ARCHIVED: 'bg-[#F1F5F9] text-[#475569]',
};

type EditorialAction =
  | 'SUBMIT_FOR_REVIEW'
  | 'APPROVE_PUBLISH'
  | 'REQUEST_REVISIONS'
  | 'UNPUBLISH'
  | 'ARCHIVE';

const EDITORIAL_ACTION_META: Record<
  EditorialAction,
  { label: string; phrase: string; mode: 'routine' | 'clinical' | 'destructive'; desc: string }
> = {
  SUBMIT_FOR_REVIEW: {
    label: 'Submit for Review',
    phrase: 'SUBMIT',
    mode: 'routine',
    desc: 'Move this draft into the editorial review queue for Admin Manager approval.',
  },
  APPROVE_PUBLISH: {
    label: 'Approve & Publish',
    phrase: 'PUBLISH',
    mode: 'clinical',
    desc: 'Publish this article live to /articles/:slug and include it in sitemap.xml.',
  },
  REQUEST_REVISIONS: {
    label: 'Request Revisions',
    phrase: 'REVISE',
    mode: 'routine',
    desc: 'Return this article to DRAFT with your reviewer note.',
  },
  UNPUBLISH: {
    label: 'Unpublish',
    phrase: 'UNPUBLISH',
    mode: 'destructive',
    desc: 'Hide this article from public pages and return 404 on /articles/:slug.',
  },
  ARCHIVE: {
    label: 'Archive',
    phrase: 'ARCHIVE',
    mode: 'destructive',
    desc: 'Archive this article permanently from active editorial queues.',
  },
};

export default function AdminArticlesPage() {
  const adminPrefix = useAdminPrefix();
  const role = useAdminRole();
  const refreshBell = useRefreshAdminBell();
  const isManagerOrDev = role === 'ADMIN_MANAGER' || role === 'DEVELOPER';

  const [data, setData] = useState<AdminArticlesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Editor Drawer state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingArticle, setEditingArticle] = useState<AdminArticleDetail | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [category, setCategory] = useState('Pharmacy & BPOM');
  const [articleTag, setArticleTag] = useState('DISEASE_TOPIC');
  const [selectedDrugCategoryIds, setSelectedDrugCategoryIds] = useState<string[]>([]);
  const [metaTitle, setMetaTitle] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [bodyHtml, setBodyHtml] = useState('<p></p>');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [reviewerNote, setReviewerNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Confirm modal state
  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<EditorialAction | null>(null);

  const loadArticles = useCallback(async () => {
    if (!adminPrefix) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (categoryFilter !== 'ALL') params.set('category', categoryFilter);
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    const qs = params.toString();
    const res = await adminApi<AdminArticlesResponse>(
      adminPrefix,
      `/articles${qs ? `?${qs}` : ''}`,
    );
    if (res.ok && res.data) setData(res.data);
    else setError(res.message ?? 'Unable to load SEO articles.');
    setLoading(false);
  }, [adminPrefix, statusFilter, categoryFilter, searchQuery]);

  useEffect(() => {
    void loadArticles();
  }, [loadArticles]);

  useEffect(() => {
    if (!coverFile) return;
    const objUrl = URL.createObjectURL(coverFile);
    setCoverPreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [coverFile]);

  const openCreate = () => {
    setEditingArticle(null);
    setTitle('');
    setSlug('');
    setCategory('Pharmacy & BPOM');
    setArticleTag('DISEASE_TOPIC');
    setSelectedDrugCategoryIds([]);
    setMetaTitle('');
    setMetaDescription('');
    setBodyHtml('<p>Write clear clinical guidance here.</p>');
    setCoverFile(null);
    setCoverPreviewUrl(null);
    setReviewerNote('');
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = async (summary: AdminArticleSummary) => {
    setFormError(null);
    setCoverFile(null);
    const res = await adminApi<{ article: AdminArticleDetail }>(
      adminPrefix,
      `/articles/${summary.id}`,
    );
    if (res.ok && res.data) {
      const a = res.data.article;
      setEditingArticle(a);
      setTitle(a.title);
      setSlug(a.slug);
      setCategory(a.category);
      setArticleTag(a.articleTag ?? 'DISEASE_TOPIC');
      setSelectedDrugCategoryIds((a.drugCategories ?? []).map((dc) => dc.categoryId));
      setMetaTitle(a.metaTitle);
      setMetaDescription(a.metaDescription);
      setBodyHtml(a.bodyHtml);
      setCoverPreviewUrl(a.coverImageUrl);
      setReviewerNote(a.reviewerNote ?? '');
      setEditorOpen(true);
    } else {
      setError(res.message ?? 'Unable to load article detail.');
    }
  };

  const requestSave = () => {
    setFormError(null);
    if (title.trim().length < 10) {
      setFormError('Title must be between 10 and 140 characters.');
      return;
    }
    if (bodyHtml.trim().length < 20) {
      setFormError('Article body must be at least 20 characters.');
      return;
    }
    setSaveConfirmOpen(true);
  };

  const commitSave = async () => {
    setMutating(true);
    setFormError(null);
    setSuccessMsg(null);
    const formData = new FormData();
    formData.set('title', title.trim());
    if (slug.trim()) formData.set('slug', slug.trim());
    formData.set('category', category.trim());
    formData.set('articleTag', articleTag);
    formData.set('drugCategoryIds', JSON.stringify(selectedDrugCategoryIds));
    if (metaTitle.trim()) formData.set('metaTitle', metaTitle.trim());
    if (metaDescription.trim()) formData.set('metaDescription', metaDescription.trim());
    formData.set('bodyHtml', bodyHtml);
    if (coverFile) formData.set('cover', coverFile);

    const path = editingArticle ? `/articles/${editingArticle.id}` : '/articles';
    const method = editingArticle ? 'PATCH' : 'POST';
    const res = await adminApi<{ article: AdminArticleDetail }>(adminPrefix, path, {
      method,
      body: formData,
    });
    setMutating(false);
    setSaveConfirmOpen(false);

    if (res.ok && res.data) {
      setEditingArticle(res.data.article);
      setCoverFile(null);
      setCoverPreviewUrl(res.data.article.coverImageUrl);
      setSuccessMsg(editingArticle ? 'Draft updated and recorded in audit trail.' : 'Draft created and recorded in audit trail.');
      await loadArticles();
      void refreshBell();
    } else {
      setFormError(res.message ?? 'Failed to save article.');
    }
  };

  const requestEditorialAction = (action: EditorialAction) => {
    setFormError(null);
    if (action === 'REQUEST_REVISIONS' && reviewerNote.trim().length < 5) {
      setFormError('Enter a reviewer note (at least 5 characters) before requesting revisions.');
      return;
    }
    setPendingAction(action);
  };

  const commitEditorialAction = async () => {
    if (!editingArticle || !pendingAction) return;
    setMutating(true);
    setFormError(null);
    setSuccessMsg(null);
    const body: Record<string, string> = { action: pendingAction };
    if (pendingAction === 'REQUEST_REVISIONS') body.reviewerNote = reviewerNote.trim();

    const res = await adminApi<{ article: { status: AdminArticleSummary['status']; publishedAt: string | null } }>(
      adminPrefix,
      `/articles/${editingArticle.id}/publish-action`,
      { method: 'POST', body: JSON.stringify(body) },
    );
    setMutating(false);
    setPendingAction(null);

    if (res.ok && res.data) {
      setEditingArticle((prev) =>
        prev ? { ...prev, status: res.data!.article.status, publishedAt: res.data!.article.publishedAt } : null,
      );
      setSuccessMsg(`Article transitioned to ${res.data.article.status}.`);
      await loadArticles();
      void refreshBell();
    } else {
      setFormError(res.message ?? 'Editorial transition failed.');
    }
  };

  const kpis: AdminKpiItem[] = [
    {
      id: 'published-articles',
      label: 'Published Articles',
      value: String(data?.kpis.publishedArticles ?? 0),
      trend: 'Live on /articles & sitemap',
      tooltip: 'Articles approved and published publicly for search discovery.',
      tone: 'success',
      onFilter: () => setStatusFilter('PUBLISHED'),
    },
    {
      id: 'pending-review',
      label: 'Pending Review',
      value: String(data?.kpis.pendingReview ?? 0),
      trend: (data?.kpis.pendingReview ?? 0) > 0 ? 'Awaiting Manager approval' : 'Review queue clear',
      tooltip: 'Draft articles submitted by staff awaiting Admin Manager or Developer review.',
      tone: (data?.kpis.pendingReview ?? 0) > 0 ? 'warning' : 'default',
      onFilter: () => setStatusFilter('PENDING_REVIEW'),
    },
    {
      id: 'open-drafts',
      label: 'Open Drafts',
      value: String(data?.kpis.openDrafts ?? 0),
      trend: 'In editorial progress',
      tooltip: 'Unpublished draft articles currently being written or revised.',
      onFilter: () => setStatusFilter('DRAFT'),
    },
    {
      id: 'archived-articles',
      label: 'Archived',
      value: String(data?.kpis.archived ?? 0),
      trend: 'Hidden from storefront',
      tooltip: 'Retired articles excluded from public listing and sitemap.',
      onFilter: () => setStatusFilter('ARCHIVED'),
    },
  ];

  const activeFilters: ActiveFilterChip[] = [];
  if (statusFilter !== 'ALL') activeFilters.push({ key: 'status', label: 'Status', value: statusFilter });
  if (categoryFilter !== 'ALL') activeFilters.push({ key: 'category', label: 'Category', value: categoryFilter });
  if (searchQuery.trim()) activeFilters.push({ key: 'q', label: 'Search', value: searchQuery.trim() });

  const canEditCurrent =
    !editingArticle || isManagerOrDev || ['DRAFT', 'PENDING_REVIEW'].includes(editingArticle.status);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-cf-ink">
            SEO Health Articles
          </h1>
          <p className="mt-1 text-sm text-cf-muted">
            Two-stage editorial gate: drafts are reviewed before public publishing.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AdminTableFilterExportPanel
            moduleSlug="seo-articles"
            role={role}
            isPiiTable
            activeFilters={activeFilters}
            onRemoveFilter={(key) => {
              if (key === 'status') setStatusFilter('ALL');
              if (key === 'category') setCategoryFilter('ALL');
              if (key === 'q') setSearchQuery('');
            }}
            onClearAllFilters={() => {
              setStatusFilter('ALL');
              setCategoryFilter('ALL');
              setSearchQuery('');
            }}
          >
            <div className="space-y-3">
              <div>
                <label htmlFor="art-filter-status" className="block text-xs font-medium text-cf-ink">
                  Status
                </label>
                <select
                  id="art-filter-status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
                >
                  <option value="ALL">All statuses</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="PENDING_REVIEW">PENDING_REVIEW</option>
                  <option value="PUBLISHED">PUBLISHED</option>
                  <option value="UNPUBLISHED">UNPUBLISHED</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
              </div>
              <div>
                <label htmlFor="art-filter-cat" className="block text-xs font-medium text-cf-ink">
                  Category
                </label>
                <select
                  id="art-filter-cat"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
                >
                  <option value="ALL">All categories</option>
                  {(data?.categories ?? []).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </AdminTableFilterExportPanel>

          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white transition-colors duration-micro hover:bg-[#163A5C]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Draft</span>
          </button>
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
              placeholder="Search title, slug, category..."
              aria-label="Search SEO health articles"
              className="w-full rounded-pill border border-cf-border-strong bg-white py-1.5 pl-9 pr-3 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none"
            />
          </div>
          <span className="font-mono text-xs text-cf-muted tabular-nums">
            {data?.pagination.total ?? 0} articles
          </span>
        </div>

        {loading ? (
          <LoadingSkeleton heightClass="h-48" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void loadArticles()} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-5 w-5" aria-hidden="true" />}
            title="No articles match your filters"
            description="Create a new draft health article or clear active filters."
            action={
              <button
                type="button"
                onClick={openCreate}
                className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
              >
                New Draft
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                  <th className="px-3 py-2.5">Title</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Author</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Updated (WIB)</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cf-border">
                {data.items.map((item) => (
                  <tr key={item.id} className="hover:bg-cf-cyan/25">
                    <td className="px-3 py-3">
                      <p className="font-medium text-cf-ink">{item.title}</p>
                      <p className="font-mono text-[11px] text-cf-muted">/articles/{item.slug}</p>
                    </td>
                    <td className="px-3 py-3 text-cf-muted">{item.category}</td>
                    <td className="px-3 py-3 text-cf-ink">{item.authorName}</td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex rounded-pill px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                          STATUS_BADGE_MAP[item.status] ?? 'bg-cf-cyan text-cf-navy'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-cf-muted tabular-nums">
                      {item.updatedAtWib}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void openEdit(item)}
                        className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-cyan"
                      >
                        {isManagerOrDev ? 'Review / Edit' : 'Open'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Article Editor & Editorial Review Drawer */}
      {editorOpen ? (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-[#0F2942]/35 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !mutating) setEditorOpen(false);
          }}
        >
          <div
            role="region"
            aria-label={editingArticle ? 'Edit SEO Article' : 'Create SEO Draft'}
            className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-cf-border-strong bg-cf-surface p-6 shadow-modal"
          >
            <div className="flex items-start justify-between gap-3 border-b border-cf-border pb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-cf-ink">
                  {editingArticle ? 'Edit & Review Article' : 'New SEO Health Article Draft'}
                </h2>
                {editingArticle ? (
                  <p className="mt-1 font-mono text-xs text-cf-muted">
                    Status: <strong className="text-cf-navy">{editingArticle.status}</strong>
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-cf-muted">
                    All new articles start as DRAFT and require Admin Manager approval to publish.
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close article editor"
                onClick={() => setEditorOpen(false)}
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

            {successMsg ? (
              <div
                role="status"
                className="mt-4 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-xs font-medium text-[#14532D]"
              >
                {successMsg}
              </div>
            ) : null}

            <div className="mt-5 flex-1 space-y-4">
              <div>
                <label htmlFor="art-title" className="block text-xs font-semibold text-cf-ink">
                  Article Title (10–140 chars)
                </label>
                <input
                  id="art-title"
                  type="text"
                  disabled={!canEditCurrent}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="art-slug" className="block text-xs font-semibold text-cf-ink">
                    URL Slug (optional)
                  </label>
                  <input
                    id="art-slug"
                    type="text"
                    disabled={!canEditCurrent}
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase())}
                    placeholder="auto-generated-from-title"
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink disabled:opacity-60"
                  />
                </div>
                <div>
                  <label htmlFor="art-category" className="block text-xs font-semibold text-cf-ink">
                    Category
                  </label>
                  <input
                    id="art-category"
                    type="text"
                    disabled={!canEditCurrent}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="art-tag" className="block text-xs font-semibold text-cf-ink">
                    Article Tag / Topic
                  </label>
                  <select
                    id="art-tag"
                    disabled={!canEditCurrent}
                    value={articleTag}
                    onChange={(e) => setArticleTag(e.target.value)}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink disabled:opacity-60"
                  >
                    {(
                      data?.availableArticleTags ?? [
                        { code: 'DISEASE_TOPIC', label: 'Disease Topic' },
                        { code: 'FACT_CHECK', label: 'Fact & Check' },
                        { code: 'MEDICATION_GUIDE', label: 'Medication Guide' },
                        { code: 'PREVENTION', label: 'Prevention' },
                      ]
                    ).map((tag) => (
                      <option key={tag.code} value={tag.code}>
                        {tag.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <p className="mb-1.5 text-xs font-semibold text-cf-ink">
                    Related Drug Categories
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {(data?.availableDrugCategories ?? []).map((dc) => {
                      const checked = selectedDrugCategoryIds.includes(dc.id);
                      return (
                        <label
                          key={dc.id}
                          className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                            checked
                              ? 'border-cf-navy bg-cf-sky/50 font-semibold text-cf-navy'
                              : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                          } ${!canEditCurrent ? 'cursor-not-allowed opacity-60' : ''}`}
                        >
                          <input
                            type="checkbox"
                            disabled={!canEditCurrent}
                            checked={checked}
                            onChange={() =>
                              setSelectedDrugCategoryIds((prev) =>
                                prev.includes(dc.id)
                                  ? prev.filter((id) => id !== dc.id)
                                  : [...prev, dc.id],
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-cf-border-strong accent-cf-navy"
                          />
                          <span className="truncate">{dc.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="art-meta-title" className="block text-xs font-semibold text-cf-ink">
                    Meta Title
                  </label>
                  <input
                    id="art-meta-title"
                    type="text"
                    disabled={!canEditCurrent}
                    value={metaTitle}
                    onChange={(e) => setMetaTitle(e.target.value)}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink disabled:opacity-60"
                  />
                </div>
                <div>
                  <label htmlFor="art-meta-desc" className="block text-xs font-semibold text-cf-ink">
                    Meta Description
                  </label>
                  <input
                    id="art-meta-desc"
                    type="text"
                    disabled={!canEditCurrent}
                    value={metaDescription}
                    onChange={(e) => setMetaDescription(e.target.value)}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="art-cover" className="block text-xs font-semibold text-cf-ink">
                  Cover Image (JPEG/PNG/WebP &le; 5 MB, converted to EXIF-stripped .webp)
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan">
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{coverFile ? coverFile.name : 'Choose cover image'}</span>
                    <input
                      id="art-cover"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={!canEditCurrent}
                      className="sr-only"
                      onChange={(e) => setCoverFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
                  {coverPreviewUrl ? (
                    <img
                      src={coverPreviewUrl}
                      alt="Cover preview"
                      className="h-14 w-24 rounded-md border border-cf-border object-cover"
                    />
                  ) : null}
                </div>
              </div>

              <div>
                <label htmlFor="art-body" className="block text-xs font-semibold text-cf-ink">
                  Body HTML (server-sanitized allowlist tags only)
                </label>
                <textarea
                  id="art-body"
                  rows={8}
                  disabled={!canEditCurrent}
                  value={bodyHtml}
                  onChange={(e) => setBodyHtml(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink disabled:opacity-60"
                />
              </div>

              {isManagerOrDev && editingArticle?.status === 'PENDING_REVIEW' ? (
                <div>
                  <label htmlFor="art-reviewer-note" className="block text-xs font-semibold text-cf-ink">
                    Reviewer Note (required for Request Revisions)
                  </label>
                  <textarea
                    id="art-reviewer-note"
                    rows={2}
                    value={reviewerNote}
                    onChange={(e) => setReviewerNote(e.target.value)}
                    placeholder="Add editorial feedback..."
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                  />
                </div>
              ) : null}

              {editingArticle?.reviewerNote && editingArticle.status === 'DRAFT' ? (
                <div className="rounded-md border border-[#F5C690] bg-cf-apricot/60 px-3.5 py-2.5 text-xs text-cf-umber">
                  <strong>Reviewer feedback:</strong> {editingArticle.reviewerNote}
                </div>
              ) : null}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-cf-border pt-4">
              {canEditCurrent ? (
                <button
                  type="button"
                  onClick={requestSave}
                  disabled={mutating}
                  className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                >
                  {editingArticle ? 'Save Changes' : 'Save Draft'}
                </button>
              ) : null}

              {editingArticle?.status === 'DRAFT' ? (
                <button
                  type="button"
                  onClick={() => requestEditorialAction('SUBMIT_FOR_REVIEW')}
                  disabled={mutating}
                  className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-50"
                >
                  Submit for Review
                </button>
              ) : null}

              {isManagerOrDev && editingArticle?.status === 'PENDING_REVIEW' ? (
                <>
                  <button
                    type="button"
                    onClick={() => requestEditorialAction('REQUEST_REVISIONS')}
                    disabled={mutating}
                    className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-cyan disabled:opacity-50"
                  >
                    Request Revisions
                  </button>
                  <button
                    type="button"
                    onClick={() => requestEditorialAction('APPROVE_PUBLISH')}
                    disabled={mutating}
                    className="rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover disabled:opacity-50"
                  >
                    Approve &amp; Publish
                  </button>
                </>
              ) : null}

              {isManagerOrDev && editingArticle?.status === 'PUBLISHED' ? (
                <button
                  type="button"
                  onClick={() => requestEditorialAction('UNPUBLISH')}
                  disabled={mutating}
                  className="rounded-pill bg-cf-danger px-4 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
                >
                  Unpublish
                </button>
              ) : null}

              {isManagerOrDev &&
              editingArticle &&
              editingArticle.status !== 'ARCHIVED' ? (
                <button
                  type="button"
                  onClick={() => requestEditorialAction('ARCHIVE')}
                  disabled={mutating}
                  className="rounded-pill border border-cf-danger/40 bg-white px-4 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2] disabled:opacity-50"
                >
                  Archive
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={saveConfirmOpen}
        title={editingArticle ? 'Confirm Article Update' : 'Confirm New Draft'}
        description="HTML content will be sanitized on the server and recorded in the SEO articles audit log."
        mode="routine"
        requireTypedPhrase={editingArticle ? 'UPDATE' : 'CREATE'}
        confirmLabel={editingArticle ? 'Save Changes' : 'Create Draft'}
        loading={mutating}
        onConfirm={() => void commitSave()}
        onCancel={() => setSaveConfirmOpen(false)}
      />

      <CrudConfirmModal
        open={Boolean(pendingAction)}
        title={pendingAction ? EDITORIAL_ACTION_META[pendingAction].label : ''}
        description={pendingAction ? EDITORIAL_ACTION_META[pendingAction].desc : ''}
        mode={pendingAction ? EDITORIAL_ACTION_META[pendingAction].mode : 'routine'}
        requireTypedPhrase={pendingAction ? EDITORIAL_ACTION_META[pendingAction].phrase : 'CONFIRM'}
        confirmLabel={pendingAction ? EDITORIAL_ACTION_META[pendingAction].label : 'Confirm'}
        loading={mutating}
        onConfirm={() => void commitEditorialAction()}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
