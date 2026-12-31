import { PUBLIC_AUTH_VISUAL_KEY, resolvePublicMediaUrl } from '@clinic-fourteens/shared';
import { ArrowLeft, LockKeyhole, ShieldCheck, Stethoscope } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';

const AUTH_VISUAL_URL = resolvePublicMediaUrl(PUBLIC_AUTH_VISUAL_KEY);

const TRUST_POINTS = [
  {
    icon: ShieldCheck,
    title: 'BPOM Verified',
    description: 'Every OTC and prescription listing discloses 15-character NIE, CPOB, and batch provenance.',
  },
  {
    icon: Stethoscope,
    title: 'STR/SIP Licensed Specialists',
    description: 'Inspect verified doctor credentials in a view-only watermarked preview before booking.',
  },
  {
    icon: LockKeyhole,
    title: 'UU PDP Privacy',
    description: 'Encrypted records, strict clinical privacy walls, and audited single-record access controls.',
  },
] as const;

export function AuthSplitShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="relative grid min-h-screen grid-cols-1 bg-cf-surface lg:grid-cols-2">
      <Link
        href="/login"
        className="absolute left-4 top-4 z-10 inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-surface/90 px-3 py-1.5 text-xs font-semibold text-cf-navy shadow-sm backdrop-blur-sm transition-colors duration-micro hover:bg-cf-sky/60 sm:left-6 sm:top-6"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Operations Console</span>
      </Link>
      <aside className="order-2 flex flex-col justify-between bg-gradient-to-br from-cf-cyan via-cf-sky/70 to-cf-surface p-6 pt-16 sm:p-10 sm:pt-20 lg:order-1 lg:p-14 lg:pt-20">
        <div>
          <div className="hidden lg:block">
            <BrandLogo size="md" href="/" />
          </div>
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-cf-navy/80 lg:mt-10">
            Clinic Fourteens · Patient &amp; Clinician Access
          </p>
          <h1 className="mt-3 max-w-md font-display text-3xl font-bold leading-tight tracking-tight text-cf-navy lg:text-4xl">
            Verified pharmacy care built on clinical trust.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-cf-muted">
            Manage BPOM-verified medicines, 15-minute specialist live consultations, signed
            E-Prescriptions, and 30-minute clinic visits from one secure account.
          </p>
          {AUTH_VISUAL_URL ? (
            <div className="mt-6 overflow-hidden rounded-lg border border-cf-border bg-cf-surface/70 shadow-card">
              <img
                src={AUTH_VISUAL_URL}
                alt="Clinic Fourteens pharmacy and specialist care"
                className="h-44 w-full object-cover"
              />
            </div>
          ) : null}
        </div>

        <ul className="mt-10 space-y-4">
          {TRUST_POINTS.map((point) => {
            const Icon = point.icon;
            return (
              <li
                key={point.title}
                className="flex items-start gap-3 rounded-lg border border-cf-border bg-cf-surface/75 p-4 backdrop-blur-sm"
              >
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-cf-sky text-cf-navy">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-display text-sm font-semibold text-cf-ink">{point.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-cf-muted">{point.description}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>

      <main className="order-1 flex items-center justify-center bg-cf-surface px-5 py-10 pt-16 sm:px-10 lg:order-2 lg:py-12">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden">
            <BrandLogo size="sm" href="/" />
          </div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-cf-ink">{title}</h2>
          <p className="mt-2 text-sm text-cf-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </div>
      </main>
    </div>
  );
}
