// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LazySection } from '../../src/components/ui/LazySection';
import { ScrollReveal3D } from '../../src/components/ui/ScrollReveal3D';
import {
  LoadingSkeleton,
  SkeletonCardGrid,
  SkeletonDetailPage,
  SkeletonFormCard,
  SkeletonHeroSection,
  SkeletonKpiStrip,
  SkeletonTable,
} from '../../src/components/ui/UiStates';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

describe('Wave rc1-7 skeleton primitives', () => {
  it('renders accessible aria-busy="true" and sr-only labels across all skeleton variants', () => {
    const html = renderToStaticMarkup(
      <div>
        <LoadingSkeleton label="Loading single block" />
        <SkeletonCardGrid count={2} label="Loading grid" />
        <SkeletonKpiStrip count={4} label="Loading KPIs" />
        <SkeletonTable rows={3} label="Loading rows" />
        <SkeletonDetailPage label="Loading detail" />
        <SkeletonFormCard fields={2} label="Loading form" />
        <SkeletonHeroSection label="Loading hero" />
      </div>,
    );

    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Loading single block');
    expect(html).toContain('Loading grid');
    expect(html).toContain('Loading KPIs');
    expect(html).toContain('Loading rows');
    expect(html).toContain('Loading detail');
    expect(html).toContain('Loading form');
    expect(html).toContain('Loading hero');
  });
});

describe('Wave rc1-7 LazySection', () => {
  it('renders children immediately when IntersectionObserver is unavailable', () => {
    const origIO = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    const onVisible = vi.fn();

    act(() => {
      root.render(
        <LazySection fallback={<div>Skeleton</div>} onVisible={onVisible}>
          <div data-testid="lazy-content">Loaded</div>
        </LazySection>,
      );
    });

    expect(container.querySelector('[data-testid="lazy-content"]')?.textContent).toBe('Loaded');
    expect(onVisible).toHaveBeenCalledTimes(1);
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = origIO;
  });

  it('defers rendering when far below viewport and reveals when IntersectionObserver fires', () => {
    let cb: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
    class MockIO {
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        cb = callback;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', MockIO);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 4000,
      bottom: 4200,
      left: 0,
      right: 100,
      width: 100,
      height: 200,
      x: 0,
      y: 4000,
      toJSON: () => ({}),
    });

    const onVisible = vi.fn();
    act(() => {
      root.render(
        <LazySection fallback={<div data-testid="lazy-fallback">Skeleton</div>} onVisible={onVisible}>
          <div data-testid="lazy-content">Loaded</div>
        </LazySection>,
      );
    });

    expect(container.querySelector('[data-testid="lazy-fallback"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="lazy-content"]')).toBeNull();
    expect(onVisible).not.toHaveBeenCalled();

    act(() => {
      cb?.([{ isIntersecting: true }]);
    });

    expect(container.querySelector('[data-testid="lazy-content"]')?.textContent).toBe('Loaded');
    expect(onVisible).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('Wave rc1-7 ScrollReveal3D', () => {
  it('renders immediately visible under prefers-reduced-motion: reduce with zero delay', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));

    act(() => {
      root.render(
        <ScrollReveal3D index={3}>
          <span>Card</span>
        </ScrollReveal3D>,
      );
    });

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain('cf-reveal-3d--visible');
  });

  it('caps stagger delay and reveals when scrolled into view', () => {
    let cb: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
    class MockIO {
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        cb = callback;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', MockIO);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 4000,
      bottom: 4200,
      left: 0,
      right: 100,
      width: 100,
      height: 200,
      x: 0,
      y: 4000,
      toJSON: () => ({}),
    });

    act(() => {
      root.render(
        <ScrollReveal3D index={99}>
          <span>Card</span>
        </ScrollReveal3D>,
      );
    });

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).not.toContain('cf-reveal-3d--visible');

    act(() => {
      cb?.([{ isIntersecting: true }]);
    });

    expect(wrapper.className).toContain('cf-reveal-3d--visible');
    expect(wrapper.style.transitionDelay).toBe('200ms');
    vi.unstubAllGlobals();
  });
});
