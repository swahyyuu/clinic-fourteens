'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

interface LazySectionProps {
  children: ReactNode;
  fallback: ReactNode;
  anchorId?: string;
  className?: string;
  rootMargin?: string;
  onVisible?: () => void;
}

function hashTargetsAnchor(anchorId?: string): boolean {
  if (!anchorId || typeof window === 'undefined') return false;
  const current = window.location.hash.replace(/^#/, '');
  return current.length > 0 && current === anchorId;
}

export function LazySection({
  children,
  fallback,
  anchorId,
  className = '',
  rootMargin = '200px 0px',
  onVisible,
}: LazySectionProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;

  useEffect(() => {
    if (mounted) {
      onVisibleRef.current?.();
      return;
    }

    const reveal = () => {
      setMounted(true);
    };

    const el = ref.current;
    if (
      !el ||
      typeof window === 'undefined' ||
      typeof IntersectionObserver === 'undefined' ||
      hashTargetsAnchor(anchorId) ||
      el.getBoundingClientRect().top <= window.innerHeight + 200
    ) {
      reveal();
      return;
    }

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
      { threshold: 0.01, rootMargin },
    );
    observer.observe(el);

    const onHashChange = () => {
      if (hashTargetsAnchor(anchorId)) {
        reveal();
        observer.disconnect();
      }
    };
    const onBeforePrint = () => {
      reveal();
      observer.disconnect();
    };
    const onScroll = () => {
      const rect = el.getBoundingClientRect();
      if (rect.top <= window.innerHeight + 200) {
        reveal();
        observer.disconnect();
      }
    };

    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      observer.disconnect();
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('scroll', onScroll);
    };
  }, [anchorId, mounted, rootMargin]);

  return (
    <div ref={ref} id={anchorId} className={className}>
      {mounted ? children : fallback}
    </div>
  );
}
