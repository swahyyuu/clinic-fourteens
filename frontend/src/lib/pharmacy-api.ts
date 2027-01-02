import type {
  DrugClassification,
  PaymentMethod,
  ReviewMediaStatus,
  ReviewSort,
  ReviewTopic,
  RxFulfillmentPath,
} from '@clinic-fourteens/shared';
import type { ComputedDoctorStatus, DoctorPricingDto } from './public-api';

export type FulfillmentOptionCode =
  | 'REGULAR_COURIER'
  | 'INSTANT_SAMEDAY'
  | 'GOSEND'
  | 'GRAB_EXPRESS'
  | 'CLINIC_SELF_PICKUP';

export interface ShippingRateOption {
  code: FulfillmentOptionCode;
  providerSlot: string;
  courierCode: string;
  logoObjectKey?: string | null;
  label: string;
  description: string;
  etaLabel: string;
  feeIdr: string;
  available: boolean;
  unavailableReason: string | null;
}

export interface PaymentInstruction {
  kind: 'LINKED_EWALLET' | 'QRIS' | 'BANK_VA' | 'CARD';
  method: PaymentMethod;
  amountIdr: string;
  orderRef: string;
  providerLabel: string;
  qrPayload?: string;
  qrMatrix?: number[][];
  vaNumber?: string;
  instructions: string;
}

export interface ReviewMediaItem {
  type: 'image' | 'video';
  url: string;
  mimeType: string;
  sizeBytes: number;
  moderationStatus: ReviewMediaStatus;
}

export interface ProductReviewItem {
  id: string;
  reviewerName: string;
  isVerifiedPurchase: boolean;
  isDoctorBadge: boolean;
  isOwner?: boolean;
  rating: number;
  topic?: ReviewTopic | null;
  comment: string;
  mediaModerationStatus?: ReviewMediaStatus;
  mediaItems?: ReviewMediaItem[];
  photoUrls: string[];
  helpfulCount: number;
  viewerHasVotedHelpful: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface ProductReviewSummary {
  totalReviews: number;
  averageRating: number;
  satisfactionPercent: number | null;
  distribution: {
    1: number;
    2: number;
    3: number;
    4: number;
    5: number;
  };
  withMediaCount: number;
}

export interface ProductReviewsResponse {
  summary: ProductReviewSummary;
  items: ProductReviewItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalItems: number;
    totalPages: number;
  };
  sort?: ReviewSort;
}

export interface OrderSummaryItem {
  id: string;
  orderRef: string;
  fulfillmentMode: FulfillmentOptionCode;
  trackingNumber: string | null;
  grandTotalIdr: string;
  status: string;
  hasPrescription: boolean;
  itemCount: number;
  paymentMethod: PaymentMethod | null;
  paymentExpiresAt: string | null;
  paidAt: string | null;
  completedAt: string | null;
  createdAt: string;
  createdAtWib: string;
}

export interface OrderDetailItem {
  id: string;
  productId: string;
  slug: string;
  name: string;
  bpomNie: string;
  batchLotCode: string;
  batchExpiryDate: string;
  quantity: number;
  unitPriceIdr: string;
  lineTotalIdr: string;
  isObatKeras: boolean;
  classificationCode: DrugClassification;
  reviewed: boolean;
  reviewRating: number | null;
}

export interface OrderDetail {
  id: string;
  orderRef: string;
  prescriptionId: string | null;
  fulfillmentMode: FulfillmentOptionCode;
  courierCode: string | null;
  trackingNumber: string | null;
  shippingAddress: {
    label?: string;
    recipientName?: string;
    maskedPhone?: string;
    province?: string;
    city?: string;
    district?: string;
    postalCode?: string;
    streetSummary?: string;
    courierNotes?: string | null;
  } | null;
  otcSubtotalIdr: string;
  rxSubtotalIdr: string;
  couponDiscountIdr: string;
  shippingFeeIdr: string;
  grandTotalIdr: string;
  status: string;
  canCancelUnpaid: boolean;
  canConfirmReceived: boolean;
  canReview: boolean;
  paymentExpiresAt: string | null;
  paidAt: string | null;
  paidAtWib: string | null;
  completedAt: string | null;
  completedAtWib: string | null;
  createdAt: string;
  createdAtWib: string;
  payment: {
    id: string;
    method: PaymentMethod;
    amountIdr: string;
    status: string;
    paidAt: string | null;
  } | null;
  paymentInstruction: PaymentInstruction | null;
  items: OrderDetailItem[];
}

export interface PrescriptionDetail {
  id: string;
  pickupRefId: string;
  status: string;
  fulfillmentPath?: RxFulfillmentPath;
  hasObatKeras: boolean;
  clinicalNotes: string | null;
  issuedAt: string;
  issuedAtWib: string;
  expiresAt: string;
  expiresAtWib: string;
  signingKeyId: string;
  signatureVerified: boolean;
  kycVerified: boolean;
  kycVerifiedAt: string | null;
  kycRequired: boolean;
  canCompleteKyc?: boolean;
  redeemedAt: string | null;
  voidReason?: string | null;
  canOrderOnline: boolean;
  canActivatePickup: boolean;
  doctor: {
    id: string;
    fullName: string;
    specialty: string;
    strNumber: string;
    strValidityLabel: string;
    sipNumber: string;
    sipExpiryDate: string;
    signatureUrl?: string | null;
  };
  items: Array<{
    id: string;
    productId: string;
    slug: string;
    name: string;
    priceIdr: string;
    bpomNie: string;
    classification: { code: DrugClassification; label: string };
    prescribedQty: number;
    dosageInstructions: string;
    availableStock: number;
  }>;
}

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
  stockAvailable: boolean;
  inStock: boolean;
  imageUrls?: string[];
}

export interface PharmacyFacets {
  categories: Array<{ slug: string; name: string }>;
  classifications: Array<{ code: DrugClassification; label: string }>;
  dosageForms: Array<{ bpomCode: string; name: string }>;
  priceBounds?: { minIdr: string; maxIdr: string };
}

export interface PharmacyCatalogResponse {
  items: PharmacyCatalogItem[];
  facets: PharmacyFacets;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface RecommendedSpecialistPagination {
  page: number;
  pageSize: number;
  total: number;
  totalItems: number;
  totalPages: number;
}

export interface RelatedHealthArticle {
  slug: string;
  title: string;
  category: string;
  articleTag: string;
  authorName: string;
  publishedAt: string | null;
  publishedAtWib: string | null;
}

export interface RecommendedSpecialist {
  doctorId: string;
  fullName: string;
  specialty: { slug: string; name: string };
  generalChatFeeIdr: string;
  obatKerasChatFeeIdr: string;
  pricing?: DoctorPricingDto;
  hasDiscount?: boolean;
  availabilityStatus: ComputedDoctorStatus | null;
  onlineBadgeVisible?: boolean;
  activeChatCount: number | null;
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
  earliestExpiryDate?: string | null;
  earliestExpiryLabel?: string;
  earliestBatch: {
    manufactureDate: string;
    expiryDate: string | null;
    expiryLabel?: string;
    availableQuantity: number;
  } | null;
  activeIngredients: string;
  indications: string;
  targetSymptoms: string;
  dosageAdministration: string;
  contraindications: string;
  sideEffects: string;
  storageConditions: string;
  imageUrls?: string[];
  avgRating: number;
  reviewCount: number;
  availableStock: number;
  inStock: boolean;
  stockAvailable?: boolean;
  isObatTerbatas: boolean;
  isObatKeras: boolean;
  weeklyQuotaLimit?: number | null;
  weeklyQuotaUsed?: number | null;
  weeklyQuotaRemaining?: number | null;
  weeklyQuotaNextAvailableAt?: string | null;
  recommendedSpecialists: RecommendedSpecialist[];
  recommendedSpecialistsPagination?: RecommendedSpecialistPagination;
  relatedArticles?: RelatedHealthArticle[];
  reviewSummary?: ProductReviewSummary;
  reviews?: ProductReviewItem[];
  reviewsPagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface WishlistItem {
  productId: string;
  slug: string;
  name: string;
  priceIdr: string;
  bpomNie: string;
  imageUrls?: string[];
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
  weeklyQuotaLimit?: number | null;
  weeklyQuotaUsed?: number | null;
  weeklyQuotaRemaining?: number | null;
  weeklyQuotaNextAvailableAt?: string | null;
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

export interface PublicCouponItem {
  code: string;
  scope: 'OTC_ONLY';
  discountType: 'PERCENTAGE' | 'FIXED_IDR';
  discountValue: string;
  minOtcSpendIdr: string;
  maxDiscountIdr: string | null;
  startsAt: string | null;
  endsAt: string | null;
  startsAtWib: string | null;
  endsAtWib: string | null;
  perUserLimit: number;
  usageLimit: number;
  remainingCount: number;
  isAvailable: boolean;
  terms: string[];
}

export interface PublicCouponsResponse {
  items: PublicCouponItem[];
}

export function emitCartUpdated(totalQuantity: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<{ totalQuantity: number }>('cf:cart-updated', {
      detail: { totalQuantity },
    }),
  );
}
