'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import { Check, CheckCircle2, Copy, CreditCard, Loader2, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { PaymentInstruction } from '@/lib/pharmacy-api';

interface PaymentSettlementPanelProps {
  paymentId: string;
  instruction: PaymentInstruction;
  finalityNotice?: string;
  onSettled: (targetId: string, targetRef: string) => void;
}

export function PaymentSettlementPanel({
  paymentId,
  instruction,
  finalityNotice,
  onSettled,
}: PaymentSettlementPanelProps) {
  const [confirmKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : '00000000-0000-4000-8000-000000000001',
  );
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Card inputs live strictly in component state — never persisted or logged
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');

  const handleCopyVa = async () => {
    if (!instruction.vaNumber) return;
    try {
      await navigator.clipboard.writeText(instruction.vaNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleConfirm = async () => {
    setError(null);
    setBusy(true);

    const payload =
      instruction.kind === 'CARD'
        ? JSON.stringify({ cardNumber, cardExpiry, cardCvv })
        : undefined;

    const res = await apiRequest<{
      confirmed: boolean;
      orderId?: string;
      orderRef?: string;
      sessionId?: string;
      sessionRef?: string;
    }>(`/api/payments/${paymentId}/confirm`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': confirmKey,
      },
      body: payload,
    });
    setBusy(false);

    if (!res.ok || !res.data) {
      setError(res.message ?? 'Payment confirmation could not be completed.');
      return;
    }

    setCardNumber('');
    setCardExpiry('');
    setCardCvv('');
    onSettled(
      res.data.sessionId ?? res.data.orderId ?? '',
      res.data.sessionRef ?? res.data.orderRef ?? instruction.orderRef,
    );
  };

  return (
    <section
      aria-label="Payment settlement"
      className="rounded-lg border border-cf-border-strong bg-cf-surface p-5 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cf-border pb-3">
        <div className="flex items-center gap-2.5">
          <ProviderLogoSlot provider={instruction.method} width={56} height={28} />
          <div>
            <h2 className="font-display text-base font-bold text-cf-ink">
              {instruction.providerLabel}
            </h2>
            <p className="font-mono text-xs text-cf-muted tabular-nums">
              Ref: {instruction.orderRef}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[11px] font-medium text-cf-muted">Amount Due</p>
          <p className="font-mono text-lg font-bold text-cf-ink tabular-nums">
            {formatIdr(instruction.amountIdr)}
          </p>
        </div>
      </div>

      <p className="mt-3 text-sm text-cf-muted">{instruction.instructions}</p>

      {instruction.kind === 'QRIS' && instruction.qrMatrix ? (
        <div className="mt-4 flex flex-col items-center rounded-lg border border-cf-border bg-white p-4">
          <svg
            role="img"
            aria-label={`QRIS payment code for order ${instruction.orderRef}`}
            viewBox={`0 0 ${instruction.qrMatrix.length + 2} ${instruction.qrMatrix.length + 2}`}
            className="h-44 w-44 rounded-sm border border-cf-border bg-white p-1"
          >
            <rect width="100%" height="100%" fill="#FFFFFF" />
            {instruction.qrMatrix.map((row, r) =>
              row.map((cell, c) =>
                cell === 1 ? (
                  <rect key={`${r}-${c}`} x={c + 1} y={r + 1} width="1" height="1" fill="#0F2942" />
                ) : null,
              ),
            )}
          </svg>
          <p className="mt-2 font-mono text-[11px] text-cf-muted">
            Standard QRIS · Clinic Fourteens Pharmacy
          </p>
        </div>
      ) : null}

      {instruction.kind === 'BANK_VA' && instruction.vaNumber ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cf-border bg-white p-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
              Virtual Account Number
            </p>
            <p
              data-testid="va-number-display"
              className="mt-0.5 font-mono text-lg font-bold tracking-wider text-cf-ink tabular-nums"
            >
              {instruction.vaNumber}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyVa()}
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-surface px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy VA</span>
              </>
            )}
          </button>
        </div>
      ) : null}

      {instruction.kind === 'CARD' ? (
        <div className="mt-4 grid grid-cols-1 gap-3 rounded-lg border border-cf-border bg-white p-4 sm:grid-cols-6">
          <div className="sm:col-span-6">
            <label htmlFor="card-number" className="block text-xs font-semibold text-cf-ink">
              Card Number
            </label>
            <div className="relative mt-1">
              <CreditCard
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
                aria-hidden="true"
              />
              <input
                id="card-number"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="4111 1111 1111 1111"
                value={cardNumber}
                onChange={(e) => setCardNumber(e.target.value)}
                className="w-full rounded-md border border-cf-border-strong bg-cf-surface py-2 pl-9 pr-3 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="card-expiry" className="block text-xs font-semibold text-cf-ink">
              Expiry (MM/YY)
            </label>
            <input
              id="card-expiry"
              type="text"
              autoComplete="off"
              placeholder="12/29"
              maxLength={5}
              value={cardExpiry}
              onChange={(e) => setCardExpiry(e.target.value)}
              className="mt-1 w-full rounded-md border border-cf-border-strong bg-cf-surface px-3 py-2 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="card-cvv" className="block text-xs font-semibold text-cf-ink">
              CVV
            </label>
            <input
              id="card-cvv"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              placeholder="123"
              maxLength={4}
              value={cardCvv}
              onChange={(e) => setCardCvv(e.target.value)}
              className="mt-1 w-full rounded-md border border-cf-border-strong bg-cf-surface px-3 py-2 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>
        </div>
      ) : null}

      <div
        role="note"
        className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium text-cf-umber"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {finalityNotice ??
            'Paid Finality: Once payment is completed, orders cannot be cancelled or refunded in Clinic Fourteens.'}
        </span>
      </div>

      {error ? (
        <div className="mt-3">
          <ValidationErrorBanner message={error} />
        </div>
      ) : null}

      <button
        type="button"
        disabled={busy}
        onClick={() => void handleConfirm()}
        className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover disabled:opacity-50"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        )}
        <span>Complete Payment</span>
      </button>
    </section>
  );
}
