export { adminApi } from './admin-ops-api';

export type ArticleStatus = 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'UNPUBLISHED' | 'ARCHIVED';

export interface AdminArticleDrugCategory {
  categoryId: string;
  slug: string;
  name: string;
  articleTag: string;
}

export interface AdminArticleSummary {
  id: string;
  slug: string;
  title: string;
  category: string;
  metaTitle: string;
  metaDescription: string;
  coverImageUrl: string | null;
  status: ArticleStatus;
  reviewerNote: string | null;
  authorName: string;
  reviewerName: string | null;
  articleTag?: string;
  drugCategories?: AdminArticleDrugCategory[];
  publishedAt: string | null;
  updatedAt: string;
  updatedAtWib: string;
}

export interface AdminArticleDetail extends AdminArticleSummary {
  bodyHtml: string;
  authorId: string;
  reviewerId: string | null;
  createdAt: string;
}

export interface AdminArticlesResponse {
  kpis: {
    publishedArticles: number;
    pendingReview: number;
    openDrafts: number;
    archived: number;
  };
  categories: string[];
  availableDrugCategories?: Array<{ id: string; slug: string; name: string }>;
  availableArticleTags?: Array<{ code: string; label: string }>;
  pagination: { page: number; pageSize: number; total: number };
  items: AdminArticleSummary[];
}

export interface AdminProductBatch {
  id: string;
  batchLotCode: string;
  manufactureDate: string;
  expiryDate: string;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  alertStatus: 'OK' | 'EXPIRING_90D' | 'EXPIRED';
  alertLabel: 'OK' | 'EXPIRING_SOON' | 'EXPIRED';
  isExpiringSoon: boolean;
  isExpired: boolean;
  updatedAt?: string;
}

export interface AdminProductSummary {
  id: string;
  slug: string;
  name: string;
  priceIdr: number;
  bpomNie: string;
  cpobCertRef: string;
  imageUrls: string[];
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  category: { id: string; name: string; slug: string };
  classification: { id: string; code: string; label: string };
  dosageForm: { id: string; name: string };
  manufacturer: { id: string; companyName: string };
  availableFefoStock: number;
  weeklyMaxQtyPerAccount?: number | null;
  expiringBatchCount: number;
  expiredBatchCount: number;
  updatedAt: string;
  updatedAtWib: string;
}

export interface AdminProductDetail {
  id: string;
  slug: string;
  name: string;
  priceIdr: number;
  categoryId: string;
  classificationId: string;
  classificationCode: string;
  classificationLabel: string;
  dosageFormId: string;
  manufacturerId: string;
  manufacturerName: string;
  recommendedSpecId: string | null;
  responsibleSpecialtyIds?: string[];
  bpomNie: string;
  bpomIssueDate: string;
  bpomValidUntil: string;
  cpobCertRef: string;
  activeIngredients: string;
  indications: string;
  targetSymptoms: string;
  dosageAdministration: string;
  contraindications: string;
  sideEffects: string;
  storageConditions: string;
  imageMediaKeys: string[];
  imageUrls: string[];
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  weeklyMaxQtyPerAccount?: number | null;
  availableFefoStock: number;
  batches: AdminProductBatch[];
}

export interface AdminProductsResponse {
  kpis: {
    publishedSkus: number;
    lowStockBatches: number;
    expiring90d: number;
    obatKerasSkus: number;
  };
  pagination: { page: number; pageSize: number; total: number };
  items: AdminProductSummary[];
}

export type MasterDataType =
  | 'categories'
  | 'drug-classifications'
  | 'dosage-forms'
  | 'manufacturers'
  | 'specializations';

export interface MasterDataRecord {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  code?: string;
  displayName?: string;
  badgeColor?: string;
  bpomCode?: string;
  companyName?: string;
  city?: string;
  country?: string;
  defaultCpobNotes?: string;
  isActive: boolean;
  isSystemLocked: boolean;
  linkedCount: number;
}

export interface AdminMasterDataResponse {
  type: MasterDataType;
  readOnly: boolean;
  kpis: {
    totalRecords: number;
    activeRecords: number;
    linkedRecords: number;
    unassignedRecords: number;
  };
  records: MasterDataRecord[];
}

export interface AdminCouponItem {
  id: string;
  code: string;
  scope: 'OTC_ONLY';
  discountType: 'PERCENTAGE' | 'FIXED_IDR';
  discountValue: number;
  maxDiscountIdr: number | null;
  minOtcSpendIdr: number;
  maxUses: number;
  usedCount: number;
  perUserLimit: number;
  startsAt: string | null;
  endsAt: string | null;
  endsAtWib: string | null;
  isActive: boolean;
  expiringSoon: boolean;
  createdAt: string;
}

export interface AdminCouponsResponse {
  kpis: {
    activeOtcPromos: number;
    totalRedemptions30d: number;
    quotaNearCap: number;
    expiring7d: number;
  };
  items: AdminCouponItem[];
}
