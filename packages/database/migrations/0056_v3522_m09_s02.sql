-- Olive Empire — Migrazione 0056: M09-S02 (Balance/Master 3.5.22.11).
--
-- * Centro di ricerca costruibile (P0-10): lavori di costruzione/ampliamento senza SAL (prenotazione integrale
--   all'avvio, pagamento, capitalizzazione e attivazione al completamento); superficie e terreno occupato registrati.
-- * Retrofit industriali IN (P0-11 componente IN): un retrofit per macchina, livello IN installato sulla macchina.
-- * Management: contratti dei manager (uno per ruolo e azienda, nella HQ), addebiti d'annata.
-- * Progressione: costo esterno per lotto, registro XP idempotente, livello e premi.
-- * Fido revolving: concessione, utilizzi per finalità ammessa, rientri dagli incassi.

-- ------------------------------------------------------------------------------------------------ centro di ricerca
ALTER TABLE rd_centers ADD COLUMN area_m2 numeric(14,3) NOT NULL DEFAULT 0;
ALTER TABLE rd_centers ADD COLUMN land_m2 numeric(14,3) NOT NULL DEFAULT 0;
ALTER TABLE rd_centers ADD COLUMN capex_eur numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE rd_centers ADD COLUMN depreciated_eur numeric(18,2) NOT NULL DEFAULT 0;
CREATE TABLE rd_center_works (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id            uuid NOT NULL,
  company_id          uuid NOT NULL,
  site_id             uuid NOT NULL REFERENCES ind_sites(id),
  center_id           uuid REFERENCES rd_centers(id),
  from_level          integer NOT NULL CHECK (from_level BETWEEN 0 AND 4),
  to_level            integer NOT NULL CHECK (to_level = from_level + 1),
  capex_eur           numeric(18,2) NOT NULL CHECK (capex_eur >= 0),
  land_eur            numeric(18,2) NOT NULL CHECK (land_eur >= 0),
  land_m2             numeric(14,3) NOT NULL CHECK (land_m2 >= 0),
  status              text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed')),
  started_at          timestamptz NOT NULL,
  ready_at            timestamptz NOT NULL,
  completed_at        timestamptz,
  idempotency_key     text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE UNIQUE INDEX rd_center_works_running ON rd_center_works(company_id) WHERE status = 'running';
CREATE TABLE rd_center_season_charges (
  center_id uuid NOT NULL REFERENCES rd_centers(id), season_no integer NOT NULL, depreciation_eur numeric(18,2) NOT NULL, opex_eur numeric(18,2) NOT NULL,
  PRIMARY KEY (center_id, season_no)
);

-- ------------------------------------------------------------------------------------------------ retrofit IN
ALTER TABLE ind_assets ADD COLUMN in_level integer NOT NULL DEFAULT 0 CHECK (in_level BETWEEN 0 AND 10);
CREATE TABLE ind_retrofits (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id            uuid NOT NULL,
  company_id          uuid NOT NULL,
  asset_id            uuid NOT NULL REFERENCES ind_assets(id),
  area                text NOT NULL DEFAULT 'IN' CHECK (area = 'IN'),
  from_level          integer NOT NULL,
  to_level            integer NOT NULL CHECK (to_level > from_level AND to_level <= 10),
  fraction            numeric(8,5) NOT NULL,
  technical_eur       numeric(18,2) NOT NULL,
  cost_eur            numeric(18,2) NOT NULL CHECK (cost_eur >= 0),
  structural_before_h numeric(14,4) NOT NULL,
  structural_after_h  numeric(14,4),
  status              text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed')),
  started_at          timestamptz NOT NULL,
  ready_at            timestamptz NOT NULL,
  completed_at        timestamptz,
  idempotency_key     text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE UNIQUE INDEX ind_retrofits_running ON ind_retrofits(asset_id) WHERE status = 'running';

-- ------------------------------------------------------------------------------------------------ piano dei conti
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT c.world_id, c.id, x.code, x.type::account_type, x.name
  FROM companies c JOIN worlds w ON w.id = c.world_id
 CROSS JOIN (VALUES ('5300', 'expense', 'Costi amministrativi e management'), ('4900', 'revenue', 'Premi e donazioni (causale separata)')) AS x(code, type, name)
 WHERE w.engine_version = '3.5.22'
ON CONFLICT (company_id, code) DO NOTHING;

-- ------------------------------------------------------------------------------------------------ management
CREATE TABLE mgr_contracts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL,
  company_id        uuid NOT NULL,
  role              text NOT NULL CHECK (role IN ('CEO','CFO','COO','CMO','CHRO')),
  level             integer NOT NULL CHECK (level BETWEEN 1 AND 6),
  hq_site_id        uuid NOT NULL REFERENCES ind_sites(id),
  salary_eur        numeric(18,2) NOT NULL,
  hiring_bonus_eur  numeric(18,2) NOT NULL,
  contract_annate   integer NOT NULL,
  notice_annate     integer NOT NULL,
  hired_at          timestamptz NOT NULL,
  hired_season_no   integer NOT NULL,
  end_season_no     integer NOT NULL,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','notice','ended')),
  notice_at         timestamptz,
  ended_at          timestamptz,
  exit_kind         text CHECK (exit_kind IN ('expiry','notice','early')),
  indemnity_eur     numeric(18,2),
  salary_paid_to    timestamptz NOT NULL,
  idempotency_key   text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE UNIQUE INDEX mgr_contracts_one_per_role ON mgr_contracts(company_id, role) WHERE status IN ('active','notice');
CREATE TABLE mgr_season_charges (
  company_id uuid NOT NULL REFERENCES companies(id), season_no integer NOT NULL,
  admin_eur numeric(18,2) NOT NULL, inefficiency_eur numeric(18,2) NOT NULL, mitigation_eur numeric(18,2) NOT NULL, salaries_eur numeric(18,2) NOT NULL,
  detail jsonb NOT NULL, charged_at timestamptz NOT NULL,
  PRIMARY KEY (company_id, season_no)
);

-- ------------------------------------------------------------------------------------------------ ore annue delle macchine (MIG-DISC-35)
CREATE TABLE ind_machine_season_hours (
  company_id uuid NOT NULL, asset_id uuid NOT NULL REFERENCES ind_assets(id), family text NOT NULL, season_no integer NOT NULL, work_h_cum numeric(16,4) NOT NULL,
  PRIMARY KEY (company_id, asset_id, season_no)
);

ALTER TABLE v3522_supplier_payables DROP CONSTRAINT IF EXISTS v3522_supplier_payables_origin_check;
ALTER TABLE v3522_supplier_payables ADD CONSTRAINT v3522_supplier_payables_origin_check
  CHECK (origin IN ('trade_credit','agri_maintenance','industry_maintenance','lease_rent','backfill_unclassified','retail_opex','management','research_center'));

-- ------------------------------------------------------------------------------------------------ progressione (XP da VA realizzato)
-- Costo esterno dei beni incorporati per lotto (Master §14), separato dal COGS: acquisti ('purchase', 'trade_in') al
-- valore d'acquisto; trasformazioni nella stessa azienda per genealogia (quota unitaria × quantità consumata);
-- riduzioni di quantità proporzionali (costo unitario invariato). Olive proprie: costo esterno nullo.
ALTER TABLE inventory_lots ADD COLUMN ext_cost_eur numeric(20,4) NOT NULL DEFAULT 0 CHECK (ext_cost_eur >= 0);
ALTER TABLE inventory_lots ADD COLUMN ext_unit_eur numeric(24,10) NOT NULL DEFAULT 0 CHECK (ext_unit_eur >= 0);
CREATE OR REPLACE FUNCTION lots_ext_cost_on_quantity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.quantity IS DISTINCT FROM OLD.quantity AND NEW.ext_cost_eur IS NOT DISTINCT FROM OLD.ext_cost_eur THEN
    NEW.ext_cost_eur := round(NEW.ext_unit_eur * NEW.quantity, 4);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_lots_ext_cost BEFORE UPDATE OF quantity ON inventory_lots FOR EACH ROW EXECUTE FUNCTION lots_ext_cost_on_quantity();
CREATE OR REPLACE FUNCTION lots_ext_cost_on_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.movement_type IN ('purchase','trade_in') AND NEW.value > 0 THEN
    UPDATE inventory_lots SET ext_cost_eur = ext_cost_eur + NEW.value,
      ext_unit_eur = CASE WHEN quantity > 0 THEN (ext_cost_eur + NEW.value) / quantity ELSE ext_unit_eur END WHERE id = NEW.lot_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_movements_ext_cost AFTER INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION lots_ext_cost_on_purchase();
CREATE OR REPLACE FUNCTION lots_ext_cost_on_lineage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record; add numeric;
BEGIN
  SELECT company_id, ext_unit_eur INTO p FROM inventory_lots WHERE id = NEW.parent_lot_id;
  IF p.ext_unit_eur > 0 AND p.company_id = (SELECT company_id FROM inventory_lots WHERE id = NEW.child_lot_id) THEN
    add := round(p.ext_unit_eur * NEW.consumed_quantity, 4);
    UPDATE inventory_lots SET ext_cost_eur = ext_cost_eur + add,
      ext_unit_eur = CASE WHEN quantity > 0 THEN (ext_cost_eur + add) / quantity ELSE ext_unit_eur END WHERE id = NEW.child_lot_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lot_lineage_ext_cost AFTER INSERT ON lot_lineage FOR EACH ROW EXECUTE FUNCTION lots_ext_cost_on_lineage();

CREATE TABLE prog_company (
  company_id   uuid PRIMARY KEY REFERENCES companies(id),
  xp           numeric(20,6) NOT NULL DEFAULT 0,
  va_eur       numeric(20,2) NOT NULL DEFAULT 0,
  activated_at timestamptz NOT NULL
);
CREATE TABLE prog_xp_events (
  event_id     text PRIMARY KEY,
  company_id   uuid NOT NULL REFERENCES companies(id),
  source       text NOT NULL CHECK (source IN ('b2b','retail')),
  revenue_net_eur numeric(20,2) NOT NULL,
  ext_cost_eur numeric(20,4) NOT NULL,
  va_eur       numeric(20,2) NOT NULL,
  xp           numeric(20,6) NOT NULL,
  level_after  integer NOT NULL,
  at           timestamptz NOT NULL
);
CREATE INDEX prog_xp_events_company ON prog_xp_events(company_id, at);
CREATE TABLE prog_level_rewards (
  company_id uuid NOT NULL REFERENCES companies(id), level integer NOT NULL, amount_eur numeric(18,2) NOT NULL, paid_at timestamptz NOT NULL,
  PRIMARY KEY (company_id, level)
);

-- ------------------------------------------------------------------------------------------------ fido revolving (MIG-DISC-31)
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT c.world_id, c.id, '2150', 'liability'::account_type, 'Fido bancario utilizzato'
  FROM companies c JOIN worlds w ON w.id = c.world_id WHERE w.engine_version = '3.5.22'
ON CONFLICT (company_id, code) DO NOTHING;
CREATE TABLE fin_revolving (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL,
  company_id       uuid NOT NULL,
  granted_eur      numeric(18,2) NOT NULL CHECK (granted_eur >= 0),
  used_eur         numeric(18,2) NOT NULL DEFAULT 0 CHECK (used_eur >= 0),
  rate             numeric(8,5) NOT NULL,
  rating           text NOT NULL,
  interest_due_eur numeric(18,2) NOT NULL DEFAULT 0 CHECK (interest_due_eur >= 0),
  accrued_to       timestamptz NOT NULL,
  granted_at       timestamptz NOT NULL,
  review_at        timestamptz NOT NULL,
  increase_blocked boolean NOT NULL DEFAULT false,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  idempotency_key  text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  CHECK (used_eur <= granted_eur OR increase_blocked)
);
CREATE UNIQUE INDEX fin_revolving_one_active ON fin_revolving(company_id) WHERE status = 'active';
CREATE TABLE fin_revolving_moves (
  id          bigserial PRIMARY KEY,
  revolving_id uuid NOT NULL REFERENCES fin_revolving(id),
  kind        text NOT NULL CHECK (kind IN ('draw','repay','interest','interest_paid')),
  use_code    text,
  amount_eur  numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  event_id    text NOT NULL UNIQUE,
  at          timestamptz NOT NULL
);
