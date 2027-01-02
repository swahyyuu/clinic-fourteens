'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

const MAX_STAGGER_INDEX = 5;
const STAGGER_STEP_MS = 40;

interface ScrollReveal3DProps {
  children: ReactNode;
  index?: number;
  className?: string;
}

export function ScrollReveal3D({ children, index = 0, className = '' }: ScrollReveal3DProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const shouldRevealImmediately =
      typeof window === 'undefined' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      typeof IntersectionObserver === 'undefined';

    if (shouldRevealImmediately) {
      setVisible(true);
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.top <= window.innerHeight + 140 || rect.bottom <= 0) {
      setVisible(true);
      return;
    }

    const reveal = () => setVisible(true);

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            reveal();
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.05, rootMargin: '0px 0px 140px 0px' },
    );

    observer.observe(el);

    const onScroll = () => {
      const r = el.getBoundingClientRect();
      if (r.top <= window.innerHeight + 140 || r.bottom <= 0) {
        reveal();
        observer.disconnect();
      }
    };
    const onBeforePrint = () => {
      reveal();
      observer.disconnect();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('beforeprint', onBeforePrint);

    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('beforeprint', onBeforePrint);
    };
  }, []);

  const delayMs = Math.min(Math.max(index, 0), MAX_STAGGER_INDEX) * STAGGER_STEP_MS;

  return (
    <div
      ref={ref}
      className={`cf-reveal-3d${visible ? ' cf-reveal-3d--visible' : ''} ${className}`}
      style={{ transitionDelay: visible ? `${delayMs}ms` : '0ms' }}
    >
      {children}
    </div>
  );
}
