'use client';

import { PUBLIC_CLINIC_LOGO_KEY, resolvePublicMediaUrl } from '@clinic-fourteens/shared';
import Link from 'next/link';
import { useState } from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  href?: string;
  className?: string;
}

const SIZE_MAP = {
  sm: { icon: 32, text: 'text-sm leading-tight', sub: 'text-[10px]' },
  md: { icon: 38, text: 'text-[15px] leading-tight', sub: 'text-[11px]' },
  lg: { icon: 52, text: 'text-xl leading-tight', sub: 'text-xs' },
} as const;

const CLINIC_LOGO_URL = resolvePublicMediaUrl(PUBLIC_CLINIC_LOGO_KEY);

export function BrandLogo({ size = 'md', href, className = '' }: BrandLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const dims = SIZE_MAP[size];

  const content = (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {CLINIC_LOGO_URL && !imgFailed ? (
        <img
          src={CLINIC_LOGO_URL}
          alt="Clinic Fourteens logo"
          width={dims.icon}
          height={dims.icon}
          onError={() => setImgFailed(true)}
          className="shrink-0 rounded-md object-contain"
          style={{ width: dims.icon, height: dims.icon }}
        />
      ) : (
        <svg
          width={dims.icon}
          height={dims.icon}
          viewBox="0 0 40 40"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect width="40" height="40" rx="12" fill="#D4F6FF" />
          <rect x="0.75" y="0.75" width="38.5" height="38.5" rx="11.25" stroke="#0F2942" strokeOpacity="0.12" strokeWidth="1.5" />
          <path
            d="M17 11.5C17 10.6716 17.6716 10 18.5 10H21.5C22.3284 10 23 10.6716 23 11.5V17H28.5C29.3284 17 30 17.6716 30 18.5V21.5C30 22.3284 29.3284 23 28.5 23H23V28.5C23 29.3284 22.3284 30 21.5 30H18.5C17.6716 30 17 29.3284 17 28.5V23H11.5C10.6716 23 10 22.3284 10 21.5V18.5C10 17.6716 10.6716 17 11.5 17H17V11.5Z"
            fill="#0F2942"
          />
          <circle cx="20" cy="20" r="2.75" fill="#C6E7FF" />
        </svg>
      )}
      <span className="flex flex-col text-left">
        <span className={`font-display font-bold tracking-tight text-cf-navy ${dims.text}`}>
          Clinic
          <br />
          Fourteens
        </span>
      </span>
    </span>
  );

  if (!href) return content;

  return (
    <Link
      href={href}
      className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
      aria-label="Clinic Fourteens home"
    >
      {content}
    </Link>
  );
}
