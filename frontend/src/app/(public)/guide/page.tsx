import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { GuideAccordionClient } from './GuideAccordionClient';

export const metadata: Metadata = {
  title: 'User Guide — Clinic Fourteens',
  description:
    'Learn how Clinic Fourteens handles BPOM-verified pharmacy orders, Obat Keras E-Prescriptions, 15-minute live chats, 30-minute appointments, Paid Finality, and UU PDP privacy.',
};

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-[1000px] px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
      <header className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-10">
        <h1 className="font-display text-[clamp(1.75rem,3vw,2.5rem)] font-bold leading-tight tracking-[-0.02em] text-cf-ink">
          Clinic Fourteens User Guide
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-cf-muted">
          Everything you need to know about BPOM verification, Obat Keras E-Prescriptions,
          15-minute consultations, 30-minute appointments, Paid Finality, and UU PDP privacy.
        </p>
      </header>

      <div className="mt-8">
        <GuideAccordionClient />
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-cf-border bg-cf-cyan/50 p-6">
        <div>
          <h2 className="font-display text-base font-semibold text-cf-navy">
            Still have a specific question?
          </h2>
          <p className="mt-1 text-sm text-cf-muted">
            Search our FAQ center or review licensed doctor credentials directly.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/faq"
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
          >
            <span>Open FAQ Center</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/doctors"
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-4 py-2 text-sm font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-umber focus-visible:ring-offset-2"
          >
            <span>Browse Doctors</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
