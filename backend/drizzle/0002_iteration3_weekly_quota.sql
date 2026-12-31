-- Iteration 3 (v1.0.0-rc.2 Wave rc2-3) — Additive weekly quota migration for Obat Bebas Terbatas
-- Expand-and-contract only: zero dropped columns or destructive changes.

-- 1. Nullable per-account rolling 7-day unit cap on products
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS weekly_max_qty_per_account integer;

DO $$ BEGIN
  ALTER TABLE products
    ADD CONSTRAINT chk_products_weekly_quota_positive
    CHECK (weekly_max_qty_per_account IS NULL OR weekly_max_qty_per_account >= 1);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Backfill existing OBAT_BEBAS_TERBATAS products with default quota 2 (leave OBAT_BEBAS & OBAT_KERAS NULL)
UPDATE products p
SET weekly_max_qty_per_account = 2
FROM drug_classifications dc
WHERE dc.id = p.classification_id
  AND dc.code = 'OBAT_BEBAS_TERBATAS'
  AND p.weekly_max_qty_per_account IS NULL;

-- 3. Composite indexes to keep rolling 7-day per-account per-product SUM queries fast
CREATE INDEX IF NOT EXISTS idx_orders_user_created_status
  ON orders(user_id, created_at, status);

CREATE INDEX IF NOT EXISTS idx_order_items_order_product
  ON order_items(order_id, product_id);
