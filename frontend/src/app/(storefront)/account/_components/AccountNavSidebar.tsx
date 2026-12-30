'use client';

import {
  CalendarClock,
  ClipboardList,
  FileSignature,
  Heart,
  LifeBuoy,
  MapPin,
  MessageSquareHeart,
  Bell,
  ShieldCheck,
  Stethoscope,
  User,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ACCOUNT_LINKS = [
  { href: '/account/profile', label: 'Profile', icon: User, built: true },
  { href: '/account/security', label: 'Security & PIN', icon: ShieldCheck, built: true },
  { href: '/account/addresses', label: 'Addresses', icon: MapPin, built: true },
  { href: '/account/wallets', label: 'Linked Wallets', icon: Wallet, built: true },
  { href: '/account/orders', label: 'Orders', icon: ClipboardList, built: true },
  { href: '/account/appointments', label: 'Appointments', icon: CalendarClock, built: true },
  { href: '/account/chats', label: 'Live Consultations', icon: MessageSquareHeart, built: true },
  { href: '/account/prescriptions', label: 'Prescriptions', icon: FileSignature, built: true },
  { href: '/account/tickets', label: 'Support Tickets', icon: LifeBuoy, built: true },
  { href: '/account/notifications', label: 'Notifications', icon: Bell, built: true },
  { href: '/account/wishlist', label: 'Wishlist', icon: Heart, built: true },
] as const;

export function AccountNavSidebar({ isDoctor }: { isDoctor: boolean }) {
  const pathname = usePathname() ?? '';

  return (
    <aside aria-label="Account navigation">
      <nav className="flex gap-1.5 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:rounded-lg lg:border lg:border-cf-border lg:bg-cf-surface lg:p-3 lg:shadow-card">
        {ACCOUNT_LINKS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={item.built ? undefined : false}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex shrink-0 items-center gap-2 rounded-pill px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors duration-micro lg:w-full lg:rounded-md lg:px-3 lg:py-2.5 lg:text-sm ${
                active
                  ? 'bg-cf-sky text-cf-navy font-semibold'
                  : 'border border-cf-border bg-cf-surface text-cf-muted hover:bg-cf-cyan/60 hover:text-cf-navy lg:border-transparent lg:bg-transparent'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}

        {isDoctor ? (
          <Link
            href="/doctor/workspace"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-2 rounded-pill bg-cf-apricot px-3.5 py-2 text-xs font-semibold text-cf-umber whitespace-nowrap transition-colors duration-micro hover:bg-cf-apricot-hover lg:mt-2 lg:w-full lg:rounded-md lg:px-3 lg:py-2.5 lg:text-sm"
          >
            <Stethoscope className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Doctor Workspace</span>
          </Link>
        ) : null}
      </nav>
    </aside>
  );
}
