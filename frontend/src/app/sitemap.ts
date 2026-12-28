import type { MetadataRoute } from 'next';
import {
  fetchServerPublicJson,
  getPublicSiteOrigin,
  type SitemapDataResponse,
} from '@/lib/public-api';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getPublicSiteOrigin();
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${origin}/`, changeFrequency: 'daily', priority: 1.0 },
    { url: `${origin}/guide`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${origin}/faq`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${origin}/doctors`, changeFrequency: 'hourly', priority: 0.9 },
    { url: `${origin}/pharmacy`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${origin}/articles`, changeFrequency: 'daily', priority: 0.8 },
  ];

  const data = await fetchServerPublicJson<SitemapDataResponse>('/api/public/sitemap-data');
  if (!data.ok) {
    return staticRoutes;
  }

  const articleEntries: MetadataRoute.Sitemap = data.data.articles.map((article) => ({
    url: `${origin}/articles/${article.slug}`,
    lastModified: new Date(article.updatedAt),
    changeFrequency: 'weekly',
    priority: 0.8,
  }));

  const productEntries: MetadataRoute.Sitemap = (data.data.products ?? []).map((product) => ({
    url: `${origin}/pharmacy/${product.slug}`,
    lastModified: new Date(product.updatedAt),
    changeFrequency: 'daily',
    priority: 0.85,
  }));

  const doctorEntries: MetadataRoute.Sitemap = data.data.doctors.map((doctor) => ({
    url: `${origin}/doctors/${doctor.id}`,
    lastModified: new Date(doctor.updatedAt),
    changeFrequency: 'daily',
    priority: 0.7,
  }));

  return [...staticRoutes, ...productEntries, ...articleEntries, ...doctorEntries];
}
