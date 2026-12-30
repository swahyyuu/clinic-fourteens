import { formatIdr } from '@clinic-fourteens/shared';
import {
  Activity,
  AlertCircle,
  Calendar,
  ChevronRight,
  FlaskConical,
  Info,
  Package,
  Pill,
  ShieldAlert,
  ShieldCheck,
  Star,
  Stethoscope,
  Thermometer,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { EmptyState } from '@/components/ui/UiStates';
import type { PharmacyProductDetail } from '@/lib/pharmacy-api';
import { fetchServerPublicJson } from '@/lib/public-api';
import { ConsultSpecialistSection } from './ConsultSpecialistSection';
import { ProductDetailActions } from './ProductDetailActions';
import { ProductDetailTabs } from './ProductDetailTabs';
import { ProductFlowsSection } from './ProductFlowsSection';
import { RelatedHealthArticlesSection } from './RelatedHealthArticlesSection';

export const dynamic = 'force-dynamic';

interface ProductDetailPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: ProductDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const res = await fetchServerPublicJson<PharmacyProductDetail>(`/api/public/pharmacy/${slug}`);
  if (!res.ok) {
    return { title: 'Medicine Not Found — Clinic Fourteens' };
  }
  return {
    title: `${res.data.name} — BPOM ${res.data.bpomNie} | Clinic Fourteens`,
    description: `${res.data.name} (${res.data.classification.label}). ${res.data.indications}`,
  };
}

export default async function ProductDetailPage({ params }: ProductDetailPageProps) {
  const { slug } = await params;
  const res = await fetchServerPublicJson<PharmacyProductDetail>(
    `/api/public/pharmacy/${slug}?doctorPage=1&doctorPageSize=4`,
  );
  if (!res.ok) {
    notFound();
  }

  const product = res.data;

  const clinicalLeftColumn = [
    { title: 'Active Ingredients', value: product.activeIngredients, icon: FlaskConical },
    { title: 'Indications (Best Used For)', value: product.indications, icon: Stethoscope },
    { title: 'Target Symptoms', value: product.targetSymptoms, icon: Activity },
    { title: 'Dosage & Administration', value: product.dosageAdministration, icon: Pill },
  ] as const;

  const clinicalRightColumn = [
    { title: 'Contraindications', value: product.contraindications, icon: ShieldAlert },
    { title: 'Side Effects', value: product.sideEffects, icon: AlertCircle },
    { title: 'Storage Conditions', value: product.storageConditions, icon: Thermometer },
  ] as const;

  const doctorPagination = product.recommendedSpecialistsPagination ?? {
    page: 1,
    pageSize: 4,
    total: product.recommendedSpecialists.length,
    totalItems: product.recommendedSpecialists.length,
    totalPages: 1,
  };

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-14 pt-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-cf-muted">
        <Link href="/" className="hover:text-cf-navy">
          Home
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <Link href="/pharmacy" className="hover:text-cf-navy">
          Pharmacy Catalog
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-medium text-cf-ink">{product.name}</span>
      </nav>

      {/* Top Overview Grid */}
      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Clean product image container — no badges floating over image */}
        <div className="flex flex-col items-center justify-center rounded-lg border border-cf-border bg-gradient-to-br from-cf-cyan/70 to-white p-10 shadow-card lg:col-span-5">
          {product.imageUrls && product.imageUrls.length > 0 ? (
            <div className="w-full space-y-3">
              <div className="flex aspect-square max-h-80 w-full items-center justify-center overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card">
                <img
                  src={product.imageUrls[0]}
                  alt={`${product.name} package photo`}
                  className="h-full w-full object-contain p-4"
                />
              </div>
              {product.imageUrls.length > 1 ? (
                <div className="flex flex-wrap justify-center gap-2">
                  {product.imageUrls.slice(1).map((url, idx) => (
                    <img
                      key={url}
                      src={url}
                      alt={`${product.name} gallery photo ${idx + 2}`}
                      className="h-14 w-14 rounded-md border border-cf-border bg-cf-surface object-cover"
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex h-40 w-40 items-center justify-center rounded-lg border border-cf-border bg-cf-surface text-cf-navy shadow-card">
              <Pill className="h-16 w-16" aria-hidden="true" />
            </div>
          )}
          <p className="mt-6 font-mono text-xs text-cf-muted tabular-nums">
            {product.bpomNie} · {product.dosageForm.name}
          </p>
        </div>

        {/* Main product details card */}
        <div className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card lg:col-span-7">
          <p className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
            {product.category.name}
          </p>

          {/* Title + classification & BPOM Verified badges cleanly beside title */}
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-[28px] font-bold leading-tight tracking-[-0.02em] text-cf-ink">
              {product.name}
            </h1>
            <GolonganObatBadge classification={product.classification.code} />
            <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-xs font-semibold text-[#14532D]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>BPOM Verified</span>
            </span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <span className="font-mono text-2xl font-bold text-cf-ink tabular-nums">
              {formatIdr(product.priceIdr)}
            </span>
            <span className="inline-flex items-center gap-1 rounded-pill border border-cf-border bg-white px-2.5 py-0.5 text-xs font-medium text-cf-muted tabular-nums">
              <Star className="h-3.5 w-3.5 text-cf-umber" aria-hidden="true" />
              <span>
                {product.reviewCount > 0
                  ? `${product.avgRating.toFixed(1)} (${product.reviewCount} reviews)`
                  : 'No verified reviews yet'}
              </span>
            </span>
            <span
              className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-xs font-semibold ${
                product.inStock
                  ? 'bg-[#DCFCE7] text-[#14532D]'
                  : 'bg-[#FEE2E2] text-[#7F1D1D]'
              }`}
            >
              {product.inStock ? 'Stock Available' : 'Stock Unavailable'}
            </span>
          </div>

          {/* Obat Bebas Terbatas Blue-Dot Warning & Dosage Banner */}
          {product.isObatTerbatas ? (
            <div
              role="note"
              className="mt-5 rounded-lg border border-[#93C5FD] bg-[#DBEAFE] p-4 text-sm text-[#1E3A8A]"
            >
              <div className="flex items-start gap-2.5">
                <Info className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-display text-sm font-bold">
                    Obat Bebas Terbatas — Follow Dosage &amp; Warning Notice
                  </p>
                  <p className="mt-1 text-xs leading-relaxed">
                    Read the label carefully before use. Do not exceed the recommended dosage. If
                    symptoms persist, consult a licensed specialist at Clinic Fourteens.
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          <ProductDetailActions
            productId={product.id}
            slug={product.slug}
            productName={product.name}
            unitPriceIdr={product.priceIdr}
            isObatKeras={product.isObatKeras}
            availableStock={product.availableStock}
          />

          {/* Product Details Card Tabs */}
          <ProductDetailTabs
            activeIngredients={product.activeIngredients}
            indications={product.indications}
            targetSymptoms={product.targetSymptoms}
            dosageAdministration={product.dosageAdministration}
            contraindications={product.contraindications}
            sideEffects={product.sideEffects}
            storageConditions={product.storageConditions}
            bpomNie={product.bpomNie}
            bpomIssueDate={product.bpomIssueDate}
            bpomValidUntil={product.bpomValidUntil}
            cpobCertRef={product.cpobCertRef}
            manufacturerName={product.manufacturer.companyName}
            manufacturerLocation={`${product.manufacturer.city}, ${product.manufacturer.country}`}
          />

          {/* Earliest Active Unexpired Batch (FEFO) */}
          <dl className="mt-5 border-t border-cf-border pt-4">
            <div className="rounded-md border border-cf-border bg-white p-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <Package className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                <span>Earliest Active Unexpired Batch (FEFO)</span>
              </dt>
              {product.earliestBatch ? (
                <dd className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-cf-ink">
                  <span className="font-mono font-semibold tabular-nums">
                    {product.earliestBatch.batchLotCode}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-cf-muted tabular-nums">
                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                    MFG {product.earliestBatch.manufactureDate}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono font-medium text-cf-navy tabular-nums">
                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                    EXP {product.earliestBatch.expiryDate}
                  </span>
                </dd>
              ) : (
                <dd className="mt-1 text-xs text-cf-muted">
                  No active unexpired batches currently available.
                </dd>
              )}
            </div>
          </dl>
        </div>
      </div>

      {/* Consult Specialist — clean white/transparent card with bold red heading & pagination */}
      <ConsultSpecialistSection
        productId={product.id}
        productSlug={product.slug}
        productName={product.name}
        isObatKeras={product.isObatKeras}
        initialDoctors={product.recommendedSpecialists}
        initialPagination={doctorPagination}
      />

      {/* Animated Shipping & Consumption Flows (Item #15) */}
      <ProductFlowsSection />

      {/* Clinical & Handling Ways — ONE clean card with 2 balanced columns on desktop */}
      <section aria-labelledby="clinical-ways-heading" className="mt-8">
        <div className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-8">
          <h2
            id="clinical-ways-heading"
            className="font-display text-xl font-bold tracking-[-0.015em] text-cf-ink"
          >
            Clinical &amp; Handling Ways
          </h2>
          <div className="mt-6 grid grid-cols-1 gap-8 md:grid-cols-2">
            <div className="space-y-5">
              {clinicalLeftColumn.map((section) => {
                const Icon = section.icon;
                return (
                  <div key={section.title} className="border-b border-cf-border pb-4 last:border-b-0 last:pb-0">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-cf-cyan text-cf-navy">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <h3 className="font-display text-sm font-semibold text-cf-ink">
                        {section.title}
                      </h3>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-cf-muted">{section.value}</p>
                  </div>
                );
              })}
            </div>
            <div className="space-y-5 md:border-l md:border-cf-border md:pl-8">
              {clinicalRightColumn.map((section) => {
                const Icon = section.icon;
                return (
                  <div key={section.title} className="border-b border-cf-border pb-4 last:border-b-0 last:pb-0">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-cf-cyan text-cf-navy">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <h3 className="font-display text-sm font-semibold text-cf-ink">
                        {section.title}
                      </h3>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-cf-muted">{section.value}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Product Review section (media/filters/helpful upgrades belong in Wave rc1-5) */}
      <section aria-labelledby="product-review-heading" className="mt-8">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="product-review-heading"
            className="font-display text-xl font-bold tracking-[-0.015em] text-cf-ink"
          >
            Product Review
          </h2>
          <span className="font-mono text-xs text-cf-muted tabular-nums">
            {product.reviewCount} verified {product.reviewCount === 1 ? 'review' : 'reviews'}
          </span>
        </div>
        <div className="mt-4">
          {product.reviews && product.reviews.length > 0 ? (
            <ul className="space-y-3" aria-label="Customer reviews">
              {product.reviews.map((rev) => (
                <li
                  key={rev.id}
                  className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-bold text-cf-ink">
                        {rev.reviewerName}
                      </span>
                      {rev.isVerifiedPurchase ? (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Verified Purchase</span>
                        </span>
                      ) : null}
                      {rev.isDoctorBadge ? (
                        <span className="rounded-pill bg-cf-cyan px-2 py-0.5 text-[10px] font-semibold text-cf-navy">
                          Doctor
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-cf-muted">
                      <span
                        aria-label={`${rev.rating} out of 5 stars`}
                        className="inline-flex items-center gap-0.5 font-mono font-semibold text-cf-umber tabular-nums"
                      >
                        <Star className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{rev.rating}/5</span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums">{rev.createdAtWib}</span>
                    </div>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-cf-ink">{rev.comment}</p>
                  {rev.photoUrls.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {rev.photoUrls.map((url) => (
                        <img
                          key={url}
                          src={url}
                          alt={`Review photo by ${rev.reviewerName}`}
                          width={96}
                          height={96}
                          className="h-24 w-24 rounded-md border border-cf-border object-cover"
                        />
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<Star className="h-5 w-5" aria-hidden="true" />}
              title="No verified reviews yet"
              description="Reviews can be submitted by patients once their completed order containing this medicine is confirmed received."
            />
          )}
        </div>
      </section>

      {/* Related Health Articles directly underneath Product Review */}
      <RelatedHealthArticlesSection articles={product.relatedArticles ?? []} />
    </div>
  );
}
