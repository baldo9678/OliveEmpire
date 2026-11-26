-- Olive Empire — Migrazione 0004: industria (Milestone 3)
-- Stabilimenti dimensionati in m², macchine, magazzini e silos, processi continui e a batch.
-- Riferimenti: manuale v1.2 §9, §10, §11, §17.

-- =====================================================================
-- Stabilimenti e macchine (§9)
-- =====================================================================
CREATE TYPE facility_status AS ENUM ('under_construction','operational');

CREATE TABLE facilities (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL,
  company_id       uuid NOT NULL,
  region_id        uuid NOT NULL REFERENCES regions(id),
  name             text NOT NULL,
  building_code    text NOT NULL,
  food_grade       boolean NOT NULL,
  covered_m2       integer NOT NULL CHECK (covered_m2 >= 50 AND covered_m2 % 10 = 0),
  storage_m2       integer NOT NULL CHECK (storage_m2 >= 0),
  land_m2          integer NOT NULL,
  power_kw         numeric(10,2) NOT NULL CHECK (power_kw > 0),
  building_cost    numeric(18,2) NOT NULL,
  land_cost        numeric(18,2) NOT NULL,
  status           facility_status NOT NULL,
  ready_at         timestamptz NOT NULL,
  grid_x           integer NOT NULL,
  grid_y           integer NOT NULL,
  grid_w           integer NOT NULL,
  grid_h           integer NOT NULL,
  created_at       timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (id, company_id),
  CHECK (land_m2 * 2 >= covered_m2 * 3),
  CHECK (storage_m2 + 20 <= covered_m2)
);
CREATE INDEX facilities_company_idx ON facilities(company_id);

CREATE TABLE company_assets (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL,
  company_id       uuid NOT NULL,
  facility_id      uuid NOT NULL,
  asset_code       text NOT NULL,
  acquisition_cost numeric(18,2) NOT NULL CHECK (acquisition_cost >= 0),
  condition        numeric(6,2) NOT NULL DEFAULT 100 CHECK (condition BETWEEN 0 AND 100),
  status           text NOT NULL DEFAULT 'installed' CHECK (status IN ('installed','removed')),
  acquired_at      timestamptz NOT NULL,
  FOREIGN KEY (facility_id, company_id) REFERENCES facilities(id, company_id),
  UNIQUE (id, company_id)
);
CREATE INDEX company_assets_facility_idx ON company_assets(facility_id) WHERE status = 'installed';

-- =====================================================================
-- Ubicazioni: capacità nell'unità propria (kg per magazzini/cassoni, litri per i silos)
-- =====================================================================
ALTER TABLE storage_locations RENAME COLUMN capacity_kg TO capacity;
ALTER TABLE storage_locations ADD COLUMN unit unit NOT NULL DEFAULT 'kg';
ALTER TABLE storage_locations ADD COLUMN facility_id uuid REFERENCES facilities(id);
ALTER TABLE storage_locations ADD COLUMN asset_id uuid REFERENCES company_assets(id);
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check CHECK (type IN ('field_buffer','facility_warehouse','silo'));
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_unit_check CHECK ((type = 'silo') = (unit = 'l'));
CREATE UNIQUE INDEX storage_facility_warehouse_uq ON storage_locations(facility_id) WHERE type = 'facility_warehouse';
CREATE UNIQUE INDEX storage_silo_asset_uq ON storage_locations(asset_id) WHERE type = 'silo';

-- =====================================================================
-- Operazioni industriali (§4, §10)
-- =====================================================================
ALTER TABLE operations ADD COLUMN facility_id uuid REFERENCES facilities(id);
ALTER TABLE operations ADD COLUMN machine_id uuid REFERENCES company_assets(id);
ALTER TABLE operations ADD COLUMN output_location_id uuid REFERENCES storage_locations(id);
ALTER TABLE operations ADD COLUMN by_contractor boolean NOT NULL DEFAULT false;
-- Contenuto di un batch in corso (input già consumato, valore in WIP fino al rilascio).
ALTER TABLE operations ADD COLUMN wip_quantity numeric(20,6) NOT NULL DEFAULT 0 CHECK (wip_quantity >= 0);
ALTER TABLE operations ADD COLUMN wip_value numeric(20,4) NOT NULL DEFAULT 0 CHECK (wip_value >= 0);
-- Una macchina (o vasca) non lavora due operazioni contemporaneamente.
CREATE UNIQUE INDEX operations_active_machine_uq ON operations(machine_id)
  WHERE machine_id IS NOT NULL AND status IN ('running','blocked','paused','queued');

CREATE TABLE operation_inputs (
  operation_id        uuid NOT NULL REFERENCES operations(id),
  lot_id              uuid NOT NULL REFERENCES inventory_lots(id),
  authorized_quantity numeric(20,6) NOT NULL CHECK (authorized_quantity > 0),
  consumed_quantity   numeric(20,6) NOT NULL DEFAULT 0 CHECK (consumed_quantity >= 0),
  released            boolean NOT NULL DEFAULT false,
  PRIMARY KEY (operation_id, lot_id),
  CHECK (consumed_quantity <= authorized_quantity + 0.000001)
);

-- Sottoprodotti (sansa, acque di vegetazione): conferiti subito, tracciati per il bilancio di massa.
CREATE TABLE byproduct_disposals (
  id           bigserial PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES operations(id),
  event_id     text NOT NULL,
  kind         text NOT NULL,
  quantity_kg  numeric(20,6) NOT NULL CHECK (quantity_kg >= 0),
  cost         numeric(18,2) NOT NULL CHECK (cost >= 0),
  created_at   timestamptz NOT NULL,
  UNIQUE (event_id, kind)
);

-- Chiave di output esplicita: un lotto aperto per (operazione, uscita). Sostituisce l'unicità per
-- (operazione, categoria), che non distingueva i trasferimenti di più lotti della stessa categoria.
DROP INDEX inventory_lots_op_category_uq;
ALTER TABLE inventory_lots ADD COLUMN output_key text;
UPDATE inventory_lots SET output_key = source_operation_id::text || ':' || coalesce(category_code, '-') WHERE source_operation_id IS NOT NULL;
CREATE UNIQUE INDEX inventory_lots_output_key_uq ON inventory_lots(output_key) WHERE status = 'available' AND output_key IS NOT NULL;
