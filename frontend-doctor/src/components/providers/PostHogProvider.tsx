'use client';

import { usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';

const SAFE_PUBLIC_PATH_RE = /^\/(?:$|faq|guide|articles(?:\/[a-z0-9-]+)?|pharmacy(?:\/[a-z0-9-]+)?|doctors(?:\/[a-z0-9-]+)?)$/;
const NIK_16_RE = /(?<!\d)\d{16}(?!\d)/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const ID_PHONE_RE = /(?:\+62|62|0)8\d{7,11}\b/;

/**
 * Lightweight PostHog Free Tier client wrapper.
 * Strict no-op unless NEXT_PUBLIC_POSTHOG_KEY is set.
 * Never autocaptures sensitive inputs, query strings, or non-public routes.
 */
export function PostHogProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || 'https://us.i.posthog.com').replace(
    /\/+$/,
    '',
  );

  useEffect(() => {
    if (!key || !pathname) return;
    if (!SAFE_PUBLIC_PATH_RE.test(pathname)) return;
    if (NIK_16_RE.test(pathname) || EMAIL_RE.test(pathname) || ID_PHONE_RE.test(pathname)) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1500);

    void fetch(`${host}/capture/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: key,
        event: '$pageview',
        distinct_id: 'anonymous-visitor',
        properties: {
          $current_url: pathname,
          $process_person_profile: false,
          autocapture: false,
        },
      }),
      signal: controller.signal,
    })
      .catch(() => {
        // Non-blocking telemetry failure ignored.
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, host, pathname]);

  return <>{children}</>;
}
