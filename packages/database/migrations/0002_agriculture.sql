-- Olive Empire — Migrazione 0002: vertical slice agricola
-- Terreni e uliveti, stato colturale orario, eventi climatici e malattie, operazioni con output
-- progressivo, inventario a lotti, produzione globale, mercato ufficiale olive fresche.
-- Riferimenti: manuale v1.2 §4, §5, §6, §7, §8, §11, §12, §17, §20.

CREATE TYPE operation_status AS ENUM ('planned','queued','running','blocked','paused','completed','cancelled','failed');
CREATE TYPE lot_status AS ENUM ('available','depleted','scrapped');
CREATE TYPE crop_event_state AS ENUM ('incubating','detected','progressing','contained','ended');

-- =====================================================================
-- Terreni e uliveti (§5, §6)
-- =====================================================================
CREATE TABLE land_plots (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id             uuid NOT NULL,
  company_id           uuid NOT NULL,
  region_id            uuid NOT NULL REFERENCES regions(id),
  catalog_template_id  uuid NOT NULL REFERENCES property_catalog(id),
  name                 text NOT NULL,
  area_ha              numeric(10,4) NOT NULL CHECK (area_ha > 0),
  fertility            text NOT NULL,
  water_access         text NOT NULL,
  slope                text NOT NULL,
  soil_fertility_score numeric(6,2) NOT NULL CHECK (soil_fertility_score BETWEEN 0 AND 100),
  -- Posizione sulla mappa isometrica dell'azienda (celle).
  grid_x               integer NOT NULL CHECK (grid_x >= 0),
  grid_y               integer NOT NULL CHECK (grid_y >= 0),
  grid_w               integer NOT NULL CHECK (grid_w > 0),
  grid_h               integer NOT NULL CHECK (grid_h > 0),
  irrigation_installed boolean NOT NULL DEFAULT false,
  irrigation_installed_at timestamptz,
  land_value           numeric(18,2) NOT NULL CHECK (land_value >= 0),
  acquisition_fee      numeric(18,2) NOT NULL CHECK (acquisition_fee >= 0),
  purchased_at         timestamptz NOT NULL,
  purchased_season     integer NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (id, company_id),
  -- Un terreno senza risorsa idrica non può avere impianto irriguo (§5).
  CHECK (NOT irrigation_installed OR water_access <> 'none')
);
CREATE INDEX land_plots_company_idx ON land_plots(company_id);

CREATE TYPE orchard_origin AS ENUM ('nursery','rooted');
CREATE TABLE orchards (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id             uuid NOT NULL,
  company_id           uuid NOT NULL,
  plot_id              uuid NOT NULL,
  cultivar_id          uuid NOT NULL REFERENCES cultivars(id),
  planting_system_id   uuid NOT NULL REFERENCES planting_systems(id),
  origin               orchard_origin NOT NULL,
  tree_count           integer NOT NULL CHECK (tree_count > 0),
  -- Età biologica = age_at_planting + (annata corrente − planted_season).
  age_at_planting      numeric(8,2) NOT NULL CHECK (age_at_planting >= 0),
  planted_season       integer NOT NULL CHECK (planted_season >= 1),
  transplant_season    integer,
  last_pruning_season  integer,
  last_pruning_type    text,
  last_pruned_share    numeric(8,6) NOT NULL DEFAULT 1 CHECK (last_pruned_share BETWEEN 0 AND 1),
  trees_value          numeric(18,2) NOT NULL CHECK (trees_value >= 0),
  setup_value          numeric(18,2) NOT NULL DEFAULT 0 CHECK (setup_value >= 0),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  created_at           timestamptz NOT NULL,
  FOREIGN KEY (plot_id, company_id) REFERENCES land_plots(id, company_id),
  UNIQUE (id, company_id)
);
-- Un solo impianto attivo per appezzamento: no piantare su terreno già piantato.
CREATE UNIQUE INDEX orchards_active_plot_uq ON orchards(plot_id) WHERE status = 'active';

CREATE TABLE orchard_pruning_history (
  id           bigserial PRIMARY KEY,
  orchard_id   uuid NOT NULL REFERENCES orchards(id),
  season_no    integer NOT NULL,
  pruning_type text NOT NULL,
  pruned_share numeric(8,6) NOT NULL,
  operation_id uuid,
  created_at   timestamptz NOT NULL,
  UNIQUE (orchard_id, season_no)
);

-- Stato colturale per annata (§7). Indicatori 0–100 salvo unità esplicite.
CREATE TABLE crop_states (
  orchard_id          uuid NOT NULL REFERENCES orchards(id),
  season_no           integer NOT NULL,
  world_id            uuid NOT NULL,
  company_id          uuid NOT NULL,
  soil_moisture_mm    numeric(10,4) NOT NULL CHECK (soil_moisture_mm >= 0),
  nutrition           numeric(8,4) NOT NULL CHECK (nutrition BETWEEN 0 AND 100),
  tree_health         numeric(8,4) NOT NULL CHECK (tree_health BETWEEN 0 AND 100),
  vegetative_balance  numeric(8,4) NOT NULL CHECK (vegetative_balance BETWEEN 0 AND 100),
  energy_reserves     numeric(8,4) NOT NULL CHECK (energy_reserves BETWEEN 0 AND 100),
  maturity            numeric(8,4) NOT NULL DEFAULT 0 CHECK (maturity BETWEEN 0 AND 100),
  -- Medie pesate nel tempo durante la formazione della resa (normalizzate 0–1).
  water_integral      numeric(20,6) NOT NULL DEFAULT 0,
  nutrition_integral  numeric(20,6) NOT NULL DEFAULT 0,
  vegetative_integral numeric(20,6) NOT NULL DEFAULT 0,
  formation_hours     numeric(12,4) NOT NULL DEFAULT 0,
  f_climate           numeric(8,6) NOT NULL DEFAULT 1,
  q_pot_kg            numeric(20,6) NOT NULL DEFAULT 0,
  forecast_kg         numeric(20,6) NOT NULL DEFAULT 0,
  crop_load_kg        numeric(20,6) NOT NULL DEFAULT 0 CHECK (crop_load_kg >= 0),
  crop_frozen         boolean NOT NULL DEFAULT false,
  harvested_kg        numeric(20,6) NOT NULL DEFAULT 0 CHECK (harvested_kg >= 0),
  lost_kg             numeric(20,6) NOT NULL DEFAULT 0 CHECK (lost_kg >= 0),
  -- I §7: acquisto dopo l'inizio della fioritura → nessun raccolto nell'annata.
  crop_available      boolean NOT NULL DEFAULT true,
  prevention          jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_monitoring_at  timestamptz,
  last_update_at      timestamptz NOT NULL,
  closed              boolean NOT NULL DEFAULT false,
  PRIMARY KEY (orchard_id, season_no),
  CHECK (harvested_kg <= crop_load_kg + 0.000001 OR crop_frozen)
);
CREATE INDEX crop_states_world_season_idx ON crop_states(world_id, season_no) WHERE NOT closed;

-- Clima regionale dell'annata (correlazione regionale delle annate buone/cattive, §7).
CREATE TABLE season_regional_climate (
  world_id            uuid NOT NULL REFERENCES worlds(id),
  season_no           integer NOT NULL,
  region_id           uuid NOT NULL REFERENCES regions(id),
  flowering_factor    numeric(8,6) NOT NULL,
  rainfall_multiplier numeric(8,6) NOT NULL,
  npc_production_factor numeric(8,6) NOT NULL,
  rng_key             text NOT NULL,
  PRIMARY KEY (world_id, season_no, region_id)
);

-- Eventi climatici (regionali) e malattie (per uliveto). rng_key univoca: replay deterministico.
CREATE TABLE crop_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id     uuid NOT NULL REFERENCES worlds(id),
  season_no    integer NOT NULL,
  region_id    uuid REFERENCES regions(id),
  orchard_id   uuid REFERENCES orchards(id),
  type         text NOT NULL,
  severity     numeric(8,6) NOT NULL CHECK (severity BETWEEN 0 AND 1),
  started_at   timestamptz NOT NULL,
  detected_at  timestamptz,
  contained_at timestamptz,
  ends_at      timestamptz,
  state        crop_event_state NOT NULL,
  applied_loss numeric(8,6) NOT NULL DEFAULT 0,
  rng_key      text NOT NULL UNIQUE,
  CHECK ((region_id IS NULL) <> (orchard_id IS NULL))
);
CREATE INDEX crop_events_orchard_idx ON crop_events(orchard_id, season_no);

-- =====================================================================
-- Operazioni con output progressivo (§4, §8)
-- =====================================================================
CREATE TABLE operations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id            uuid NOT NULL,
  company_id          uuid NOT NULL,
  type                text NOT NULL,
  orchard_id          uuid REFERENCES orchards(id),
  plot_id             uuid REFERENCES land_plots(id),
  season_no           integer NOT NULL,
  unit                unit NOT NULL,
  authorized_quantity numeric(20,6) NOT NULL CHECK (authorized_quantity > 0),
  processed_quantity  numeric(20,6) NOT NULL DEFAULT 0 CHECK (processed_quantity >= 0),
  capacity_per_hour   numeric(20,6) NOT NULL CHECK (capacity_per_hour > 0),
  setup_seconds       integer NOT NULL CHECK (setup_seconds >= 0),
  unit_cost           numeric(20,6) NOT NULL CHECK (unit_cost >= 0),
  cost_estimate       numeric(18,2) NOT NULL CHECK (cost_estimate >= 0),
  cost_accrued        numeric(18,2) NOT NULL DEFAULT 0 CHECK (cost_accrued >= 0),
  status              operation_status NOT NULL,
  blocked_reason      text,
  -- Ancora dei tick: avvio (o ultima ripresa); work_from = istante da cui c'è capacità disponibile.
  anchor_at           timestamptz NOT NULL,
  work_from           timestamptz NOT NULL,
  next_interval       integer NOT NULL DEFAULT 1,
  -- Indice dell'ultimo intervallo prima dell'ancora corrente: dopo una ripresa la numerazione
  -- continua (unique operation+interval) e i tick restano a multipli di 20 min dalla ripresa.
  anchor_interval     integer NOT NULL DEFAULT 0 CHECK (anchor_interval >= 0 AND anchor_interval < next_interval),
  started_at          timestamptz NOT NULL,
  expected_end_at     timestamptz NOT NULL,
  ended_at            timestamptz,
  payload             jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_by          uuid REFERENCES users(id),
  version             integer NOT NULL DEFAULT 1,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  CHECK (processed_quantity <= authorized_quantity),
  CHECK (cost_accrued <= cost_estimate)
);
CREATE INDEX operations_company_status_idx ON operations(company_id, status);
-- Risorse non usabili in parallelo: una sola operazione attiva per uliveto/appezzamento e tipo-famiglia.
CREATE UNIQUE INDEX operations_active_target_uq ON operations(coalesce(orchard_id, plot_id))
  WHERE status IN ('running','blocked','paused','queued');

CREATE TABLE production_ticks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id       uuid NOT NULL REFERENCES operations(id),
  interval_index     integer NOT NULL CHECK (interval_index >= 1),
  execute_at         timestamptz NOT NULL,
  work_hours         numeric(12,6) NOT NULL,
  processed_quantity numeric(20,6) NOT NULL CHECK (processed_quantity >= 0),
  cost               numeric(18,2) NOT NULL CHECK (cost >= 0),
  outputs            jsonb NOT NULL DEFAULT '[]'::jsonb,
  binding_limit      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operation_id, interval_index)
);

-- =====================================================================
-- Inventario (§11)
-- =====================================================================
CREATE TABLE storage_locations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id    uuid NOT NULL,
  company_id  uuid NOT NULL,
  plot_id     uuid REFERENCES land_plots(id),
  type        text NOT NULL CHECK (type IN ('field_buffer')),
  name        text NOT NULL,
  capacity_kg numeric(20,6) NOT NULL CHECK (capacity_kg > 0),
  decay_class text NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (id, company_id)
);
CREATE UNIQUE INDEX storage_plot_buffer_uq ON storage_locations(plot_id) WHERE type = 'field_buffer';

CREATE TABLE inventory_lots (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL,
  company_id        uuid NOT NULL,
  location_id       uuid NOT NULL,
  product_code      text NOT NULL,
  category_code     text,
  unit              unit NOT NULL,
  quantity          numeric(20,6) NOT NULL CHECK (quantity >= 0),
  reserved_quantity numeric(20,6) NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0 AND reserved_quantity <= quantity),
  book_value        numeric(20,4) NOT NULL CHECK (book_value >= 0),
  quality_score     numeric(8,4) NOT NULL CHECK (quality_score BETWEEN 0 AND 100),
  last_quality_at   timestamptz NOT NULL,
  decay_per_hour    numeric(12,8) NOT NULL CHECK (decay_per_hour >= 0),
  attributes        jsonb NOT NULL DEFAULT '{}'::jsonb,
  origin_region_id  uuid REFERENCES regions(id),
  cultivar_code     text,
  harvest_season    integer,
  source_operation_id uuid REFERENCES operations(id),
  produced_at       timestamptz NOT NULL,
  expires_at        timestamptz,
  status            lot_status NOT NULL DEFAULT 'available',
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (location_id, company_id) REFERENCES storage_locations(id, company_id),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  CHECK (quantity > 0 OR status <> 'available' OR book_value = 0)
);
CREATE INDEX inventory_lots_company_idx ON inventory_lots(company_id, product_code, status);
CREATE INDEX inventory_lots_location_idx ON inventory_lots(location_id) WHERE status = 'available';
-- Un lotto aperto per (operazione, categoria): i tick successivi aggiornano lo stesso lotto con qualità ponderata;
-- se il lotto viene esaurito (venduto) durante la raccolta, il tick successivo ne apre uno nuovo.
CREATE UNIQUE INDEX inventory_lots_op_category_uq ON inventory_lots(source_operation_id, category_code) WHERE source_operation_id IS NOT NULL AND status = 'available';

CREATE TABLE lot_lineage (
  id                bigserial PRIMARY KEY,
  parent_lot_id     uuid NOT NULL REFERENCES inventory_lots(id),
  child_lot_id      uuid NOT NULL REFERENCES inventory_lots(id),
  consumed_quantity numeric(20,6) NOT NULL CHECK (consumed_quantity > 0),
  unit              unit NOT NULL,
  operation_id      uuid REFERENCES operations(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Movimenti immutabili: ogni variazione di quantità/valore di un lotto.
CREATE TABLE stock_movements (
  id            bigserial PRIMARY KEY,
  world_id      uuid NOT NULL,
  company_id    uuid NOT NULL,
  event_id      text NOT NULL,
  lot_id        uuid NOT NULL REFERENCES inventory_lots(id),
  movement_type text NOT NULL CHECK (movement_type IN ('harvest','purchase','sale','scrap','transfer_in','transfer_out','consume','produce')),
  quantity      numeric(20,6) NOT NULL CHECK (quantity <> 0),
  value         numeric(20,4) NOT NULL,
  quality_at    numeric(8,4) NOT NULL,
  created_at    timestamptz NOT NULL,
  UNIQUE (event_id, lot_id, movement_type)
);
CREATE TRIGGER stock_movements_immutable BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Costi colturali capitalizzati per uliveto e annata (§17: colture in corso → raccolto; perdite spesate).
CREATE TABLE crop_cost_pools (
  orchard_id  uuid NOT NULL REFERENCES orchards(id),
  season_no   integer NOT NULL,
  company_id  uuid NOT NULL,
  capitalized numeric(18,2) NOT NULL DEFAULT 0 CHECK (capitalized >= 0),
  transferred numeric(18,2) NOT NULL DEFAULT 0 CHECK (transferred >= 0),
  written_off numeric(18,2) NOT NULL DEFAULT 0 CHECK (written_off >= 0),
  PRIMARY KEY (orchard_id, season_no),
  CHECK (transferred + written_off <= capitalized)
);

-- =====================================================================
-- Produzione globale e mercato ufficiale (§12)
-- =====================================================================
-- Ogni kg raccolto conta una sola volta: una riga per (evento sorgente, categoria).
CREATE TABLE global_crop_production (
  id            bigserial PRIMARY KEY,
  world_id      uuid NOT NULL REFERENCES worlds(id),
  season_no     integer NOT NULL,
  category_code text NOT NULL,
  company_id    uuid REFERENCES companies(id),
  harvested_kg  numeric(20,6) NOT NULL CHECK (harvested_kg > 0),
  source_event  text NOT NULL,
  created_at    timestamptz NOT NULL,
  UNIQUE (source_event, category_code)
);
CREATE INDEX global_crop_production_idx ON global_crop_production(world_id, season_no, category_code);

CREATE TABLE season_activity (
  world_id                uuid NOT NULL REFERENCES worlds(id),
  season_no               integer NOT NULL,
  active_human_companies  integer NOT NULL CHECK (active_human_companies >= 0),
  n_effective             integer NOT NULL CHECK (n_effective > 0),
  PRIMARY KEY (world_id, season_no)
);

CREATE TABLE official_olive_prices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  season_no       integer NOT NULL,
  category_code   text NOT NULL,
  quote_time      timestamptz NOT NULL,
  valid_until     timestamptz NOT NULL,
  base_price      numeric(20,6) NOT NULL,
  reference_kg    numeric(20,6) NOT NULL,
  server_kg       numeric(20,6) NOT NULL,
  normalized_kg   numeric(20,6) NOT NULL,
  n_effective     integer NOT NULL,
  target_price    numeric(20,6) NOT NULL,
  price           numeric(20,6) NOT NULL CHECK (price > 0),
  balance_version text NOT NULL,
  UNIQUE (world_id, category_code, quote_time)
);
CREATE INDEX official_prices_latest_idx ON official_olive_prices(world_id, category_code, quote_time DESC);

CREATE TABLE official_market_pools (
  world_id        uuid NOT NULL REFERENCES worlds(id),
  season_no       integer NOT NULL,
  category_code   text NOT NULL,
  buy_budget_kg   numeric(20,6) NOT NULL CHECK (buy_budget_kg >= 0),
  bought_kg       numeric(20,6) NOT NULL DEFAULT 0 CHECK (bought_kg >= 0),
  sell_stock_kg   numeric(20,6) NOT NULL CHECK (sell_stock_kg >= 0),
  sold_kg         numeric(20,6) NOT NULL DEFAULT 0 CHECK (sold_kg >= 0),
  available_from  timestamptz NOT NULL,
  PRIMARY KEY (world_id, season_no, category_code),
  CHECK (bought_kg <= buy_budget_kg),
  CHECK (sold_kg <= sell_stock_kg)
);

CREATE TABLE official_market_trades (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL,
  company_id    uuid NOT NULL,
  season_no     integer NOT NULL,
  category_code text NOT NULL,
  side          text NOT NULL CHECK (side IN ('sell','buy')),
  quantity_kg   numeric(20,6) NOT NULL CHECK (quantity_kg > 0),
  price         numeric(20,6) NOT NULL,
  quote_id      uuid NOT NULL REFERENCES official_olive_prices(id),
  lot_id        uuid NOT NULL REFERENCES inventory_lots(id),
  gross         numeric(18,2) NOT NULL,
  transport_fee numeric(18,2) NOT NULL,
  created_at    timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
