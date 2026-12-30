import { HelpCircle } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { fetchServerPublicJson, type FaqResponse } from '@/lib/public-api';
import { FaqAccordionClient } from './FaqAccordionClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'FAQ Center — Clinic Fourteens',
  description:
    'Searchable frequently asked questions covering BPOM pharmacy verification, Obat Keras E-Prescriptions, 15-minute live consultation, clinic appointments, Paid Finality, and UU PDP privacy.',
};

const FALLBACK_TOPICS = [
  'Pharmacy & BPOM',
  'Obat Keras & E-Prescription',
  'Live Chat',
  'Clinic Appointments',
  'Payments & Paid Finality',
  'Privacy & UU PDP',
];

export default async function FaqPage() {
  const result = await fetchServerPublicJson<FaqResponse>('/api/public/faq');
  const items = result.ok ? result.data.items : [];
  const topics = result.ok && result.data.topics.length > 0 ? result.data.topics : FALLBACK_TOPICS;

  return (
    <div className="mx-auto max-w-[960px] px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
      <header className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
            <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Help &amp; Guidance</span>
          </span>
          <h1 className="mt-3 font-display text-[clamp(1.75rem,3vw,2.5rem)] font-bold tracking-[-0.02em] text-cf-ink">
            Frequently Asked Questions
          </h1>
          <p className="mt-1.5 text-sm text-cf-muted">
            Search for specific Clinic Fourteens rules and policies.
          </p>
        </div>
        <Link
          href="/guide"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy shadow-card transition-colors duration-micro hover:border-cf-navy hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
        >
          Read user guide
        </Link>
      </header>

      <FaqAccordionClient initialItems={items} topics={topics} initialError={!result.ok} />
    </div>
  );
}
