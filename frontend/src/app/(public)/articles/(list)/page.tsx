import { BookOpen } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { fetchServerPublicJson, type ArticlesListResponse } from '@/lib/public-api';
import { ArticlesFilterClient } from '../ArticlesFilterClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Health Articles — Clinic Fourteens',
  description:
    'Published, editorially reviewed Indonesian pharmacy, BPOM verification, medication safety, and telemedicine health articles.',
};

interface ArticlesIndexPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function toArray(val: string | string[] | undefined): string[] {
  if (!val) return [];
  const raw = Array.isArray(val) ? val : [val];
  return Array.from(
    new Set(
      raw
        .flatMap((item) => item.split(','))
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export default async function ArticlesIndexPage({ searchParams }: ArticlesIndexPageProps) {
  const sp = await searchParams;
  const initialCategory = typeof sp.category === 'string' && sp.category.trim() ? sp.category.trim() : 'All';
  const initialQuery = typeof sp.q === 'string' ? sp.q.trim() : '';
  const initialDrugCategories = toArray(sp.drugCategory);
  const initialTags = toArray(sp.tag).map((t) => t.toUpperCase());
  const initialWriters = toArray(sp.writer);

  const params = new URLSearchParams({ page: '1', pageSize: '12' });
  if (initialCategory !== 'All') params.set('category', initialCategory);
  if (initialQuery) params.set('q', initialQuery);
  for (const dc of initialDrugCategories) params.append('drugCategory', dc);
  for (const tg of initialTags) params.append('tag', tg);
  for (const wr of initialWriters) params.append('writer', wr);

  const result = await fetchServerPublicJson<ArticlesListResponse>(
    `/api/public/articles?${params.toString()}`,
  );

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
      <header className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Health Articles</span>
          </span>
          <h1 className="mt-3 font-display text-[clamp(1.75rem,3vw,2.5rem)] font-bold tracking-[-0.02em] text-cf-ink">
            Published Health Articles
          </h1>
          <p className="mt-1.5 text-sm text-cf-muted">
            Practical clinical guidance approved by Clinic Fourteens medical reviewers.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link
            href="/guide"
            className="inline-flex items-center rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy shadow-card transition-colors duration-micro hover:border-cf-navy hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
          >
            User Guide
          </Link>
          <Link
            href="/faq"
            className="inline-flex items-center rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy shadow-card transition-colors duration-micro hover:border-cf-navy hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
          >
            FAQ Center
          </Link>
        </div>
      </header>

      <ArticlesFilterClient
        initialData={result.ok ? result.data : null}
        initialError={!result.ok}
        initialCategory={initialCategory}
        initialQuery={initialQuery}
        initialDrugCategories={initialDrugCategories}
        initialTags={initialTags}
        initialWriters={initialWriters}
      />
    </div>
  );
}
