'use client';

import { CheckCircle2, HeartHandshake, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useEffect, useId, useRef } from 'react';

export interface FeedbackPopupAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface FeedbackPopupDetailRow {
  label: string;
  value: string;
  mono?: boolean;
}

export interface FeedbackPopupModalProps {
  open: boolean;
  variant?: 'thank-you' | 'success';
  title: string;
  description: string;
  details?: FeedbackPopupDetailRow[];
  primaryAction?: FeedbackPopupAction;
  secondaryAction?: FeedbackPopupAction;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function FeedbackPopupModal({
  open,
  variant = 'success',
  title,
  description,
  details,
  primaryAction,
  secondaryAction,
  onClose,
}: FeedbackPopupModalProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      const firstFocusable = dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (firstFocusable) {
        firstFocusable.focus();
      } else {
        dialogRef.current?.focus();
      }
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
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
  }, [open, onClose]);

  const isThankYou = variant === 'thank-you';

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="feedback-popup-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              onClose();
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
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-md rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    isThankYou ? 'bg-cf-cyan text-cf-navy' : 'bg-[#DCFCE7] text-[#15803D]'
                  }`}
                >
                  {isThankYou ? (
                    <HeartHandshake className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  )}
                </span>
                <h2 id={titleId} className="font-display text-lg font-bold text-cf-ink">
                  {title}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="rounded-md p-1 text-cf-muted transition-colors duration-micro hover:bg-cf-cyan hover:text-cf-navy"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p id={descId} className="mt-3 text-sm leading-relaxed text-cf-muted">
              {description}
            </p>

            {details && details.length > 0 ? (
              <dl className="mt-4 space-y-2 rounded-md border border-cf-border bg-white px-4 py-3 text-xs">
                {details.map((row) => (
                  <div key={`${row.label}-${row.value}`} className="flex items-center justify-between gap-3">
                    <dt className="text-cf-muted">{row.label}</dt>
                    <dd
                      className={`text-right font-semibold text-cf-ink ${
                        row.mono ? 'font-mono tabular-nums' : ''
                      }`}
                    >
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}

            <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              {secondaryAction ? (
                secondaryAction.href ? (
                  <Link
                    href={secondaryAction.href}
                    onClick={() => {
                      secondaryAction.onClick?.();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-sm font-semibold text-cf-navy no-underline transition-colors duration-micro hover:bg-cf-cyan/40 hover:no-underline"
                  >
                    {secondaryAction.label}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      secondaryAction.onClick?.();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/40"
                  >
                    {secondaryAction.label}
                  </button>
                )
              ) : null}

              {primaryAction ? (
                primaryAction.href ? (
                  <Link
                    href={primaryAction.href}
                    onClick={() => {
                      primaryAction.onClick?.();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy no-underline transition-colors duration-micro hover:bg-cf-sky-hover hover:no-underline"
                  >
                    {primaryAction.label}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      primaryAction.onClick?.();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
                  >
                    {primaryAction.label}
                  </button>
                )
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center justify-center rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
                >
                  Done
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
