import type { Metadata } from 'next';
import { fetchServerPublicJson } from '@/lib/public-api';
import type { PharmacyCatalogResponse } from '@/lib/pharmacy-api';
import { PharmacyCatalogClient } from '../PharmacyCatalogClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pharmacy Catalog — Clinic Fourteens',
  description:
    'Browse BPOM-verified OTC and prescription medicines with CPOB provenance and unexpired FEFO batch availability.',
};

interface PharmacyPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstString(val: string | string[] | undefined): string {
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return '';
}

export default async function PharmacyCatalogPage({ searchParams }: PharmacyPageProps) {
  const sp = await searchParams;
  const q = firstString(sp.q).trim().slice(0, 100);
  const category = firstString(sp.category).trim();
  const classificationRaw = firstString(sp.classification).trim();
  const classification = classificationRaw
    ? classificationRaw
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
    : [];
  const dosageFormRaw = firstString(sp.dosageForm).trim();
  const dosageForm = dosageFormRaw
    ? dosageFormRaw
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean)
    : [];
  const inStock = firstString(sp.inStock) === 'true';
  const minPriceIdr = firstString(sp.minPriceIdr).trim();
  const maxPriceIdr = firstString(sp.maxPriceIdr).trim();
  const sortRaw = firstString(sp.sort);
  const sort =
    sortRaw === 'price_asc' || sortRaw === 'price_desc' || sortRaw === 'top_rated'
      ? sortRaw
      : 'relevance';
  const pageNum = Math.max(1, Number.parseInt(firstString(sp.page) || '1', 10) || 1);

  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (category) qs.set('category', category);
  if (classification.length > 0) qs.set('classification', classification.join(','));
  if (dosageForm.length > 0) qs.set('dosageForm', dosageForm.join(','));
  if (inStock) qs.set('inStock', 'true');
  if (minPriceIdr) qs.set('minPriceIdr', minPriceIdr);
  if (maxPriceIdr) qs.set('maxPriceIdr', maxPriceIdr);
  if (sort !== 'relevance') qs.set('sort', sort);
  qs.set('page', String(pageNum));
  qs.set('pageSize', '12');

  const result = await fetchServerPublicJson<PharmacyCatalogResponse>(
    `/api/public/pharmacy?${qs.toString()}`,
  );

  return (
    <PharmacyCatalogClient
      initialData={result.ok ? result.data : null}
      initialQuery={{
        q,
        category,
        classification,
        dosageForm,
        inStock,
        minPriceIdr,
        maxPriceIdr,
        sort,
        page: pageNum,
      }}
    />
  );
}
