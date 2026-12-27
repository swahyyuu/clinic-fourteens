import { ShieldCheck, Stethoscope } from 'lucide-react';
import type { Metadata } from 'next';
import { fetchServerPublicJson, type DoctorsListResponse } from '@/lib/public-api';
import { DoctorDirectoryClient } from './DoctorDirectoryClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Specialist Doctors — Clinic Fourteens',
  description:
    'Browse licensed Indonesian specialist doctors across 5 V1 specialties with live WIB chat availability, transparent IDR fees, and verifiable STR/SIP credentials.',
};

export default async function DoctorsDirectoryPage() {
  const result = await fetchServerPublicJson<DoctorsListResponse>('/api/public/doctors');

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
      <header className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
            <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Licensed Specialists</span>
          </span>
          <h1 className="mt-3 font-display text-[clamp(1.75rem,3vw,2.5rem)] font-bold tracking-[-0.02em] text-cf-ink">
            Specialist Doctor Directory
          </h1>
          <p className="mt-1.5 text-sm text-cf-muted">
            Regular hours 09:00–16:00 WIB (break window 11:30–13:00 WIB). After-hours Lembur consultations carry the normal fee.
          </p>
        </div>
        {result.ok ? (
          <p className="inline-flex items-center gap-1.5 font-mono text-xs text-cf-muted tabular-nums">
            <ShieldCheck className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
            <span>Updated {result.data.generatedAtWib}</span>
          </p>
        ) : null}
      </header>

      <DoctorDirectoryClient
        initialData={result.ok ? result.data : null}
        initialError={!result.ok}
      />
    </div>
  );
}
