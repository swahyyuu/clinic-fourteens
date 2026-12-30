'use client';

import { Building2, Calendar, ShieldCheck, Thermometer } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';

interface ProductDetailTabsProps {
  activeIngredients: string;
  indications: string;
  targetSymptoms: string;
  dosageAdministration: string;
  contraindications: string;
  sideEffects: string;
  storageConditions: string;
  bpomNie: string;
  bpomIssueDate: string;
  bpomValidUntil: string;
  cpobCertRef: string;
  manufacturerName: string;
  manufacturerLocation: string;
}

const TABS = [
  { id: 'description', label: 'Product Description' },
  { id: 'dosage', label: 'Dosage & Usage' },
  { id: 'bpom', label: 'BPOM & Storage' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function ProductDetailTabs({
  activeIngredients,
  indications,
  targetSymptoms,
  dosageAdministration,
  contraindications,
  sideEffects,
  storageConditions,
  bpomNie,
  bpomIssueDate,
  bpomValidUntil,
  cpobCertRef,
  manufacturerName,
  manufacturerLocation,
}: ProductDetailTabsProps) {
  const baseId = useId();
  const [activeTab, setActiveTab] = useState<TabId>('description');

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TABS.length - 1;
    else return;

    event.preventDefault();
    const targetTab = TABS[nextIndex]!;
    setActiveTab(targetTab.id);
    const targetEl = document.getElementById(`${baseId}-tab-${targetTab.id}`);
    targetEl?.focus();
  };

  return (
    <div className="mt-6 border-t border-cf-border pt-5">
      <div
        role="tablist"
        aria-label="Product information tabs"
        className="flex flex-wrap gap-1 border-b border-cf-border"
      >
        {TABS.map((tab, idx) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`${baseId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`-mb-px border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy ${
                selected
                  ? 'border-cf-navy bg-cf-cyan/40 text-cf-navy'
                  : 'border-transparent text-cf-muted hover:text-cf-navy'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        id={`${baseId}-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeTab}`}
        className="pt-4 text-sm leading-relaxed text-cf-ink"
      >
        {activeTab === 'description' ? (
          <div className="space-y-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                Active Ingredients
              </h3>
              <p className="mt-1 text-sm text-cf-ink">{activeIngredients}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                Indications
              </h3>
              <p className="mt-1 text-sm text-cf-ink">{indications}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                Target Symptoms
              </h3>
              <p className="mt-1 text-sm text-cf-ink">{targetSymptoms}</p>
            </div>
          </div>
        ) : activeTab === 'dosage' ? (
          <div className="space-y-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                Dosage &amp; Administration
              </h3>
              <p className="mt-1 text-sm text-cf-ink">{dosageAdministration}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                Contraindications
              </h3>
              <p className="mt-1 text-sm text-cf-ink">{contraindications}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
                Possible Side Effects
              </h3>
              <p className="mt-1 text-sm text-cf-ink">{sideEffects}</p>
            </div>
          </div>
        ) : (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-cf-border bg-white p-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                <span>BPOM NIE (15-Char)</span>
              </dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-cf-ink tabular-nums">
                {bpomNie}
              </dd>
              <dd className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] text-cf-muted tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3" aria-hidden="true" />
                  Issued {bpomIssueDate}
                </span>
                <span>Valid until {bpomValidUntil}</span>
              </dd>
            </div>

            <div className="rounded-md border border-cf-border bg-white p-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <Building2 className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                <span>Manufacturer &amp; CPOB</span>
              </dt>
              <dd className="mt-1 text-sm font-semibold text-cf-ink">{manufacturerName}</dd>
              <dd className="mt-0.5 text-xs text-cf-muted">
                {manufacturerLocation} ·{' '}
                <span className="font-mono tabular-nums">{cpobCertRef}</span>
              </dd>
            </div>

            <div className="rounded-md border border-cf-border bg-white p-3 sm:col-span-2">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <Thermometer className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                <span>Storage Conditions</span>
              </dt>
              <dd className="mt-1 text-sm text-cf-ink">{storageConditions}</dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
}
