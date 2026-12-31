-- Iteration 3 (v1.0.0-rc.2 Wave rc2-6) — Additive profile change OTP migration
-- Expand-and-contract only: zero dropped columns or destructive changes.

-- 1. Ensure PHONE_CHANGE exists on otp_purpose_enum (safe idempotent)
ALTER TYPE otp_purpose_enum ADD VALUE IF NOT EXISTS 'PHONE_CHANGE';

-- 2. Nullable target_value stores pending newEmail or normalized newPhone bound to the OTP challenge
ALTER TABLE email_otps
  ADD COLUMN IF NOT EXISTS target_value text;

-- 3. Speed up active challenge lookups per user + purpose
CREATE INDEX IF NOT EXISTS idx_email_otps_user_purpose_active
  ON email_otps(user_id, purpose, created_at DESC)
  WHERE used_at IS NULL;
