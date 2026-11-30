-- M03-S03/S04/S05 (motore 3.5.22): mezzi propri, materiali, autorizzazioni cumulative con passaggi EDF, raccolta,
-- potatura, clima per annata, bilancio idrico e stato agronomico per annata, ammortamenti e manutenzioni.
-- Tutte le tabelle accettano solo mondi 3.5.22 (trigger assert_world_engine_v3522). Nessun dato legacy toccato.

-- 1. Clima: modalità del mondo. Il clima sintetico è ammesso solo con orologio virtuale (ambienti di test, P0-01 aperto).
ALTER TABLE worlds ADD COLUMN climate_mode text NOT NULL DEFAULT 'none' CHECK (climate_mode IN ('none','synthetic_test','historical'));
ALTER TABLE worlds ADD CONSTRAINT worlds_climate_synthetic_only_virtual CHECK (climate_mode <> 'synthetic_test' OR clock_mode = 'virtual');

CREATE TABLE climate_datasets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source        text NOT NULL CHECK (length(source) BETWEEN 3 AND 200),
  period_from   integer NOT NULL, period_to integer NOT NULL CHECK (period_to >= period_from),
  sha256        text NOT NULL UNIQUE,
  districts     integer NOT NULL, daily_rows integer NOT NULL,
  provenance    text NOT NULL CHECK (provenance IN ('observed_reanalysis','synthetic_test')),
  status        text NOT NULL DEFAULT 'validated' CHECK (status IN ('validated')),
  imported_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE climate_dataset_slots (
  dataset_id  uuid NOT NULL REFERENCES climate_datasets(id),
  year        integer NOT NULL, district_id text NOT NULL, slot integer NOT NULL CHECK (slot >= 0),
  rain_mm     numeric(12,4) NOT NULL CHECK (rain_mm >= 0), et0_mm numeric(12,4) NOT NULL CHECK (et0_mm >= 0),
  PRIMARY KEY (dataset_id, year, district_id, slot)
);
CREATE TABLE climate_dataset_heat (
  dataset_id uuid NOT NULL REFERENCES climate_datasets(id), year integer NOT NULL, district_id text NOT NULL,
  hot_days integer NOT NULL CHECK (hot_days >= 0), PRIMARY KEY (dataset_id, year, district_id)
);

-- Realizzazione climatica condivisa per mondo/annata/distretto (Master §4): una sola, mai riscritta.
CREATE TABLE world_climate (
  world_id       uuid NOT NULL REFERENCES worlds(id),
  season_no      integer NOT NULL CHECK (season_no >= 1),
  district_id    text NOT NULL,
  source         text NOT NULL CHECK (source IN ('SYNTHETIC_TEST','HISTORICAL')),
  dataset_id     uuid REFERENCES climate_datasets(id),
  historical_year integer,
  annual_rain_mm numeric(12,4) NOT NULL,
  drought_class  integer NOT NULL CHECK (drought_class BETWEEN 0 AND 3),
  heat           numeric(10,6) NOT NULL,
  rain_slots     numeric(12,4)[] NOT NULL,
  et_shape       numeric(14,10)[] NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, season_no, district_id)
);
CREATE TRIGGER world_climate_engine BEFORE INSERT ON world_climate FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
CREATE FUNCTION world_climate_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'world_climate è immutabile: la realizzazione climatica non si riscrive'; END; $$;
CREATE TRIGGER world_climate_guard BEFORE UPDATE OR DELETE ON world_climate FOR EACH ROW EXECUTE FUNCTION world_climate_immutable();

-- 2. Stato agronomico per annata e appezzamento: bilancio idrico, nutrizione, raccolta.
CREATE TABLE agri_plot_seasons (
  plot_id          uuid NOT NULL REFERENCES agri_plots(id),
  season_no        integer NOT NULL CHECK (season_no >= 1),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  h_start          numeric(10,6) NOT NULL,
  soil_water_mm    numeric(12,6) NOT NULL CHECK (soil_water_mm >= 0),
  slot_done        integer NOT NULL DEFAULT -1,
  wf_actual numeric(14,6) NOT NULL DEFAULT 0, wf_demand numeric(14,6) NOT NULL DEFAULT 0,
  ws_actual numeric(14,6) NOT NULL DEFAULT 0, ws_demand numeric(14,6) NOT NULL DEFAULT 0,
  early_water_mm   numeric(14,6) NOT NULL DEFAULT 0,
  rain_mm numeric(14,6) NOT NULL DEFAULT 0, irrigation_mm numeric(14,6) NOT NULL DEFAULT 0 CHECK (irrigation_mm >= 0),
  overflow_mm numeric(14,6) NOT NULL DEFAULT 0, et_mm numeric(14,6) NOT NULL DEFAULT 0,
  quota_mm         numeric(14,6),
  water_cost_eur   numeric(14,2) NOT NULL DEFAULT 0 CHECK (water_cost_eur >= 0),
  harvested_kg     numeric(20,6) NOT NULL DEFAULT 0 CHECK (harvested_kg >= 0),
  lost_kg          numeric(20,6) NOT NULL DEFAULT 0 CHECK (lost_kg >= 0),
  crop_yield_kg    numeric(20,6),
  closed           boolean NOT NULL DEFAULT false,
  closing          jsonb,
  PRIMARY KEY (plot_id, season_no)
);
CREATE TRIGGER agri_plot_seasons_engine BEFORE INSERT ON agri_plot_seasons FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

ALTER TABLE agri_plot_state ADD COLUMN last_pruning_season integer, ADD COLUMN last_pruning_type text
  CHECK (last_pruning_type IS NULL OR last_pruning_type IN ('light','ordinary','intense','reform'));

-- 3. Politica irrigua, ammortamento e manutenzione dell'impianto (Master §4; DEC-025).
ALTER TABLE agri_irrigation
  ADD COLUMN policy text NOT NULL DEFAULT 'none' CHECK (policy IN ('none','saving','balanced','quality')),
  ADD COLUMN budget_eur_season numeric(14,2) NOT NULL DEFAULT 0 CHECK (budget_eur_season >= 0),
  ADD COLUMN depreciated_eur numeric(14,2) NOT NULL DEFAULT 0 CHECK (depreciated_eur >= 0);

-- 4. Mezzi agricoli propri (Master §5): vincolati al distretto, cespiti del conto 1530.
CREATE TABLE agri_machine_assets (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  district_id      text NOT NULL,
  machine_id       text NOT NULL,
  asset            text NOT NULL,
  tier             text CHECK (tier IN ('S','M','L')),
  capex_eur        numeric(14,2) NOT NULL CHECK (capex_eur > 0),
  life_annate      integer NOT NULL CHECK (life_annate > 0),
  acquired_at      timestamptz NOT NULL,
  acquired_season_no integer NOT NULL,
  depreciated_eur  numeric(14,2) NOT NULL DEFAULT 0 CHECK (depreciated_eur >= 0 AND depreciated_eur <= capex_eur),
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  idempotency_key  text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX agri_machine_assets_company ON agri_machine_assets(company_id, district_id);
CREATE TRIGGER agri_machine_assets_engine BEFORE INSERT ON agri_machine_assets FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- 5. Materiali agricoli: deposito di distretto come ubicazione di inventario (lotti M01, riserve, movimenti).
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot','container','agri_depot'));
ALTER TABLE storage_locations ADD COLUMN district_code text;
CREATE UNIQUE INDEX storage_locations_agri_district ON storage_locations(company_id, type, district_code) WHERE district_code IS NOT NULL;

CREATE TABLE agri_material_orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id       uuid NOT NULL REFERENCES worlds(id),
  company_id     uuid NOT NULL REFERENCES companies(id),
  district_id    text NOT NULL,
  sku            text NOT NULL,
  qty_kg         numeric(20,6) NOT NULL CHECK (qty_kg > 0),
  supplier_tier  text NOT NULL,
  total_eur      numeric(14,2) NOT NULL CHECK (total_eur > 0),
  quote          jsonb NOT NULL,
  ordered_at     timestamptz NOT NULL,
  deliver_at     timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','delivered')),
  lot_id         uuid REFERENCES inventory_lots(id),
  idempotency_key text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE TRIGGER agri_material_orders_engine BEFORE INSERT ON agri_material_orders FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- 6. Autorizzazioni cumulative (trattamenti, potatura, raccolta) e passaggi pianificati con EDF.
CREATE TABLE agri_operations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  district_id     text NOT NULL,
  season_no       integer NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('treatment','pruning','harvest')),
  mode            text NOT NULL CHECK (mode IN ('own','ct')),
  request         jsonb NOT NULL,
  quote           jsonb NOT NULL,
  status          text NOT NULL DEFAULT 'authorized' CHECK (status IN ('authorized','completed','partially_blocked')),
  cash_reserved_eur numeric(14,2) NOT NULL CHECK (cash_reserved_eur >= 0),
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  idempotency_key text NOT NULL,
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE TRIGGER agri_operations_engine BEFORE INSERT ON agri_operations FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

ALTER TABLE agri_passes DROP CONSTRAINT agri_passes_status_check;
ALTER TABLE agri_passes ADD CONSTRAINT agri_passes_status_check CHECK (status IN ('proposed','authorized','running','completed','cancelled','blocked','failed'));
ALTER TABLE agri_passes DROP CONSTRAINT agri_passes_plot_id_season_no_pass_id_key;
ALTER TABLE agri_passes
  ADD COLUMN operation_id uuid REFERENCES agri_operations(id),
  ADD COLUMN product text,
  ADD COLUMN segments jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN work_h numeric(14,6),
  ADD COLUMN material_qty numeric(20,6) NOT NULL DEFAULT 0 CHECK (material_qty >= 0),
  ADD COLUMN lot_id uuid REFERENCES inventory_lots(id),
  ADD COLUMN cost_eur numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost_eur >= 0),
  ADD COLUMN detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN block_reason text,
  ADD COLUMN completed_at timestamptz;
-- un solo passaggio vivo per appezzamento/annata/id (i bloccati o falliti possono essere riautorizzati)
CREATE UNIQUE INDEX agri_passes_live_uq ON agri_passes(plot_id, season_no, pass_id) WHERE status IN ('authorized','running','completed');

-- Applicazioni effettive di nutrienti (tranche realmente lavorata): base delle coperture n_i dell'annata.
CREATE TABLE agri_nutrient_applications (
  pass_ref   uuid PRIMARY KEY REFERENCES agri_passes(id),
  plot_id    uuid NOT NULL REFERENCES agri_plots(id),
  season_no  integer NOT NULL,
  sku        text NOT NULL,
  kg         numeric(20,6) NOT NULL CHECK (kg > 0),
  timing     numeric(10,6) NOT NULL CHECK (timing >= 0 AND timing <= 1),
  applied_at timestamptz NOT NULL
);
-- Protezioni fitosanitarie e lavorazioni senza effetto modellato (registrate per storia e diagnostica).
CREATE TABLE agri_protections (
  pass_ref   uuid PRIMARY KEY REFERENCES agri_passes(id),
  plot_id    uuid NOT NULL REFERENCES agri_plots(id),
  sku        text NOT NULL, kg numeric(20,6) NOT NULL CHECK (kg > 0),
  efficacy   numeric(6,4) NOT NULL, protected_until timestamptz NOT NULL, applied_at timestamptz NOT NULL
);

-- 7. Raccolta: tranche classificate con conservazione della massa (mensa grande/medio/piccolo + olio + scarto = kg).
CREATE TABLE agri_harvest_tranches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pass_ref    uuid NOT NULL REFERENCES agri_passes(id),
  plot_id     uuid NOT NULL REFERENCES agri_plots(id),
  season_no   integer NOT NULL,
  at          timestamptz NOT NULL,
  kg          numeric(20,6) NOT NULL CHECK (kg > 0),
  table_large numeric(20,6) NOT NULL, table_medium numeric(20,6) NOT NULL, table_small numeric(20,6) NOT NULL,
  oil         numeric(20,6) NOT NULL, reject numeric(20,6) NOT NULL,
  q_table     numeric(8,4), q_oil numeric(8,4) NOT NULL, weight_g numeric(10,4) NOT NULL,
  cost_eur    numeric(14,2) NOT NULL CHECK (cost_eur >= 0),
  UNIQUE (pass_ref, at),
  CHECK (abs(table_large + table_medium + table_small + oil + reject - kg) < 0.0001)
);

-- 8. Addebiti d'annata dei cespiti agricoli (ammortamento e manutenzione), una sola volta per cespite e annata.
CREATE TABLE agri_asset_season_charges (
  asset_type   text NOT NULL CHECK (asset_type IN ('machine','irrigation')),
  asset_id     uuid NOT NULL,
  season_no    integer NOT NULL,
  company_id   uuid NOT NULL REFERENCES companies(id),
  depreciation_eur numeric(14,2) NOT NULL CHECK (depreciation_eur >= 0),
  maintenance_eur  numeric(14,2) NOT NULL CHECK (maintenance_eur >= 0),
  PRIMARY KEY (asset_type, asset_id, season_no)
);

-- 9. Dopo l'installazione restano modificabili solo politica, budget e ammortamento cumulato (dati d'installazione immutabili).
CREATE OR REPLACE FUNCTION agri_irrigation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agri_irrigation: gli impianti non si cancellano'; END IF;
  IF NEW.plot_id <> OLD.plot_id OR NEW.company_id <> OLD.company_id OR NEW.capex_eur <> OLD.capex_eur OR NEW.ha <> OLD.ha
     OR NEW.duration_real_h <> OLD.duration_real_h OR NEW.started_at <> OLD.started_at OR NEW.ready_at <> OLD.ready_at
     OR NEW.balance_version_id <> OLD.balance_version_id OR NEW.idempotency_key <> OLD.idempotency_key THEN
    RAISE EXCEPTION 'agri_irrigation: dati dell''installazione immutabili';
  END IF;
  IF OLD.status = 'installed' AND (NEW.status <> OLD.status OR NEW.installed_at IS DISTINCT FROM OLD.installed_at
     OR NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id OR NEW.event_id IS DISTINCT FROM OLD.event_id) THEN
    RAISE EXCEPTION 'agri_irrigation: impianto già installato';
  END IF;
  IF NEW.depreciated_eur < OLD.depreciated_eur OR NEW.depreciated_eur > NEW.capex_eur THEN RAISE EXCEPTION 'agri_irrigation: ammortamento non valido'; END IF;
  RETURN NEW;
END; $$;
