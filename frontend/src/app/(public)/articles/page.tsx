import { BookOpen } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { fetchServerPublicJson, type ArticlesListResponse } from '@/lib/public-api';
import { ArticlesFilterClient } from './ArticlesFilterClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Health Guide Articles — Clinic Fourteens',
  description:
    'Published, editorially reviewed Indonesian pharmacy, BPOM verification, medication safety, and telemedicine health articles.',
};

export default async function ArticlesIndexPage() {
  const result = await fetchServerPublicJson<ArticlesListResponse>(
    '/api/public/articles?page=1&pageSize=12',
  );

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
      <header className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Health Guide</span>
          </span>
          <h1 className="mt-3 font-display text-[clamp(1.75rem,3vw,2.5rem)] font-bold tracking-[-0.02em] text-cf-ink">
            Published Health Articles
          </h1>
          <p className="mt-1.5 text-sm text-cf-muted">
            Practical clinical guidance approved by Clinic Fourteens medical reviewers.
          </p>
        </div>
        <div className="flex items-center gap-4 text-sm font-semibold text-cf-navy">
          <Link href="/guide" className="hover:underline">
            Usage Guide
          </Link>
          <Link href="/faq" className="hover:underline">
            FAQ Center
          </Link>
        </div>
      </header>

      <ArticlesFilterClient
        initialData={result.ok ? result.data : null}
        initialError={!result.ok}
      />
    </div>
  );
}
