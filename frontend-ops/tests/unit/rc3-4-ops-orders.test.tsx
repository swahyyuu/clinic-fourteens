// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/app/(console)/_components/AdminShell', () => ({
  useAdminPrefix: () => '/api/ops',
  useAdminRole: () => 'ADMIN_MANAGER',
  useRefreshAdminBell: () => async () => undefined,
}));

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

async function flushPromises(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('Wave rc3-4 — Ops Orders Doctor Badge & Filter ([ITEM-24])', () => {
  it('[ITEM-24] frontend-ops orders page renders Doctor badge exclusively on DOCTOR orders', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          kpis: {
            awaitingPacking: 1,
            readyForPickup: 0,
            inDelivery: 0,
            unpaidExpiredCancelled7d: 0,
          },
          pagination: { page: 1, pageSize: 20, total: 2 },
          items: [
            {
              id: 'ord-doc',
              orderRef: 'ORD-DOC-1',
              customerLabel: 'dr. A***',
              placedByRole: 'DOCTOR',
              fulfillmentMode: 'CLINIC_SELF_PICKUP',
              courierCode: null,
              trackingNumber: null,
              grandTotalIdr: 25000,
              status: 'PENDING_PAYMENT',
              hasEPrescription: false,
              paidAt: null,
              createdAt: '2027-01-01T00:00:00.000Z',
              createdAtWib: '01 Jan 2027, 07:00 WIB',
            },
            {
              id: 'ord-cust',
              orderRef: 'ORD-CUST-1',
              customerLabel: 'B*** S***',
              placedByRole: 'CUSTOMER',
              fulfillmentMode: 'REGULAR',
              courierCode: 'CF-REG',
              trackingNumber: null,
              grandTotalIdr: 45000,
              status: 'PAID_PROCESSING',
              hasEPrescription: false,
              paidAt: '2027-01-01T01:00:00.000Z',
              createdAt: '2027-01-01T00:00:00.000Z',
              createdAtWib: '01 Jan 2027, 07:00 WIB',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const AdminOrdersPage = (await import('../../src/app/(console)/orders/page')).default;

    act(() => {
      root.render(React.createElement(AdminOrdersPage));
    });
    await flushPromises();

    expect(
      container.querySelector('[data-testid="ops-order-doctor-badge-ord-doc"]')?.textContent,
    ).toBe('Doctor');
    expect(container.querySelector('[data-testid="ops-order-doctor-badge-ord-cust"]')).toBeNull();
  });
});
