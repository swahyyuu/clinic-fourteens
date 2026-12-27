import type { MetadataRoute } from 'next';
import { getPublicSiteOrigin } from '@/lib/public-api';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  const origin = getPublicSiteOrigin();
  // Never reference ADMIN_ROUTE_PREFIX inside robots.txt (Layer 2 stealth isolation)
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/guide', '/faq', '/doctors', '/pharmacy', '/articles'],
        disallow: ['/api/', '/account/', '/cart', '/checkout', '/doctors/*/credentials/'],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
