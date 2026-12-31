'use client';

import { ArrowRight, Check, Loader2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export interface SwipeToConfirmProps {
  label?: string;
  loadingLabel?: string;
  completedLabel?: string;
  ariaLabel?: string;
  disabled?: boolean;
  disabledReason?: string | null;
  isSubmitting?: boolean;
  resetSignal?: number;
  thresholdPercent?: number;
  onConfirm: () => void | Promise<void>;
}

const TRACK_PADDING_PX = 4;

export function SwipeToConfirm({
  label = 'Swipe to Place Order & Pay',
  loadingLabel = 'Placing your order...',
  completedLabel = 'Confirmed',
  ariaLabel = 'Swipe right to Place Order & Pay',
  disabled = false,
  disabledReason = null,
  isSubmitting = false,
  resetSignal = 0,
  thresholdPercent = 90,
  onConfirm,
}: SwipeToConfirmProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const dragStartXRef = useRef(0);
  const startProgressRef = useRef(0);
  const triggeredRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);

  const [progress, setProgress] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [maxTravelPx, setMaxTravelPx] = useState(200);

  const locked = disabled || isSubmitting;

  const measureMaxTravel = useCallback(() => {
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!track || !thumb) return 200;
    const trackWidth = track.getBoundingClientRect().width;
    const thumbWidth = thumb.getBoundingClientRect().width || 44;
    const travel = Math.max(1, trackWidth - thumbWidth - TRACK_PADDING_PX * 2);
    setMaxTravelPx(travel);
    return travel;
  }, []);

  useEffect(() => {
    measureMaxTravel();
    const onResize = () => measureMaxTravel();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [measureMaxTravel]);

  useEffect(() => {
    if (resetSignal > 0) {
      triggeredRef.current = false;
      draggingRef.current = false;
      setIsDragging(false);
      setProgress(0);
    }
  }, [resetSignal]);

  const fireConfirmOnce = useCallback(() => {
    if (triggeredRef.current || locked) return;
    triggeredRef.current = true;
    draggingRef.current = false;
    setIsDragging(false);
    setProgress(100);
    void onConfirm();
  }, [locked, onConfirm]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (locked || triggeredRef.current || event.button !== 0) return;
    measureMaxTravel();
    draggingRef.current = true;
    setIsDragging(true);
    dragStartXRef.current = event.clientX;
    startProgressRef.current = progress;
    pointerIdRef.current = event.pointerId;
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failure in synthetic test environments
      }
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || locked || triggeredRef.current) return;
    const travel = measureMaxTravel();
    const deltaPx = event.clientX - dragStartXRef.current;
    const nextPct = Math.max(
      0,
      Math.min(100, startProgressRef.current + (deltaPx / travel) * 100),
    );
    setProgress(Math.round(nextPct));
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    if (
      pointerIdRef.current !== null &&
      typeof event.currentTarget.releasePointerCapture === 'function'
    ) {
      try {
        event.currentTarget.releasePointerCapture(pointerIdRef.current);
      } catch {
        // Ignore release failure if not captured
      }
    }
    pointerIdRef.current = null;

    const travel = measureMaxTravel();
    const deltaPx = event.clientX - dragStartXRef.current;
    const finalPct = Math.max(
      0,
      Math.min(100, startProgressRef.current + (deltaPx / travel) * 100),
    );

    if (finalPct >= thresholdPercent) {
      fireConfirmOnce();
    } else {
      setProgress(0);
    }
  };

  const cancelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    if (
      pointerIdRef.current !== null &&
      typeof event.currentTarget.releasePointerCapture === 'function'
    ) {
      try {
        event.currentTarget.releasePointerCapture(pointerIdRef.current);
      } catch {
        // Ignore release failure if not captured
      }
    }
    pointerIdRef.current = null;
    setProgress(0);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (locked || triggeredRef.current) return;
    let next = progress;
    switch (event.key) {
      case 'ArrowRight':
        next = Math.min(100, progress + 10);
        break;
      case 'PageUp':
        next = Math.min(100, progress + 25);
        break;
      case 'ArrowLeft':
        next = Math.max(0, progress - 10);
        break;
      case 'PageDown':
        next = Math.max(0, progress - 25);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 100;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (next >= thresholdPercent) {
      fireConfirmOnce();
    } else {
      setProgress(next);
    }
  };

  const translateX = (Math.max(0, Math.min(100, progress)) / 100) * maxTravelPx;
  const displayLabel = isSubmitting
    ? loadingLabel
    : progress >= 100
      ? completedLabel
      : label;

  return (
    <div className="w-full space-y-2">
      {disabled && disabledReason ? (
        <p role="note" className="text-xs font-medium text-cf-umber">
          {disabledReason}
        </p>
      ) : null}

      <div
        ref={trackRef}
        data-testid="swipe-to-confirm-track"
        className={`relative h-[52px] w-full select-none overflow-hidden rounded-pill border p-1 ${
          disabled
            ? 'border-cf-border bg-slate-200 text-slate-600'
            : isSubmitting
              ? 'border-cf-navy/20 bg-cf-cyan text-cf-navy'
              : 'border-cf-navy/25 bg-cf-sky text-cf-navy shadow-card'
        }`}
      >
        {/* Filled progress wash */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 origin-left bg-[#AEDBFF]"
          style={{
            width: '100%',
            transform: `scaleX(${Math.max(0, Math.min(1, progress / 100))})`,
            transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />

        {/* Track label */}
        <div className="pointer-events-none relative z-[1] flex h-full w-full items-center justify-center px-12 text-center text-xs font-semibold sm:text-sm">
          <span
            className="truncate"
            style={{
              opacity: isSubmitting || progress >= 100 ? 1 : Math.max(0.25, 1 - progress / 100),
            }}
          >
            {displayLabel}
          </span>
        </div>

        {/* Draggable & keyboard-accessible thumb */}
        <div
          ref={thumbRef}
          role="slider"
          tabIndex={locked ? -1 : 0}
          aria-label={ariaLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          aria-valuetext={
            isSubmitting
              ? loadingLabel
              : progress >= 100
                ? completedLabel
                : `${progress}% — press End or drag right to confirm`
          }
          aria-disabled={locked}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={cancelDrag}
          onKeyDown={handleKeyDown}
          style={{
            transform: `translate3d(${translateX}px, 0, 0)`,
            transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
            touchAction: 'none',
          }}
          className={`absolute left-1 top-1 z-[2] inline-flex h-[42px] w-[42px] items-center justify-center rounded-full shadow-card focus:outline-none focus:ring-2 focus:ring-cf-navy focus:ring-offset-1 ${
            disabled
              ? 'cursor-not-allowed bg-slate-300 text-slate-600'
              : isSubmitting
                ? 'cursor-wait bg-cf-navy text-white'
                : 'cursor-grab bg-cf-navy text-white active:cursor-grabbing'
          }`}
        >
          {isSubmitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : progress >= 100 ? (
            <Check className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          )}
        </div>
      </div>

      {!disabled && !isSubmitting ? (
        <p className="text-center text-[11px] text-cf-muted">
          Slide right to at least {thresholdPercent}% (or focus the handle and press{' '}
          <kbd className="rounded border border-cf-border-strong bg-white px-1 py-0.5 font-mono text-[10px]">
            End
          </kbd>
          ) to confirm.
        </p>
      ) : null}
    </div>
  );
}
