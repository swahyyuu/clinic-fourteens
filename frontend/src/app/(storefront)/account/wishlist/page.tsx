'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { Heart, Loader2, Pill, ShoppingCart, Stethoscope, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { FeedbackPopupModal, type FeedbackPopupModalProps } from '@/components/ui/FeedbackPopupModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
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
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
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
    setFeedback(null);
    setMovingId(item.productId);
    const res = await apiRequest<CartResponse>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId: item.productId, quantity: 1 }),
    });
    setMovingId(null);
    if (!res.ok || !res.data) {
      setActionError(res.message ?? 'Unable to move item to cart.');
      return;
    }
    emitCartUpdated(res.data.totalQuantity);
    setFeedback(`Added ${item.name} to your cart.`);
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
      setActionError(res.message ?? 'Could not remove item from wishlist.');
      setRemoveTarget(null);
      return;
    }
    const removedName = removeTarget.name;
    setItems((prev) => prev.filter((item) => item.productId !== removeTarget.productId));
    setFeedback(`Removed ${removedName} from your wishlist.`);
    setRemoveTarget(null);
    setPopup({
      variant: 'success',
      title: 'Success',
      description: `${removedName} has been removed from your Wishlist.`,
      details: [
        { label: 'Medicine', value: removedName },
        { label: 'Wishlist Status', value: 'Removed' },
      ],
      secondaryAction: { label: 'Stay on Wishlist' },
      primaryAction: { label: 'Continue Shopping', href: '/pharmacy' },
    });
  };

  const confirmClearAll = async () => {
    setConfirmBusy(true);
    setActionError(null);
    const current = [...items];
    for (const item of current) {
      const res = await apiRequest(`/api/account/wishlist/${item.productId}`, { method: 'DELETE' });
      if (!res.ok) {
        setConfirmBusy(false);
        setActionError(res.message ?? 'Could not remove all saved items.');
        setBulkClearOpen(false);
        void loadWishlist();
        return;
      }
    }
    const removedCount = current.length;
    setConfirmBusy(false);
    setItems([]);
    setFeedback('Cleared all items from your wishlist.');
    setBulkClearOpen(false);
    setPopup({
      variant: 'success',
      title: 'Success',
      description: `Removed ${removedCount} medicine${removedCount === 1 ? '' : 's'} from your Wishlist.`,
      details: [
        { label: 'Items Removed', value: `${removedCount}`, mono: true },
        { label: 'Wishlist Status', value: 'Cleared' },
      ],
      secondaryAction: { label: 'Stay on Wishlist' },
      primaryAction: { label: 'Continue Shopping', href: '/pharmacy' },
    });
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
      {feedback ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-md border border-cf-border bg-cf-cyan/60 px-4 py-2.5 text-xs font-medium text-cf-navy"
        >
          <span>{feedback}</span>
          <Link href="/cart" className="font-semibold underline hover:text-cf-ink">
            View Cart
          </Link>
        </div>
      ) : null}

      {apiError ? (
        <ApiErrorBanner message={apiError} onRetry={() => void loadWishlist()} />
      ) : loading ? (
        <div className="space-y-3">
          <LoadingSkeleton heightClass="h-28" label="Loading saved medicine" />
          <LoadingSkeleton heightClass="h-28" label="Loading saved medicine" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Heart className="h-5 w-5" aria-hidden="true" />}
          title="Your wishlist is empty"
          description="Save BPOM-verified OTC or Obat Keras medicines from the catalog to compare prices and stock anytime."
          action={
            <Link
              href="/pharmacy"
              className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Browse Pharmacy Catalog
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const isMoving = movingId === item.productId;
            return (
              <li
                key={item.productId}
                className="flex flex-col gap-4 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3.5">
                  <Link
                    href={`/pharmacy/${item.slug}`}
                    className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-cf-border bg-cf-cyan/60 text-cf-navy"
                    aria-label={`View ${item.name}`}
                  >
                    <Pill className="h-6 w-6" aria-hidden="true" />
                  </Link>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <GolonganObatBadge classification={item.classification.code} compact />
                      <span className="font-mono text-[11px] text-cf-muted tabular-nums">
                        {item.bpomNie}
                      </span>
                    </div>
                    <Link
                      href={`/pharmacy/${item.slug}`}
                      className="mt-1 block font-display text-base font-semibold text-cf-ink hover:text-cf-navy hover:underline"
                    >
                      {item.name}
                    </Link>
                    <p className="text-xs text-cf-muted">
                      {item.manufacturerName} · {item.dosageForm}
                    </p>
                    <p className="mt-1 font-mono text-xs text-cf-muted tabular-nums">
                      {item.inStock
                        ? `${item.availableStock} unexpired unit${item.availableStock === 1 ? '' : 's'} available`
                        : 'Out of unexpired stock'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col items-start gap-2 sm:items-end">
                  <span className="font-mono text-base font-semibold text-cf-ink tabular-nums">
                    {formatIdr(item.priceIdr)}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!item.canMoveToCart || isMoving}
                      onClick={() => void handleMoveToCart(item)}
                      className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
                    >
                      {isMoving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Move to Cart</span>
                    </button>

                    {item.isObatKeras ? (
                      <Link
                        href={`/pharmacy/${item.slug}#consult-specialist`}
                        className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-3.5 py-1.5 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                      >
                        <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Consult</span>
                      </Link>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => setRemoveTarget(item)}
                      aria-label={`Remove ${item.name} from wishlist`}
                      className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3 py-1.5 text-xs font-medium text-cf-danger hover:bg-[#FEE2E2]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <CrudConfirmModal
        open={Boolean(removeTarget)}
        title="Remove from Wishlist"
        description={`Remove ${removeTarget?.name ?? 'this medicine'} from your saved wishlist?`}
        mode="destructive"
        confirmLabel="Remove Item"
        loading={confirmBusy}
        onConfirm={() => void confirmRemoveSingle()}
        onCancel={() => setRemoveTarget(null)}
      />

      <CrudConfirmModal
        open={bulkClearOpen}
        title="Clear Wishlist"
        description={`Remove all ${items.length} saved medicines from your wishlist?`}
        mode="destructive"
        impactSummary={['You can save medicines again from the Pharmacy Catalog at any time.']}
        confirmLabel="Clear All"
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
