import type { DrugClassification } from '@clinic-fourteens/shared';
import type { ComputedDoctorStatus } from './public-api';

export interface PharmacyCatalogItem {
  id: string;
  slug: string;
  name: string;
  priceIdr: string;
  bpomNie: string;
  bpomVerified: boolean;
  cpobCertRef: string;
  avgRating: number;
  reviewCount: number;
  category: { slug: string; name: string };
  classification: { code: DrugClassification; label: string };
  dosageForm: { bpomCode: string; name: string };
  manufacturer: { companyName: string; city: string; country: string };
  isObatKeras: boolean;
  isObatTerbatas: boolean;
  availableStock: number;
  inStock: boolean;
  earliestLotCode: string | null;
  earliestExpiryDate: string | null;
}

export interface PharmacyFacets {
  categories: Array<{ slug: string; name: string }>;
  classifications: Array<{ code: DrugClassification; label: string }>;
  dosageForms: Array<{ bpomCode: string; name: string }>;
}

export interface PharmacyCatalogResponse {
  items: PharmacyCatalogItem[];
  facets: PharmacyFacets;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface RecommendedSpecialist {
  doctorId: string;
  fullName: string;
  specialty: { slug: string; name: string };
  generalChatFeeIdr: string;
  obatKerasChatFeeIdr: string;
  availabilityStatus: ComputedDoctorStatus;
  activeChatCount: number;
  maxActiveChats: number;
}

export interface PharmacyProductDetail {
  id: string;
  slug: string;
  name: string;
  priceIdr: string;
  category: { slug: string; name: string };
  classification: { code: DrugClassification; label: string };
  dosageForm: { bpomCode: string; name: string };
  manufacturer: {
    companyName: string;
    city: string;
    country: string;
    defaultCpobNotes: string;
  };
  bpomNie: string;
  bpomVerified: boolean;
  bpomIssueDate: string;
  bpomValidUntil: string;
  cpobCertRef: string;
  earliestBatch: {
    batchLotCode: string;
    manufactureDate: string;
    expiryDate: string;
    availableQuantity: number;
  } | null;
  activeIngredients: string;
  indications: string;
  targetSymptoms: string;
  dosageAdministration: string;
  contraindications: string;
  sideEffects: string;
  storageConditions: string;
  avgRating: number;
  reviewCount: number;
  availableStock: number;
  inStock: boolean;
  isObatTerbatas: boolean;
  isObatKeras: boolean;
  recommendedSpecialists: RecommendedSpecialist[];
}

export interface WishlistItem {
  productId: string;
  slug: string;
  name: string;
  priceIdr: string;
  bpomNie: string;
  classification: { code: DrugClassification; label: string };
  dosageForm: string;
  manufacturerName: string;
  isObatKeras: boolean;
  availableStock: number;
  inStock: boolean;
  canMoveToCart: boolean;
  earliestLotCode: string | null;
  earliestExpiryDate: string | null;
  savedAt: string;
}

export interface WishlistResponse {
  items: WishlistItem[];
}

export interface CartLineItem {
  itemId: string;
  productId: string;
  slug: string;
  name: string;
  unitPriceIdr: string;
  lineTotalIdr: string;
  quantity: number;
  availableFefoStock: number;
  isObatKeras: boolean;
  isObatTerbatas: boolean;
  isRxLocked: boolean;
  prescriptionId: string | null;
  bpomNie: string;
  classification: { code: DrugClassification; label: string };
  dosageForm: string;
  manufacturerName: string;
  earliestLotCode: string | null;
  earliestExpiryDate: string | null;
  stockWarning: 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'EXCEEDS_AVAILABLE' | null;
}

export interface AppliedCouponInfo {
  code: string;
  scope: string;
  discountType: 'PERCENTAGE' | 'FIXED_IDR';
  discountValue: string;
  maxDiscountIdr: string | null;
  minOtcSpendIdr: string;
  discountAppliedIdr: string;
  valid: boolean;
}

export interface CartResponse {
  items: CartLineItem[];
  appliedCoupon: AppliedCouponInfo | null;
  couponWarning: string | null;
  otcSubtotalIdr: string;
  rxSubtotalIdr: string;
  couponDiscountIdr: string;
  grandSubtotalIdr: string;
  totalQuantity: number;
  hasStockWarning: boolean;
}

export function emitCartUpdated(totalQuantity: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<{ totalQuantity: number }>('cf:cart-updated', {
      detail: { totalQuantity },
    }),
  );
}
