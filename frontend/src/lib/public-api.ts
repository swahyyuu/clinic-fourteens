import type { DrugClassification } from '@clinic-fourteens/shared';

export type ComputedDoctorStatus = 'ONLINE' | 'LEMBUR' | 'BUSY' | 'OFFLINE';

export interface PublicCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
}

export interface PublicOtcProduct {
  id: string;
  slug: string;
  name: string;
  priceIdr: string;
  bpomNie: string;
  cpobCertRef: string;
  avgRating: number;
  reviewCount: number;
  category: { slug: string; name: string };
  classification: { code: DrugClassification; label: string };
  dosageForm: string;
  manufacturerName: string;
  availableStock: number;
  earliestLotCode: string | null;
  earliestExpiryDate: string | null;
  imageUrls?: string[];
}

export interface PublicDoctorSummary {
  id: string;
  fullName: string;
  bio: string;
  specialization: { slug: string; name: string };
  generalChatFeeIdr: string;
  obatKerasChatFeeIdr: string;
  appointmentFeeIdr: string;
  availabilityStatus: ComputedDoctorStatus;
  activeChatCount: number;
  maxActiveChats: number;
  inBreakWindow: boolean;
  isRegularHours: boolean;
  regularHoursWib: string;
  strVerified: boolean;
  sipVerified: boolean;
  isFollowingOnline?: boolean;
}

export interface PublicDoctorDetail extends PublicDoctorSummary {
  strNumber: string;
  strValidityLabel: string;
  sipNumber: string;
  sipExpiryDate: string;
  sipValidityYears: number;
  breakWindowWib: string;
  breakBlocked: boolean;
  credentials: {
    str: { type: 'str'; available: boolean };
    sip: { type: 'sip'; available: boolean };
  };
}

export interface ArticleDrugCategoryTag {
  slug: string;
  name: string;
  tag: string;
}

export interface PublicArticleSummary {
  id: string;
  slug: string;
  title: string;
  category: string;
  excerpt: string;
  coverImageUrl?: string | null;
  publishedAt: string | null;
  updatedAt?: string;
  readingTimeMinutes: number;
  authorId?: string;
  authorName: string;
  reviewerName?: string | null;
  drugCategories?: ArticleDrugCategoryTag[];
}

export interface PublicArticleDetail {
  id: string;
  slug: string;
  title: string;
  category: string;
  metaTitle: string;
  metaDescription: string;
  bodyHtml: string;
  coverImageUrl?: string | null;
  readingTimeMinutes: number;
  authorName: string;
  reviewerName: string | null;
  publishedAt: string | null;
  updatedAt: string;
}

export interface LandingResponse {
  categories: PublicCategory[];
  otcProducts: PublicOtcProduct[];
  doctors: PublicDoctorSummary[];
  articles: PublicArticleSummary[];
  generatedAtWib: string;
}

export interface FaqItem {
  id: string;
  slug: string;
  topic: string;
  question: string;
  answer: string;
}

export interface FaqResponse {
  topics: string[];
  items: FaqItem[];
}

export interface ArticlesListResponse {
  items: PublicArticleSummary[];
  categories: string[];
  drugCategories?: Array<{ id: string; slug: string; name: string }>;
  tags?: Array<{ code: string; label: string }>;
  writers?: Array<{ id: string; fullName: string }>;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface DoctorsListResponse {
  items: PublicDoctorSummary[];
  specialties: Array<{ slug: string; name: string }>;
  generatedAtWib: string;
}

export interface CredentialTokenResponse {
  token: string;
  expiresAt: string;
  expiresInSeconds: number;
  type: 'str' | 'sip';
  doctorName: string;
  credentialLabel: string;
  wibTimestamp: string;
}

export interface SitemapDataResponse {
  articles: Array<{ slug: string; updatedAt: string }>;
  products: Array<{ slug: string; updatedAt: string }>;
  doctors: Array<{ id: string; updatedAt: string }>;
}

function getBackendBaseUrl(): string {
  return process.env.BACKEND_INTERNAL_URL ?? 'http://localhost:4000';
}

export async function fetchServerPublicJson<T>(
  path: string,
): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  try {
    const res = await fetch(`${getBackendBaseUrl()}${path}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, status: 503 };
  }
}

export function formatWibDate(iso: string | null): string {
  if (!iso) return 'Unpublished';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date)} WIB`;
}

export function getPublicSiteOrigin(): string {
  return (process.env.APP_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
}
