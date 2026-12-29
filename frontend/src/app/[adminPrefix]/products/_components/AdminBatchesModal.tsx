'use client';

import { AlertTriangle, PackagePlus, X } from 'lucide-react';
import { useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { ValidationErrorBanner } from '@/components/ui/UiStates';
import {
  adminApi,
  type AdminProductBatch,
  type AdminProductDetail,
} from '../../_components/admin-catalog-api';

interface AdminBatchesModalProps {
  open: boolean;
  adminPrefix: string;
  product: AdminProductDetail | null;
  canManageBatches: boolean;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}

function addSixMonthsClient(dateStr: string): string {
  const [yRaw, mRaw, dRaw] = dateStr.split('-').map(Number);
  const year = yRaw ?? 1970;
  const month = mRaw ?? 1;
  const day = dRaw ?? 1;
  const totalMonths = year * 12 + (month - 1) + 6;
  const ty = Math.floor(totalMonths / 12);
  const tm = (totalMonths % 12) + 1;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${ty}-${String(tm).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

export function AdminBatchesModal({
  open,
  adminPrefix,
  product,
  canManageBatches,
  onClose,
  onUpdated,
}: AdminBatchesModalProps) {
  const [editingBatch, setEditingBatch] = useState<AdminProductBatch | null>(null);
  const [batchLotCode, setBatchLotCode] = useState('');
  const [manufactureDate, setManufactureDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [quantity, setQuantity] = useState('50');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!open || !product) return null;

  const startNewBatch = () => {
    setEditingBatch(null);
    setBatchLotCode('');
    setManufactureDate('');
    setExpiryDate('');
    setQuantity('50');
    setError(null);
    setSuccess(null);
  };

  const startAdjust = (batch: AdminProductBatch) => {
    setEditingBatch(batch);
    setBatchLotCode(batch.batchLotCode);
    setManufactureDate(batch.manufactureDate);
    setExpiryDate(batch.expiryDate);
    setQuantity(String(batch.quantity));
    setError(null);
    setSuccess(null);
  };

  const requestSubmit = () => {
    setError(null);
    setSuccess(null);
    if (!editingBatch && !/^LOT-[0-9]{6}-[0-9]{4}$/.test(batchLotCode.trim().toUpperCase())) {
      setError('Batch lot code must match LOT-YYYYMM-XXXX (e.g., LOT-202610-0001).');
      return;
    }
    if (!editingBatch || canManageBatches) {
      if (!manufactureDate || !expiryDate) {
        setError('Enter both manufacture date and expiry date.');
        return;
      }
      const minExp = addSixMonthsClient(manufactureDate);
      if (expiryDate < minExp) {
        setError(`Expiry date must be at least 6 calendar months after manufacture date (minimum ${minExp}).`);
        return;
      }
    }
    const qtyNum = Number.parseInt(quantity, 10);
    if (Number.isNaN(qtyNum) || qtyNum < 0) {
      setError('Quantity must be a non-negative integer.');
      return;
    }
    setConfirmOpen(true);
  };

  const commitBatch = async () => {
    setSaving(true);
    setError(null);
    const qtyNum = Number.parseInt(quantity, 10);
    const payload = editingBatch
      ? canManageBatches
        ? {
            batchLotCode: batchLotCode.trim().toUpperCase(),
            manufactureDate,
            expiryDate,
            quantity: qtyNum,
          }
        : { quantity: qtyNum }
      : {
          batchLotCode: batchLotCode.trim().toUpperCase(),
          manufactureDate,
          expiryDate,
          quantity: qtyNum,
        };

    const subPath = editingBatch
      ? `/products/${product.id}/batches/${editingBatch.id}`
      : `/products/${product.id}/batches`;
    const res = await adminApi<{ batch: AdminProductBatch }>(adminPrefix, subPath, {
      method: editingBatch ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    });
    setSaving(false);
    setConfirmOpen(false);

    if (res.ok) {
      const msg = editingBatch
        ? 'Batch updated and logged in Products Audit.'
        : 'Batch added and logged in Products Audit.';
      startNewBatch();
      setSuccess(msg);
      await onUpdated();
    } else {
      setError(res.message ?? 'Unable to save batch.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="region"
        aria-label={`Batches and lots for ${product.name}`}
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-cf-border-strong bg-cf-surface p-6 shadow-modal"
      >
        <div className="flex items-start justify-between gap-3 border-b border-cf-border pb-4">
          <div>
            <h2 className="font-display text-lg font-bold text-cf-ink">
              Batches &amp; Lots — {product.name}
            </h2>
            <p className="mt-1 font-mono text-xs text-cf-muted tabular-nums">
              BPOM NIE: {product.bpomNie} · Unexpired FEFO Stock: {product.availableFefoStock}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close batches modal"
            onClick={onClose}
            className="rounded-md p-1.5 text-cf-muted hover:bg-cf-cyan hover:text-cf-navy"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-cf-border text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <th className="px-2.5 py-2">Lot Code</th>
                <th className="px-2.5 py-2">MFG</th>
                <th className="px-2.5 py-2">Expiry</th>
                <th className="px-2.5 py-2">Qty / Reserved</th>
                <th className="px-2.5 py-2">Alert</th>
                <th className="px-2.5 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cf-border">
              {product.batches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-2.5 py-4 text-center text-cf-muted">
                    No batches recorded yet.
                  </td>
                </tr>
              ) : (
                product.batches.map((b) => (
                  <tr key={b.id}>
                    <td className="px-2.5 py-2.5 font-mono font-semibold text-cf-ink tabular-nums">
                      {b.batchLotCode}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono text-cf-muted tabular-nums">
                      {b.manufactureDate}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono text-cf-ink tabular-nums">
                      {b.expiryDate}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono tabular-nums">
                      {b.quantity} / {b.reservedQuantity}
                    </td>
                    <td className="px-2.5 py-2.5">
                      {b.isExpired ? (
                        <span className="inline-flex rounded-pill bg-[#FEE2E2] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#7F1D1D]">
                          EXPIRED
                        </span>
                      ) : b.isExpiringSoon ? (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-cf-apricot px-2.5 py-0.5 font-mono text-[10px] font-semibold text-cf-umber">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          EXPIRING_SOON (&le;90d)
                        </span>
                      ) : (
                        <span className="inline-flex rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#14532D]">
                          OK
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => startAdjust(b)}
                        className="rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan"
                      >
                        {canManageBatches ? 'Edit' : 'Adjust Qty'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {(canManageBatches || editingBatch) ? (
          <div className="mt-5 rounded-lg border border-cf-border bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="inline-flex items-center gap-1.5 font-display text-sm font-bold text-cf-ink">
                <PackagePlus className="h-4 w-4 text-cf-navy" aria-hidden="true" />
                <span>{editingBatch ? `Adjust Batch ${editingBatch.batchLotCode}` : 'Add New Batch / Lot'}</span>
              </h3>
              {editingBatch && canManageBatches ? (
                <button
                  type="button"
                  onClick={startNewBatch}
                  className="text-xs font-semibold text-cf-navy hover:underline"
                >
                  Switch to New Batch
                </button>
              ) : null}
            </div>

            {error ? (
              <div className="mb-3">
                <ValidationErrorBanner message={error} />
              </div>
            ) : null}
            {success ? (
              <div
                role="status"
                className="mb-3 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-3 py-2 text-xs font-medium text-[#14532D]"
              >
                {success}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="batch-lot-code" className="block text-[11px] font-semibold text-cf-ink">
                  Lot Code (LOT-YYYYMM-XXXX)
                </label>
                <input
                  id="batch-lot-code"
                  type="text"
                  disabled={Boolean(editingBatch) && !canManageBatches}
                  value={batchLotCode}
                  onChange={(e) => setBatchLotCode(e.target.value.toUpperCase())}
                  placeholder="LOT-202612-0001"
                  className="mt-1 w-full rounded-md border border-cf-border-strong px-2.5 py-1.5 font-mono text-xs text-cf-ink disabled:opacity-60"
                />
              </div>
              <div>
                <label htmlFor="batch-mfg-date" className="block text-[11px] font-semibold text-cf-ink">
                  Manufacture Date
                </label>
                <input
                  id="batch-mfg-date"
                  type="date"
                  disabled={Boolean(editingBatch) && !canManageBatches}
                  value={manufactureDate}
                  onChange={(e) => setManufactureDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong px-2.5 py-1.5 font-mono text-xs text-cf-ink disabled:opacity-60"
                />
              </div>
              <div>
                <label htmlFor="batch-exp-date" className="block text-[11px] font-semibold text-cf-ink">
                  Expiry Date (&ge; 6 months)
                </label>
                <input
                  id="batch-exp-date"
                  type="date"
                  disabled={Boolean(editingBatch) && !canManageBatches}
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong px-2.5 py-1.5 font-mono text-xs text-cf-ink disabled:opacity-60"
                />
              </div>
              <div>
                <label htmlFor="batch-qty" className="block text-[11px] font-semibold text-cf-ink">
                  Quantity
                </label>
                <input
                  id="batch-qty"
                  type="number"
                  min={0}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="mt-1 w-full rounded-md border border-cf-border-strong px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums"
                />
              </div>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={requestSubmit}
                disabled={saving}
                className="rounded-pill bg-cf-navy px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-50"
              >
                {editingBatch ? 'Save Batch Update' : 'Add Batch'}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <CrudConfirmModal
        open={confirmOpen}
        title={editingBatch ? 'Confirm Batch Update' : 'Confirm New Batch'}
        description={
          editingBatch
            ? `Update lot ${batchLotCode} (qty ${quantity}). Expiring <=90d lots emit deduplicated inventory alerts.`
            : `Create lot ${batchLotCode} expiring ${expiryDate}. Minimum 6-month shelf life verified.`
        }
        mode="routine"
        requireTypedPhrase={editingBatch ? 'UPDATE' : 'CREATE'}
        confirmLabel={editingBatch ? 'Update Batch' : 'Create Batch'}
        loading={saving}
        onConfirm={() => void commitBatch()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
