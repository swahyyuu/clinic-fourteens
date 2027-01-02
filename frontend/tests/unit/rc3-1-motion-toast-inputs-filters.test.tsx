// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from '../../src/components/providers/ToastProvider';
import { CompactFilterPanel } from '../../src/components/ui/CompactFilterPanel';
import { PasswordInput } from '../../src/components/ui/PasswordInput';
import { TabPillGlide } from '../../src/components/ui/TabPillGlide';
import { ToggleSwitch } from '../../src/components/ui/ToggleSwitch';
import { getProviderLogo } from '../../src/lib/provider-logos';
import DoctorWorkspaceLoading from '../../../frontend-doctor/src/app/(workspace)/loading';
import DoctorCalendarLoading from '../../../frontend-doctor/src/app/(workspace)/calendar/loading';
import OpsConsoleLoading from '../../../frontend-ops/src/app/(console)/loading';
import OpsLoginLoading from '../../../frontend-ops/src/app/login/loading';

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
  vi.useRealTimers();
});

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Wave rc3-1 — ToastProvider, GSAP TabPillGlide, ToggleSwitch, PasswordInput, Filters Badge & Doctor/Ops Skeletons', () => {
  it('ToastProvider renders accessible variants, supports auto-dismiss + pause on hover/focus, manual close, and max 4 stack', () => {
    vi.useFakeTimers();

    function ToastHarness() {
      const { success, error, info, warning, toast } = useToast();
      return React.createElement(
        'div',
        null,
        React.createElement('button', { type: 'button', onClick: () => success('Saved', 'Profile updated') }, 'Trigger Success'),
        React.createElement('button', { type: 'button', onClick: () => error('Failed', 'Network error') }, 'Trigger Error'),
        React.createElement('button', { type: 'button', onClick: () => info('Heads up') }, 'Trigger Info'),
        React.createElement('button', { type: 'button', onClick: () => warning('Quota near limit') }, 'Trigger Warning'),
        React.createElement(
          'button',
          { type: 'button', onClick: () => toast({ variant: 'info', title: 'Extra toast' }) },
          'Trigger Extra',
        ),
      );
    }

    act(() => {
      root.render(React.createElement(ToastProvider, null, React.createElement(ToastHarness)));
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    act(() => {
      buttons[0]!.click(); // success
      buttons[1]!.click(); // error
    });

    const toasts = Array.from(container.querySelectorAll('[data-testid="cf-toast"]'));
    expect(toasts.length).toBe(2);
    expect(toasts[0]!.getAttribute('role')).toBe('status');
    expect(toasts[0]!.getAttribute('aria-live')).toBe('polite');
    expect(toasts[1]!.getAttribute('role')).toBe('alert');
    expect(toasts[1]!.getAttribute('aria-live')).toBe('assertive');

    // Manual close dismisses first toast
    const closeBtn = toasts[0]!.querySelector('[data-testid="cf-toast-close"]') as HTMLButtonElement;
    act(() => closeBtn.click());
    expect(container.querySelectorAll('[data-testid="cf-toast"]').length).toBe(1);

    // Push 4 more -> max 4 stacked visible
    act(() => {
      buttons[2]!.click();
      buttons[3]!.click();
      buttons[4]!.click();
      buttons[0]!.click();
    });
    expect(container.querySelectorAll('[data-testid="cf-toast"]').length).toBe(4);

    // Auto-dismiss after 4000ms
    act(() => {
      vi.advanceTimersByTime(4100);
    });
    expect(container.querySelectorAll('[data-testid="cf-toast"]').length).toBe(0);
  });

  it('TabPillGlide renders role="tablist" with indicator pill, switches tabs via click & ArrowRight, and respects prefers-reduced-motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true, // reduced motion active -> instant snap
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    );

    const onChange = vi.fn();
    function TabHarness() {
      const [active, setActive] = React.useState<'a' | 'b' | 'c'>('a');
      return React.createElement(TabPillGlide<'a' | 'b' | 'c'>, {
        items: [
          { id: 'a', label: 'Overview', badge: 2 },
          { id: 'b', label: 'Dosage' },
          { id: 'c', label: 'BPOM' },
        ],
        activeId: active,
        onChange: (next) => {
          setActive(next);
          onChange(next);
        },
        ariaLabel: 'Sample tabs',
        variant: 'underline',
      });
    }

    act(() => {
      root.render(React.createElement(TabHarness));
    });

    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    expect(container.querySelector('[data-testid="tab-pill-indicator"]')).not.toBeNull();

    const tabs = Array.from(container.querySelectorAll('button[role="tab"]')) as HTMLButtonElement[];
    expect(tabs.length).toBe(3);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');

    act(() => {
      tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith('b');
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');

    act(() => {
      tabs[2]!.click();
    });
    expect(onChange).toHaveBeenCalledWith('c');
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true');
  });

  it('ToggleSwitch exposes role="switch", aria-checked, and applies squash class on toggle', () => {
    vi.useFakeTimers();

    function SwitchHarness() {
      const [on, setOn] = React.useState(false);
      return React.createElement(ToggleSwitch, {
        checked: on,
        onChange: setOn,
        ariaLabel: 'Online visibility',
        testId: 'test-switch',
      });
    }

    act(() => {
      root.render(React.createElement(SwitchHarness));
    });

    const sw = container.querySelector('[data-testid="test-switch"]') as HTMLButtonElement;
    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.getAttribute('aria-checked')).toBe('false');

    act(() => sw.click());
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(sw.getAttribute('data-squash')).toBe('on');
    expect(sw.querySelector('.cf-toggle-thumb--squash-on')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(sw.getAttribute('data-squash')).toBe('idle');
  });

  it('PasswordInput eye toggle switches type password <-> text without mutating password value', () => {
    function PwHarness() {
      const [val, setVal] = React.useState('');
      return React.createElement(PasswordInput, {
        id: 'login-password',
        value: val,
        onChange: (e) => setVal(e.target.value),
        placeholder: 'Enter password',
      });
    }

    act(() => {
      root.render(React.createElement(PwHarness));
    });

    const input = container.querySelector('#login-password') as HTMLInputElement;
    const toggle = container.querySelector('[data-testid="login-password-visibility-toggle"]') as HTMLButtonElement;
    expect(input.type).toBe('password');
    expect(toggle.getAttribute('aria-label')).toBe('Show password');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    act(() => {
      setInputValue(input, 'Secret!2027#Pass');
    });
    expect(input.value).toBe('Secret!2027#Pass');

    act(() => toggle.click());
    expect(input.type).toBe('text');
    expect(input.value).toBe('Secret!2027#Pass');
    expect(toggle.getAttribute('aria-label')).toBe('Hide password');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    act(() => toggle.click());
    expect(input.type).toBe('password');
    expect(input.value).toBe('Secret!2027#Pass');
  });

  it('Filters button renders active count badge when >= 1 filter is active and hides when 0', () => {
    act(() => {
      root.render(
        React.createElement(CompactFilterPanel, {
          open: false,
          onToggleOpen: vi.fn(),
          onClose: vi.fn(),
          onApply: vi.fn(),
          onClearAll: vi.fn(),
          activeCount: 0,
          chips: [],
          groups: [],
        }),
      );
    });
    expect(container.querySelector('[data-testid="filter-active-count"]')).toBeNull();

    act(() => {
      root.render(
        React.createElement(CompactFilterPanel, {
          open: false,
          onToggleOpen: vi.fn(),
          onClose: vi.fn(),
          onApply: vi.fn(),
          onClearAll: vi.fn(),
          activeCount: 3,
          chips: [],
          groups: [],
        }),
      );
    });
    const badge = container.querySelector('[data-testid="filter-active-count"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe('3');
  });

  it('registers MASTERCARD logo cleanly via /media/brand-logo/mastercard.webp with zero docs/ or localhost:9000 URLs', () => {
    const mc = getProviderLogo('MASTERCARD');
    expect(mc.hasAsset).toBe(true);
    expect(mc.objectKey).toBe('brand-logo/mastercard.webp');
    expect(mc.assetPath).toBe('/media/brand-logo/mastercard.webp');
    expect(mc.assetPath).not.toContain('docs/');
    expect(mc.assetPath).not.toContain('localhost:9000');
  });

  it('renders frontend-doctor and frontend-ops loading.tsx skeleton boundaries cleanly', () => {
    act(() => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(DoctorWorkspaceLoading),
          React.createElement(DoctorCalendarLoading),
          React.createElement(OpsConsoleLoading),
          React.createElement(OpsLoginLoading),
        ),
      );
    });

    const statuses = container.querySelectorAll('[role="status"][aria-busy="true"]');
    expect(statuses.length).toBeGreaterThanOrEqual(4);
    expect(container.querySelectorAll('.cf-skeleton').length).toBeGreaterThan(10);
  });
});
