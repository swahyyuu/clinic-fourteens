import { Stethoscope } from 'lucide-react';
import type { Metadata } from 'next';
import { fetchServerPublicJson, type DoctorsListResponse } from '@/lib/public-api';
import { getServerCookieHeader } from '@/lib/server-auth';
import { DoctorDirectoryClient } from '../DoctorDirectoryClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Doctor Lists — Clinic Fourteens',
  description:
    'Browse licensed Indonesian specialist doctors with transparent IDR consultation fees, active discounts, work experience, and verifiable STR/SIP credentials.',
};

export default async function DoctorsDirectoryPage() {
  const cookieHeader = await getServerCookieHeader();
  const result = await fetchServerPublicJson<DoctorsListResponse>('/api/public/doctors', {
    cookieHeader: cookieHeader || undefined,
  });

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
      />
    </div>
  );
}
