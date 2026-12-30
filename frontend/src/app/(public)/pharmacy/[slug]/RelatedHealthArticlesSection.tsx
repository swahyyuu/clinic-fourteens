'use client';

import { ARTICLE_DRUG_TAG_LABELS, type ArticleDrugTag } from '@clinic-fourteens/shared';
import { BookOpen } from 'lucide-react';
import Link from 'next/link';
import { LazySection } from '@/components/ui/LazySection';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import { SkeletonCardGrid } from '@/components/ui/UiStates';
import type { RelatedHealthArticle } from '@/lib/pharmacy-api';

interface RelatedHealthArticlesSectionProps {
  articles: RelatedHealthArticle[];
}

export function RelatedHealthArticlesSection({
  articles,
}: RelatedHealthArticlesSectionProps) {
  if (!articles || articles.length === 0) {
    return null;
  }

  return (
    <section
      id="related-health-articles"
      aria-labelledby="related-health-articles-heading"
      className="mt-8"
    >
      <h2
        id="related-health-articles-heading"
        className="font-display text-xl font-bold tracking-[-0.015em] text-cf-ink"
      >
        Related Health Articles
      </h2>
      <LazySection
        anchorId="related-health-articles-grid"
        className="mt-4"
        fallback={
          <SkeletonCardGrid
            count={3}
            colsClass="grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
            cardHeightClass="h-44"
            label="Loading related health articles"
          />
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {articles.map((article, idx) => {
            const tagLabel =
              ARTICLE_DRUG_TAG_LABELS[article.articleTag as ArticleDrugTag] ?? article.articleTag;
            return (
              <ScrollReveal3D key={article.slug} index={idx}>
                <Link
                  href={`/articles/${article.slug}`}
                  className="cf-card-interactive flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card hover:border-cf-border-strong hover:shadow-nav focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2.5 py-0.5 font-semibold text-cf-navy">
                      <BookOpen className="h-3 w-3" aria-hidden="true" />
                      <span>{tagLabel}</span>
                    </span>
                    <span className="text-cf-muted">{article.category}</span>
                  </div>
                  <h3 className="mt-3 font-display text-base font-semibold leading-snug text-cf-ink">
                    {article.title}
                  </h3>
                  <p className="mt-auto flex items-center justify-between gap-2 pt-4 text-xs text-cf-muted">
                    <span>{article.authorName}</span>
                    {article.publishedAtWib ? (
                      <span className="font-mono tabular-nums">{article.publishedAtWib}</span>
                    ) : null}
                  </p>
                </Link>
              </ScrollReveal3D>
            );
          })}
        </div>
      </LazySection>
    </section>
  );
}
