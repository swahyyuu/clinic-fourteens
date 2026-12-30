import {
  PUBLIC_LANDING_BANNER_KEYS,
  formatIdr,
  resolvePublicMediaUrl,
} from '@clinic-fourteens/shared';
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  MessageSquareHeart,
  Pill,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import Link from 'next/link';
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { GolonganObatBadge } from '@/components/ui/GolonganObatBadge';
import { LazySection } from '@/components/ui/LazySection';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { RetryPageButton } from '@/components/ui/RetryPageButton';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import { EmptyState, SkeletonCardGrid } from '@/components/ui/UiStates';
import {
  fetchServerPublicJson,
  formatWibDate,
  type LandingResponse,
} from '@/lib/public-api';

export const dynamic = 'force-dynamic';

const PILLARS = [
  {
    icon: Pill,
    title: 'BPOM-Verified Pharmacy',
    description:
      'Shop Obat Bebas and Obat Bebas Terbatas with 15-character BPOM NIE, CPOB references, and unexpired FEFO batch tracking.',
    href: '/pharmacy',
    cta: 'Browse catalog',
    tone: 'bg-cf-sky text-cf-navy',
  },
  {
    icon: MessageSquareHeart,
    title: '15-Minute Specialist Chat',
    description:
      'Consult licensed Indonesian specialists across 5 V1 specialties with encrypted messages and signed outside-chat E-Prescriptions.',
    href: '/doctors',
    cta: 'Meet specialists',
    tone: 'bg-cf-apricot text-cf-umber',
  },
  {
    icon: CalendarClock,
    title: '30-Minute Clinic Visits',
    description:
      'Book guaranteed in-clinic appointments at least 2 days ahead in WIB with doctor confirmation and 24-hour payment holds.',
    href: '/login?next=%2Fappointments',
    cta: 'Sign in to book',
    tone: 'bg-cf-cyan text-cf-navy',
  },
] as const;

const PAYMENT_SLOTS = ['OVO', 'GOPAY', 'DANA', 'QRIS', 'BCA_VA', 'MANDIRI_VA', 'BNI_VA', 'BRI_VA', 'CARD'] as const;
const COURIER_SLOTS = ['GOSEND', 'GRAB_EXPRESS', 'JNE', 'JNT', 'SICEPAT', 'ANTERAJA', 'CLINIC_SELF_PICKUP'] as const;

const HERO_BANNER_URL = resolvePublicMediaUrl(PUBLIC_LANDING_BANNER_KEYS[0]);
const CARE_BANNER_URL = resolvePublicMediaUrl(PUBLIC_LANDING_BANNER_KEYS[1]);
const TELEMED_BANNER_URL = resolvePublicMediaUrl(PUBLIC_LANDING_BANNER_KEYS[2]);

const SECTION_CTA_CLASS =
  'inline-flex shrink-0 items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-surface px-4 py-2 text-xs font-semibold text-cf-navy shadow-card transition-all duration-micro hover:border-cf-navy hover:bg-cf-sky/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2';

export default async function LandingPage() {
  const result = await fetchServerPublicJson<LandingResponse>('/api/public/landing');
  const landing = result.ok ? result.data : null;

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-8 pt-8 sm:px-6 lg:pt-12">
      <section className="overflow-hidden rounded-lg border border-cf-border bg-cf-surface/95 px-6 py-10 shadow-card sm:px-10 lg:px-14 lg:py-14">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          <div className="max-w-2xl lg:col-span-7">
            <h1 className="font-display text-[clamp(2rem,3.5vw,3rem)] font-bold leading-[1.15] tracking-[-0.025em] text-cf-ink">
              Verified Pharmacy &amp; Specialist Care, Built for Clinical Trust.
            </h1>
            <p className="mt-4 max-w-xl text-[15px] leading-[1.6] text-cf-muted">
              Order BPOM-verified OTC medicines, consult STR/SIP-licensed specialists via focused
              15-minute live chat, fulfill doctor-signed E-Prescriptions safely, and schedule
              30-minute clinic appointments.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/pharmacy"
                className="inline-flex items-center gap-2 rounded-pill bg-cf-sky px-6 py-3 text-sm font-semibold text-cf-navy shadow-card transition-all duration-micro hover:bg-cf-sky-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
              >
                <span>Explore Pharmacy</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/doctors"
                className="inline-flex items-center gap-2 rounded-pill bg-cf-apricot px-6 py-3 text-sm font-semibold text-cf-umber shadow-card transition-all duration-micro hover:bg-cf-apricot-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-umber focus-visible:ring-offset-2"
              >
                <Stethoscope className="h-4 w-4" aria-hidden="true" />
                <span>Consult a Specialist</span>
              </Link>
              <Link
                href="/login?next=%2Fcheckout"
                className="inline-flex items-center gap-2 rounded-pill border border-cf-border-strong bg-white px-5 py-3 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
              >
                <span>Patient Sign In</span>
              </Link>
            </div>
          </div>
          {HERO_BANNER_URL ? (
            <div className="lg:col-span-5">
              <div className="overflow-hidden rounded-lg border border-cf-border bg-cf-cyan/40 shadow-card">
                <img
                  src={HERO_BANNER_URL}
                  alt="Clinic Fourteens verified pharmacy and consultation banner"
                  loading="eager"
                  fetchPriority="high"
                  decoding="async"
                  className="aspect-[4/3] w-full object-cover"
                />
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {!result.ok ? (
        <div
          role="alert"
          className="mt-8 flex flex-col items-start justify-between gap-3 rounded-lg border border-[#F5C690] bg-cf-apricot px-4 py-3.5 text-cf-umber sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold">Live clinic data is temporarily unavailable</p>
              <p className="text-xs opacity-90">
                You can still browse the user guide and FAQ while we reconnect.
              </p>
            </div>
          </div>
          <RetryPageButton />
        </div>
      ) : null}

      <section aria-labelledby="pillars-heading" className="mt-12">
        <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h2
              id="pillars-heading"
              className="font-display text-2xl font-bold tracking-[-0.02em] text-cf-ink"
            >
              Three Pillars of Care
            </h2>
            <p className="mt-1 text-sm text-cf-muted">
              One unified platform for everyday medicines, remote consultations, and in-clinic visits.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link href="/guide" className={SECTION_CTA_CLASS}>
              <span>User Guide</span>
            </Link>
            <Link href="/faq" className={SECTION_CTA_CLASS}>
              <span>FAQ Center</span>
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {PILLARS.map((pillar, index) => {
            const Icon = pillar.icon;
            return (
              <ScrollReveal3D key={pillar.title} index={index}>
                <article className="cf-card-interactive flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card hover:border-cf-border-strong hover:shadow-nav">
                  <span
                    className={`inline-flex h-11 w-11 items-center justify-center rounded-md ${pillar.tone}`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 font-display text-lg font-semibold text-cf-ink">
                    {pillar.title}
                  </h3>
                  <p className="mt-2 flex-1 text-sm leading-relaxed text-cf-muted">
                    {pillar.description}
                  </p>
                  <Link
                    href={pillar.href}
                    className="mt-5 inline-flex w-fit items-center gap-1.5 rounded-pill bg-cf-sky/70 px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
                  >
                    <span>{pillar.cta}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </article>
              </ScrollReveal3D>
            );
          })}
        </div>
      </section>

      {CARE_BANNER_URL || TELEMED_BANNER_URL ? (
        <section aria-label="Clinical care highlights" className="mt-10">
          <LazySection
            fallback={
              <SkeletonCardGrid
                count={2}
                colsClass="grid-cols-1 gap-5 md:grid-cols-2"
                cardHeightClass="h-64"
                label="Loading clinical care highlights"
              />
            }
          >
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {CARE_BANNER_URL ? (
                <Link
                  href="/pharmacy"
                  className="cf-card-interactive group overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card hover:border-cf-border-strong hover:shadow-nav focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-cf-cyan/40">
                    <img
                      src={CARE_BANNER_URL}
                      alt="BPOM-verified medicines delivered fast from Clinic Fourteens"
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-base ease-clinical group-hover:scale-[1.02]"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 p-4">
                    <div>
                      <h3 className="font-display text-base font-semibold text-cf-ink transition-colors group-hover:text-cf-navy">
                        Pharmacy Delivery &amp; Self-Pickup
                      </h3>
                      <p className="mt-0.5 text-xs text-cf-muted">
                        Unexpired FEFO batches dispatched with instant and nationwide couriers.
                      </p>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-cf-navy transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </div>
                </Link>
              ) : null}

              {TELEMED_BANNER_URL ? (
                <Link
                  href="/doctors"
                  className="cf-card-interactive group overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card hover:border-cf-border-strong hover:shadow-nav focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-cf-sky/30">
                    <img
                      src={TELEMED_BANNER_URL}
                      alt="Licensed specialists available for focused telemedicine and clinic visits"
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-base ease-clinical group-hover:scale-[1.02]"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 p-4">
                    <div>
                      <h3 className="font-display text-base font-semibold text-cf-ink transition-colors group-hover:text-cf-navy">
                        Licensed Specialist Guidance
                      </h3>
                      <p className="mt-0.5 text-xs text-cf-muted">
                        STR and SIP verified Indonesian doctors across 5 core specialties.
                      </p>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-cf-navy transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </div>
                </Link>
              ) : null}
            </div>
          </LazySection>
        </section>
      ) : null}

      <section aria-labelledby="categories-heading" className="mt-12">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <h2
            id="categories-heading"
            className="font-display text-2xl font-bold tracking-[-0.02em] text-cf-ink"
          >
            Featured Medicine Categories
          </h2>
          <Link href="/pharmacy" className={SECTION_CTA_CLASS}>
            <span>All categories</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {landing && landing.categories.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {landing.categories.map((cat) => (
              <Link
                key={cat.id}
                href={`/pharmacy?category=${encodeURIComponent(cat.slug)}`}
                className="flex min-h-[84px] flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card transition-all duration-micro hover:border-cf-border-strong hover:bg-cf-cyan/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
              >
                <span className="font-display text-sm font-semibold text-cf-ink">{cat.name}</span>
                <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-cf-navy">
                  <span>Browse</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState
            title="Categories unavailable"
            description="Medicine categories will display here once published in the catalog."
          />
        )}
      </section>

      <section aria-labelledby="otc-heading" className="mt-12">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2
              id="otc-heading"
              className="font-display text-2xl font-bold tracking-[-0.02em] text-cf-ink"
            >
              Pharmacy Drugs
            </h2>
            <p className="mt-1 text-sm text-cf-muted">
              Verified BPOM NIE with unexpired FEFO batch availability.
            </p>
          </div>
          <Link href="/pharmacy" className={SECTION_CTA_CLASS}>
            <span>View catalog</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {landing && landing.otcProducts.length > 0 ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {landing.otcProducts.map((product, index) => (
              <ScrollReveal3D key={product.id} index={index}>
                <article className="cf-card-interactive group flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card hover:border-cf-border-strong hover:shadow-nav">
                  <div className="flex items-center justify-between gap-2">
                    <GolonganObatBadge classification={product.classification.code} compact />
                    <span className="font-mono text-[11px] font-medium text-cf-muted tabular-nums">
                      {product.availableStock > 0 ? `${product.availableStock} in stock` : 'Restocking'}
                    </span>
                  </div>
                  {product.imageUrls?.[0] ? (
                    <Link
                      href={`/pharmacy/${product.slug}`}
                      className="mt-3 flex h-36 items-center justify-center overflow-hidden rounded-md border border-cf-border bg-white p-2 transition-opacity duration-micro hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
                    >
                      <img
                        src={product.imageUrls[0]}
                        alt={`${product.name} product photo`}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-contain transition-transform duration-base ease-clinical group-hover:scale-[1.03]"
                      />
                    </Link>
                  ) : null}
                  <h3 className="mt-3 font-display text-base font-semibold text-cf-ink">
                    <Link
                      href={`/pharmacy/${product.slug}`}
                      className="transition-colors duration-micro hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2 rounded-sm"
                    >
                      {product.name}
                    </Link>
                  </h3>
                  <p className="mt-1 text-xs text-cf-muted">
                    {product.manufacturerName} · {product.dosageForm}
                  </p>
                  <p className="mt-2 font-mono text-[11px] text-cf-muted tabular-nums">
                    NIE {product.bpomNie}
                  </p>
                  <div className="mt-4 flex items-center justify-between border-t border-cf-border pt-3">
                    <span className="font-mono text-base font-semibold text-cf-ink tabular-nums">
                      {formatIdr(product.priceIdr)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-cf-muted">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                      <span>BPOM</span>
                    </span>
                  </div>
                </article>
              </ScrollReveal3D>
            ))}
          </div>
        ) : (
          <EmptyState
            title="No published OTC medicines yet"
            description="BPOM-verified over-the-counter medicines will appear here once published."
          />
        )}
      </section>

      <section aria-labelledby="doctors-heading" className="mt-12">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2
              id="doctors-heading"
              className="font-display text-2xl font-bold tracking-[-0.02em] text-cf-ink"
            >
              Featured Specialists
            </h2>
            <p className="mt-1 text-sm text-cf-muted">
              STR &amp; Clinic Fourteens SIP verified clinicians evaluated live in WIB.
            </p>
          </div>
          <Link href="/doctors" className={SECTION_CTA_CLASS}>
            <span>View all doctors</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <LazySection
          anchorId="featured-specialists"
          fallback={
            <SkeletonCardGrid
              count={4}
              colsClass="grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4"
              cardHeightClass="h-56"
              label="Loading featured specialists"
            />
          }
        >
          {landing && landing.doctors.length > 0 ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {landing.doctors.map((doctor, index) => (
                <ScrollReveal3D key={doctor.id} index={index}>
                  <article className="cf-card-interactive flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card hover:border-cf-border-strong hover:shadow-nav">
                    <div className="flex items-start justify-between gap-2">
                      {doctor.onlineBadgeVisible && doctor.availabilityStatus ? (
                        <DoctorStatusBadge
                          status={doctor.availabilityStatus}
                          activeChatCount={doctor.activeChatCount}
                          maxActiveChats={doctor.maxActiveChats}
                        />
                      ) : null}
                    </div>
                    <h3 className="mt-3 font-display text-base font-semibold text-cf-ink">
                      {doctor.fullName}
                    </h3>
                    <p className="mt-0.5 text-xs font-medium text-cf-navy">
                      {doctor.specialization.name}
                    </p>
                    <div className="mt-3 space-y-1 text-xs text-cf-muted">
                      <p className="flex items-center justify-between">
                        <span>Live consultation</span>
                        <span className="font-mono font-semibold text-cf-ink tabular-nums">
                          {formatIdr(
                            doctor.pricing?.liveConsultation.finalFeeIdr ?? doctor.generalChatFeeIdr,
                          )}
                        </span>
                      </p>
                      {doctor.onlineBadgeVisible && typeof doctor.activeChatCount === 'number' ? (
                        <p className="flex items-center justify-between">
                          <span>Active chats</span>
                          <span className="font-mono text-cf-ink tabular-nums">
                            {doctor.activeChatCount}/{doctor.maxActiveChats}
                          </span>
                        </p>
                      ) : null}
                    </div>
                    <Link
                      href={`/doctors/${doctor.id}`}
                      className="mt-4 inline-flex items-center justify-center rounded-pill bg-cf-sky px-3.5 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
                    >
                      View Profile &amp; STR/SIP
                    </Link>
                  </article>
                </ScrollReveal3D>
              ))}
            </div>
          ) : (
            <EmptyState
              title="Specialists unavailable"
              description="Active specialist profiles will appear here when available."
            />
          )}
        </LazySection>
      </section>

      <section aria-labelledby="articles-heading" className="mt-12">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2
              id="articles-heading"
              className="font-display text-2xl font-bold tracking-[-0.02em] text-cf-ink"
            >
              Latest Health Articles
            </h2>
            <p className="mt-1 text-sm text-cf-muted">
              Medically reviewed articles published exclusively after editorial approval.
            </p>
          </div>
          <Link href="/articles" className={SECTION_CTA_CLASS}>
            <span>All articles</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <LazySection
          anchorId="latest-articles"
          fallback={
            <SkeletonCardGrid
              count={2}
              colsClass="grid-cols-1 gap-5 md:grid-cols-2"
              cardHeightClass="h-52"
              label="Loading latest health articles"
            />
          }
        >
          {landing && landing.articles.length > 0 ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {landing.articles.map((article, index) => (
                <ScrollReveal3D key={article.id} index={index}>
                  <article className="cf-card-interactive flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card hover:border-cf-border-strong hover:shadow-nav">
                    <div className="flex items-center justify-between gap-2 text-xs text-cf-muted">
                      <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2.5 py-0.5 font-semibold text-cf-navy">
                        <BookOpen className="h-3 w-3" aria-hidden="true" />
                        {article.category}
                      </span>
                      <span className="font-mono tabular-nums">
                        {article.readingTimeMinutes} min read
                      </span>
                    </div>
                    <h3 className="mt-3 font-display text-lg font-semibold leading-snug text-cf-ink">
                      <Link
                        href={`/articles/${article.slug}`}
                        className="rounded-sm transition-colors duration-micro hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2"
                      >
                        {article.title}
                      </Link>
                    </h3>
                    <p className="mt-2 flex-1 text-sm text-cf-muted">{article.excerpt}</p>
                    <div className="mt-4 flex items-center justify-between border-t border-cf-border pt-3 text-xs text-cf-muted">
                      <span>{article.authorName}</span>
                      <span>{formatWibDate(article.publishedAt)}</span>
                    </div>
                  </article>
                </ScrollReveal3D>
              ))}
            </div>
          ) : (
            <EmptyState
              title="No published articles yet"
              description="Published health articles will appear here once approved by our editorial team."
            />
          )}
        </LazySection>
      </section>

      <section
        aria-labelledby="partners-heading"
        className="mt-12 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card"
      >
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 id="partners-heading" className="font-display text-base font-semibold text-cf-ink">
              Supported Indonesian Payment &amp; Delivery Options
            </h2>
            <p className="mt-1 text-xs text-cf-muted">
              Standardized asset slots ready for linked e-wallets, QRIS, virtual accounts, cards, and nationwide couriers.
            </p>
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {PAYMENT_SLOTS.map((provider) => (
                <ProviderLogoSlot key={provider} provider={provider} width={52} height={26} />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {COURIER_SLOTS.map((courier) => (
                <ProviderLogoSlot key={courier} provider={courier} width={58} height={26} showLabel />
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
