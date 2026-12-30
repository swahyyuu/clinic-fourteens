'use client';

import { AlertTriangle, Loader2, ShieldAlert, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export type CrudConfirmMode = 'routine' | 'customer' | 'paid-finality' | 'clinical' | 'pii' | 'destructive';

export interface CrudConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  mode?: CrudConfirmMode;
  impactSummary?: string[];
  cautionNotice?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  requireTypedPhrase?: string;
  loading?: boolean;
  children?: ReactNode;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

const DEFAULT_CAUTION: Partial<Record<CrudConfirmMode, string>> = {
  'paid-finality':
    'Once payment is completed, transactions cannot be cancelled or refunded in Clinic Fourteens.',
  clinical:
    'This clinical action is signed and recorded permanently in the immutable audit trail.',
  pii: 'Single-record personal data access is logged immutably with your reason code and viewer identity.',
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CrudConfirmModal({
  open,
  title,
  description,
  mode = 'customer',
  impactSummary,
  cautionNotice,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  requireTypedPhrase,
  loading = false,
  children,
  onConfirm,
  onCancel,
}: CrudConfirmModalProps) {
  const titleId = useId();
  const descId = useId();
  const inputId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const [typedValue, setTypedValue] = useState('');

  const normalizedPhrase = requireTypedPhrase?.trim().toUpperCase();
  const phraseMatched = !normalizedPhrase || typedValue.trim() === normalizedPhrase;
  const confirmDisabled = loading || !phraseMatched;
  const notice = cautionNotice ?? DEFAULT_CAUTION[mode];
  const isDestructive = mode === 'destructive';
  const showCautionBanner = Boolean(notice);

  useEffect(() => {
    if (!open) {
      setTypedValue('');
      return;
    }

    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      if (normalizedPhrase && inputRef.current) {
        inputRef.current.focus();
      } else if (confirmBtnRef.current && !confirmBtnRef.current.disabled) {
        confirmBtnRef.current.focus();
      } else {
        dialogRef.current?.focus();
      }
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loading) {
        event.preventDefault();
        onCancel();
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const nodes = dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (nodes.length === 0) return;
        const first = nodes[0]!;
        const last = nodes[nodes.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      prevFocusRef.current?.focus();
    };
  }, [open, loading, normalizedPhrase, onCancel]);

  const confirmClass = isDestructive
    ? 'bg-cf-danger text-white hover:bg-[#B91C1C]'
    : showCautionBanner
      ? 'bg-cf-apricot text-cf-umber hover:bg-cf-apricot-hover'
      : 'bg-cf-sky text-cf-navy hover:bg-cf-sky-hover';

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="crud-confirm-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !loading) {
              onCancel();
            }
          }}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-md rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {isDestructive ? (
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#FEE2E2] text-cf-danger">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  </span>
                ) : showCautionBanner ? (
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cf-apricot text-cf-umber">
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  </span>
                ) : null}
                <h2 id={titleId} className="font-display text-lg font-bold text-cf-ink">
                  {title}
                </h2>
              </div>
              <button
                type="button"
                onClick={onCancel}
                disabled={loading}
                aria-label="Close confirmation dialog"
                className="rounded-md p-1 text-cf-muted transition-colors duration-micro hover:bg-cf-cyan hover:text-cf-navy disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p id={descId} className="mt-3 text-sm leading-relaxed text-cf-muted">
              {description}
            </p>

            {showCautionBanner ? (
              <div
                role="note"
                className="mt-4 flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3.5 py-2.5 text-xs font-medium leading-relaxed text-cf-umber"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{notice}</span>
              </div>
            ) : null}

            {impactSummary && impactSummary.length > 0 ? (
              <ul className="mt-4 space-y-1.5 rounded-md border border-cf-border bg-white/80 px-3.5 py-2.5 text-xs text-cf-ink">
                {impactSummary.map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cf-navy/40" aria-hidden="true" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            {normalizedPhrase ? (
              <div className="mt-4">
                <label htmlFor={inputId} className="block text-xs font-semibold text-cf-ink">
                  Type <span className="font-mono font-bold text-cf-navy">{normalizedPhrase}</span> to confirm
                </label>
                <input
                  ref={inputRef}
                  id={inputId}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={loading}
                  value={typedValue}
                  onChange={(event) => setTypedValue(event.target.value.toUpperCase())}
                  placeholder={normalizedPhrase}
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-sm uppercase tracking-wider text-cf-ink placeholder:text-cf-muted/60 focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky disabled:opacity-60"
                />
              </div>
            ) : null}

            {children ? <div className="mt-4">{children}</div> : null}

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                disabled={loading}
                className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-sm font-medium text-cf-ink transition-colors duration-micro hover:bg-cf-cyan/40 disabled:opacity-50"
              >
                {cancelLabel}
              </button>
              <button
                ref={confirmBtnRef}
                type="button"
                onClick={() => void onConfirm()}
                disabled={confirmDisabled}
                className={`inline-flex items-center justify-center gap-2 rounded-pill px-5 py-2 text-sm font-semibold transition-colors duration-micro disabled:cursor-not-allowed disabled:opacity-50 ${confirmClass}`}
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                <span>{confirmLabel}</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
