import {
  ArrowRight,
  CalendarClock,
  FileCheck2,
  Lock,
  MessageSquareHeart,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Usage Guide — Clinic Fourteens',
  description:
    'Learn how Clinic Fourteens handles BPOM-verified pharmacy orders, Obat Keras E-Prescriptions, 15-minute live chats, 30-minute appointments, Paid Finality, and UU PDP privacy.',
};

const GUIDE_SECTIONS = [
  {
    id: 'bpom',
    icon: ShieldCheck,
    title: 'BPOM / CPOB Pharmacy Verification',
    summary:
      'Every listed medicine carries a 15-character BPOM NIE, CPOB certificate reference, manufacturer origin, and unexpired FEFO batch tracking (minimum 6-month shelf life from manufacture date).',
    points: [
      'Obat Bebas (Green dot) and Obat Bebas Terbatas (Blue dot) can be purchased directly as OTC orders.',
      'Obat Bebas Terbatas pages display explicit dosage and safety warning callouts.',
      'Coupons apply strictly to OTC subtotals (1 coupon per order, scope = OTC_ONLY).',
    ],
  },
  {
    id: 'obat-keras',
    icon: FileCheck2,
    title: 'Obat Keras & Dual-Path E-Prescriptions',
    summary:
      'Obat Keras (Red K badge) medicines remain publicly visible for education, with public Add-to-Cart disabled until a licensed doctor signs an Ed25519 E-Prescription outside live chat.',
    points: [
      'Signed E-Prescriptions expire after 7 days and support either Path A (Online Cart) or Path B (Clinic Counter Pickup Slip QR).',
      'Both paths require fresh 16-digit KTP NIK re-entry and Face Confirmation bound to your account.',
      'Prescribed quantities are locked strictly to the doctor-signed amount.',
    ],
  },
  {
    id: 'live-chat',
    icon: MessageSquareHeart,
    title: '15-Minute Specialist Live Chat',
    summary:
      'Paid consultations connect you directly with STR/SIP-licensed Indonesian specialists across 5 V1 specialties.',
    points: [
      'The 15:00 countdown begins on the doctor’s first reply, followed by Wrap-Up and dual-agreement closure (24-hour auto-close safety valve).',
      'Doctors hold a maximum of 5 active chats (Busy 5/5 disables new live chats while keeping Notify When Online available).',
      'Regular hours are 09:00–16:00 WIB; after-hours Online (Lembur) consultations carry the normal fee.',
    ],
  },
  {
    id: 'appointments',
    icon: CalendarClock,
    title: '30-Minute In-Clinic Appointments',
    summary:
      'Schedule guaranteed in-clinic visits with specialist confirmation before payment.',
    points: [
      'Slots run 09:00–16:00 WIB (respecting the 11:30–13:00 WIB break window toggle and doctor manual blocks).',
      'Bookings must be requested at least 2 calendar days in advance in Asia/Jakarta (WIB).',
      'Once the doctor confirms, a 24-hour payment hold applies before the slot reopens automatically.',
    ],
  },
  {
    id: 'paid-finality',
    icon: ShieldAlert,
    title: 'Payments & Strict Paid Finality',
    summary:
      'All Clinic Fourteens payments require explicit double confirmation before submission.',
    points: [
      'Once marked PAID, orders, live chats, and clinic appointments are final with zero cancellation or refund actions.',
      'Unpaid orders and unpaid live chats can be cancelled strictly while still in PENDING_PAYMENT.',
      'If a post-payment issue arises, submit a Support Ticket for operational review.',
    ],
  },
  {
    id: 'privacy',
    icon: Lock,
    title: 'Privacy, UU PDP & Non-Downloadable STR/SIP Preview',
    summary:
      'Sensitive healthcare and identity records are protected by strong encryption, strict role separation, and immutable audit logs.',
    points: [
      'KTP NIK, face confirmation payloads, linked e-wallet tokens, and live chat messages are encrypted at rest with AES-256-GCM.',
      'Operational staff never receive live chat message text, symptom images, or raw KTP exports.',
      'Doctor STR (Valid Seumur Hidup) and Clinic Fourteens SIP documents open in a dedicated view-only PDF.js canvas tab with diagonal verification watermark and zero download/print controls.',
    ],
  },
] as const;

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-[1000px] px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
      <header className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-10">
        <span className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan px-3 py-1 text-xs font-semibold text-cf-navy">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Clinic Fourteens Usage Guide</span>
        </span>
        <h1 className="mt-4 font-display text-[clamp(1.75rem,3vw,2.5rem)] font-bold leading-tight tracking-[-0.02em] text-cf-ink">
          How Pharmacy Care, Live Chat, and Clinic Visits Work
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-cf-muted">
          Everything you need to know about BPOM verification, Obat Keras E-Prescriptions,
          15-minute consultations, 30-minute appointments, Paid Finality, and UU PDP privacy.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          {GUIDE_SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-cyan/60"
            >
              {section.title.split(' ')[0]} {section.title.split(' ')[1]}
            </a>
          ))}
        </div>
      </header>

      <div className="mt-8 space-y-5">
        {GUIDE_SECTIONS.map((section) => {
          const Icon = section.icon;
          return (
            <section
              key={section.id}
              id={section.id}
              className="scroll-mt-24 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card"
            >
              <div className="flex items-start gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-cf-sky text-cf-navy">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-display text-lg font-semibold text-cf-ink">
                    {section.title}
                  </h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-cf-muted">{section.summary}</p>
                </div>
              </div>
              <ul className="mt-4 space-y-2 border-t border-cf-border pt-4 text-sm text-cf-ink">
                {section.points.map((point) => (
                  <li key={point} className="flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-cf-navy"
                    />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-cf-border bg-cf-cyan/50 p-6">
        <div>
          <h2 className="font-display text-base font-semibold text-cf-navy">
            Still have a specific question?
          </h2>
          <p className="mt-1 text-sm text-cf-muted">
            Search our categorized FAQ center or review licensed doctor credentials directly.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/faq"
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
          >
            <span>Open FAQ Center</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/doctors"
            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-4 py-2 text-sm font-semibold text-cf-umber hover:bg-cf-apricot-hover"
          >
            <span>Browse Doctors</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
