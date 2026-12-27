import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { BrandLogo } from '@/components/ui/BrandLogo';

const FOOTER_COLUMNS = [
  {
    heading: 'Pharmacy & Care',
    links: [
      { href: '/pharmacy', label: 'Catalog' },
      { href: '/pharmacy?classification=OBAT_KERAS', label: 'Obat Keras Guide' },
      { href: '/doctors', label: 'Specialist Directory' },
      { href: '/appointments', label: 'Clinic Appointments' },
    ],
  },
  {
    heading: 'Resources',
    links: [
      { href: '/articles', label: 'Health Articles' },
      { href: '/guide', label: 'Usage Guide' },
      { href: '/faq', label: 'FAQ Center' },
    ],
  },
  {
    heading: 'Account & Support',
    links: [
      { href: '/account/orders', label: 'Orders' },
      { href: '/account/prescriptions', label: 'E-Prescriptions' },
      { href: '/account/tickets', label: 'Support Tickets' },
      { href: '/login', label: 'Sign In' },
    ],
  },
  {
    heading: 'Trust & Legal',
    links: [
      { href: '/guide#bpom', label: 'BPOM / CPOB Standards' },
      { href: '/guide#privacy', label: 'Privacy Policy & UU PDP' },
      { href: '/guide#paid-finality', label: 'Paid Finality Policy' },
    ],
  },
] as const;

export function StorefrontFooter() {
  return (
    <footer className="mt-16 border-t border-cf-border bg-cf-surface">
      <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:py-16">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <BrandLogo size="lg" href="/" />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-cf-muted">
              BPOM-verified online pharmacy, licensed Indonesian specialist consultations, and
              structured 30-minute clinic appointments protected by UU PDP-aligned privacy controls.
            </p>
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-pill border border-cf-border bg-cf-cyan/60 px-3 py-1 text-xs font-medium text-cf-navy">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Asia/Jakarta (WIB) · IDR Pharmacy Care</span>
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 lg:col-span-8">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.heading}>
                <h2 className="font-display text-sm font-semibold text-cf-ink">{col.heading}</h2>
                <ul className="mt-3 space-y-2.5">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      <Link
                        href={link.href}
                        prefetch={
                          link.href === '/pharmacy' ||
                          link.href === '/pharmacy?classification=OBAT_KERAS' ||
                          link.href === '/doctors' ||
                          link.href === '/articles' ||
                          link.href === '/guide' ||
                          link.href === '/faq' ||
                          link.href === '/login' ||
                          link.href.startsWith('/guide#')
                            ? undefined
                            : false
                        }
                        className="text-sm text-cf-muted transition-colors duration-micro hover:text-cf-navy"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-cf-border pt-6 text-xs text-cf-muted sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} Clinic Fourteens. All rights reserved.</p>
          <p>Paid transactions are final and cannot be cancelled or refunded in-app.</p>
        </div>
      </div>
    </footer>
  );
}
