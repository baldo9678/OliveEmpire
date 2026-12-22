-- Custodia dei conferimenti NPC, separata dall’inventario aziendale fino all’acquisto.
CREATE UNIQUE INDEX IF NOT EXISTS ind_sites_id_company_world_uq ON ind_sites(id,company_id,world_id);
CREATE TABLE IF NOT EXISTS npc_fresh_consignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL,
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  district_id text NOT NULL,
  season_no integer NOT NULL CHECK (season_no > 0),
  offer_key text NOT NULL CHECK (length(offer_key) BETWEEN 1 AND 160),
  cultivar text NOT NULL,
  maturity text NOT NULL CHECK (maturity IN ('green','turning','black')),
  tech text,
  source_info jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_grams bigint NOT NULL CHECK (input_grams > 0 AND input_grams <= 9007199254740991),
  status text NOT NULL CHECK (status IN ('offered','processing','sorted','closed','expired')),
  created_at timestamptz NOT NULL,
  decision_deadline_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  processing_job_id uuid REFERENCES ind_jobs(id),
  purchase_key text,
  purchase_result jsonb,
  closed_at timestamptz,
  UNIQUE (company_id,district_id,season_no,offer_key),
  UNIQUE (id,company_id,world_id),
  FOREIGN KEY (company_id,world_id) REFERENCES companies(id,world_id),
  FOREIGN KEY (site_id,company_id,world_id) REFERENCES ind_sites(id,company_id,world_id),
  CHECK (decision_deadline_at > created_at),
  CHECK ((status IN ('closed','expired')) = (closed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS npc_fresh_consignments_site ON npc_fresh_consignments(company_id,site_id,season_no,status);
CREATE TABLE IF NOT EXISTS npc_fresh_consignment_fractions (
  consignment_id uuid NOT NULL REFERENCES npc_fresh_consignments(id),
  category text NOT NULL CHECK (category IN ('table_large','table_medium','table_small','oil','reject')),
  sorted_grams bigint NOT NULL CHECK (sorted_grams >= 0 AND sorted_grams <= 9007199254740991),
  bought_grams bigint NOT NULL DEFAULT 0 CHECK (bought_grams >= 0 AND bought_grams <= sorted_grams),
  returned_grams bigint NOT NULL DEFAULT 0 CHECK (returned_grams >= 0 AND returned_grams <= sorted_grams),
  unit_price_microeur_kg bigint CHECK (unit_price_microeur_kg >= 0 AND unit_price_microeur_kg <= 9007199254740991),
  PRIMARY KEY (consignment_id,category),
  CHECK (bought_grams + returned_grams <= sorted_grams),
  CHECK (category <> 'reject' OR bought_grams = 0)
);
COMMENT ON TABLE npc_fresh_consignments IS 'Custodia NPC separata dagli inventory_lots aziendali. Gli acquisti devono usare il tetto distrettuale condiviso.';
COMMENT ON TABLE npc_fresh_consignment_fractions IS 'Frazioni classificate del conferente; non sono inventario aziendale fino a regolare acquisto.';
