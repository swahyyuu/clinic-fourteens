import type {
  ConsultationDiscountSource,
  DrugClassification,
} from '@clinic-fourteens/shared';

export type ComputedDoctorStatus = 'ONLINE' | 'LEMBUR' | 'BUSY' | 'OFFLINE';

export interface DoctorConsultationFeeQuote {
  originalFeeIdr: string;
  discountPercent: number;
  finalFeeIdr: string;
  discountSource: ConsultationDiscountSource;
}

export interface DoctorPricingDto {
  appointment: DoctorConsultationFeeQuote;
  obatKerasConsultation: DoctorConsultationFeeQuote;
  liveConsultation: DoctorConsultationFeeQuote;
}

export interface DoctorExperienceItem {
  id: string;
  institution: string;
  roleTitle: string;
  startYear: number;
  endYear: number | null;
  sortOrder: number;
}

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
  pricing?: DoctorPricingDto;
  hasDiscount?: boolean;
  availabilityStatus: ComputedDoctorStatus | null;
  onlineBadgeVisible?: boolean;
  notifyEnabled?: boolean;
  activeChatCount: number | null;
  maxActiveChats: number;
  inBreakWindow: boolean;
  isRegularHours: boolean;
  regularHoursWib: string;
  strVerified: boolean;
  sipVerified: boolean;
  isFollowingOnline?: boolean;
}

export interface PublicDoctorDetail extends PublicDoctorSummary {
  viewerAuthenticated?: boolean;
  viewerIsDoctor?: boolean;
  strNumber: string;
  strValidityLabel: string;
  sipNumber: string;
  sipExpiryDate: string;
  sipValidityYears: number;
  breakWindowWib: string;
  breakBlocked: boolean;
  experiences?: DoctorExperienceItem[];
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
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  viewerAuthenticated?: boolean;
  viewerIsDoctor?: boolean;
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
  options?: { cookieHeader?: string },
): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  try {
    const forwardedHost = (() => {
      try {
        return new URL(getPublicSiteOrigin()).host;
      } catch {
        return 'shop.localhost';
      }
    })();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'x-forwarded-host': forwardedHost,
    };
    if (options?.cookieHeader) {
      headers.cookie = options.cookieHeader;
    }
    const res = await fetch(`${getBackendBaseUrl()}${path}`, {
      cache: 'no-store',
      headers,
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
  return (process.env.SHOP_ORIGIN ?? process.env.APP_BASE_URL ?? 'http://shop.localhost').replace(
    /\/+$/,
    '',
  );
}
