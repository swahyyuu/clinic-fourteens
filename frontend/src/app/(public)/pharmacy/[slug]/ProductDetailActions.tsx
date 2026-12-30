'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  Heart,
  Loader2,
  Minus,
  Plus,
  ShoppingCart,
  ShieldAlert,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, fetchCurrentUser, type AuthUser } from '@/lib/auth-api';
import {
  emitCartUpdated,
  type CartResponse,
  type WishlistResponse,
} from '@/lib/pharmacy-api';

interface ProductDetailActionsProps {
  productId: string;
  slug: string;
  productName: string;
  unitPriceIdr: string;
  isObatKeras: boolean;
  availableStock: number;
}

export function ProductDetailActions({
  productId,
  slug,
  productName,
  unitPriceIdr,
  isObatKeras,
  availableStock,
}: ProductDetailActionsProps) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [saved, setSaved] = useState(false);
  const wishlistTouchedRef = useRef(false);
  const [quantity, setQuantity] = useState(1);
  const [submittingCart, setSubmittingCart] = useState(false);
  const [submittingWish, setSubmittingWish] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ensureAuthenticatedUser = async (): Promise<AuthUser | null> => {
    if (user) return user;
    const resolved = await fetchCurrentUser();
    if (resolved) setUser(resolved);
    return resolved;
  };

  useEffect(() => {
    let cancelled = false;
    void fetchCurrentUser().then(async (sessionUser) => {
      if (cancelled) return;
      setUser(sessionUser);
      if (!sessionUser) return;
      const wl = await apiRequest<WishlistResponse>('/api/account/wishlist');
      if (!cancelled && !wishlistTouchedRef.current && wl.ok && wl.data) {
        setSaved(wl.data.items.some((item) => item.productId === productId));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const handleToggleWishlist = async () => {
    setError(null);
    setFeedback(null);
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) {
      router.push(`/login?next=${encodeURIComponent(`/pharmacy/${slug}`)}`);
      return;
    }
    setSubmittingWish(true);
    const res = saved
      ? await apiRequest(`/api/account/wishlist/${productId}`, { method: 'DELETE' })
      : await apiRequest('/api/account/wishlist', {
          method: 'POST',
          body: JSON.stringify({ productId }),
        });
    setSubmittingWish(false);
    if (!res.ok) {
      setError(res.message ?? 'Could not update your wishlist.');
      return;
    }
    wishlistTouchedRef.current = true;
    setSaved(!saved);
    setFeedback(saved ? `Removed ${productName} from your wishlist.` : `Saved ${productName} to your wishlist.`);
  };

  const handleAddToCart = async () => {
    setError(null);
    setFeedback(null);
    if (isObatKeras) return;
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) {
      router.push(`/login?next=${encodeURIComponent(`/pharmacy/${slug}`)}`);
      return;
    }
    setSubmittingCart(true);
    const res = await apiRequest<CartResponse>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId, quantity }),
    });
    setSubmittingCart(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to add this item to your cart.');
      return;
    }
    emitCartUpdated(res.data.totalQuantity);
    setFeedback(`Added ${quantity} × ${productName} to your cart.`);
  };

  const inStock = availableStock > 0;
  const maxQty = Math.min(99, Math.max(1, availableStock));
  const unitPriceBigInt = BigInt(unitPriceIdr || '0');
  const liveTotalIdr = unitPriceBigInt * BigInt(quantity);

  return (
    <div className="mt-5 space-y-3">
      {isObatKeras ? (
        <div
          role="note"
          className="rounded-lg border border-[#FECACA] bg-[#FEE2E2]/70 p-4 text-sm text-[#7F1D1D]"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <p className="leading-relaxed">
              Prescription Medicine (Obat Keras) — Legitimate healing medicine widely available at
              licensed pharmacies, requiring a doctor&apos;s recommendation/prescription before pickup
              or checkout.
            </p>
          </div>
        </div>
      ) : null}

      {!isObatKeras && inStock ? (
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border border-cf-border bg-white px-4 py-2.5">
          <span className="text-xs font-medium text-cf-muted">
            Estimated total ({quantity} × {formatIdr(unitPriceBigInt)})
          </span>
          <span
            data-testid="live-total-price"
            className="font-mono text-base font-bold text-cf-navy tabular-nums"
          >
            {formatIdr(liveTotalIdr)}
          </span>
          <span className="w-full text-[11px] text-cf-muted">
            Final price is validated by the server at cart and checkout.
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        {!isObatKeras && inStock ? (
          <div
            className="inline-flex items-center rounded-pill border border-cf-border-strong bg-white"
            role="group"
            aria-label="Quantity selector"
          >
            <button
              type="button"
              aria-label="Decrease quantity"
              disabled={quantity <= 1 || submittingCart}
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              className="inline-flex h-10 w-10 items-center justify-center rounded-l-pill text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-40"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <span
              className="min-w-[2.5rem] text-center font-mono text-sm font-semibold text-cf-ink tabular-nums"
              data-testid="detail-qty-value"
            >
              {quantity}
            </span>
            <button
              type="button"
              aria-label="Increase quantity"
              disabled={quantity >= maxQty || submittingCart}
              onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
              className="inline-flex h-10 w-10 items-center justify-center rounded-r-pill text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <button
          type="button"
          disabled={isObatKeras || !inStock || submittingCart}
          onClick={() => void handleAddToCart()}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-pill bg-cf-sky px-6 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600 sm:flex-none"
        >
          {submittingCart ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <ShoppingCart className="h-4 w-4" aria-hidden="true" />
          )}
          <span>
            {isObatKeras
              ? 'Add to Cart (Prescription Required)'
              : inStock
                ? 'Add to Cart'
                : 'Out of Stock'}
          </span>
        </button>

        <button
          type="button"
          disabled={submittingWish}
          aria-pressed={saved}
          onClick={() => void handleToggleWishlist()}
          className={`inline-flex items-center justify-center gap-2 rounded-pill border px-4 py-2.5 text-sm font-semibold transition-colors duration-micro disabled:opacity-50 ${
            saved
              ? 'border-[#FECACA] bg-[#FEE2E2] text-[#7F1D1D]'
              : 'border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60'
          }`}
        >
          <Heart className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} aria-hidden="true" />
          <span>{saved ? 'Saved' : 'Save to Wishlist'}</span>
        </button>
      </div>

      {error ? <ValidationErrorBanner message={error} /> : null}
      {feedback ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-cf-border bg-cf-cyan/60 px-4 py-2.5 text-xs font-medium text-cf-navy"
        >
          <span>{feedback}</span>
          <div className="flex items-center gap-3">
            <Link href="/cart" className="font-semibold underline hover:text-cf-ink">
              View Cart
            </Link>
            <Link href="/account/wishlist" className="font-semibold underline hover:text-cf-ink">
              Wishlist
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
