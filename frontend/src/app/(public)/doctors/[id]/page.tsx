import {
  ArrowLeft,
  BriefcaseBusiness,
  CalendarClock,
  Clock,
  ExternalLink,
  FileCheck2,
  MessageSquareHeart,
  ShieldCheck,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DoctorAvatar3D } from '@/components/ui/DoctorAvatar3D';
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { FeeDiscountDisplay } from '@/components/ui/FeeDiscountDisplay';
import { LazySection } from '@/components/ui/LazySection';
import { NotifyWhenOnlineButton } from '@/components/ui/NotifyWhenOnlineButton';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import { LoadingSkeleton } from '@/components/ui/UiStates';
import { WibFeeTooltip } from '@/components/ui/WibFeeTooltip';
import { fetchServerPublicJson, type PublicDoctorDetail } from '@/lib/public-api';
import { getServerCookieHeader } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

interface DoctorProfileProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: DoctorProfileProps): Promise<Metadata> {
  const { id } = await params;
  const result = await fetchServerPublicJson<PublicDoctorDetail>(
    `/api/public/doctors/${encodeURIComponent(id)}`,
  );
  if (!result.ok) {
    return { title: 'Doctor Not Found — Clinic Fourteens' };
  }
  return {
    title: `${result.data.fullName} — Clinic Fourteens`,
    description: `${result.data.specialization.name} specialist at Clinic Fourteens. Review consultation fees, experience, and verified STR/SIP credentials.`,
  };
}

export default async function DoctorProfilePage({ params }: DoctorProfileProps) {
  const { id } = await params;
  const cookieHeader = await getServerCookieHeader();
  const result = await fetchServerPublicJson<PublicDoctorDetail>(
    `/api/public/doctors/${encodeURIComponent(id)}`,
    { cookieHeader: cookieHeader || undefined },
  );
  if (!result.ok) {
    notFound();
  }

  const doctor = result.data;
  const viewerIsDoctor = Boolean(doctor.viewerIsDoctor);
  const showOnline = Boolean(doctor.onlineBadgeVisible && doctor.availabilityStatus);
  const isBusy = showOnline && doctor.availabilityStatus === 'BUSY';
  const isOffline = showOnline && doctor.availabilityStatus === 'OFFLINE';
  const experiences = doctor.experiences ?? [];

  return (
    <div className="mx-auto max-w-[1000px] px-4 pb-10 pt-10 sm:px-6 lg:pt-14">
      <Link
        href="/doctors"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy no-underline transition-colors hover:text-cf-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to Doctor Lists</span>
      </Link>

      <section className="mt-5 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex items-start gap-4">
            <DoctorAvatar3D
              name={doctor.fullName}
              specialtySlug={doctor.specialization.slug}
              size="lg"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {showOnline ? (
                  <DoctorStatusBadge
                    status={doctor.availabilityStatus}
                    activeChatCount={doctor.activeChatCount}
                    maxActiveChats={doctor.maxActiveChats}
                  />
                ) : null}
                <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-xs font-semibold text-[#14532D]">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  STR &amp; SIP Verified
                </span>
              </div>
              <h1 className="mt-3 font-display text-[clamp(1.6rem,3vw,2.2rem)] font-bold tracking-[-0.02em] text-cf-ink">
                {doctor.fullName}
              </h1>
              <p className="mt-1 text-base font-medium text-cf-navy">
                {doctor.specialization.name}
              </p>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-cf-muted">{doctor.bio}</p>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:min-w-[230px]">
            {viewerIsDoctor ? (
              <>
                <button
                  type="button"
                  disabled
                  data-testid="doctor-detail-consult-disabled"
                  className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-5 py-2.5 text-xs font-semibold text-cf-muted"
                >
                  <MessageSquareHeart className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Unavailable for doctor accounts</span>
                </button>
                <button
                  type="button"
                  disabled
                  data-testid="doctor-detail-book-disabled"
                  className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-5 py-2.5 text-xs font-semibold text-cf-muted"
                >
                  <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Book Visit — Unavailable</span>
                </button>
                <button
                  type="button"
                  disabled
                  data-testid="doctor-detail-notify-disabled"
                  className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-5 py-2 text-xs font-semibold text-cf-muted"
                >
                  <span>Notify — Unavailable</span>
                </button>
              </>
            ) : (
              <>
                {isBusy ? (
                  <button
                    type="button"
                    disabled
                    className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-5 py-2.5 text-sm font-semibold text-cf-muted"
                  >
                    <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
                    <span>Busy (5/5)</span>
                  </button>
                ) : isOffline ? (
                  <button
                    type="button"
                    disabled
                    className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-5 py-2.5 text-sm font-semibold text-cf-muted"
                  >
                    <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
                    <span>Offline</span>
                  </button>
                ) : (
                  <Link
                    href={`/consultations/new?doctorId=${encodeURIComponent(doctor.id)}&type=GENERAL_SPECIALIST`}
                    className="inline-flex items-center justify-center gap-2 rounded-pill bg-cf-apricot px-5 py-2.5 text-sm font-semibold text-cf-umber no-underline transition-colors hover:bg-cf-apricot-hover"
                  >
                    <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
                    <span>Start Live Consultation</span>
                  </Link>
                )}
                <Link
                  href={`/doctors/${doctor.id}/book`}
                  className="inline-flex items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy no-underline transition-colors hover:bg-cf-sky-hover"
                >
                  <CalendarClock className="h-4 w-4" aria-hidden="true" />
                  <span>Book Clinic Visit</span>
                </Link>
                {doctor.viewerAuthenticated && doctor.notifyEnabled ? (
                  <NotifyWhenOnlineButton
                    doctorId={doctor.id}
                    initialFollowing={Boolean(doctor.isFollowingOnline)}
                    enabled={Boolean(doctor.notifyEnabled)}
                    isAuthenticated={Boolean(doctor.viewerAuthenticated)}
                  />
                ) : null}
              </>
            )}
          </div>
        </div>
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
        <section
          aria-labelledby="fees-heading"
          className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card"
        >
          <div className="flex items-center gap-2">
            <h2 id="fees-heading" className="font-display text-lg font-semibold text-cf-ink">
              Consultation fees
            </h2>
            <WibFeeTooltip />
          </div>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-2 border-b border-cf-border pb-2.5">
              <dt className="text-cf-muted">Live Consultation (15 min)</dt>
              <dd>
                <FeeDiscountDisplay
                  quote={doctor.pricing?.liveConsultation}
                  fallbackFeeIdr={doctor.generalChatFeeIdr}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 border-b border-cf-border pb-2.5">
              <dt className="text-cf-muted">Obat Keras Consultation</dt>
              <dd>
                <FeeDiscountDisplay
                  quote={doctor.pricing?.obatKerasConsultation}
                  fallbackFeeIdr={doctor.obatKerasChatFeeIdr}
                  emphasize
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 border-b border-cf-border pb-2.5">
              <dt className="text-cf-muted">In-Clinic Appointment (30 min)</dt>
              <dd>
                <FeeDiscountDisplay
                  quote={doctor.pricing?.appointment}
                  fallbackFeeIdr={doctor.appointmentFeeIdr}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 border-b border-cf-border pb-2.5">
              <dt className="flex items-center gap-1.5 text-cf-muted">
                <Clock className="h-4 w-4" aria-hidden="true" />
                Regular hours
              </dt>
              <dd className="font-mono text-xs font-semibold text-cf-ink tabular-nums">
                {doctor.regularHoursWib}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-cf-muted">Break hours</dt>
              <dd className="font-mono text-xs font-semibold text-cf-ink tabular-nums">
                {doctor.breakWindowWib}
              </dd>
            </div>
          </dl>
        </section>

        <section
          aria-labelledby="credentials-heading"
          className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card"
        >
          <h2 id="credentials-heading" className="font-display text-lg font-semibold text-cf-ink">
            Eligible credentials
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-cf-muted">
            Verified Indonesian STR and Clinic Fourteens SIP medical license credentials, available
            to inspect on a watermarked view-only canvas in a new tab.
          </p>

          <div className="mt-4 space-y-4">
            <div className="rounded-md border border-cf-border bg-cf-cyan/30 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cf-navy">
                  <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                  STR (Surat Tanda Registrasi)
                </span>
                <span className="rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#14532D]">
                  {doctor.strValidityLabel}
                </span>
              </div>
              <p className="mt-2 font-mono text-sm font-semibold text-cf-ink tabular-nums">
                {doctor.strNumber}
              </p>
              <a
                href={`/doctors/${doctor.id}/credentials/str`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy no-underline transition-colors hover:bg-cf-sky-hover"
              >
                <span>Preview STR</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>

            <div className="rounded-md border border-cf-border bg-cf-cyan/30 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cf-navy">
                  <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                  SIP Clinic Fourteens
                </span>
                <span className="rounded-pill bg-cf-surface px-2.5 py-0.5 font-mono text-[11px] font-semibold text-cf-navy tabular-nums">
                  {doctor.sipValidityYears}-Year Validity
                </span>
              </div>
              <p className="mt-2 font-mono text-sm font-semibold text-cf-ink tabular-nums">
                {doctor.sipNumber}
              </p>
              <p className="mt-1 font-mono text-xs text-cf-muted tabular-nums">
                Valid until {doctor.sipExpiryDate}
              </p>
              <a
                href={`/doctors/${doctor.id}/credentials/sip`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy no-underline transition-colors hover:bg-cf-sky-hover"
              >
                <span>Preview SIP</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>
      </div>

      {/* Professional & Work Experience Timeline (Item #16) */}
      <section
        aria-labelledby="experience-heading"
        className="mt-6 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-8"
      >
        <div className="flex items-center gap-2">
          <BriefcaseBusiness className="h-5 w-5 text-cf-navy" aria-hidden="true" />
          <h2 id="experience-heading" className="font-display text-lg font-semibold text-cf-ink">
            Professional &amp; Work Experience
          </h2>
        </div>

        <LazySection
          anchorId="experience"
          className="mt-5"
          fallback={<LoadingSkeleton heightClass="h-32" label="Loading work experience" />}
        >
          {experiences.length === 0 ? (
            <p className="text-sm text-cf-muted">
              Work experience history has not been listed yet.
            </p>
          ) : (
            <ol className="space-y-4">
              {experiences.map((exp, idx) => (
                <li key={exp.id}>
                  <ScrollReveal3D index={idx}>
                    <div className="cf-card-interactive relative flex flex-col justify-between gap-1 rounded-md border border-cf-border bg-white p-4 hover:border-cf-border-strong sm:flex-row sm:items-center">
                      <div>
                        <p className="font-display text-sm font-semibold text-cf-ink">{exp.roleTitle}</p>
                        <p className="text-sm text-cf-navy">{exp.institution}</p>
                      </div>
                      <span className="inline-flex w-fit items-center rounded-pill bg-cf-cyan px-3 py-1 font-mono text-xs font-semibold text-cf-navy tabular-nums">
                        {exp.startYear} – {exp.endYear === null ? 'Present' : exp.endYear}
                      </span>
                    </div>
                  </ScrollReveal3D>
                </li>
              ))}
            </ol>
          )}
        </LazySection>
      </section>
    </div>
  );
}
