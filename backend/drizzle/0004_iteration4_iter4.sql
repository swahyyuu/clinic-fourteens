-- Iteration 4 (v1.0.0-rc.3 Wave rc3-1) — Additive schema migration
-- Expand-and-contract only: zero dropped columns or destructive defaults.

-- 1. Track placing user role on orders (supports Doctor storefront purchases badge/filter on ops.*)
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS placed_by_role user_role_enum NOT NULL DEFAULT 'CUSTOMER';

UPDATE orders o
SET placed_by_role = u.role
FROM users u
WHERE u.id = o.user_id
  AND o.placed_by_role IS DISTINCT FROM u.role;

CREATE INDEX IF NOT EXISTS idx_orders_placed_by_role_created
  ON orders(placed_by_role, created_at DESC);

-- 2. Staged doctor STR/SIP credential re-upload submissions (PENDING_VERIFICATION until admin review)
DO $$ BEGIN
  CREATE TYPE doctor_credential_type_enum AS ENUM ('STR', 'SIP');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE credential_submission_status_enum AS ENUM ('PENDING_VERIFICATION', 'APPROVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS doctor_credential_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  credential_type doctor_credential_type_enum NOT NULL,
  object_key text NOT NULL,
  license_number text,
  status credential_submission_status_enum NOT NULL DEFAULT 'PENDING_VERIFICATION',
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  review_note text
);

CREATE INDEX IF NOT EXISTS idx_doctor_credential_submissions_doctor_status
  ON doctor_credential_submissions(doctor_id, status);

CREATE INDEX IF NOT EXISTS idx_doctor_credential_submissions_status_submitted
  ON doctor_credential_submissions(status, submitted_at DESC);

-- 3. Immutable drag-and-drop signature placement columns on e_prescriptions
ALTER TABLE e_prescriptions
  ADD COLUMN IF NOT EXISTS signed_pdf_object_key text,
  ADD COLUMN IF NOT EXISTS signature_placement_json jsonb,
  ADD COLUMN IF NOT EXISTS signed_locked_at timestamptz;

-- 4. Standalone signed clinical PDF documents (immutable once signed_locked_at is set)
CREATE TABLE IF NOT EXISTS signed_clinical_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  session_id uuid REFERENCES consultation_sessions(id) ON DELETE SET NULL,
  source_pdf_key text,
  signed_pdf_key text NOT NULL,
  signature_placement_json jsonb NOT NULL,
  title text NOT NULL,
  signed_locked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_signed_clinical_documents_doctor_created
  ON signed_clinical_documents(doctor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_signed_clinical_documents_patient_created
  ON signed_clinical_documents(patient_id, created_at DESC);

-- 5. Bug #22 database-level invariant: prevent any doctor from exceeding 5 active live chats
-- Serializes against doctor_profiles FOR UPDATE to match API lock ordering.
CREATE OR REPLACE FUNCTION enforce_doctor_active_chat_cap()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_active_count int;
BEGIN
  IF NEW.status IN ('WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP') THEN
    IF TG_OP = 'UPDATE'
       AND OLD.doctor_id = NEW.doctor_id
       AND OLD.status IN ('WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP') THEN
      RETURN NEW;
    END IF;

    PERFORM 1 FROM doctor_profiles WHERE user_id = NEW.doctor_id FOR UPDATE;

    SELECT COUNT(*)::int
      INTO v_active_count
      FROM consultation_sessions
     WHERE doctor_id = NEW.doctor_id
       AND status IN ('WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP')
       AND (TG_OP = 'INSERT' OR id <> NEW.id);

    IF v_active_count >= 5 THEN
      RAISE EXCEPTION 'Doctor active live chat cap (5/5) reached'
        USING ERRCODE = 'P0001', CONSTRAINT = 'chk_doctor_active_chat_cap_5';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_doctor_active_chat_cap ON consultation_sessions;
CREATE TRIGGER trg_enforce_doctor_active_chat_cap
  BEFORE INSERT OR UPDATE OF status, doctor_id ON consultation_sessions
  FOR EACH ROW
  EXECUTE FUNCTION enforce_doctor_active_chat_cap();
