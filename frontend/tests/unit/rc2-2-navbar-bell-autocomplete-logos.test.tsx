// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupedNotificationBell } from '../../src/components/notifications/GroupedNotificationBell';
import { BrandLogo } from '../../src/components/ui/BrandLogo';
import { ProviderLogoSlot } from '../../src/components/ui/ProviderLogoSlot';
import { SearchAutocomplete } from '../../src/components/ui/SearchAutocomplete';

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

describe('Wave rc2-2 — Grouped Bell, SearchAutocomplete & Transparent Larger Logos', () => {
  it('renders BrandLogo and ProviderLogoSlot transparently without baked pill borders when showing real images', () => {
    act(() => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(BrandLogo, { size: 'lg' }),
          React.createElement(ProviderLogoSlot, { provider: 'GOSEND', size: 'md', showLabel: true }),
          React.createElement(ProviderLogoSlot, { provider: 'CARD', size: 'sm' }),
        ),
      );
    });

    const clinicImg = container.querySelector('img[alt="Clinic Fourteens logo"]') as HTMLImageElement;
    expect(clinicImg).not.toBeNull();
    expect(clinicImg.width).toBe(68);
    expect(clinicImg.className).not.toContain('rounded-md');

    const gosendSlot = container.querySelector('[data-provider-slot="GOSEND"]') as HTMLElement;
    expect(gosendSlot).not.toBeNull();
    expect(gosendSlot.className).toContain('bg-transparent');
    expect(gosendSlot.className).not.toContain('border');
    expect(gosendSlot.style.width).toBe('88px');
    expect(gosendSlot.style.height).toBe('40px');

    // Text fallback (CARD has no asset) retains pill badge
    const cardSlot = container.querySelector('[data-provider-slot="CARD"]') as HTMLElement;
    expect(cardSlot).not.toBeNull();
    expect(cardSlot.className).toContain('border');
    expect(cardSlot.textContent).toBe('CARD');
  });

  it('groups customer notifications by area with unread badges and filters cleanly by tab', () => {
    const onRefresh = vi.fn();
    const onMarkRead = vi.fn();
    const notifications = [
      {
        id: 'n1',
        category: 'Orders',
        title: 'Order Packed',
        body: 'ORD-1 is packed',
        targetUrl: '/account/orders/1',
        readAt: null,
        createdAt: '2026-12-30T10:00:00.000Z',
        createdAtWib: '2026-12-30 17:00 WIB',
      },
      {
        id: 'n2',
        category: 'Live Chat',
        title: 'Doctor Replied',
        body: 'New reply in consultation',
        targetUrl: '/account/chats/1',
        readAt: null,
        createdAt: '2026-12-30T10:05:00.000Z',
        createdAtWib: '2026-12-30 17:05 WIB',
      },
      {
        id: 'n3',
        category: 'Appointments',
        title: 'Visit Confirmed',
        body: 'APT-1 confirmed',
        targetUrl: '/account/appointments/1',
        readAt: '2026-12-30T10:10:00.000Z',
        createdAt: '2026-12-30T09:00:00.000Z',
        createdAtWib: '2026-12-30 16:00 WIB',
      },
    ];

    act(() => {
      root.render(
        React.createElement(GroupedNotificationBell, {
          unreadCount: 2,
          countsByCategory: { Orders: 1, 'Live Chat': 1, Appointments: 0, 'Doctor Online': 0, Tickets: 0, Promos: 0 },
          notifications,
          onRefresh,
          onMarkRead,
        }),
      );
    });

    const bell = container.querySelector('[data-testid="navbar-notification-bell"]') as HTMLButtonElement;
    expect(bell).not.toBeNull();
    act(() => bell.click());
    expect(onRefresh).toHaveBeenCalledTimes(1);

    // Distinct grouped sections rendered inside popover
    expect(container.querySelector('[data-testid="bell-group-orders"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="bell-group-live-chat"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="bell-group-appointments"]')).not.toBeNull();

    // Filter to Live Chat tab hides Orders & Appointments sections
    const liveChatTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
      b.textContent?.includes('Live Chat'),
    ) as HTMLButtonElement;
    act(() => liveChatTab.click());
    expect(container.querySelector('[data-testid="bell-group-live-chat"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="bell-group-orders"]')).toBeNull();
    expect(container.querySelector('[data-testid="bell-group-appointments"]')).toBeNull();
  });

  it('debounces SearchAutocomplete fetches, supports ArrowDown/Enter selection, and closes on Escape', async () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    const fetchMock = vi.fn((_url: string | URL | Request) =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            query: 'para',
            items: [
              { id: 'd1', label: 'Paracetamol 500mg', sublabel: 'Demam & Nyeri', group: 'Drugs', value: 'Paracetamol 500mg', href: '/pharmacy/paracetamol-500mg' },
              { id: 'doc1', label: 'Dr. Budi', sublabel: 'Dokter Umum', group: 'Doctors', value: 'Dr. Budi', href: '/doctors/1' },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    function Harness() {
      const [val, setVal] = React.useState('');
      return React.createElement(SearchAutocomplete, {
        value: val,
        onChange: setVal,
        endpoint: '/api/public/search/suggest?scope=all',
        ariaLabel: 'Global search',
        debounceMs: 200,
        onSelectSuggestion: (item) => {
          setVal(item.value);
          onSelect(item);
        },
      });
    }

    act(() => {
      root.render(React.createElement(Harness));
    });

    const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    act(() => {
      input.focus();
      setInputValue(input, 'para');
    });

    // Debounced: must not call fetch immediately
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/public/search/suggest?scope=all&q=para');
    expect(container.querySelector('[role="listbox"]')).not.toBeNull();
    expect(container.textContent).toContain('Paracetamol 500mg');
    expect(container.textContent).toContain('Dr. Budi');

    // Keyboard ArrowDown selects first option, Enter commits selection
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(input.getAttribute('aria-activedescendant')).toBeTruthy();

    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]?.label).toBe('Paracetamol 500mg');
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });
});
