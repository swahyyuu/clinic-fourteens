import {
  ArrowRight,
  CalendarClock,
  MessageSquareHeart,
  Pill,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import Link from 'next/link';
import { ScrollReveal } from '@/components/ui/ScrollReveal';
import { EmptyState, LoadingSkeleton } from '@/components/ui/UiStates';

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
    href: '/appointments',
    cta: 'View schedule',
    tone: 'bg-cf-cyan text-cf-navy',
  },
] as const;

export default function LandingPage() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
      <section className="rounded-lg border border-cf-border bg-cf-surface/90 px-6 py-12 shadow-card sm:px-10 lg:px-14 lg:py-16">
        <div className="max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan px-3.5 py-1 text-xs font-semibold text-cf-navy">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Indonesian Regulated Pharmacy &amp; Telemedicine</span>
          </span>
          <h1 className="mt-5 font-display text-[clamp(2rem,3.5vw,3rem)] font-bold leading-[1.15] tracking-[-0.025em] text-cf-ink">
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
              className="inline-flex items-center gap-2 rounded-pill bg-cf-sky px-6 py-3 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
            >
              <span>Explore Pharmacy</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/doctors"
              className="inline-flex items-center gap-2 rounded-pill bg-cf-apricot px-6 py-3 text-sm font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
            >
              <Stethoscope className="h-4 w-4" aria-hidden="true" />
              <span>Consult a Specialist</span>
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="pillars-heading" className="mt-12">
        <div className="mb-6 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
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
          <Link href="/guide" className="text-sm font-semibold text-cf-navy hover:underline">
            Read usage guide
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {PILLARS.map((pillar, index) => {
            const Icon = pillar.icon;
            return (
              <ScrollReveal key={pillar.title} index={index}>
                <article className="flex h-full flex-col rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card transition-colors duration-micro hover:border-cf-border-strong">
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
                    className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy hover:underline"
                  >
                    <span>{pillar.cta}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </article>
              </ScrollReveal>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="featured-heading" className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="featured-heading" className="font-display text-lg font-semibold text-cf-ink">
              Featured Specialists
            </h2>
            <Link href="/doctors" className="text-xs font-semibold text-cf-navy hover:underline">
              View all
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <LoadingSkeleton heightClass="h-24" label="Loading specialist directory preview" />
            <LoadingSkeleton heightClass="h-24" label="Loading specialist directory preview" />
          </div>
          <p className="mt-3 text-xs text-cf-muted">
            Live specialist availability and STR/SIP credential previews connect in the public SEO wave.
          </p>
        </div>

        <EmptyState
          title="Health Guide Articles Coming Soon"
          description="Published editorial health guides with canonical SEO metadata and medical review attribution will appear here once published."
          action={
            <Link
              href="/pharmacy"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
            >
              Browse OTC Pharmacy
            </Link>
          }
        />
      </section>
    </div>
  );
}
