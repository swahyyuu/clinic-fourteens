import type { ConsultationDiscountType } from '@clinic-fourteens/shared';
import { Stethoscope } from 'lucide-react';
import type { Metadata } from 'next';
import { fetchServerPublicJson, type DoctorsListResponse } from '@/lib/public-api';
import { getServerCookieHeader } from '@/lib/server-auth';
import {
  DoctorDirectoryClient,
  type DoctorDirectoryInitialFilters,
} from '../DoctorDirectoryClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Doctor Lists — Clinic Fourteens',
  description:
    'Browse licensed Indonesian specialist doctors with transparent IDR consultation fees, active discounts, work experience, and verifiable STR/SIP credentials.',
};

const VALID_CONSULT_TYPES = new Set<ConsultationDiscountType>([
  'APPOINTMENT',
  'LIVE_CONSULTATION',
  'OBAT_KERAS_CONSULTATION',
]);

function readMulti(val: string | string[] | undefined): string[] {
  if (!val) return [];
  const raw = Array.isArray(val) ? val : [val];
  return Array.from(
    new Set(
      raw
        .flatMap((entry) => entry.split(','))
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  );
}

function readSingle(val: string | string[] | undefined): string {
  if (!val) return '';
  return (Array.isArray(val) ? val[0] ?? '' : val).trim();
}

export default async function DoctorsDirectoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const cookieHeader = await getServerCookieHeader();
  const hasSessionCookie = Boolean(cookieHeader);

  const specialties = readMulti(sp.specialty)
    .map((v) => v.toLowerCase())
    .filter((v) => v !== 'all');
  const specialtyIds = readMulti(sp.specialtyIds).filter((v) =>
    /^[0-9a-f-]{36}$/i.test(v),
  );
  const q = readSingle(sp.q).slice(0, 100);
  const consultationTypes = readMulti(sp.consultationTypes)
    .map((v) => v.toUpperCase() as ConsultationDiscountType)
    .filter((v) => VALID_CONSULT_TYPES.has(v));
  const hasDiscountRaw = readSingle(sp.hasDiscount).toLowerCase();
  const hasDiscount = hasDiscountRaw === 'true' || hasDiscountRaw === '1';
  const onlineNowRaw = readSingle(sp.onlineNow).toLowerCase();
  const onlineNow = hasSessionCookie && (onlineNowRaw === 'true' || onlineNowRaw === '1');
  const minFeeIdr = readSingle(sp.minFeeIdr).replace(/[^0-9]/g, '');
  const maxFeeIdr = readSingle(sp.maxFeeIdr).replace(/[^0-9]/g, '');
  const rawPage = Number(readSingle(sp.page));
  const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage : 1;

  const apiParams = new URLSearchParams();
  if (specialties.length > 0) apiParams.set('specialty', specialties.join(','));
  if (specialtyIds.length > 0) apiParams.set('specialtyIds', specialtyIds.join(','));
  if (q) apiParams.set('q', q);
  if (consultationTypes.length > 0) {
    apiParams.set('consultationTypes', consultationTypes.join(','));
  }
  if (hasDiscount) apiParams.set('hasDiscount', 'true');
  if (onlineNow) apiParams.set('onlineNow', 'true');
  if (minFeeIdr) apiParams.set('minFeeIdr', minFeeIdr);
  if (maxFeeIdr) apiParams.set('maxFeeIdr', maxFeeIdr);
  if (page > 1) apiParams.set('page', String(page));

  const apiPath = apiParams.toString()
    ? `/api/public/doctors?${apiParams.toString()}`
    : '/api/public/doctors';

  const result = await fetchServerPublicJson<DoctorsListResponse>(apiPath, {
    cookieHeader: cookieHeader || undefined,
  });

  const resolvedSpecialties = [...specialties];
  if (specialtyIds.length > 0 && result.ok && result.data.items.length > 0) {
    const allowedSlugs = new Set(result.data.specialties.map((s) => s.slug));
    for (const doc of result.data.items) {
      if (
        allowedSlugs.has(doc.specialization.slug) &&
        !resolvedSpecialties.includes(doc.specialization.slug)
      ) {
        resolvedSpecialties.push(doc.specialization.slug);
      }
    }
  }

  const initialFilters: DoctorDirectoryInitialFilters = {
    specialties: resolvedSpecialties,
    consultationTypes,
    hasDiscount,
    onlineNow: result.ok && result.data.viewerAuthenticated ? onlineNow : false,
    minFeeIdr,
    maxFeeIdr,
  };

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-10 pt-10 sm:px-6 lg:pt-14">
      <header className="mb-8">
        <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
          <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Licensed Specialists</span>
        </span>
        <h1 className="mt-3 font-display text-[clamp(1.75rem,3vw,2.5rem)] font-bold tracking-[-0.02em] text-cf-ink">
          Doctor Lists
        </h1>
        <p className="mt-1.5 text-sm text-cf-muted">
          Regular clinic hours 09:00–16:00 WIB (break hours 11:30–13:00 WIB). After-hours live consultations carry the normal fee.
        </p>
      </header>

      <DoctorDirectoryClient
        initialData={result.ok ? result.data : null}
        initialError={!result.ok}
        initialQuery={q}
        initialFilters={initialFilters}
      />
    </div>
  );
}
