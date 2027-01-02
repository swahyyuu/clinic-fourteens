'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { Heart, Loader2, Pill, ShieldCheck, ShoppingCart, Stethoscope, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { FeedbackPopupModal, type FeedbackPopupModalProps } from '@/components/ui/FeedbackPopupModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import {
  ApiErrorBanner,
  EmptyState,
  SkeletonCardGrid,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import {
  emitCartUpdated,
  type CartResponse,
  type WishlistItem,
  type WishlistResponse,
} from '@/lib/pharmacy-api';

export default function WishlistPage() {
  const toast = useToast();
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<WishlistItem | null>(null);
  const [bulkClearOpen, setBulkClearOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [popup, setPopup] = useState<Omit<FeedbackPopupModalProps, 'open' | 'onClose'> | null>(null);

  const loadWishlist = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const res = await apiRequest<WishlistResponse>('/api/account/wishlist');
    setLoading(false);
    if (!res.ok || !res.data) {
      setApiError(res.message ?? 'Unable to load your saved medicines.');
      return;
    }
    setItems(res.data.items);
  }, []);

  useEffect(() => {
    void loadWishlist();
  }, [loadWishlist]);

  const handleMoveToCart = async (item: WishlistItem) => {
    if (!item.canMoveToCart) return;
    setActionError(null);
    setMovingId(item.productId);
    const res = await apiRequest<CartResponse>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId: item.productId, quantity: 1 }),
    });
    setMovingId(null);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Unable to move item to cart.';
      setActionError(msg);
      toast.error('Could not add to cart', msg);
      return;
    }
    emitCartUpdated(res.data.totalQuantity);
    setPopup({
      variant: 'thank-you',
      title: 'Thank you!',
      description: `${item.name} has been added to your shopping cart.`,
      details: [
        { label: 'Medicine', value: item.name },
        { label: 'Quantity Added', value: '1', mono: true },
        { label: 'Cart Total Items', value: `${res.data.totalQuantity}`, mono: true },
      ],
      secondaryAction: { label: 'Continue Shopping' },
      primaryAction: { label: 'View Cart', href: '/cart' },
    });
  };

  const confirmRemoveSingle = async () => {
    if (!removeTarget) return;
    setConfirmBusy(true);
    setActionError(null);
    const res = await apiRequest(`/api/account/wishlist/${removeTarget.productId}`, {
      method: 'DELETE',
    });
    setConfirmBusy(false);
    if (!res.ok) {
      const msg = res.message ?? 'Could not remove item from wishlist.';
      setActionError(msg);
      toast.error('Wishlist update failed', msg);
      setRemoveTarget(null);
      return;
    }
    const removedName = removeTarget.name;
    setItems((prev) => prev.filter((item) => item.productId !== removeTarget.productId));
    setRemoveTarget(null);
    toast.success('Removed from wishlist', `${removedName} has been removed from your saved medicines.`);
  };

  const confirmClearAll = async () => {
    setConfirmBusy(true);
    setActionError(null);
    const current = [...items];
    for (const item of current) {
      const res = await apiRequest(`/api/account/wishlist/${item.productId}`, { method: 'DELETE' });
      if (!res.ok) {
        const msg = res.message ?? 'Could not remove all saved items.';
        setConfirmBusy(false);
        setActionError(msg);
        toast.error('Could not clear wishlist', msg);
        setBulkClearOpen(false);
        void loadWishlist();
        return;
      }
    }
    const removedCount = current.length;
    setConfirmBusy(false);
    setItems([]);
    setBulkClearOpen(false);
    toast.success(
      'Wishlist cleared',
      `Removed ${removedCount} medicine${removedCount === 1 ? '' : 's'} from your wishlist.`,
    );
  };

  return (
    <section aria-labelledby="wishlist-heading" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div>
          <h2 id="wishlist-heading" className="font-display text-lg font-bold text-cf-ink">
            Saved Medicines (Wishlist)
          </h2>
          <p className="mt-1 text-xs text-cf-muted">
            Bookmark both OTC and Obat Keras medicines for reference. Move to Cart is enabled only
            for in-stock OTC items.
          </p>
        </div>
        {items.length > 0 ? (
          <button
            type="button"
            onClick={() => setBulkClearOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-pill border border-[#FECACA] bg-white px-4 py-2 text-xs font-semibold text-cf-danger transition-colors duration-micro hover:bg-[#FEE2E2]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear Wishlist</span>
          </button>
        ) : null}
      </div>

      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {apiError ? (
        <ApiErrorBanner message={apiError} onRetry={() => void loadWishlist()} />
      ) : loading ? (
        <SkeletonCardGrid
          count={6}
          colsClass="grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
          cardHeightClass="h-96"
          label="Loading saved medicines"
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Heart className="h-5 w-5" aria-hidden="true" />}
          title="Your wishlist is empty"
          description="Save BPOM-verified OTC or Obat Keras medicines from the catalog to compare prices and stock anytime."
          action={
            <Link
              href="/pharmacy"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
            >
              Browse Pharmacy Catalog
            </Link>
          }
        />
      ) : (
        <div
          data-testid="wishlist-card-grid"
          className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
        >
          {items.map((item, idx) => {
            const isMoving = movingId === item.productId;
            const thumbUrl = item.imageUrls?.[0] ?? null;
            return (
              <ScrollReveal3D key={item.productId} index={idx} className="h-full">
                <article className="cf-card-interactive flex h-full flex-col overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card transition-colors duration-micro hover:border-cf-border-strong hover:shadow-nav">
                  <Link
                    href={`/pharmacy/${item.slug}`}
                    aria-label={`View clinical details for ${item.name}`}
                    className="flex aspect-[4/3] w-full shrink-0 items-center justify-center bg-gradient-to-br from-cf-cyan/55 to-white p-5 no-underline hover:no-underline"
                  >
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={`${item.name} product thumbnail`}
                        loading="lazy"
                        decoding="async"
                        className="max-h-36 max-w-full rounded-md object-contain"
                      />
                    ) : (
                      <span className="inline-flex h-20 w-20 items-center justify-center rounded-lg border border-cf-border bg-cf-surface text-cf-navy shadow-card">
                        <Pill className="h-8 w-8" aria-hidden="true" />
                      </span>
                    )}
                  </Link>

                  <div className="flex flex-1 flex-col p-4">
                    <Link
                      href={`/pharmacy/${item.slug}`}
                      className="line-clamp-2 min-h-[2.75rem] font-display text-base font-semibold leading-snug text-cf-ink no-underline transition-colors duration-micro hover:text-cf-navy hover:no-underline"
                    >
                      {item.name}
                    </Link>

                    <p className="mt-1 line-clamp-2 min-h-[2rem] text-xs leading-relaxed text-cf-muted">
                      {item.manufacturerName} · {item.dosageForm}
                    </p>

                    <div className="mt-2.5 flex min-h-[1.75rem] flex-wrap items-center gap-1.5">
                      <GolonganObatBadge classification={item.classification.code} compact />
                      <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        <span>BPOM</span>
                      </span>
                    </div>

                    <div className="mt-2.5 flex min-h-[1.5rem] items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                          item.inStock
                            ? 'bg-[#DCFCE7] text-[#14532D]'
                            : 'bg-[#FEE2E2] text-[#7F1D1D]'
                        }`}
                      >
                        {item.inStock ? 'Stock Available' : 'Out of Stock'}
                      </span>
                      <span className="font-mono text-[11px] text-cf-muted tabular-nums">
                        {item.bpomNie}
                      </span>
                    </div>

                    <div className="mt-auto border-t border-cf-border pt-3.5">
                      <p className="font-mono text-base font-bold text-cf-ink tabular-nums">
                        {formatIdr(item.priceIdr)}
                      </p>

                      <div className="mt-3 flex items-center gap-2">
                        {item.isObatKeras ? (
                          <Link
                            href={`/pharmacy/${item.slug}#consult-specialist`}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-pill bg-cf-apricot px-3 py-2 text-xs font-semibold text-cf-umber no-underline transition-colors duration-micro hover:bg-cf-apricot-hover hover:no-underline"
                          >
                            <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Consult</span>
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={!item.canMoveToCart || isMoving}
                            onClick={() => void handleMoveToCart(item)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-pill bg-cf-sky px-3 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
                          >
                            {isMoving ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>Move to Cart</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setRemoveTarget(item)}
                          aria-label={`Remove ${item.name} from wishlist`}
                          className="inline-flex shrink-0 items-center justify-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-2 text-xs font-medium text-cf-danger transition-colors duration-micro hover:bg-[#FEE2E2]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              </ScrollReveal3D>
            );
          })}
        </div>
      )}

      <CrudConfirmModal
        open={Boolean(removeTarget)}
        title="Remove from Wishlist"
        description={`Remove ${removeTarget?.name ?? 'this medicine'} from your saved wishlist?`}
        mode="customer"
        confirmLabel="Remove Item"
        cancelLabel="Cancel"
        loading={confirmBusy}
        onConfirm={() => void confirmRemoveSingle()}
        onCancel={() => setRemoveTarget(null)}
      />

      <CrudConfirmModal
        open={bulkClearOpen}
        title="Clear Wishlist"
        description={`Remove all ${items.length} saved medicines from your wishlist?`}
        mode="customer"
        impactSummary={['You can save medicines again from the Pharmacy Catalog at any time.']}
        confirmLabel="Clear All"
        cancelLabel="Cancel"
        loading={confirmBusy}
        onConfirm={() => void confirmClearAll()}
        onCancel={() => setBulkClearOpen(false)}
      />

      <FeedbackPopupModal
        open={Boolean(popup)}
        variant={popup?.variant}
        title={popup?.title ?? ''}
        description={popup?.description ?? ''}
        details={popup?.details}
        primaryAction={popup?.primaryAction}
        secondaryAction={popup?.secondaryAction}
        onClose={() => setPopup(null)}
      />
    </section>
  );
}
