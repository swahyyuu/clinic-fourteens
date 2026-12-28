import { formatIdr } from '@clinic-fourteens/shared';
import {
  ArrowLeft,
  Bell,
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
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { fetchServerPublicJson, type PublicDoctorDetail } from '@/lib/public-api';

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
    description: `${result.data.specialization.name} specialist at Clinic Fourteens. Verify STR (Valid Seumur Hidup) and Clinic Fourteens SIP credentials.`,
  };
}

export default async function DoctorProfilePage({ params }: DoctorProfileProps) {
  const { id } = await params;
  const result = await fetchServerPublicJson<PublicDoctorDetail>(
    `/api/public/doctors/${encodeURIComponent(id)}`,
  );
  if (!result.ok) {
    notFound();
  }

  const doctor = result.data;
  const isBusy = doctor.availabilityStatus === 'BUSY';

  return (
    <div className="mx-auto max-w-[1000px] px-4 pb-10 pt-10 sm:px-6 lg:pt-14">
      <Link
        href="/doctors"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-cf-navy hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to Specialist Directory</span>
      </Link>

      <section className="mt-5 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <DoctorStatusBadge
                status={doctor.availabilityStatus}
                activeChatCount={doctor.activeChatCount}
                maxActiveChats={doctor.maxActiveChats}
              />
              <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-xs font-semibold text-[#14532D]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                STR &amp; SIP Verified
              </span>
            </div>
            <h1 className="mt-4 font-display text-[clamp(1.6rem,3vw,2.2rem)] font-bold tracking-[-0.02em] text-cf-ink">
              {doctor.fullName}
            </h1>
            <p className="mt-1 text-base font-medium text-cf-navy">
              {doctor.specialization.name}
            </p>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-cf-muted">{doctor.bio}</p>
          </div>

          <div className="flex flex-col gap-2 sm:min-w-[220px]">
            {isBusy ? (
              <button
                type="button"
                disabled
                className="inline-flex items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-5 py-2.5 text-sm font-semibold text-cf-muted cursor-not-allowed"
              >
                <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
                <span>Busy (5/5 Chats)</span>
              </button>
            ) : doctor.availabilityStatus === 'OFFLINE' ? (
              <button
                type="button"
                disabled
                className="inline-flex items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-5 py-2.5 text-sm font-semibold text-cf-muted cursor-not-allowed"
              >
                <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
                <span>Offline</span>
              </button>
            ) : (
              <Link
                href={`/consultations/new?doctorId=${encodeURIComponent(doctor.id)}&type=GENERAL_SPECIALIST`}
                className="inline-flex items-center justify-center gap-2 rounded-pill bg-cf-apricot px-5 py-2.5 text-sm font-semibold text-cf-umber hover:bg-cf-apricot-hover"
              >
                <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
                <span>Start Live Chat</span>
              </Link>
            )}
            <Link
              href={`/doctors/${doctor.id}/book`}
              prefetch={false}
              className="inline-flex items-center justify-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
            >
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
              <span>Book Clinic Visit</span>
            </Link>
            {isBusy ? (
              <Link
                href={`/login?next=${encodeURIComponent(`/doctors/${doctor.id}`)}`}
                className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-cf-navy hover:underline"
              >
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                Notify When Online
              </Link>
            ) : null}
          </div>
        </div>
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
        <section
          aria-labelledby="fees-heading"
          className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card"
        >
          <h2 id="fees-heading" className="font-display text-lg font-semibold text-cf-ink">
            Consultation Fees &amp; Hours (WIB)
          </h2>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between border-b border-cf-border pb-2.5">
              <dt className="text-cf-muted">General Live Chat (15 min)</dt>
              <dd className="font-mono font-semibold text-cf-ink tabular-nums">
                {formatIdr(doctor.generalChatFeeIdr)}
              </dd>
            </div>
            <div className="flex items-center justify-between border-b border-cf-border pb-2.5">
              <dt className="text-cf-muted">Obat Keras Chat (Discounted)</dt>
              <dd className="font-mono font-semibold text-cf-navy tabular-nums">
                {formatIdr(doctor.obatKerasChatFeeIdr)}
              </dd>
            </div>
            <div className="flex items-center justify-between border-b border-cf-border pb-2.5">
              <dt className="text-cf-muted">In-Clinic Appointment (30 min)</dt>
              <dd className="font-mono font-semibold text-cf-ink tabular-nums">
                {formatIdr(doctor.appointmentFeeIdr)}
              </dd>
            </div>
            <div className="flex items-center justify-between border-b border-cf-border pb-2.5">
              <dt className="flex items-center gap-1.5 text-cf-muted">
                <Clock className="h-4 w-4" aria-hidden="true" />
                Regular Hours
              </dt>
              <dd className="font-mono text-xs font-semibold text-cf-ink tabular-nums">
                {doctor.regularHoursWib}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-cf-muted">Break Window</dt>
              <dd className="font-mono text-xs font-semibold text-cf-ink tabular-nums">
                {doctor.breakWindowWib} ({doctor.inBreakWindow ? 'On break' : 'Active toggle'})
              </dd>
            </div>
          </dl>
        </section>

        <section
          aria-labelledby="credentials-heading"
          className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card"
        >
          <h2 id="credentials-heading" className="font-display text-lg font-semibold text-cf-ink">
            Official Credentials (View-Only)
          </h2>
          <p className="mt-1.5 text-xs text-cf-muted">
            Credential previews open in a dedicated new tab rendered on a watermarked canvas with
            download and print controls disabled.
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
                className="mt-3 inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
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
                className="mt-3 inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                <span>Preview SIP</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
