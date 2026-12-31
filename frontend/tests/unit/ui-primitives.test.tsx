// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdminTableFilterExportPanel,
  canRoleExportTable,
} from '../../../frontend-ops/src/components/ui/AdminTableFilterExportPanel';
import {
  AuditFilterPresetBar,
  validateUtcDateRange,
  type AuditFilterState,
} from '../../../frontend-ops/src/components/ui/AuditFilterPresetBar';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { buildReportFilename } from '@/lib/format';
import { PROVIDER_LOGO_REGISTRY, type ProviderLogoKey } from '@/lib/provider-logos';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(element: ReactElement): void {
  act(() => {
    root.render(element);
  });
}

function setInputValue(input: HTMLInputElement, nextValue: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, nextValue);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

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
  vi.useRealTimers();
});

describe('CrudConfirmModal', () => {
  it('renders customer Confirm/Cancel mode and invokes callbacks', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <CrudConfirmModal
        open
        mode="customer"
        title="Save address"
        description="Confirm adding this delivery address."
        impactSummary={['Home address set as primary']}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');

    const buttons = Array.from(container.querySelectorAll('button'));
    const confirmBtn = buttons.find((b) => b.textContent?.trim() === 'Confirm');
    const cancelBtn = buttons.find((b) => b.textContent?.trim() === 'Cancel');
    expect(confirmBtn).toBeDefined();
    expect(cancelBtn).toBeDefined();

    act(() => {
      confirmBtn?.click();
      cancelBtn?.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('displays Paid Finality caution banner in paid-finality mode', () => {
    render(
      <CrudConfirmModal
        open
        mode="paid-finality"
        title="Complete payment"
        description="Proceed to pay Rp 150.000."
        confirmLabel="Pay Now"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    const note = container.querySelector('[role="note"]');
    expect(note?.textContent).toContain('cannot be cancelled or refunded');
    expect(container.textContent).not.toMatch(/sandbox|mock|fake/i);
  });

  it('auto-uppercases typed phrase and keeps Confirm disabled until exact match', () => {
    const onConfirm = vi.fn();

    render(
      <CrudConfirmModal
        open
        mode="destructive"
        title="Delete manufacturer"
        description="This action permanently removes the unused record."
        requireTypedPhrase="DELETE"
        confirmLabel="Delete Record"
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );

    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Delete Record'),
    ) as HTMLButtonElement;

    expect(confirmBtn.disabled).toBe(true);

    act(() => {
      setInputValue(input, 'del');
    });
    expect(input.value).toBe('DEL');
    expect(confirmBtn.disabled).toBe(true);

    act(() => {
      setInputValue(input, 'delete');
    });
    expect(input.value).toBe('DELETE');
    expect(confirmBtn.disabled).toBe(false);

    act(() => {
      confirmBtn.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('AdminTableFilterExportPanel', () => {
  it('shows active filter count badge, removable chips, and role-gated UTC exports', () => {
    const onRemoveFilter = vi.fn();
    const onClearAllFilters = vi.fn();
    const onExport = vi.fn();
    const fixedDate = new Date('2026-12-28T03:00:00Z');

    expect(canRoleExportTable('BASIC_ADMIN', false)).toBe(false);
    expect(canRoleExportTable('ADMIN_MANAGER', true)).toBe(false);
    expect(canRoleExportTable('ADMIN_MANAGER', false)).toBe(true);
    expect(canRoleExportTable('DEVELOPER', false)).toBe(true);
    expect(buildReportFilename('Orders Ops', 'csv', fixedDate)).toBe(
      'orders-ops-report-2026-12-28.csv',
    );

    render(
      <AdminTableFilterExportPanel
        moduleSlug="orders"
        role="ADMIN_MANAGER"
        exportDate={fixedDate}
        activeFilters={[
          { key: 'status', label: 'Status', value: 'PAID_PROCESSING' },
          { key: 'mode', label: 'Mode', value: 'INSTANT' },
        ]}
        onRemoveFilter={onRemoveFilter}
        onClearAllFilters={onClearAllFilters}
        onExport={onExport}
      />,
    );

    expect(container.querySelector('[data-testid="active-filter-count"]')?.textContent).toBe('2');

    const trigger = container.querySelector('button[aria-label="Filter and export"]') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });

    expect(container.textContent).toContain('Status: PAID_PROCESSING');
    expect(container.textContent).toContain('orders-report-2026-12-28.html');
    expect(container.textContent).toContain('orders-report-2026-12-28.pdf');
    expect(container.textContent).toContain('orders-report-2026-12-28.csv');

    const removeBtn = container.querySelector('button[aria-label="Remove filter Status"]') as HTMLButtonElement;
    act(() => {
      removeBtn.click();
    });
    expect(onRemoveFilter).toHaveBeenCalledWith('status');

    const csvBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('orders-report-2026-12-28.csv'),
    ) as HTMLButtonElement;
    act(() => {
      csvBtn.click();
    });
    expect(onExport).toHaveBeenCalledWith('csv', 'orders-report-2026-12-28.csv');
  });

  it('hides export actions for BASIC_ADMIN and PII tables', () => {
    const fixedDate = new Date('2026-12-28T03:00:00Z');
    render(
      <AdminTableFilterExportPanel
        moduleSlug="pii-requests"
        role="ADMIN_MANAGER"
        isPiiTable
        exportDate={fixedDate}
        activeFilters={[]}
        onRemoveFilter={() => {}}
        onClearAllFilters={() => {}}
      />,
    );

    act(() => {
      (container.querySelector('button[aria-label="Filter and export"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).not.toContain('.csv');
    expect(container.textContent).not.toContain('.pdf');
    expect(container.textContent).not.toContain('.html');
  });
});

describe('AuditFilterPresetBar', () => {
  it('validates inclusive UTC date range and toggles status multi-select', () => {
    expect(validateUtcDateRange('2026-01-01', '2026-03-31', 90)).toBeNull();
    expect(validateUtcDateRange('2026-01-01', '2026-06-01', 90)).toContain('90 days');
    expect(validateUtcDateRange('2026-05-02', '2026-05-01', 90)).toContain('on or after');

    const onChange = vi.fn();
    const initial: AuditFilterState = {
      statuses: ['SUCCESS'],
      fromUtc: '2026-01-01',
      toUtc: '2026-06-01',
      actorId: '',
    };

    render(<AuditFilterPresetBar value={initial} onChange={onChange} maxRangeDays={90} />);

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('90 days');

    const deniedBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'DENIED',
    ) as HTMLButtonElement;
    act(() => {
      deniedBtn.click();
    });
    expect(onChange).toHaveBeenCalledWith({
      ...initial,
      statuses: ['SUCCESS', 'DENIED'],
    });
  });

  it('debounces actor opaque-ID updates', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const initial: AuditFilterState = {
      statuses: [],
      fromUtc: '2026-12-01',
      toUtc: '2026-12-28',
      actorId: '',
    };

    render(<AuditFilterPresetBar value={initial} onChange={onChange} debounceMs={200} />);

    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    act(() => {
      setInputValue(input, 'SYSTEM');
    });
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(onChange).toHaveBeenCalledWith({ ...initial, actorId: 'SYSTEM' });
  });
});

describe('GolonganObatBadge & ProviderLogoSlot', () => {
  it('renders color-independent Obat Bebas, Terbatas, and Obat Keras (K) badges', () => {
    render(
      <div>
        <GolonganObatBadge classification="OBAT_BEBAS" />
        <GolonganObatBadge classification="OBAT_BEBAS_TERBATAS" />
        <GolonganObatBadge classification="OBAT_KERAS" />
      </div>,
    );

    expect(container.textContent).toContain('Obat Bebas');
    expect(container.textContent).toContain('Obat Bebas Terbatas');
    expect(container.textContent).toContain('Obat Keras');
    const keras = container.querySelector('[data-classification="OBAT_KERAS"]');
    expect(keras?.textContent).toContain('K');
  });

  it('renders fixed-dimension provider logo slots with fallback badges on image error', () => {
    const keys = Object.keys(PROVIDER_LOGO_REGISTRY) as ProviderLogoKey[];
    expect(keys).toEqual(
      expect.arrayContaining([
        'OVO',
        'GOPAY',
        'DANA',
        'QRIS',
        'BCA_VA',
        'MANDIRI_VA',
        'BNI_VA',
        'BRI_VA',
        'CARD',
        'REGULAR',
        'INSTANT',
        'SAME_DAY',
        'CLINIC_SELF_PICKUP',
      ]),
    );

    render(<ProviderLogoSlot provider="OVO" width={64} height={32} showLabel hasAsset />);
    const slot = container.querySelector('[data-provider-slot="OVO"]') as HTMLElement;
    expect(slot.style.width).toBe('64px');
    expect(slot.style.height).toBe('32px');

    const img = slot.querySelector('img') as HTMLImageElement;
    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(slot.querySelector('img')).toBeNull();
    expect(slot.textContent).toBe('OVO');

    render(<ProviderLogoSlot provider="GOPAY" width={56} height={28} />);
    const defaultSlot = container.querySelector('[data-provider-slot="GOPAY"]') as HTMLElement;
    expect(defaultSlot.querySelector('img')).toBeNull();
    expect(defaultSlot.textContent).toBe('GP');
  });
});
