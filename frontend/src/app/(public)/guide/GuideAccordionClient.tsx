'use client';

import {
  CalendarClock,
  ChevronDown,
  FileCheck2,
  Lock,
  MessageSquareHeart,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';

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
      'Obat Keras (Red K badge) medicines remain publicly visible for education, with public Add-to-Cart disabled until a licensed doctor signs an Ed25519 E-Prescription outside live consultation.',
    points: [
      'Signed E-Prescriptions expire after 7 days and support either Path A (Online Cart) or Path B (Clinic Counter Pickup Slip QR).',
      'Both paths require fresh 16-digit KTP NIK re-entry and Face Confirmation bound to your account.',
      'Prescribed quantities are locked strictly to the doctor-signed amount.',
    ],
  },
  {
    id: 'live-chat',
    icon: MessageSquareHeart,
    title: '15-Minute Specialist Live Consultation',
    summary:
      'Paid consultations connect you directly with STR/SIP-licensed Indonesian specialists across 5 V1 specialties.',
    points: [
      'The 15:00 countdown begins on the doctor’s first reply, followed by Wrap-Up and dual-agreement closure (24-hour auto-close safety valve).',
      'Doctors hold a maximum of 5 active chats (Busy 5/5 disables new live consultations while keeping Notify available when online status is shown).',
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

export function GuideAccordionClient() {
  const [openId, setOpenId] = useState<string | null>(GUIDE_SECTIONS[0].id);

  useEffect(() => {
    const syncHash = () => {
      const hash = window.location.hash.replace(/^#/, '');
      if (hash && GUIDE_SECTIONS.some((s) => s.id === hash)) {
        setOpenId(hash);
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  return (
    <div className="space-y-3">
      {GUIDE_SECTIONS.map((section) => {
        const Icon = section.icon;
        const isOpen = openId === section.id;
        const panelId = `guide-panel-${section.id}`;
        const buttonId = `guide-btn-${section.id}`;

        return (
          <section
            key={section.id}
            id={section.id}
            className="scroll-mt-24 overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card transition-colors duration-micro hover:border-cf-border-strong"
          >
            <h2 className="m-0">
              <button
                id={buttonId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpenId(isOpen ? null : section.id)}
                className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left transition-colors duration-micro hover:bg-cf-cyan/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cf-navy"
              >
                <span className="flex items-center gap-3.5">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-cf-sky text-cf-navy">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-display text-lg font-semibold text-cf-ink">
                    {section.title}
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`h-5 w-5 shrink-0 text-cf-navy transition-transform duration-panel ease-clinical ${
                    isOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </h2>

            <div
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              aria-hidden={!isOpen}
              className={`grid transition-[grid-template-rows,opacity] duration-panel ease-clinical ${
                isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className="border-t border-cf-border px-6 pb-6 pt-4">
                  <p className="text-sm leading-relaxed text-cf-muted">{section.summary}</p>
                  <ul className="mt-4 space-y-2 text-sm text-cf-ink">
                    {section.points.map((point) => (
                      <li key={point} className="flex items-start gap-2.5">
                        <span
                          aria-hidden="true"
                          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-cf-navy"
                        />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
