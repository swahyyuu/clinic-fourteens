import { formatIdr } from '@clinic-fourteens/shared';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { DoctorAvatar3D } from '@/components/ui/DoctorAvatar3D';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import type { PublicDoctorSummary } from '@/lib/public-api';

const CARD_CTA_CLASS =
  'inline-flex items-center justify-center gap-1.5 rounded-pill border border-transparent bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy shadow-card transition-all duration-micro ease-clinical motion-safe:hover:-translate-y-px hover:border-cf-navy/40 hover:bg-cf-sky-hover hover:shadow-nav focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2';

function FeeSummary({ doctor, large = false }: { doctor: PublicDoctorSummary; large?: boolean }) {
  const quote = doctor.pricing?.liveConsultation;
  const hasDiscount = Boolean(quote && quote.discountPercent > 0);
  const finalFee = quote?.finalFeeIdr ?? doctor.generalChatFeeIdr;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-cf-muted">
      <span>Live consultation</span>
      <div className="flex items-center gap-1.5">
        {hasDiscount && quote ? (
          <>
            <span className="rounded-pill bg-cf-apricot px-2 py-0.5 font-mono text-[10px] font-bold text-cf-umber tabular-nums">
              {quote.discountPercent}% OFF
            </span>
            <span className="font-mono text-[11px] text-cf-muted line-through tabular-nums">
              {formatIdr(quote.originalFeeIdr)}
            </span>
          </>
        ) : null}
        <span
          className={`font-mono font-semibold text-cf-ink tabular-nums ${
            large ? 'text-sm' : 'text-xs'
          }`}
        >
          {formatIdr(finalFee)}
        </span>
      </div>
    </div>
  );
}

export function FeaturedSpecialistsBento({
  doctors,
}: {
  doctors: readonly PublicDoctorSummary[];
}) {
  if (doctors.length === 0) return null;

  const [heroDoctor, ...rest] = doctors;
  if (!heroDoctor) return null;
  const compactDoctors = rest.slice(0, 4);

  return (
    <div
      data-testid="featured-specialists-bento"
      className="grid grid-cols-1 gap-5 lg:grid-cols-12"
    >
      <div className={compactDoctors.length > 0 ? 'lg:col-span-5' : 'lg:col-span-12'}>
        <ScrollReveal3D index={0} className="h-full">
          <article
            data-testid="featured-specialist-hero"
            className="cf-card-interactive flex h-full flex-col rounded-lg border border-cf-border bg-gradient-to-br from-cf-cyan/60 via-cf-surface to-cf-apricot/30 p-6 shadow-card hover:border-cf-border-strong hover:shadow-nav"
          >
            <div className="flex items-start gap-4">
              <DoctorAvatar3D
                name={heroDoctor.fullName}
                specialtySlug={heroDoctor.specialization.slug}
                size="xl"
              />
              <div className="min-w-0 flex-1 pt-1">
                <span className="inline-flex items-center rounded-pill bg-cf-cyan px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                  {heroDoctor.specialization.name}
                </span>
                <h3 className="mt-2 font-display text-xl font-bold leading-snug text-cf-ink">
                  {heroDoctor.fullName}
                </h3>
                <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-cf-muted">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                  <span>STR &amp; SIP Verified</span>
                </p>
              </div>
            </div>

            {heroDoctor.bio ? (
              <p className="mt-5 line-clamp-3 flex-1 text-sm leading-relaxed text-cf-muted">
                {heroDoctor.bio}
              </p>
            ) : (
              <div className="flex-1" />
            )}

            <div className="mt-5 space-y-4 border-t border-cf-border pt-4">
              <FeeSummary doctor={heroDoctor} large />
              <Link href={`/doctors/${heroDoctor.id}`} className={`${CARD_CTA_CLASS} w-full py-2.5`}>
                <span>View Profile &amp; STR/SIP</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </article>
        </ScrollReveal3D>
      </div>

      {compactDoctors.length > 0 ? (
        <div
          className={`grid grid-cols-1 gap-4 lg:col-span-7 ${
            compactDoctors.length === 1 ? 'sm:grid-cols-1' : 'sm:grid-cols-2'
          }`}
        >
          {compactDoctors.map((doctor, index) => (
            <div
              key={doctor.id}
              className={
                compactDoctors.length === 3 && index === 2 ? 'sm:col-span-2' : undefined
              }
            >
              <ScrollReveal3D index={index + 1} className="h-full">
                <article
                  data-testid="featured-specialist-compact"
                  className="cf-card-interactive flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card hover:border-cf-border-strong hover:shadow-nav"
                >
                  <div className="flex items-start gap-3.5">
                    <DoctorAvatar3D
                      name={doctor.fullName}
                      specialtySlug={doctor.specialization.slug}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="font-display text-base font-semibold leading-snug text-cf-ink">
                        {doctor.fullName}
                      </h3>
                      <p className="mt-0.5 text-xs font-medium text-cf-navy">
                        {doctor.specialization.name}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex-1">
                    <FeeSummary doctor={doctor} />
                  </div>

                  <Link href={`/doctors/${doctor.id}`} className={`${CARD_CTA_CLASS} mt-4 w-full`}>
                    <span>View Profile &amp; STR/SIP</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </article>
              </ScrollReveal3D>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
