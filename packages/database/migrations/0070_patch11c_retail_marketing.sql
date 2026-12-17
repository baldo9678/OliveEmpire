-- Alpha 11C: append-only investments; no changes to historical balances or CRM.
CREATE TABLE IF NOT EXISTS com_retail_marketing_investments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 world_id uuid NOT NULL REFERENCES worlds(id),
 company_id uuid NOT NULL REFERENCES companies(id),
 kind text NOT NULL CHECK (kind IN ('awareness','visual_identity','design_packaging','rebrand')),
 spend_eur numeric(14,2) NOT NULL CHECK (spend_eur > 0),
 points_after numeric(12,6) NOT NULL CHECK (points_after BETWEEN 0 AND 100),
 season_no integer NOT NULL CHECK (season_no >= 1),
 at timestamptz NOT NULL,
 idempotency_key text NOT NULL,
 UNIQUE(company_id,idempotency_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS com_retail_marketing_brand_once ON com_retail_marketing_investments(company_id,kind) WHERE kind <> 'awareness';
CREATE INDEX IF NOT EXISTS com_retail_marketing_company ON com_retail_marketing_investments(company_id,season_no,at);
