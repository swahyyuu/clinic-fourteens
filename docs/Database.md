# `docs/Database.md` — Clinic Fourteens Database Specification

* **Database Engine & ORM:** **PostgreSQL 16** + **Drizzle ORM** (TypeScript)
* **Deployment Tier & Budget:** **Tier 0 (`$0/month`)** — Local Docker PostgreSQL 16 (`devops/compose.local.yaml`) + Supabase Free (500 MB) or Neon Free (0.5 GB)
* **Status:** Locked V1.0 Database Baseline | **Version:** `1.0.0`
* **Linked Specs:** [`docs/PRD-1.md`](./PRD-1.md), [`docs/PRD-2.md`](./PRD-2.md), [`docs/PRD-3.md`](./PRD-3.md), [`docs/Architecture.md`](./Architecture.md)

---

## 1. Core Database Design Invariants

1. **128-Bit+ Opaque Primary Keys (Layer 1 Anti-Enumeration):** All primary keys use `uuid` (UUIDv7/v4 generated server-side). Zero sequential `serial`/`identity` integers are exposed in URLs or API responses.
2. **Exact IDR Currency (`bigint`):** All monetary columns (`*_idr`) use `bigint` storing exact Indonesian Rupiah integers (`Rp`, zero floating-point rounding).
3. **Canonical Timestamps (`timestamptz`):** All timestamps persist in UTC (`timestamptz`). Business-hour (`09:00–16:00`), break (`11:30–13:00`), advance-booking (`>= 2 calendar days`), and batch-expiry rules evaluate in `Asia/Jakarta` (WIB).
4. **Strict Paid Finality:** Payment and order enums contain **zero** `REFUND_PENDING`, `REFUNDED`, or `CANCELLED_REFUNDED` values.
5. **Expand-and-Contract Migrations (`< 2 min` Rollback):** All schema changes are additive/backward-compatible first (add nullable column -> backfill -> switch reads -> drop legacy column in a later release) so immutable image rollbacks never break against the live schema.
6. **`INSERT`-Only Audit Privileges:** The application DB role (`clinic_app`) holds `SELECT, INSERT` **only** (explicitly `REVOKE UPDATE, DELETE, TRUNCATE`) on all **7 Admin Manager-only audit tables** plus **`developer_access_logs`**.

---

## 2. Schema Inventory by Domain

### 2.1 Identity, Auth Security, Addresses, Wallets & UU PDP Consent

| Table | Key Columns & Types | Constraints & Security Notes |
| :--- | :--- | :--- |
| **`users`** | `id uuid PK`, `email text UNIQUE NOT NULL`, `full_name text NOT NULL`, `phone text NOT NULL`, `dob date`, `avatar_media_key text`, `role user_role_enum NOT NULL`, `status account_status_enum NOT NULL`, `password_hash text NOT NULL`, `pin_hash text`, `pin_failed_attempts int DEFAULT 0`, `pin_locked_until timestamptz`, `email_verified_at timestamptz`, `created_at`, `updated_at` | `role IN ('CUSTOMER','DOCTOR','BASIC_ADMIN','ADMIN_MANAGER','DEVELOPER')`; `password_hash` & `pin_hash` are **Argon2id**; `email` normalized lowercase |
| **`user_sessions`** | `id uuid PK`, `user_id uuid FK -> users`, `token_hash text UNIQUE NOT NULL`, `device_label text`, `masked_ip text`, `last_active_at timestamptz`, `expires_at timestamptz NOT NULL`, `revoked_at timestamptz`, `step_up_verified_at timestamptz` | Supports tracked device list & immediate remote revocation (`FR-11`); `DEVELOPER` sessions enforce 30-min idle TTL + `step_up_verified_at` |
| **`email_otps`** | `id uuid PK`, `user_id uuid FK -> users`, `email text NOT NULL`, `purpose otp_purpose_enum`, `code_hmac text NOT NULL`, `attempts int DEFAULT 0`, `expires_at timestamptz NOT NULL`, `used_at timestamptz`, `created_at` | `HMAC-SHA256` digest of 6-digit OTP; 10-min TTL, max 5 attempts, 60s resend cooldown |
| **`user_consents`** | `id uuid PK`, `user_id uuid FK -> users`, `consent_type text NOT NULL`, `policy_version text NOT NULL`, `accepted_at timestamptz NOT NULL`, `ip_hash text` | Immutable UU PDP consent ledger (`REGISTER_PRIVACY`, `UUPDP_KTP_BIOMETRIC`, `LIVE_CHAT_PRIVACY`) |
| **`user_addresses`** | `id uuid PK`, `user_id uuid FK -> users`, `label text NOT NULL`, `recipient_name text NOT NULL`, `recipient_phone text NOT NULL`, `province text`, `city text`, `district text`, `postal_code char(5)`, `street_address text NOT NULL`, `latitude numeric(9,6)`, `longitude numeric(9,6)`, `courier_notes text`, `is_primary boolean DEFAULT false`, `created_at`, `updated_at` | `CHECK (latitude BETWEEN -11.0 AND 6.2 AND longitude BETWEEN 95.0 AND 141.0)`; partial unique index `UNIQUE (user_id) WHERE is_primary = true` |
| **`linked_ewallets`** | `id uuid PK`, `user_id uuid FK -> users`, `provider ewallet_enum NOT NULL`, `masked_phone text NOT NULL`, `token_ciphertext text NOT NULL`, `key_version text NOT NULL`, `linked_at timestamptz NOT NULL` | `provider IN ('OVO','GOPAY','DANA')`; `token_ciphertext` is **AES-256-GCM** AEAD |
| **`user_identity_bindings`** | `user_id uuid PK FK -> users`, `nik_hmac text UNIQUE NOT NULL`, `nik_ciphertext text NOT NULL`, `face_payload_ciphertext text NOT NULL`, `key_version text NOT NULL`, `bound_at timestamptz NOT NULL`, `face_retention_until timestamptz NOT NULL` | Strict 1:1 account binding for *Obat Keras* KYC (`FR-35`); `nik_hmac` (`HMAC-SHA256`) enables exact re-entry match without decrypting; `face_retention_until = bound_at + 1 year` |
| **`kyc_verification_attempts`** | `id uuid PK`, `user_id uuid FK -> users`, `prescription_id uuid FK -> e_prescriptions`, `outcome kyc_outcome_enum NOT NULL`, `failure_reason text`, `attempted_at timestamptz NOT NULL` | Tracks `PASSED` / `NIK_MISMATCH` / `LIVENESS_FAILED` for rate-limiting and Admin Manager mismatch KPI (`zero raw NIK stored`) |

### 2.2 Master Data, Pharmacy Catalog, Batches & OTC Coupons

| Table | Key Columns & Types | Constraints & Security Notes |
| :--- | :--- | :--- |
| **`medicine_categories`** | `id uuid PK`, `name text UNIQUE NOT NULL`, `slug text UNIQUE NOT NULL`, `description text`, `is_active boolean DEFAULT true` | Master Data Screen 1 (`FR-67`) |
| **`drug_classifications`** | `id uuid PK`, `code drug_class_enum UNIQUE NOT NULL`, `display_name text NOT NULL`, `badge_color text NOT NULL`, `is_system_locked boolean DEFAULT true` | Master Data Screen 2: `OBAT_BEBAS`, `OBAT_BEBAS_TERBATAS`, `OBAT_KERAS` |
| **`dosage_forms`** | `id uuid PK`, `bpom_code char(2) UNIQUE NOT NULL`, `name text NOT NULL`, `is_active boolean DEFAULT true` | Master Data Screen 3 (`10` tablet, `01` capsule, `37` syrup, `29` topical) |
| **`manufacturers`** | `id uuid PK`, `company_name text NOT NULL`, `city text NOT NULL`, `country text NOT NULL`, `default_cpob_notes text`, `is_active boolean DEFAULT true` | Master Data Screen 4 (e.g., `PT Kalbe Farma Tbk`, `Bekasi`, `Indonesia`) |
| **`doctor_specializations`** | `id uuid PK`, `name text UNIQUE NOT NULL`, `slug text UNIQUE NOT NULL`, `is_active boolean DEFAULT true` | Master Data Screen 5 (5 V1 specialties) |
| **`products`** | `id uuid PK`, `slug text UNIQUE NOT NULL`, `name text NOT NULL`, `price_idr bigint NOT NULL`, `category_id uuid FK`, `classification_id uuid FK`, `dosage_form_id uuid FK`, `manufacturer_id uuid FK`, `recommended_spec_id uuid FK -> doctor_specializations`, `bpom_nie char(15) UNIQUE NOT NULL`, `bpom_issue_date date NOT NULL`, `bpom_valid_until date NOT NULL`, `cpob_cert_ref text NOT NULL`, `active_ingredients text NOT NULL`, `indications text NOT NULL`, `target_symptoms text NOT NULL`, `dosage_administration text NOT NULL`, `contraindications text NOT NULL`, `side_effects text NOT NULL`, `storage_conditions text NOT NULL`, `image_media_keys jsonb DEFAULT '[]'`, `status product_status_enum NOT NULL`, `avg_rating numeric(3,2) DEFAULT 0`, `review_count int DEFAULT 0`, `created_at`, `updated_at` | `CHECK (price_idr > 0)`; `CHECK (bpom_nie ~ '^[DG][BTK][LI][0-9]{2}[0-9]{3}[0-9]{3}[0-9]{2}[A-Z][1-9]$')`; images stored as `.webp` keys |
| **`product_batches`** | `id uuid PK`, `product_id uuid FK -> products`, `batch_lot_code text NOT NULL`, `manufacture_date date NOT NULL`, `expiry_date date NOT NULL`, `quantity int NOT NULL`, `reserved_quantity int NOT NULL DEFAULT 0`, `alert_status batch_alert_enum NOT NULL DEFAULT 'OK'`, `created_at`, `updated_at` | `CHECK (batch_lot_code ~ '^LOT-[0-9]{6}-[0-9]{4}$')`; **`CHECK (expiry_date >= manufacture_date + INTERVAL '6 months')`**; `CHECK (quantity >= 0 AND reserved_quantity >= 0 AND reserved_quantity <= quantity)`; `UNIQUE (product_id, batch_lot_code)`; index on `(product_id, expiry_date ASC)` for FEFO |
| **`wishlists`** | `user_id uuid FK`, `product_id uuid FK`, `created_at timestamptz` | Composite PK `(user_id, product_id)` |
| **`carts`** / **`cart_items`** | `carts(id, user_id UNIQUE, coupon_id, updated_at)`; `cart_items(id, cart_id FK, product_id FK, quantity int, prescription_id uuid FK NULL, is_rx_locked boolean DEFAULT false)` | `CHECK (quantity > 0)`; `prescription_id` links Path A unlocked *Obat Keras* items with locked quantity |
| **`coupons`** | `id uuid PK`, `code text UNIQUE NOT NULL`, `scope text NOT NULL DEFAULT 'OTC_ONLY'`, `discount_type discount_enum NOT NULL`, `discount_value bigint NOT NULL`, `max_discount_idr bigint`, `min_otc_spend_idr bigint DEFAULT 0`, `max_uses int NOT NULL`, `used_count int DEFAULT 0`, `per_user_limit int DEFAULT 1`, `starts_at timestamptz`, `ends_at timestamptz`, `is_active boolean DEFAULT true` | **`CHECK (scope = 'OTC_ONLY')`**; `CHECK (used_count <= max_uses)` |
| **`coupon_redemptions`** | `id uuid PK`, `coupon_id uuid FK`, `user_id uuid FK`, `order_id uuid FK -> orders`, `discount_idr bigint NOT NULL`, `redeemed_at timestamptz` | Enforces per-user limit on OTC orders only |

### 2.3 Orders, Payments & Verified Reviews

| Table | Key Columns & Types | Constraints & Security Notes |
| :--- | :--- | :--- |
| **`orders`** | `id uuid PK`, `order_ref text UNIQUE NOT NULL`, `user_id uuid FK -> users`, `prescription_id uuid FK NULL`, `fulfillment_mode fulfillment_enum NOT NULL`, `courier_code text`, `tracking_number text`, `shipping_address_snapshot jsonb`, `otc_subtotal_idr bigint NOT NULL`, `rx_subtotal_idr bigint NOT NULL DEFAULT 0`, `coupon_id uuid FK NULL`, `coupon_discount_idr bigint NOT NULL DEFAULT 0`, `shipping_fee_idr bigint NOT NULL DEFAULT 0`, `grand_total_idr bigint NOT NULL`, `status order_status_enum NOT NULL`, `payment_expires_at timestamptz`, `paid_at timestamptz`, `completed_at timestamptz`, `created_at`, `updated_at` | `order_status_enum`: `PENDING_PAYMENT`, `PAYMENT_EXPIRED`, `CANCELLED_UNPAID`, `PAID_PROCESSING`, `PACKING`, `SHIPPED`, `READY_FOR_PICKUP`, `DELIVERED`, `COLLECTED`, `COMPLETED`, `DISPUTED` *(zero refund states)* |
| **`order_items`** | `id uuid PK`, `order_id uuid FK -> orders`, `product_id uuid FK -> products`, `batch_id uuid FK -> product_batches`, `quantity int NOT NULL`, `unit_price_idr bigint NOT NULL`, `line_total_idr bigint NOT NULL`, `is_obat_keras boolean NOT NULL` | Records exact FEFO `batch_id` allocated for pharmacy traceability |
| **`payment_transactions`** | `id uuid PK`, `target_type payment_target_enum NOT NULL`, `target_id uuid NOT NULL`, `user_id uuid FK`, `method payment_method_enum NOT NULL`, `amount_idr bigint NOT NULL`, `status payment_status_enum NOT NULL`, `provider_event_id text`, `paid_at timestamptz`, `created_at` | `target_type IN ('ORDER','LIVE_CHAT','APPOINTMENT')`; `payment_status_enum IN ('INITIATED','PENDING','PAID','FAILED','EXPIRED')`; unique `(method, provider_event_id)` for webhook dedup |
| **`payment_reconciliation_alerts`** | `id uuid PK`, `payment_tx_id uuid FK`, `target_type payment_target_enum`, `target_id uuid`, `reason text NOT NULL`, `status text DEFAULT 'OPEN'`, `resolution_note text`, `resolved_by uuid FK NULL`, `resolved_at timestamptz`, `created_at` | Captures verified late callbacks after unpaid hold expiry (`FR-25`, `FR-69`) |
| **`product_reviews`** | `id uuid PK`, `order_item_id uuid UNIQUE NOT NULL FK -> order_items`, `product_id uuid FK`, `user_id uuid FK`, `rating smallint NOT NULL`, `comment text NOT NULL`, `photo_media_keys jsonb DEFAULT '[]'`, `created_at` | `UNIQUE (order_item_id)` enforces 1 review per completed order item; `CHECK (rating BETWEEN 1 AND 5)` |

### 2.4 Doctors, Live Chat, E-Prescriptions & 30-Min Appointments

| Table | Key Columns & Types | Constraints & Security Notes |
| :--- | :--- | :--- |
| **`doctor_profiles`** | `user_id uuid PK FK -> users`, `specialization_id uuid FK`, `bio text`, `general_chat_fee_idr bigint NOT NULL`, `obat_keras_chat_fee_idr bigint NOT NULL`, `appointment_fee_idr bigint NOT NULL`, `str_number text UNIQUE NOT NULL`, `sip_number text UNIQUE NOT NULL`, `sip_expiry_date date NOT NULL`, `str_pdf_media_key text NOT NULL`, `sip_pdf_media_key text NOT NULL`, `signature_webp_key text`, `availability_status doc_avail_enum DEFAULT 'OFFLINE'`, `break_blocked boolean DEFAULT true`, `last_online_alert_at timestamptz`, `created_at`, `updated_at` | `CHECK (obat_keras_chat_fee_idr <= general_chat_fee_idr)`; STR/SIP keys point to `.pdf` files outside public webroot; row locked via `FOR UPDATE` for 5-chat cap & 4h `"Doctor Online"` cooldown |
| **`doctor_schedule_blocks`** | `id uuid PK`, `doctor_id uuid FK -> doctor_profiles(user_id)`, `block_date date NOT NULL`, `slot_start_time time NULL`, `reason text`, `created_at` | `slot_start_time IS NULL` blocks the full date; non-null blocks a specific 30-min WIB slot (`FR-49`) |
| **`consultation_sessions`** | `id uuid PK`, `patient_id uuid FK -> users`, `doctor_id uuid FK -> doctor_profiles(user_id)`, `consultation_type consult_type_enum NOT NULL`, `trigger_product_id uuid FK NULL`, `fee_idr bigint NOT NULL`, `status chat_status_enum NOT NULL`, `started_at timestamptz`, `consult_end_at timestamptz`, `wrap_up_at timestamptz`, `doctor_closed_at timestamptz`, `patient_closed_at timestamptz`, `closed_at timestamptz`, `closure_reason text`, `has_e_prescription boolean DEFAULT false`, `created_at`, `updated_at` | `chat_status_enum`: `PENDING_PAYMENT`, `EXPIRED_UNPAID`, `CANCELLED_UNPAID`, `PAYMENT_FAILED`, `WAITING_DOCTOR`, `ACTIVE`, `WRAP_UP`, `DOCTOR_CLOSE_PENDING`, `PATIENT_CLOSE_PENDING`, `CLOSED_DUAL`, `CLOSED_AUTO_24H`; index on `(doctor_id, status)` for 5-chat cap |
| **`consultation_messages`** | `id uuid PK`, `session_id uuid FK -> consultation_sessions`, `sender_id uuid FK -> users`, `client_message_id uuid NOT NULL`, `body_ciphertext text`, `symptom_webp_key text`, `key_version text NOT NULL`, `created_at timestamptz NOT NULL` | `UNIQUE (session_id, client_message_id)` for idempotent reconnect; `body_ciphertext` is **AES-256-GCM** AEAD; never exposed to `BASIC_ADMIN` or `ADMIN_MANAGER` |
| **`e_prescriptions`** | `id uuid PK`, `pickup_ref_id text UNIQUE NOT NULL`, `consultation_session_id uuid FK -> consultation_sessions`, `doctor_id uuid FK`, `patient_id uuid FK`, `has_obat_keras boolean NOT NULL`, `clinical_notes text`, `canonical_snapshot jsonb NOT NULL`, `signature_ed25519 text NOT NULL`, `signing_key_id text NOT NULL`, `status rx_status_enum NOT NULL`, `issued_at timestamptz NOT NULL`, `expires_at timestamptz NOT NULL`, `kyc_verified_at timestamptz`, `redeemed_at timestamptz`, `redeemed_by uuid FK NULL`, `void_reason text` | `rx_status_enum`: `DRAFT`, `ISSUED_SIGNED`, `PENDING_KYC`, `KYC_BLOCKED`, `IN_CART_HOLD`, `PENDING_PAYMENT`, `CONSUMED_ONLINE`, `ACTIVE_PICKUP`, `REDEEMED_OFFLINE`, `EXPIRED_7D`, `VOIDED`; `expires_at = issued_at + INTERVAL '7 days'` |
| **`e_prescription_items`** | `id uuid PK`, `prescription_id uuid FK -> e_prescriptions`, `product_id uuid FK -> products`, `prescribed_qty int NOT NULL`, `dosage_instructions text NOT NULL`, `reserved_batch_id uuid FK NULL` | `CHECK (prescribed_qty > 0)` |
| **`appointments`** | `id uuid PK`, `appointment_ref text UNIQUE NOT NULL`, `patient_id uuid FK -> users`, `doctor_id uuid FK -> doctor_profiles(user_id)`, `slot_start_at timestamptz NOT NULL`, `slot_end_at timestamptz NOT NULL`, `visit_reason text NOT NULL`, `fee_idr bigint NOT NULL`, `status appt_status_enum NOT NULL`, `decline_note text`, `confirmed_at timestamptz`, `payment_expires_at timestamptz`, `paid_at timestamptz`, `created_at`, `updated_at` | `CHECK (slot_end_at = slot_start_at + INTERVAL '30 minutes')`; **Partial Unique Index:** `UNIQUE (doctor_id, slot_start_at) WHERE status IN ('PENDING_DOCTOR_CONFIRM','AWAITING_PAYMENT_24H','CONFIRMED_PAID','CHECKED_IN')` |

### 2.5 Support Tickets, Notifications, SEO Articles, Ops & 7+1 Immutable Audit Tables

| Table | Key Columns & Types | Constraints & Security Notes |
| :--- | :--- | :--- |
| **`support_tickets`** / **`support_ticket_messages`** | `support_tickets(id, ticket_ref UNIQUE, user_id FK, category ticket_cat_enum, priority ticket_prio_enum, status ticket_status_enum, linked_ref_id text, subject text, sla_due_at timestamptz, created_at, updated_at)`; `support_ticket_messages(id, ticket_id FK, sender_id FK, body text, attachment_webp_keys jsonb, is_internal boolean, created_at)` | `PRIVACY_DATA_RIGHTS_UUPDP` sets `sla_due_at = created_at + INTERVAL '72 hours'` (`3 × 24h`) |
| **`notifications`** / **`doctor_online_follows`** | `notifications(id, user_id FK, category text, title text, body text, target_url text, read_at timestamptz, created_at)`; `doctor_online_follows(user_id FK, doctor_id FK, created_at)` | Composite PK `(user_id, doctor_id)` on follows |
| **`seo_articles`** | `id uuid PK`, `slug text UNIQUE NOT NULL`, `title text NOT NULL`, `category text NOT NULL`, `meta_title text`, `meta_description text`, `body_sanitized_html text NOT NULL`, `cover_webp_key text`, `status article_status_enum NOT NULL DEFAULT 'DRAFT'`, `author_id uuid FK`, `reviewer_id uuid FK NULL`, `reviewer_note text`, `published_at timestamptz`, `created_at`, `updated_at` | `article_status_enum IN ('DRAFT','PENDING_REVIEW','PUBLISHED','UNPUBLISHED','ARCHIVED')` |
| **`pii_requests`** | `id uuid PK`, `actor_id uuid FK -> users`, `target_user_id uuid FK -> users`, `reason_code text NOT NULL`, `justification_note text NOT NULL`, `ip_hash text NOT NULL`, `started_at timestamptz NOT NULL`, `expires_at timestamptz NOT NULL`, `closed_at timestamptz` | `5A` 15-min single-record unmasking log (`expires_at = started_at + INTERVAL '15 minutes'`) |
| **`uupdp_breach_incidents`** | `id uuid PK`, `actor_id uuid FK`, `exposed_data_scope text NOT NULL`, `incident_time_and_cause text NOT NULL`, `remediation_steps text NOT NULL`, `detected_at timestamptz NOT NULL`, `notice_sla_due_at timestamptz NOT NULL`, `status text DEFAULT 'OPEN'` | UU PDP Pasal 46 `3 × 24h` breach readiness record (`FR-82`) |
| **`idempotency_keys`** / **`email_outbox`** | `idempotency_keys(actor_id, http_method, route_template, idempotency_key, body_sha256, response_status, response_body jsonb, expires_at)`; `email_outbox(id, to_email, template, payload jsonb, attempts int DEFAULT 0, next_retry_at timestamptz, status text, last_error text)` | `idempotency_keys` 24h TTL; `email_outbox` max 3 retries (`10s`, `60s`, `300s`) |
| **7 Admin Manager Audit Tables** | `orders_audit`, `couriers_audit`, `products_audit`, `support_tickets_audit`, `coupons_audit`, `seo_articles_audit`, `live_chat_audit` — each with `(id uuid PK, actor_id uuid, actor_role text, entity_id uuid NOT NULL, action text NOT NULL, before_state jsonb, after_state jsonb, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now())` | **`INSERT`-only DB privileges** (`REVOKE UPDATE, DELETE, TRUNCATE FROM clinic_app`); committed inside the same ACID transaction as the business mutation |
| **`developer_access_logs`** | `id uuid PK`, `developer_user_id uuid NOT NULL FK -> users`, `target_type text NOT NULL`, `target_id uuid NOT NULL`, `reason_code text NOT NULL`, `reason_note text NOT NULL`, `ip_hash text NOT NULL`, `accessed_at timestamptz NOT NULL DEFAULT now()` | **`INSERT`-only DB privileges** (even `DEVELOPER` cannot edit or delete); logs every decrypted chat or raw KTP read (`FR-74`, `FR-82`) |

---

## 3. Critical Transactional Row-Locking (`SELECT ... FOR UPDATE`) Specs

| Operation | Lock Acquisition Order | Invariant Enforced |
| :--- | :--- | :--- |
| **Live Chat Payment (`FR-30`)** | `SELECT ... FROM doctor_profiles WHERE user_id = $1 FOR UPDATE` | Recount `consultation_sessions` where `status IN ('WAITING_DOCTOR','ACTIVE','WRAP_UP')`; commit only if `< 5`, else `409 Doctor Busy` |
| **30-Min Appointment Request (`FR-40`)** | `SELECT ... FROM doctor_profiles WHERE user_id = $1 FOR UPDATE` + check `doctor_schedule_blocks` + insert `appointments` | Partial unique index prevents double-booking; rejects `< 2d` WIB advance or blocked break/manual slot |
| **FEFO Batch Deduction / Reservation (`FR-23`, `FR-37`)** | `SELECT ... FROM product_batches WHERE product_id = $1 AND expiry_date > $today_wib AND (quantity - reserved_quantity) > 0 ORDER BY expiry_date ASC, id ASC FOR UPDATE` | Deterministic lock order prevents deadlocks; deducts/reserves earliest-expiring valid batches first; `409 Out of Stock` if insufficient |
| **E-Prescription Single-Use Consumption (`FR-20`, `FR-60`)** | `SELECT ... FROM e_prescriptions WHERE id = $1 FOR UPDATE` | Enforces mutually exclusive Path A (`CONSUMED_ONLINE`) vs. Path B (`REDEEMED_OFFLINE`); blocks double redemption (`409`) |
| **First-Time KTP Identity Binding (`FR-35`)** | `SELECT ... FROM users WHERE id = $1 FOR UPDATE` | Prevents parallel first-time *Obat Keras* requests from binding conflicting NIKs; `UNIQUE (user_id)` on `user_identity_bindings` |
| **OTC Coupon Quota (`FR-21`, `FR-23`)** | `SELECT ... FROM coupons WHERE id = $1 FOR UPDATE` | Enforces `scope = 'OTC_ONLY'`, `used_count < max_uses`, and per-user redemption limit |
| **4-Hour `"Doctor Online"` Cooldown (`FR-45`)** | `SELECT ... FROM doctor_profiles WHERE user_id = $1 FOR UPDATE` | Suppresses duplicate fan-out if `now() - last_online_alert_at < INTERVAL '4 hours'` |

---

## 4. UU PDP Data Retention & Automated Purge Policy

| Data Class | Retention Window | Automated Sweep Action |
| :--- | :--- | :--- |
| **Orders, Payments, E-Prescriptions, Live Chat Transcripts & 7+1 Audit Logs** | **5 years** | Retained encrypted at rest; eligible for archival/anonymization after 5 years |
| **Face Confirmation Verification Artifacts (`face_payload_ciphertext`)** | **1 year** (`face_retention_until`) | Periodic sweep scrubs face payload ciphertext after 1 year while retaining account-bound `nik_hmac` for active accounts |
| **Tracked Login Device Sessions (`user_sessions`)** | **90 days** | Expired/revoked session rows purged after 90 days |
| **Idempotency Keys & Expired Email OTPs** | **24 hours** | Purged automatically on periodic sweep |

---

## 5. Seed Data Plan (`backend/src/db/seed.ts`)

Deterministic idempotent seeder for local Docker, CI integration tests, and demo-safe QA (zero `"sandbox"` strings):
- **Master Data:** 5 V1 Doctor Specializations (*Dokter Umum*, *Penyakit Dalam*, *Anak*, *Kulit & Kelamin*, *THT*), 3 *Golongan Obat* classifications, 4 Dosage Forms (`10`, `01`, `37`, `29`), 4 Indonesian Manufacturers (e.g., `PT Kalbe Farma Tbk — Bekasi, Indonesia`, `PT Kimia Farma Tbk — Jakarta, Indonesia`), 6 Medicine/Disease Categories.
- **Products & Batches:** 12+ BPOM-verified medicines across *Obat Bebas*, *Obat Bebas Terbatas*, and *Obat Keras* (e.g., `Paracetamol 500mg` `DBL2514000110A1`, `Cough Relief Syrup` `DTL2514001437A1`, `Amoxicillin 500mg` `DKL2414002801A1`) with valid unexpired batches plus 1 batch intentionally within `<= 90 days` of expiry to exercise the Admin 90-day expiry alert KPI.
- **Staff & Users:** 1 `DEVELOPER`, 1 `ADMIN_MANAGER`, 1 `BASIC_ADMIN`, 5 Specialist Doctors (1 per V1 specialty, each with valid 16-digit STR, 5-year Clinic Fourteens SIP, and sample `.pdf` credential files), and 2 seeded Customer accounts.
- **Content & Promos:** 4 published SEO Health Articles + 1 `DRAFT` article (testing `2B` approval), 1 active `OTC_ONLY` coupon, and complete Usage Guide / FAQ entries.