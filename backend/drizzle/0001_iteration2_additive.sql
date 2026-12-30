-- Iteration 2 (v1.0.0-rc.1 Wave rc1-2) — Additive expand-and-contract migration
-- Zero destructive drops of Iteration 1 tables, columns, or data.

-- ---------------------------------------------------------------------------
-- 1. Enums (additive)
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE consultation_discount_type_enum AS ENUM (
    'APPOINTMENT',
    'OBAT_KERAS_CONSULTATION',
    'LIVE_CONSULTATION'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE review_topic_enum AS ENUM (
    'EFFECTIVENESS',
    'PACKAGING',
    'DELIVERY_SPEED',
    'SIDE_EFFECTS',
    'VALUE'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE review_media_status_enum AS ENUM (
    'PENDING',
    'APPROVED',
    'HIDDEN',
    'REJECTED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- 2. Doctor work experience & online privacy toggle
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doctor_experiences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctor_profiles(user_id) ON DELETE CASCADE,
  institution text NOT NULL,
  role_title text NOT NULL,
  start_year smallint NOT NULL CHECK (start_year BETWEEN 1950 AND 2100),
  end_year smallint CHECK (end_year IS NULL OR (end_year >= start_year AND end_year BETWEEN 1950 AND 2100)),
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_doctor_experiences_doctor_id
  ON doctor_experiences(doctor_id, sort_order ASC, start_year DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_doctor_experiences_entry
  ON doctor_experiences(doctor_id, institution, role_title, start_year);

ALTER TABLE doctor_profiles
  ADD COLUMN IF NOT EXISTS show_online_indicator boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------------
-- 3. Non-disableable live consultation read receipts
-- ---------------------------------------------------------------------------
ALTER TABLE consultation_messages
  ADD COLUMN IF NOT EXISTS read_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_consultation_messages_unread
  ON consultation_messages(session_id, sender_id, read_at)
  WHERE read_at IS NULL;

-- ---------------------------------------------------------------------------
-- 4. Hidden product-to-specialist mapping join table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_specialties (
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  specialty_id uuid NOT NULL REFERENCES doctor_specializations(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, specialty_id)
);
CREATE INDEX IF NOT EXISTS idx_product_specialties_specialty_id
  ON product_specialties(specialty_id);

-- Backfill existing single recommended_spec_id mapping without dropping it
INSERT INTO product_specialties (product_id, specialty_id)
SELECT id, recommended_spec_id
FROM products
WHERE recommended_spec_id IS NOT NULL
ON CONFLICT (product_id, specialty_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. Article-to-drug-category / disease relation
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS article_drug_categories (
  article_id uuid NOT NULL REFERENCES seo_articles(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES medicine_categories(id) ON DELETE CASCADE,
  article_tag text NOT NULL DEFAULT 'DISEASE_TOPIC'
    CHECK (char_length(article_tag) BETWEEN 1 AND 64),
  PRIMARY KEY (article_id, category_id)
);
CREATE INDEX IF NOT EXISTS idx_article_drug_categories_category_tag
  ON article_drug_categories(category_id, article_tag);

-- ---------------------------------------------------------------------------
-- 6. Non-stackable consultation discounts & Paid Finality snapshots
--    Rule: per-doctor override wins over specialty default (single discount).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS specialty_consultation_discounts (
  specialty_id uuid NOT NULL REFERENCES doctor_specializations(id) ON DELETE CASCADE,
  consultation_type consultation_discount_type_enum NOT NULL,
  discount_percent int NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 90),
  is_active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (specialty_id, consultation_type)
);

CREATE TABLE IF NOT EXISTS doctor_consultation_discounts (
  doctor_id uuid NOT NULL REFERENCES doctor_profiles(user_id) ON DELETE CASCADE,
  consultation_type consultation_discount_type_enum NOT NULL,
  discount_percent int NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 90),
  is_active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doctor_id, consultation_type)
);

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS original_fee_idr bigint,
  ADD COLUMN IF NOT EXISTS discount_percent int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_fee_idr bigint,
  ADD COLUMN IF NOT EXISTS discount_source text NOT NULL DEFAULT 'NONE';

DO $$ BEGIN
  ALTER TABLE appointments
    ADD CONSTRAINT chk_appointments_discount_percent CHECK (discount_percent BETWEEN 0 AND 90);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE appointments
    ADD CONSTRAINT chk_appointments_discount_source CHECK (discount_source IN ('NONE','SPECIALTY_DEFAULT','DOCTOR_OVERRIDE'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE appointments
    ADD CONSTRAINT chk_appointments_snapshot_non_neg CHECK (
      (original_fee_idr IS NULL OR original_fee_idr >= 0)
      AND (final_fee_idr IS NULL OR final_fee_idr >= 0)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

UPDATE appointments
SET original_fee_idr = fee_idr, final_fee_idr = fee_idr
WHERE original_fee_idr IS NULL OR final_fee_idr IS NULL;

ALTER TABLE consultation_sessions
  ADD COLUMN IF NOT EXISTS original_fee_idr bigint,
  ADD COLUMN IF NOT EXISTS discount_percent int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_fee_idr bigint,
  ADD COLUMN IF NOT EXISTS discount_source text NOT NULL DEFAULT 'NONE';

DO $$ BEGIN
  ALTER TABLE consultation_sessions
    ADD CONSTRAINT chk_consultation_sessions_discount_percent CHECK (discount_percent BETWEEN 0 AND 90);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE consultation_sessions
    ADD CONSTRAINT chk_consultation_sessions_discount_source CHECK (discount_source IN ('NONE','SPECIALTY_DEFAULT','DOCTOR_OVERRIDE'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE consultation_sessions
    ADD CONSTRAINT chk_consultation_sessions_snapshot_non_neg CHECK (
      (original_fee_idr IS NULL OR original_fee_idr >= 0)
      AND (final_fee_idr IS NULL OR final_fee_idr >= 0)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

UPDATE consultation_sessions
SET original_fee_idr = fee_idr, final_fee_idr = fee_idr
WHERE original_fee_idr IS NULL OR final_fee_idr IS NULL;

-- ---------------------------------------------------------------------------
-- 7. Enhanced product reviews (topic, photo/video metadata, helpful votes)
-- ---------------------------------------------------------------------------
ALTER TABLE product_reviews
  ADD COLUMN IF NOT EXISTS topic review_topic_enum,
  ADD COLUMN IF NOT EXISTS media_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS media_moderation_status review_media_status_enum NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS helpful_count int NOT NULL DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE product_reviews
    ADD CONSTRAINT chk_product_reviews_helpful_non_neg CHECK (helpful_count >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS review_helpful_votes (
  review_id uuid NOT NULL REFERENCES product_reviews(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (review_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_review_helpful_votes_user_id
  ON review_helpful_votes(user_id);

-- ---------------------------------------------------------------------------
-- 8. Progressive login lockout state & single-use 2-step PIN challenges
-- ---------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS failed_login_attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lockout_level int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz,
  ADD COLUMN IF NOT EXISTS last_failed_login_at timestamptz;

DO $$ BEGIN
  ALTER TABLE users
    ADD CONSTRAINT chk_users_failed_login_non_neg CHECK (failed_login_attempts >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE users
    ADD CONSTRAINT chk_users_lockout_level_non_neg CHECK (lockout_level >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS pin_login_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nonce_hmac text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pin_login_challenges_user_created
  ON pin_login_challenges(user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 9. Generic INSERT-only security & auth audit log table (audit_logs)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  actor_role text,
  entity_id uuid,
  action text NOT NULL,
  status audit_status_enum NOT NULL DEFAULT 'SUCCESS',
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
  ON audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
  ON audit_logs(actor_id, created_at DESC);
