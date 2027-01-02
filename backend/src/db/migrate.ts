import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

const ADMIN_AUDIT_TABLES = [
  'orders_audit',
  'couriers_audit',
  'products_audit',
  'support_tickets_audit',
  'coupons_audit',
  'seo_articles_audit',
  'live_chat_audit',
  'developer_access_logs',
  'audit_logs',
] as const;

const SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN CREATE TYPE user_role_enum AS ENUM ('CUSTOMER','DOCTOR','BASIC_ADMIN','ADMIN_MANAGER','DEVELOPER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE account_status_enum AS ENUM ('PENDING_VERIFICATION','ACTIVE','SUSPENDED','DEACTIVATED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE otp_purpose_enum AS ENUM ('REGISTER_VERIFY','PASSWORD_RESET','EMAIL_CHANGE','STAFF_INVITE','DEVELOPER_STEP_UP'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE ewallet_enum AS ENUM ('OVO','GOPAY','DANA'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE kyc_outcome_enum AS ENUM ('PASSED','NIK_MISMATCH','LIVENESS_FAILED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE drug_class_enum AS ENUM ('OBAT_BEBAS','OBAT_BEBAS_TERBATAS','OBAT_KERAS'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE product_status_enum AS ENUM ('DRAFT','PUBLISHED','ARCHIVED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE batch_alert_enum AS ENUM ('OK','EXPIRING_90D','EXPIRED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE discount_enum AS ENUM ('PERCENTAGE','FIXED_IDR'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE fulfillment_enum AS ENUM ('REGULAR','INSTANT','SAME_DAY','CLINIC_SELF_PICKUP'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE order_status_enum AS ENUM ('PENDING_PAYMENT','PAYMENT_EXPIRED','CANCELLED_UNPAID','PAID_PROCESSING','PACKING','SHIPPED','READY_FOR_PICKUP','DELIVERED','COLLECTED','COMPLETED','DISPUTED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE payment_target_enum AS ENUM ('ORDER','LIVE_CHAT','APPOINTMENT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE payment_method_enum AS ENUM ('OVO','GOPAY','DANA','QRIS','BCA_VA','MANDIRI_VA','BNI_VA','BRI_VA','CARD'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE payment_status_enum AS ENUM ('INITIATED','PENDING','PAID','FAILED','EXPIRED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE doc_avail_enum AS ENUM ('ONLINE','LEMBUR','OFFLINE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE consult_type_enum AS ENUM ('GENERAL','OBAT_KERAS_DISCOUNTED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE chat_status_enum AS ENUM ('PENDING_PAYMENT','EXPIRED_UNPAID','CANCELLED_UNPAID','PAYMENT_FAILED','WAITING_DOCTOR','ACTIVE','WRAP_UP','DOCTOR_CLOSE_PENDING','PATIENT_CLOSE_PENDING','CLOSED_DUAL','CLOSED_AUTO_24H'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE rx_status_enum AS ENUM ('DRAFT','ISSUED_SIGNED','PENDING_KYC','KYC_BLOCKED','IN_CART_HOLD','PENDING_PAYMENT','CONSUMED_ONLINE','ACTIVE_PICKUP','REDEEMED_OFFLINE','EXPIRED_7D','VOIDED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE appt_status_enum AS ENUM ('PENDING_DOCTOR_CONFIRM','DECLINED_BY_DOCTOR','AWAITING_PAYMENT_24H','EXPIRED_UNPAID','CANCELLED_UNPAID','CANCELLED_SYSTEM','CONFIRMED_PAID','CHECKED_IN','COMPLETED','NO_SHOW'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE ticket_cat_enum AS ENUM ('ORDER_FULFILLMENT','LIVE_CHAT_CLINICAL','APPOINTMENT','E_PRESCRIPTION_KYC','PRIVACY_DATA_RIGHTS_UUPDP','GENERAL'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE ticket_prio_enum AS ENUM ('LOW','NORMAL','HIGH','URGENT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE ticket_status_enum AS ENUM ('OPEN','IN_PROGRESS','WAITING_USER','RESOLVED','CLOSED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE article_status_enum AS ENUM ('DRAFT','PENDING_REVIEW','PUBLISHED','UNPUBLISHED','ARCHIVED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE audit_status_enum AS ENUM ('SUCCESS','DENIED','FAILED','CONFLICT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  phone text NOT NULL,
  dob date,
  avatar_media_key text,
  role user_role_enum NOT NULL DEFAULT 'CUSTOMER',
  status account_status_enum NOT NULL DEFAULT 'PENDING_VERIFICATION',
  password_hash text NOT NULL,
  pin_hash text,
  pin_failed_attempts int NOT NULL DEFAULT 0,
  pin_locked_until timestamptz,
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  device_label text,
  masked_ip text,
  last_active_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  step_up_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_otps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  email text NOT NULL,
  purpose otp_purpose_enum NOT NULL,
  code_hmac text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent_type text NOT NULL,
  policy_version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip_hash text
);

CREATE TABLE IF NOT EXISTS user_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL,
  recipient_name text NOT NULL,
  recipient_phone text NOT NULL,
  province text,
  city text,
  district text,
  postal_code char(5),
  street_address text NOT NULL,
  latitude numeric(9,6),
  longitude numeric(9,6),
  courier_notes text,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_user_addresses_indonesia_bounds CHECK (
    (latitude IS NULL OR (latitude BETWEEN -11.0 AND 6.2))
    AND (longitude IS NULL OR (longitude BETWEEN 95.0 AND 141.0))
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_addresses_primary ON user_addresses(user_id) WHERE is_primary = true;

CREATE TABLE IF NOT EXISTS linked_ewallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider ewallet_enum NOT NULL,
  masked_phone text NOT NULL,
  token_ciphertext text NOT NULL,
  key_version text NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_identity_bindings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  nik_hmac text NOT NULL UNIQUE,
  nik_ciphertext text NOT NULL,
  face_payload_ciphertext text NOT NULL,
  key_version text NOT NULL,
  bound_at timestamptz NOT NULL DEFAULT now(),
  face_retention_until timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS medicine_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  description text,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS drug_classifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code drug_class_enum NOT NULL UNIQUE,
  display_name text NOT NULL,
  badge_color text NOT NULL,
  is_system_locked boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS dosage_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bpom_code char(2) NOT NULL UNIQUE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS manufacturers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name text NOT NULL UNIQUE,
  city text NOT NULL,
  country text NOT NULL,
  default_cpob_notes text,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS doctor_specializations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  price_idr bigint NOT NULL CHECK (price_idr > 0),
  category_id uuid NOT NULL REFERENCES medicine_categories(id),
  classification_id uuid NOT NULL REFERENCES drug_classifications(id),
  dosage_form_id uuid NOT NULL REFERENCES dosage_forms(id),
  manufacturer_id uuid NOT NULL REFERENCES manufacturers(id),
  recommended_spec_id uuid REFERENCES doctor_specializations(id),
  bpom_nie char(15) NOT NULL UNIQUE CHECK (bpom_nie ~ '^[DG][BTK][LI][0-9]{2}[0-9]{3}[0-9]{3}[0-9]{2}[A-Z][1-9]$'),
  bpom_issue_date date NOT NULL,
  bpom_valid_until date NOT NULL,
  cpob_cert_ref text NOT NULL,
  active_ingredients text NOT NULL,
  indications text NOT NULL,
  target_symptoms text NOT NULL,
  dosage_administration text NOT NULL,
  contraindications text NOT NULL,
  side_effects text NOT NULL,
  storage_conditions text NOT NULL,
  image_media_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  status product_status_enum NOT NULL DEFAULT 'DRAFT',
  avg_rating numeric(3,2) NOT NULL DEFAULT 0,
  review_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_lot_code text NOT NULL CHECK (batch_lot_code ~ '^LOT-[0-9]{6}-[0-9]{4}$'),
  manufacture_date date NOT NULL,
  expiry_date date NOT NULL,
  quantity int NOT NULL,
  reserved_quantity int NOT NULL DEFAULT 0,
  alert_status batch_alert_enum NOT NULL DEFAULT 'OK',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_batches_min_shelf_life CHECK (expiry_date >= (manufacture_date + INTERVAL '6 months')::date),
  CONSTRAINT chk_batches_qty_bounds CHECK (quantity >= 0 AND reserved_quantity >= 0 AND reserved_quantity <= quantity)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_batches_lot ON product_batches(product_id, batch_lot_code);
CREATE INDEX IF NOT EXISTS idx_product_batches_fefo ON product_batches(product_id, expiry_date ASC);

CREATE TABLE IF NOT EXISTS coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  scope text NOT NULL DEFAULT 'OTC_ONLY' CHECK (scope = 'OTC_ONLY'),
  discount_type discount_enum NOT NULL,
  discount_value bigint NOT NULL CHECK (discount_value > 0),
  max_discount_idr bigint,
  min_otc_spend_idr bigint NOT NULL DEFAULT 0,
  max_uses int NOT NULL,
  used_count int NOT NULL DEFAULT 0,
  per_user_limit int NOT NULL DEFAULT 1,
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_coupons_usage_bounds CHECK (used_count <= max_uses)
);

CREATE TABLE IF NOT EXISTS wishlists (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  coupon_id uuid REFERENCES coupons(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS doctor_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  specialization_id uuid NOT NULL REFERENCES doctor_specializations(id),
  bio text,
  general_chat_fee_idr bigint NOT NULL,
  obat_keras_chat_fee_idr bigint NOT NULL,
  appointment_fee_idr bigint NOT NULL,
  str_number text NOT NULL UNIQUE,
  sip_number text NOT NULL UNIQUE,
  sip_expiry_date date NOT NULL,
  str_pdf_media_key text NOT NULL,
  sip_pdf_media_key text NOT NULL,
  signature_webp_key text,
  availability_status doc_avail_enum NOT NULL DEFAULT 'OFFLINE',
  break_blocked boolean NOT NULL DEFAULT true,
  last_online_alert_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_doctor_obat_keras_discount CHECK (obat_keras_chat_fee_idr <= general_chat_fee_idr)
);

CREATE TABLE IF NOT EXISTS doctor_schedule_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctor_profiles(user_id) ON DELETE CASCADE,
  block_date date NOT NULL,
  slot_start_time time,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS consultation_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES users(id),
  doctor_id uuid NOT NULL REFERENCES doctor_profiles(user_id),
  consultation_type consult_type_enum NOT NULL,
  trigger_product_id uuid REFERENCES products(id),
  fee_idr bigint NOT NULL,
  status chat_status_enum NOT NULL DEFAULT 'PENDING_PAYMENT',
  started_at timestamptz,
  consult_end_at timestamptz,
  wrap_up_at timestamptz,
  doctor_closed_at timestamptz,
  patient_closed_at timestamptz,
  closed_at timestamptz,
  closure_reason text,
  has_e_prescription boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_consultation_sessions_doc_status ON consultation_sessions(doctor_id, status);

CREATE TABLE IF NOT EXISTS consultation_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES consultation_sessions(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(id),
  client_message_id uuid NOT NULL,
  body_ciphertext text,
  symptom_webp_key text,
  key_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_msg_client_id ON consultation_messages(session_id, client_message_id);

CREATE TABLE IF NOT EXISTS e_prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pickup_ref_id text NOT NULL UNIQUE,
  consultation_session_id uuid NOT NULL REFERENCES consultation_sessions(id),
  doctor_id uuid NOT NULL REFERENCES doctor_profiles(user_id),
  patient_id uuid NOT NULL REFERENCES users(id),
  has_obat_keras boolean NOT NULL,
  clinical_notes text,
  canonical_snapshot jsonb NOT NULL,
  signature_ed25519 text NOT NULL,
  signing_key_id text NOT NULL,
  status rx_status_enum NOT NULL DEFAULT 'ISSUED_SIGNED',
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  kyc_verified_at timestamptz,
  redeemed_at timestamptz,
  redeemed_by uuid REFERENCES users(id),
  void_reason text
);

CREATE TABLE IF NOT EXISTS e_prescription_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES e_prescriptions(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id),
  prescribed_qty int NOT NULL CHECK (prescribed_qty > 0),
  dosage_instructions text NOT NULL,
  reserved_batch_id uuid REFERENCES product_batches(id),
  reserved_allocations jsonb NOT NULL DEFAULT '[]'::jsonb
);
ALTER TABLE e_prescription_items
  ADD COLUMN IF NOT EXISTS reserved_allocations jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS kyc_verification_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  prescription_id uuid NOT NULL REFERENCES e_prescriptions(id),
  outcome kyc_outcome_enum NOT NULL,
  failure_reason text,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id),
  quantity int NOT NULL CHECK (quantity > 0),
  prescription_id uuid REFERENCES e_prescriptions(id),
  is_rx_locked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_ref text NOT NULL UNIQUE,
  patient_id uuid NOT NULL REFERENCES users(id),
  doctor_id uuid NOT NULL REFERENCES doctor_profiles(user_id),
  slot_start_at timestamptz NOT NULL,
  slot_end_at timestamptz NOT NULL,
  visit_reason text NOT NULL,
  fee_idr bigint NOT NULL,
  status appt_status_enum NOT NULL DEFAULT 'PENDING_DOCTOR_CONFIRM',
  decline_note text,
  confirmed_at timestamptz,
  payment_expires_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_appointments_30min_slot CHECK (slot_end_at = slot_start_at + INTERVAL '30 minutes')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_active_slot
  ON appointments(doctor_id, slot_start_at)
  WHERE status IN ('PENDING_DOCTOR_CONFIRM','AWAITING_PAYMENT_24H','CONFIRMED_PAID','CHECKED_IN');

CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_ref text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id),
  prescription_id uuid REFERENCES e_prescriptions(id),
  fulfillment_mode fulfillment_enum NOT NULL,
  courier_code text,
  tracking_number text,
  shipping_address_snapshot jsonb,
  otc_subtotal_idr bigint NOT NULL,
  rx_subtotal_idr bigint NOT NULL DEFAULT 0,
  coupon_id uuid REFERENCES coupons(id),
  coupon_discount_idr bigint NOT NULL DEFAULT 0,
  shipping_fee_idr bigint NOT NULL DEFAULT 0,
  grand_total_idr bigint NOT NULL,
  status order_status_enum NOT NULL DEFAULT 'PENDING_PAYMENT',
  payment_expires_at timestamptz,
  paid_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id),
  batch_id uuid NOT NULL REFERENCES product_batches(id),
  quantity int NOT NULL CHECK (quantity > 0),
  unit_price_idr bigint NOT NULL,
  line_total_idr bigint NOT NULL,
  is_obat_keras boolean NOT NULL
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES coupons(id),
  user_id uuid NOT NULL REFERENCES users(id),
  order_id uuid NOT NULL REFERENCES orders(id),
  discount_idr bigint NOT NULL,
  redeemed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type payment_target_enum NOT NULL,
  target_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  method payment_method_enum NOT NULL,
  amount_idr bigint NOT NULL,
  status payment_status_enum NOT NULL DEFAULT 'INITIATED',
  provider_event_id text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_tx_provider_event
  ON payment_transactions(method, provider_event_id)
  WHERE provider_event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_reconciliation_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_tx_id uuid NOT NULL REFERENCES payment_transactions(id),
  target_type payment_target_enum NOT NULL,
  target_id uuid NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  resolution_note text,
  resolved_by uuid REFERENCES users(id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS courier_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  display_name text NOT NULL,
  fulfillment_mode fulfillment_enum NOT NULL,
  base_rate_idr bigint NOT NULL CHECK (base_rate_idr >= 0),
  eta_label text NOT NULL,
  logo_slot text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id),
  product_id uuid NOT NULL REFERENCES products(id),
  user_id uuid NOT NULL REFERENCES users(id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL,
  photo_media_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_ref text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id),
  category ticket_cat_enum NOT NULL,
  priority ticket_prio_enum NOT NULL DEFAULT 'NORMAL',
  status ticket_status_enum NOT NULL DEFAULT 'OPEN',
  linked_ref_id text,
  subject text NOT NULL,
  sla_due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL,
  attachment_webp_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_internal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  target_url text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS doctor_online_follows (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES doctor_profiles(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, doctor_id)
);

CREATE TABLE IF NOT EXISTS seo_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  category text NOT NULL,
  meta_title text,
  meta_description text,
  body_sanitized_html text NOT NULL,
  cover_webp_key text,
  status article_status_enum NOT NULL DEFAULT 'DRAFT',
  author_id uuid NOT NULL REFERENCES users(id),
  reviewer_id uuid REFERENCES users(id),
  reviewer_note text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS faq_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  topic text NOT NULL,
  question text NOT NULL,
  answer text NOT NULL,
  sort_order int NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pii_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users(id),
  target_user_id uuid NOT NULL REFERENCES users(id),
  reason_code text NOT NULL,
  justification_note text NOT NULL,
  ip_hash text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  closed_at timestamptz
);

CREATE TABLE IF NOT EXISTS uupdp_breach_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users(id),
  exposed_data_scope text NOT NULL,
  incident_time_and_cause text NOT NULL,
  remediation_steps text NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT now(),
  notice_sla_due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OPEN'
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  actor_id text NOT NULL,
  http_method text NOT NULL,
  route_template text NOT NULL,
  idempotency_key uuid NOT NULL,
  body_sha256 text NOT NULL,
  response_status int NOT NULL,
  response_body jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, http_method, route_template, idempotency_key)
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email text NOT NULL,
  template text NOT NULL,
  payload jsonb NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'PENDING',
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  before_state jsonb,
  after_state jsonb,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_audit_status_created ON orders_audit(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_audit_actor_created ON orders_audit(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS couriers_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  before_state jsonb,
  after_state jsonb,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_couriers_audit_status_created ON couriers_audit(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_couriers_audit_actor_created ON couriers_audit(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS products_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  before_state jsonb,
  after_state jsonb,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_products_audit_status_created ON products_audit(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_products_audit_actor_created ON products_audit(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  before_state jsonb,
  after_state jsonb,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_audit_status_created ON support_tickets_audit(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_audit_actor_created ON support_tickets_audit(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS coupons_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  before_state jsonb,
  after_state jsonb,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_coupons_audit_status_created ON coupons_audit(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coupons_audit_actor_created ON coupons_audit(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS seo_articles_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  before_state jsonb,
  after_state jsonb,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_seo_articles_audit_status_created ON seo_articles_audit(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seo_articles_audit_actor_created ON seo_articles_audit(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_chat_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  before_state jsonb,
  after_state jsonb,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_live_chat_audit_status_created ON live_chat_audit(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_chat_audit_actor_created ON live_chat_audit(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS developer_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  developer_user_id uuid NOT NULL REFERENCES users(id),
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  reason_code text NOT NULL,
  reason_note text NOT NULL,
  ip_hash text NOT NULL,
  accessed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dev_access_logs_user_time ON developer_access_logs(developer_user_id, accessed_at DESC);
`;

async function migrate() {
  const adminUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
  const appPassword = process.env.CLINIC_APP_DB_PASSWORD;
  if (!adminUrl) {
    throw new Error('DATABASE_ADMIN_URL or DATABASE_URL must be set');
  }

  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'appt_status_enum') THEN
          ALTER TYPE appt_status_enum ADD VALUE IF NOT EXISTS 'CANCELLED_SYSTEM';
        END IF;
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ticket_cat_enum') THEN
          ALTER TYPE ticket_cat_enum ADD VALUE IF NOT EXISTS 'ORDER_DELIVERY';
          ALTER TYPE ticket_cat_enum ADD VALUE IF NOT EXISTS 'PAID_CHAT_APPOINTMENT_ISSUE';
          ALTER TYPE ticket_cat_enum ADD VALUE IF NOT EXISTS 'OBAT_KERAS_KYC';
          ALTER TYPE ticket_cat_enum ADD VALUE IF NOT EXISTS 'ACCOUNT_SECURITY';
          ALTER TYPE ticket_cat_enum ADD VALUE IF NOT EXISTS 'OTHER';
        END IF;
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ticket_status_enum') THEN
          ALTER TYPE ticket_status_enum ADD VALUE IF NOT EXISTS 'IN_REVIEW';
          ALTER TYPE ticket_status_enum ADD VALUE IF NOT EXISTS 'AWAITING_CUSTOMER';
        END IF;
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'otp_purpose_enum') THEN
          ALTER TYPE otp_purpose_enum ADD VALUE IF NOT EXISTS 'PIN_RESET';
          ALTER TYPE otp_purpose_enum ADD VALUE IF NOT EXISTS 'PHONE_CHANGE';
          ALTER TYPE otp_purpose_enum ADD VALUE IF NOT EXISTS 'STAFF_INVITE';
          ALTER TYPE otp_purpose_enum ADD VALUE IF NOT EXISTS 'DEVELOPER_STEP_UP';
        END IF;
      END $$;
    `);
    const migrationSqlPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../drizzle/0001_iteration2_additive.sql',
    );
    const iter2AdditiveSql = await fs.readFile(migrationSqlPath, 'utf8');
    const iter3QuotaSqlPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../drizzle/0002_iteration3_weekly_quota.sql',
    );
    const iter3QuotaSql = await fs.readFile(iter3QuotaSqlPath, 'utf8');
    const iter3OtpSqlPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../drizzle/0003_iteration3_profile_otp.sql',
    );
    const iter3OtpSql = await fs.readFile(iter3OtpSqlPath, 'utf8');
    const iter4SqlPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../drizzle/0004_iteration4_iter4.sql',
    );
    const iter4Sql = await fs.readFile(iter4SqlPath, 'utf8');

    await client.query('BEGIN');
    await client.query(SCHEMA_SQL);
    await client.query(iter2AdditiveSql);
    await client.query(iter3QuotaSql);
    await client.query(iter3OtpSql);
    await client.query(iter4Sql);

    if (appPassword) {
      const escapedPassword = appPassword.replace(/'/g, "''");
      await client.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinic_app') THEN
            CREATE ROLE clinic_app LOGIN PASSWORD '${escapedPassword}';
          ELSE
            ALTER ROLE clinic_app WITH LOGIN PASSWORD '${escapedPassword}';
          END IF;
        END $$;
      `);

      await client.query(`
        GRANT USAGE ON SCHEMA public TO clinic_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app;
      `);

      for (const table of ADMIN_AUDIT_TABLES) {
        await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON TABLE ${table} FROM clinic_app;`);
        await client.query(`GRANT SELECT, INSERT ON TABLE ${table} TO clinic_app;`);
      }
    }

    await client.query('COMMIT');
    console.log('Database migration and clinic_app audit privilege grants applied successfully.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
