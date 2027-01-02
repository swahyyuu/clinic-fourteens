import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// Enums (Zero refund/post-paid cancel states — Strict Paid Finality)
// ---------------------------------------------------------------------------
export const userRoleEnum = pgEnum('user_role_enum', [
  'CUSTOMER',
  'DOCTOR',
  'BASIC_ADMIN',
  'ADMIN_MANAGER',
  'DEVELOPER',
]);

export const accountStatusEnum = pgEnum('account_status_enum', [
  'PENDING_VERIFICATION',
  'ACTIVE',
  'SUSPENDED',
  'DEACTIVATED',
]);

export const otpPurposeEnum = pgEnum('otp_purpose_enum', [
  'REGISTER_VERIFY',
  'PASSWORD_RESET',
  'PIN_RESET',
  'EMAIL_CHANGE',
  'PHONE_CHANGE',
  'STAFF_INVITE',
  'DEVELOPER_STEP_UP',
]);

export const consultationDiscountTypeEnum = pgEnum('consultation_discount_type_enum', [
  'APPOINTMENT',
  'OBAT_KERAS_CONSULTATION',
  'LIVE_CONSULTATION',
]);

export const reviewTopicEnum = pgEnum('review_topic_enum', [
  'EFFECTIVENESS',
  'PACKAGING',
  'DELIVERY_SPEED',
  'SIDE_EFFECTS',
  'VALUE',
]);

export const reviewMediaStatusEnum = pgEnum('review_media_status_enum', [
  'PENDING',
  'APPROVED',
  'HIDDEN',
  'REJECTED',
]);

export const ewalletEnum = pgEnum('ewallet_enum', ['OVO', 'GOPAY', 'DANA']);

export const kycOutcomeEnum = pgEnum('kyc_outcome_enum', [
  'PASSED',
  'NIK_MISMATCH',
  'LIVENESS_FAILED',
]);

export const drugClassEnum = pgEnum('drug_class_enum', [
  'OBAT_BEBAS',
  'OBAT_BEBAS_TERBATAS',
  'OBAT_KERAS',
]);

export const productStatusEnum = pgEnum('product_status_enum', [
  'DRAFT',
  'PUBLISHED',
  'ARCHIVED',
]);

export const batchAlertEnum = pgEnum('batch_alert_enum', [
  'OK',
  'EXPIRING_90D',
  'EXPIRED',
]);

export const discountEnum = pgEnum('discount_enum', ['PERCENTAGE', 'FIXED_IDR']);

export const fulfillmentEnum = pgEnum('fulfillment_enum', [
  'REGULAR',
  'INSTANT',
  'SAME_DAY',
  'CLINIC_SELF_PICKUP',
]);

export const orderStatusEnum = pgEnum('order_status_enum', [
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
]);

export const paymentTargetEnum = pgEnum('payment_target_enum', [
  'ORDER',
  'LIVE_CHAT',
  'APPOINTMENT',
]);

export const paymentMethodEnum = pgEnum('payment_method_enum', [
  'OVO',
  'GOPAY',
  'DANA',
  'QRIS',
  'BCA_VA',
  'MANDIRI_VA',
  'BNI_VA',
  'BRI_VA',
  'CARD',
]);

export const paymentStatusEnum = pgEnum('payment_status_enum', [
  'INITIATED',
  'PENDING',
  'PAID',
  'FAILED',
  'EXPIRED',
]);

export const docAvailEnum = pgEnum('doc_avail_enum', ['ONLINE', 'LEMBUR', 'OFFLINE']);

export const consultTypeEnum = pgEnum('consult_type_enum', [
  'GENERAL',
  'OBAT_KERAS_DISCOUNTED',
]);

export const chatStatusEnum = pgEnum('chat_status_enum', [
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
]);

export const rxStatusEnum = pgEnum('rx_status_enum', [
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
]);

export const apptStatusEnum = pgEnum('appt_status_enum', [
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
]);

export const ticketCatEnum = pgEnum('ticket_cat_enum', [
  'ORDER_DELIVERY',
  'PAID_CHAT_APPOINTMENT_ISSUE',
  'OBAT_KERAS_KYC',
  'ACCOUNT_SECURITY',
  'PRIVACY_DATA_RIGHTS_UUPDP',
  'OTHER',
  'ORDER_FULFILLMENT',
  'LIVE_CHAT_CLINICAL',
  'APPOINTMENT',
  'E_PRESCRIPTION_KYC',
  'GENERAL',
]);

export const ticketPrioEnum = pgEnum('ticket_prio_enum', [
  'LOW',
  'NORMAL',
  'HIGH',
  'URGENT',
]);

export const ticketStatusEnum = pgEnum('ticket_status_enum', [
  'OPEN',
  'IN_REVIEW',
  'AWAITING_CUSTOMER',
  'RESOLVED',
  'CLOSED',
  'IN_PROGRESS',
  'WAITING_USER',
]);

export const articleStatusEnum = pgEnum('article_status_enum', [
  'DRAFT',
  'PENDING_REVIEW',
  'PUBLISHED',
  'UNPUBLISHED',
  'ARCHIVED',
]);

export const auditStatusEnum = pgEnum('audit_status_enum', [
  'SUCCESS',
  'DENIED',
  'FAILED',
  'CONFLICT',
]);

export const doctorCredentialTypeEnum = pgEnum('doctor_credential_type_enum', ['STR', 'SIP']);

export const credentialSubmissionStatusEnum = pgEnum('credential_submission_status_enum', [
  'PENDING_VERIFICATION',
  'APPROVED',
  'REJECTED',
]);

// ---------------------------------------------------------------------------
// 2.1 Identity, Auth Security, Addresses, Wallets & UU PDP Consent
// ---------------------------------------------------------------------------
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  dob: date('dob'),
  avatarMediaKey: text('avatar_media_key'),
  role: userRoleEnum('role').notNull().default('CUSTOMER'),
  status: accountStatusEnum('status').notNull().default('PENDING_VERIFICATION'),
  passwordHash: text('password_hash').notNull(),
  pinHash: text('pin_hash'),
  pinFailedAttempts: integer('pin_failed_attempts').notNull().default(0),
  pinLockedUntil: timestamp('pin_locked_until', { withTimezone: true }),
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  lockoutLevel: integer('lockout_level').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastFailedLoginAt: timestamp('last_failed_login_at', { withTimezone: true }),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userSessions = pgTable('user_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  deviceLabel: text('device_label'),
  maskedIp: text('masked_ip'),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  stepUpVerifiedAt: timestamp('step_up_verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const emailOtps = pgTable('email_otps', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  targetValue: text('target_value'),
  purpose: otpPurposeEnum('purpose').notNull(),
  codeHmac: text('code_hmac').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userConsents = pgTable('user_consents', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  consentType: text('consent_type').notNull(),
  policyVersion: text('policy_version').notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
  ipHash: text('ip_hash'),
});

export const userAddresses = pgTable(
  'user_addresses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    recipientName: text('recipient_name').notNull(),
    recipientPhone: text('recipient_phone').notNull(),
    province: text('province'),
    city: text('city'),
    district: text('district'),
    postalCode: char('postal_code', { length: 5 }),
    streetAddress: text('street_address').notNull(),
    latitude: numeric('latitude', { precision: 9, scale: 6 }),
    longitude: numeric('longitude', { precision: 9, scale: 6 }),
    courierNotes: text('courier_notes'),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'chk_user_addresses_indonesia_bounds',
      sql`(${t.latitude} IS NULL OR (${t.latitude} BETWEEN -11.0 AND 6.2)) AND (${t.longitude} IS NULL OR (${t.longitude} BETWEEN 95.0 AND 141.0))`,
    ),
    uniqueIndex('uq_user_addresses_primary')
      .on(t.userId)
      .where(sql`${t.isPrimary} = true`),
  ],
);

export const linkedEwallets = pgTable('linked_ewallets', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  provider: ewalletEnum('provider').notNull(),
  maskedPhone: text('masked_phone').notNull(),
  tokenCiphertext: text('token_ciphertext').notNull(),
  keyVersion: text('key_version').notNull(),
  linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userIdentityBindings = pgTable('user_identity_bindings', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'restrict' }),
  nikHmac: text('nik_hmac').notNull().unique(),
  nikCiphertext: text('nik_ciphertext').notNull(),
  facePayloadCiphertext: text('face_payload_ciphertext').notNull(),
  keyVersion: text('key_version').notNull(),
  boundAt: timestamp('bound_at', { withTimezone: true }).notNull().defaultNow(),
  faceRetentionUntil: timestamp('face_retention_until', { withTimezone: true }).notNull(),
});

// ---------------------------------------------------------------------------
// 2.2 Master Data, Pharmacy Catalog, Batches & OTC Coupons
// ---------------------------------------------------------------------------
export const medicineCategories = pgTable('medicine_categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
});

export const drugClassifications = pgTable('drug_classifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: drugClassEnum('code').notNull().unique(),
  displayName: text('display_name').notNull(),
  badgeColor: text('badge_color').notNull(),
  isSystemLocked: boolean('is_system_locked').notNull().default(true),
});

export const dosageForms = pgTable('dosage_forms', {
  id: uuid('id').defaultRandom().primaryKey(),
  bpomCode: char('bpom_code', { length: 2 }).notNull().unique(),
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
});

export const manufacturers = pgTable('manufacturers', {
  id: uuid('id').defaultRandom().primaryKey(),
  companyName: text('company_name').notNull().unique(),
  city: text('city').notNull(),
  country: text('country').notNull(),
  defaultCpobNotes: text('default_cpob_notes'),
  isActive: boolean('is_active').notNull().default(true),
});

export const doctorSpecializations = pgTable('doctor_specializations', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
});

export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    priceIdr: bigint('price_idr', { mode: 'bigint' }).notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => medicineCategories.id),
    classificationId: uuid('classification_id')
      .notNull()
      .references(() => drugClassifications.id),
    dosageFormId: uuid('dosage_form_id')
      .notNull()
      .references(() => dosageForms.id),
    manufacturerId: uuid('manufacturer_id')
      .notNull()
      .references(() => manufacturers.id),
    recommendedSpecId: uuid('recommended_spec_id').references(() => doctorSpecializations.id),
    bpomNie: char('bpom_nie', { length: 15 }).notNull().unique(),
    bpomIssueDate: date('bpom_issue_date').notNull(),
    bpomValidUntil: date('bpom_valid_until').notNull(),
    cpobCertRef: text('cpob_cert_ref').notNull(),
    activeIngredients: text('active_ingredients').notNull(),
    indications: text('indications').notNull(),
    targetSymptoms: text('target_symptoms').notNull(),
    dosageAdministration: text('dosage_administration').notNull(),
    contraindications: text('contraindications').notNull(),
    sideEffects: text('side_effects').notNull(),
    storageConditions: text('storage_conditions').notNull(),
    imageMediaKeys: jsonb('image_media_keys').$type<string[]>().notNull().default([]),
    status: productStatusEnum('status').notNull().default('DRAFT'),
    weeklyMaxQtyPerAccount: integer('weekly_max_qty_per_account'),
    avgRating: numeric('avg_rating', { precision: 3, scale: 2 }).notNull().default('0'),
    reviewCount: integer('review_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chk_products_price_positive', sql`${t.priceIdr} > 0`),
    check(
      'chk_products_bpom_nie',
      sql`${t.bpomNie} ~ '^[DG][BTK][LI][0-9]{2}[0-9]{3}[0-9]{3}[0-9]{2}[A-Z][1-9]$'`,
    ),
    check(
      'chk_products_weekly_quota_positive',
      sql`${t.weeklyMaxQtyPerAccount} IS NULL OR ${t.weeklyMaxQtyPerAccount} >= 1`,
    ),
  ],
);

export const productBatches = pgTable(
  'product_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    batchLotCode: text('batch_lot_code').notNull(),
    manufactureDate: date('manufacture_date').notNull(),
    expiryDate: date('expiry_date').notNull(),
    quantity: integer('quantity').notNull(),
    reservedQuantity: integer('reserved_quantity').notNull().default(0),
    alertStatus: batchAlertEnum('alert_status').notNull().default('OK'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chk_batches_lot_code', sql`${t.batchLotCode} ~ '^LOT-[0-9]{6}-[0-9]{4}$'`),
    check(
      'chk_batches_min_shelf_life',
      sql`${t.expiryDate} >= (${t.manufactureDate} + INTERVAL '6 months')::date`,
    ),
    check(
      'chk_batches_qty_bounds',
      sql`${t.quantity} >= 0 AND ${t.reservedQuantity} >= 0 AND ${t.reservedQuantity} <= ${t.quantity}`,
    ),
    uniqueIndex('uq_product_batches_lot').on(t.productId, t.batchLotCode),
    index('idx_product_batches_fefo').on(t.productId, t.expiryDate),
  ],
);

export const coupons = pgTable(
  'coupons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull().unique(),
    scope: text('scope').notNull().default('OTC_ONLY'),
    discountType: discountEnum('discount_type').notNull(),
    discountValue: bigint('discount_value', { mode: 'bigint' }).notNull(),
    maxDiscountIdr: bigint('max_discount_idr', { mode: 'bigint' }),
    minOtcSpendIdr: bigint('min_otc_spend_idr', { mode: 'bigint' }).notNull().default(0n),
    maxUses: integer('max_uses').notNull(),
    usedCount: integer('used_count').notNull().default(0),
    perUserLimit: integer('per_user_limit').notNull().default(1),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chk_coupons_otc_only', sql`${t.scope} = 'OTC_ONLY'`),
    check('chk_coupons_usage_bounds', sql`${t.usedCount} <= ${t.maxUses}`),
    check('chk_coupons_discount_positive', sql`${t.discountValue} > 0`),
  ],
);

export const wishlists = pgTable(
  'wishlists',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] })],
);

export const carts = pgTable('carts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  couponId: uuid('coupon_id').references(() => coupons.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// 2.4 Doctors, Live Chat, E-Prescriptions & 30-Min Appointments
// ---------------------------------------------------------------------------
export const doctorProfiles = pgTable(
  'doctor_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'restrict' }),
    specializationId: uuid('specialization_id')
      .notNull()
      .references(() => doctorSpecializations.id),
    bio: text('bio'),
    generalChatFeeIdr: bigint('general_chat_fee_idr', { mode: 'bigint' }).notNull(),
    obatKerasChatFeeIdr: bigint('obat_keras_chat_fee_idr', { mode: 'bigint' }).notNull(),
    appointmentFeeIdr: bigint('appointment_fee_idr', { mode: 'bigint' }).notNull(),
    strNumber: text('str_number').notNull().unique(),
    sipNumber: text('sip_number').notNull().unique(),
    sipExpiryDate: date('sip_expiry_date').notNull(),
    strPdfMediaKey: text('str_pdf_media_key').notNull(),
    sipPdfMediaKey: text('sip_pdf_media_key').notNull(),
    signatureWebpKey: text('signature_webp_key'),
    availabilityStatus: docAvailEnum('availability_status').notNull().default('OFFLINE'),
    breakBlocked: boolean('break_blocked').notNull().default(true),
    showOnlineIndicator: boolean('show_online_indicator').notNull().default(true),
    lastOnlineAlertAt: timestamp('last_online_alert_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'chk_doctor_obat_keras_discount',
      sql`${t.obatKerasChatFeeIdr} <= ${t.generalChatFeeIdr}`,
    ),
  ],
);

export const doctorScheduleBlocks = pgTable('doctor_schedule_blocks', {
  id: uuid('id').defaultRandom().primaryKey(),
  doctorId: uuid('doctor_id')
    .notNull()
    .references(() => doctorProfiles.userId, { onDelete: 'cascade' }),
  blockDate: date('block_date').notNull(),
  slotStartTime: time('slot_start_time'),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const consultationSessions = pgTable(
  'consultation_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctorProfiles.userId),
    consultationType: consultTypeEnum('consultation_type').notNull(),
    triggerProductId: uuid('trigger_product_id').references(() => products.id),
    feeIdr: bigint('fee_idr', { mode: 'bigint' }).notNull(),
    originalFeeIdr: bigint('original_fee_idr', { mode: 'bigint' }),
    discountPercent: integer('discount_percent').notNull().default(0),
    finalFeeIdr: bigint('final_fee_idr', { mode: 'bigint' }),
    discountSource: text('discount_source').notNull().default('NONE'),
    status: chatStatusEnum('status').notNull().default('PENDING_PAYMENT'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    consultEndAt: timestamp('consult_end_at', { withTimezone: true }),
    wrapUpAt: timestamp('wrap_up_at', { withTimezone: true }),
    doctorClosedAt: timestamp('doctor_closed_at', { withTimezone: true }),
    patientClosedAt: timestamp('patient_closed_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closureReason: text('closure_reason'),
    hasEPrescription: boolean('has_e_prescription').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_consultation_sessions_doc_status').on(t.doctorId, t.status)],
);

export const consultationMessages = pgTable(
  'consultation_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => consultationSessions.id, { onDelete: 'cascade' }),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id),
    clientMessageId: uuid('client_message_id').notNull(),
    bodyCiphertext: text('body_ciphertext'),
    symptomWebpKey: text('symptom_webp_key'),
    keyVersion: text('key_version').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_chat_msg_client_id').on(t.sessionId, t.clientMessageId),
    index('idx_consultation_messages_unread')
      .on(t.sessionId, t.senderId, t.readAt)
      .where(sql`${t.readAt} IS NULL`),
  ],
);

export const ePrescriptions = pgTable('e_prescriptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  pickupRefId: text('pickup_ref_id').notNull().unique(),
  consultationSessionId: uuid('consultation_session_id')
    .notNull()
    .references(() => consultationSessions.id),
  doctorId: uuid('doctor_id')
    .notNull()
    .references(() => doctorProfiles.userId),
  patientId: uuid('patient_id')
    .notNull()
    .references(() => users.id),
  hasObatKeras: boolean('has_obat_keras').notNull(),
  clinicalNotes: text('clinical_notes'),
  canonicalSnapshot: jsonb('canonical_snapshot').notNull(),
  signatureEd25519: text('signature_ed25519').notNull(),
  signingKeyId: text('signing_key_id').notNull(),
  status: rxStatusEnum('status').notNull().default('ISSUED_SIGNED'),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  kycVerifiedAt: timestamp('kyc_verified_at', { withTimezone: true }),
  redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
  redeemedBy: uuid('redeemed_by').references(() => users.id),
  voidReason: text('void_reason'),
  signedPdfObjectKey: text('signed_pdf_object_key'),
  signaturePlacementJson: jsonb('signature_placement_json'),
  signedLockedAt: timestamp('signed_locked_at', { withTimezone: true }),
});

export const ePrescriptionItems = pgTable(
  'e_prescription_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    prescriptionId: uuid('prescription_id')
      .notNull()
      .references(() => ePrescriptions.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    prescribedQty: integer('prescribed_qty').notNull(),
    dosageInstructions: text('dosage_instructions').notNull(),
    reservedBatchId: uuid('reserved_batch_id').references(() => productBatches.id),
    reservedAllocations: jsonb('reserved_allocations')
      .$type<Array<{ batchId: string; quantity: number }>>()
      .notNull()
      .default([]),
  },
  (t) => [check('chk_rx_items_qty_positive', sql`${t.prescribedQty} > 0`)],
);

export const kycVerificationAttempts = pgTable('kyc_verification_attempts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  prescriptionId: uuid('prescription_id')
    .notNull()
    .references(() => ePrescriptions.id),
  outcome: kycOutcomeEnum('outcome').notNull(),
  failureReason: text('failure_reason'),
  attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    quantity: integer('quantity').notNull(),
    prescriptionId: uuid('prescription_id').references(() => ePrescriptions.id),
    isRxLocked: boolean('is_rx_locked').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('chk_cart_items_qty_positive', sql`${t.quantity} > 0`)],
);

export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    appointmentRef: text('appointment_ref').notNull().unique(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctorProfiles.userId),
    slotStartAt: timestamp('slot_start_at', { withTimezone: true }).notNull(),
    slotEndAt: timestamp('slot_end_at', { withTimezone: true }).notNull(),
    visitReason: text('visit_reason').notNull(),
    feeIdr: bigint('fee_idr', { mode: 'bigint' }).notNull(),
    originalFeeIdr: bigint('original_fee_idr', { mode: 'bigint' }),
    discountPercent: integer('discount_percent').notNull().default(0),
    finalFeeIdr: bigint('final_fee_idr', { mode: 'bigint' }),
    discountSource: text('discount_source').notNull().default('NONE'),
    status: apptStatusEnum('status').notNull().default('PENDING_DOCTOR_CONFIRM'),
    declineNote: text('decline_note'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    paymentExpiresAt: timestamp('payment_expires_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'chk_appointments_30min_slot',
      sql`${t.slotEndAt} = ${t.slotStartAt} + INTERVAL '30 minutes'`,
    ),
    uniqueIndex('uq_appointments_active_slot')
      .on(t.doctorId, t.slotStartAt)
      .where(
        sql`${t.status} IN ('PENDING_DOCTOR_CONFIRM','AWAITING_PAYMENT_24H','CONFIRMED_PAID','CHECKED_IN')`,
      ),
  ],
);

// ---------------------------------------------------------------------------
// 2.3 Orders, Payments & Verified Reviews
// ---------------------------------------------------------------------------
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderRef: text('order_ref').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    placedByRole: userRoleEnum('placed_by_role').notNull().default('CUSTOMER'),
    prescriptionId: uuid('prescription_id').references(() => ePrescriptions.id),
    fulfillmentMode: fulfillmentEnum('fulfillment_mode').notNull(),
    courierCode: text('courier_code'),
    trackingNumber: text('tracking_number'),
    shippingAddressSnapshot: jsonb('shipping_address_snapshot'),
    otcSubtotalIdr: bigint('otc_subtotal_idr', { mode: 'bigint' }).notNull(),
    rxSubtotalIdr: bigint('rx_subtotal_idr', { mode: 'bigint' }).notNull().default(0n),
    couponId: uuid('coupon_id').references(() => coupons.id),
    couponDiscountIdr: bigint('coupon_discount_idr', { mode: 'bigint' }).notNull().default(0n),
    shippingFeeIdr: bigint('shipping_fee_idr', { mode: 'bigint' }).notNull().default(0n),
    grandTotalIdr: bigint('grand_total_idr', { mode: 'bigint' }).notNull(),
    status: orderStatusEnum('status').notNull().default('PENDING_PAYMENT'),
    paymentExpiresAt: timestamp('payment_expires_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_orders_user_created_status').on(t.userId, t.createdAt, t.status),
    index('idx_orders_placed_by_role_created').on(t.placedByRole, t.createdAt),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => productBatches.id),
    quantity: integer('quantity').notNull(),
    unitPriceIdr: bigint('unit_price_idr', { mode: 'bigint' }).notNull(),
    lineTotalIdr: bigint('line_total_idr', { mode: 'bigint' }).notNull(),
    isObatKeras: boolean('is_obat_keras').notNull(),
  },
  (t) => [
    check('chk_order_items_qty_positive', sql`${t.quantity} > 0`),
    index('idx_order_items_order_product').on(t.orderId, t.productId),
  ],
);

export const couponRedemptions = pgTable('coupon_redemptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  couponId: uuid('coupon_id')
    .notNull()
    .references(() => coupons.id),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id),
  discountIdr: bigint('discount_idr', { mode: 'bigint' }).notNull(),
  redeemedAt: timestamp('redeemed_at', { withTimezone: true }).notNull().defaultNow(),
});

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    targetType: paymentTargetEnum('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    method: paymentMethodEnum('method').notNull(),
    amountIdr: bigint('amount_idr', { mode: 'bigint' }).notNull(),
    status: paymentStatusEnum('status').notNull().default('INITIATED'),
    providerEventId: text('provider_event_id'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_payment_tx_provider_event')
      .on(t.method, t.providerEventId)
      .where(sql`${t.providerEventId} IS NOT NULL`),
  ],
);

export const paymentReconciliationAlerts = pgTable('payment_reconciliation_alerts', {
  id: uuid('id').defaultRandom().primaryKey(),
  paymentTxId: uuid('payment_tx_id')
    .notNull()
    .references(() => paymentTransactions.id),
  targetType: paymentTargetEnum('target_type').notNull(),
  targetId: uuid('target_id').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('OPEN'),
  resolutionNote: text('resolution_note'),
  resolvedBy: uuid('resolved_by').references(() => users.id),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const courierServices = pgTable(
  'courier_services',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull().unique(),
    displayName: text('display_name').notNull(),
    fulfillmentMode: fulfillmentEnum('fulfillment_mode').notNull(),
    baseRateIdr: bigint('base_rate_idr', { mode: 'bigint' }).notNull(),
    etaLabel: text('eta_label').notNull(),
    logoSlot: text('logo_slot').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('chk_courier_services_rate_non_neg', sql`${t.baseRateIdr} >= 0`)],
);

export const productReviews = pgTable(
  'product_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderItemId: uuid('order_item_id')
      .notNull()
      .unique()
      .references(() => orderItems.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    rating: smallint('rating').notNull(),
    comment: text('comment').notNull(),
    topic: reviewTopicEnum('topic'),
    photoMediaKeys: jsonb('photo_media_keys').$type<string[]>().notNull().default([]),
    mediaItems: jsonb('media_items')
      .$type<
        Array<{
          type: 'image' | 'video';
          objectKey: string;
          mimeType: string;
          sizeBytes: number;
          moderationStatus: 'PENDING' | 'APPROVED' | 'HIDDEN' | 'REJECTED';
        }>
      >()
      .notNull()
      .default([]),
    mediaModerationStatus: reviewMediaStatusEnum('media_moderation_status')
      .notNull()
      .default('APPROVED'),
    helpfulCount: integer('helpful_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chk_product_reviews_rating', sql`${t.rating} BETWEEN 1 AND 5`),
    check('chk_product_reviews_helpful_non_neg', sql`${t.helpfulCount} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// 2.5 Support Tickets, Notifications, SEO Articles, FAQ & Ops
// ---------------------------------------------------------------------------
export const supportTickets = pgTable('support_tickets', {
  id: uuid('id').defaultRandom().primaryKey(),
  ticketRef: text('ticket_ref').notNull().unique(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  category: ticketCatEnum('category').notNull(),
  priority: ticketPrioEnum('priority').notNull().default('NORMAL'),
  status: ticketStatusEnum('status').notNull().default('OPEN'),
  linkedRefId: text('linked_ref_id'),
  subject: text('subject').notNull(),
  slaDueAt: timestamp('sla_due_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const supportTicketMessages = pgTable('support_ticket_messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  ticketId: uuid('ticket_id')
    .notNull()
    .references(() => supportTickets.id, { onDelete: 'cascade' }),
  senderId: uuid('sender_id')
    .notNull()
    .references(() => users.id),
  body: text('body').notNull(),
  attachmentWebpKeys: jsonb('attachment_webp_keys').$type<string[]>().notNull().default([]),
  isInternal: boolean('is_internal').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const notifications = pgTable('notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  targetUrl: text('target_url'),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const doctorOnlineFollows = pgTable(
  'doctor_online_follows',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctorProfiles.userId, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.doctorId] })],
);

export const seoArticles = pgTable('seo_articles', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  category: text('category').notNull(),
  metaTitle: text('meta_title'),
  metaDescription: text('meta_description'),
  bodySanitizedHtml: text('body_sanitized_html').notNull(),
  coverWebpKey: text('cover_webp_key'),
  status: articleStatusEnum('status').notNull().default('DRAFT'),
  authorId: uuid('author_id')
    .notNull()
    .references(() => users.id),
  reviewerId: uuid('reviewer_id').references(() => users.id),
  reviewerNote: text('reviewer_note'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const faqEntries = pgTable('faq_entries', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  topic: text('topic').notNull(),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isPublished: boolean('is_published').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const piiRequests = pgTable('pii_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  actorId: uuid('actor_id')
    .notNull()
    .references(() => users.id),
  targetUserId: uuid('target_user_id')
    .notNull()
    .references(() => users.id),
  reasonCode: text('reason_code').notNull(),
  justificationNote: text('justification_note').notNull(),
  ipHash: text('ip_hash').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});

export const uupdpBreachIncidents = pgTable('uupdp_breach_incidents', {
  id: uuid('id').defaultRandom().primaryKey(),
  actorId: uuid('actor_id')
    .notNull()
    .references(() => users.id),
  exposedDataScope: text('exposed_data_scope').notNull(),
  incidentTimeAndCause: text('incident_time_and_cause').notNull(),
  remediationSteps: text('remediation_steps').notNull(),
  detectedAt: timestamp('detected_at', { withTimezone: true }).notNull().defaultNow(),
  noticeSlaDueAt: timestamp('notice_sla_due_at', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('OPEN'),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    actorId: text('actor_id').notNull(),
    httpMethod: text('http_method').notNull(),
    routeTemplate: text('route_template').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull(),
    bodySha256: text('body_sha256').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.httpMethod, t.routeTemplate, t.idempotencyKey] })],
);

export const emailOutbox = pgTable('email_outbox', {
  id: uuid('id').defaultRandom().primaryKey(),
  toEmail: text('to_email').notNull(),
  template: text('template').notNull(),
  payload: jsonb('payload').notNull(),
  attempts: integer('attempts').notNull().default(0),
  nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).notNull().defaultNow(),
  status: text('status').notNull().default('PENDING'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// 7 Immutable Admin Manager Audit Tables + developer_access_logs
// (INSERT-only for clinic_app; status + composite indexes for Filter Preset)
// ---------------------------------------------------------------------------
function createAdminAuditTable(tableName: string) {
  return pgTable(
    tableName,
    {
      id: uuid('id').defaultRandom().primaryKey(),
      actorId: uuid('actor_id').references(() => users.id),
      actorRole: text('actor_role'),
      entityId: uuid('entity_id').notNull(),
      action: text('action').notNull(),
      status: auditStatusEnum('status').notNull().default('SUCCESS'),
      beforeState: jsonb('before_state'),
      afterState: jsonb('after_state'),
      metadata: jsonb('metadata'),
      createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (t) => [
      index(`idx_${tableName}_status_created`).on(t.status, t.createdAt),
      index(`idx_${tableName}_actor_created`).on(t.actorId, t.createdAt),
    ],
  );
}

export const ordersAudit = createAdminAuditTable('orders_audit');
export const couriersAudit = createAdminAuditTable('couriers_audit');
export const productsAudit = createAdminAuditTable('products_audit');
export const supportTicketsAudit = createAdminAuditTable('support_tickets_audit');
export const couponsAudit = createAdminAuditTable('coupons_audit');
export const seoArticlesAudit = createAdminAuditTable('seo_articles_audit');
export const liveChatAudit = createAdminAuditTable('live_chat_audit');

export const developerAccessLogs = pgTable(
  'developer_access_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    developerUserId: uuid('developer_user_id')
      .notNull()
      .references(() => users.id),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    reasonCode: text('reason_code').notNull(),
    reasonNote: text('reason_note').notNull(),
    ipHash: text('ip_hash').notNull(),
    accessedAt: timestamp('accessed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_dev_access_logs_user_time').on(t.developerUserId, t.accessedAt)],
);

// ---------------------------------------------------------------------------
// Iteration 2 (v1.0.0-rc.1 Wave rc1-2) — Additive Tables
// ---------------------------------------------------------------------------
export const doctorExperiences = pgTable(
  'doctor_experiences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctorProfiles.userId, { onDelete: 'cascade' }),
    institution: text('institution').notNull(),
    roleTitle: text('role_title').notNull(),
    startYear: smallint('start_year').notNull(),
    endYear: smallint('end_year'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chk_doctor_experiences_start_year', sql`${t.startYear} BETWEEN 1950 AND 2100`),
    check(
      'chk_doctor_experiences_end_year',
      sql`${t.endYear} IS NULL OR (${t.endYear} >= ${t.startYear} AND ${t.endYear} BETWEEN 1950 AND 2100)`,
    ),
    index('idx_doctor_experiences_doctor_id').on(t.doctorId, t.sortOrder, t.startYear),
    uniqueIndex('uq_doctor_experiences_entry').on(t.doctorId, t.institution, t.roleTitle, t.startYear),
  ],
);

export const productSpecialties = pgTable(
  'product_specialties',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    specialtyId: uuid('specialty_id')
      .notNull()
      .references(() => doctorSpecializations.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.specialtyId] }),
    index('idx_product_specialties_specialty_id').on(t.specialtyId),
  ],
);

export const articleDrugCategories = pgTable(
  'article_drug_categories',
  {
    articleId: uuid('article_id')
      .notNull()
      .references(() => seoArticles.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => medicineCategories.id, { onDelete: 'cascade' }),
    articleTag: text('article_tag').notNull().default('DISEASE_TOPIC'),
  },
  (t) => [
    primaryKey({ columns: [t.articleId, t.categoryId] }),
    index('idx_article_drug_categories_category_tag').on(t.categoryId, t.articleTag),
  ],
);

export const specialtyConsultationDiscounts = pgTable(
  'specialty_consultation_discounts',
  {
    specialtyId: uuid('specialty_id')
      .notNull()
      .references(() => doctorSpecializations.id, { onDelete: 'cascade' }),
    consultationType: consultationDiscountTypeEnum('consultation_type').notNull(),
    discountPercent: integer('discount_percent').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    updatedBy: uuid('updated_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.specialtyId, t.consultationType] }),
    check('chk_spec_discount_bounds', sql`${t.discountPercent} BETWEEN 0 AND 90`),
  ],
);

export const doctorConsultationDiscounts = pgTable(
  'doctor_consultation_discounts',
  {
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctorProfiles.userId, { onDelete: 'cascade' }),
    consultationType: consultationDiscountTypeEnum('consultation_type').notNull(),
    discountPercent: integer('discount_percent').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    updatedBy: uuid('updated_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.doctorId, t.consultationType] }),
    check('chk_doc_discount_bounds', sql`${t.discountPercent} BETWEEN 0 AND 90`),
  ],
);

export const reviewHelpfulVotes = pgTable(
  'review_helpful_votes',
  {
    reviewId: uuid('review_id')
      .notNull()
      .references(() => productReviews.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.reviewId, t.userId] }),
    index('idx_review_helpful_votes_user_id').on(t.userId),
  ],
);

export const pinLoginChallenges = pgTable(
  'pin_login_challenges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    nonceHmac: text('nonce_hmac').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_pin_login_challenges_user_created').on(t.userId, t.createdAt)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorId: uuid('actor_id').references(() => users.id),
    actorRole: text('actor_role'),
    entityId: uuid('entity_id'),
    action: text('action').notNull(),
    status: auditStatusEnum('status').notNull().default('SUCCESS'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_audit_logs_action_created').on(t.action, t.createdAt),
    index('idx_audit_logs_actor_created').on(t.actorId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Iteration 4 (v1.0.0-rc.3 Wave rc3-1) — Additive Tables
// ---------------------------------------------------------------------------
export const doctorCredentialSubmissions = pgTable(
  'doctor_credential_submissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    credentialType: doctorCredentialTypeEnum('credential_type').notNull(),
    objectKey: text('object_key').notNull(),
    licenseNumber: text('license_number'),
    status: credentialSubmissionStatusEnum('status').notNull().default('PENDING_VERIFICATION'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
  },
  (t) => [
    index('idx_doctor_credential_submissions_doctor_status').on(t.doctorId, t.status),
    index('idx_doctor_credential_submissions_status_submitted').on(t.status, t.submittedAt),
  ],
);

export const signedClinicalDocuments = pgTable(
  'signed_clinical_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    sessionId: uuid('session_id').references(() => consultationSessions.id, {
      onDelete: 'set null',
    }),
    sourcePdfKey: text('source_pdf_key'),
    signedPdfKey: text('signed_pdf_key').notNull(),
    signaturePlacementJson: jsonb('signature_placement_json').notNull(),
    title: text('title').notNull(),
    signedLockedAt: timestamp('signed_locked_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_signed_clinical_documents_doctor_created').on(t.doctorId, t.createdAt),
    index('idx_signed_clinical_documents_patient_created').on(t.patientId, t.createdAt),
  ],
);
