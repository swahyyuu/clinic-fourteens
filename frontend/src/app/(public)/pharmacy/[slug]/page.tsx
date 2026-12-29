import { formatIdr } from '@clinic-fourteens/shared';
import {
  Activity,
  AlertCircle,
  Building2,
  Calendar,
  ChevronRight,
  FlaskConical,
  Info,
  MessageSquare,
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
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { EmptyState } from '@/components/ui/UiStates';
import type { PharmacyProductDetail } from '@/lib/pharmacy-api';
import { fetchServerPublicJson } from '@/lib/public-api';
import { ProductDetailActions } from './ProductDetailActions';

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
  const res = await fetchServerPublicJson<PharmacyProductDetail>(`/api/public/pharmacy/${slug}`);
  if (!res.ok) {
    notFound();
  }

  const product = res.data;

  const clinicalSections = [
    {
      title: 'Active Ingredients',
      value: product.activeIngredients,
      icon: FlaskConical,
    },
    {
      title: 'Indications (Best Used For)',
      value: product.indications,
      icon: Stethoscope,
    },
    {
      title: 'Target Symptoms',
      value: product.targetSymptoms,
      icon: Activity,
    },
    {
      title: 'Dosage & Administration',
      value: product.dosageAdministration,
      icon: Pill,
    },
    {
      title: 'Contraindications',
      value: product.contraindications,
      icon: ShieldAlert,
    },
    {
      title: 'Side Effects',
      value: product.sideEffects,
      icon: AlertCircle,
    },
    {
      title: 'Storage Conditions',
      value: product.storageConditions,
      icon: Thermometer,
    },
  ] as const;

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
        <div className="flex flex-col items-center justify-center rounded-lg border border-cf-border bg-gradient-to-br from-cf-cyan/80 to-white p-10 shadow-card lg:col-span-5">
          <div className="mb-6 flex w-full items-center justify-between gap-2">
            <GolonganObatBadge classification={product.classification.code} />
            <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-xs font-semibold text-[#14532D]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>BPOM Verified</span>
            </span>
          </div>
          {product.imageUrls && product.imageUrls.length > 0 ? (
            <div className="w-full space-y-3">
              <div className="flex aspect-square max-h-72 w-full items-center justify-center overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card">
                <img
                  src={product.imageUrls[0]}
                  alt={`${product.name} package photo`}
                  className="h-full w-full object-contain"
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
            <div className="flex h-36 w-36 items-center justify-center rounded-lg border border-cf-border bg-cf-surface text-cf-navy shadow-card">
              <Pill className="h-16 w-16" aria-hidden="true" />
            </div>
          )}
          <p className="mt-6 font-mono text-xs text-cf-muted tabular-nums">
            {product.bpomNie} · {product.dosageForm.name}
          </p>
        </div>

        <div className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card lg:col-span-7">
          <p className="text-xs font-semibold uppercase tracking-wide text-cf-muted">
            {product.category.name}
          </p>
          <h1 className="mt-1 font-display text-[28px] font-bold tracking-[-0.02em] text-cf-ink">
            {product.name}
          </h1>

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
            <span className="font-mono text-xs text-cf-muted tabular-nums">
              {product.inStock
                ? `${product.availableStock} unexpired unit${product.availableStock === 1 ? '' : 's'} available`
                : 'Out of unexpired stock'}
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
            isObatKeras={product.isObatKeras}
            availableStock={product.availableStock}
          />

          {/* BPOM / CPOB / Origin / Earliest FEFO Batch Summary */}
          <dl className="mt-6 grid grid-cols-1 gap-3 border-t border-cf-border pt-5 sm:grid-cols-2">
            <div className="rounded-md border border-cf-border bg-white p-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                <span>BPOM NIE (15-Char)</span>
              </dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-cf-ink tabular-nums">
                {product.bpomNie}
              </dd>
              <dd className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] text-cf-muted tabular-nums">
                <span className="whitespace-nowrap">Issued {product.bpomIssueDate}</span>
                <span className="whitespace-nowrap">Valid until {product.bpomValidUntil}</span>
              </dd>
            </div>

            <div className="rounded-md border border-cf-border bg-white p-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-cf-muted">
                <Building2 className="h-3.5 w-3.5 text-cf-navy" aria-hidden="true" />
                <span>Manufacturer &amp; CPOB</span>
              </dt>
              <dd className="mt-1 text-sm font-semibold text-cf-ink">
                {product.manufacturer.companyName}
              </dd>
              <dd className="mt-0.5 text-xs text-cf-muted">
                {product.manufacturer.city}, {product.manufacturer.country} ·{' '}
                <span className="font-mono tabular-nums">{product.cpobCertRef}</span>
              </dd>
            </div>

            <div className="rounded-md border border-cf-border bg-white p-3 sm:col-span-2">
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

      {/* Obat Keras Discounted Specialist Consultation Handoff */}
      {product.isObatKeras ? (
        <section
          id="consult-specialist"
          aria-labelledby="consult-specialist-heading"
          className="mt-8 rounded-lg border border-[#F5C690] bg-cf-apricot p-6 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                id="consult-specialist-heading"
                className="font-display text-lg font-bold text-cf-umber"
              >
                Consult Specialist (Discounted Rate)
              </h2>
              <p className="mt-1 text-xs text-cf-umber/90">
                Discuss {product.name} with a matching licensed specialist to receive a doctor-signed
                E-Prescription if clinically appropriate.
              </p>
            </div>
            <Link
              href="/doctors"
              className="rounded-pill border border-cf-umber/25 bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-umber hover:bg-white"
            >
              View All Doctors
            </Link>
          </div>

          {product.recommendedSpecialists.length > 0 ? (
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {product.recommendedSpecialists.map((doc) => (
                <div
                  key={doc.doctorId}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-cf-umber/15 bg-cf-surface p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Link
                        href={`/doctors/${doc.doctorId}`}
                        className="font-display text-base font-semibold text-cf-ink hover:text-cf-navy hover:underline"
                      >
                        {doc.fullName}
                      </Link>
                      <p className="text-xs text-cf-muted">{doc.specialty.name}</p>
                    </div>
                    <DoctorStatusBadge
                      status={doc.availabilityStatus}
                      activeChatCount={doc.activeChatCount}
                      maxActiveChats={doc.maxActiveChats}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cf-border pt-3">
                    <div>
                      <p className="text-[11px] font-medium text-cf-muted">
                        Obat Keras Consult Rate
                      </p>
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                          {formatIdr(doc.obatKerasChatFeeIdr)}
                        </span>
                        {BigInt(doc.obatKerasChatFeeIdr) < BigInt(doc.generalChatFeeIdr) ? (
                          <span className="font-mono text-xs text-cf-muted line-through tabular-nums">
                            {formatIdr(doc.generalChatFeeIdr)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/doctors/${doc.doctorId}`}
                        className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
                      >
                        View Profile
                      </Link>
                      {doc.availabilityStatus === 'BUSY' || doc.availabilityStatus === 'OFFLINE' ? (
                        <button
                          type="button"
                          disabled
                          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3.5 py-1.5 text-xs font-semibold text-cf-muted"
                        >
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{doc.availabilityStatus === 'BUSY' ? 'Busy (5/5)' : 'Offline'}</span>
                        </button>
                      ) : (
                        <Link
                          href={`/consultations/new?doctorId=${encodeURIComponent(doc.doctorId)}&type=OBAT_KERAS_PRODUCT&productId=${encodeURIComponent(product.id)}`}
                          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                        >
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Consult</span>
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-xs font-medium text-cf-umber">
              Browse the specialist directory to consult a licensed clinician for this medicine.
            </p>
          )}
        </section>
      ) : null}

      {/* 7 Clinical Specifications (Monochrome Lucide Medical Icons Only) */}
      <section aria-labelledby="clinical-specs-heading" className="mt-8">
        <h2
          id="clinical-specs-heading"
          className="font-display text-xl font-bold tracking-[-0.015em] text-cf-ink"
        >
          Clinical &amp; Handling Specifications
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {clinicalSections.map((section) => {
            const Icon = section.icon;
            return (
              <div
                key={section.title}
                className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card"
              >
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-cf-cyan text-cf-navy">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="font-display text-sm font-semibold text-cf-ink">
                    {section.title}
                  </h3>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-cf-muted">{section.value}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Verified Customer Reviews */}
      <section aria-labelledby="verified-reviews-heading" className="mt-8">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="verified-reviews-heading"
            className="font-display text-xl font-bold tracking-[-0.015em] text-cf-ink"
          >
            Verified Customer Reviews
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
    </div>
  );
}
