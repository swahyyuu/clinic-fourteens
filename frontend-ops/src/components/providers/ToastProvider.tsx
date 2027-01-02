'use client';

import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastOptions {
  variant: ToastVariant;
  title: string;
  description?: string;
  durationMs?: number;
}

export interface ToastItem extends ToastOptions {
  id: string;
  durationMs: number;
}

export interface ToastContextValue {
  toast: (options: ToastOptions) => string;
  success: (title: string, description?: string) => string;
  error: (title: string, description?: string) => string;
  info: (title: string, description?: string) => string;
  warning: (title: string, description?: string) => string;
  dismiss: (id: string) => void;
  dismissAll: () => void;
}

const MAX_VISIBLE_TOASTS = 4;
const DEFAULT_TOAST_DURATION_MS = 4000;

const NOOP_TOAST_CTX: ToastContextValue = {
  toast: () => '',
  success: () => '',
  error: () => '',
  info: () => '',
  warning: () => '',
  dismiss: () => undefined,
  dismissAll: () => undefined,
};

const ToastContext = createContext<ToastContextValue>(NOOP_TOAST_CTX);

function ToastCard({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const remainingRef = useRef(item.durationMs);
  const startedAtRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    if (item.durationMs <= 0 || remainingRef.current <= 0) return;
    clearTimer();
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(() => {
      onDismiss(item.id);
    }, remainingRef.current);
  }, [clearTimer, item.durationMs, item.id, onDismiss]);

  const pauseTimer = useCallback(() => {
    if (timerRef.current === null || startedAtRef.current === null) return;
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    startedAtRef.current = null;
    clearTimer();
  }, [clearTimer]);

  useEffect(() => {
    startTimer();
    return clearTimer;
  }, [clearTimer, startTimer]);

  const palette =
    item.variant === 'success'
      ? {
          box: 'border-[#86EFAC] bg-[#DCFCE7] text-[#14532D]',
          icon: <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />,
        }
      : item.variant === 'error'
        ? {
            box: 'border-[#FECACA] bg-[#FEE2E2] text-[#7F1D1D]',
            icon: <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />,
          }
        : item.variant === 'warning'
          ? {
              box: 'border-[#F5C690] bg-cf-apricot text-cf-umber',
              icon: <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-cf-umber" aria-hidden="true" />,
            }
          : {
              box: 'border-cf-border-strong bg-cf-cyan text-cf-navy',
              icon: <Info className="mt-0.5 h-4 w-4 shrink-0 text-cf-navy" aria-hidden="true" />,
            };

  return (
    <div
      role={item.variant === 'error' ? 'alert' : 'status'}
      aria-live={item.variant === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
      data-testid="cf-toast"
      data-toast-variant={item.variant}
      onMouseEnter={pauseTimer}
      onMouseLeave={startTimer}
      onFocus={pauseTimer}
      onBlur={startTimer}
      className={`cf-toast-enter pointer-events-auto flex w-full items-start gap-2.5 rounded-lg border px-3.5 py-3 shadow-modal ${palette.box}`}
    >
      {palette.icon}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold leading-snug">{item.title}</p>
        {item.description ? (
          <p className="mt-0.5 text-[11px] leading-relaxed opacity-90">{item.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Dismiss notification"
        data-testid="cf-toast-close"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-75 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seqRef = useRef(0);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    setItems([]);
  }, []);

  const toast = useCallback((options: ToastOptions): string => {
    seqRef.current += 1;
    const id = `cf-toast-${seqRef.current}`;
    const next: ToastItem = {
      id,
      variant: options.variant,
      title: options.title,
      description: options.description,
      durationMs: options.durationMs ?? DEFAULT_TOAST_DURATION_MS,
    };
    setItems((prev) => [...prev, next].slice(-MAX_VISIBLE_TOASTS));
    return id;
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      toast,
      success: (title, description) => toast({ variant: 'success', title, description }),
      error: (title, description) => toast({ variant: 'error', title, description }),
      info: (title, description) => toast({ variant: 'info', title, description }),
      warning: (title, description) => toast({ variant: 'warning', title, description }),
      dismiss,
      dismissAll,
    }),
    [dismiss, dismissAll, toast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-label="Toast notifications"
        data-testid="cf-toast-region"
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2.5"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
