import { ArrowLeft, BookOpen, Clock, ShieldCheck, UserCheck } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  fetchServerPublicJson,
  formatWibDate,
  getPublicSiteOrigin,
  type PublicArticleDetail,
} from '@/lib/public-api';

export const dynamic = 'force-dynamic';

interface ArticlePageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: ArticlePageProps): Promise<Metadata> {
  const { slug } = await params;
  const result = await fetchServerPublicJson<PublicArticleDetail>(
    `/api/public/articles/${encodeURIComponent(slug)}`,
  );
  if (!result.ok) {
    return { title: 'Article Not Found — Clinic Fourteens' };
  }
  const article = result.data;
  const canonicalUrl = `${getPublicSiteOrigin()}/articles/${article.slug}`;
  return {
    title: `${article.metaTitle} — Clinic Fourteens`,
    description: article.metaDescription,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title: article.metaTitle,
      description: article.metaDescription,
      type: 'article',
      url: canonicalUrl,
      publishedTime: article.publishedAt ?? undefined,
      modifiedTime: article.updatedAt,
    },
  };
}

export default async function ArticleDetailPage({ params }: ArticlePageProps) {
  const { slug } = await params;
  const result = await fetchServerPublicJson<PublicArticleDetail>(
    `/api/public/articles/${encodeURIComponent(slug)}`,
  );
  if (!result.ok) {
    notFound();
  }

  const article = result.data;
  const canonicalUrl = `${getPublicSiteOrigin()}/articles/${article.slug}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.metaDescription,
    datePublished: article.publishedAt ?? article.updatedAt,
    dateModified: article.updatedAt,
    author: {
      '@type': 'Person',
      name: article.authorName,
    },
    publisher: {
      '@type': 'Organization',
      name: 'Clinic Fourteens',
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl,
    },
  };

  // Safe JSON-LD escaping to prevent </script> breakout
  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, '\\u003c');

  return (
    <article className="mx-auto max-w-[820px] px-4 pb-10 pt-10 sm:px-6 lg:pt-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd }}
      />

      <Link
        href="/articles"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to Health Articles</span>
      </Link>

      <header className="mt-5 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-8">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-3 py-0.5 font-semibold text-cf-navy">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            {article.category}
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-cf-muted tabular-nums">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {article.readingTimeMinutes} min read
          </span>
          <span className="text-cf-muted">{formatWibDate(article.publishedAt)}</span>
        </div>

        <h1 className="mt-4 font-display text-[clamp(1.75rem,3vw,2.35rem)] font-bold leading-tight tracking-[-0.02em] text-cf-ink">
          {article.title}
        </h1>

        <div className="mt-5 flex flex-wrap gap-4 border-t border-cf-border pt-4 text-xs text-cf-muted">
          <span className="inline-flex items-center gap-1.5">
            <UserCheck className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
            <span>
              Author: <strong className="text-cf-ink">{article.authorName}</strong>
            </span>
          </span>
          {article.reviewerName ? (
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
              <span>
                Reviewed by: <strong className="text-cf-ink">{article.reviewerName}</strong>
              </span>
            </span>
          ) : null}
        </div>
      </header>

      {article.coverImageUrl ? (
        <figure className="mt-6 overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card">
          <img
            src={article.coverImageUrl}
            alt={`Cover image for ${article.title}`}
            loading="lazy"
            decoding="async"
            className="aspect-[16/9] w-full object-cover"
          />
        </figure>
      ) : (
        <div
          role="img"
          aria-label={`Illustration banner for ${article.title}`}
          className="mt-6 flex aspect-[16/9] w-full items-center justify-center rounded-lg border border-cf-border bg-gradient-to-br from-cf-cyan via-cf-sky/60 to-cf-surface p-8 text-center shadow-card"
        >
          <div className="max-w-md space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-pill bg-cf-surface/90 px-3 py-1 text-xs font-semibold text-cf-navy">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Clinic Fourteens Clinical Editorial
            </span>
            <p className="font-display text-lg font-semibold text-cf-navy">{article.category}</p>
          </div>
        </div>
      )}

      <div
        className="mt-6 space-y-4 rounded-lg border border-cf-border bg-cf-surface p-6 text-[15px] leading-[1.7] text-cf-ink shadow-card sm:p-8 [&_a]:font-semibold [&_a]:text-cf-navy [&_a]:underline [&_h2]:mt-6 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mt-4 [&_h3]:font-display [&_h3]:text-lg [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-cf-ink"
        dangerouslySetInnerHTML={{ __html: article.bodyHtml }}
      />

      <aside className="mt-8 rounded-lg border border-cf-border bg-cf-cyan/40 p-6">
        <p className="font-display text-sm font-semibold text-cf-navy">
          Need personalized medical advice?
        </p>
        <p className="mt-1 text-xs text-cf-muted">
          Health articles are informational. Consult a licensed Clinic Fourteens specialist for
          diagnosis or prescription needs.
        </p>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <Link
            href="/doctors"
            className="rounded-pill bg-cf-apricot px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover"
          >
            Consult a Specialist
          </Link>
          <Link
            href="/pharmacy"
            className="rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            Browse OTC Pharmacy
          </Link>
        </div>
      </aside>
    </article>
  );
}
