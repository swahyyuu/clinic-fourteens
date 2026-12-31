'use client';

import { useCallback, useEffect, useState, type RefObject } from 'react';

const SCROLL_EPSILON = 1;

export function useHorizontalScrollArrows(
  ref: RefObject<HTMLElement | null>,
  dependencyKey?: string | number,
) {
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateArrows = useCallback(() => {
    const el = ref.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const { scrollLeft, clientWidth, scrollWidth } = el;
    setCanScrollLeft(scrollLeft > SCROLL_EPSILON);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - SCROLL_EPSILON);
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    updateArrows();

    const onScroll = () => updateArrows();
    const onResize = () => updateArrows();

    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateArrows());
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [ref, updateArrows, dependencyKey]);

  const scrollBy = useCallback(
    (delta: number) => {
      ref.current?.scrollBy({ left: delta, behavior: 'smooth' });
    },
    [ref],
  );

  return { canScrollLeft, canScrollRight, updateArrows, scrollBy };
}
