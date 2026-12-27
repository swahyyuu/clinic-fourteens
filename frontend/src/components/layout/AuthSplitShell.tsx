import { LockKeyhole, ShieldCheck, Stethoscope } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';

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
    <div className="grid min-h-screen grid-cols-1 bg-cf-surface lg:grid-cols-2">
      <aside className="flex flex-col justify-between bg-gradient-to-br from-cf-cyan via-cf-sky/70 to-cf-surface p-6 sm:p-10 lg:p-14">
        <div>
          <BrandLogo size="md" href="/" />
          <p className="mt-10 font-mono text-xs font-semibold uppercase tracking-wider text-cf-navy/80">
            Clinic Fourteens · Patient &amp; Clinician Access
          </p>
          <h1 className="mt-3 max-w-md font-display text-3xl font-bold leading-tight tracking-tight text-cf-navy lg:text-4xl">
            Verified pharmacy care built on clinical trust.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-cf-muted">
            Manage BPOM-verified medicines, 15-minute specialist live consultations, signed
            E-Prescriptions, and 30-minute clinic visits from one secure account.
          </p>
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

        <p className="mt-8 text-xs text-cf-muted">
          <Link href="/" className="font-semibold text-cf-navy hover:underline">
            Return to storefront
          </Link>
        </p>
      </aside>

      <main className="flex items-center justify-center bg-cf-surface px-5 py-12 sm:px-10">
        <div className="w-full max-w-md">
          <h2 className="font-display text-2xl font-bold tracking-tight text-cf-ink">{title}</h2>
          <p className="mt-2 text-sm text-cf-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </div>
      </main>
    </div>
  );
}
