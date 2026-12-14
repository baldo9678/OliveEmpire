-- M12-B07-B — Deliberazioni B07-A approvate. Additiva e compatibile (PostgreSQL 16): nessuna riga cancellata.
-- 1) N3: il tetto distrettuale registra il consumo dei soli acquisti effettivi. Le righe esistenti (che includevano riserve non
--    usate) sono ricalcolate dal codice alla prima lettura dagli acquisti registrati (consumption_basis NULL → 'purchases').
ALTER TABLE alpha_npc_district_caps ADD COLUMN IF NOT EXISTS consumption_basis text;
COMMENT ON COLUMN alpha_npc_district_caps.allocated_kg IS 'Consumo del tetto: kg di olive equivalenti dei soli acquisti effettivi (N3, M12-B07-B)';
ALTER TABLE alpha_npc_offer_pools DROP CONSTRAINT IF EXISTS alpha_npc_offer_pools_product_check;
ALTER TABLE alpha_npc_offer_pools ADD CONSTRAINT alpha_npc_offer_pools_product_check CHECK (product IN ('fresh_oil','fresh_table','bulk_oil','table_semi'));
COMMENT ON TABLE alpha_npc_offer_pools IS 'Dal M12-B07-B: riga di stato informativa (limite individuale e residuo all''ultimo acquisto), non una riserva';

-- 2) N1, N1-bis, N10: scadenze, penali, esiti e soddisfazione per ordine; retention e reputazione per annata.
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS ship_deadline_at timestamptz;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS fail_at timestamptz;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS late_h numeric(12,3);
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS penalty_rate numeric(8,4);
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS penalty_eur numeric(18,2);
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome IS NULL OR outcome IN ('delivered','failed_seller','cancelled_no_fault'));
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS satisfaction numeric(8,4) CHECK (satisfaction IS NULL OR satisfaction BETWEEN 0 AND 100);
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS sat_factors jsonb;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS quality_delivered numeric(8,4);
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS eval_season integer;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS reputation_eligible boolean;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS contract_delivery_id uuid;
CREATE INDEX IF NOT EXISTS com_b2b_orders_eval ON com_b2b_orders(world_id, eval_season) WHERE satisfaction IS NOT NULL;

CREATE TABLE IF NOT EXISTS com_retention_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id), company_id uuid NOT NULL REFERENCES companies(id),
  customer_id uuid NOT NULL REFERENCES com_customers(id), season_no integer NOT NULL, orders integer NOT NULL CHECK (orders > 0),
  satisfaction_avg numeric(8,4) NOT NULL, probability numeric(8,4) NOT NULL, draw numeric(20,16) NOT NULL, kept boolean NOT NULL, at timestamptz NOT NULL,
  UNIQUE (company_id, customer_id, season_no));
CREATE TABLE IF NOT EXISTS com_reputation_seasons (
  world_id uuid NOT NULL REFERENCES worlds(id), company_id uuid NOT NULL REFERENCES companies(id), season_no integer NOT NULL, orders integer NOT NULL,
  indicators jsonb NOT NULL, reputation numeric(8,4) NOT NULL CHECK (reputation BETWEEN 0 AND 100), at timestamptz NOT NULL,
  PRIMARY KEY (company_id, season_no));

-- conto delle penali commerciali per le aziende esistenti (le nuove lo ricevono dal piano dei conti)
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT a.world_id, a.company_id, '5460', 'expense', 'Penali commerciali (ritardi e fallimenti)' FROM accounts a WHERE a.code = '5450'
  AND NOT EXISTS (SELECT 1 FROM accounts b WHERE b.company_id = a.company_id AND b.code = '5460');

-- 3) N8: e-commerce del centro vendita (condiviso fisico/e-commerce, Master §10), quota fissa del fabbisogno acquisito.
ALTER TABLE com_retail_centers ADD COLUMN IF NOT EXISTS ecommerce_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE com_retail_prices ADD COLUMN IF NOT EXISTS ecom_price_eur numeric(14,4) CHECK (ecom_price_eur IS NULL OR ecom_price_eur > 0);
ALTER TABLE com_retail_prices ADD COLUMN IF NOT EXISTS ecom_active boolean NOT NULL DEFAULT false;
ALTER TABLE com_retail_prices ADD COLUMN IF NOT EXISTS ecom_carry numeric(10,6) NOT NULL DEFAULT 0 CHECK (ecom_carry >= 0 AND ecom_carry < 1);
ALTER TABLE com_retail_sales ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'diretta' CHECK (channel IN ('diretta','ecommerce'));
ALTER TABLE com_retail_sales DROP CONSTRAINT IF EXISTS com_retail_sales_center_id_tick_at_reference_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS com_retail_sales_tick_channel ON com_retail_sales(center_id, tick_at, reference_key, channel);
CREATE TABLE IF NOT EXISTS com_ecom_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id), company_id uuid NOT NULL REFERENCES companies(id),
  center_id uuid NOT NULL REFERENCES com_retail_centers(id), tick_at timestamptz NOT NULL, seq integer NOT NULL CHECK (seq >= 1),
  reference_key text NOT NULL, units integer NOT NULL CHECK (units > 0), unit_price_eur numeric(14,4) NOT NULL CHECK (unit_price_eur > 0),
  revenue_eur numeric(18,2) NOT NULL, prep_eur numeric(18,2) NOT NULL, commission_eur numeric(18,2) NOT NULL,
  status text NOT NULL CHECK (status IN ('dispatched','delivered')), dispatched_at timestamptz NOT NULL, arrive_at timestamptz NOT NULL, delivered_at timestamptz,
  UNIQUE (center_id, tick_at, reference_key, seq));
CREATE INDEX IF NOT EXISTS com_ecom_orders_company ON com_ecom_orders(company_id, status);

-- 4) N9: gare, offerte, contratti e consegne GDO/PL locali (sperimentale, sandbox).
CREATE TABLE IF NOT EXISTS com_gdo_lead_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id), company_id uuid NOT NULL REFERENCES companies(id),
  district_id text NOT NULL, customer_type text NOT NULL CHECK (customer_type IN ('GDO','Private label')), category text NOT NULL CHECK (category IN ('oil','table')),
  contacts integer NOT NULL CHECK (contacts > 0), spend_eur numeric(14,2) NOT NULL, tenders integer NOT NULL DEFAULT 0, idempotency_key text NOT NULL, at timestamptz NOT NULL,
  UNIQUE (company_id, idempotency_key));
CREATE TABLE IF NOT EXISTS com_gdo_tenders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id), district_id text NOT NULL, customer_id uuid NOT NULL REFERENCES com_customers(id),
  channel text NOT NULL CHECK (channel IN ('GDO','private_label')), category text NOT NULL CHECK (category IN ('oil','table')), annual_need numeric(18,3) NOT NULL,
  tier text NOT NULL, min_reputation numeric(8,2) NOT NULL, duration_annate integer NOT NULL CHECK (duration_annate >= 1),
  opens_at timestamptz NOT NULL, closes_at timestamptz NOT NULL, closed_at timestamptz, season_no integer NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','awarded','void')), awarded_bid_id uuid,
  origin text NOT NULL CHECK (origin IN ('campaign','test_fixture')), opened_by uuid);
CREATE UNIQUE INDEX IF NOT EXISTS com_gdo_tenders_open ON com_gdo_tenders(customer_id) WHERE status = 'open';
CREATE TABLE IF NOT EXISTS com_gdo_bids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tender_id uuid NOT NULL REFERENCES com_gdo_tenders(id), company_id uuid NOT NULL REFERENCES companies(id),
  reference_key text NOT NULL, unit_price_eur numeric(14,4) NOT NULL CHECK (unit_price_eur > 0), units_per_delivery integer NOT NULL CHECK (units_per_delivery > 0),
  pallets_per_delivery numeric(10,3) NOT NULL, eligible boolean, reasons jsonb, score numeric(10,4), components jsonb, at timestamptz NOT NULL,
  UNIQUE (tender_id, company_id));
CREATE TABLE IF NOT EXISTS com_gdo_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id), company_id uuid NOT NULL REFERENCES companies(id),
  customer_id uuid NOT NULL REFERENCES com_customers(id), tender_id uuid NOT NULL REFERENCES com_gdo_tenders(id), channel text NOT NULL, reference_key text NOT NULL,
  unit_price_eur numeric(14,4) NOT NULL, deliveries_per_annata integer NOT NULL, interval_h numeric(8,2) NOT NULL, units_per_delivery integer NOT NULL CHECK (units_per_delivery > 0),
  pallets_per_delivery numeric(10,3) NOT NULL, duration_annate integer NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','terminated','expired','renewed')), failures integer NOT NULL DEFAULT 0,
  terminated_reason text, closed_at timestamptz, renewal_of uuid, renewal_probability numeric(8,4), renewal_draw numeric(20,16));
CREATE UNIQUE INDEX IF NOT EXISTS com_gdo_contracts_active ON com_gdo_contracts(customer_id) WHERE status = 'active';
CREATE TABLE IF NOT EXISTS com_gdo_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contract_id uuid NOT NULL REFERENCES com_gdo_contracts(id), seq integer NOT NULL,
  opens_at timestamptz NOT NULL, deadline_at timestamptz NOT NULL, fail_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled','open','delivered','failed','cancelled')), order_id uuid REFERENCES com_b2b_orders(id),
  UNIQUE (contract_id, seq));
