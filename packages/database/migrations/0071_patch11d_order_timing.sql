-- Additive: old offers and accepted obligations retain their original terms.
ALTER TABLE com_catalog_items ADD COLUMN IF NOT EXISTS b2b_ready_from timestamptz;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS ready_from_at timestamptz;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS timing_version integer NOT NULL DEFAULT 0;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS offer_expires_at timestamptz;
