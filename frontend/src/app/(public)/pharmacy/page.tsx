'use client';

import type { DrugClassification } from '@clinic-fourteens/shared';
import {
  ChevronRight,
  Heart,
  Pill,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Stethoscope,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { ScrollReveal } from '@/components/ui/ScrollReveal';
import { EmptyState } from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';

interface CatalogPreviewItem {
  id: string;
  name: string;
  manufacturer: string;
  pack: string;
  priceIdr: number;
  classification: DrugClassification;
  dosageForm: 'Tablet' | 'Syrup' | 'Capsule' | 'Topical';
  category: 'Fever & Pain' | 'Flu & Cough' | 'Vitamins' | 'Antibiotics';
  nie: string;
}

const CATALOG_PREVIEW: readonly CatalogPreviewItem[] = [
  {
    id: 'paracetamol-500',
    name: 'Paracetamol 500mg',
    manufacturer: 'Indofarma',
    pack: 'Strip of 10 Tablets',
    priceIdr: 15000,
    classification: 'OBAT_BEBAS',
    dosageForm: 'Tablet',
    category: 'Fever & Pain',
    nie: 'DBL2514000110A1',
  },
  {
    id: 'vitamin-c-1000',
    name: 'Vitamin C 1000mg',
    manufacturer: 'Kalbe Farma',
    pack: 'Bottle of 30 Caplets',
    priceIdr: 42000,
    classification: 'OBAT_BEBAS',
    dosageForm: 'Tablet',
    category: 'Vitamins',
    nie: 'DBL2514000210A1',
  },
  {
    id: 'amoxicillin-500',
    name: 'Amoxicillin 500mg',
    manufacturer: 'Kimia Farma',
    pack: 'Strip of 10 Caplets',
    priceIdr: 68000,
    classification: 'OBAT_KERAS',
    dosageForm: 'Tablet',
    category: 'Antibiotics',
    nie: 'DKL2514000310A1',
  },
  {
    id: 'cough-relief-syrup',
    name: 'Cough Relief Syrup',
    manufacturer: 'Combiphar',
    pack: '100ml Bottle',
    priceIdr: 36000,
    classification: 'OBAT_BEBAS_TERBATAS',
    dosageForm: 'Syrup',
    category: 'Flu & Cough',
    nie: 'DTL2514000437A1',
  },
  {
    id: 'probiotic-capsules',
    name: 'Probiotic Capsules',
    manufacturer: 'Interbat',
    pack: '30 Capsules',
    priceIdr: 95000,
    classification: 'OBAT_BEBAS',
    dosageForm: 'Capsule',
    category: 'Vitamins',
    nie: 'DBL2514000501A1',
  },
  {
    id: 'antiseptic-cream',
    name: 'Antiseptic Cream',
    manufacturer: 'Mahakam Beta Farma',
    pack: '15g Tube',
    priceIdr: 29000,
    classification: 'OBAT_BEBAS_TERBATAS',
    dosageForm: 'Topical',
    category: 'Fever & Pain',
    nie: 'DTL2514000629A1',
  },
];

const QUICK_CHIPS = [
  'All',
  'Fever & Pain',
  'Flu & Cough',
  'Vitamins',
  'Obat Bebas',
  'Obat Keras',
] as const;

const CLASS_FILTERS: readonly { value: DrugClassification; label: string }[] = [
  { value: 'OBAT_BEBAS', label: 'Obat Bebas' },
  { value: 'OBAT_BEBAS_TERBATAS', label: 'Obat Bebas Terbatas' },
  { value: 'OBAT_KERAS', label: 'Obat Keras' },
];

const FORM_FILTERS: readonly CatalogPreviewItem['dosageForm'][] = [
  'Tablet',
  'Syrup',
  'Capsule',
  'Topical',
];

export default function PharmacyCatalogPage() {
  const [activeChip, setActiveChip] = useState<(typeof QUICK_CHIPS)[number]>('All');
  const [selectedClasses, setSelectedClasses] = useState<DrugClassification[]>([]);
  const [selectedForms, setSelectedForms] = useState<CatalogPreviewItem['dosageForm'][]>([]);
  const [maxPrice, setMaxPrice] = useState(200000);
  const [bpomOnly, setBpomOnly] = useState(true);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const toggleClass = (val: DrugClassification) => {
    setSelectedClasses((prev) =>
      prev.includes(val) ? prev.filter((item) => item !== val) : [...prev, val],
    );
  };

  const toggleForm = (val: CatalogPreviewItem['dosageForm']) => {
    setSelectedForms((prev) =>
      prev.includes(val) ? prev.filter((item) => item !== val) : [...prev, val],
    );
  };

  const resetAll = () => {
    setActiveChip('All');
    setSelectedClasses([]);
    setSelectedForms([]);
    setMaxPrice(200000);
    setBpomOnly(true);
  };

  const filtered = useMemo(() => {
    return CATALOG_PREVIEW.filter((item) => {
      if (activeChip === 'Obat Bebas' && item.classification !== 'OBAT_BEBAS') return false;
      if (activeChip === 'Obat Keras' && item.classification !== 'OBAT_KERAS') return false;
      if (
        activeChip !== 'All' &&
        activeChip !== 'Obat Bebas' &&
        activeChip !== 'Obat Keras' &&
        item.category !== activeChip
      ) {
        return false;
      }
      if (selectedClasses.length > 0 && !selectedClasses.includes(item.classification)) {
        return false;
      }
      if (selectedForms.length > 0 && !selectedForms.includes(item.dosageForm)) {
        return false;
      }
      if (item.priceIdr > maxPrice) return false;
      if (bpomOnly && item.nie.length !== 15) return false;
      return true;
    });
  }, [activeChip, selectedClasses, selectedForms, maxPrice, bpomOnly]);

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-8 pt-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-cf-muted">
        <Link href="/" className="hover:text-cf-navy">
          Home
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-medium text-cf-ink">Pharmacy Catalog</span>
      </nav>

      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-cf-ink">
          Pharmacy Catalog
        </h1>
        <p className="font-mono text-xs text-cf-muted tabular-nums">
          {filtered.length} products shown
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Quick category filters">
        {QUICK_CHIPS.map((chip) => {
          const active = activeChip === chip;
          return (
            <button
              key={chip}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveChip(chip)}
              className={`rounded-pill border px-4 py-1.5 text-xs font-semibold transition-colors duration-micro ${
                active
                  ? 'border-cf-navy bg-cf-sky text-cf-navy'
                  : 'border-cf-border-strong bg-cf-surface text-cf-muted hover:bg-cf-cyan/70 hover:text-cf-navy'
              }`}
            >
              {chip}
            </button>
          );
        })}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <button
            type="button"
            aria-expanded={mobileFiltersOpen}
            aria-controls="catalog-filters-panel"
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            className="mb-3 inline-flex w-full items-center justify-between rounded-lg border border-cf-border-strong bg-cf-surface px-4 py-2.5 text-sm font-semibold text-cf-navy shadow-card lg:hidden"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              <span>Filters</span>
            </span>
            <span className="text-xs font-medium text-cf-muted">
              {mobileFiltersOpen ? 'Hide' : 'Show'}
            </span>
          </button>
          <div
            id="catalog-filters-panel"
            className={`${mobileFiltersOpen ? 'block' : 'hidden'} rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card lg:block`}
          >
            <div className="flex items-center justify-between border-b border-cf-border pb-3">
              <h2 className="inline-flex items-center gap-2 font-display text-sm font-semibold text-cf-ink">
                <SlidersHorizontal className="h-4 w-4 text-cf-navy" aria-hidden="true" />
                <span>Filters</span>
              </h2>
              <button
                type="button"
                onClick={resetAll}
                className="text-xs font-semibold text-cf-navy hover:underline"
              >
                Reset All
              </button>
            </div>

            <fieldset className="mt-4">
              <legend className="text-xs font-semibold text-cf-ink">Drug Classification</legend>
              <div className="mt-2.5 space-y-2">
                {CLASS_FILTERS.map((cls) => (
                  <label
                    key={cls.value}
                    className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                  >
                    <input
                      type="checkbox"
                      checked={selectedClasses.includes(cls.value)}
                      onChange={() => toggleClass(cls.value)}
                      className="h-4 w-4 rounded border-cf-border-strong accent-[#0F2942]"
                    />
                    <GolonganObatBadge classification={cls.value} compact />
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="mt-5 border-t border-cf-border pt-4">
              <legend className="text-xs font-semibold text-cf-ink">Dosage Form</legend>
              <div className="mt-2.5 space-y-2">
                {FORM_FILTERS.map((form) => (
                  <label
                    key={form}
                    className="flex cursor-pointer items-center gap-2 text-xs text-cf-ink"
                  >
                    <input
                      type="checkbox"
                      checked={selectedForms.includes(form)}
                      onChange={() => toggleForm(form)}
                      className="h-4 w-4 rounded border-cf-border-strong accent-[#0F2942]"
                    />
                    <span>{form}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-5 border-t border-cf-border pt-4">
              <label htmlFor="price-range" className="block text-xs font-semibold text-cf-ink">
                Max Price
              </label>
              <input
                id="price-range"
                type="range"
                min={10000}
                max={200000}
                step={5000}
                value={maxPrice}
                onChange={(event) => setMaxPrice(Number(event.target.value))}
                className="mt-2 w-full accent-[#0F2942]"
              />
              <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-cf-muted tabular-nums">
                <span>Rp 10.000</span>
                <span>{formatIdr(maxPrice)}</span>
              </div>
            </div>

            <div className="mt-5 border-t border-cf-border pt-4">
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-cf-ink">
                <span>BPOM Verified Only</span>
                <input
                  type="checkbox"
                  checked={bpomOnly}
                  onChange={(event) => setBpomOnly(event.target.checked)}
                  className="h-4 w-4 accent-[#0F2942]"
                />
              </label>
            </div>
          </div>
        </aside>

        <section aria-label="Pharmacy products" className="lg:col-span-9">
          {filtered.length === 0 ? (
            <EmptyState
              title="No matching medicines"
              description="Try clearing one of your category, classification, or price filters to view more verified products."
              action={
                <button
                  type="button"
                  onClick={resetAll}
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  Reset Filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((item, idx) => {
                const isKeras = item.classification === 'OBAT_KERAS';
                return (
                  <ScrollReveal key={item.id} index={idx}>
                    <article className="flex h-full flex-col overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card transition-colors duration-micro hover:border-cf-border-strong">
                      <div className="relative flex h-44 flex-col justify-between bg-gradient-to-br from-cf-cyan/70 to-white p-4">
                        <div className="flex items-start justify-between gap-2">
                          <GolonganObatBadge classification={item.classification} />
                          <button
                            type="button"
                            aria-label={`Save ${item.name} to wishlist`}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-cf-border bg-white/90 text-cf-muted transition-colors duration-micro hover:text-cf-navy"
                          >
                            <Heart className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                        <div className="flex items-center justify-center py-2">
                          <span className="inline-flex h-16 w-16 items-center justify-center rounded-lg border border-cf-border bg-cf-surface text-cf-navy shadow-card">
                            <Pill className="h-7 w-7" aria-hidden="true" />
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-medium text-cf-muted">
                          <span className="inline-flex items-center gap-1 text-[#15803D]">
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>BPOM Verified</span>
                          </span>
                          <span className="font-mono tabular-nums">{item.nie}</span>
                        </div>
                      </div>

                      <div className="flex flex-1 flex-col p-4">
                        <h3 className="font-display text-base font-semibold text-cf-ink">
                          {item.name}
                        </h3>
                        <p className="mt-0.5 text-xs text-cf-muted">
                          {item.manufacturer} · {item.pack}
                        </p>

                        <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                          <span className="font-mono text-base font-semibold text-cf-ink tabular-nums">
                            {formatIdr(item.priceIdr)}
                          </span>
                          {isKeras ? (
                            <Link
                              href="/doctors"
                              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-3.5 py-2 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
                            >
                              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Consult Doctor</span>
                            </Link>
                          ) : (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
                            >
                              <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Add to Cart</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  </ScrollReveal>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
