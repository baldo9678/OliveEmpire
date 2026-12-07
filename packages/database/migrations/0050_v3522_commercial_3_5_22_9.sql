-- 3.5.22.9 — Approvazioni del proprietario 2026-12-07: P0-15 (taglie dei clienti), P0-16 (aggregazione 24 h), P0-17
-- (centro vendita su affitto, variante A), MIG-DISC-26 (costruzione del centro vendita in 12 h reali, senza SAL),
-- termini d'incasso per canale (crediti 1100 B2B, 1110 centro vendita). Nessuna insolvenza, mora o factoring (M08).

-- ------------------------------------------------------------------------------------------- bacino clienti (P0-15)
-- Clienti B2B individuali; i privati come coorti per taglia (`headcount`), un'unica riga per taglia e distretto.
ALTER TABLE com_customers ADD COLUMN headcount integer NOT NULL DEFAULT 1 CHECK (headcount >= 1),
  ADD COLUMN ordinal integer;
CREATE UNIQUE INDEX com_customers_seeded ON com_customers(world_id, district_id, customer_type, ordinal) WHERE origin = 'world_seed';

-- Generazione una sola volta per distretto e mondo (idempotente, deterministica dal seed del mondo).
CREATE TABLE com_district_pools (
  world_id     uuid NOT NULL REFERENCES worlds(id),
  district_id  text NOT NULL,
  customers    integer NOT NULL CHECK (customers >= 0),
  generated_at timestamptz NOT NULL,
  PRIMARY KEY (world_id, district_id)
);

-- Fabbisogno residuo per cliente e annata: bacino unico condiviso, nessun riporto (ogni annata riparte dal fabbisogno pieno).
CREATE TABLE com_customer_season (
  customer_id        uuid NOT NULL REFERENCES com_customers(id),
  season_no          integer NOT NULL CHECK (season_no >= 1),
  oil_l_remaining    numeric(18,3) NOT NULL CHECK (oil_l_remaining >= 0),
  table_kg_remaining numeric(18,3) NOT NULL CHECK (table_kg_remaining >= 0),
  PRIMARY KEY (customer_id, season_no)
);

-- Consumi del fabbisogno: un consumo per fonte e cliente (idempotenza; nessuna duplicazione del fabbisogno).
CREATE TABLE com_demand_consumptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id    uuid NOT NULL REFERENCES worlds(id),
  customer_id uuid NOT NULL REFERENCES com_customers(id),
  season_no   integer NOT NULL,
  company_id  uuid NOT NULL REFERENCES companies(id),
  product     text NOT NULL CHECK (product IN ('oil','table')),
  quantity    numeric(18,3) NOT NULL CHECK (quantity > 0),
  source_type text NOT NULL,
  source_id   text NOT NULL,
  at          timestamptz NOT NULL,
  UNIQUE (source_type, source_id, customer_id, product)
);

-- ------------------------------------------------------------------------------------------- centro vendita
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check
  CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot','container','agri_depot','inox_tank','mensa_silo','intake_queue','site_warehouse','transit','retail_center'));

CREATE TABLE com_retail_centers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL,
  company_id      uuid NOT NULL,
  site_id         uuid NOT NULL REFERENCES ind_sites(id),
  level           integer NOT NULL CHECK (level >= 1),
  tenure          text NOT NULL CHECK (tenure IN ('owned','rented')),
  lease_id        uuid REFERENCES ind_leases(id),
  status          text NOT NULL CHECK (status IN ('building','active','closed')),
  capex_eur       numeric(18,2) NOT NULL CHECK (capex_eur > 0),
  life_annate     integer NOT NULL CHECK (life_annate >= 1),
  depreciated_eur numeric(18,2) NOT NULL DEFAULT 0 CHECK (depreciated_eur >= 0 AND depreciated_eur <= capex_eur),
  started_at      timestamptz NOT NULL,
  ready_at        timestamptz NOT NULL CHECK (ready_at >= started_at),
  activated_at    timestamptz,
  active_season_no integer,
  closed_at       timestamptz,
  closed_reason   text,
  location_id     uuid REFERENCES storage_locations(id),
  idempotency_key text NOT NULL,
  version         integer NOT NULL DEFAULT 1,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, idempotency_key),
  CHECK ((tenure = 'rented') = (lease_id IS NOT NULL)),
  CHECK (status <> 'active' OR (activated_at IS NOT NULL AND location_id IS NOT NULL)),
  CHECK (status <> 'closed' OR closed_at IS NOT NULL)
);
-- capacità fisica della sede: un solo centro vendita (in costruzione o attivo) per sede
CREATE UNIQUE INDEX com_retail_one_per_site ON com_retail_centers(site_id) WHERE status IN ('building','active');
CREATE TRIGGER com_retail_centers_engine BEFORE INSERT ON com_retail_centers FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

CREATE TABLE com_retail_prices (
  center_id      uuid NOT NULL REFERENCES com_retail_centers(id),
  reference_key  text NOT NULL,
  unit_price_eur numeric(14,4) NOT NULL CHECK (unit_price_eur > 0),
  carry          numeric(10,6) NOT NULL DEFAULT 0 CHECK (carry >= 0 AND carry < 1),
  active         boolean NOT NULL DEFAULT true,
  version        integer NOT NULL DEFAULT 1,
  PRIMARY KEY (center_id, reference_key)
);

-- Vendite al tick (una riga per centro, istante e referenza: idempotenza dell'elaborazione offline)
CREATE TABLE com_retail_sales (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id     uuid NOT NULL REFERENCES com_retail_centers(id),
  company_id    uuid NOT NULL,
  tick_at       timestamptz NOT NULL,
  reference_key text NOT NULL,
  units         integer NOT NULL CHECK (units > 0),
  revenue_eur   numeric(18,2) NOT NULL CHECK (revenue_eur > 0),
  cogs_eur      numeric(18,4) NOT NULL CHECK (cogs_eur >= 0),
  UNIQUE (center_id, tick_at, reference_key)
);

-- Incassi del centro (1110 → 1000 al click): una riga per riscossione, idempotente sulla chiave.
CREATE TABLE com_retail_collections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id       uuid NOT NULL REFERENCES com_retail_centers(id),
  company_id      uuid NOT NULL,
  amount_eur      numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  at              timestamptz NOT NULL,
  idempotency_key text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);

-- Chiusura d'annata del centro (ammortamento e gestione), idempotente per (centro, annata)
CREATE TABLE com_retail_season_charges (
  center_id       uuid NOT NULL REFERENCES com_retail_centers(id),
  season_no       integer NOT NULL,
  depreciation_eur numeric(18,2) NOT NULL,
  opex_eur        numeric(18,2) NOT NULL,
  PRIMARY KEY (center_id, season_no)
);

ALTER TABLE v3522_supplier_payables DROP CONSTRAINT v3522_supplier_payables_origin_check;
ALTER TABLE v3522_supplier_payables ADD CONSTRAINT v3522_supplier_payables_origin_check
  CHECK (origin IN ('trade_credit','agri_maintenance','industry_maintenance','lease_rent','backfill_unclassified','retail_opex'));

-- ------------------------------------------------------------------------------------------- B2B: aggregazione e crediti
ALTER TABLE com_b2b_orders
  ADD COLUMN sub_pallet boolean NOT NULL DEFAULT false,
  ADD COLUMN aggregation_group text,
  ADD COLUMN window_ends_at timestamptz,
  ADD COLUMN aggregation_status text CHECK (aggregation_status IS NULL OR aggregation_status IN ('open','pallet_ready','below_pallet'));

-- Crediti verso clienti (1100): scadenza dai termini del canale, incasso automatico alla scadenza (evento), mai un secondo ricavo.
CREATE TABLE com_receivables (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id     uuid NOT NULL,
  company_id   uuid NOT NULL,
  order_id     uuid NOT NULL UNIQUE REFERENCES com_b2b_orders(id),
  customer_id  uuid NOT NULL REFERENCES com_customers(id),
  channel      text NOT NULL,
  amount_eur   numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  issued_at    timestamptz NOT NULL,
  due_at       timestamptz NOT NULL CHECK (due_at >= issued_at),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','collected')),
  collected_at timestamptz,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  CHECK ((status = 'collected') = (collected_at IS NOT NULL))
);
CREATE INDEX com_receivables_open ON com_receivables(company_id, due_at) WHERE status = 'open';
CREATE TRIGGER com_receivables_engine BEFORE INSERT ON com_receivables FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
