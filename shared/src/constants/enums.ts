export const USER_ROLES = [
  'CUSTOMER',
  'DOCTOR',
  'BASIC_ADMIN',
  'ADMIN_MANAGER',
  'DEVELOPER',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ACCOUNT_STATUSES = ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const OTP_PURPOSES = [
  'REGISTER_VERIFY',
  'PASSWORD_RESET',
  'PIN_RESET',
  'EMAIL_CHANGE',
  'PHONE_CHANGE',
  'STAFF_INVITE',
  'DEVELOPER_STEP_UP',
] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

export const EWALLET_PROVIDERS = ['OVO', 'GOPAY', 'DANA'] as const;
export type EwalletProvider = (typeof EWALLET_PROVIDERS)[number];

export const KYC_OUTCOMES = ['PASSED', 'NIK_MISMATCH', 'LIVENESS_FAILED'] as const;
export type KycOutcome = (typeof KYC_OUTCOMES)[number];

export const DRUG_CLASSIFICATIONS = ['OBAT_BEBAS', 'OBAT_BEBAS_TERBATAS', 'OBAT_KERAS'] as const;
export type DrugClassification = (typeof DRUG_CLASSIFICATIONS)[number];

export const PRODUCT_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const BATCH_ALERT_STATUSES = ['OK', 'EXPIRING_90D', 'EXPIRED'] as const;
export type BatchAlertStatus = (typeof BATCH_ALERT_STATUSES)[number];

export const DISCOUNT_TYPES = ['PERCENTAGE', 'FIXED_IDR'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const FULFILLMENT_MODES = ['REGULAR', 'INSTANT', 'SAME_DAY', 'CLINIC_SELF_PICKUP'] as const;
export type FulfillmentMode = (typeof FULFILLMENT_MODES)[number];

// Strict Paid Finality: zero refund or post-paid cancel states exist
export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'PAYMENT_EXPIRED',
  'CANCELLED_UNPAID',
  'PAID_PROCESSING',
  'PACKING',
  'SHIPPED',
  'READY_FOR_PICKUP',
  'DELIVERED',
  'COLLECTED',
  'COMPLETED',
  'DISPUTED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_TARGETS = ['ORDER', 'LIVE_CHAT', 'APPOINTMENT'] as const;
export type PaymentTarget = (typeof PAYMENT_TARGETS)[number];

export const PAYMENT_METHODS = [
  'OVO',
  'GOPAY',
  'DANA',
  'QRIS',
  'BCA_VA',
  'MANDIRI_VA',
  'BNI_VA',
  'BRI_VA',
  'CARD',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['INITIATED', 'PENDING', 'PAID', 'FAILED', 'EXPIRED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const DOCTOR_AVAILABILITY_STATUSES = ['ONLINE', 'LEMBUR', 'OFFLINE'] as const;
export type DoctorAvailabilityStatus = (typeof DOCTOR_AVAILABILITY_STATUSES)[number];

export const CONSULTATION_TYPES = ['GENERAL', 'OBAT_KERAS_DISCOUNTED'] as const;
export type ConsultationType = (typeof CONSULTATION_TYPES)[number];

export const CHAT_STATUSES = [
  'PENDING_PAYMENT',
  'EXPIRED_UNPAID',
  'CANCELLED_UNPAID',
  'PAYMENT_FAILED',
  'WAITING_DOCTOR',
  'ACTIVE',
  'WRAP_UP',
  'DOCTOR_CLOSE_PENDING',
  'PATIENT_CLOSE_PENDING',
  'CLOSED_DUAL',
  'CLOSED_AUTO_24H',
] as const;
export type ChatStatus = (typeof CHAT_STATUSES)[number];

export const RX_STATUSES = [
  'DRAFT',
  'ISSUED_SIGNED',
  'PENDING_KYC',
  'KYC_BLOCKED',
  'IN_CART_HOLD',
  'PENDING_PAYMENT',
  'CONSUMED_ONLINE',
  'ACTIVE_PICKUP',
  'REDEEMED_OFFLINE',
  'EXPIRED_7D',
  'VOIDED',
] as const;
export type RxStatus = (typeof RX_STATUSES)[number];

export const RX_FULFILLMENT_PATHS = [
  'PATH_A_ONLINE',
  'PATH_B_PICKUP',
  'UNASSIGNED',
] as const;
export type RxFulfillmentPath = (typeof RX_FULFILLMENT_PATHS)[number];

export const RX_PATH_A_STATUSES: readonly RxStatus[] = [
  'IN_CART_HOLD',
  'PENDING_PAYMENT',
  'CONSUMED_ONLINE',
];

export const RX_PATH_B_STATUSES: readonly RxStatus[] = [
  'ACTIVE_PICKUP',
  'REDEEMED_OFFLINE',
];

export function deriveRxFulfillmentPath(status: string): RxFulfillmentPath {
  if ((RX_PATH_A_STATUSES as readonly string[]).includes(status)) return 'PATH_A_ONLINE';
  if ((RX_PATH_B_STATUSES as readonly string[]).includes(status)) return 'PATH_B_PICKUP';
  return 'UNASSIGNED';
}

export const APPOINTMENT_STATUSES = [
  'PENDING_DOCTOR_CONFIRM',
  'DECLINED_BY_DOCTOR',
  'AWAITING_PAYMENT_24H',
  'EXPIRED_UNPAID',
  'CANCELLED_UNPAID',
  'CANCELLED_SYSTEM',
  'CONFIRMED_PAID',
  'CHECKED_IN',
  'COMPLETED',
  'NO_SHOW',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const TICKET_CATEGORIES = [
  'ORDER_DELIVERY',
  'PAID_CHAT_APPOINTMENT_ISSUE',
  'OBAT_KERAS_KYC',
  'ACCOUNT_SECURITY',
  'PRIVACY_DATA_RIGHTS_UUPDP',
  'OTHER',
] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const TICKET_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const TICKET_STATUSES = [
  'OPEN',
  'IN_REVIEW',
  'AWAITING_CUSTOMER',
  'RESOLVED',
  'CLOSED',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const ARTICLE_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'UNPUBLISHED', 'ARCHIVED'] as const;
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number];

export const ARTICLE_DRUG_TAGS = [
  'DISEASE_TOPIC',
  'FACT_CHECK',
  'MEDICATION_GUIDE',
  'PREVENTION',
] as const;
export type ArticleDrugTag = (typeof ARTICLE_DRUG_TAGS)[number];

export const ARTICLE_DRUG_TAG_LABELS: Record<ArticleDrugTag, string> = {
  DISEASE_TOPIC: 'Disease Topic',
  FACT_CHECK: 'Fact & Check',
  MEDICATION_GUIDE: 'Medication Guide',
  PREVENTION: 'Prevention',
};

export const AUDIT_STATUSES = ['SUCCESS', 'DENIED', 'FAILED', 'CONFLICT'] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  IDEMPOTENCY_REQUIRED: 'IDEMPOTENCY_REQUIRED',
  RATE_LIMITED: 'RATE_LIMITED',
  PAID_FINALITY_LOCKED: 'PAID_FINALITY_LOCKED',
  OBAT_KERAS_REQUIRES_RX: 'OBAT_KERAS_REQUIRES_RX',
  DOCTOR_BUSY: 'DOCTOR_BUSY',
  DOCTOR_BUSY_CAP_REACHED: 'DOCTOR_BUSY_CAP_REACHED',
  DOCTOR_CANNOT_INTERACT_WITH_DOCTOR: 'DOCTOR_CANNOT_INTERACT_WITH_DOCTOR',
  INVALID_MEDIA: 'INVALID_MEDIA',
  INVALID_PDF: 'INVALID_PDF',
  SSRF_BLOCKED: 'SSRF_BLOCKED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const INDONESIA_BOUNDS = {
  LAT_MIN: -11.0,
  LAT_MAX: 6.2,
  LNG_MIN: 95.0,
  LNG_MAX: 141.0,
} as const;

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024; // 5 MB

export const REVIEW_TOPICS = [
  'EFFECTIVENESS',
  'PACKAGING',
  'DELIVERY_SPEED',
  'SIDE_EFFECTS',
  'VALUE',
] as const;
export type ReviewTopic = (typeof REVIEW_TOPICS)[number];

export const REVIEW_TOPIC_LABELS: Record<ReviewTopic, string> = {
  EFFECTIVENESS: 'Effectiveness',
  PACKAGING: 'Packaging',
  DELIVERY_SPEED: 'Delivery Speed',
  SIDE_EFFECTS: 'Side Effects',
  VALUE: 'Value',
};

export const REVIEW_MEDIA_STATUSES = ['PENDING', 'APPROVED', 'HIDDEN', 'REJECTED'] as const;
export type ReviewMediaStatus = (typeof REVIEW_MEDIA_STATUSES)[number];

export const REVIEW_SORTS = ['newest', 'highest', 'lowest', 'most_helpful'] as const;
export type ReviewSort = (typeof REVIEW_SORTS)[number];

export const MAX_REVIEW_PHOTOS = 3;
export const MAX_REVIEW_VIDEOS = 1;
export const MAX_REVIEW_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB

// Wave rc1-6: Non-stackable consultation discounts
export const CONSULTATION_DISCOUNT_TYPES = [
  'APPOINTMENT',
  'OBAT_KERAS_CONSULTATION',
  'LIVE_CONSULTATION',
] as const;
export type ConsultationDiscountType = (typeof CONSULTATION_DISCOUNT_TYPES)[number];

export const CONSULTATION_DISCOUNT_TYPE_LABELS: Record<ConsultationDiscountType, string> = {
  APPOINTMENT: 'Appointment',
  OBAT_KERAS_CONSULTATION: 'Obat Keras Consultation',
  LIVE_CONSULTATION: 'Live Consultation',
};

export const CONSULTATION_DISCOUNT_SOURCES = [
  'NONE',
  'SPECIALTY_DEFAULT',
  'DOCTOR_OVERRIDE',
] as const;
export type ConsultationDiscountSource = (typeof CONSULTATION_DISCOUNT_SOURCES)[number];
