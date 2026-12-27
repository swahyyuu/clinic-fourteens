'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

const MAX_STAGGER_INDEX = 5;
const STAGGER_STEP_MS = 35;

interface ScrollRevealProps {
  children: ReactNode;
  index?: number;
  className?: string;
}

export function ScrollReveal({ children, index = 0, className = '' }: ScrollRevealProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (
      typeof window === 'undefined' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      typeof IntersectionObserver === 'undefined' ||
      el.getBoundingClientRect().top < window.innerHeight + 120
    ) {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.01, rootMargin: '0px 0px 120px 0px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const delayMs = Math.min(Math.max(index, 0), MAX_STAGGER_INDEX) * STAGGER_STEP_MS;

  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(12px)',
        transition: `opacity var(--dur-base) var(--ease-clinical) ${delayMs}ms, transform var(--dur-base) var(--ease-clinical) ${delayMs}ms`,
      }}
    >
      {children}
    </div>
  );
}
