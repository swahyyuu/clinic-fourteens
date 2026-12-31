'use client';

import {
  MAX_MEDIA_BYTES,
  MAX_REVIEW_PHOTOS,
  MAX_REVIEW_VIDEO_BYTES,
  REVIEW_TOPICS,
  REVIEW_TOPIC_LABELS,
  formatIdr,
  type ReviewTopic,
} from '@clinic-fourteens/shared';
import {
  CheckCircle2,
  ChevronLeft,
  Clock,
  LifeBuoy,
  Package,
  ShieldCheck,
  Star,
  Upload,
  Video,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useId, useState, type ChangeEvent } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { PaymentSettlementPanel } from '@/components/ui/PaymentSettlementPanel';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { OrderDetail, OrderDetailItem } from '@/lib/pharmacy-api';

const COURIER_STEPS = [
  { status: 'PENDING_PAYMENT', label: 'Pending Payment' },
  { status: 'PAID_PROCESSING', label: 'Paid & Processing' },
  { status: 'PACKING', label: 'Packing' },
  { status: 'SHIPPED', label: 'Shipped' },
  { status: 'DELIVERED', label: 'Delivered' },
  { status: 'COMPLETED', label: 'Completed' },
] as const;

const PICKUP_STEPS = [
  { status: 'PENDING_PAYMENT', label: 'Pending Payment' },
  { status: 'PAID_PROCESSING', label: 'Paid & Processing' },
  { status: 'PACKING', label: 'Packing' },
  { status: 'READY_FOR_PICKUP', label: 'Ready for Pickup' },
  { status: 'COLLECTED', label: 'Collected' },
  { status: 'COMPLETED', label: 'Completed' },
] as const;

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const orderId = params?.id ?? '';

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [notFoundState, setNotFoundState] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [confirmRecvOpen, setConfirmRecvOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Review Modal state
  const [reviewTarget, setReviewTarget] = useState<OrderDetailItem | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewTopic, setReviewTopic] = useState<ReviewTopic | ''>('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewFiles, setReviewFiles] = useState<File[]>([]);
  const [reviewPhotoPreviews, setReviewPhotoPreviews] = useState<string[]>([]);
  const [reviewVideo, setReviewVideo] = useState<File | null>(null);
  const [reviewVideoPreview, setReviewVideoPreview] = useState<string | null>(null);
  const [reviewFileErrors, setReviewFileErrors] = useState<string[]>([]);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewConfirmOpen, setReviewConfirmOpen] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const reviewCommentId = useId();
  const reviewTopicId = useId();
  const reviewPhotoInputId = useId();
  const reviewVideoInputId = useId();

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setApiError(null);
    setNotFoundState(false);
    const res = await apiRequest<OrderDetail>(`/api/account/orders/${orderId}`);
    setLoading(false);
    if (!res.ok) {
      if (res.status === 404) {
        setNotFoundState(true);
        return;
      }
      setApiError(res.message ?? 'Unable to load order details.');
      return;
    }
    if (res.data) setOrder(res.data);
  }, [orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  const handleCancelUnpaid = async () => {
    if (!order) return;
    setActionBusy(true);
    setActionError(null);
    const res = await apiRequest<{ status: string }>(
      `/api/account/orders/${order.id}/cancel-unpaid`,
      { method: 'POST' },
    );
    setActionBusy(false);
    setCancelModalOpen(false);
    if (!res.ok) {
      setActionError(res.message ?? 'Unable to cancel unpaid order.');
      return;
    }
    setFeedback('Unpaid order cancelled. Reserved stock has been released.');
    await loadOrder();
  };

  const handleConfirmReceived = async () => {
    if (!order) return;
    setActionBusy(true);
    setActionError(null);
    const res = await apiRequest<{ status: string }>(
      `/api/account/orders/${order.id}/confirm-received`,
      { method: 'POST' },
    );
    setActionBusy(false);
    setConfirmRecvOpen(false);
    if (!res.ok) {
      setActionError(res.message ?? 'Unable to confirm order receipt.');
      return;
    }
    setFeedback('Order marked as COMPLETED. You can now submit verified product reviews.');
    await loadOrder();
  };

  useEffect(() => {
    const urls = reviewFiles.map((file) => URL.createObjectURL(file));
    setReviewPhotoPreviews(urls);
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [reviewFiles]);

  useEffect(() => {
    if (!reviewVideo) {
      setReviewVideoPreview(null);
      return;
    }
    const url = URL.createObjectURL(reviewVideo);
    setReviewVideoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [reviewVideo]);

  const handleSelectReviewFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const incoming = Array.from(event.target.files ?? []);
    const errors: string[] = [];
    const valid: File[] = [];
    const allowedExtRe = /\.(jpg|jpeg|png|webp)$/i;
    const allowedMime = new Set(['image/jpeg', 'image/png', 'image/webp']);

    if (incoming.length > MAX_REVIEW_PHOTOS) {
      errors.push(`Only up to ${MAX_REVIEW_PHOTOS} photos can be attached.`);
    }

    for (const file of incoming.slice(0, MAX_REVIEW_PHOTOS)) {
      if (!allowedExtRe.test(file.name) && !allowedMime.has(file.type)) {
        errors.push(`${file.name}: Only .jpg, .jpeg, .png, or .webp photos are allowed.`);
        continue;
      }
      if (file.size > MAX_MEDIA_BYTES) {
        errors.push(`${file.name}: Photo exceeds the 5 MB limit.`);
        continue;
      }
      valid.push(file);
    }

    setReviewFiles(valid);
    setReviewFileErrors(errors);
    setReviewError(null);
    event.target.value = '';
  };

  const handleSelectReviewVideo = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    const errors: string[] = [];
    const allowedExtRe = /\.(mp4|webm|mov)$/i;
    const allowedMime = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

    if (!allowedExtRe.test(file.name) && !allowedMime.has(file.type)) {
      errors.push(`${file.name}: Only .mp4, .webm, or .mov videos are allowed.`);
      setReviewVideo(null);
    } else if (file.size > MAX_REVIEW_VIDEO_BYTES) {
      errors.push(`${file.name}: Video exceeds the 15 MB limit.`);
      setReviewVideo(null);
    } else {
      setReviewVideo(file);
    }

    setReviewFileErrors(errors);
    setReviewError(null);
    event.target.value = '';
  };

  const handlePrepareReviewConfirm = () => {
    setReviewError(null);
    if (reviewComment.trim().length < 10) {
      setReviewError('Write at least 10 characters in your review comment.');
      return;
    }
    setReviewConfirmOpen(true);
  };

  const handleSubmitReview = async () => {
    if (!order || !reviewTarget) return;
    setReviewSubmitting(true);
    setReviewError(null);

    const formData = new FormData();
    formData.append('rating', String(reviewRating));
    formData.append('comment', reviewComment.trim());
    if (reviewTopic) {
      formData.append('topic', reviewTopic);
    }
    for (const file of reviewFiles) {
      formData.append('photos', file);
    }
    if (reviewVideo) {
      formData.append('video', reviewVideo);
    }

    const hadMedia = reviewFiles.length > 0 || Boolean(reviewVideo);
    const res = await apiRequest(`/api/account/orders/${order.id}/items/${reviewTarget.id}/review`, {
      method: 'POST',
      body: formData,
    });
    setReviewSubmitting(false);
    setReviewConfirmOpen(false);

    if (!res.ok) {
      setReviewError(res.message ?? 'Could not submit your review.');
      return;
    }

    setFeedback(
      hadMedia
        ? `Thank you! Your review for ${reviewTarget.name} is published. Uploaded media is Pending moderation and visible only to you until approved.`
        : `Thank you! Your verified review for ${reviewTarget.name} is published.`,
    );
    setReviewTarget(null);
    setReviewComment('');
    setReviewTopic('');
    setReviewFiles([]);
    setReviewVideo(null);
    setReviewFileErrors([]);
    setReviewRating(5);
    await loadOrder();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-28" label="Loading order header" />
        <LoadingSkeleton heightClass="h-44" label="Loading order items" />
      </div>
    );
  }

  if (notFoundState || (!order && !apiError)) {
    return (
      <EmptyState
        icon={<Package className="h-5 w-5" aria-hidden="true" />}
        title="Order not found"
        description="This order does not exist or belongs to another account."
        action={
          <Link
            href="/account/orders"
            className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy"
          >
            Back to Orders
          </Link>
        }
      />
    );
  }

  if (apiError || !order) {
    return <ApiErrorBanner message={apiError ?? 'Order error.'} onRetry={() => void loadOrder()} />;
  }

  const steps = order.fulfillmentMode === 'CLINIC_SELF_PICKUP' ? PICKUP_STEPS : COURIER_STEPS;
  const activeIdx = steps.findIndex((s) => s.status === order.status);
  const isTerminalUnpaid =
    order.status === 'PAYMENT_EXPIRED' || order.status === 'CANCELLED_UNPAID';

  return (
    <div className="space-y-5">
      <Link
        href="/account/orders"
        className="inline-flex items-center gap-1 text-xs font-semibold text-cf-navy no-underline hover:no-underline hover:text-cf-ink"
      >
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Order History</span>
      </Link>

      {feedback ? (
        <div
          role="status"
          className="rounded-md border border-cf-border bg-cf-cyan/70 px-4 py-2.5 text-xs font-medium text-cf-navy"
        >
          {feedback}
        </div>
      ) : null}
      {actionError ? <ValidationErrorBanner message={actionError} /> : null}

      {/* Header + Progress Stepper */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-cf-muted">Order Reference</p>
            <h2
              data-testid="order-ref-heading"
              className="font-mono text-xl font-bold text-cf-ink tabular-nums"
            >
              {order.orderRef}
            </h2>
            <p className="mt-1 text-xs text-cf-muted">
              Placed {order.createdAtWib}
              {order.trackingNumber ? ` · Tracking ${order.trackingNumber}` : ''}
            </p>
          </div>
          <span
            data-testid="order-status-badge"
            className={`rounded-pill px-3 py-1 text-xs font-semibold ${
              isTerminalUnpaid
                ? 'bg-slate-200 text-slate-700'
                : order.status === 'PENDING_PAYMENT'
                  ? 'bg-cf-apricot text-cf-umber'
                  : 'bg-[#DCFCE7] text-[#14532D]'
            }`}
          >
            {order.status.replaceAll('_', ' ')}
          </span>
        </div>

        {!isTerminalUnpaid ? (
          <ol
            aria-label="Order progress"
            className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
          >
            {steps.map((step, idx) => {
              const reached = activeIdx >= idx;
              return (
                <li
                  key={step.status}
                  className={`rounded-md border px-2.5 py-2 text-center text-[11px] font-semibold ${
                    reached
                      ? 'border-cf-navy bg-cf-sky text-cf-navy'
                      : 'border-cf-border bg-white text-cf-muted'
                  }`}
                >
                  {step.label}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="mt-4 rounded-md border border-cf-border bg-white px-3.5 py-2.5 text-xs text-cf-muted">
            This unpaid order ended as <span className="font-semibold">{order.status.replaceAll('_', ' ')}</span>. Reserved stock has been returned to inventory.
          </p>
        )}

        {/* Action bar — Strict Paid Finality: Cancel ONLY on PENDING_PAYMENT */}
        <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-cf-border pt-4">
          {order.canCancelUnpaid ? (
            <button
              type="button"
              onClick={() => setCancelModalOpen(true)}
              className="rounded-pill border border-[#FECACA] bg-white px-4 py-2 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]"
            >
              Cancel Unpaid Order
            </button>
          ) : null}

          {order.canConfirmReceived ? (
            <button
              type="button"
              onClick={() => setConfirmRecvOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Confirm Order Received</span>
            </button>
          ) : null}

          {!order.canCancelUnpaid && !isTerminalUnpaid ? (
            <Link
              href={`/account/tickets?ref=${encodeURIComponent(order.orderRef)}`}
              className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
            >
              <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Need Help? Open Support Ticket</span>
            </Link>
          ) : null}
        </div>
      </section>

      {/* Pending Payment Settlement Panel */}
      {order.status === 'PENDING_PAYMENT' && order.payment && order.paymentInstruction ? (
        <PaymentSettlementPanel
          paymentId={order.payment.id}
          instruction={order.paymentInstruction}
          onSettled={() => {
            setFeedback('Payment confirmed! Your order is now being processed.');
            void loadOrder();
          }}
        />
      ) : null}

      {/* Masked Address & BPOM Receipt */}
      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cf-border pb-3">
          <h3 className="font-display text-base font-bold text-cf-ink">
            Items &amp; BPOM / Batch Receipt
          </h3>
          {order.payment ? (
            <ProviderLogoSlot provider={order.payment.method} width={64} height={28} showLabel />
          ) : null}
        </div>

        <ul className="mt-3 divide-y divide-cf-border">
          {order.items.map((item) => (
            <li key={item.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <Link
                  href={`/pharmacy/${item.slug}`}
                  className="font-display text-sm font-semibold text-cf-ink no-underline hover:no-underline hover:text-cf-navy"
                >
                  {item.name}
                </Link>
                <p className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-cf-muted tabular-nums">
                  <span className="inline-flex items-center gap-1 text-[#15803D]">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    {item.bpomNie}
                  </span>
                  <span>Lot {item.batchLotCode}</span>
                  <span>EXP {item.batchExpiryDate}</span>
                </p>
                <p className="font-mono text-xs text-cf-muted tabular-nums">
                  {formatIdr(item.unitPriceIdr)} × {item.quantity}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                  {formatIdr(item.lineTotalIdr)}
                </span>
                {order.canReview && !item.reviewed ? (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewTarget(item);
                      setReviewRating(5);
                      setReviewTopic('');
                      setReviewComment('');
                      setReviewFiles([]);
                      setReviewVideo(null);
                      setReviewFileErrors([]);
                      setReviewError(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                  >
                    <Star className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Write Review</span>
                  </button>
                ) : item.reviewed ? (
                  <span className="rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#14532D]">
                    Reviewed ({item.reviewRating}/5)
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>

        <dl className="mt-4 space-y-1.5 border-t border-cf-border pt-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-cf-muted">OTC Subtotal</dt>
            <dd className="font-mono tabular-nums">{formatIdr(order.otcSubtotalIdr)}</dd>
          </div>
          {BigInt(order.rxSubtotalIdr) > 0n ? (
            <div className="flex justify-between">
              <dt className="text-cf-muted">E-Prescription Subtotal</dt>
              <dd className="font-mono tabular-nums">{formatIdr(order.rxSubtotalIdr)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-cf-muted">OTC Coupon Discount</dt>
            <dd className="font-mono text-[#15803D] tabular-nums">
              -{formatIdr(order.couponDiscountIdr)}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-cf-muted">Shipping Fee</dt>
            <dd className="font-mono tabular-nums">
              {BigInt(order.shippingFeeIdr) === 0n ? 'Rp 0' : formatIdr(order.shippingFeeIdr)}
            </dd>
          </div>
          <div className="flex justify-between border-t border-cf-border pt-2 font-bold">
            <dt>Grand Total</dt>
            <dd className="font-mono tabular-nums">{formatIdr(order.grandTotalIdr)}</dd>
          </div>
        </dl>

        {order.shippingAddress ? (
          <div className="mt-4 rounded-md border border-cf-border bg-white p-3.5 text-xs text-cf-muted">
            <p className="font-semibold text-cf-ink">
              Fulfillment Address ({order.fulfillmentMode.replaceAll('_', ' ')})
            </p>
            <p className="mt-0.5">
              {order.shippingAddress.label}
              {order.shippingAddress.recipientName
                ? ` · ${order.shippingAddress.recipientName} (${order.shippingAddress.maskedPhone ?? ''})`
                : ''}
            </p>
            <p className="mt-0.5">
              {order.shippingAddress.streetSummary}
              {order.shippingAddress.city ? `, ${order.shippingAddress.city}` : ''}
              {order.shippingAddress.postalCode ? ` ${order.shippingAddress.postalCode}` : ''}
            </p>
          </div>
        ) : null}
      </section>

      {/* Review Entry Modal */}
      {reviewTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Write review for ${reviewTarget.name}`}
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-md rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-bold text-cf-ink">
                  Verified Product Review
                </h3>
                <p className="text-xs text-cf-muted">{reviewTarget.name}</p>
              </div>
              <button
                type="button"
                aria-label="Close review modal"
                onClick={() => setReviewTarget(null)}
                className="rounded-md p-1 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4">
              <p className="text-xs font-semibold text-cf-ink">Rating</p>
              <div className="mt-1.5 flex items-center gap-1.5" role="group" aria-label="Star rating">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    aria-label={`Rate ${star} star${star === 1 ? '' : 's'}`}
                    aria-pressed={reviewRating === star}
                    onClick={() => setReviewRating(star)}
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-md border ${
                      star <= reviewRating
                        ? 'border-cf-umber bg-cf-apricot text-cf-umber'
                        : 'border-cf-border bg-white text-cf-muted'
                    }`}
                  >
                    <Star className="h-4 w-4" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <label htmlFor={reviewTopicId} className="block text-xs font-semibold text-cf-ink">
                Product Topic (optional)
              </label>
              <select
                id={reviewTopicId}
                value={reviewTopic}
                onChange={(e) => setReviewTopic(e.target.value as ReviewTopic | '')}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              >
                <option value="">Select a topic...</option>
                {REVIEW_TOPICS.map((topic) => (
                  <option key={topic} value={topic}>
                    {REVIEW_TOPIC_LABELS[topic]}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4">
              <label htmlFor={reviewCommentId} className="block text-xs font-semibold text-cf-ink">
                Review Comment (10-500 characters)
              </label>
              <textarea
                id={reviewCommentId}
                rows={4}
                maxLength={500}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Share your experience with packaging, freshness, and service."
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                <label
                  htmlFor={reviewPhotoInputId}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-pill border border-cf-border-strong bg-white px-3.5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Photos (up to 3, max 5 MB)</span>
                </label>
                <input
                  id={reviewPhotoInputId}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  multiple
                  onChange={handleSelectReviewFiles}
                  className="sr-only"
                />

                <label
                  htmlFor={reviewVideoInputId}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-pill border border-cf-border-strong bg-white px-3.5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/50"
                >
                  <Video className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Video (max 1, 15 MB)</span>
                </label>
                <input
                  id={reviewVideoInputId}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                  onChange={handleSelectReviewVideo}
                  className="sr-only"
                />
              </div>

              {reviewPhotoPreviews.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {reviewPhotoPreviews.map((url, idx) => (
                    <div key={url} className="relative h-16 w-16 overflow-hidden rounded-md border border-cf-border">
                      <img src={url} alt={`Selected review photo ${idx + 1}`} className="h-full w-full object-cover" />
                      <button
                        type="button"
                        aria-label={`Remove photo ${idx + 1}`}
                        onClick={() => setReviewFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute right-0.5 top-0.5 rounded-full bg-cf-navy/80 p-0.5 text-white"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              {reviewVideo && reviewVideoPreview ? (
                <div className="relative rounded-md border border-cf-border bg-white p-2">
                  <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-cf-muted">
                    <span className="truncate">{reviewVideo.name}</span>
                    <button
                      type="button"
                      onClick={() => setReviewVideo(null)}
                      className="font-semibold text-cf-danger"
                    >
                      Remove
                    </button>
                  </div>
                  <video src={reviewVideoPreview} controls preload="metadata" className="max-h-36 w-full rounded bg-slate-900" />
                </div>
              ) : null}

              {reviewFiles.length > 0 || reviewVideo ? (
                <p className="flex items-start gap-1.5 rounded-md border border-[#F5C690] bg-cf-apricot/70 px-3 py-2 text-[11px] font-medium text-cf-umber">
                  <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Uploaded photos and videos enter Pending moderation before appearing publicly.
                  </span>
                </p>
              ) : null}

              {reviewFileErrors.length > 0 ? (
                <ul className="space-y-1">
                  {reviewFileErrors.map((msg) => (
                    <li key={msg} className="text-[11px] font-medium text-cf-danger">
                      {msg}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            {reviewError ? (
              <div className="mt-3">
                <ValidationErrorBanner message={reviewError} />
              </div>
            ) : null}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePrepareReviewConfirm}
                className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Submit Review
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={cancelModalOpen}
        title="Cancel Unpaid Order"
        description={`Cancel unpaid order ${order.orderRef}? Reserved inventory and any linked Path A E-Prescription will be released.`}
        mode="destructive"
        confirmLabel="Cancel Order"
        loading={actionBusy}
        onConfirm={() => void handleCancelUnpaid()}
        onCancel={() => setCancelModalOpen(false)}
      />

      <CrudConfirmModal
        open={confirmRecvOpen}
        title="Confirm Order Received"
        description={`Mark order ${order.orderRef} as COMPLETED? This unlocks verified product reviews.`}
        mode="routine"
        confirmLabel="Confirm Received"
        loading={actionBusy}
        onConfirm={() => void handleConfirmReceived()}
        onCancel={() => setConfirmRecvOpen(false)}
      />

      <CrudConfirmModal
        open={reviewConfirmOpen}
        title="Publish Verified Review"
        description={`Publish your ${reviewRating}-star verified review for ${reviewTarget?.name ?? 'this medicine'}?`}
        mode="routine"
        confirmLabel="Publish Review"
        loading={reviewSubmitting}
        onConfirm={() => void handleSubmitReview()}
        onCancel={() => setReviewConfirmOpen(false)}
      />
    </div>
  );
}
