'use client';

import { formatIdr, type PaymentMethod } from '@clinic-fourteens/shared';
import {
  ArrowLeft,
  Clock,
  Info,
  MessageSquareHeart,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  TicketX,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { FeeDiscountDisplay } from '@/components/ui/FeeDiscountDisplay';
import { PaymentSettlementPanel } from '@/components/ui/PaymentSettlementPanel';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { ApiErrorBanner, EmptyState, ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest, type LinkedWalletItem } from '@/lib/auth-api';
import type { ApiConsultationType, InitiateChatResponse } from '@/lib/live-chat-api';
import type { PublicDoctorDetail, PublicDoctorSummary } from '@/lib/public-api';

interface LiveChatCheckoutClientProps {
  currentUserId: string;
  initialDoctor: PublicDoctorDetail | null;
  doctors: PublicDoctorSummary[];
  obatKerasProducts: Array<{ id: string; slug: string; name: string }>;
  initialType: ApiConsultationType;
  initialProductId: string;
  lockedSpecialist?: boolean;
  backHref?: string;
}

const STANDARD_METHODS: Array<{ method: PaymentMethod; label: string }> = [
  { method: 'QRIS', label: 'QRIS' },
  { method: 'BCA_VA', label: 'BCA Virtual Account' },
  { method: 'MANDIRI_VA', label: 'Mandiri Virtual Account' },
  { method: 'BNI_VA', label: 'BNI Virtual Account' },
  { method: 'BRI_VA', label: 'BRI Virtual Account' },
  { method: 'CARD', label: 'Credit / Debit Card' },
];

export function LiveChatCheckoutClient({
  currentUserId,
  initialDoctor,
  doctors,
  obatKerasProducts,
  initialType,
  initialProductId,
  lockedSpecialist = false,
  backHref = '/doctors',
}: LiveChatCheckoutClientProps) {
  const router = useRouter();
  const [selectedDoctorId, setSelectedDoctorId] = useState(
    initialDoctor?.id ?? doctors.find((d) => d.availabilityStatus !== 'OFFLINE' && d.availabilityStatus !== 'BUSY')?.id ?? '',
  );
  const [consultType, setConsultType] = useState<ApiConsultationType>(initialType);
  const [triggerProductId, setTriggerProductId] = useState(
    initialProductId || obatKerasProducts[0]?.id || '',
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('QRIS');
  const [wallets, setWallets] = useState<LinkedWalletItem[]>([]);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : '00000000-0000-4000-8000-000000000010',
  );

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [initiated, setInitiated] = useState<InitiateChatResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    void apiRequest<{ wallets: LinkedWalletItem[] }>('/api/account/wallets').then((res) => {
      if (!cancelled && res.ok && res.data?.wallets) {
        setWallets(res.data.wallets);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedDoctor =
    (initialDoctor && initialDoctor.id === selectedDoctorId ? initialDoctor : null) ??
    doctors.find((d) => d.id === selectedDoctorId) ??
    null;

  const showOnline = Boolean(selectedDoctor?.onlineBadgeVisible && selectedDoctor?.availabilityStatus);
  const isBusy = showOnline && selectedDoctor?.availabilityStatus === 'BUSY';
  const isOffline = showOnline && selectedDoctor?.availabilityStatus === 'OFFLINE';
  const isLembur = showOnline && selectedDoctor?.availabilityStatus === 'LEMBUR';
  const isSelf = selectedDoctor?.id === currentUserId;
  const inBreak = Boolean(selectedDoctor?.inBreakWindow);

  const activeQuote = selectedDoctor
    ? consultType === 'OBAT_KERAS_PRODUCT'
      ? selectedDoctor.pricing?.obatKerasConsultation
      : selectedDoctor.pricing?.liveConsultation
    : null;

  const feeIdr = activeQuote
    ? activeQuote.finalFeeIdr
    : selectedDoctor
      ? consultType === 'OBAT_KERAS_PRODUCT'
        ? selectedDoctor.obatKerasChatFeeIdr
        : selectedDoctor.generalChatFeeIdr
      : '0';

  const blockedReason = !selectedDoctor
    ? 'Select a specialist to start a live consultation.'
    : isSelf
      ? 'You cannot initiate a paid consultation with your own doctor account.'
      : isBusy
        ? 'Doctor is currently busy (5/5 active chats). New live consultation payments are temporarily paused.'
        : isOffline
          ? 'This specialist is currently offline and not accepting live consultations.'
          : inBreak
            ? 'New live consultation initiations are paused during the 11:30–13:00 WIB break window.'
            : null;

  const handleOpenConfirm = () => {
    setValidationError(null);
    setApiError(null);
    if (blockedReason) {
      setValidationError(blockedReason);
      return;
    }
    if (consultType === 'OBAT_KERAS_PRODUCT' && !triggerProductId) {
      setValidationError('Select an Obat Keras medicine for the discounted consultation rate.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmInitiate = async () => {
    if (!selectedDoctor) return;
    setSubmitting(true);
    setApiError(null);
    setValidationError(null);

    const payload: Record<string, unknown> = {
      doctorId: selectedDoctor.id,
      consultationType: consultType,
      paymentMethod,
    };
    if (consultType === 'OBAT_KERAS_PRODUCT') {
      payload.triggerProductId = triggerProductId;
    }

    const res = await apiRequest<InitiateChatResponse>('/api/chats/initiate', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    });

    setSubmitting(false);
    setConfirmOpen(false);

    if (!res.ok || !res.data) {
      if (res.status === 422) {
        setValidationError(res.message ?? 'Please check your consultation details.');
      } else {
        setApiError(res.message ?? 'Unable to start this consultation right now.');
      }
      return;
    }

    setInitiated(res.data);
  };

  if (doctors.length === 0 && !initialDoctor) {
    return (
      <div className="mx-auto max-w-[960px] px-4 py-12 sm:px-6">
        <EmptyState
          icon={<Stethoscope className="h-6 w-6" aria-hidden="true" />}
          title="No specialists available"
          description="Our specialist directory is currently unavailable. Please check back shortly."
          action={
            <Link
              href="/doctors"
              className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              Browse Specialists
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1040px] px-4 pb-16 pt-8 sm:px-6 lg:pt-12">
      <Link
        href={selectedDoctor ? `/doctors/${selectedDoctor.id}` : '/doctors'}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>{selectedDoctor ? `Back to ${selectedDoctor.fullName}` : 'Back to Specialists'}</span>
      </Link>

      <div className="mt-4">
        <h1 className="font-display text-[clamp(1.6rem,3vw,2rem)] font-bold tracking-[-0.02em] text-cf-ink">
          Start 15-Minute Specialist Live Consultation
        </h1>
        <p className="mt-1 text-sm text-cf-muted">
          Your paid 15:00 countdown starts strictly when the doctor sends their first reply.
        </p>
      </div>

      {initiated ? (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <PaymentSettlementPanel
              paymentId={initiated.payment.id}
              instruction={initiated.paymentInstruction}
              finalityNotice="Paid Finality: Once payment is completed, live chat consultations cannot be cancelled or refunded in Clinic Fourteens."
              onSettled={(sessionId) => {
                router.push(`/account/chats/${sessionId}`);
              }}
            />
          </div>
          <aside className="space-y-4 lg:col-span-5">
            <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
              <h2 className="font-display text-base font-bold text-cf-ink">Consultation Summary</h2>
              <dl className="mt-3 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-cf-muted">Reference</dt>
                  <dd className="font-mono text-xs font-semibold text-cf-ink tabular-nums">
                    {initiated.session.sessionRef}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-cf-muted">Specialist</dt>
                  <dd className="font-semibold text-cf-ink">{initiated.session.doctorName}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-cf-muted">Rate</dt>
                  <dd className="font-mono font-bold text-cf-ink tabular-nums">
                    {formatIdr(initiated.session.feeIdr)}
                  </dd>
                </div>
              </dl>
              <div className="mt-4 flex items-center gap-2 text-xs text-cf-muted">
                <Link
                  href={`/account/chats/${initiated.session.id}`}
                  className="font-semibold text-cf-navy underline hover:text-cf-ink"
                >
                  Open session room / cancel unpaid
                </Link>
              </div>
            </div>
          </aside>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            {/* Specialist Selector / Card */}
            <section
              aria-labelledby="selected-doctor-heading"
              className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="selected-doctor-heading" className="font-display text-base font-bold text-cf-ink">
                  Selected Specialist
                </h2>
                {selectedDoctor && showOnline ? (
                  <DoctorStatusBadge
                    status={selectedDoctor.availabilityStatus}
                    activeChatCount={selectedDoctor.activeChatCount}
                    maxActiveChats={selectedDoctor.maxActiveChats}
                  />
                ) : null}
              </div>

              {lockedSpecialist && selectedDoctor ? (
                <div className="mt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-cf-border bg-cf-cyan/35 p-3.5 text-xs">
                    <div>
                      <p className="font-display text-sm font-semibold text-cf-ink">
                        {selectedDoctor.fullName}
                      </p>
                      <p className="mt-0.5 text-cf-muted">{selectedDoctor.specialization.name}</p>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-cf-navy tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                        STR/SIP Verified
                      </span>
                      {showOnline && typeof selectedDoctor.activeChatCount === 'number' ? (
                        <span>
                          Active chats {selectedDoctor.activeChatCount}/{selectedDoctor.maxActiveChats}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <Link
                    href={backHref}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-cf-navy transition-colors hover:text-cf-ink"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Choose a different doctor</span>
                  </Link>
                </div>
              ) : (
                <>
                  <div className="mt-3">
                    <label htmlFor="doctor-select" className="sr-only">
                      Choose specialist
                    </label>
                    <select
                      id="doctor-select"
                      value={selectedDoctorId}
                      onChange={(e) => setSelectedDoctorId(e.target.value)}
                      className="w-full rounded-md border border-cf-border-strong bg-white px-3 py-2.5 text-sm font-medium text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                    >
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.fullName} — {d.specialization.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedDoctor ? (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-cf-border bg-cf-cyan/35 p-3.5 text-xs">
                      <div>
                        <p className="font-semibold text-cf-ink">{selectedDoctor.fullName}</p>
                        <p className="text-cf-muted">{selectedDoctor.specialization.name}</p>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-cf-navy tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                          STR/SIP Verified
                        </span>
                        {showOnline && typeof selectedDoctor.activeChatCount === 'number' ? (
                          <span>
                            Active chats {selectedDoctor.activeChatCount}/{selectedDoctor.maxActiveChats}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </>
              )}

              {isLembur ? (
                <div
                  role="note"
                  className="mt-3 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber"
                >
                  <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Online (Lembur): Outside 09:00–16:00 WIB hours. Standard normal consultation fee
                    applies with zero overtime surcharge.
                  </span>
                </div>
              ) : null}

              {blockedReason ? (
                <div className="mt-3">
                  <ValidationErrorBanner message={blockedReason} />
                </div>
              ) : null}
            </section>

            {/* Consultation Type */}
            <section
              aria-labelledby="consult-type-heading"
              className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
            >
              <h2 id="consult-type-heading" className="font-display text-base font-bold text-cf-ink">
                Consultation Type
              </h2>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  aria-pressed={consultType === 'GENERAL_SPECIALIST'}
                  onClick={() => setConsultType('GENERAL_SPECIALIST')}
                  className={`rounded-lg border p-4 text-left transition-colors duration-micro ${
                    consultType === 'GENERAL_SPECIALIST'
                      ? 'border-cf-navy bg-cf-cyan/50'
                      : 'border-cf-border-strong bg-white hover:bg-cf-cyan/25'
                  }`}
                >
                  <p className="font-display text-sm font-bold text-cf-ink">Live Consultation</p>
                  <p className="mt-0.5 text-xs text-cf-muted">15-min live clinical consultation</p>
                  {selectedDoctor ? (
                    <div className="mt-2 text-sm">
                      <FeeDiscountDisplay
                        quote={selectedDoctor.pricing?.liveConsultation}
                        fallbackFeeIdr={selectedDoctor.generalChatFeeIdr}
                        emphasize
                      />
                    </div>
                  ) : null}
                </button>

                <button
                  type="button"
                  aria-pressed={consultType === 'OBAT_KERAS_PRODUCT'}
                  onClick={() => setConsultType('OBAT_KERAS_PRODUCT')}
                  className={`rounded-lg border p-4 text-left transition-colors duration-micro ${
                    consultType === 'OBAT_KERAS_PRODUCT'
                      ? 'border-cf-navy bg-cf-cyan/50'
                      : 'border-cf-border-strong bg-white hover:bg-cf-cyan/25'
                  }`}
                >
                  <p className="font-display text-sm font-bold text-cf-ink">
                    Obat Keras Consultation
                  </p>
                  <p className="mt-0.5 text-xs text-cf-muted">Lower fee linked to prescription medicine</p>
                  {selectedDoctor ? (
                    <div className="mt-2 text-sm">
                      <FeeDiscountDisplay
                        quote={selectedDoctor.pricing?.obatKerasConsultation}
                        fallbackFeeIdr={selectedDoctor.obatKerasChatFeeIdr}
                        emphasize
                      />
                    </div>
                  ) : null}
                </button>
              </div>

              {consultType === 'OBAT_KERAS_PRODUCT' ? (
                <div className="mt-4">
                  <label
                    htmlFor="trigger-product-select"
                    className="block text-xs font-semibold text-cf-ink"
                  >
                    Linked Obat Keras Medicine
                  </label>
                  <select
                    id="trigger-product-select"
                    value={triggerProductId}
                    onChange={(e) => setTriggerProductId(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                  >
                    {obatKerasProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </section>

            {/* Payment Method (ZERO coupon input shown) */}
            <section
              aria-labelledby="payment-method-heading"
              className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
            >
              <h2 id="payment-method-heading" className="font-display text-base font-bold text-cf-ink">
                Payment Method
              </h2>

              <div
                role="note"
                className="mt-3 flex items-center gap-2 rounded-md border border-cf-border bg-white px-3.5 py-2.5 text-xs text-cf-muted"
              >
                <TicketX className="h-4 w-4 shrink-0 text-cf-navy" aria-hidden="true" />
                <span>
                  Coupons are valid for OTC pharmacy orders only and do not apply to live chat
                  consultations.
                </span>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {wallets.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    aria-pressed={paymentMethod === w.provider}
                    onClick={() => setPaymentMethod(w.provider)}
                    className={`flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors duration-micro ${
                      paymentMethod === w.provider
                        ? 'border-cf-navy bg-cf-cyan/50'
                        : 'border-cf-border-strong bg-white hover:bg-cf-cyan/25'
                    }`}
                  >
                    <ProviderLogoSlot provider={w.provider} width={68} height={32} />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-cf-ink">{w.provider}</p>
                      <p className="font-mono text-[11px] text-cf-muted tabular-nums">
                        {w.maskedPhone}
                      </p>
                    </div>
                  </button>
                ))}

                {STANDARD_METHODS.map((item) => (
                  <button
                    key={item.method}
                    type="button"
                    aria-pressed={paymentMethod === item.method}
                    onClick={() => setPaymentMethod(item.method)}
                    className={`flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors duration-micro ${
                      paymentMethod === item.method
                        ? 'border-cf-navy bg-cf-cyan/50'
                        : 'border-cf-border-strong bg-white hover:bg-cf-cyan/25'
                    }`}
                  >
                    <ProviderLogoSlot provider={item.method} width={68} height={32} />
                    <span className="text-xs font-semibold text-cf-ink">{item.label}</span>
                  </button>
                ))}
              </div>
            </section>
          </div>

          {/* Right Order Summary */}
          <aside className="space-y-4 lg:col-span-5">
            <div className="sticky top-24 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
              <h2 className="font-display text-base font-bold text-cf-ink">Fee Summary</h2>

              <dl className="mt-4 space-y-2.5 border-b border-cf-border pb-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-cf-muted">Active Duration</dt>
                  <dd className="font-mono font-semibold text-cf-ink tabular-nums">15:00 min</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-cf-muted">Consultation Type</dt>
                  <dd className="text-xs font-semibold text-cf-navy">
                    {consultType === 'OBAT_KERAS_PRODUCT'
                      ? 'Obat Keras (Discounted)'
                      : 'General Specialist'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-cf-muted">Overtime Surcharge</dt>
                  <dd className="font-mono text-xs font-semibold text-[#15803D] tabular-nums">
                    Rp 0
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2">
                  <dt className="font-display text-base font-bold text-cf-ink">Total Fee</dt>
                  <dd
                    data-testid="live-chat-total-fee"
                    className="font-mono text-xl font-bold text-cf-ink tabular-nums"
                  >
                    {formatIdr(feeIdr)}
                  </dd>
                </div>
              </dl>

              <div
                role="note"
                className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Once payment is completed, live chat consultations cannot be cancelled or refunded
                  in Clinic Fourteens.
                </span>
              </div>

              <div className="mt-3 flex items-start gap-2 text-xs text-cf-muted">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cf-navy" aria-hidden="true" />
                <span>
                  Timer starts only after the doctor sends their first reply. You never lose paid
                  minutes while waiting.
                </span>
              </div>

              {validationError ? (
                <div className="mt-3">
                  <ValidationErrorBanner message={validationError} />
                </div>
              ) : null}
              {apiError ? (
                <div className="mt-3">
                  <ApiErrorBanner title="Could not initiate live chat" message={apiError} />
                </div>
              ) : null}

              <button
                type="button"
                disabled={Boolean(blockedReason) || submitting}
                onClick={handleOpenConfirm}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-pill bg-[#15803D] px-5 py-3 text-sm font-semibold text-white transition-colors duration-micro hover:bg-[#14532D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
              >
                <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
                <span>Proceed to Live Consultation Payment</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      <CrudConfirmModal
        open={confirmOpen}
        mode="paid-finality"
        title="Confirm Paid Live Consultation"
        description={`Start a 15-minute live consultation with ${selectedDoctor?.fullName ?? 'the selected specialist'}.`}
        impactSummary={[
          `Type: ${consultType === 'OBAT_KERAS_PRODUCT' ? 'Obat Keras Consultation' : 'Live Consultation'}`,
          `Exact Fee: ${formatIdr(feeIdr)} (normal fee, zero overtime surcharge)`,
          'Duration: 15:00 starting strictly on the doctor’s first reply',
          'Coupons do not apply to live consultations',
        ]}
        cautionNotice="Once payment is completed, live consultations cannot be cancelled or refunded in Clinic Fourteens."
        confirmLabel="Confirm & Continue to Payment"
        loading={submitting}
        onConfirm={handleConfirmInitiate}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
