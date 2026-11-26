-- Integrazione aggiornamenti v2.1/v2.9 e catalogo prezzi v3.0.

-- Taglie delle macchine (S/M/L/XL). Le macchine già installate sono M.
ALTER TABLE company_assets ADD COLUMN size text NOT NULL DEFAULT 'M' CHECK (size IN ('S','M','L','XL'));

-- Commesse: famiglia, contenuto (kg o l), sconto, reputazione minima, certificazione BIO o DOP.
ALTER TABLE npc_purchase_orders ADD COLUMN family text;
ALTER TABLE npc_purchase_orders ADD COLUMN content_qty numeric(20,6);
ALTER TABLE npc_purchase_orders ADD COLUMN volume_discount numeric(8,6) NOT NULL DEFAULT 0;
ALTER TABLE npc_purchase_orders ADD COLUMN min_reputation integer NOT NULL DEFAULT 0;
ALTER TABLE npc_purchase_orders DROP CONSTRAINT IF EXISTS npc_purchase_orders_certification_check;
ALTER TABLE npc_purchase_orders ADD CONSTRAINT npc_purchase_orders_certification_check CHECK (certification IS NULL OR certification IN ('bio','dop'));

-- Budget di domanda per famiglia e segmento: la chiave product_code contiene «famiglia:segmento»
-- e il budget è espresso in kg o litri di contenuto.
COMMENT ON COLUMN npc_demand_budgets.product_code IS 'chiave famiglia:segmento (dal catalogo 2.0.0)';

-- Certificazione DOP accanto al BIO.
ALTER TABLE certifications DROP CONSTRAINT IF EXISTS certifications_scheme_check;
ALTER TABLE certifications ADD CONSTRAINT certifications_scheme_check CHECK (scheme IN ('bio','dop'));

-- Amministrazione progressiva (v2.1 §6): fatturato cumulato e costo maturato per annata.
CREATE TABLE company_season_revenue (
  company_id   uuid NOT NULL REFERENCES companies(id),
  season_no    integer NOT NULL,
  revenue      numeric(20,2) NOT NULL DEFAULT 0,
  admin_cost   numeric(20,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, season_no)
);

-- Ricette multi-input (patè e condite con olio): ruolo dell'input nell'operazione.
ALTER TABLE operation_inputs ADD COLUMN role text NOT NULL DEFAULT 'main' CHECK (role IN ('main','ingredient'));
